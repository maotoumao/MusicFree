/**
 * 系统 / 车机浏览树协调器（Android-only 副作用 core）：把正在播放队列、我喜欢、最近播放的快照推给原生，
 * 并把车机端的点播请求落成播放器动作
 * 队列只有 JS 持有：原生不改队列，只把「从某列表的某条开始」交回这里，用与 App 内点歌相同的入口装入两槽、
 * 保持暂停意图，装好后回报原生；出不出声由控制器的请求（准备 / 播放）决定
 */
import { os } from '@/infra/device';
import { delay } from '@/infra/timer';
import {
    MEDIA_LIBRARY_LIST_IDS,
    mediaLibrary as nativeMediaLibrary,
} from '@/native/mediaLibrary';
import { isSameMediaRef, mediaKey, parseMediaKey } from '@/utils/media';

import type { IHistory } from '@/core/history';
import type { ControllerLoadResult, IPlayer } from '@/core/player';
import type { IPlaylist } from '@/core/playlist';
import type {
    MediaLibraryEntry,
    MediaLibraryListId,
    MediaLibraryPlayRequest,
} from '@/native/mediaLibrary';
import type { MusicItem } from '@/types';

/** 每个列表最多暴露的条数：车机列表只用于点选，过长的列表既翻不到也拖慢跨进程传输 */
export const MEDIA_LIBRARY_MAX_ENTRIES = 200;

/** 快照推送的防抖窗口：连续变更（逐首删歌、切歌连带队列窗口移动）合并为一次 */
export const MEDIA_LIBRARY_PUSH_DEBOUNCE_MS = 500;

/** 截止时刻前留给回报过桥的余量：赶在原生超时之前判定失效，免得超时后才产生副作用 */
const PLAY_REQUEST_REPORT_MARGIN_MS = 500;

/** 标题 / 歌手 / 专辑过桥前的长度上限：车机只显示一两行，超长文本只是跨进程的负担 */
export const MEDIA_LIBRARY_MAX_TEXT_LENGTH = 200;

/** 浏览方在别的进程里加载封面，只认它能读到的地址；其余（远程、file://、应用私有缓存）不过桥 */
const BROWSABLE_ARTWORK = /^(content|android\.resource):\/\//i;

/**
 * 队列的可见窗口：不超过上限时整队给出；超过时从当前曲起取满上限，临近队尾则向前补齐
 * 车机上看到的应是「接下来要放的」，而不是队列开头
 */
export function queueWindow(
    queue: readonly MusicItem[],
    currentIndex: number,
    max: number = MEDIA_LIBRARY_MAX_ENTRIES,
): readonly MusicItem[] {
    if (queue.length <= max) {
        return queue;
    }
    const start = Math.min(Math.max(currentIndex, 0), queue.length - max);
    return queue.slice(start, start + max);
}

/** 曲目 → 浏览条目：只带浏览需要的字段；缺省值统一成空串 / 0，原生不必再判类型 */
export function toMediaLibraryEntry(item: MusicItem): MediaLibraryEntry {
    const text = (value: unknown): string =>
        typeof value === 'string'
            ? value.slice(0, MEDIA_LIBRARY_MAX_TEXT_LENGTH)
            : '';
    const artwork =
        typeof item.artwork === 'string' && BROWSABLE_ARTWORK.test(item.artwork)
            ? item.artwork
            : '';
    return {
        key: mediaKey(item),
        title: text(item.title),
        artist: text(item.artist),
        album: text(item.album),
        duration:
            typeof item.duration === 'number' &&
            Number.isFinite(item.duration) &&
            item.duration > 0
                ? item.duration
                : 0,
        artwork,
    };
}

export interface IMediaLibrary {
    /** 启动：订阅三个数据源与点播请求，并立即推一次全部快照；幂等；非 Android 为空操作 */
    setup(): void;
    /** 停止：退订、取消挂起的推送（主要供测试，生产随进程存活） */
    dispose(): void;
}

