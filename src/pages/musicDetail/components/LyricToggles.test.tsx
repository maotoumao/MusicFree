/**
 * 歌词画布右下角的「音译」「翻译」开关：竖排、音译在上翻译在下，各自只在当前歌曲有对应内容时出现；
 * 开 = 强调色淡圆底 + 强调色字形，关 = 空心发丝圈 + 次级色字形，并按 togglebutton 的 checked 报给读屏；
 * 点按翻转对应配置
 */
import { StyleSheet } from 'react-native';
import {
    act,
    create,
    type ReactTestInstance,
    type ReactTestRenderer,
} from 'react-test-renderer';

import { LyricToggles } from './LyricToggles';

const mockLyric = { hasTranslation: false, hasRomanization: false };
const mockConfig: Record<string, unknown> = {};
const mockSet = jest.fn();
const mockColors = {
    coverAccent: '#ff6f3c',
    coverBorder: 'rgba(255, 255, 255, 0.16)',
};
const mockPressIn = jest.fn();
const mockPressOut = jest.fn();

jest.mock('react-native-reanimated', () => {
    const { View } = jest.requireActual('react-native');
    return { __esModule: true, default: { View } };
});
jest.mock('@/components/hooks/usePressAnimation', () => ({
    usePressAnimation: (scale: number) => ({
        animatedStyle: { transform: [{ scale }] },
        onPressIn: mockPressIn,
        onPressOut: mockPressOut,
    }),
}));
jest.mock('@/components/ui/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@/core/config', () => ({
    config: { set: (key: string, value: unknown) => mockSet(key, value) },
    useConfig: (key: string) => mockConfig[key],
}));
jest.mock('@/core/lyric', () => ({ useLyric: () => mockLyric }));
jest.mock('@/design', () => ({
    borderWidth: { hairline: 1 },
    iconSize: { md: 20 },
    layout: { hitTarget: 44, controlHeight: { sm: 36 } },
    pressScale: { compact: 0.9 },
    radius: { full: 9999 },
    space: { md: 12 },
    useColors: () => mockColors,
}));
jest.mock('@/i18n', () => ({ useT: () => (key: string) => key }));

interface Toggle {
    label: string;
    role: string;
    checked: boolean;
    icon: string;
    glyphSize: number;
    glyphColor: string;
    /** 命中壳（Pressable）与可见圆底的样式，已压平 */
    shell: Record<string, unknown>;
    disc: Record<string, unknown>;
    press: () => void;
    pressIn: () => void;
    pressOut: () => void;
}

let renderer!: ReactTestRenderer;

function render() {
    act(() => {
        renderer = create(<LyricToggles />);
    });
}

function flatten(style: unknown): Record<string, unknown> {
    return (StyleSheet.flatten(style as never) ?? {}) as Record<
        string,
        unknown
    >;
}

/** Pressable 本体：拿到的是我们传进去的那份 props（内部包装层也带同样的 props，只取最外一层） */
function isPressable(node: ReactTestInstance | null): boolean {
    return (
        node?.props.accessibilityRole === 'togglebutton' &&
        typeof node.props.onPress === 'function'
    );
}

/** 渲染并按自上而下的顺序取各开关；count 是预期个数，先核对以免后面的逐项断言空转 */
function toggles(count: number): Toggle[] {
    render();
    const pressables = renderer.root.findAll(
        node => isPressable(node) && !isPressable(node.parent),
    );
    expect(pressables).toHaveLength(count);
    return pressables.map(pressable => {
        const icon = pressable.findByType('Icon' as never);
        return {
            label: pressable.props.accessibilityLabel,
            role: pressable.props.accessibilityRole,
            checked: pressable.props.accessibilityState.checked,
            icon: icon.props.name,
            glyphSize: icon.props.size,
            glyphColor: icon.props.color,
            shell: flatten(pressable.props.style),
            // 圆底就是字形的直接父节点
            disc: flatten(icon.parent?.props.style),
            press: pressable.props.onPress,
            pressIn: pressable.props.onPressIn,
            pressOut: pressable.props.onPressOut,
        };
    });
}

