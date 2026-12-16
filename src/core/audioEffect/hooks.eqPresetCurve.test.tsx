/**
 * useEqPresetCurve：任一均衡预设的频响（迷你曲线用）
 * null = 自定义：正在用自定义取当前曲线，选着预设时取切回自定义会恢复的快照；选具体预设时拖频段不重渲染
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { atomStore } from '@/utils/atomStore';

import { useEqCurve, useEqPresetCurve } from './hooks';
import { GRAPHIC_EQ } from './spec/limits';
import { builtinEqCurve } from './spec/presets';
import { eqStateAtom } from './store';

jest.mock('@dr.pogodin/react-native-fs', () => require('./testFakes').fakeFs);
jest.mock('@/infra/paths', () => ({ basePath: '/data' }));

/** 取在 10 段中心：相邻段有重叠，中心处的响应接近（不等于）该段增益 */
const FREQS = GRAPHIC_EQ.freqs;
const results: Record<string, number[]> = {};
const renders: Record<string, number> = {};

function Probe({ id, presetId }: { id: string; presetId: string | null }) {
    results[id] = useEqPresetCurve(presetId, FREQS);
    renders[id] = (renders[id] ?? 0) + 1;
    return null;
}

/** 当前均衡器的曲线（对照用） */
function Current() {
    results.current = useEqCurve(FREQS);
    return null;
}

let renderer: ReactTestRenderer | undefined;

function mount() {
    act(() => {
        renderer = create(
            <>
                <Probe id="custom" presetId={null} />
                <Probe id="rock" presetId="builtin/rock" />
                <Probe id="missing" presetId="gone/x" />
                <Current />
            </>,
        );
    });
}

afterEach(() => {
    act(() => renderer?.unmount());
    for (const key of Object.keys(renders)) delete renders[key];
});

it('内置预设与选中它时的 useEqCurve 一致；查不到的按平直', () => {
    atomStore.set(eqStateAtom, {
        gains: [...builtinEqCurve('builtin/rock')!],
        presetId: 'builtin/rock',
    });
    mount();
    expect(results.rock).toEqual(results.current);
    expect(results.rock!.some(db => Math.abs(db) > 1)).toBe(true);
    expect(results.missing).toEqual(Array(10).fill(0));
});

it('自定义：正在用自定义取当前曲线；选着预设时取快照，拖动不重渲染预设那条', () => {
    const custom = [6, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    atomStore.set(eqStateAtom, { gains: custom });
    mount();
    expect(results.custom![0]).toBeGreaterThan(4);

    // 切到预设：快照槽是原来的自定义曲线
    act(() => {
        atomStore.set(eqStateAtom, {
            gains: [...builtinEqCurve('builtin/rock')!],
            presetId: 'builtin/rock',
            customGains: custom,
        });
    });
    expect(results.custom![0]).toBeGreaterThan(4);

    const rockRenders = renders.rock;
    act(() => {
        atomStore.set(eqStateAtom, { gains: [0, 0, -6, 0, 0, 0, 0, 0, 0, 0] });
    });
    expect(renders.rock).toBe(rockRenders);
    expect(results.custom![2]).toBeLessThan(-4);
});
