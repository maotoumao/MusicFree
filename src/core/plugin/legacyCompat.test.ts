import {
    checkAppVersion,
    createLegacyAdapter,
    SHEET_SEARCH_PROBE_TIMEOUT_MS,
} from './legacyCompat';
import { buildMethods, type MethodContext } from './methods';

import type { PluginDefinition } from '@/types';

// 兼容模块要读 App 版本、用前台超时：给原生依赖最小替身
jest.mock('@/infra/device', () => ({ appVersion: '1.0.0', os: 'android' }));
jest.mock('@/native/specs/NativeTimer', () => ({
    __esModule: true,
    default: {
        onTimerFire: () => undefined,
        setTimeout: () => undefined,
        clearTimeout: () => undefined,
    },
}));

// —— 旧版插件兼容（走真实归口 buildMethods，验证兼容适配接管调用的那几处）——

describe('checkAppVersion', () => {
    it('满足当前版本 / 未声明 / 范围写坏 → compatible', () => {
        expect(checkAppVersion('>=0.6.0', '1.0.0')).toBe('compatible');
        expect(checkAppVersion(undefined, '1.0.0')).toBe('compatible');
        expect(checkAppVersion('', '1.0.0')).toBe('compatible');
        expect(checkAppVersion('not a range', '1.0.0')).toBe('compatible');
    });

    it('只覆盖 0.x 旧版的范围 → legacy', () => {
        expect(checkAppVersion('^0.6.0', '1.0.0')).toBe('legacy');
        expect(checkAppVersion('<0.7.0', '1.0.0')).toBe('legacy');
        expect(checkAppVersion('>0.1.0 <1.0.0', '1.0.0')).toBe('legacy');
    });

    it('钉死某个 0.6 版本的范围也认得出（含发过的 beta）', () => {
        expect(checkAppVersion('0.6.1', '1.0.0')).toBe('legacy');
        expect(checkAppVersion('0.6.0', '1.0.0')).toBe('legacy');
        expect(checkAppVersion('0.6.3-beta.1', '1.0.0')).toBe('legacy');
        expect(checkAppVersion('0.6.0-beta.2', '1.0.0')).toBe('legacy');
    });

    it('新旧都不覆盖 → incompatible', () => {
        expect(checkAppVersion('<0.5.0', '1.0.0')).toBe('incompatible');
        expect(checkAppVersion('>=99.0.0', '1.0.0')).toBe('incompatible');
    });
});

/** 用一个假 definition 装配真实归口 */
function methodsOf(
    definition: Record<string, unknown>,
    over: Partial<MethodContext> = {},
) {
    return buildMethods({
        platform: 'p',
        getDefinition: () => definition as unknown as PluginDefinition,
        ensureLoaded: () => Promise.resolve(),
        // 没声明 App 版本范围的旧插件：走兼容分支
        adaptFn: createLegacyAdapter({
            supportedSearchTypes: over.supportedSearchTypes as string[],
        }),
        ...over,
    });
}

