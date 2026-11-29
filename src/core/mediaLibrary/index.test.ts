/**
 * 浏览树协调器：快照截取与合并推送、点播请求落到与 App 内点歌一致的播放器入口
 */
jest.mock('@/infra/device', () => ({ os: 'android' }));
jest.mock('@/infra/timer', () => ({
    delay: jest.fn(
        (ms: number, opts?: { signal?: AbortSignal }) =>
            new Promise<void>((resolve, reject) => {
                const handle = setTimeout(resolve, ms);
                opts?.signal?.addEventListener('abort', () => {
                    clearTimeout(handle);
                    reject(new Error('Aborted'));
                });
            }),
    ),
}));
jest.mock('@/native/mediaLibrary', () => ({
    MEDIA_LIBRARY_LIST_IDS: ['queue', 'favorite', 'history'],
    mediaLibrary: {
        setList: jest.fn(),
        completePlayRequest: jest.fn(),
        onPlayRequest: jest.fn(),
        onPlayRequestCancel: jest.fn(),
    },
}));

import { mediaLibrary as nativeMediaLibrary } from '@/native/mediaLibrary';
import { mediaKey } from '@/utils/media';

import {
    MEDIA_LIBRARY_MAX_ENTRIES,
    MEDIA_LIBRARY_MAX_TEXT_LENGTH,
    MEDIA_LIBRARY_PUSH_DEBOUNCE_MS,
    MediaLibrary,
    queueWindow,
    toMediaLibraryEntry,
} from '.';

import type { IHistory } from '@/core/history';
import type {
    ControllerLoadRequest,
    ControllerLoadResult,
    IPlayer,
} from '@/core/player';
import type { IPlaylist } from '@/core/playlist';
import type { MediaLibraryPlayRequest } from '@/native/mediaLibrary';
import type { MusicItem } from '@/types';

const native = jest.mocked(nativeMediaLibrary);

function song(id: string, extra: Partial<MusicItem> = {}): MusicItem {
    return {
        platform: 'demo',
        id,
        title: `t${id}`,
        artist: `a${id}`,
        ...extra,
    } as MusicItem;
}

function songs(count: number): MusicItem[] {
    return Array.from({ length: count }, (_, i) => song(String(i)));
}

function makeHarness() {
    let queue: readonly MusicItem[] = [song('q1'), song('q2')];
    let currentIndex = 0;
    let favorite: readonly MusicItem[] = [song('f1'), song('f2')];
    let historyItems: readonly MusicItem[] = [song('h1')];
    const queueCbs = new Set<() => void>();
    const currentCbs = new Set<() => void>();
    const favoriteCbs = new Set<() => void>();
    const historyCbs = new Set<() => void>();
    let onPlayRequest: ((r: MediaLibraryPlayRequest) => void) | undefined;
    let onPlayRequestCancel: ((requestId: number) => void) | undefined;
    native.onPlayRequestCancel.mockImplementation(cb => {
        onPlayRequestCancel = cb;
        return () => {
            onPlayRequestCancel = undefined;
        };
    });
    native.onPlayRequest.mockImplementation(cb => {
        onPlayRequest = cb;
        return () => {
            onPlayRequest = undefined;
        };
    });
    const subscribe = (set: Set<() => void>, replay: boolean) => {
        return (cb: () => void) => {
            set.add(cb);
            if (replay) {
                cb();
            }
            return () => set.delete(cb);
        };
    };
    let current: MusicItem | null = null;
    const player = {
        getQueue: () => queue,
        getCurrentIndex: () => currentIndex,
        getCurrentMusic: () => current,
        subscribeQueue: jest.fn(subscribe(queueCbs, true)),
        subscribeCurrentMusic: jest.fn(subscribe(currentCbs, true)),
        loadForController: jest.fn(
            async (
                request: ControllerLoadRequest,
            ): Promise<ControllerLoadResult> => {
                if (!request.isValid()) {
                    return { status: 'cancelled' };
                }
                current = request.item;
                return { status: 'loaded', slotId: 42 };
            },
        ),
    };
    const playlist = {
        getFavoriteMusic: () => favorite,
        subscribeFavoriteChange: jest.fn(subscribe(favoriteCbs, false)),
    };
    const history = {
        getHistory: () => historyItems,
        subscribeHistoryChange: jest.fn(subscribe(historyCbs, false)),
    };
    const library = new MediaLibrary({
        player: player as unknown as IPlayer,
        playlist: playlist as unknown as IPlaylist,
        history: history as unknown as IHistory,
    });
    return {
        library,
        player,
        setQueue(next: readonly MusicItem[], index = 0) {
            queue = next;
            currentIndex = index;
            queueCbs.forEach(cb => cb());
        },
        moveCurrent(index: number) {
            currentIndex = index;
            currentCbs.forEach(cb => cb());
        },
        setFavorite(next: readonly MusicItem[]) {
            favorite = next;
            favoriteCbs.forEach(cb => cb());
        },
        setHistory(next: readonly MusicItem[]) {
            historyItems = next;
            historyCbs.forEach(cb => cb());
        },
        cancel(requestId: number) {
            onPlayRequestCancel?.(requestId);
        },
        request(
            r: Pick<MediaLibraryPlayRequest, 'listId' | 'key'> &
                Partial<MediaLibraryPlayRequest>,
            requestId = 1,
        ) {
            onPlayRequest?.({
                deadlineMs: Date.now() + 5000,
                startPositionMs: 0,
                ...r,
                requestId,
            });
        },
    };
}

