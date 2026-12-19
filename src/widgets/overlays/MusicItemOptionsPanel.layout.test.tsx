/**
 * 单曲「更多」面板两个场景的布局：快捷键是哪 5 格、哪些行出现、移除段的图标
 * 默认场景（歌单 / 搜索等）vs 播放页场景（nowPlaying）
 * core 用可控假实现，UI 组件替换成字符串元素，只看结构与交互回调
 */
import React from 'react';
import { ScrollView } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { showMusicItemOptionsPanel } from './MusicItemOptionsPanel';

import type { MusicItemOptionsSource } from './MusicItemOptionsPanel';
import type { MusicItem } from '@/types';

const mockState = {
    castAvailable: false,
    castPhase: 'idle' as string,
    castTarget: null as { name: string } | null,
    localFiles: [] as { path: string; quality?: string }[],
};
const mockShowCastPanel = jest.fn();

jest.mock('@/components/overlay', () => ({
    definePanel: (view: unknown) => view,
    showToast: jest.fn(),
}));
jest.mock('@/components/ui/IconButton', () => ({ IconButton: 'IconButton' }));
jest.mock('@/components/ui/QuickAction', () => ({
    QuickAction: 'QuickAction',
    QuickActionRow: 'QuickActionRow',
}));
jest.mock('@/components/ui/MediaCover', () => ({ MediaCover: 'MediaCover' }));
jest.mock('@/components/ui/PanelRow', () => ({ PanelRow: 'PanelRow' }));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/core/cast', () => ({
    cast: {
        get available() {
            return mockState.castAvailable;
        },
    },
    useCastState: () => ({
        phase: mockState.castPhase,
        target: mockState.castTarget,
    }),
}));
jest.mock('@/core/download', () => ({
    download: { forgetDownload: jest.fn(), getDownloaded: jest.fn() },
    isDownloadSupported: true,
}));
jest.mock('@/core/history', () => ({ history: { remove: jest.fn() } }));
jest.mock('@/core/localMusic', () => ({ localMusic: {} }));
jest.mock('@/core/mediaMeta', () => ({
    mediaMeta: { getLocalFiles: () => mockState.localFiles },
}));
jest.mock('@/core/player', () => ({
    player: {
        enqueue: jest.fn(() => Promise.resolve()),
        enqueueNext: jest.fn(() => Promise.resolve()),
    },
}));
jest.mock('@/core/playlist', () => ({
    playlist: {},
}));
jest.mock('@/core/plugin', () => ({ usePlugin: () => undefined }));
jest.mock('@/design', () => {
    const token = new Proxy({}, { get: () => 8 });
    return { layout: token, space: token };
});
jest.mock('@/i18n', () => ({ useT: () => (key: string) => key }));
jest.mock('@/infra/clipboard', () => ({ copyText: jest.fn() }));
jest.mock('@/infra/navigation', () => ({
    navigationRef: { navigate: jest.fn() },
}));
jest.mock('@/infra/stash', () => ({ stash: jest.fn() }));
jest.mock('@/utils/media', () => ({
    isLocalPlatform: (platform: string) => platform === 'local',
}));
jest.mock('@/widgets/hooks/useRequestDownload', () => ({
    useRequestDownload: () => jest.fn(),
}));
jest.mock('@/widgets/overlays/ConfirmDialog', () => ({
    showConfirmDialog: jest.fn(),
}));
jest.mock('./AddToPlaylistPanel', () => ({
    showAddToPlaylistPanel: jest.fn(),
}));
jest.mock('./CastDevicePanel', () => ({
    showCastDevicePanel: () => mockShowCastPanel(),
}));
jest.mock('./LyricSearchPanel', () => ({ showLyricSearchPanel: jest.fn() }));
jest.mock('./MusicItemQuickActions', () => ({
    FavoriteQuickAction: 'FavoriteQuickAction',
    PlaybackRateQuickAction: 'PlaybackRateQuickAction',
    SleepTimerQuickAction: 'SleepTimerQuickAction',
}));
jest.mock('./SharePosterPanel', () => ({ showSharePosterPanel: jest.fn() }));

const Panel = showMusicItemOptionsPanel as unknown as React.ComponentType<
    Record<string, unknown>
>;

const ITEM = {
    platform: '示例插件',
    id: '1874650223',
    title: '示例歌曲',
    artist: '示例歌手',
    album: '示例专辑',
} as MusicItem;

let renderer: ReactTestRenderer;
const close = jest.fn();

function render(
    options: {
        nowPlaying?: boolean;
        source?: MusicItemOptionsSource;
    } = {},
) {
    act(() => {
        renderer = create(
            <Panel
                payload={{
                    item: ITEM,
                    source: options.source ?? { kind: 'generic' },
                    nowPlaying: options.nowPlaying,
                }}
                close={close}
            />,
        );
    });
}

/** 快捷键排里各格的标识：普通格取图标名，收藏 / 定时关闭 / 倍速取组件名 */
function quickActions(): string[] {
    const row = renderer.root.findByType('QuickActionRow' as never);
    return row
        .findAll(node => {
            const type = String(node.type);
            return type !== 'QuickActionRow' && type.endsWith('QuickAction');
        })
        .map(node => {
            const type = String(node.type);
            return type === 'QuickAction' ? String(node.props.icon) : type;
        });
}

function rows() {
    return renderer.root.findAllByType('PanelRow' as never);
}

function rowLabels(): string[] {
    return rows().map(node => node.props.label as string);
}