describe('search 歌单：未声明 supportedSearchType 的旧插件回退 sheet', () => {
    let now = 0;
    beforeEach(() => {
        now = 0;
        jest.spyOn(Date, 'now').mockImplementation(() => now);
    });
    afterEach(() => {
        jest.restoreAllMocks();
    });

    const hit = { isEnd: true, data: [{ id: '1', title: 'x' }] };
    const empty = { isEnd: true, data: [] };

    it('playlist 很快返回空 → 改发 sheet，拿到结果后记住、之后直接发 sheet', async () => {
        const search = jest.fn(async (_q: string, _p: number, type: string) =>
            type === 'sheet' ? hit : empty,
        );
        const methods = methodsOf({ search });

        const first = await methods.search('q', 1, 'playlist');
        expect(first.data).toHaveLength(1);
        expect(search.mock.calls.map(c => c[2])).toEqual(['playlist', 'sheet']);

        search.mockClear();
        await methods.search('q', 2, 'playlist');
        expect(search.mock.calls).toEqual([['q', 2, 'sheet']]);
    });

    it('playlist 有结果 → 记住 playlist，之后空结果也不再试 sheet', async () => {
        const search = jest
            .fn()
            .mockResolvedValueOnce(hit)
            .mockResolvedValue(empty);
        const methods = methodsOf({ search });

        await methods.search('q', 1, 'playlist');
        await methods.search('other', 1, 'playlist');

        expect(search.mock.calls.map(c => c[2])).toEqual([
            'playlist',
            'playlist',
        ]);
    });

    it('playlist 慢慢返回空 → 也回退 sheet（试探有超时上限）', async () => {
        const search = jest.fn(async (_q: string, _p: number, type: string) => {
            if (type === 'sheet') {
                return hit;
            }
            now += 60_000;
            return empty;
        });

        const result = await methodsOf({ search }).search('q', 1, 'playlist');

        expect(result.data).toHaveLength(1);
        expect(search.mock.calls.map(c => c[2])).toEqual(['playlist', 'sheet']);
    });

    it('playlist 直接抛错（查表分派的旧插件）→ 改发 sheet 并记住', async () => {
        const search = jest.fn(async (_q: string, _p: number, type: string) => {
            if (type === 'sheet') {
                return hit;
            }
            throw new Error('unknown type');
        });
        const methods = methodsOf({ search });

        await expect(methods.search('q', 1, 'playlist')).resolves.toEqual(
            expect.objectContaining({ data: [expect.anything()] }),
        );
        expect(search.mock.calls[1]).toEqual(['q', 1, 'sheet']);

        search.mockClear();
        await methods.search('q', 2, 'playlist');
        expect(search.mock.calls).toEqual([['q', 2, 'sheet']]);
    });

    it('playlist 抛错、sheet 正常返回空页 → 就是没有结果，返回空页且不记忆', async () => {
        const search = jest.fn(async (_q: string, _p: number, type: string) => {
            if (type === 'sheet') {
                return empty;
            }
            throw new Error('unknown type');
        });
        const methods = methodsOf({ search });

        await expect(methods.search('q', 1, 'playlist')).resolves.toEqual(
            empty,
        );
        search.mockClear();
        await methods.search('q', 1, 'playlist');
        expect(search.mock.calls.map(c => c[2])).toEqual(['playlist', 'sheet']);
    });

    it('playlist 抛错、sheet 走不进任何分支（返回 undefined）→ 原样抛出第一次的错误', async () => {
        const boom = new Error('network');
        const search = jest.fn(async (_q: string, _p: number, type: string) => {
            if (type === 'sheet') {
                return undefined;
            }
            throw boom;
        });

        await expect(
            methodsOf({ search }).search('q', 1, 'playlist'),
        ).rejects.toBe(boom);
    });

    it('playlist 抛错、sheet 返回的不是分页（如 {error}）→ 同样抛出第一次的错误', async () => {
        const boom = new Error('network');
        const search = jest.fn(async (_q: string, _p: number, type: string) => {
            if (type === 'sheet') {
                return { error: 'unsupported' };
            }
            throw boom;
        });

        await expect(
            methodsOf({ search }).search('q', 1, 'playlist'),
        ).rejects.toBe(boom);
    });

    it('playlist 抛错、sheet 也抛错 → 原样抛出第一次的错误', async () => {
        const boom = new Error('unknown type');
        const search = jest.fn(async (_q: string, _p: number, type: string) => {
            throw type === 'sheet' ? new Error('other') : boom;
        });

        await expect(
            methodsOf({ search }).search('q', 1, 'playlist'),
        ).rejects.toBe(boom);
    });

    it('不论第一次多久才失败都会试 sheet；同一个错误也只抛第一次的', async () => {
        const boom = new Error('network');
        const search = jest.fn(async () => {
            throw boom;
        });

        await expect(
            methodsOf({ search }).search('q', 1, 'playlist'),
        ).rejects.toBe(boom);
        expect(search).toHaveBeenCalledTimes(2);
    });

    it('playlist 走了默认分支返回单曲 → 改发 sheet，拿到歌单就记住 sheet', async () => {
        const song = {
            isEnd: true,
            data: [{ id: 's', title: 'song', album: 'al', duration: 200 }],
        };
        const sheets = {
            isEnd: true,
            data: [{ id: 'l', title: 'list', playCount: 9 }],
        };
        const search = jest.fn(async (_q: string, _p: number, type: string) =>
            type === 'sheet' ? sheets : song,
        );
        const methods = methodsOf({ search });

        const result = await methods.search('q', 1, 'playlist');
        await methods.search('q2', 1, 'playlist');

        expect(result.data.map(item => item.id)).toEqual(['l']);
        expect(search.mock.calls.map(c => c[2])).toEqual([
            'playlist',
            'sheet',
            'sheet',
        ]);
    });

    it('无效条目不算命中：playlist 页里只有一条合法的单曲 → 照样试 sheet、不记 playlist', async () => {
        const mixed = {
            isEnd: true,
            data: [
                null,
                { title: 'no id' },
                { id: 's', title: 'song', album: 'al' },
            ],
        };
        const sheets = { isEnd: true, data: [{ id: 'l', title: 'list' }] };
        const search = jest.fn(async (_q: string, _p: number, type: string) =>
            type === 'sheet' ? sheets : mixed,
        );

        const result = await methodsOf({ search }).search('q', 1, 'playlist');

        expect(result.data.map(item => item.id)).toEqual(['l']);
    });

    it('playlist 抛错、sheet 只给单曲 → 这个插件搜不了歌单，返回空页而非报错', async () => {
        const search = jest.fn(async (_q: string, _p: number, type: string) => {
            if (type === 'sheet') {
                return {
                    isEnd: false,
                    data: [{ id: 's', title: 'x', duration: 1 }],
                };
            }
            throw new Error('unknown type');
        });

        const result = await methodsOf({ search }).search('q', 1, 'playlist');

        expect(result).toEqual({ isEnd: true, data: [] });
    });

    it('两种类型都只给单曲 → 返回空页、不把单曲当歌单，也不记忆', async () => {
        const song = {
            isEnd: false,
            data: [{ id: 's', title: 'song', album: 'al' }],
        };
        const search = jest.fn(async () => song);
        const methods = methodsOf({ search });

        const result = await methods.search('q', 1, 'playlist');
        await methods.search('q', 1, 'playlist');

        expect(result.data).toEqual([]);
        expect(result.isEnd).toBe(true);
        expect(search).toHaveBeenCalledTimes(4);
    });

    it('歌单条目带了曲目数 / 播放量就不算单曲，即便也带了时长', async () => {
        const sheets = {
            isEnd: true,
            data: [{ id: 'l', title: 'list', duration: 1, worksNum: 3 }],
        };
        const search = jest.fn(async () => sheets);

        const result = await methodsOf({ search }).search('q', 1, 'playlist');

        expect(result.data).toHaveLength(1);
        expect(search).toHaveBeenCalledTimes(1);
    });

    it('并发搜索：先确认的结论不被迟到的一方改掉', async () => {
        let releasePlaylist: () => void = () => {};
        const playlistGate = new Promise<void>(resolve => {
            releasePlaylist = resolve;
        });
        let call = 0;
        const search = jest.fn(async (_q: string, _p: number, type: string) => {
            call += 1;
            if (type === 'sheet') {
                return hit;
            }
            if (call === 1) {
                // 第一次搜索的 playlist 迟迟不回，期间第二次搜索走完回退
                await playlistGate;
                return hit;
            }
            return empty;
        });
        const methods = methodsOf({ search });

        const slow = methods.search('a', 1, 'playlist');
        await methods.search('b', 1, 'playlist');
        releasePlaylist();
        await slow;

        search.mockClear();
        await methods.search('c', 1, 'playlist');
        expect(search.mock.calls).toEqual([['c', 1, 'sheet']]);
    });

    it('并发搜索：sheet 试探迟到时，不改掉另一次已确认的 playlist', async () => {
        let releaseSheet: () => void = () => {};
        const sheetGate = new Promise<void>(resolve => {
            releaseSheet = resolve;
        });
        const search = jest.fn(async (q: string, _p: number, type: string) => {
            if (type === 'sheet') {
                await sheetGate;
                return hit;
            }
            return q === 'a' ? empty : hit;
        });
        const methods = methodsOf({ search });

        // a：playlist 空 → 去试 sheet，卡住；期间 b 的 playlist 有结果、确认 playlist
        const slow = methods.search('a', 1, 'playlist');
        await methods.search('b', 1, 'playlist');
        releaseSheet();
        await slow;

        search.mockClear();
        await methods.search('c', 1, 'playlist');
        expect(search.mock.calls).toEqual([['c', 1, 'playlist']]);
    });

    it('sheet 试探超时 → 返回第一次的空结果，且不记忆', async () => {
        jest.useFakeTimers({ doNotFake: ['Date'] });
        try {
            const search = jest.fn((_q: string, _p: number, type: string) =>
                type === 'sheet'
                    ? new Promise<never>(() => undefined)
                    : Promise.resolve(empty),
            );
            const methods = methodsOf({ search });

            const pending = methods.search('q', 1, 'playlist');
            await jest.advanceTimersByTimeAsync(
                SHEET_SEARCH_PROBE_TIMEOUT_MS - 1,
            );
            let settled = false;
            pending.then(() => {
                settled = true;
            });
            await Promise.resolve();
            expect(settled).toBe(false);
            await jest.advanceTimersByTimeAsync(1);
            await expect(pending).resolves.toEqual(empty);

            search.mockClear();
            const again = methods.search('q', 1, 'playlist');
            await jest.advanceTimersByTimeAsync(SHEET_SEARCH_PROBE_TIMEOUT_MS);
            await again;
            expect(search.mock.calls.map(c => c[2])).toEqual([
                'playlist',
                'sheet',
            ]);
        } finally {
            jest.useRealTimers();
        }
    });

    it('两次都空 → 不记忆，下次搜索还会再试', async () => {
        const search = jest.fn(
            async (_q: string, _p: number, _type: string) => empty,
        );
        const methods = methodsOf({ search });

        await methods.search('q', 1, 'playlist');
        await methods.search('q2', 1, 'playlist');

        expect(search.mock.calls.map(c => c[2])).toEqual([
            'playlist',
            'sheet',
            'playlist',
            'sheet',
        ]);
    });

    it('sheet 试探抛错 → 仍返回第一次的空结果，不把错误抛给调用方', async () => {
        const search = jest.fn(async (_q: string, _p: number, type: string) => {
            if (type === 'sheet') {
                throw new Error('unknown type');
            }
            return empty;
        });

        await expect(
            methodsOf({ search }).search('q', 1, 'playlist'),
        ).resolves.toEqual({ isEnd: true, data: [] });
    });

    it('声明了 supportedSearchType 的插件、或搜的不是歌单：只调一次，不回退', async () => {
        const search = jest.fn(
            async (_q: string, _p: number, _type: string) => empty,
        );

        await methodsOf(
            { search },
            { supportedSearchTypes: ['music', 'playlist'] },
        ).search('q', 1, 'playlist');
        await methodsOf({ search }).search('q', 1, 'music');

        expect(search.mock.calls.map(c => c[2])).toEqual(['playlist', 'music']);
    });

    it('记忆按方法组隔离：新装配（插件重装）从头判断', async () => {
        const search = jest.fn(async (_q: string, _p: number, type: string) =>
            type === 'sheet' ? hit : empty,
        );
        await methodsOf({ search }).search('q', 1, 'playlist');
        search.mockClear();

        await methodsOf({ search }).search('q', 1, 'playlist');

        expect(search.mock.calls.map(c => c[2])).toEqual(['playlist', 'sheet']);
    });
});
