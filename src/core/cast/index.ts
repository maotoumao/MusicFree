/**
 * DLNA 投放协调器（Android-only）：把原生投放状态镜像给 UI，管设备面板的搜索生命周期、
 * 连接失败 / 意外断开的原因（面板里能回看），以及「上次使用」的设备记忆
 * 播放链路本身全在原生（本机解码 + 音效后推流），这里不碰 player
 */
import { atom, useAtomValue } from 'jotai';
import { AppState } from 'react-native';

import { delay } from '@/infra/timer';
import { publishToUi } from '@/infra/uiMirror';
import {
    nativeCast,
    type CastDevice,
    type CastEndCode,
    type CastState,
} from '@/native/cast';

import type { IConfig } from '@/core/config';

/** 面板顶部红条 / toast 要说明的一次失败 */
interface CastProblem {
    /** failed = 没连上；ended = 连上后断开 */
    kind: 'failed' | 'ended';
    udn: string;
    name: string;
    code: CastEndCode;
}

interface CastDeviceList {
    devices: CastDevice[];
    /** 第一轮搜索还没结束 */
    searching: boolean;
}

interface ICast {
    /** 本平台能否投放（只有 Android）；false 时 UI 不显示入口 */
    readonly available: boolean;
    /** 订阅原生事件并取一次状态快照；幂等 */
    setup(): void;
    dispose(): void;
    /** 设备面板打开：App 在前台时持续搜索 */
    openPanel(): void;
    /** 设备面板关闭：停止搜索，清掉已看过的失败原因 */
    closePanel(): void;
    /** 立即重新搜一轮（没找到设备时的「重新搜索」） */
    rescan(): void;
    /** 投放到设备（已在投放另一台时直接切换）；失败原因写入 problem，不抛错 */
    connect(device: CastDevice): Promise<void>;
    /** 断开（连接中即取消）：回本机并暂停 */
    disconnect(): Promise<void>;
    /** 切回本机继续播 */
    switchToLocal(): Promise<void>;
    setRemoteVolume(volume: number): Promise<void>;
    getDiagnostics(): Promise<string>;
    /** 新出现的失败原因（面板关着时由 bootstrap 弹 toast） */
    subscribeProblem(
        listener: (problem: CastProblem, panelOpen: boolean) => void,
    ): () => void;
}

interface CastDeps {
    config: IConfig;
}

/** 稳定投放这么久才记为「上次使用」，免得把几秒就断的设备记下来 */
const REMEMBER_AFTER_MS = 30_000;
/** 「调整后约 N 秒生效」的取值范围 */
const NOTICE_MIN_SECONDS = 2;
const NOTICE_MAX_SECONDS = 5;

const IDLE: CastState = {
    phase: 'idle',
    target: null,
    format: null,
    remoteVolume: null,
    latencyMs: null,
};

/* atom 保持模块私有：外部只经 hooks 读、经 ICast 写 */
const stateAtom = atom<CastState>(IDLE);
const devicesAtom = atom<CastDeviceList>({ devices: [], searching: false });
const lanAtom = atom<boolean>(false);
const problemAtom = atom<CastProblem | null>(null);
/** 「调整后约 N 秒生效」的 N：一次会话里测出延迟后定一次，不跟着跳 */
const noticeSecondsAtom = atom<number | null>(null);

/** 总延迟（ms）→ 提示里的秒数 */
function noticeSecondsOf(latencyMs: number): number {
    return Math.min(
        NOTICE_MAX_SECONDS,
        Math.max(NOTICE_MIN_SECONDS, Math.ceil(latencyMs / 1000)),
    );
}

class Cast implements ICast {
    readonly available = nativeCast.available;
    readonly #config: IConfig;

    #started = false;
    #unsubs: Array<() => void> = [];
    #panelOpen = false;
    #discovering = false;
    #appActive = false;
    /** 最近一次原生上报的设备列表：开始搜索时先乐观置 searching，免得空状态闪一下 */
    #devices: CastDevice[] = [];
    #state: CastState = IDLE;
    #noticeSeconds: number | null = null;
    /** 「上次使用」计时：casting 持续 REMEMBER_AFTER_MS 后写配置；目标 / 格式变了或离开 casting 即作废 */
    #remember: { key: string; abort: AbortController } | null = null;
    #problemListeners = new Set<
        (problem: CastProblem, panelOpen: boolean) => void
    >();

    constructor(deps: CastDeps) {
        this.#config = deps.config;
    }