/** 某列表最近一次推送的条目 key */
function lastPushedKeys(listId: string): string[] | undefined {
    const calls = native.setList.mock.calls.filter(([id]) => id === listId);
    return calls.at(-1)?.[1].map(entry => entry.key);
}

const flush = () => jest.advanceTimersByTimeAsync(0);

beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
});

afterEach(() => {
    jest.useRealTimers();
});

describe('queueWindow', () => {
    it('不超过上限时整队给出', () => {
        const queue = songs(5);
        expect(queueWindow(queue, 3, 10)).toBe(queue);
    });

    it('超过上限时从当前曲起取满', () => {
        const window = queueWindow(songs(10), 2, 4);
        expect(window.map(it => it.id)).toEqual(['2', '3', '4', '5']);
    });

    it('临近队尾时向前补齐到上限', () => {
        const window = queueWindow(songs(10), 8, 4);
        expect(window.map(it => it.id)).toEqual(['6', '7', '8', '9']);
    });

    it('无当前曲（-1）时从队首取', () => {
        const window = queueWindow(songs(10), -1, 3);
        expect(window.map(it => it.id)).toEqual(['0', '1', '2']);
    });
});

describe('toMediaLibraryEntry', () => {
    it('只带浏览字段；key 是 mediaKey，缺省值统一成空串 / 0', () => {
        const item = song('1', {
            album: undefined,
            duration: Number.NaN,
            artwork: 'content://media/external/audio/albumart/1',
            url: 'https://secret',
        } as Partial<MusicItem>);
        expect(toMediaLibraryEntry(item)).toEqual({
            key: mediaKey(item),
            title: 't1',
            artist: 'a1',
            album: '',
            duration: 0,
            artwork: 'content://media/external/audio/albumart/1',
        });
    });

    it('浏览方加载不了的封面不过桥：远程、file://、应用私有路径', () => {
        for (const artwork of [
            'https://x/y.jpg',
            'http://x/y.jpg',
            'file:///data/user/0/app/cache/a.jpg',
            '/sdcard/a.jpg',
        ]) {
            expect(toMediaLibraryEntry(song('1', { artwork })).artwork).toBe(
                '',
            );
        }
        expect(
            toMediaLibraryEntry(
                song('1', { artwork: 'android.resource://p/1' }),
            ).artwork,
        ).toBe('android.resource://p/1');
    });

    it('标题 / 歌手 / 专辑截到上限', () => {
        const long = 'x'.repeat(MEDIA_LIBRARY_MAX_TEXT_LENGTH + 50);
        const entry = toMediaLibraryEntry(
            song('1', { title: long, artist: long, album: long }),
        );
        expect(entry.title).toHaveLength(MEDIA_LIBRARY_MAX_TEXT_LENGTH);
        expect(entry.artist).toHaveLength(MEDIA_LIBRARY_MAX_TEXT_LENGTH);
        expect(entry.album).toHaveLength(MEDIA_LIBRARY_MAX_TEXT_LENGTH);
    });
});

