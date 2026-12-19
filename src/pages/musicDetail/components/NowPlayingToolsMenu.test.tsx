/**
 * 短窗口「更多」菜单里的翻译、音译两项：与竖屏歌词画布右下角的两个开关同口径，
 * 当前歌曲有对应内容才列出（不置灰）
 * 音效项：音效可用时代替倍速，行尾带当前摘要，点了走音效入口
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { NowPlayingToolsMenu } from './NowPlayingToolsMenu';

import type { ActionSheetItem } from '@/widgets/overlays/ActionSheetPanel';

const mockLyric = {
    hasTranslation: false,
    hasRomanization: false,
    timed: true,
};
const mockConfig: Record<string, unknown> = {};
const mockSet = jest.fn();
const mockShowActionSheet = jest.fn();
const mockOpenAudioEffect = jest.fn();
const mockAudio = {
    available: false,
    summary: undefined as string | undefined,
};

jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: jest.fn() }),
}));
jest.mock('@/components/ui/IconButton', () => ({ IconButton: 'IconButton' }));
jest.mock('@/core/config', () => ({
    config: {
        get: (key: string) => mockConfig[key],
        set: (key: string, value: unknown) => mockSet(key, value),
    },
    useConfig: (key: string) => mockConfig[key],
}));
// 投放不在本测范围：按不支持投放的平台处理，菜单里不出现那一项
jest.mock('@/core/cast', () => ({
    cast: { available: false },
    useCastState: () => ({ phase: 'idle', target: null }),
}));
jest.mock('@/widgets/overlays/CastDevicePanel', () => ({
    showCastDevicePanel: jest.fn(),
}));
jest.mock('@/core/lyric', () => ({ useLyric: () => mockLyric }));
jest.mock('@/core/player', () => ({
    player: { getCurrentMusic: () => null },
}));
jest.mock('@/design', () => ({ space: { xs: 4 } }));
jest.mock('@/i18n', () => ({ useT: () => (key: string) => key }));
jest.mock('@/infra/device', () => ({ os: 'android' }));
jest.mock('@/infra/stash', () => ({ stash: jest.fn() }));
jest.mock('@/widgets/hooks/useAudioEffectSummary', () => ({
    useAudioEffectSummary: () => mockAudio.summary,
}));
jest.mock('@/widgets/hooks/useOpenAudioEffect', () => ({
    useOpenAudioEffect: () => mockOpenAudioEffect,
}));
jest.mock('@/widgets/overlays/ActionSheetPanel', () => ({
    showActionSheetPanel: (options: unknown) => mockShowActionSheet(options),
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
jest.mock('@/widgets/overlays/MusicItemOptionsPanel', () => ({
    showMusicItemOptionsPanel: jest.fn(),
}));
jest.mock('@/widgets/overlays/playbackRatePicker', () => ({
    formatPlaybackRate: (rate: number) => `${rate}x`,
    showPlaybackRatePicker: jest.fn(),
}));
jest.mock('@/widgets/overlays/qualityPicker', () => ({
    showQualityPicker: jest.fn(),
}));
jest.mock('../hooks/useFloatingLyricToggle', () => ({
    useFloatingLyricToggle: () => ({ enabled: false, toggle: () => {} }),
}));
jest.mock('../hooks/useLyricMoreItems', () => ({
    useLyricMoreItems: () => [],
}));
jest.mock('../hooks/useNowPlayingSongTools', () => ({
    useNowPlayingSongTools: () => ({
        currentMusic: null,
        isFavorited: false,
        toggleFavorite: () => {},
        quality: 'standard',
        rate: 1,
        eqAvailable: mockAudio.available,
        isLocal: false,
        downloaded: false,
        canDownload: false,
        requestDownload: () => {},
        supportsComment: false,
    }),
}));
jest.mock('../lib/layout', () => ({ PLAYER_TOOLS_MENU_WIDTH: 88 }));

let renderer!: ReactTestRenderer;

/** 渲染、点「更多」，取交给 action sheet 的条目 */
function openMenu(): ActionSheetItem[] {
    act(() => {
        renderer = create(<NowPlayingToolsMenu />);
    });
    const more = renderer.root
        .findAllByType('IconButton' as never)
        .find(node => node.props.accessibilityLabel === 'common.more');
    act(() => more?.props.onPress());
    return mockShowActionSheet.mock.calls.at(-1)?.[0].items ?? [];
}

