/**
 * 与原生音效引擎的连接：链同步（EngineSync）+ 引擎状态 + 内置音效清单 + 诊断统计
 * 引擎闭源（契约 §11）：非官方签名的安装包里 fxSetChain 以 E_FX_UNLICENSED 拒绝、引擎永久直通；
 * 缺原生库时以 E_FX_UNAVAILABLE 拒绝。两种都进入不可用状态：停止发链、不重试、不提示，播放照常
 * 状态起始为 pending；setup 时取一次内置音效清单当探测：取到 → ready，不可用码 → 不可用，
 * 其他偶发错误按 ready（之后发链时还会再判一次不可用码）
 */
import { audioEngine } from '@/native/audioEngine';

import { EngineSync } from './engineSync';
import { engineSupportOf, parseBuiltinList } from './spec/builtins';
import { SUPPORTED_CHAIN_VERSION } from './spec/limits';

import type { BuiltinEffect, EffectChain, EngineSupport } from './spec/types';
import type { AudioEffectStats, EngineStatus } from './types';

type DownStatus = Exclude<EngineStatus, 'ready' | 'pending'>;

/** 原生 reject 码 → 不可用状态 */
const DOWN_CODES: Readonly<Record<string, DownStatus>> = {
    E_FX_UNLICENSED: 'unlicensed',
    E_FX_UNAVAILABLE: 'missing',
};

function downStatusOf(error: unknown): DownStatus | undefined {
    const code =
        typeof error === 'object' && error !== null
            ? (error as { code?: unknown }).code
            : undefined;
    return typeof code === 'string' &&
        Object.prototype.hasOwnProperty.call(DOWN_CODES, code)
        ? DOWN_CODES[code]
        : undefined;
}

class EngineLink {
    readonly #onStatus: (status: EngineStatus) => void;
    readonly #sync: EngineSync;
    #status: EngineStatus = 'pending';
    /** 引擎能力；undefined = 清单还没取到（导入前会再取一次） */
    #support: EngineSupport | undefined;

    /**
     * @param isPlaying 当前是否正在播放（决定拖动时发参数还是整链，见 EngineSync）
     * @param onStatus 状态变化时回调（pending → ready / 不可用；进入不可用后不再变）
     */
    constructor(
        isPlaying: () => boolean,
        onStatus: (status: EngineStatus) => void,
    ) {
        this.#onStatus = onStatus;
        this.#sync = new EngineSync({
            setChain: json =>
                audioEngine.fxSetChain(json).catch((error: unknown) => {
                    this.#checkDown(error);
                    throw error;
                }),
            setParam: (node, param, value) =>
                audioEngine.fxSetParam(node, param, value),
            isPlaying,
        });
    }

    get status(): EngineStatus {
        return this.#status;
    }

    get isDown(): boolean {
        return this.#status !== 'ready' && this.#status !== 'pending';
    }

    /** 校验音效包用的引擎能力；undefined = 清单还没取到 */
    get support(): EngineSupport | undefined {
        return this.#support;
    }

    push(chain: EffectChain): void {
        this.#sync.push(chain);
    }

    preview(chain: EffectChain): void {
        this.#sync.preview(chain);
    }

    idle(): Promise<void> {
        return this.#sync.idle();
    }

    /**
     * 取内置音效清单并记下引擎能力（兼作引擎探测）
     * 取不到（引擎出错 / 不可用）或清单整体是坏的都返回 undefined：能力未知，不当成空清单
     */
    async loadBuiltins(): Promise<BuiltinEffect[] | undefined> {
        let json: string;
        try {
            json = await audioEngine.fxGetBuiltins();
        } catch (error) {
            if (!this.#checkDown(error)) {
                this.#setStatus('ready');
            }
            return undefined;
        }
        const list = parseBuiltinList(json);
        // 调用成功了：引擎在；只是清单读不懂，能力按未知处理
        this.#setStatus('ready');
        if (!list) {
            console.warn('[audioEffect] 引擎内置音效清单无法解析，按未知处理');
            return undefined;
        }
        const { support, mismatch } = engineSupportOf(list);
        if (mismatch) {
            // 引擎与 JS 不同步（只该在开发中出现）：按较小者校验音效包
            console.warn(
                `[audioEffect] 引擎 chainVersion ${list.chainVersion} 与 JS ${SUPPORTED_CHAIN_VERSION} 不一致，按 ${support.chainVersion} 校验`,
            );
        }
        if (
            list.effects.some(
                e => e.peakGainDb === undefined && e.maxGainDb === undefined,
            )
        ) {
            console.warn(
                '[audioEffect] 引擎内置音效清单缺 peakGainDb / maxGainDb，增益余量按 0 计',
            );
        }
        this.#support = support;
        return list.effects;
    }

    async stats(): Promise<AudioEffectStats | undefined> {
        if (this.#status !== 'ready') {
            return undefined;
        }
        try {
            return await audioEngine.fxGetStats();
        } catch {
            return undefined;
        }
    }

    /** 是不可用码就进入不可用状态；返回是否不可用 */
    #checkDown(error: unknown): boolean {
        const status = downStatusOf(error);
        if (!status) {
            return this.isDown;
        }
        if (!this.isDown) {
            this.#sync.stop();
            this.#setStatus(status);
        }
        return true;
    }

    /** 不可用是终态，不会再回到 ready */
    #setStatus(status: EngineStatus): void {
        if (this.#status === status || this.isDown) {
            return;
        }
        this.#status = status;
        this.#onStatus(status);
    }
}

export { EngineLink };
