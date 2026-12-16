/**
 * 均衡器推杆的命中区：宽度交给布局取整列宽（封顶 hitTarget），不在 JS 里按行宽算
 * 旧做法 Math.floor(行宽 / 列数) 让每列命中区比列窄一点，相邻推杆之间留下 1–2 物理像素按不动的死缝
 */
import { StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { EqBandSliders } from './EqBandSliders';

const HIT_TARGET = 44;

jest.mock('@/core/audioEffect', () => ({
    audioEffect: {},
    GRAPHIC_EQ: { freqs: [31, 62, 125], minGain: -12, maxGain: 12 },
    useEqBandGain: () => 0,
}));
jest.mock('@/design', () => ({
    borderWidth: { hairline: 1 },
    layout: { hitTarget: 44, listRowMinHeight: 56 },
    space: { xs: 4, sm: 8, '2xl': 32 },
    useColors: () => ({ border: '#000' }),
}));
jest.mock('@/i18n', () => ({ useT: () => (key: string) => key }));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/components/ui/VerticalSlider', () => ({
    VerticalSlider: 'VerticalSlider',
}));
jest.mock('react-native-svg', () => ({
    __esModule: true,
    default: 'Svg',
    Line: 'Line',
}));

const noop = () => {};

it('每根推杆的命中区占满整列（封顶 hitTarget），不传按行宽算出的固定宽度', () => {
    let renderer!: ReactTestRenderer;
    act(() => {
        renderer = create(
            <EqBandSliders
                disabled={false}
                onDragStart={noop}
                onDragEnd={noop}
                onDragCancel={noop}
                onDoubleTap={noop}
            />,
        );
    });
    const sliders = renderer.root.findAll(
        node => (node.type as unknown) === 'VerticalSlider',
    );
    expect(sliders).toHaveLength(3);
    for (const slider of sliders) {
        expect(slider.props.hitWidth).toBeUndefined();
        const style = StyleSheet.flatten(slider.props.style);
        expect(style.width).toBe('100%');
        expect(style.maxWidth).toBe(HIT_TARGET);
    }
});
