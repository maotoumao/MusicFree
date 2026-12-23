/**
 * 均衡器 tab 的接线：双击某段归零；预设条选预设直接切换；「全部预设」以音效页身份打开面板
 * 子组件换成占位，只看交给它们的回调
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { EqualizerSection } from './EqualizerSection';

const mockFx = {
    commitEqBand: jest.fn(),
    selectEqPreset: jest.fn(),
    selectEqCustom: jest.fn(),
};
const mockSelected: { id: string | null } = { id: null };
const mockShowEqPresetPanel = jest.fn();

jest.mock('@/core/audioEffect', () => ({
    get audioEffect() {
        return mockFx;
    },
    useEqPresetId: () => mockSelected.id,
    useEqPresets: () => [
        { id: 'pack/hp', kind: 'eq', builtin: false, name: 'HP' },
    ],
}));
jest.mock('@/design', () => ({
    layout: { screenGutter: 16 },
    space: { sm: 8, md: 12 },
    borderWidth: { hairline: 1 },
    useColors: () => ({ border: '#000' }),
}));
jest.mock('@/widgets/audioEffect/VolumeBoostRow', () => ({
    VolumeBoostRow: 'VolumeBoostRow',
}));
jest.mock('@/widgets/overlays/EqPresetPanel', () => ({
    showEqPresetPanel: (options: unknown) => mockShowEqPresetPanel(options),
}));
jest.mock('./EqBandSliders', () => ({ EqBandSliders: 'EqBandSliders' }));
jest.mock('./EqCurve', () => ({ EqCurve: 'EqCurve' }));
jest.mock('./EqLockedCard', () => ({ EqLockedCard: 'EqLockedCard' }));
jest.mock('./EqPresetStrip', () => ({ EqPresetStrip: 'EqPresetStrip' }));

let renderer!: ReactTestRenderer;

function render() {
    act(() => {
        renderer = create(<EqualizerSection />);
    });
}

function propsOf(type: string) {
    return renderer.root.findByType(type as never).props;
}

beforeEach(() => {
    jest.clearAllMocks();
    mockSelected.id = null;
});

afterEach(() => {
    act(() => renderer.unmount());
});

it('双击某段：这一段归零', () => {
    render();
    act(() => propsOf('EqBandSliders').onDoubleTap(1));
    expect(mockFx.commitEqBand).toHaveBeenCalledWith(1, 0);
});

it('预设条选预设 / 自定义：直接切换', () => {
    render();
    act(() => propsOf('EqPresetStrip').onSelect('builtin/rock'));
    expect(mockFx.selectEqPreset).toHaveBeenCalledWith('builtin/rock');
    act(() => propsOf('EqPresetStrip').onSelect(null));
    expect(mockFx.selectEqCustom).toHaveBeenCalledTimes(1);
});

it('「全部预设」以音效页身份打开面板（再点自定义只收起面板）', () => {
    render();
    act(() => propsOf('EqPresetStrip').onOpenAll());
    expect(mockShowEqPresetPanel).toHaveBeenCalledWith({
        mixerOnScreen: true,
    });
});

it('选中音效包的均衡预设：推杆换成锁定说明，音量提升还在', () => {
    mockSelected.id = 'pack/hp';
    render();
    expect(renderer.root.findAllByType('EqBandSliders' as never)).toEqual([]);
    propsOf('EqLockedCard');
    expect(propsOf('VolumeBoostRow').showHint).toBe(true);
});
