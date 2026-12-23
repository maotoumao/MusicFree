/**
 * EngineSync：整链合并发送、拖动走参数差、在途 / 结构变化 / 失败时退化为整链，最终与 JS 一致
 */
import { EngineSync } from './engineSync';
import { composeChain } from './spec/compose';
import { PACK_EFFECT } from './testFixtures';

import type { EffectChain } from './spec/types';

function chainWith(gains: number[], presetId?: string): EffectChain {
    return composeChain({ eq: { gains }, effect: { presetId } }, id =>
        id === PACK_EFFECT.id ? PACK_EFFECT : undefined,
    );
}

/** 基准曲线：16 kHz 衰减 1 dB，出的是完整链（全平直 + 无音效是空链，拖动时结构会变） */
const BASE = Array.from({ length: 10 }, (_, i) => (i === 9 ? -1 : 0));
const g = (i: number, v: number) => BASE.map((x, j) => (j === i ? v : x));

function setup() {
    const resolvers: (() => void)[] = [];
    const rejecters: ((e: Error) => void)[] = [];
    const setChain = jest.fn(
        (_json: string) =>
            new Promise<void>((resolve, reject) => {
                resolvers.push(resolve);
                rejecters.push(reject);
            }),
    );
    const setParam = jest.fn();
    const sync = new EngineSync({
        setChain,
        setParam,
        isPlaying: () => true,
    });
    const settle = async () => {
        // 逐个放行在途的整链；放行后让出几拍，让补发（若有）挂上新的 resolver
        for (;;) {
            await new Promise(r => setImmediate(r));
            if (resolvers.length === 0) {
                return;
            }
            resolvers.shift()!();
            rejecters.shift();
        }
    };
    return { sync, setChain, setParam, resolvers, rejecters, settle };
}

describe('EngineSync', () => {
    it('在途期间的多次 push 合并成一次补发，只发最新那份', async () => {
        const { sync, setChain, settle } = setup();
        sync.push(chainWith(g(0, 1)));
        sync.push(chainWith(g(0, 2)));
        sync.push(chainWith(g(0, 3)));
        await settle();
        expect(setChain).toHaveBeenCalledTimes(2);
        expect(JSON.parse(setChain.mock.calls[1]![0])).toEqual(
            chainWith(g(0, 3)),
        );
    });

    it('与原生已确认的一致时跳过', async () => {
        const { sync, setChain, settle } = setup();
        sync.push(chainWith(BASE));
        await settle();
        sync.push(chainWith(BASE));
        expect(setChain).toHaveBeenCalledTimes(1);
    });

    it('结构相同的拖动只发参数差（段增益 + 增益余量），不重建链', async () => {
        const { sync, setChain, setParam, settle } = setup();
        sync.push(chainWith(BASE));
        await settle();
        sync.preview(chainWith(g(4, 6)));
        expect(setChain).toHaveBeenCalledTimes(1);
        // 增益余量节点 id 带结构哈希，归一后再比
        const sent = setParam.mock.calls.map(c =>
            `${c[0]}.${c[1]}`.replace(/^_headroom\.[0-9a-z]+/, '_headroom'),
        );
        expect(sent).toContain('_eq0.bands.4.gain');
        expect(sent).toContain('_headroom.db');
        // 松手整链：与拖动后的原生状态一致 → 跳过
        sync.push(chainWith(g(4, 6)));
        expect(setChain).toHaveBeenCalledTimes(1);
    });

    it('整链在途时拖动不直发参数（可能落到旧链上），改为合并补发', async () => {
        const { sync, setChain, setParam, settle } = setup();
        sync.push(chainWith(BASE));
        sync.preview(chainWith(g(1, 3)));
        expect(setParam).not.toHaveBeenCalled();
        await settle();
        expect(JSON.parse(setChain.mock.calls[1]![0])).toEqual(
            chainWith(g(1, 3)),
        );
    });

    it('结构变了（换了音效）→ 整链', async () => {
        const { sync, setChain, setParam, settle } = setup();
        sync.push(chainWith(BASE));
        await settle();
        sync.preview(chainWith(BASE, PACK_EFFECT.id));
        expect(setParam).not.toHaveBeenCalled();
        expect(setChain).toHaveBeenCalledTimes(2);
    });

    it('失败：原生状态未知，之后的拖动走整链；同一份坏链不自动重试', async () => {
        const { sync, setChain, setParam, rejecters, resolvers } = setup();
        sync.push(chainWith(BASE));
        resolvers.shift();
        rejecters.shift()!(new Error('E_FX_CHAIN'));
        await sync.idle();
        sync.push(chainWith(BASE));
        expect(setChain).toHaveBeenCalledTimes(1);
        sync.preview(chainWith(g(0, 1)));
        expect(setParam).not.toHaveBeenCalled();
        expect(setChain).toHaveBeenCalledTimes(2);
    });

    it('setParam 同步抛错 → 退化为整链', async () => {
        const { sync, setChain, setParam, settle } = setup();
        sync.push(chainWith(BASE));
        await settle();
        setParam.mockImplementation(() => {
            throw new Error('bridge');
        });
        sync.preview(chainWith(g(0, 1)));
        expect(setChain).toHaveBeenCalledTimes(2);
    });

    it('stop 之后什么都不发，待补发的也丢掉', async () => {
        const { sync, setChain, setParam, settle } = setup();
        sync.push(chainWith(BASE));
        sync.push(chainWith(g(0, 1)));
        sync.stop();
        await settle();
        sync.push(chainWith(g(0, 2)));
        sync.preview(chainWith(g(0, 3)));
        expect(setChain).toHaveBeenCalledTimes(1);
        expect(setParam).not.toHaveBeenCalled();
    });

    it('setChain 同步抛错也收口，不冒泡', async () => {
        const sync = new EngineSync({
            setChain: () => {
                throw new Error('no native');
            },
            setParam: () => undefined,
            isPlaying: () => true,
        });
        expect(() => sync.push(chainWith(BASE))).not.toThrow();
        await expect(sync.idle()).resolves.toBeUndefined();
    });
});
