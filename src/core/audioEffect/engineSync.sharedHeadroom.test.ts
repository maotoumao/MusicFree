/**
 * EngineSync 回归：暂停（引擎不处理、参数积压在队列里）时拖动，随后换成结构不同的链再恢复播放，
 * 积压的增益余量参数不能落到新链上：
 * - 关态链的共用余量用独立 id _sharedHeadroom
 * - 开态链的余量 id 带中间节点结构的哈希（_headroom.<hash>），结构变了 id 跟着变，引擎按 id 找不到就丢
 * 积压的均衡段参数仍会落到新链同 id 节点（引擎层既有欠账），这里不测
 */
import { EngineSync } from './engineSync';
import { builtinEffectPreset, parseBuiltinList } from './spec/builtins';
import { composeChain, isHeadroomNodeId } from './spec/compose';
import { BUILTIN_LIST_JSON } from './testFixtures';

import type { EffectChain, EffectPreset } from './spec/types';

const BUILTINS = new Map<string, EffectPreset>(
    parseBuiltinList(BUILTIN_LIST_JSON)!
        .effects.map(builtinEffectPreset)
        .map(p => [p.id, p]),
);

function chainWith(
    gains: number[],
    effectId?: string,
    volumeBoostDb?: number,
): EffectChain {
    return composeChain(
        {
            eq: { gains },
            effect: effectId ? { presetId: effectId } : {},
            volumeBoostDb,
        },
        id => BUILTINS.get(id),
    );
}

function setup() {
    const engine = new PausedEngine();
    const sync = new EngineSync({
        setChain: json => engine.setChain(json),
        setParam: (node, param, value) => engine.setParam(node, param, value),
    });
    return { engine, sync };
}

/** 暂停中的引擎替身：整链立即替换，参数先排队、恢复时按 id 落到当时的链上（找不到的丢掉） */
class PausedEngine {
    chain: EffectChain = { version: 1, nodes: [] };
    queue: [string, string, number][] = [];

    setChain(json: string): Promise<void> {
        this.chain = JSON.parse(json);
        return Promise.resolve();
    }

    setParam(node: string, param: string, value: number): void {
        this.queue.push([node, param, value]);
    }

    resume(): void {
        for (const [id, param, value] of this.queue) {
            const node = this.chain.nodes.find(n => n.id === id);
            if (node) {
                setPath(
                    node as unknown as Record<string, unknown>,
                    param,
                    value,
                );
            }
        }
        this.queue = [];
    }
}

/** 按 fxSetParam 的寻址（`db`、`bands.<i>.<field>`）改节点上已有的数值；找不到的丢掉 */
function setPath(
    node: Record<string, unknown>,
    param: string,
    value: number,
): void {
    const parts = param.split('.');
    let target: Record<string, unknown> | undefined = node;
    for (const part of parts.slice(0, -1)) {
        const next: unknown = target?.[part];
        target =
            typeof next === 'object' && next !== null
                ? (next as Record<string, unknown>)
                : undefined;
    }
    const last = parts[parts.length - 1]!;
    if (target && typeof target[last] === 'number') {
        target[last] = value;
    }
}

describe('EngineSync：新链不被积压的 _headroom 参数改写', () => {
    it('拖动 → 切原声 → 恢复：关态链仍是 _sharedHeadroom −3 dB', async () => {
        const { engine, sync } = setup();
        const base = [0, 0, 0, -1, 0, 0, 0, 0, 0, 0];
        sync.push(chainWith(base));
        await sync.idle();
        // 暂停中拖动：参数差（含 _headroom.<hash>.db）进了引擎队列
        sync.preview(chainWith([0, 0, 0, 12, 0, 0, 0, 0, 0, 0]));
        const queued = engine.queue.map(([node]) => node);
        expect(queued.some(isHeadroomNodeId)).toBe(true);
        // 切回原声：结构变了，整链替换成关态链
        sync.push(chainWith(Array(10).fill(0)));
        await sync.idle();
        engine.resume();
        expect(engine.chain.nodes).toEqual([
            { id: '_sharedHeadroom', type: 'gain', bypass: false, db: -3 },
        ]);
        expect(engine.chain.nodes.some(n => queued.includes(n.id))).toBe(false);
    });

    it('拖动 → 换到结构不同的开态链（图形均衡 → 加内置音效）→ 恢复：新链的增益余量仍是编排值', async () => {
        const { engine, sync } = setup();
        const dragged = [0, 0, 0, 12, 0, 0, 0, 0, 0, 0];
        sync.push(chainWith([0, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
        await sync.idle();
        // 暂停中拖动：增益余量参数进了引擎队列
        sync.preview(chainWith(dragged));
        const queuedHeadroom = engine.queue.filter(([node]) =>
            isHeadroomNodeId(node),
        );
        expect(queuedHeadroom).toHaveLength(1);
        // 选内置音效：结构变了，整链替换；均衡段与拖动后相同，排除均衡段积压参数的干扰
        const target = chainWith(dragged, 'builtin/fx.concert');
        const targetHeadroom = target.nodes[0]!;
        expect(isHeadroomNodeId(targetHeadroom.id)).toBe(true);
        expect(targetHeadroom.type === 'gain' && targetHeadroom.db).not.toBe(
            queuedHeadroom[0]![2],
        );
        // 积压参数的 node id 与新链的增益余量 id 不同
        expect(queuedHeadroom[0]![0]).not.toBe(targetHeadroom.id);
        sync.push(target);
        await sync.idle();
        engine.resume();
        expect(engine.chain.nodes[0]).toEqual(targetHeadroom);
        expect(engine.chain).toEqual(target);
    });

    it.each([
        ['原声', Array(10).fill(0)],
        ['开着均衡', [0, 0, 0, -12, 0, 0, 0, 0, 0, 0]],
    ])(
        '音量提升（%s）：暂停中调高 → 归 0 → 调低，恢复后停在最后那格',
        async (_name, gains) => {
            const { engine, sync } = setup();
            sync.push(chainWith(gains, undefined, 2));
            await sync.idle();
            for (const boost of [6, 0, 1]) {
                sync.preview(chainWith(gains, undefined, boost));
                await sync.idle();
            }
            engine.resume();
            expect(engine.chain).toEqual(chainWith(gains, undefined, 1));
        },
    );
});
