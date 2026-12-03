import axios from 'axios';

import { createLegacyAdapter } from './legacyCompat';
import { buildMethods } from './methods';

import type { MusicItem, PluginDefinition } from '@/types';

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

// —— 兼容分支按声明的 App 版本范围收窄：范围排除了 0.x 的插件保持 1.x 原行为 ——

describe('createLegacyAdapter', () => {
    it('范围容得下 0.x（含官方模板的开放下限）、没声明、写坏 → 走兼容分支', () => {
        for (const range of [
            '^0.6.0',
            '>0.1.0-alpha.0',
            '>=0.6.0',
            undefined,
            '',
            '  ',
            'abc',
            '*',
            42,
        ]) {
            expect(
                createLegacyAdapter({ appVersion: range as string }),
            ).toEqual(expect.any(Function));
        }
    });

    it('范围排除了 0.x → 不走兼容分支', () => {
        for (const range of ['^1.0.0', '>=1.0.0', '1.x', '^2.0.0']) {
            expect(createLegacyAdapter({ appVersion: range })).toBeUndefined();
        }
    });

    it('每次新建：插件实例之间不共享记忆', () => {
        expect(createLegacyAdapter({})).not.toBe(createLegacyAdapter({}));
    });
});

describe('声明 ^1.0.0 的插件：与 1.x 原行为一致', () => {
    function methodsOf(definition: Record<string, unknown>) {
        return buildMethods({
            platform: 'p',
            getDefinition: () => definition as unknown as PluginDefinition,
            ensureLoaded: () => Promise.resolve(),
            adaptFn: createLegacyAdapter({ appVersion: '^1.0.0' }),
        });
    }

    const music = {
        platform: 'p',
        id: '1',
        title: 't',
        artist: 'a',
        album: '',
        artwork: '',
        duration: 0,
    } as MusicItem;

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('搜歌单：条目带 duration 也原样返回，不改发 sheet', async () => {
        const page = {
            isEnd: true,
            data: [{ id: 's1', title: 'x', duration: 120 }],
        };
        const search = jest.fn(async () => page);

        const result = await methodsOf({ search }).search('q', 1, 'playlist');

        expect(result.data).toHaveLength(1);
        expect(search.mock.calls).toEqual([['q', 1, 'playlist']]);
    });

    it('搜歌单：空页只调一次', async () => {
        const search = jest.fn(async () => ({ isEnd: true, data: [] }));

        await methodsOf({ search }).search('q', 1, 'playlist');

        expect(search).toHaveBeenCalledTimes(1);
    });

    it('取歌词：只有歌词 URL 和译文时不补拉，译文保留', async () => {
        const get = jest.spyOn(axios, 'get');
        const getLyric = async () => ({
            lrc: 'https://ex/a.lrc',
            translation: '[00:01.00]译文',
        });

        await expect(methodsOf({ getLyric }).getLyric(music)).resolves.toEqual({
            lrc: 'https://ex/a.lrc',
            translation: '[00:01.00]译文',
        });
        expect(get).not.toHaveBeenCalled();
    });

    it('没实现 getLyric：不用条目自带的歌词，返回 null', async () => {
        await expect(
            methodsOf({}).getLyric({ ...music, rawLrc: '[00:01.00]own' }),
        ).resolves.toBeNull();
    });

    it('没实现详情方法：不用条目内嵌的 musicList，返回 null', async () => {
        const embedded = { platform: 'p', id: 'a', musicList: [music] };

        await expect(
            methodsOf({}).getAlbumInfo(embedded as never, 1),
        ).resolves.toBeNull();
    });
});
