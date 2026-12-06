/**
 * 歌词行的渲染：旧歌词的子节点与改动前一致；逐字行按片段拆开、颜色随歌词时钟；
 * 片段不合用或渲染出错时退回整行文字
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ClockedLyricLine, PlainLyricLine } from './LyricLineView';

import type { LyricLine } from '@/types';
import type { SharedValue } from 'react-native-reanimated';

// 样式与派生值在渲染时同步求一次：足够核对「某一时刻该是什么颜色」
jest.mock('react-native-reanimated', () => {
    const { Text } = jest.requireActual('react-native');
    return {
        __esModule: true,
        default: { Text },
        useSharedValue: (value: unknown) => ({ value }),
        useDerivedValue: (compute: () => unknown) => ({ value: compute() }),
        useAnimatedStyle: (compute: () => unknown) => compute(),
        withTiming: (value: unknown) => value,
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

const DIM = 'rgba(255, 255, 255, 0.78)';
const ACTIVE = 'rgba(255, 128, 0, 1)';

const baseProps = {
    index: 0,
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

function clockAt(value: number): SharedValue<number> {
    return { value } as SharedValue<number>;
}

let renderer!: ReactTestRenderer;

function render(element: React.ReactElement) {
    act(() => {
        renderer = create(element);
    });
    return renderer.toJSON() as unknown as {
        props: { style: unknown };
        children: unknown[];
    };
}

afterEach(() => {
    act(() => renderer.unmount());
});

/** 把渲染结果里的文字按顺序拼起来 */
function textOf(node: unknown): string {
    if (typeof node === 'string') {
        return node;
    }
    if (node && typeof node === 'object' && 'children' in node) {
        return ((node as { children: unknown[] | null }).children ?? [])
            .map(textOf)
            .join('');
    }
    return '';
}

/** 取每个带颜色的子片段：[文字, 颜色] */
function spansOf(node: {
    children: unknown[];
}): [text: string, color: string][] {
    return node.children
        .filter(
            (child): child is { props: { style: { color: string } } } =>
                typeof child === 'object' && child !== null,
        )
        .map(child => [textOf(child), child.props.style.color]);
}

describe('PlainLyricLine', () => {
    it('没有音译：子节点仍是一整段字符串（与逐字歌词加入前一致）', () => {
        const line: LyricLine = { time: 1, text: '原文', translation: '译文' };
        expect(
            render(<PlainLyricLine {...baseProps} line={line} />).children,
        ).toEqual(['原文']);
        expect(
            render(
                <PlainLyricLine {...baseProps} line={line} showTranslation />,
            ).children,
        ).toEqual(['原文\n译文']);
    });

    it('显示音译：音译在原文上方、用小一档的字号，译文仍在下方', () => {
        const line: LyricLine = {
            time: 1,
            text: '原文',
            translation: '译文',
            romanization: 'yuan wen',
        };
        const tree = render(
            <PlainLyricLine
                {...baseProps}
                line={line}
                showTranslation
                showRomanization
            />,
        );
        expect(textOf(tree)).toBe('yuan wen\n原文\n译文');
        const romanization = tree.children[0] as { props: { style: unknown } };
        expect(romanization.props.style).toEqual(baseProps.romanizationSize);
    });

    it('开了音译但这一行没有：不多出空行', () => {
        const line: LyricLine = { time: 1, text: '原文' };
        expect(
            render(
                <PlainLyricLine {...baseProps} line={line} showRomanization />,
            ).children,
        ).toEqual(['原文']);
    });

    it('文字字段不是字符串：按没有处理，不把对象当子节点渲染', () => {
        const line = {
            time: 1,
            text: '原文',
            translation: { bad: true },
            romanization: 42,
        } as unknown as LyricLine;
        expect(
            render(
                <PlainLyricLine
                    {...baseProps}
                    line={line}
                    showTranslation
                    showRomanization
                />,
            ).children,
        ).toEqual(['原文']);
    });
});

