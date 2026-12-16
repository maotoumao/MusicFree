/**
 * spec/chain：节点 / 整链校验（夹紧、默认值、类型错、非有限数、未知类型、getter 抛错、巨型数组）与参数寻址
 */
import {
    clampParamValue,
    isValidParamPath,
    sanitizeChain,
    sanitizeNode,
    setNodeParam,
} from './spec/chain';

import type { EffectNode } from './spec/types';

function node(raw: unknown): EffectNode {
    const result = sanitizeNode(raw);
    if (result.ok === false) {
        throw new Error(`expected ok, got ${result.reason}`);
    }
    return result.node;
}

function reason(raw: unknown): string | undefined {
    const result = sanitizeNode(raw);
    return result.ok === false ? result.reason : undefined;
}

describe('sanitizeNode', () => {
    it('缺失参数补默认值、bypass 默认 false', () => {
        expect(node({ id: 'c', type: 'compressor' })).toEqual({
            id: 'c',
            type: 'compressor',
            bypass: false,
            threshold: -18,
            ratio: 3,
            knee: 6,
            attack: 10,
            release: 150,
            makeup: 0,
        });
        expect(node({ id: 'r', type: 'reverb' })).toMatchObject({
            roomSize: 0.5,
            damping: 0.5,
            width: 1,
            wet: 0.25,
            dry: 1,
            preDelay: 0,
        });
        expect(node({ id: 'x', type: 'crossfeed' })).toMatchObject({
            cutoff: 700,
            feed: 4.5,
        });
        expect(node({ id: 'l', type: 'limiter' })).toMatchObject({
            ceiling: -1,
            release: 100,
        });
        expect(node({ id: 's', type: 'stereo' })).toMatchObject({ width: 1 });
        expect(
            node({ id: 'v', type: 'convolver', ir: 'ir/a.wav' }),
        ).toMatchObject({
            wet: 0.3,
            dry: 1,
            normalize: true,
        });
    });

    it('越界夹紧，不算错误', () => {
        expect(node({ id: 'g', type: 'gain', db: 99 })).toMatchObject({
            db: 12,
        });
        expect(node({ id: 'g', type: 'gain', db: -99 })).toMatchObject({
            db: -24,
        });
        expect(
            node({ id: 'x', type: 'crossfeed', cutoff: 5, feed: 100 }),
        ).toMatchObject({
            cutoff: 300,
            feed: 15,
        });
        const eq = node({
            id: 'e',
            type: 'eq',
            bands: [{ filter: 'peaking', freq: 1e9, q: 0, gain: 50 }],
        });
        expect(eq).toMatchObject({
            bands: [{ freq: 20000, q: 0.1, gain: 12 }],
        });
    });

    it('未知字段忽略', () => {
        expect(
            node({ id: 'g', type: 'gain', db: 1, extra: { deep: [1] } }),
        ).toEqual({
            id: 'g',
            type: 'gain',
            bypass: false,
            db: 1,
        });
    });

    it.each([
        ['字符串数值', { id: 'g', type: 'gain', db: '3' }],
        ['NaN', { id: 'g', type: 'gain', db: NaN }],
        ['Infinity', { id: 'g', type: 'gain', db: Infinity }],
        ['null', { id: 'g', type: 'gain', db: null }],
        ['bypass 非布尔', { id: 'g', type: 'gain', bypass: 'yes' }],
        ['id 缺失', { type: 'gain' }],
        ['id 空串', { id: '', type: 'gain' }],
        ['id 超长', { id: 'a'.repeat(65), type: 'gain' }],
        ['type 非字符串', { id: 'g', type: 1 }],
        ['不是对象', 'gain'],
        ['数组', [1, 2]],
        ['eq 无 bands', { id: 'e', type: 'eq' }],
        ['eq bands 为空', { id: 'e', type: 'eq', bands: [] }],
        [
            'eq bands 超过 20',
            {
                id: 'e',
                type: 'eq',
                bands: Array.from({ length: 21 }, () => ({
                    filter: 'peaking',
                    freq: 100,
                    q: 1,
                })),
            },
        ],
        [
            'eq 未知滤波器',
            {
                id: 'e',
                type: 'eq',
                bands: [{ filter: 'bandpass', freq: 100, q: 1 }],
            },
        ],
        [
            'eq 缺 freq',
            { id: 'e', type: 'eq', bands: [{ filter: 'peaking', q: 1 }] },
        ],
        [
            'eq q 为 NaN',
            {
                id: 'e',
                type: 'eq',
                bands: [{ filter: 'peaking', freq: 100, q: NaN }],
            },
        ],
        ['convolver 缺 ir', { id: 'v', type: 'convolver' }],
        [
            'convolver ir 超长',
            { id: 'v', type: 'convolver', ir: 'a'.repeat(300) },
        ],
        [
            'convolver normalize 非布尔',
            { id: 'v', type: 'convolver', ir: 'a.wav', normalize: 1 },
        ],
    ])('%s → invalid', (_label, raw) => {
        expect(reason(raw)).toBe('invalid');
    });

    it('未知 type 单独报 unknownType；原型链上的名字也不认', () => {
        expect(reason({ id: 'n', type: 'neuralNet' })).toBe('unknownType');
        expect(reason({ id: 'n', type: 'constructor' })).toBe('unknownType');
        expect(reason({ id: 'n', type: '__proto__' })).toBe('unknownType');
    });

    it('getter 抛错 → invalid，不冒泡', () => {
        const evil = {
            id: 'g',
            type: 'gain',
            get db(): number {
                throw new Error('boom');
            },
        };
        expect(reason(evil)).toBe('invalid');
    });
});