/** 构造注入依赖 */
export interface MediaLibraryDeps {
    player: IPlayer;
    playlist: IPlaylist;
    history: IHistory;
}

export class MediaLibrary implements IMediaLibrary {
    readonly #player: IPlayer;
    readonly #playlist: IPlaylist;
    readonly #history: IHistory;

    #started = false;
    /** 每次 dispose 递增：在途点播据此判定本实例已停止 */
    #generation = 0;
    /** 尚未回报的点播；原生取消的点播只在其中时才记入已取消集合 */
    readonly #inFlightRequests = new Set<number>();
    readonly #cancelledRequests = new Set<number>();
    #unsubs: Array<() => void> = [];
    /** 待推送的列表；与挂起的防抖等待一起清空 */
    readonly #dirty = new Set<MediaLibraryListId>();
    #pushAbort: AbortController | null = null;
    /** 各列表上次推送的内容（序列化）：未变则不过桥 */
    readonly #lastPushed = new Map<MediaLibraryListId, string>();

    constructor(deps: MediaLibraryDeps) {
        this.#player = deps.player;
        this.#playlist = deps.playlist;
        this.#history = deps.history;
    }

    setup(): void {
        if (os !== 'android' || this.#started) {
            return;
        }
        this.#started = true;
        try {
            this.#unsubs.push(
                nativeMediaLibrary.onPlayRequest(request => {
                    this.#inFlightRequests.add(request.requestId);
                    this.#handlePlayRequest(request)
                        .catch(
                            (): ControllerLoadResult => ({ status: 'failed' }),
                        )
                        .then(result =>
                            nativeMediaLibrary.completePlayRequest(
                                request.requestId,
                                result.status === 'loaded' ? result.slotId : 0,
                            ),
                        )
                        .catch(() => {
                            // 回报失败：原生按超时处理
                        })
                        .finally(() => {
                            this.#inFlightRequests.delete(request.requestId);
                            this.#cancelledRequests.delete(request.requestId);
                        });
                }),
            );
            this.#unsubs.push(
                nativeMediaLibrary.onPlayRequestCancel(requestId => {
                    // 只记在途的：已结算的请求不会再查，记了反而一直留着
                    if (this.#inFlightRequests.has(requestId)) {
                        this.#cancelledRequests.add(requestId);
                    }
                }),
            );
            // 队列窗口跟着当前曲走，故切歌也要重推队列
            this.#unsubs.push(
                this.#player.subscribeQueue(() => this.#schedule('queue')),
            );
            this.#unsubs.push(
                this.#player.subscribeCurrentMusic(() =>
                    this.#schedule('queue'),
                ),
            );
            this.#unsubs.push(
                this.#playlist.subscribeFavoriteChange(() =>
                    this.#schedule('favorite'),
                ),
            );
            this.#unsubs.push(
                this.#history.subscribeHistoryChange(() =>
                    this.#schedule('history'),
                ),
            );
        } catch (e) {
            // 半初始化清理：退订已建立的、允许后续重试；错误上抛以暴露（如 Android 缺模块）
            this.dispose();
            throw e;
        }
        // 冷启动后车机正停在提示条目上，首份快照不等防抖
        MEDIA_LIBRARY_LIST_IDS.forEach(listId => this.#push(listId));
        this.#dirty.clear();
    }

    dispose(): void {
        this.#unsubs.forEach(unsub => unsub());
        this.#unsubs = [];
        this.#pushAbort?.abort();
        this.#pushAbort = null;
        this.#dirty.clear();
        this.#lastPushed.clear();
        this.#generation += 1;
        this.#inFlightRequests.clear();
        this.#cancelledRequests.clear();
        this.#started = false;
    }

    #schedule(listId: MediaLibraryListId): void {
        this.#dirty.add(listId);
        if (this.#pushAbort) {
            return;
        }
        const controller = new AbortController();
        this.#pushAbort = controller;
        // 车机多在锁屏 / 后台使用，等待走原生 timer
        delay(MEDIA_LIBRARY_PUSH_DEBOUNCE_MS, {
            runInBackground: true,
            signal: controller.signal,
        }).then(
            () => {
                if (this.#pushAbort !== controller) {
                    return;
                }
                this.#pushAbort = null;
                const lists = [...this.#dirty];
                this.#dirty.clear();
                lists.forEach(dirtyList => this.#push(dirtyList));
            },
            () => {
                // abort：已 dispose
            },
        );
    }

    #push(listId: MediaLibraryListId): void {
        try {
            const entries = this.#snapshot(listId).map(toMediaLibraryEntry);
            const serialized = JSON.stringify(entries);
            if (this.#lastPushed.get(listId) === serialized) {
                return;
            }
            nativeMediaLibrary.setList(listId, entries);
            this.#lastPushed.set(listId, serialized);
        } catch {
            // 推送失败只是车机列表暂旧，下次变更再推
        }
    }

    #snapshot(listId: MediaLibraryListId): readonly MusicItem[] {
        switch (listId) {
            case 'queue':
                return queueWindow(
                    this.#player.getQueue(),
                    this.#player.getCurrentIndex(),
                );
            case 'favorite':
                return this.#playlist
                    .getFavoriteMusic()
                    .slice(0, MEDIA_LIBRARY_MAX_ENTRIES);
            case 'history':
                return this.#history
                    .getHistory()
                    .slice(0, MEDIA_LIBRARY_MAX_ENTRIES);
        }
    }

    /**
     * 点播：在当前数据里重新定位条目（车机拿到的快照可能已旧），找不到就放弃
     * 与 App 内同一列表点歌的入口一致：队列与最近播放直接装该曲（不在队列则入队），我喜欢以整张列表替换队列；
     * 一律只装入、保持暂停意图，播放请求由原生随后执行 play
     * 请求在这些情况下失效，失效就在改队列与下发原生之前放弃：过了原生登记的截止时刻（留出回报余量）、
     * 原生已放弃它（超时 / 引擎停止或清空 / 接管者切换）、本实例已停止
     */
    async #handlePlayRequest({
        requestId,
        listId,
        key,
        deadlineMs,
        startPositionMs,
    }: MediaLibraryPlayRequest): Promise<ControllerLoadResult> {
        const ref = parseMediaKey(key);
        if (!ref) {
            return { status: 'failed' };
        }
        const generation = this.#generation;
        const notAbandoned = (): boolean =>
            generation === this.#generation &&
            !this.#cancelledRequests.has(requestId);
        // 开始装要给回报留余量；装好之后只要原生还在等（实际截止前、未取消）就把定位做完
        const isValid = (): boolean =>
            notAbandoned() &&
            Date.now() < deadlineMs - PLAY_REQUEST_REPORT_MARGIN_MS;
        const isStillValid = (): boolean =>
            notAbandoned() && Date.now() < deadlineMs;
        const startPosition =
            startPositionMs > 0 ? startPositionMs / 1000 : undefined;
        if (listId === 'favorite') {
            const list = this.#playlist.getFavoriteMusic();
            const item = list.find(it => isSameMediaRef(it, ref));
            if (!item) {
                return { status: 'failed' };
            }
            return this.#player.loadForController({
                item,
                queue: list,
                startPosition,
                isValid,
                isStillValid,
            });
        }
        const source =
            listId === 'queue'
                ? this.#player.getQueue()
                : this.#history.getHistory();
        const item = source.find(it => isSameMediaRef(it, ref));
        if (!item) {
            return { status: 'failed' };
        }
        return this.#player.loadForController({
            item,
            startPosition,
            isValid,
            isStillValid,
        });
    }
}

/** 裸对象 live-binding：由 app/container 装配（无 UI 消费者，仅 bootstrap 启动） */
export let mediaLibrary: IMediaLibrary;

/** 仅供 app/container 调用：装配 mediaLibrary 单例 */
export function provideMediaLibrary(instance: IMediaLibrary): void {
    mediaLibrary = instance;
}
