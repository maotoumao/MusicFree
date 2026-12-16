/**
 * 均衡器推杆随可用高度伸缩：推杆槽量到多高，推杆就多高（夹在 140–280 之间），视口变矮时能缩回
 * 推杆必须在槽内绝对定位：否则推杆的固定高度会撑住槽的自然高度，伸长后再也缩不回去
 */
import { StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { EqBandSliders } from './EqBandSliders';

/** listRowMinHeight 56：下限 ×2.5、上限 ×5；槽上下各留 space.sm 8 */
const MIN = 140;
const MAX = 280;
const MARGIN = 8;

jest.mock('@/core/audioEffect', () => ({
    audioEffect: {},
    GRAPHIC_EQ: { freqs: [31], minGain: -12, maxGain: 12 },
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

function render() {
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
    const slider = () =>
        renderer.root.find(node => (node.type as unknown) === 'VerticalSlider');
    const slot = renderer.root.find(
        node => typeof node.type === 'string' && !!node.props.onLayout,
    );
    const layoutSlot = (height: number) =>
        act(() => {
            slot.props.onLayout({ nativeEvent: { layout: { height } } });
        });
    return { slider, layoutSlot };
}

it('推杆高度跟随槽高伸长，再变矮时缩回，夹在上下限之间', () => {
    const { slider, layoutSlot } = render();
    expect(slider().props.height).toBe(MIN);

    layoutSlot(600);
    expect(slider().props.height).toBe(MAX);

    layoutSlot(228 + MARGIN * 2);
    expect(slider().props.height).toBe(228);

    layoutSlot(156 + MARGIN * 2);
    expect(slider().props.height).toBe(156);

    layoutSlot(100);
    expect(slider().props.height).toBe(MIN);
});

it('推杆在槽内绝对定位，不参与槽的自然高度', () => {
    const { slider } = render();
    const box = slider().parent!;
    const style = StyleSheet.flatten(box.props.style);
    expect(style.position).toBe('absolute');
    expect(style.top).toBe(MARGIN);
});
