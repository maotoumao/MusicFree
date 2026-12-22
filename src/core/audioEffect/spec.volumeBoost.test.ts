/**
 * spec/compose：音量提升（Android 视角：宿主没有前级增益）
 * 0 与没有这项时逐字节相同；关态也能单独开；叠加在开态余量上；换一格就换余量节点 id
 */
import {
    composeChain,
    diffChainParams,
    flatChain,
    isEffectActive,
    isHeadroomNodeId,
    normalizeVolumeBoost,
} from './spec/compose';
import { VOLUME_BOOST } from './spec/limits';

import type { EffectChain } from './spec/types';

const FLAT = Array(10).fill(0);
const CUT = [0, 0, 0, -12, 0, 0, 0, 0, 0, 0];

function compose(gains: number[], volumeBoostDb?: number): EffectChain {
    return composeChain(
        { eq: { gains }, effect: {}, volumeBoostDb },
        () => undefined,
    );
}

function headroomDb(chain: EffectChain): number {
    const node = chain.nodes[0]!;
    expect(isHeadroomNodeId(node.id)).toBe(true);
    return node.type === 'gain' ? node.db : NaN;
}

describe('音量提升', () => {
    it('0 / 负数 / NaN 与没有这项时相同', () => {
        for (const gains of [FLAT, CUT]) {
            for (const value of [0, -3, NaN]) {
                expect(compose(gains, value)).toEqual(compose(gains));
            }
        }
        expect(isEffectActive(compose(FLAT, 0))).toBe(false);
        // 与 1.0.2 发出的余量节点一致
        expect(compose(CUT, 0).nodes[0]).toEqual({
            id: '_headroom.m2jcpv',
            type: 'gain',
            bypass: false,
            db: -1.11,
        });
    });

    it('原声 + 无：余量 −3 + 提升量、接限幅器，算作生效', () => {
        const chain = compose(FLAT, 4);
        expect(chain.nodes.map(n => n.type)).toEqual(['gain', 'limiter']);
        expect(headroomDb(chain)).toBe(1);
        expect(isEffectActive(chain)).toBe(true);
        expect(flatChain(4)).toEqual(chain);
    });

    it('开着均衡：在原有余量上再加；换一格换余量节点 id，整链替换而不是发参数', () => {
        const off = compose(CUT);
        const low = compose(CUT, 2);
        const high = compose(CUT, 5);
        expect(headroomDb(low) - headroomDb(off)).toBeCloseTo(2, 1);
        expect(headroomDb(high) - headroomDb(off)).toBeCloseTo(5, 1);
        expect(diffChainParams(off, low)).toBeUndefined();
        expect(diffChainParams(low, high)).toBeUndefined();
    });

    it('归一：取整、夹到 0..6、坏值归 0', () => {
        expect(
            [2.4, 2.6, -1, 99, NaN, '3', undefined].map(normalizeVolumeBoost),
        ).toEqual([2, 3, 0, VOLUME_BOOST.max, 0, 0, 0]);
    });
});
