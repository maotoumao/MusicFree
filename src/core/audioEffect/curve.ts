/**
 * 画曲线用的频响：与 spec/response 的 nodesResponseDb 结果一致，但按段缓存
 * 拖一个频段时其余段的响应直接复用，每次只重算变了的那一段
 */
import { nodesResponseDb } from './spec/response';

import type { EffectNode, EqBand } from './spec/types';

/** 单段频响缓存：freqs → (段参数 → 各频点 dB)；拖一个频段时其余段直接复用 */
const bandResponseCache = new WeakMap<
    readonly number[],
    Map<string, number[]>
>();
/** 每组频点最多缓存多少段（10 段图形均衡 + 包里的预设，远够用；超了清空重来） */
const BAND_CACHE_MAX = 128;

function bandResponse(band: EqBand, freqs: readonly number[]): number[] {
    let cache = bandResponseCache.get(freqs);
    if (!cache) {
        cache = new Map();
        bandResponseCache.set(freqs, cache);
    }
    const key = `${band.filter}|${band.freq}|${band.q}|${band.gain}`;
    let response = cache.get(key);
    if (!response) {
        if (cache.size >= BAND_CACHE_MAX) {
            cache.clear();
        }
        response = nodesResponseDb(
            [{ id: 'b', type: 'eq', bypass: false, bands: [band] }],
            freqs,
        );
        cache.set(key, response);
    }
    return response;
}

/** 一串节点在各频率上的合成增益（dB）；只计 gain / eq，旁路的跳过 */
function curveDb(
    nodes: readonly EffectNode[],
    freqs: readonly number[],
): number[] {
    const out = freqs.map(() => 0);
    for (const node of nodes) {
        if (node.bypass) {
            continue;
        }
        if (node.type === 'gain') {
            for (let i = 0; i < out.length; i += 1) {
                out[i]! += node.db;
            }
        } else if (node.type === 'eq') {
            for (const band of node.bands) {
                const response = bandResponse(band, freqs);
                for (let i = 0; i < out.length; i += 1) {
                    out[i]! += response[i]!;
                }
            }
        }
    }
    return out;
}

export { curveDb };