describe('MediaLibrary 快照推送', () => {
    it('setup 立即推全部三个列表，各自截到上限', () => {
        const h = makeHarness();
        h.setFavorite(songs(MEDIA_LIBRARY_MAX_ENTRIES + 5));
        native.setList.mockClear();
        h.library.setup();
        expect(lastPushedKeys('queue')).toHaveLength(2);
        expect(lastPushedKeys('favorite')).toHaveLength(
            MEDIA_LIBRARY_MAX_ENTRIES,
        );
        expect(lastPushedKeys('history')).toHaveLength(1);
        h.library.dispose();
    });

    it('窗口期内的连续变更合并成一次推送，且只推变过的列表', async () => {
        const h = makeHarness();
        h.library.setup();
        await jest.advanceTimersByTimeAsync(MEDIA_LIBRARY_PUSH_DEBOUNCE_MS);
        native.setList.mockClear();

        h.setFavorite([song('f3')]);
        h.setFavorite([song('f3'), song('f4')]);
        h.setFavorite([song('f3'), song('f4'), song('f5')]);
        expect(native.setList).not.toHaveBeenCalled();

        await jest.advanceTimersByTimeAsync(MEDIA_LIBRARY_PUSH_DEBOUNCE_MS);
        expect(native.setList).toHaveBeenCalledTimes(1);
        expect(lastPushedKeys('favorite')).toEqual(
            ['f3', 'f4', 'f5'].map(id => mediaKey(song(id))),
        );
        h.library.dispose();
    });

    it('切歌会重推队列：长队列的窗口跟着当前曲走', async () => {
        const h = makeHarness();
        const long = songs(MEDIA_LIBRARY_MAX_ENTRIES + 50);
        h.setQueue(long, 0);
        h.library.setup();
        await jest.advanceTimersByTimeAsync(MEDIA_LIBRARY_PUSH_DEBOUNCE_MS);
        native.setList.mockClear();

        h.moveCurrent(30);
        await jest.advanceTimersByTimeAsync(MEDIA_LIBRARY_PUSH_DEBOUNCE_MS);
        expect(lastPushedKeys('queue')?.[0]).toBe(mediaKey(long[30]!));
        expect(lastPushedKeys('favorite')).toBeUndefined();
        h.library.dispose();
    });

    it('内容未变的列表不重推：切歌而队列窗口不动时不过桥', async () => {
        const h = makeHarness();
        h.library.setup();
        await jest.advanceTimersByTimeAsync(MEDIA_LIBRARY_PUSH_DEBOUNCE_MS);
        native.setList.mockClear();

        h.moveCurrent(1);
        h.setFavorite([song('f1'), song('f2')]);
        await jest.advanceTimersByTimeAsync(MEDIA_LIBRARY_PUSH_DEBOUNCE_MS);
        expect(native.setList).not.toHaveBeenCalled();
        h.library.dispose();
    });

    it('dispose 后挂起的推送作废', async () => {
        const h = makeHarness();
        h.library.setup();
        await jest.advanceTimersByTimeAsync(MEDIA_LIBRARY_PUSH_DEBOUNCE_MS);
        native.setList.mockClear();
        h.setHistory([song('h2')]);
        h.library.dispose();
        await jest.advanceTimersByTimeAsync(MEDIA_LIBRARY_PUSH_DEBOUNCE_MS);
        expect(native.setList).not.toHaveBeenCalled();
    });
});

