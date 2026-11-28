/**
 * 悬浮歌词协调器：当前歌推送只在「有没有当前歌」变化时调谐浮层，补全元数据只刷新兜底文本
 */
jest.mock('react-native', () => ({
    AppState: {
        currentState: 'active',
        addEventListener: () => ({ remove: () => undefined }),
    },
}));
jest.mock('@/infra/device', () => ({ os: 'android' }));
jest.mock('@/infra/systemGates', () => ({
    __esModule: true,
    default: { canDrawOverlays: jest.fn(async () => true) },
}));
jest.mock('@/native/audioEngine', () => ({
    isPlaybackActive: () => false,
}));
jest.mock('@/native/floatingLyric', () => {
    const noopSub = () => () => undefined;
    return {
        floatingLyric: {
            show: jest.fn(async () => undefined),
            hide: jest.fn(async () => undefined),
            update: jest.fn(async () => undefined),
            setLine: jest.fn(),
            setPlaying: jest.fn(),
            onPositionChange: noopSub,
            onRequestLock: noopSub,
            onRequestClose: noopSub,
            onRequestPlayToggle: noopSub,
            onRequestSkipToNext: noopSub,
            onRequestSkipToPrevious: noopSub,
            onTextColorChange: noopSub,
            onFontSizeChange: noopSub,
            onRequestOpenApp: noopSub,
            onRequestOpenSettings: noopSub,
        },
    };
});

import { floatingLyric as nativeFloatingLyric } from '@/native/floatingLyric';

import { FloatingLyric } from '.';

import type { IConfig } from '@/core/config';
import type { ILyric } from '@/core/lyric';
import type { IPlayer } from '@/core/player';
import type { MusicItem } from '@/types';

const native = jest.mocked(nativeFloatingLyric);

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function makeHarness() {
    let currentCb: ((item: MusicItem | null) => void) | undefined;
    const config = {
        get: (key: string) =>
            key === 'floatingLyric.enabled' ? true : undefined,
        set: jest.fn(),
        subscribe: () => () => undefined,
    } as unknown as IConfig;
    const player = {
        subscribeCurrentMusic: (cb: (item: MusicItem | null) => void) => {
            currentCb = cb;
            return () => undefined;
        },
        subscribePlaybackState: () => () => undefined,
    } as unknown as IPlayer;
    const lyric = {
        subscribeLyricContent: () => () => undefined,
    } as unknown as ILyric;
    const fl = new FloatingLyric({ config, lyric, player });
    fl.setup();
    return {
        setCurrent: (item: MusicItem | null) => currentCb?.(item),
    };
}

const song = (title: string): MusicItem =>
    ({ platform: 'p', id: '1', title, artist: 'a' } as MusicItem);

beforeEach(() => {
    jest.clearAllMocks();
});

describe('FloatingLyric 当前歌推送', () => {
    it('同一首补全元数据：只刷新兜底文本，不整份配置往返原生', async () => {
        const h = makeHarness();
        h.setCurrent(song('t'));
        await flush();
        expect(native.show).toHaveBeenCalledTimes(1);
        native.setLine.mockClear();

        h.setCurrent(song('补全后的标题'));
        await flush();

        expect(native.update).not.toHaveBeenCalled();
        expect(native.setLine).toHaveBeenCalledWith('补全后的标题 - a', null);
    });

    it('没有当前歌时收起浮层', async () => {
        const h = makeHarness();
        h.setCurrent(song('t'));
        await flush();

        h.setCurrent(null);
        await flush();

        expect(native.hide).toHaveBeenCalledTimes(1);
    });
});