describe('sanitizeChain', () => {
    it('版本必须是 1；字符串 / 负数 / 小数 / 巨大值都按整链无效', () => {
        for (const version of ['1', -1, 1.5, 0, 1e300, NaN]) {
            const r = sanitizeChain({
                version,
                nodes: [{ id: 'g', type: 'gain' }],
            });
            expect(r.chain.nodes).toEqual([]);
            expect(r.dropped).toEqual([{ index: -1, reason: 'invalid' }]);
        }
        expect(sanitizeChain({ version: 2, nodes: [] }).dropped).toEqual([
            { index: -1, reason: 'unsupportedVersion' },
        ]);
    });

    it('坏节点 / 重复 id 只丢它自己', () => {
        const r = sanitizeChain({
            version: 1,
            nodes: [
                { id: 'a', type: 'gain', db: 1 },
                { id: 'b', type: 'wat' },
                { id: 'a', type: 'gain' },
                { id: 'c', type: 'gain', db: 'x' },
                { id: 'd', type: 'stereo' },
            ],
        });
        expect(r.chain.nodes.map(n => n.id)).toEqual(['a', 'd']);
        expect(r.dropped).toEqual([
            { index: 1, reason: 'unknownType' },
            { index: 2, reason: 'duplicateId' },
            { index: 3, reason: 'invalid' },
        ]);
    });

    it('超过 16 个节点：只看前 16 个，超出部分记一条', () => {
        const nodes = Array.from({ length: 100000 }, (_, i) => ({
            id: `n${i}`,
            type: 'gain',
        }));
        const r = sanitizeChain({ version: 1, nodes });
        expect(r.chain.nodes).toHaveLength(16);
        expect(r.dropped).toEqual([{ index: 16, reason: 'overLimit' }]);
    });

    it('不是对象 / nodes 不是数组', () => {
        expect(sanitizeChain(null).dropped).toEqual([
            { index: -1, reason: 'invalid' },
        ]);
        expect(sanitizeChain({ version: 1, nodes: {} }).dropped).toEqual([
            { index: -1, reason: 'invalid' },
        ]);
    });
});

describe('参数寻址', () => {
    const eq = node({
        id: 'e',
        type: 'eq',
        bands: [
            { filter: 'peaking', freq: 100, q: 1, gain: 0 },
            { filter: 'lowshelf', freq: 200, q: 0.7 },
        ],
    });
    const gain = node({ id: 'g', type: 'gain' });

    it('isValidParamPath', () => {
        expect(isValidParamPath(eq, 'bands.1.gain')).toBe(true);
        expect(isValidParamPath(eq, 'bands.2.gain')).toBe(false);
        expect(isValidParamPath(eq, 'bands.0.filter')).toBe(false);
        expect(isValidParamPath(eq, 'gain')).toBe(false);
        expect(isValidParamPath(gain, 'db')).toBe(true);
        expect(isValidParamPath(gain, 'width')).toBe(false);
        expect(isValidParamPath(gain, 'toString')).toBe(false);
        expect(isValidParamPath(gain, 'id')).toBe(false);
    });

    it('clampParamValue / setNodeParam 夹紧、不可变、非有限数原样', () => {
        expect(clampParamValue(eq, 'bands.0.gain', 40)).toBe(12);
        expect(clampParamValue(gain, 'db', NaN)).toBeUndefined();
        const next = setNodeParam(eq, 'bands.1.freq', 5);
        expect(next).not.toBe(eq);
        expect(next.type === 'eq' && next.bands[1]!.freq).toBe(20);
        expect(eq.type === 'eq' && eq.bands[1]!.freq).toBe(200);
        expect(setNodeParam(gain, 'db', Infinity)).toBe(gain);
        expect(setNodeParam(gain, 'nope', 1)).toBe(gain);
    });
});
