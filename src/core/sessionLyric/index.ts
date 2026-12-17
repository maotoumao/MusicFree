/**
 * 车机 / 蓝牙歌词协调器（Android-only 副作用 core）：开关开着时把当前句和整首歌词推给原生，
 * 由原生写进媒体会话元数据（车机、蓝牙设备、锁屏与通知都读这份元数据）
 * 只按变化推送：同一首歌的同一句、同一份整首歌词不重发；切歌后旧内容作废，等新歌的内容到来
 */
import { os } from '@/infra/device';
import { sessionLyric as nativeSessionLyric } from '@/native/sessionLyric';
import { isSameMediaRef } from '@/utils/media';

import type { ConfigKey, IConfig } from '@/core/config';
import type { ILyric, LyricContent } from '@/core/lyric';
import type { IPlayer } from '@/core/player';
import type { MediaRef, MusicItem } from '@/types';

const SESSION_LYRIC_KEYS = [
    'sessionLyric.enabled',
] as const satisfies readonly ConfigKey[];

/** 内容里可显示的那一句；空白行（间奏占位）按无行处理，原生回退为歌名 */
export function lineTextOf(content: LyricContent): string | null {
    if (content.kind !== 'line') {
        return null;
    }
    const text = content.line.text.trim();
    return text.length > 0 ? text : null;
}

export interface ISessionLyric {
    /** 启动：订阅开关 / 当前歌 / 歌词内容并同步一次开关；幂等；非 Android 为空操作 */
    setup(): void;
    /** 停止：退订（主要供测试，生产随进程存活）；不改原生状态 */
    dispose(): void;
}

/** 构造注入依赖 */
export interface SessionLyricDeps {
    config: IConfig;
    lyric: ILyric;
    player: IPlayer;
}

export class SessionLyric implements ISessionLyric {
    readonly #config: IConfig;
    readonly #lyric: ILyric;
    readonly #player: IPlayer;

    #started = false;
    #unsubs: Array<() => void> = [];
    #enabled = false;
    #current: MusicItem | null = null;
    #content: LyricContent = { kind: 'none' };
    /** 当前曲的整首歌词（见 ILyric.subscribeSyncedLrc）；只在开关开着时订阅，关着时不生成 */
    #lrc: string | null = null;
    #unsubLrc: (() => void) | null = null;
    /** 最近一次推给原生的（曲目, 句子）；开关切换与切歌时作废 */
    #sent: { ref: MediaRef; text: string | null } | null = null;
    /** 最近一次推给原生的（曲目, 整首歌词）；同上 */
    #sentLrc: { ref: MediaRef; lrc: string | null } | null = null;

    constructor(deps: SessionLyricDeps) {
        this.#config = deps.config;
        this.#lyric = deps.lyric;
        this.#player = deps.player;
    }

    setup(): void {
        if (os !== 'android' || this.#started) {
            return;
        }
        this.#started = true;
        try {
            this.#unsubs.push(
                this.#config.subscribe(SESSION_LYRIC_KEYS, () =>
                    this.#guard(() => this.#syncEnabled()),
                ),
            );
            // 歌词模块先于本模块订阅当前歌，切歌时它已同步清掉旧内容，这里不会把上一首的句子贴到新歌上
            this.#unsubs.push(
                this.#player.subscribeCurrentMusic(item => {
                    this.#current = item;
                    this.#guard(() => this.#pushLine());
                    this.#guard(() => this.#pushLrc());
                }),
            );
            this.#unsubs.push(
                this.#lyric.subscribeLyricContent(content => {
                    this.#content = content;
                    this.#guard(() => this.#pushLine());
                }),
            );
            // 原生状态随进程存活：JS 重载后以配置为准重新对齐；失败与订阅失败同样回滚
            this.#syncEnabled(true);
        } catch (e) {
            this.dispose();
            throw e;
        }
    }

    dispose(): void {
        this.#stopLrc();
        this.#unsubs.forEach(unsub => unsub());
        this.#unsubs = [];
        this.#started = false;
        this.#enabled = false;
        this.#sent = null;
        this.#sentLrc = null;
    }

    /** 订阅回调里的桥接失败不外抛（会打断别的订阅者）；去重状态未提交，下次变化自然重试 */
    #guard(run: () => void): void {
        try {
            run();
        } catch {
            // 见上
        }
    }

    #syncEnabled(force = false): void {
        const enabled = this.#config.get('sessionLyric.enabled') ?? false;
        if (enabled === this.#enabled && !force) {
            return;
        }
        // 桥接成功后才提交：失败时下次配置变化会再试
        nativeSessionLyric.setEnabled(enabled);
        this.#enabled = enabled;
        this.#sent = null;
        this.#sentLrc = null;
        // 先订阅整首歌词再推当前句：推句失败时订阅已建立，不会漏掉
        if (enabled) {
            // 订阅即回放当前快照，随即推一次
            this.#unsubLrc ??= this.#lyric.subscribeSyncedLrc(lrc => {
                this.#lrc = lrc;
                this.#guard(() => this.#pushLrc());
            });
        } else {
            this.#stopLrc();
        }
        this.#pushLine();
    }

    #stopLrc(): void {
        this.#unsubLrc?.();
        this.#unsubLrc = null;
        this.#lrc = null;
    }

    #pushLine(): void {
        const current = this.#current;
        if (!this.#enabled || !current) {
            return;
        }
        const text = lineTextOf(this.#content);
        const sent = this.#sent;
        if (sent && sent.text === text && isSameMediaRef(sent.ref, current)) {
            return;
        }
        nativeSessionLyric.setLine(current.platform, current.id, text);
        this.#sent = {
            ref: { platform: current.platform, id: current.id },
            text,
        };
    }

    #pushLrc(): void {
        const current = this.#current;
        if (!this.#enabled || !current) {
            return;
        }
        const lrc = this.#lrc;
        const sent = this.#sentLrc;
        if (sent && sent.lrc === lrc && isSameMediaRef(sent.ref, current)) {
            return;
        }
        nativeSessionLyric.setWholeLyric(current.platform, current.id, lrc);
        this.#sentLrc = {
            ref: { platform: current.platform, id: current.id },
            lrc,
        };
    }
}

/** 裸对象 live-binding：由 app/container 装配（无 UI 消费者，仅 bootstrap 启动） */
export let sessionLyric: ISessionLyric;

/** 仅供 app/container 调用：装配 sessionLyric 单例 */
export function provideSessionLyric(instance: ISessionLyric): void {
    sessionLyric = instance;
}