/** 那一组开关的容器 */
function group() {
    const tree = renderer.toJSON();
    if (tree === null || Array.isArray(tree)) {
        throw new Error('应当只有一个根节点');
    }
    return { props: tree.props, style: flatten(tree.props.style) };
}

const TRANSLATE = 'musicDetail.lyricTools.translate';
const ROMANIZATION = 'musicDetail.lyricTools.romanization';

beforeEach(() => {
    mockLyric.hasTranslation = false;
    mockLyric.hasRomanization = false;
    for (const key of Object.keys(mockConfig)) {
        delete mockConfig[key];
    }
    mockColors.coverAccent = '#ff6f3c';
    mockSet.mockClear();
    mockPressIn.mockClear();
    mockPressOut.mockClear();
});

afterEach(() => {
    act(() => renderer.unmount());
});

it('没有译文也没有音译：什么都不渲染，哪怕两个开关都开着', () => {
    mockConfig['lyric.showTranslation'] = true;
    mockConfig['lyric.showRomanization'] = true;
    render();
    expect(renderer.toJSON()).toBeNull();
});

it('译文、音译都有：竖排，音译在上、翻译在下', () => {
    mockLyric.hasTranslation = true;
    mockLyric.hasRomanization = true;
    const list = toggles(2);
    expect(list.map(toggle => toggle.label)).toEqual([ROMANIZATION, TRANSLATE]);
    expect(list.map(toggle => toggle.icon)).toEqual([
        'romanization',
        'languages',
    ]);
    // 竖排 = 不改主轴方向（RN 默认 column）
    expect(group().style.flexDirection ?? 'column').toBe('column');
});

it('只有译文：只出现翻译这一个', () => {
    mockLyric.hasTranslation = true;
    const list = toggles(1);
    expect(list.map(toggle => toggle.label)).toEqual([TRANSLATE]);
    expect(list[0]?.icon).toBe('languages');
});

it('只有音译：只出现音译这一个', () => {
    mockLyric.hasRomanization = true;
    const list = toggles(1);
    expect(list.map(toggle => toggle.label)).toEqual([ROMANIZATION]);
    expect(list[0]?.icon).toBe('romanization');
});

it('贴右下并按圆底对齐：圆底右缘落在画布右缘、离画布底 space.md，只剩一个时也贴下', () => {
    mockLyric.hasTranslation = true;
    toggles(1);
    // 壳 44、圆底 36 → 壳每侧多出 4；容器按这一圈外拉 / 收回，对齐的才是圆底
    expect(group().style).toMatchObject({
        position: 'absolute',
        right: -4,
        bottom: 12 - 4,
    });
    // 不给 top：容器高随内容，从底边往上长，单个开关自然落在靠下的位置
    expect(group().style.top).toBeUndefined();
});

it('命中壳 44、圆底 36 居中：触控区达标且两个壳紧挨，圆底之间隔 8', () => {
    mockLyric.hasTranslation = true;
    mockLyric.hasRomanization = true;
    const list = toggles(2);
    for (const toggle of list) {
        expect(toggle.shell).toMatchObject({
            width: 44,
            height: 44,
            alignItems: 'center',
            justifyContent: 'center',
        });
        expect(toggle.disc).toMatchObject({
            width: 36,
            height: 36,
            borderRadius: 9999,
        });
    }
    // 容器不设 gap / 内距，两个壳上下相邻
    expect(group().style.gap).toBeUndefined();
    expect(group().style.padding).toBeUndefined();
});

it('两个字形都与工具行同档（20）', () => {
    mockLyric.hasTranslation = true;
    mockLyric.hasRomanization = true;
    const [romanization, translate] = toggles(2);
    expect(translate?.glyphSize).toBe(20);
    expect(romanization?.glyphSize).toBe(20);
});

