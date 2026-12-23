/**
 * 桌面小部件（Android）：全局设置（背景风格与不透明度）+ 把当前曲的收藏态与歌词卡两行推给原生
 * 推送都带曲目身份，原生只采用与播放器当前曲一致的那份，切歌途中不会把旧歌的状态画到新歌上
 * 这两项设置的真相源在原生（小部件在进程被杀后也要读），这里持一份 UI 镜像供设置页订阅
 */
import { atom, useAtomValue } from 'jotai';

import { appWidget as nativeAppWidget } from '@/native/appWidget';
import { atomStore } from '@/utils/atomStore';
import { isSameMediaRef } from '@/utils/media';

import type { ILyric, LyricContent } from '@/core/lyric';
import type { IPlayer } from '@/core/player';
import type { IPlaylist } from '@/core/playlist';
import type { AppWidgetBackgroundStyle } from '@/native/appWidget';
import type { MediaRef, MusicItem } from '@/types';

export type { AppWidgetBackgroundStyle } from '@/native/appWidget';

export interface IAppWidget {
    /** 订阅当前曲、收藏与歌词卡实例变化并推给原生（随进程存活）；非 Android 无操作。幂等 */
    setup(): void;
    /** 小部件 / 外部点过「正在播放页」入口且尚未处理时返回 true（读一次即清）；非 Android 恒 false */
    consumeNowPlayingRequest(): Promise<boolean>;
    /** 读原生持久值填充镜像；读失败保持默认值 */
    load(): Promise<void>;
    /** 写入原生并重画全部小部件；失败时镜像回到写入前的值并把错误抛给调用方 */
    setBackgroundStyle(style: AppWidgetBackgroundStyle): Promise<void>;
    /** 背景不透明度（百分比，见 WIDGET_BACKGROUND_OPACITY）；写入与失败回滚同 setBackgroundStyle */
    setBackgroundOpacity(percent: number): Promise<void>;
}

export interface AppWidgetDeps {
    /** 当前句 / 下一句 */
    lyric: ILyric;
    /** 当前曲身份 */
    player: IPlayer;
    /** 收藏态 */
    playlist: IPlaylist;
}

/** 背景不透明度的取值（百分比）：再低文字在部分壁纸上看不清；范围与原生 WidgetBackgroundOpacity 一致 */
export const WIDGET_BACKGROUND_OPACITY = { min: 40, max: 100, step: 5 };

const backgroundStyleAtom = atom<AppWidgetBackgroundStyle>('system');
const backgroundOpacityAtom = atom<number>(WIDGET_BACKGROUND_OPACITY.max);

/** 无词时两行都空：歌词卡自己决定回退显示什么 */
function linesOf(content: LyricContent): [string, string] {
    if (content.kind !== 'line') {
        return ['', ''];
    }
    return [content.line.text, content.next?.text ?? ''];
}

export class AppWidget implements IAppWidget {
    #lyric: ILyric;
    #player: IPlayer;
    #playlist: IPlaylist;
    #started = false;
    #current: MusicItem | null = null;
    #lines: [string, string] = ['', ''];
    #lyricActive = false;
    #unsubscribeLyric: (() => void) | null = null;
    /** 上次过桥的内容（含曲目身份），相同就不再推 */
    #lastLyricKey: string | null = null;
    #lastFavoriteKey: string | null = null;

    constructor(deps: AppWidgetDeps) {
        this.#lyric = deps.lyric;
        this.#player = deps.player;
        this.#playlist = deps.playlist;
    }

