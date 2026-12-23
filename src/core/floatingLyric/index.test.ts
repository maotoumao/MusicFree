/**
 * 悬浮歌词协调器：当前歌推送只在「有没有当前歌」变化时调谐浮层，补全元数据只刷新兜底文本；
 * 桌面歌词卡随前后台收起 / 显示，状态栏条不受影响
 */
jest.mock('react-native', () => {
    // 类型参数名要带 mock 前缀，否则 jest-hoist 误判为越界变量
    const listeners = new Set<(mockState: string) => void>();
    const AppState = {
        // 默认后台：桌面歌词卡只在后台显示
        currentState: 'background',
        addEventListener: (_: string, cb: (mockState: string) => void) => {
            listeners.add(cb);
            return { remove: () => listeners.delete(cb) };
        },
        /** 测试用：切前后台并派发 change */
        __set(state: string) {
            AppState.currentState = state;
            listeners.forEach(cb => cb(state));
        },
    };
    return { AppState };
});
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

import { AppState } from 'react-native';

import systemGates from '@/infra/systemGates';
import { floatingLyric as nativeFloatingLyric } from '@/native/floatingLyric';

import { FloatingLyric } from '.';

import type { IConfig } from '@/core/config';
import type { ILyric } from '@/core/lyric';
import type { IPlayer } from '@/core/player';
import type { MusicItem } from '@/types';

const native = jest.mocked(nativeFloatingLyric);
const gates = jest.mocked(systemGates);
const appState = AppState as unknown as {
    currentState: string;
    __set(state: string): void;
};

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

/** 每个用例建的实例：用例结束时 dispose，免得 AppState 监听串到下一个用例 */
const instances: FloatingLyric[] = [];

function makeHarness(
    mode?: 'desktop' | 'statusBar',
    settings: Record<string, unknown> = {},
) {
    let currentCb: ((item: MusicItem | null) => void) | undefined;
    const config = {
        get: (key: string) =>
            key === 'floatingLyric.enabled'
                ? true
                : key === 'floatingLyric.mode'
                ? mode
                : settings[key],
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
    instances.push(fl);
    return {
        config,
        setCurrent: (item: MusicItem | null) => currentCb?.(item),
    };
}

const song = (title: string): MusicItem =>
    ({ platform: 'p', id: '1', title, artist: 'a' } as MusicItem);

beforeEach(() => {
    jest.clearAllMocks();
    // clearAllMocks 不清未消费的 mockResolvedValueOnce，重置成默认已授权，免得串到下一个用例
    gates.canDrawOverlays.mockReset().mockResolvedValue(true);
    appState.currentState = 'background';
});

afterEach(() => {
    instances.splice(0).forEach(fl => fl.dispose());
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

describe('FloatingLyric 前后台', () => {
    it('桌面歌词卡：App 在前台时不显示，切到后台再显示，回前台收起', async () => {
        appState.currentState = 'active';
        const h = makeHarness('desktop');
        h.setCurrent(song('t'));
        await flush();
        expect(native.show).not.toHaveBeenCalled();

        appState.__set('background');
        await flush();
        expect(native.show).toHaveBeenCalledTimes(1);
        // 显示后补推当前内容
        expect(native.setLine).toHaveBeenCalledWith('t - a', null);

        appState.__set('active');
        await flush();
        expect(native.hide).toHaveBeenCalledTimes(1);
        // 权限仍在：回前台只收起，不动开关
        expect(h.config.set).not.toHaveBeenCalledWith(
            'floatingLyric.enabled',
            false,
        );
    });

    it('桌面歌词卡：show 还没返回时回到前台，最终收起', async () => {
        let resolveShow: () => void = () => undefined;
        native.show.mockImplementationOnce(
            () => new Promise<undefined>(r => (resolveShow = () => r(undefined))),
        );
        const h = makeHarness('desktop');
        h.setCurrent(song('t'));
        await flush();
        expect(native.show).toHaveBeenCalledTimes(1);

        appState.__set('active');
        resolveShow();
        await flush();
        expect(native.hide).toHaveBeenCalledTimes(1);
    });

    it('桌面歌词卡：前台收起时回前台仍重查权限，已撤销就把开关改回关', async () => {
        const h = makeHarness('desktop');
        h.setCurrent(song('t'));
        await flush();
        const set = h.config.set as jest.Mock;
        set.mockClear();

        gates.canDrawOverlays.mockResolvedValueOnce(false);
        appState.__set('active');
        await flush();
        expect(native.hide).toHaveBeenCalledTimes(1);
        expect(set).toHaveBeenCalledWith('floatingLyric.enabled', false);
    });

    it('状态栏歌词：App 在前台也照常显示，切前后台不收起', async () => {
        appState.currentState = 'active';
        const h = makeHarness('statusBar');
        h.setCurrent(song('t'));
        await flush();
        expect(native.show).toHaveBeenCalledTimes(1);

        appState.__set('background');
        await flush();
        appState.__set('active');
        await flush();
        expect(native.hide).not.toHaveBeenCalled();
        expect(native.show).toHaveBeenCalledTimes(1);
    });
});

describe('FloatingLyric 状态栏歌词的横向位置与阴影', () => {
    it('缺省居中、有阴影', async () => {
        makeHarness('statusBar').setCurrent(song('t'));
        await flush();
        expect(native.show).toHaveBeenCalledWith(
            expect.objectContaining({ positionX: 0.5, textShadow: true }),
        );
    });

    it('按配置下发，0 与 false 不会被缺省值顶掉', async () => {
        makeHarness('statusBar', {
            'floatingLyric.statusBar.positionX': 0,
            'floatingLyric.statusBar.textShadow': false,
        }).setCurrent(song('t'));
        await flush();
        expect(native.show).toHaveBeenCalledWith(
            expect.objectContaining({ positionX: 0, textShadow: false }),
        );
    });
});
