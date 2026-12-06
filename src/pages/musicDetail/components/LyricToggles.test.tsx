/**
 * 歌词画布右下角的「翻译」「音译」开关：各自只在当前歌曲有对应内容时出现，
 * 开启态转强调色并按 togglebutton 的 checked 报给读屏，点按翻转对应配置
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { LyricToggles } from './LyricToggles';

const mockLyric = { hasTranslation: false, hasRomanization: false };
const mockConfig: Record<string, unknown> = {};
const mockSet = jest.fn();

jest.mock('@/components/ui/IconButton', () => ({ IconButton: 'IconButton' }));
jest.mock('@/core/config', () => ({
    config: { set: (key: string, value: unknown) => mockSet(key, value) },
    useConfig: (key: string) => mockConfig[key],
}));
jest.mock('@/core/lyric', () => ({ useLyric: () => mockLyric }));
jest.mock('@/i18n', () => ({ useT: () => (key: string) => key }));

let renderer!: ReactTestRenderer;

function render() {
    act(() => {
        renderer = create(<LyricToggles />);
    });
}

/** 渲染并取两个开关的 props，按出现顺序 */
function buttons() {
    render();
    return renderer.root
        .findAllByType('IconButton' as never)
        .map(node => node.props);
}

const TRANSLATE = 'musicDetail.lyricTools.translate';
const ROMANIZATION = 'musicDetail.lyricTools.romanization';

beforeEach(() => {
    mockLyric.hasTranslation = false;
    mockLyric.hasRomanization = false;
    for (const key of Object.keys(mockConfig)) {
        delete mockConfig[key];
    }
    mockSet.mockClear();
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

it('只有译文：只出现翻译，并贴到右缘', () => {
    mockLyric.hasTranslation = true;
    const list = buttons();
    expect(list.map(props => props.accessibilityLabel)).toEqual([TRANSLATE]);
    expect(list[0]).toMatchObject({
        icon: 'languages',
        size: 'sm',
        edgeAlign: 'end',
    });
});

it('只有音译：只出现音译，并贴到右缘', () => {
    mockLyric.hasRomanization = true;
    const list = buttons();
    expect(list.map(props => props.accessibilityLabel)).toEqual([ROMANIZATION]);
    expect(list[0]).toMatchObject({
        icon: 'speech',
        size: 'sm',
        edgeAlign: 'end',
    });
});

it('译文、音译都有：翻译在左、音译在右，只有最右那个贴右缘', () => {
    mockLyric.hasTranslation = true;
    mockLyric.hasRomanization = true;
    const list = buttons();
    expect(list.map(props => props.accessibilityLabel)).toEqual([
        TRANSLATE,
        ROMANIZATION,
    ]);
    expect(list[0]?.edgeAlign).toBeUndefined();
    expect(list[1]?.edgeAlign).toBe('end');
});

it('关着：普通色、checked 为 false（读屏仍按开关报「未选中」）', () => {
    mockLyric.hasTranslation = true;
    mockLyric.hasRomanization = true;
    for (const props of buttons()) {
        expect(props).toMatchObject({
            tone: 'coverTextSecondary',
            checked: false,
        });
    }
});

it('开着：转强调色、checked 为 true，标签不随状态变', () => {
    mockLyric.hasTranslation = true;
    mockLyric.hasRomanization = true;
    mockConfig['lyric.showTranslation'] = true;
    const [translate, romanization] = buttons();
    expect(translate).toMatchObject({
        tone: 'coverAccent',
        checked: true,
        accessibilityLabel: TRANSLATE,
    });
    // 两个开关互不牵连
    expect(romanization).toMatchObject({
        tone: 'coverTextSecondary',
        checked: false,
        accessibilityLabel: ROMANIZATION,
    });
});

it('点翻译：翻转 lyric.showTranslation', () => {
    mockLyric.hasTranslation = true;
    buttons()[0]?.onPress();
    expect(mockSet).toHaveBeenCalledWith('lyric.showTranslation', true);
    act(() => renderer.unmount());
    mockSet.mockClear();
    mockConfig['lyric.showTranslation'] = true;
    buttons()[0]?.onPress();
    expect(mockSet).toHaveBeenCalledWith('lyric.showTranslation', false);
});

it('点音译：翻转 lyric.showRomanization', () => {
    mockLyric.hasRomanization = true;
    mockConfig['lyric.showRomanization'] = true;
    buttons()[0]?.onPress();
    expect(mockSet).toHaveBeenCalledWith('lyric.showRomanization', false);
    expect(mockSet).toHaveBeenCalledTimes(1);
});

it('容器不拦触摸：只有按钮本身接触摸，歌词其余部分照常拖动', () => {
    mockLyric.hasTranslation = true;
    render();
    const tree = renderer.toJSON();
    expect(Array.isArray(tree)).toBe(false);
    expect(tree).toMatchObject({
        props: { pointerEvents: 'box-none' },
    });
});