it('关着：空心发丝圈、次级色字形、checked 为 false（读屏仍按开关报「未选中」）', () => {
    mockLyric.hasTranslation = true;
    mockLyric.hasRomanization = true;
    for (const toggle of toggles(2)) {
        expect(toggle.role).toBe('togglebutton');
        expect(toggle.checked).toBe(false);
        expect(toggle.glyphColor).toBe('coverTextSecondary');
        expect(toggle.disc).toMatchObject({
            borderWidth: 1,
            borderColor: mockColors.coverBorder,
        });
        expect(toggle.disc.backgroundColor).toBeUndefined();
    }
});

it('开着：强调色淡圆底 + 强调色字形、checked 为 true，标签不随状态变', () => {
    mockLyric.hasTranslation = true;
    mockLyric.hasRomanization = true;
    mockConfig['lyric.showTranslation'] = true;
    const [romanization, translate] = toggles(2);
    expect(translate).toMatchObject({
        label: TRANSLATE,
        role: 'togglebutton',
        checked: true,
        glyphColor: 'coverAccent',
    });
    // 圆底是强调色的低透明度版本，不是实色（不与当前歌词行抢视线）
    expect(translate?.disc.backgroundColor).toBe('rgba(255, 111, 60, 0.16)');
    expect(translate?.disc.borderWidth).toBeUndefined();
    // 两个开关互不牵连
    expect(romanization).toMatchObject({
        label: ROMANIZATION,
        checked: false,
        glyphColor: 'coverTextSecondary',
    });
    expect(romanization?.disc.backgroundColor).toBeUndefined();
});

it('主色是白色（coverAccent 也是白）：开关仍靠「实心底 / 空心圈」分得清', () => {
    mockColors.coverAccent = '#ffffff';
    mockLyric.hasTranslation = true;
    mockLyric.hasRomanization = true;
    mockConfig['lyric.showRomanization'] = true;
    const [romanization, translate] = toggles(2);
    // 开：有底、无圈
    expect(romanization?.disc.backgroundColor).toBe(
        'rgba(255, 255, 255, 0.16)',
    );
    expect(romanization?.disc.borderWidth).toBeUndefined();
    // 关：无底、有圈；字形也不是 coverText
    expect(translate?.disc.backgroundColor).toBeUndefined();
    expect(translate?.disc.borderWidth).toBe(1);
    expect(translate?.glyphColor).toBe('coverTextSecondary');
});

it('主题包给 coverAccent 带了透明度：圆底取较小的不透明度，不比字形更实', () => {
    mockColors.coverAccent = '#FF6F3C10';
    mockLyric.hasTranslation = true;
    mockConfig['lyric.showTranslation'] = true;
    const [translate] = toggles(1);
    expect(translate?.disc.backgroundColor).toBe('rgba(255, 111, 60, 0.063)');
});

it('点翻译：翻转 lyric.showTranslation', () => {
    mockLyric.hasTranslation = true;
    toggles(1)[0]?.press();
    expect(mockSet).toHaveBeenCalledWith('lyric.showTranslation', true);
    act(() => renderer.unmount());
    mockSet.mockClear();
    mockConfig['lyric.showTranslation'] = true;
    toggles(1)[0]?.press();
    expect(mockSet).toHaveBeenCalledWith('lyric.showTranslation', false);
});

it('点音译：翻转 lyric.showRomanization，不动翻译', () => {
    mockLyric.hasTranslation = true;
    mockLyric.hasRomanization = true;
    mockConfig['lyric.showRomanization'] = true;
    toggles(2)[0]?.press();
    expect(mockSet).toHaveBeenCalledWith('lyric.showRomanization', false);
    expect(mockSet).toHaveBeenCalledTimes(1);
});

it('按压反馈沿用 usePressAnimation，作用在圆底上', () => {
    mockLyric.hasTranslation = true;
    const [translate] = toggles(1);
    expect(translate?.disc.transform).toEqual([{ scale: 0.9 }]);
    translate?.pressIn();
    translate?.pressOut();
    expect(mockPressIn).toHaveBeenCalledTimes(1);
    expect(mockPressOut).toHaveBeenCalledTimes(1);
});

it('容器不拦触摸：只有开关本身接触摸，歌词其余部分照常拖动', () => {
    mockLyric.hasTranslation = true;
    render();
    expect(group().props.pointerEvents).toBe('box-none');
});