    setup(): void {
        if (!nativeAppWidget.supported || this.#started) {
            return;
        }
        this.#started = true;
        this.#player.subscribeCurrentMusic(item => {
            const previous = this.#current;
            this.#current = item;
            this.#pushFavorite();
            // 同一首歌补全元数据（标题、封面等）不动歌词；换了歌才清空两行——新歌的词还没到，不能沿用上一首的
            if (previous && item && isSameMediaRef(previous, item)) {
                return;
            }
            this.#lines = ['', ''];
            this.#pushLyric();
        });
        this.#playlist.subscribeFavoriteChange(() => this.#pushFavorite());
        nativeAppWidget.onFavoriteRequest(ref => this.#toggleFavorite(ref));
        nativeAppWidget.onLyricWidgetPresenceChange(present =>
            this.#setLyricActive(present),
        );
        nativeAppWidget
            .hasLyricWidget()
            .then(present => this.#setLyricActive(present))
            .catch(() => {});
    }

    consumeNowPlayingRequest(): Promise<boolean> {
        return nativeAppWidget.consumeNowPlayingRequest();
    }

    async load(): Promise<void> {
        const [style, opacity] = await Promise.all([
            nativeAppWidget.getBackgroundStyle(),
            nativeAppWidget.getBackgroundOpacity(),
        ]);
        atomStore.set(backgroundStyleAtom, style);
        atomStore.set(backgroundOpacityAtom, opacity);
    }

    async setBackgroundStyle(style: AppWidgetBackgroundStyle): Promise<void> {
        const previous = atomStore.get(backgroundStyleAtom);
        // 先改镜像：选中即见，不等原生往返
        atomStore.set(backgroundStyleAtom, style);
        try {
            await nativeAppWidget.setBackgroundStyle(style);
        } catch (e) {
            atomStore.set(backgroundStyleAtom, previous);
            throw e;
        }
    }

    async setBackgroundOpacity(percent: number): Promise<void> {
        const previous = atomStore.get(backgroundOpacityAtom);
        atomStore.set(backgroundOpacityAtom, percent);
        try {
            await nativeAppWidget.setBackgroundOpacity(percent);
        } catch (e) {
            atomStore.set(backgroundOpacityAtom, previous);
            throw e;
        }
    }

    /** 只有桌面上有歌词卡时才订阅歌词：订阅即回放当前句，退订后不再过桥 */
    #setLyricActive(present: boolean): void {
        if (present === this.#lyricActive) {
            return;
        }
        // 先置位再订阅：订阅时同步回放的当前句要能推出去
        this.#lyricActive = present;
        if (present) {
            this.#lastLyricKey = null;
            this.#unsubscribeLyric = this.#lyric.subscribeLyricContent(
                content => {
                    this.#lines = linesOf(content);
                    this.#pushLyric();
                },
            );
        } else {
            this.#unsubscribeLyric?.();
            this.#unsubscribeLyric = null;
        }
    }

    /**
     * 身份取播放器此刻的当前曲：歌词模块先于本模块收到切歌通知，切歌那一刻推来的空内容属于新曲，
     * 不能记到本模块尚未更新的上一首名下（原生正显示上一首时会读到被覆盖的空行）
     */
    #pushLyric(): void {
        const item = this.#player.getCurrentMusic();
        if (!item || !this.#lyricActive) {
            return;
        }
        const [current, next] = this.#lines;
        const key = JSON.stringify([item.platform, item.id, current, next]);
        // 同一内容可能重复通知（见 subscribeLyricContent），去重后再过桥
        if (key === this.#lastLyricKey) {
            return;
        }
        this.#lastLyricKey = key;
        nativeAppWidget.setLyricLines(item.platform, item.id, current, next);
    }

    /** 小部件收藏键：按下时那首歌必须仍是当前曲才切换，切歌途中按下的那一下作废 */
    #toggleFavorite(ref: MediaRef): void {
        const current = this.#player.getCurrentMusic();
        if (!current || !isSameMediaRef(current, ref)) {
            return;
        }
        // 失败不提示：小部件上没有承载错误的位置，收藏态推送会让按钮回到真实状态
        this.#playlist.toggleFavorite(current).catch(() => {});
    }

    #pushFavorite(): void {
        const item = this.#current;
        if (!item) {
            return;
        }
        const favorited = this.#playlist.isFavorite(item);
        const key = JSON.stringify([item.platform, item.id, favorited]);
        if (key === this.#lastFavoriteKey) {
            return;
        }
        this.#lastFavoriteKey = key;
        nativeAppWidget.setFavorite(item.platform, item.id, favorited);
    }
}

/** 是否有桌面小部件（仅 Android）；设置入口据此显隐 */
export const isAppWidgetSupported = nativeAppWidget.supported;

/** 裸对象 live-binding；由 app/container 装配 */
export let appWidget: IAppWidget;

/** 仅 app/container 调：装配 appWidget 单例 */
export function provideAppWidget(instance: IAppWidget): void {
    appWidget = instance;
}

/** 当前背景风格（设置页回显） */
export function useAppWidgetBackgroundStyle(): AppWidgetBackgroundStyle {
    return useAtomValue(backgroundStyleAtom);
}

/** 当前背景不透明度（百分比，设置页回显） */
export function useAppWidgetBackgroundOpacity(): number {
    return useAtomValue(backgroundOpacityAtom);
}
