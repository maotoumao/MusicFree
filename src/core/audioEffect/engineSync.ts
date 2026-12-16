/**
 * JS → 原生的链同步：整链替换合并发送，拖动走 fxSetParam，保证原生最终与 JS 一致
 *
 * - 整链（fxSetChain）同一时刻只有一次在途；在途期间的新链只记最新一份，完成后补发（合并，不排队）
 * - 拖动（preview）只在「原生已确认的链」与目标链结构相同时，把两者的参数差逐个 fxSetParam 发出去
 *   （均衡段、旋钮驱动的参数、增益余量一起跟着走）；有整链在途、结构变了、原生状态未知时退化为整链同步——
 *   fxSetParam 与 fxSetChain 在原生两条线程上，先后不保证，在途时直发参数可能落到旧链上
 * - 失败：原生状态当作未知；同一份链不自动重试（避免坏链死循环），下一次变化再发
 * - stop：引擎确认不可用（未授权 / 缺库）后调用，此后什么都不发
 */
import { diffChainParams } from './spec/compose';

import type { EffectChain } from './spec/types';

interface EngineSyncDeps {
    setChain(chainJson: string): Promise<void>;
    setParam(nodeId: string, param: string, value: number): void;
}

class EngineSync {
    readonly #deps: EngineSyncDeps;
    /** 原生当前的链（已确认的整链 + 之后直发过的参数）；null = 未知 */
    #applied: { chain: EffectChain; json: string } | null = null;
    /** 在途的整链 */
    #inflight: Promise<void> | null = null;
    /** 在途期间来的最新一份 */
    #next: EffectChain | null = null;
    /** 上次失败的链：同一份不再自动重试 */
    #failedJson: string | null = null;
    #stopped = false;

    constructor(deps: EngineSyncDeps) {
        this.#deps = deps;
    }

    /** 整链同步（合并）；与原生当前的一致时跳过 */
    push(chain: EffectChain): void {
        if (this.#stopped) {
            return;
        }
        if (this.#inflight) {
            this.#next = chain;
            return;
        }
        const json = JSON.stringify(chain);
        if (this.#applied?.json === json || this.#failedJson === json) {
            return;
        }
        this.#send(chain, json);
    }

    /** 拖动：结构没变就只发参数差；否则整链同步 */
    preview(chain: EffectChain): void {
        if (this.#stopped) {
            return;
        }
        const applied = this.#applied;
        const updates =
            !this.#inflight && applied
                ? diffChainParams(applied.chain, chain)
                : undefined;
        if (!updates) {
            this.push(chain);
            return;
        }
        try {
            for (const u of updates) {
                this.#deps.setParam(u.node, u.param, u.value);
            }
        } catch {
            // 桥同步抛错：原生状态未知，退化为整链
            this.#applied = null;
            this.push(chain);
            return;
        }
        this.#applied = { chain, json: JSON.stringify(chain) };
    }

    /** 停止同步：丢掉待补发的，之后的 push / preview 都忽略 */
    stop(): void {
        this.#stopped = true;
        this.#next = null;
    }

    /** 等当前的同步（含补发）全部完成 */
    async idle(): Promise<void> {
        while (this.#inflight) {
            await this.#inflight;
        }
    }

    #send(chain: EffectChain, json: string): void {
        this.#failedJson = null;
        const run = (async () => {
            try {
                await this.#deps.setChain(json);
                this.#applied = { chain, json };
            } catch {
                this.#applied = null;
                this.#failedJson = json;
            }
        })();
        this.#inflight = run.then(() => {
            this.#inflight = null;
            const next = this.#next;
            this.#next = null;
            if (next) {
                this.push(next);
            }
        });
    }
}

export { EngineSync };
export type { EngineSyncDeps };