    setup(): void {
        if (!this.available || this.#started) {
            return;
        }
        this.#started = true;
        // 先订阅再取快照：快照返回前到达的事件更新，快照只在还没收到事件时采用
        let gotEvent = false;
        this.#unsubs.push(
            nativeCast.onState(state => {
                gotEvent = true;
                this.#applyState(state);
            }),
            nativeCast.onDevices((devices, searching) => {
                this.#devices = devices;
                publishToUi(devicesAtom, { devices, searching });
            }),
            nativeCast.onLanChange(available => {
                publishToUi(lanAtom, available);
                this.#syncDiscovery();
            }),
            nativeCast.onEnded(ended =>
                this.#setProblem({ kind: 'ended', ...ended }),
            ),
        );
        const appStateSub = AppState.addEventListener('change', s => {
            this.#appActive = s === 'active';
            this.#syncDiscovery();
        });
        this.#unsubs.push(() => appStateSub.remove());
        // 构造到这里之间错过的前后台切换：注册监听后再读一次当前值
        this.#appActive = AppState.currentState === 'active';
        publishToUi(lanAtom, nativeCast.isLanAvailable());
        nativeCast
            .getState()
            .then(state => {
                if (!gotEvent) {
                    this.#applyState(state);
                }
            })
            .catch(() => {});
    }

    dispose(): void {
        this.#unsubs.forEach(unsub => unsub());
        this.#unsubs = [];
        this.#cancelRemember();
        if (this.#discovering) {
            nativeCast.stopDiscovery();
            this.#discovering = false;
        }
        this.#panelOpen = false;
        this.#started = false;
    }

    openPanel(): void {
        this.#panelOpen = true;
        this.#syncDiscovery();
    }

    closePanel(): void {
        this.#panelOpen = false;
        this.#syncDiscovery();
        publishToUi(problemAtom, null);
    }

    rescan(): void {
        if (this.#discovering) {
            // 原生 startDiscovery 在搜索中再调 = 立即重开一轮（searching 回到 true）
            nativeCast.startDiscovery();
        } else {
            this.#syncDiscovery();
        }
    }

    async connect(device: CastDevice): Promise<void> {
        publishToUi(problemAtom, null);
        const last = this.#config.get('cast.lastDevice');
        const preferred = last?.udn === device.udn ? last.format : null;
        try {
            await nativeCast.connect(device.udn, preferred);
        } catch (e) {
            const code = nativeCast.errorCodeOf(e);
            if (code !== 'CANCELLED') {
                this.#setProblem({
                    kind: 'failed',
                    udn: device.udn,
                    name: device.name,
                    code,
                });
            }
        }
    }

    disconnect(): Promise<void> {
        return nativeCast.disconnect().catch(() => {});
    }

    switchToLocal(): Promise<void> {
        return nativeCast.switchToLocal().catch(() => {});
    }

    setRemoteVolume(volume: number): Promise<void> {
        return nativeCast.setRemoteVolume(volume).catch(() => {});
    }

    getDiagnostics(): Promise<string> {
        return nativeCast.getDiagnostics();
    }

    subscribeProblem(
        listener: (problem: CastProblem, panelOpen: boolean) => void,
    ): () => void {
        this.#problemListeners.add(listener);
        return () => this.#problemListeners.delete(listener);
    }

    #setProblem(problem: CastProblem): void {
        publishToUi(problemAtom, problem);
        this.#problemListeners.forEach(listener => {
            try {
                listener(problem, this.#panelOpen);
            } catch {
                // 一个订阅者出错不影响其他订阅者
            }
        });
    }

    /** 面板开着、App 在前台、有局域网时才搜 */
    #syncDiscovery(): void {
        const want =
            this.#panelOpen && this.#appActive && nativeCast.isLanAvailable();
        if (want === this.#discovering) {
            return;
        }
        this.#discovering = want;
        if (want) {
            publishToUi(devicesAtom, { devices: this.#devices, searching: true });
            nativeCast.startDiscovery();
        } else {
            nativeCast.stopDiscovery();
        }
    }

    #applyState(state: CastState): void {
        const prevUdn = this.#state.target?.udn ?? null;
        this.#state = state;
        publishToUi(stateAtom, state);

        // 换了设备或回到本机：提示秒数重新测
        if (state.target?.udn !== prevUdn || state.phase === 'idle') {
            this.#noticeSeconds = null;
        }
        if (this.#noticeSeconds === null && state.latencyMs !== null) {
            this.#noticeSeconds = noticeSecondsOf(state.latencyMs);
        }
        publishToUi(noticeSecondsAtom, this.#noticeSeconds);

        this.#syncRemember(state);
    }

    #syncRemember(state: CastState): void {
        const target = state.target;
        if (state.phase !== 'casting' || !target) {
            this.#cancelRemember();
            return;
        }
        const key = `${target.udn}\n${state.format ?? ''}`;
        if (this.#remember?.key === key) {
            return;
        }
        this.#cancelRemember();
        const abort = new AbortController();
        this.#remember = { key, abort };
        const value = {
            udn: target.udn,
            name: target.name,
            format: state.format,
        };
        // 投放多半在息屏后台进行，计时走原生
        delay(REMEMBER_AFTER_MS, {
            runInBackground: true,
            signal: abort.signal,
        })
            .then(() => {
                if (this.#remember?.abort === abort) {
                    this.#remember = null;
                    this.#config.set('cast.lastDevice', value);
                }
            })
            .catch(() => {});
    }

    #cancelRemember(): void {
        this.#remember?.abort.abort();
        this.#remember = null;
    }
}

let cast: ICast;

function provideCast(instance: ICast): void {
    cast = instance;
}

/** 当前投放状态（phase / 目标设备 / 远端音量） */
function useCastState(): CastState {
    return useAtomValue(stateAtom);
}

/** 面板里的设备列表与首轮搜索标记 */
function useCastDevices(): CastDeviceList {
    return useAtomValue(devicesAtom);
}

/** 手机是否连着 Wi‑Fi / 以太网 */
function useLanAvailable(): boolean {
    return useAtomValue(lanAtom);
}

/** 待说明的失败原因（面板关闭或发起新连接时清掉） */
function useCastProblem(): CastProblem | null {
    return useAtomValue(problemAtom);
}

/** 投放中调音效要多久才听得到（秒）；不在投放或还没测出时为 null */
function useCastNoticeSeconds(): number | null {
    return useAtomValue(noticeSecondsAtom);
}

export {
    Cast,
    cast,
    noticeSecondsOf,
    provideCast,
    useCastDevices,
    useCastNoticeSeconds,
    useCastProblem,
    useCastState,
    useLanAvailable,
};
export type {
    CastDevice,
    CastDeviceList,
    CastEndCode,
    CastProblem,
    CastState,
    ICast,
};
