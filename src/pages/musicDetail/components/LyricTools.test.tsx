/**
 * 歌词工具行：「翻译」「音译」已移到歌词画布右下角（见 LyricToggles.test.tsx），
 * 这一行只剩偏移 / 字号 / 搜索 / 桌面歌词（Android）/ 更多，且不随有无译文、音译增减
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { LyricTools } from './LyricTools';

const mockLyric = {
    hasTranslation: false,
    hasRomanization: false,
    timed: true,
};
const mockDevice = { os: 'android' };

jest.mock('./ToolButton', () => ({ ToolButton: 'ToolButton' }));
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

beforeEach(() => {
    mockLyric.hasTranslation = false;
    mockLyric.hasRomanization = false;
    mockLyric.timed = true;
    mockDevice.os = 'android';
});

afterEach(() => {
    act(() => renderer.unmount());
});

const ANDROID_ROW = [
    'musicDetail.lyricTools.offset',
    'musicDetail.lyricTools.fontSize',
    'musicDetail.searchLyric',
    'musicDetail.lyricTools.floatingLyric',
    'common.more',
];

it('Android：偏移 / 字号 / 搜索 / 桌面歌词 / 更多五个', () => {
    expect(buttons().map(props => props.label)).toEqual(ANDROID_ROW);
});

it('有译文、有音译也不往工具行里加按钮', () => {
    mockLyric.hasTranslation = true;
    mockLyric.hasRomanization = true;
    const list = buttons();
    expect(list.map(props => props.label)).toEqual(ANDROID_ROW);
    const icons = list.map(props => props.icon);
    expect(icons).not.toContain('languages');
    expect(icons).not.toContain('romanization');
});

it('iOS 没有桌面歌词：四个', () => {
    mockDevice.os = 'ios';
    expect(buttons().map(props => props.label)).toEqual(
        ANDROID_ROW.filter(
            label => label !== 'musicDetail.lyricTools.floatingLyric',
        ),
    );
});

it('纯文本歌词：偏移置灰，其余不变', () => {
    mockLyric.timed = false;
    const list = buttons();
    expect(list[0]).toMatchObject({ icon: 'clock', disabled: true });
    expect(list).toHaveLength(5);
});
