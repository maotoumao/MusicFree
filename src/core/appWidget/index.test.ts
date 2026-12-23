/**
 * 桌面小部件 core：收藏态与歌词卡两行都带曲目身份推送；歌词只在有歌词卡实例时订阅；背景设置写入失败回滚
 */
jest.mock('@/native/appWidget', () => {
    let presenceCb: ((present: boolean) => void) | null = null;
    let favoriteCb: ((ref: { platform: string; id: string }) => void) | null =
        null;
    return {
        appWidget: {
            supported: true,
            getBackgroundStyle: jest.fn(async () => 'cover'),
            setBackgroundStyle: jest.fn(async () => undefined),
            getBackgroundOpacity: jest.fn(async () => 70),
            setBackgroundOpacity: jest.fn(async () => undefined),
            setFavorite: jest.fn(),
            setLyricLines: jest.fn(),
            hasLyricWidget: jest.fn(async () => false),
            onLyricWidgetPresenceChange: jest.fn(
                (cb: (present: boolean) => void) => {
                    presenceCb = cb;
                    return () => undefined;
                },
            ),
            onFavoriteRequest: jest.fn(
                (cb: (ref: { platform: string; id: string }) => void) => {
                    favoriteCb = cb;
                    return () => undefined;
                },
            ),
            consumeNowPlayingRequest: jest.fn(async () => false),
            emitPresence: (present: boolean) => presenceCb?.(present),
            emitFavoriteRequest: (ref: { platform: string; id: string }) =>
                favoriteCb?.(ref),
        },
    };
});

import { createElement } from 'react';
import { act, create } from 'react-test-renderer';

import { appWidget as nativeAppWidget } from '@/native/appWidget';

import { AppWidget, useAppWidgetBackgroundOpacity } from '.';

import type { ILyric, LyricContent } from '@/core/lyric';
import type { IPlayer } from '@/core/player';
import type { IPlaylist } from '@/core/playlist';
import type { MusicItem } from '@/types';

const native = jest.mocked(nativeAppWidget) as unknown as jest.Mocked<
    typeof nativeAppWidget
> & {
    emitPresence: (present: boolean) => void;
    emitFavoriteRequest: (ref: { platform: string; id: string }) => void;
};

const song = (id: string) =>
    ({ platform: 'p', id, title: id, artist: 'a' } as MusicItem);
const line = (text: string) => ({ time: 0, text });

function makeHarness(replay: LyricContent = { kind: 'none' }) {
    let emitLyric: (content: LyricContent) => void = () => {};
    let emitCurrent: (item: MusicItem | null) => void = () => {};
    let emitFavorite: () => void = () => {};
    const favorites = new Set<string>();
    const unsubscribeLyric = jest.fn();
    const lyric = {
        subscribeLyricContent: jest.fn(
            (cb: (content: LyricContent) => void) => {
                emitLyric = cb;
                cb(replay);
                return unsubscribeLyric;
            },
        ),
    } as unknown as ILyric;
    let current: MusicItem | null = null;
    const player = {
        subscribeCurrentMusic: (cb: (item: MusicItem | null) => void) => {
            emitCurrent = item => {
                current = item;
                cb(item);
            };
            return () => undefined;
        },
        getCurrentMusic: () => current,
    } as unknown as IPlayer;
    const playlist = {
        isFavorite: (ref: MusicItem) => favorites.has(ref.id),
        toggleFavorite: jest.fn(async () => true),
        subscribeFavoriteChange: (cb: () => void) => {
            emitFavorite = cb;
            return () => undefined;
        },
    } as unknown as IPlaylist;
    const widget = new AppWidget({ lyric, player, playlist });
    widget.setup();
    return {
        widget,
        lyric,
        playlist,
        unsubscribeLyric,
        favorites,
        emitLyric: (c: LyricContent) => emitLyric(c),
        emitCurrent: (item: MusicItem | null) => emitCurrent(item),
        emitFavorite: () => emitFavorite(),
    };
}

beforeEach(() => {
    jest.clearAllMocks();
});

