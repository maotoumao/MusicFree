/**
 * 歌词工具行的「音译」按钮：当前歌曲有音译才出现（不置灰），
 * 没有音译的歌工具行与加入音译之前一致；翻译按钮仍是没有译文就置灰
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { LyricTools } from './LyricTools';

const mockLyric = {
    hasTranslation: false,
    hasRomanization: false,
    timed: true,
};
const mockConfig: Record<string, unknown> = {};
const mockSet = jest.fn();
const mockDevice = { os: 'android' };

jest.mock('./ToolButton', () => ({ ToolButton: 'ToolButton' }));
jest.mock('@/core/config', () => ({
    config: { set: (key: string, value: unknown) => mockSet(key, value) },
    useConfig: (key: string) => mockConfig[key],
}));
jest.mock('@/core/lyric', () => ({ useLyric: () => mockLyric }));
jest.mock('@/core/player', () => ({ useCurrentMusic: () => null }));
jest.mock('@/design', () => ({
    layout: { screenGutter: 16 },
    space: { sm: 8 },
}));
jest.mock('@/i18n', () => ({ useT: () => (key: string) => key }));
jest.mock('@/infra/device', () => ({
    get os() {
        return mockDevice.os;
    },
}));
jest.mock('@/widgets/overlays/ActionSheetPanel', () => ({
    showActionSheetPanel: jest.fn(),
}));
jest.mock('@/widgets/overlays/LyricFontSizePanel', () => ({
    showLyricFontSizePanel: jest.fn(),
}));
jest.mock('@/widgets/overlays/LyricOffsetPanel', () => ({
    showLyricOffsetPanel: jest.fn(),
}));
jest.mock('@/widgets/overlays/LyricSearchPanel', () => ({
    showLyricSearchPanel: jest.fn(),
}));
jest.mock('../hooks/useFloatingLyricToggle', () => ({
    useFloatingLyricToggle: () => ({
        enabled: false,
        toggle: () => {},
        openSettings: () => {},
    }),
}));
jest.mock('../hooks/useLyricMoreItems', () => ({
    useLyricMoreItems: () => [],
}));

let renderer!: ReactTestRenderer;

/** 渲染并取工具行里各按钮的 props，按出现顺序 */
function buttons() {
    act(() => {
        renderer = create(<LyricTools />);
    });
    return renderer.root
        .findAllByType('ToolButton' as never)
        .map(node => node.props);
}

const ROMANIZATION = 'musicDetail.lyricTools.romanization';
const TRANSLATE = 'musicDetail.lyricTools.translate';

beforeEach(() => {
    mockLyric.hasTranslation = false;
    mockLyric.hasRomanization = false;
    mockDevice.os = 'android';
    for (const key of Object.keys(mockConfig)) {
        delete mockConfig[key];
    }
    mockSet.mockClear();
});

afterEach(() => {
    act(() => renderer.unmount());
});

it('没有音译：不出现音译按钮，工具行仍是原来的六个（Android）', () => {
    expect(buttons().map(props => props.label)).toEqual([
        'musicDetail.lyricTools.offset',
        'musicDetail.lyricTools.fontSize',
        'musicDetail.searchLyric',
        TRANSLATE,
        'musicDetail.lyricTools.floatingLyric',
        'common.more',
    ]);
});

it('没有音译但开关是开着的：照样不出现', () => {
    mockConfig['lyric.showRomanization'] = true;
    expect(buttons().some(props => props.label === ROMANIZATION)).toBe(false);
});

it('有音译：按钮紧跟在翻译之后，可点、不置灰', () => {
    mockLyric.hasRomanization = true;
    const list = buttons();
    const at = list.findIndex(props => props.label === ROMANIZATION);
    expect(list[at - 1]?.label).toBe(TRANSLATE);
    expect(list[at]).toMatchObject({
        icon: 'speech',
        accent: false,
        selected: false,
        accessibilityLabel: ROMANIZATION,
    });
    expect(list[at]?.disabled).toBeUndefined();
});

it('有音译：点按翻转 lyric.showRomanization，开启态高亮', () => {
    mockLyric.hasRomanization = true;
    mockConfig['lyric.showRomanization'] = true;
    const button = buttons().find(props => props.label === ROMANIZATION);
    expect(button).toMatchObject({ accent: true, selected: true });
    button?.onPress();
    expect(mockSet).toHaveBeenCalledWith('lyric.showRomanization', false);
});

it('翻译按钮不受影响：没有译文时仍在、置灰', () => {
    mockLyric.hasRomanization = true;
    const translate = buttons().find(props => props.label === TRANSLATE);
    expect(translate?.disabled).toBe(true);
});

it('iOS 没有悬浮歌词：无音译五个，有音译六个', () => {
    mockDevice.os = 'ios';
    expect(buttons()).toHaveLength(5);
    act(() => renderer.unmount());
    mockLyric.hasRomanization = true;
    expect(buttons()).toHaveLength(6);
});