const ROMANIZATION = 'musicDetail.lyricTools.romanization';
const TRANSLATE = 'musicDetail.lyricTools.translate';

beforeEach(() => {
    mockLyric.hasTranslation = false;
    mockLyric.hasRomanization = false;
    for (const key of Object.keys(mockConfig)) {
        delete mockConfig[key];
    }
    mockSet.mockClear();
    mockShowActionSheet.mockClear();
    mockOpenAudioEffect.mockClear();
    mockAudio.available = false;
    mockAudio.summary = undefined;
});

afterEach(() => {
    act(() => renderer.unmount());
});

it('没有译文也没有音译：两项都不列，哪怕开关是开着的', () => {
    mockConfig['lyric.showTranslation'] = true;
    mockConfig['lyric.showRomanization'] = true;
    const items = openMenu();
    expect(items.some(item => item.label === TRANSLATE)).toBe(false);
    expect(items.some(item => item.label === ROMANIZATION)).toBe(false);
});

it('只有译文：列出翻译，是可点的开关，紧跟在搜索歌词之后；不列音译', () => {
    mockLyric.hasTranslation = true;
    const items = openMenu();
    const at = items.findIndex(item => item.label === TRANSLATE);
    expect(items[at - 1]?.label).toBe('musicDetail.searchLyric');
    expect(items[at]).toMatchObject({
        icon: 'languages',
        toggle: true,
        selected: false,
    });
    expect(items[at]?.disabled).toBeUndefined();
    expect(items.some(item => item.label === ROMANIZATION)).toBe(false);
});

it('只有音译：列出音译，不列翻译', () => {
    mockLyric.hasRomanization = true;
    const items = openMenu();
    expect(items.some(item => item.label === TRANSLATE)).toBe(false);
    expect(items.some(item => item.label === ROMANIZATION)).toBe(true);
});

it('翻译开着：选中；点按时按当下的配置翻转', () => {
    mockLyric.hasTranslation = true;
    mockConfig['lyric.showTranslation'] = true;
    const item = openMenu().find(entry => entry.label === TRANSLATE);
    expect(item).toMatchObject({ selected: true });
    // 面板开着时别处已把它关掉：翻转要基于最新值
    mockConfig['lyric.showTranslation'] = false;
    item?.onPress();
    expect(mockSet).toHaveBeenCalledWith('lyric.showTranslation', true);
});

it('译文、音译都有：音译紧跟翻译列出，是可点的开关', () => {
    mockLyric.hasTranslation = true;
    mockLyric.hasRomanization = true;
    const items = openMenu();
    const at = items.findIndex(item => item.label === ROMANIZATION);
    expect(items[at - 1]?.label).toBe(TRANSLATE);
    expect(items[at]).toMatchObject({
        icon: 'romanization',
        toggle: true,
        selected: false,
    });
    expect(items[at]?.disabled).toBeUndefined();
});

it('有音译：点按时按当下的配置翻转', () => {
    mockLyric.hasRomanization = true;
    const item = openMenu().find(entry => entry.label === ROMANIZATION);
    // 面板开着时别处已把它打开：翻转要基于最新值
    mockConfig['lyric.showRomanization'] = true;
    item?.onPress();
    expect(mockSet).toHaveBeenCalledWith('lyric.showRomanization', false);
});

const AUDIO_EFFECT = 'media.audioEffect.title';

it('音效可用：列音效项（不列倍速），行尾是当前摘要，点了走音效入口', () => {
    mockAudio.available = true;
    mockAudio.summary = '摇滚 · 演唱会';
    const items = openMenu();
    expect(items.some(item => item.label === 'media.playbackRate')).toBe(false);
    const item = items.find(entry => entry.label === AUDIO_EFFECT);
    expect(item).toMatchObject({
        icon: 'sliders-vertical',
        value: '摇滚 · 演唱会',
    });
    item?.onPress();
    expect(mockOpenAudioEffect).toHaveBeenCalledTimes(1);
});

it('音效不可用：列倍速，不列音效', () => {
    const items = openMenu();
    expect(items.some(item => item.label === AUDIO_EFFECT)).toBe(false);
    expect(items.some(item => item.label === 'media.playbackRate')).toBe(true);
});
