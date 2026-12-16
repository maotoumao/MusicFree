/**
 * 均衡器 tab 的撤销接线与关闭态：
 * - 双击某段归零、菜单「所有频段归零」都记一步撤销
 * - 关闭态整块对读屏隐藏，选预设被拦下（否则会顺带打开总开关）
 * - 撤销历史归页面持有：本组件重挂（平板旋转时 PaperPane 多 / 少包一层）后历史仍在
 * 子组件换成占位，只看交给它们的回调；撤销历史用真实 hook，由宿主（代替页面）持有
 */
import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useEqHistory } from '../hooks/useEqHistory';

import { EqualizerSection } from './EqualizerSection';

import type { EqState } from '@/core/audioEffect';

const mockEq: { state: EqState } = { state: { gains: [0, 0, 0] } };
const mockFx = {
    getEqSnapshot: jest.fn(() => ({ gains: [...mockEq.state.gains] })),
    restoreEq: jest.fn((snapshot: EqState) => {
        mockEq.state = snapshot;
    }),
    commitEqBand: jest.fn((index: number, db: number) => {
        const gains = [...mockEq.state.gains];
        gains[index] = db;
        mockEq.state = { gains };
    }),
    resetEq: jest.fn(() => {
        mockEq.state = { gains: [0, 0, 0] };
    }),
    selectEqPreset: jest.fn((presetId: string) => {
        mockEq.state = { ...mockEq.state, presetId };
    }),
    selectEqCustom: jest.fn(),
    exportEq: jest.fn(),
};
const mockShowActionSheet = jest.fn();

jest.mock('@/core/audioEffect', () => ({
    get audioEffect() {
        return mockFx;
    },
    useEqPresetId: () => null,
    useEqPresets: () => [],
}));
jest.mock('@react-navigation/native', () => ({ useFocusEffect: () => {} }));
jest.mock('@/design', () => ({
    layout: { screenGutter: 16 },
    opacity: { disabled: 0.4 },
    space: { sm: 8, md: 12 },
}));
jest.mock('@/i18n', () => ({ useT: () => (key: string) => key }));
jest.mock('@/widgets/hooks/usePresetLabel', () => ({
    usePresetLabel: () => (p: { name: string }) => p.name,
}));
jest.mock('@/widgets/hooks/useShareExport', () => ({
    useShareExport: () => jest.fn(),
}));
jest.mock('@/widgets/overlays/ActionSheetPanel', () => ({
    showActionSheetPanel: (options: unknown) => mockShowActionSheet(options),
}));
jest.mock('@/widgets/overlays/EqPresetPanel', () => ({
    showEqPresetPanel: jest.fn(),
}));
/** EqualizerSection 挂载次数（借 useEqCompare 的替身记） */
let mockMounts = 0;
jest.mock('../hooks/useEqCompare', () => {
    const { useEffect } = jest.requireActual('react');
    return {
        useEqCompare: () => {
            useEffect(() => {
                mockMounts += 1;
            }, []);
            return { comparing: false, start: () => {}, stop: () => {} };
        },
    };
});
jest.mock('./EqBandSliders', () => ({ EqBandSliders: 'EqBandSliders' }));
jest.mock('./EqCurve', () => ({ EqCurve: 'EqCurve' }));
jest.mock('./EqLockedCard', () => ({ EqLockedCard: 'EqLockedCard' }));
jest.mock('./EqPresetStrip', () => ({ EqPresetStrip: 'EqPresetStrip' }));
jest.mock('./EqToolbar', () => ({ EqToolbar: 'EqToolbar' }));

let renderer!: ReactTestRenderer;

/** 代替音效页：持有撤销历史；wrapped 模拟横屏平板 PaperPane 多包的那层（切换即重挂本组件） */
function Host({
    disabled = false,
    wrapped = false,
}: {
    disabled?: boolean;
    wrapped?: boolean;
}) {
    const history = useEqHistory();
    const section = <EqualizerSection history={history} disabled={disabled} />;
    return wrapped ? <View>{section}</View> : section;
}

function render(disabled = false) {
    act(() => {
        renderer = create(<Host disabled={disabled} />);
    });
}

function propsOf(type: string) {
    return renderer.root.findByType(type as never).props;
}

beforeEach(() => {
    mockEq.state = { gains: [0, 0, 0] };
    jest.clearAllMocks();
});

afterEach(() => {
    act(() => renderer.unmount());
});

it('双击某段：这一段归零并记一步撤销', () => {
    mockEq.state = { gains: [0, 4, 0] };
    render();
    act(() => propsOf('EqBandSliders').onDoubleTap(1));
    expect(mockFx.commitEqBand).toHaveBeenCalledWith(1, 0);
    expect(propsOf('EqToolbar').canUndo).toBe(true);

    act(() => propsOf('EqToolbar').onUndo());
    expect(mockFx.restoreEq).toHaveBeenLastCalledWith({ gains: [0, 4, 0] });
});

it('菜单「所有频段归零」：归零并记一步撤销', () => {
    mockEq.state = { gains: [2, 0, -3] };
    render();
    act(() => propsOf('EqToolbar').onMore());
    const items = mockShowActionSheet.mock.calls.at(-1)?.[0].items;
    const reset = items.find(
        (item: { label: string }) =>
            item.label === 'audioEffect.equalizer.resetBands',
    );
    act(() => reset.onPress());
    expect(mockFx.resetEq).toHaveBeenCalledTimes(1);
    expect(propsOf('EqToolbar').canUndo).toBe(true);
});

it('重挂（旋转换了包裹层）后撤销历史仍在', () => {
    mockEq.state = { gains: [0, 4, 0] };
    render();
    act(() => propsOf('EqBandSliders').onDoubleTap(1));
    const mounts = mockMounts;

    act(() => renderer.update(<Host wrapped />));
    // 确实重挂了
    expect(mockMounts).toBe(mounts + 1);
    expect(propsOf('EqToolbar').canUndo).toBe(true);
    act(() => propsOf('EqToolbar').onUndo());
    expect(mockFx.restoreEq).toHaveBeenLastCalledWith({ gains: [0, 4, 0] });
});

it('开着时选预设照常切换', () => {
    render();
    act(() => propsOf('EqPresetStrip').onSelect('builtin/rock'));
    expect(mockFx.selectEqPreset).toHaveBeenCalledWith('builtin/rock');
});

it('关闭态：整块对读屏隐藏，选预设被拦下', () => {
    render(true);
    const root = renderer.root.findAllByType(View)[0]!;
    expect(root.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(root.props.accessibilityElementsHidden).toBe(true);
    expect(root.props.pointerEvents).toBe('none');

    act(() => propsOf('EqPresetStrip').onSelect('builtin/rock'));
    act(() => propsOf('EqPresetStrip').onSelect(null));
    expect(mockFx.selectEqPreset).not.toHaveBeenCalled();
    expect(mockFx.selectEqCustom).not.toHaveBeenCalled();
});