function rowOf(label: string) {
    return rows().find(node => node.props.label === label);
}

beforeEach(() => {
    jest.clearAllMocks();
    mockState.castAvailable = false;
    mockState.castPhase = 'idle';
    mockState.castTarget = null;
    mockState.localFiles = [];
});
afterEach(() => act(() => renderer.unmount()));

describe('默认场景（歌单 / 搜索等）', () => {
    it('快捷键 5 格：收藏、添加到歌单、分享、下一首播放、加入播放队列', () => {
        render();
        expect(quickActions()).toEqual([
            'FavoriteQuickAction',
            'folder-plus',
            'share-2',
            'play-next',
            'list-plus',
        ]);
    });

    it('加入播放队列：格上用短标签，读屏报全称', () => {
        render();
        const queue = renderer.root
            .findAllByType('QuickAction' as never)
            .find(node => node.props.icon === 'list-plus');
        expect(queue?.props).toMatchObject({
            label: 'musicItemOptionsPanel.actions.addToQueueShort',
            accessibilityLabel: 'musicItemOptionsPanel.actions.addToQueue',
        });
    });

    it('没有定时关闭、倍速和投放行', () => {
        mockState.castAvailable = true;
        render();
        expect(quickActions()).not.toContain('SleepTimerQuickAction');
        expect(quickActions()).not.toContain('PlaybackRateQuickAction');
        expect(rowLabels()).not.toContain('sleepTimerPanel.title');
        expect(rowLabels()).not.toContain('cast.entry');
        // 加入播放队列已进快捷键，不再单列一行
        expect(rowLabels()).not.toContain(
            'musicItemOptionsPanel.actions.addToQueue',
        );
    });

    it('行顺序：下载、评论 | 歌词 | 歌手、专辑、来源、ID；信息行带复制图标', () => {
        render();
        expect(rowLabels()).toEqual([
            'common.download',
            'musicItemOptionsPanel.actions.viewComment',
            'musicItemOptionsPanel.actions.searchLyric',
            'musicItemOptionsPanel.actions.editLyric',
            'musicItemOptionsPanel.info.artist',
            'musicItemOptionsPanel.info.album',
            'musicItemOptionsPanel.info.source',
            'musicItemOptionsPanel.info.id',
        ]);
        const separated = rows()
            .filter(node => node.props.separatorBefore)
            .map(node => node.props.label);
        expect(separated).toEqual([
            'musicItemOptionsPanel.actions.searchLyric',
            'musicItemOptionsPanel.info.artist',
        ]);
        const copyRows = rows().filter(
            node => node.props.trailingIcon === 'copy',
        );
        expect(copyRows).toHaveLength(4);
    });

    it('从歌单移除用 list-x，删除文件用 trash-2 且不另起分隔线', () => {
        mockState.localFiles = [{ path: '/music/a.mp3' }];
        render({ source: { kind: 'localPlaylist', playlistId: 'p1' } });
        const remove = rowOf(
            'musicItemOptionsPanel.actions.removeFromPlaylist',
        );
        const del = rowOf('musicItemOptionsPanel.actions.deleteFile');
        expect(remove?.props).toMatchObject({
            icon: 'list-x',
            separatorBefore: true,
        });
        expect(del?.props).toMatchObject({
            icon: 'trash-2',
            danger: true,
            separatorBefore: false,
        });
    });

    it('移除下载记录也用 list-x', () => {
        render({ source: { kind: 'downloaded' } });
        expect(
            rowOf('musicItemOptionsPanel.actions.forgetDownload')?.props.icon,
        ).toBe('list-x');
    });
});

describe('播放页场景', () => {
    it('快捷键 5 格：收藏、添加到歌单、分享、定时关闭、倍速；没有下一首播放和加入队列', () => {
        render({ nowPlaying: true });
        expect(quickActions()).toEqual([
            'FavoriteQuickAction',
            'folder-plus',
            'share-2',
            'SleepTimerQuickAction',
            'PlaybackRateQuickAction',
        ]);
    });

    it('不支持投放时没有投放行', () => {
        render({ nowPlaying: true });
        expect(rowLabels()).not.toContain('cast.entry');
        expect(rowOf('common.download')?.props.separatorBefore).toBe(false);
    });

    it('支持投放时投放行排第一，点了收起面板并打开投放面板；下载另起一段', () => {
        mockState.castAvailable = true;
        render({ nowPlaying: true });
        expect(rowLabels()[0]).toBe('cast.entry');
        expect(rowOf('cast.entry')?.props.value).toBeUndefined();
        expect(rowOf('common.download')?.props.separatorBefore).toBe(true);
        act(() => rowOf('cast.entry')?.props.onPress());
        expect(close).toHaveBeenCalledTimes(1);
        expect(mockShowCastPanel).toHaveBeenCalledTimes(1);
    });

    it('正在投放时投放行尾显示设备名', () => {
        mockState.castAvailable = true;
        mockState.castPhase = 'casting';
        mockState.castTarget = { name: '客厅音箱' };
        render({ nowPlaying: true });
        expect(rowOf('cast.entry')?.props.value).toBe('客厅音箱');
    });
});

it('快捷键在列表里随之滚动，头部固定在外面', () => {
    render();
    const scroll = renderer.root.findByType(ScrollView);
    expect(scroll.findAllByType('QuickActionRow' as never)).toHaveLength(1);
    expect(scroll.findAllByType('MediaCover' as never)).toHaveLength(0);
});