describe('ClockedLyricLine', () => {
    const line: LyricLine = {
        time: 10,
        end: 14,
        text: '星の海',
        translation: '星之海',
        romanization: 'hoshi no umi',
        textSegments: [
            { time: 10, end: 11, text: '星' },
            { time: 11, end: 12, text: 'の' },
            { time: 12, text: '海' },
        ],
        romanizationSegments: [
            { time: 10, end: 11, text: 'hoshi ' },
            { time: 11, end: 12, text: 'no ' },
            { time: 12, end: 13, text: 'umi' },
        ],
    };
    const clocked = {
        ...baseProps,
        line,
        start: 10,
        liveEnd: 16,
        textEnd: 14,
        karaoke: true,
    };

    it('逐字：唱完的片段是高亮色，正在唱的在两色之间，没唱到的是普通色', () => {
        const tree = render(
            <ClockedLyricLine {...clocked} clock={clockAt(11.5)} />,
        );
        expect(textOf(tree)).toBe('星の海');
        const [first, second, third] = spansOf(tree);
        expect(first).toEqual(['星', ACTIVE]);
        expect(second?.[0]).toBe('の');
        expect(second?.[1]).toBe('rgba(255, 192, 128, 0.89)');
        expect(third).toEqual(['海', DIM]);
    });

    it('末尾片段没给结束时刻：用行的结束时刻补', () => {
        // 「海」12 → 14，13 时过半
        const tree = render(
            <ClockedLyricLine {...clocked} clock={clockAt(13)} />,
        );
        expect(spansOf(tree)[2]?.[1]).toBe('rgba(255, 192, 128, 0.89)');
    });

    it('还没唱到：全是普通色；唱完之后：片段一起回到普通色', () => {
        const before = render(
            <ClockedLyricLine {...clocked} clock={clockAt(9)} />,
        );
        expect(spansOf(before).map(([, color]) => color)).toEqual([
            DIM,
            DIM,
            DIM,
        ]);
        expect((before.props.style as { color: string }[]).pop()?.color).toBe(
            DIM,
        );
        const after = render(
            <ClockedLyricLine {...clocked} clock={clockAt(20)} />,
        );
        expect(spansOf(after).map(([, color]) => color)).toEqual([
            DIM,
            DIM,
            DIM,
        ]);
    });

    it('片段都唱完但行还没结束：整行保持高亮', () => {
        const tree = render(
            <ClockedLyricLine {...clocked} clock={clockAt(15)} />,
        );
        expect(spansOf(tree).map(([, color]) => color)).toEqual([
            ACTIVE,
            ACTIVE,
            ACTIVE,
        ]);
        expect((tree.props.style as { color: string }[]).pop()?.color).toBe(
            ACTIVE,
        );
    });

    it('音译同步逐字，排在原文上方；译文整行在下方', () => {
        const tree = render(
            <ClockedLyricLine
                {...clocked}
                showTranslation
                showRomanization
                clock={clockAt(11.5)}
            />,
        );
        expect(textOf(tree)).toBe('hoshi no umi\n星の海\n星之海');
        const romanization = tree.children[0] as { children: unknown[] };
        expect(spansOf(romanization)).toEqual([
            ['hoshi ', ACTIVE],
            ['no ', 'rgba(255, 192, 128, 0.89)'],
            ['umi', DIM],
        ]);
    });

    it('没有片段的行：整行文字，颜色按本行起止由时钟决定', () => {
        const plain: LyricLine = { time: 10, end: 14, text: '啦啦啦' };
        const live = render(
            <ClockedLyricLine
                {...clocked}
                line={plain}
                liveEnd={14}
                clock={clockAt(12)}
            />,
        );
        expect(live.children).toEqual(['啦啦啦']);
        expect((live.props.style as { color: string }[]).pop()?.color).toBe(
            ACTIVE,
        );
        const ended = render(
            <ClockedLyricLine
                {...clocked}
                line={plain}
                liveEnd={14}
                clock={clockAt(14)}
            />,
        );
        expect((ended.props.style as { color: string }[]).pop()?.color).toBe(
            DIM,
        );
    });

    it('片段拼不回整行文字：退回整行文字，不显示错字', () => {
        const broken: LyricLine = {
            ...line,
            textSegments: [{ time: 10, text: '别的字' }],
        };
        const tree = render(
            <ClockedLyricLine {...clocked} line={broken} clock={clockAt(11)} />,
        );
        expect(tree.children).toEqual(['星の海']);
    });

    it('没轮到片段预算（karaoke 为 false）：整行文字', () => {
        const tree = render(
            <ClockedLyricLine
                {...clocked}
                karaoke={false}
                clock={clockAt(11)}
            />,
        );
        expect(tree.children).toEqual(['星の海']);
    });

    it('渲染途中抛错：退回整行渲染，不白屏', () => {
        const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
        const hostile = {
            time: 10,
            text: '星の海',
            get textSegments(): never {
                throw new Error('插件数据异常');
            },
        } as unknown as LyricLine;
        const tree = render(
            <ClockedLyricLine
                {...clocked}
                line={hostile}
                clock={clockAt(11)}
            />,
        );
        expect(tree.children).toEqual(['星の海']);
        spy.mockRestore();
    });
});
