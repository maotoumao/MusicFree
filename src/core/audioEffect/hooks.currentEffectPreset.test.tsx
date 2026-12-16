/**
 * useCurrentEffectPreset：当前音效与旋钮定义（名称 / 图标 / 旋钮列表用）
 * 拖旋钮（只改旋钮值）不重渲染；换音效时更新；旋钮带引擎给的范围、不带当前值
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { atomStore } from '@/utils/atomStore';

import { useCurrentEffectPreset } from './hooks';
import { parseBuiltinList } from './spec/builtins';
import { builtinEffectsAtom, effectStateAtom } from './store';
import { BUILTIN_LIST_JSON } from './testFixtures';

jest.mock('@dr.pogodin/react-native-fs', () => require('./testFakes').fakeFs);
jest.mock('@/infra/paths', () => ({ basePath: '/data' }));

const BASS = 'builtin/fx.bassBoost';
const CONCERT = 'builtin/fx.concert';

let result: ReturnType<typeof useCurrentEffectPreset> = null;
let renders = 0;
let renderer: ReactTestRenderer | undefined;

function Probe() {
    result = useCurrentEffectPreset();
    renders += 1;
    return null;
}

beforeEach(() => {
    atomStore.set(
        builtinEffectsAtom,
        parseBuiltinList(BUILTIN_LIST_JSON)!.effects,
    );
    atomStore.set(effectStateAtom, { presetId: BASS, knobs: {} });
    renders = 0;
    act(() => {
        renderer = create(<Probe />);
    });
});

afterEach(() => {
    act(() => renderer?.unmount());
});

it('给出预设与旋钮定义，不带当前值', () => {
    expect(result?.preset.id).toBe(BASS);
    expect(result?.knobs).toEqual([
        {
            id: 'intensity',
            label: 'intensity',
            builtinLabel: true,
            range: { min: 0, max: 1, step: 0.01 },
        },
    ]);
});

it('拖旋钮（只改旋钮值）不重渲染；换音效、改选「无」时更新', () => {
    const before = renders;
    act(() => {
        atomStore.set(effectStateAtom, {
            presetId: BASS,
            knobs: { [BASS]: { intensity: 0.8 } },
        });
    });
    expect(renders).toBe(before);

    act(() => {
        atomStore.set(effectStateAtom, { presetId: CONCERT, knobs: {} });
    });
    expect(result?.preset.id).toBe(CONCERT);

    act(() => {
        atomStore.set(effectStateAtom, { knobs: {} });
    });
    expect(result).toBeNull();
});