describe('MediaLibrary 点播请求', () => {
    it('我喜欢：以整张列表替换队列装入，回报本次 slotId', async () => {
        const h = makeHarness();
        h.library.setup();
        h.request({ listId: 'favorite', key: mediaKey(song('f2')) }, 7);
        await flush();
        expect(h.player.loadForController).toHaveBeenCalledWith(
            expect.objectContaining({
                item: expect.objectContaining({ id: 'f2' }),
                queue: [
                    expect.objectContaining({ id: 'f1' }),
                    expect.objectContaining({ id: 'f2' }),
                ],
                startPosition: undefined,
            }),
        );
        expect(native.completePlayRequest).toHaveBeenCalledWith(7, 42);
        h.library.dispose();
    });

    it('正在播放与最近播放：只装该曲、不替换队列；起播位置换算成秒', async () => {
        const h = makeHarness();
        h.library.setup();
        h.request({ listId: 'queue', key: mediaKey(song('q2')) }, 1);
        h.request(
            {
                listId: 'history',
                key: mediaKey(song('h1')),
                startPositionMs: 12_500,
            },
            2,
        );
        await flush();
        const calls = h.player.loadForController.mock.calls.map(
            ([request]) => request,
        );
        expect(calls[0]).toMatchObject({ item: { id: 'q2' } });
        expect(calls[0]?.queue).toBeUndefined();
        expect(calls[1]).toMatchObject({
            item: { id: 'h1' },
            startPosition: 12.5,
        });
        expect(native.completePlayRequest).toHaveBeenCalledWith(1, 42);
        expect(native.completePlayRequest).toHaveBeenCalledWith(2, 42);
        h.library.dispose();
    });

    it('条目已不在当前数据里（快照过期）或 key 不合法：不动播放器，回报未装入', async () => {
        const h = makeHarness();
        h.library.setup();
        h.request({ listId: 'favorite', key: mediaKey(song('gone')) }, 3);
        h.request({ listId: 'queue', key: 'not-a-media-key' }, 4);
        await flush();
        expect(h.player.loadForController).not.toHaveBeenCalled();
        expect(native.completePlayRequest).toHaveBeenCalledWith(3, 0);
        expect(native.completePlayRequest).toHaveBeenCalledWith(4, 0);
        h.library.dispose();
    });

    it('装入失败或播放器抛错：回报未装入', async () => {
        const h = makeHarness();
        h.library.setup();
        h.player.loadForController.mockResolvedValueOnce({ status: 'failed' });
        h.request({ listId: 'queue', key: mediaKey(song('q1')) }, 5);
        h.player.loadForController.mockRejectedValueOnce(new Error('boom'));
        h.request({ listId: 'queue', key: mediaKey(song('q2')) }, 6);
        await flush();
        expect(native.completePlayRequest).toHaveBeenCalledWith(5, 0);
        expect(native.completePlayRequest).toHaveBeenCalledWith(6, 0);
        h.library.dispose();
    });

    it('有效期：以原生截止时刻为准、留出回报余量；本实例停止后失效', async () => {
        const h = makeHarness();
        h.library.setup();
        let release: () => void = () => {};
        let seenValid: boolean | undefined;
        h.player.loadForController.mockImplementationOnce(async request => {
            await new Promise<void>(resolve => (release = resolve));
            seenValid = request.isValid();
            return { status: 'cancelled' };
        });
        h.request({ listId: 'queue', key: mediaKey(song('q1')) }, 8);
        await flush();
        await jest.advanceTimersByTimeAsync(4_600);
        release();
        await flush();
        expect(seenValid).toBe(false);
        expect(native.completePlayRequest).toHaveBeenCalledWith(8, 0);

        h.player.loadForController.mockImplementationOnce(async request => {
            await new Promise<void>(resolve => (release = resolve));
            seenValid = request.isValid();
            return { status: 'cancelled' };
        });
        h.request({ listId: 'queue', key: mediaKey(song('q1')) }, 9);
        await flush();
        h.library.dispose();
        release();
        await flush();
        expect(seenValid).toBe(false);
    });

    it('原生取消（如清空队列 / 停止）后才轮到的点播：判为失效、不动播放器，回报未装入', async () => {
        const h = makeHarness();
        h.library.setup();
        let release: () => void = () => {};
        let seenValid: boolean | undefined;
        h.player.loadForController.mockImplementationOnce(async request => {
            await new Promise<void>(resolve => (release = resolve));
            seenValid = request.isValid();
            return { status: 'cancelled' };
        });
        h.request({ listId: 'favorite', key: mediaKey(song('f1')) }, 10);
        await flush();
        h.cancel(10);
        release();
        await flush();
        expect(seenValid).toBe(false);
        expect(native.completePlayRequest).toHaveBeenCalledWith(10, 0);
        h.library.dispose();
    });

    it('取消的不是在途请求（已结算或未知）：不影响之后同号以外的请求', async () => {
        const h = makeHarness();
        h.library.setup();
        h.cancel(99);
        h.request({ listId: 'queue', key: mediaKey(song('q1')) }, 11);
        await flush();
        expect(native.completePlayRequest).toHaveBeenCalledWith(11, 42);
        h.library.dispose();
    });

    it('两次判定：开始装留 500ms 余量，装好后只看实际截止时刻', async () => {
        const h = makeHarness();
        h.library.setup();
        let captured: ControllerLoadRequest | undefined;
        let finish: () => void = () => {};
        h.player.loadForController.mockImplementationOnce(async request => {
            captured = request;
            await new Promise<void>(resolve => (finish = resolve));
            return { status: 'loaded', slotId: 42 };
        });
        const start = Date.now();
        h.request(
            {
                listId: 'queue',
                key: mediaKey(song('q1')),
                deadlineMs: start + 5000,
            },
            12,
        );
        await flush();
        if (!captured) {
            throw new Error('点播未交给播放器');
        }
        // 4,450ms 进入装槽：可以开始
        jest.setSystemTime(start + 4_450);
        expect(captured.isValid()).toBe(true);
        // 4,550ms 装槽返回：开始余量已过，但实际截止未到，定位照做
        jest.setSystemTime(start + 4_550);
        expect(captured.isValid()).toBe(false);
        expect(captured.isStillValid()).toBe(true);
        // 越过实际截止：不再定位
        jest.setSystemTime(start + 5_001);
        expect(captured.isStillValid()).toBe(false);
        finish();
        await flush();
        expect(native.completePlayRequest).toHaveBeenCalledWith(12, 42);
        h.library.dispose();
    });
});