describe('AppWidget 歌词卡推送', () => {
    it('没有歌词卡实例时不订阅歌词、不过桥', () => {
        const h = makeHarness();
        h.emitCurrent(song('a'));
        expect(h.lyric.subscribeLyricContent).not.toHaveBeenCalled();
        expect(native.setLyricLines).not.toHaveBeenCalled();
    });

    it('歌词卡出现后订阅并带曲目身份推送两行；消失后退订', () => {
        const h = makeHarness();
        h.emitCurrent(song('a'));
        native.emitPresence(true);
        h.emitLyric({
            kind: 'line',
            line: line('第一句'),
            next: line('第二句'),
        });
        expect(native.setLyricLines).toHaveBeenLastCalledWith(
            'p',
            'a',
            '第一句',
            '第二句',
        );
        native.emitPresence(false);
        expect(h.unsubscribeLyric).toHaveBeenCalled();
    });

    it('歌词卡出现时立即推出订阅回放的当前句；移除后再添加照样回放', () => {
        const h = makeHarness({
            kind: 'line',
            line: line('正在唱的这句'),
            next: line('下一句'),
        });
        h.emitCurrent(song('a'));
        native.emitPresence(true);
        expect(native.setLyricLines).toHaveBeenLastCalledWith(
            'p',
            'a',
            '正在唱的这句',
            '下一句',
        );
        native.emitPresence(false);
        native.setLyricLines.mockClear();
        native.emitPresence(true);
        expect(native.setLyricLines).toHaveBeenCalledWith(
            'p',
            'a',
            '正在唱的这句',
            '下一句',
        );
    });

    it('换歌立即推新曲身份的空两行，不沿用上一首的词', () => {
        const h = makeHarness();
        h.emitCurrent(song('a'));
        native.emitPresence(true);
        h.emitLyric({ kind: 'line', line: line('旧歌'), next: null });
        h.emitCurrent(song('b'));
        expect(native.setLyricLines).toHaveBeenLastCalledWith('p', 'b', '', '');
    });

    it('同一首歌补全元数据（再推一次当前曲）不清空歌词', () => {
        const h = makeHarness();
        h.emitCurrent(song('a'));
        native.emitPresence(true);
        h.emitLyric({ kind: 'line', line: line('这句'), next: line('下句') });
        native.setLyricLines.mockClear();
        h.emitCurrent({ ...song('a'), title: '补全后的标题' });
        expect(native.setLyricLines).not.toHaveBeenCalled();
    });

    it('同一内容重复通知只过一次桥', () => {
        const h = makeHarness();
        h.emitCurrent(song('a'));
        native.emitPresence(true);
        native.setLyricLines.mockClear();
        h.emitLyric({ kind: 'line', line: line('x'), next: line('y') });
        h.emitLyric({ kind: 'line', line: line('x'), next: line('y') });
        expect(native.setLyricLines).toHaveBeenCalledTimes(1);
    });
});

describe('AppWidget 收藏态推送', () => {
    it('切歌与收藏变化都推当前曲的收藏态', () => {
        const h = makeHarness();
        h.emitCurrent(song('a'));
        expect(native.setFavorite).toHaveBeenLastCalledWith('p', 'a', false);
        h.favorites.add('a');
        h.emitFavorite();
        expect(native.setFavorite).toHaveBeenLastCalledWith('p', 'a', true);
        h.emitCurrent(song('b'));
        expect(native.setFavorite).toHaveBeenLastCalledWith('p', 'b', false);
    });

    it('收藏变化信号但状态没变时不重复过桥', () => {
        const h = makeHarness();
        h.emitCurrent(song('a'));
        native.setFavorite.mockClear();
        h.emitFavorite();
        expect(native.setFavorite).not.toHaveBeenCalled();
    });
});

describe('AppWidget 小部件收藏键', () => {
    it('按下时那首歌仍是当前曲才切换收藏', () => {
        const h = makeHarness();
        h.emitCurrent(song('a'));
        native.emitFavoriteRequest({ platform: 'p', id: 'a' });
        expect(h.playlist.toggleFavorite).toHaveBeenCalledWith(song('a'));
    });

    it('切歌途中按下（身份已不是当前曲）：不切换任何一首', () => {
        const h = makeHarness();
        h.emitCurrent(song('b'));
        native.emitFavoriteRequest({ platform: 'p', id: 'a' });
        h.emitCurrent(null);
        native.emitFavoriteRequest({ platform: 'p', id: 'b' });
        expect(h.playlist.toggleFavorite).not.toHaveBeenCalled();
    });
});

describe('AppWidget 背景风格', () => {
    it('写入失败时把错误抛给调用方', async () => {
        const { widget } = makeHarness();
        native.setBackgroundStyle.mockRejectedValueOnce(new Error('boom'));
        await expect(widget.setBackgroundStyle('cover')).rejects.toThrow(
            'boom',
        );
    });

    it('load 读回原生持久值', async () => {
        const { widget } = makeHarness();
        await widget.load();
        expect(native.getBackgroundStyle).toHaveBeenCalled();
    });
});

describe('AppWidget 背景不透明度', () => {
    it('读回原生持久值；写入即更新镜像，失败回到写入前并抛错', async () => {
        const { widget } = makeHarness();
        let shown: number | undefined;
        const Probe = () => {
            shown = useAppWidgetBackgroundOpacity();
            return null;
        };
        await act(async () => {
            create(createElement(Probe));
        });
        await act(() => widget.load());
        expect(shown).toBe(70);

        await act(() => widget.setBackgroundOpacity(55));
        expect(native.setBackgroundOpacity).toHaveBeenCalledWith(55);
        expect(shown).toBe(55);

        native.setBackgroundOpacity.mockRejectedValueOnce(new Error('boom'));
        await act(() =>
            expect(widget.setBackgroundOpacity(40)).rejects.toThrow('boom'),
        );
        expect(shown).toBe(55);
    });
});
