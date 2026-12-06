/**
 * 静态行与整行渲染（PlainLyricLine）在高亮进度为 0 时是同一个样子：文字结构、样式都一致，
 * 一行在两者之间换来换去时高度与观感不变；以及 PlainLyricLine 挂载时进度从哪起步
 */
import { StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PlainLyricLine, StaticLyricLine } from './LyricLineView';

import type { LyricLine } from '@/types';

const mockWithTiming = jest.fn((value: number) => value);

jest.mock('react-native-reanimated', () => {
    const { Text } = jest.requireActual('react-native');
    return {
        __esModule: true,
        default: { Text },
        useSharedValue: (value: unknown) => ({ value }),
        useDerivedValue: (compute: () => unknown) => ({ value: compute() }),
        useAnimatedStyle: (compute: () => unknown) => compute(),
        withTiming: (value: number) => mockWithTiming(value),
        interpolate: (value: number, _input: number[], output: number[]) =>
            (output[0] ?? 0) + ((output[1] ?? 0) - (output[0] ?? 0)) * value,
        interpolateColor: (value: number, _input: number[], output: string[]) =>
            value >= 1 ? output[1] : output[0],
    };
});
jest.mock('@/design', () => ({
    duration: { base: 250 },
    easing: { standard: undefined },
    fontWeight: { medium: '500' },
    space: { sm: 8, md: 12, lg: 16 },
}));

interface Rendered {
    type: string;
    props: {
        style: unknown;
        allowFontScaling?: boolean;
        onLayout: (event: unknown) => void;
    };
    children: unknown[];
}

const DIM = 'rgba(255, 255, 255, 0.78)';
const ACTIVE = 'rgba(255, 128, 0, 1)';

const baseProps = {
    index: 7,
    showTranslation: false,
    showRomanization: false,
    active: false,
    dimColor: DIM,
    activeColor: ACTIVE,
    textSize: { fontSize: 17, lineHeight: 24 },
    romanizationSize: { fontSize: 15, lineHeight: 21 },
    attached: false,
    onLayout: () => {},
};

const full: LyricLine = {
    time: 1,
    text: '原文',
    translation: '译文',
    romanization: 'yuan wen',
};

let renderer: ReactTestRenderer | null = null;

/** 首次渲染的结果（effect 已跑，但没有再渲染：样式反映的是挂载那一刻的进度） */
function render(element: React.ReactElement): Rendered {
    if (renderer) {
        const previous = renderer;
        act(() => previous.unmount());
    }
    act(() => {
        renderer = create(element);
    });
    return renderer?.toJSON() as unknown as Rendered;
}

function styleOf(node: Rendered): Record<string, unknown> {
    return StyleSheet.flatten(node.props.style as never) as Record<
        string,
        unknown
    >;
}

beforeEach(() => {
    mockWithTiming.mockClear();
});

afterEach(() => {
    if (renderer) {
        const previous = renderer;
        act(() => previous.unmount());
        renderer = null;
    }
});

describe('StaticLyricLine 与进度为 0 的 PlainLyricLine 一致', () => {
    const variants: [name: string, props: Partial<typeof baseProps>][] = [
        ['只有原文', {}],
        ['显示译文', { showTranslation: true }],
        ['显示音译', { showRomanization: true }],
        ['译文 + 音译', { showTranslation: true, showRomanization: true }],
        ['背景行贴着上一行', { attached: true, showTranslation: true }],
    ];

    it.each(variants)('%s：子节点与样式相同', (_name, props) => {
        const plain = render(
            <PlainLyricLine {...baseProps} {...props} line={full} />,
        );
        const fixed = render(
            <StaticLyricLine {...baseProps} {...props} line={full} />,
        );
        expect(fixed.type).toBe(plain.type);
        expect(fixed.children).toEqual(plain.children);
        expect(fixed.props.allowFontScaling).toBe(false);
        expect(plain.props.allowFontScaling).toBe(false);
        // 整行渲染多一个 transform，进度为 0 时是 scale 1（等于没有）
        const { transform, ...plainStyle } = styleOf(plain);
        expect(transform).toEqual([{ scale: 1 }]);
        expect(styleOf(fixed)).toEqual(plainStyle);
        expect(styleOf(fixed).color).toBe(DIM);
    });

    it('文字字段不是字符串：两者都按没有处理', () => {
        const hostile = {
            time: 1,
            text: '原文',
            translation: { bad: true },
            romanization: 42,
        } as unknown as LyricLine;
        const props = { showTranslation: true, showRomanization: true };
        const plain = render(
            <PlainLyricLine {...baseProps} {...props} line={hostile} />,
        );
        const fixed = render(
            <StaticLyricLine {...baseProps} {...props} line={hostile} />,
        );
        expect(fixed.children).toEqual(['原文']);
        expect(plain.children).toEqual(['原文']);
    });

    it('原文为空 / 不是字符串：渲染成空行，不崩', () => {
        const empty = { time: 1, text: undefined } as unknown as LyricLine;
        const plain = render(<PlainLyricLine {...baseProps} line={empty} />);
        const fixed = render(<StaticLyricLine {...baseProps} line={empty} />);
        expect(fixed.children).toEqual(plain.children);
    });

    it('布局回调：与整行渲染一样报「行号、y、高」', () => {
        const onLayout = jest.fn();
        const event = { nativeEvent: { layout: { y: 96, height: 48 } } };
        render(
            <StaticLyricLine {...baseProps} line={full} onLayout={onLayout} />,
        ).props.onLayout(event);
        render(
            <PlainLyricLine {...baseProps} line={full} onLayout={onLayout} />,
        ).props.onLayout(event);
        expect(onLayout.mock.calls).toEqual([
            [7, 96, 48],
            [7, 96, 48],
        ]);
    });

    it('静态行不看当前行与高亮色：传了也还是普通色、不放大', () => {
        const fixed = render(
            <StaticLyricLine {...baseProps} line={full} active />,
        );
        expect(styleOf(fixed).color).toBe(DIM);
        expect(styleOf(fixed).transform).toBeUndefined();
        expect(mockWithTiming).not.toHaveBeenCalled();
    });
});

describe('PlainLyricLine 挂载时的高亮进度', () => {
    it('默认：当前行直接是高亮的（打开页面不播淡入）', () => {
        const tree = render(
            <PlainLyricLine {...baseProps} line={full} active />,
        );
        expect(styleOf(tree).color).toBe(ACTIVE);
        expect(styleOf(tree).transform).toEqual([{ scale: 1.05 }]);
    });

    it('fadeIn：当前行从普通色起步（与它替换掉的静态行一致），再过渡到高亮', () => {
        const tree = render(
            <PlainLyricLine {...baseProps} line={full} active fadeIn />,
        );
        expect(styleOf(tree).color).toBe(DIM);
        expect(styleOf(tree).transform).toEqual([{ scale: 1 }]);
        expect(mockWithTiming).toHaveBeenLastCalledWith(1);
    });

    it('非当前行：有没有 fadeIn 都是普通色', () => {
        for (const fadeIn of [false, true]) {
            const tree = render(
                <PlainLyricLine {...baseProps} line={full} fadeIn={fadeIn} />,
            );
            expect(styleOf(tree).color).toBe(DIM);
            expect(mockWithTiming).toHaveBeenLastCalledWith(0);
        }
    });
});
