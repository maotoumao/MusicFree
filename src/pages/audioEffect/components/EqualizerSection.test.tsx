/**
 * 均衡器 tab 的接线与关闭态：
 * - 双击某段归零；⋯ 菜单在预设条右侧，「所有频段归零」归零
 * - 关闭态整块对读屏隐藏，选预设被拦下（否则会顺带打开总开关）
 * 子组件换成占位，只看交给它们的回调
 */
import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { EqualizerSection } from './EqualizerSection';

const mockFx = {
    commitEqBand: jest.fn(),
    resetEq: jest.fn(),
    selectEqPreset: jest.fn(),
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
jest.mock('./EqBandSliders', () => ({ EqBandSliders: 'EqBandSliders' }));
jest.mock('./EqCurve', () => ({ EqCurve: 'EqCurve' }));
jest.mock('./EqLockedCard', () => ({ EqLockedCard: 'EqLockedCard' }));
jest.mock('./EqPresetStrip', () => ({ EqPresetStrip: 'EqPresetStrip' }));

let renderer!: ReactTestRenderer;

function render(disabled = false) {
    act(() => {
        renderer = create(<EqualizerSection disabled={disabled} />);
    });
}

function propsOf(type: string) {
    return renderer.root.findByType(type as never).props;
}

beforeEach(() => {
    jest.clearAllMocks();
});

afterEach(() => {
    act(() => renderer.unmount());
});

it('双击某段：这一段归零', () => {
    render();
    act(() => propsOf('EqBandSliders').onDoubleTap(1));
    expect(mockFx.commitEqBand).toHaveBeenCalledWith(1, 0);
});

it('预设条上的 ⋯ 菜单「所有频段归零」：归零', () => {
    render();
    act(() => propsOf('EqPresetStrip').onMore());
    const items = mockShowActionSheet.mock.calls.at(-1)?.[0].items;
    const reset = items.find(
        (item: { label: string }) =>
            item.label === 'audioEffect.equalizer.resetBands',
    );
    act(() => reset.onPress());
    expect(mockFx.resetEq).toHaveBeenCalledTimes(1);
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
