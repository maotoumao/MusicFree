import axios from 'axios';

import { createLegacyAdapter, defaultRecommendTagOf } from './legacyCompat';
import { buildMethods, type MethodContext } from './methods';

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

// —— 旧版插件兼容（走真实归口 buildMethods，验证兼容适配接管调用的那几处）——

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

describe('getLyric 旧歌词协议', () => {
    const music = {
        platform: 'p',
        id: '1',
        title: 't',
        artist: 'a',
        album: '',
        artwork: '',
        duration: 0,
    } as MusicItem;
    const LRC = '[00:01.00]line';
    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('没有 rawLrc、lrc 是 http(s) URL → 用 App 自己的 axios 下载当 rawLrc（不带插件实例的默认头）', async () => {
        const get = jest.fn(async () => ({ data: LRC }));
        jest.spyOn(axios, 'get').mockImplementation(get as never);
        const methods = methodsOf({
            getLyric: async () => ({ lrc: 'https://ex/a.lrc' }),
        });

        await expect(methods.getLyric(music)).resolves.toMatchObject({
            rawLrc: LRC,
        });
        expect(get).toHaveBeenCalledWith(
            'https://ex/a.lrc',
            expect.objectContaining({ responseType: 'text' }),
        );
    });

    it('歌词地址回了网页（失效跳登录页仍是 200）→ 按失败抛出，不当歌词', async () => {
        const methods = methodsOf({
            getLyric: async () => ({ lrc: 'https://ex/a.lrc' }),
        });
        jest.spyOn(axios, 'get').mockImplementationOnce((async () => ({
            data: '<html><body>login</body></html>',
            headers: { 'content-type': 'text/html; charset=utf-8' },
        })) as never);
        await expect(methods.getLyric(music)).rejects.toThrow();

        jest.spyOn(axios, 'get').mockImplementationOnce((async () => ({
            data: '  <!DOCTYPE html><html></html>',
            headers: {},
        })) as never);
        await expect(methods.getLyric(music)).rejects.toThrow();

        // 没有 <html> 外壳、直接吐 body 片段的错误页
        jest.spyOn(axios, 'get').mockImplementationOnce((async () => ({
            data: '<body>404</body>',
            headers: {},
        })) as never);
        await expect(methods.getLyric(music)).rejects.toThrow();

        // 以注释开头的登录页
        jest.spyOn(axios, 'get').mockImplementationOnce((async () => ({
            data: '<!-- gw --><!doctype html><p>login</p>',
            headers: {},
        })) as never);
        await expect(methods.getLyric(music)).rejects.toThrow();
    });

    it('歌词地址回了 200 的 JSON 错误体 → 按失败抛出，不当歌词', async () => {
        const methods = methodsOf({
            getLyric: async () => ({ lrc: 'https://ex/a.lrc' }),
        });
        jest.spyOn(axios, 'get').mockImplementationOnce((async () => ({
            data: ' {"code":404,"msg":"not found"}',
            headers: {},
        })) as never);
        await expect(methods.getLyric(music)).rejects.toThrow();

        jest.spyOn(axios, 'get').mockImplementationOnce((async () => ({
            data: '[{"error":"unavailable"}]',
            headers: {},
        })) as never);
        await expect(methods.getLyric(music)).rejects.toThrow();
    });

    it('以花括号开头但不是 JSON 的文本照常收下', async () => {
        const text = '{作词} 某人\n[00:01.00]line';
        jest.spyOn(axios, 'get').mockImplementationOnce((async () => ({
            data: text,
            headers: {},
        })) as never);
        const methods = methodsOf({
            getLyric: async () => ({ lrc: 'https://ex/a.lrc' }),
        });

        await expect(methods.getLyric(music)).resolves.toMatchObject({
            rawLrc: text,
        });
    });

    it('正文是 LRC 就收下，哪怕响应头说是 text/html（PHP 接口的默认头）', async () => {
        jest.spyOn(axios, 'get').mockImplementationOnce((async () => ({
            data: LRC,
            headers: { 'content-type': 'text/html; charset=UTF-8' },
        })) as never);
        const methods = methodsOf({
            getLyric: async () => ({ lrc: 'https://ex/a.lrc' }),
        });

        await expect(methods.getLyric(music)).resolves.toMatchObject({
            rawLrc: LRC,
        });
    });

    it('插件给的 rawLrc 只有空白 → 当没有，回落到歌词地址', async () => {
        const get = jest.fn(async () => ({ data: LRC }));
        jest.spyOn(axios, 'get').mockImplementation(get as never);
        const methods = methodsOf({
            getLyric: async () => ({ rawLrc: '  \n', lrc: 'https://ex/a.lrc' }),
        });

        await expect(methods.getLyric(music)).resolves.toMatchObject({
            rawLrc: LRC,
        });
    });

    it('返回里的 lrc 不是 URL 时用歌曲自带的歌词 URL', async () => {
        const get = jest.fn(async () => ({ data: LRC }));
        jest.spyOn(axios, 'get').mockImplementation(get as never);
        const methods = methodsOf({
            getLyric: async () => ({ lrc: 'not a url' }),
        });

        await methods.getLyric({ ...music, lrc: 'http://ex/b.lrc' });

        expect(get).toHaveBeenCalledWith('http://ex/b.lrc', expect.anything());
    });

    it('歌曲自带 rawLrc 优先于下载（0.x 同序）', async () => {
        const get = jest.fn();
        jest.spyOn(axios, 'get').mockImplementation(get as never);
        const withUrl = methodsOf({
            getLyric: async () => ({ lrc: 'https://ex/a.lrc' }),
        });
        const withoutUrl = methodsOf({ getLyric: async () => ({}) });
        const item = { ...music, rawLrc: LRC };

        await expect(withUrl.getLyric(item)).resolves.toMatchObject({
            rawLrc: LRC,
        });
        await expect(withoutUrl.getLyric(item)).resolves.toMatchObject({
            rawLrc: LRC,
        });
        expect(get).not.toHaveBeenCalled();
    });

    it('下载失败 → 抛出，交给上层按失败处理（不当成「没有歌词」缓存）', async () => {
        const boom = new Error('404');
        const get = jest.fn(async () => {
            throw boom;
        });
        jest.spyOn(axios, 'get').mockImplementation(get as never);
        const methods = methodsOf({
            getLyric: async () => ({ lrc: 'https://ex/a.lrc' }),
        });

        await expect(methods.getLyric(music)).rejects.toBe(boom);
    });

    it('补拉失败时即便插件给了译文也抛出：只带译文的结果不该被当成完整歌词缓存', async () => {
        const boom = new Error('offline');
        const get = jest.fn(async () => {
            throw boom;
        });
        jest.spyOn(axios, 'get').mockImplementation(get as never);
        const methods = methodsOf({
            getLyric: async () => ({
                lrc: 'https://ex/a.lrc',
                translation: '[00:01.00]译文',
            }),
        });

        await expect(methods.getLyric(music)).rejects.toBe(boom);
    });

    it('插件没实现 getLyric：照样用条目自带的 rawLrc / 歌词 URL（0.x 行为）', async () => {
        const get = jest.fn(async () => ({ data: LRC }));
        jest.spyOn(axios, 'get').mockImplementation(get as never);
        const methods = methodsOf({});

        await expect(
            methods.getLyric({ ...music, rawLrc: 'own' }),
        ).resolves.toMatchObject({ rawLrc: 'own' });
        await expect(
            methods.getLyric({ ...music, lrc: 'https://ex/d.lrc' }),
        ).resolves.toMatchObject({ rawLrc: LRC });
        await expect(methods.getLyric(music)).resolves.toBeNull();
    });

    it('插件不可用（没有 definition）→ 不碰条目歌词，照旧 null', async () => {
        const methods = buildMethods({
            platform: 'p',
            getDefinition: () => undefined,
            ensureLoaded: () => Promise.resolve(),
            adaptFn: createLegacyAdapter({}),
        });

        await expect(
            methods.getLyric({ ...music, rawLrc: 'own' }),
        ).resolves.toBeNull();
    });

    it('插件返回 null：照样回落到歌曲自带的 rawLrc / 歌词 URL', async () => {
        const get = jest.fn(async () => ({ data: LRC }));
        jest.spyOn(axios, 'get').mockImplementation(get as never);
        const methods = methodsOf({ getLyric: async () => null });

        await expect(
            methods.getLyric({ ...music, rawLrc: 'own' }),
        ).resolves.toMatchObject({ rawLrc: 'own' });
        await expect(
            methods.getLyric({ ...music, lrc: 'https://ex/c.lrc' }),
        ).resolves.toMatchObject({ rawLrc: LRC });
        expect(get).toHaveBeenCalledWith('https://ex/c.lrc', expect.anything());
    });

    it('已有 rawLrc 不补拉；返回 null 又没有可回落的 → 照旧是 null', async () => {
        const get = jest.fn();
        jest.spyOn(axios, 'get').mockImplementation(get as never);
        const methods = methodsOf({
            getLyric: async () => ({
                rawLrc: 'own',
                lrc: 'https://ex/a.lrc',
            }),
        });
        await expect(methods.getLyric(music)).resolves.toMatchObject({
            rawLrc: 'own',
        });
        expect(get).not.toHaveBeenCalled();

        await expect(
            methodsOf({ getLyric: async () => null }).getLyric(music),
        ).resolves.toBeNull();
    });
});

describe('详情方法缺失：用条目内嵌的 musicList', () => {
    const embedded = {
        platform: 'p',
        id: 'al',
        title: 'Album',
        musicList: [
            { id: 'm1', platform: 'other', title: 'x' },
            { title: '无 id' },
        ],
    };

    it('getAlbumInfo / getPlaylistInfo 没实现 → 内嵌列表当唯一一页，并盖本插件 platform', async () => {
        const methods = methodsOf({});

        const album = await methods.getAlbumInfo(embedded as never, 1);
        const playlist = await methods.getPlaylistInfo(embedded as never, 1);

        for (const result of [album, playlist]) {
            expect(result).toEqual({
                isEnd: true,
                musicList: [{ id: 'm1', platform: 'p', title: 'x' }],
            });
        }
    });

    it('没有内嵌列表 → 空的一页（不是 null，不进错误态）', async () => {
        await expect(
            methodsOf({}).getAlbumInfo({ platform: 'p', id: 'x' } as never, 1),
        ).resolves.toEqual({ isEnd: true, musicList: [] });
    });

    it('插件不可用（没有 definition）→ 照旧返回 null', async () => {
        const methods = buildMethods({
            platform: 'p',
            getDefinition: () => undefined,
            ensureLoaded: () => Promise.resolve(),
            adaptFn: createLegacyAdapter({}),
        });

        await expect(
            methods.getAlbumInfo(embedded as never, 1),
        ).resolves.toBeNull();
    });

    it('实现了旧名 getMusicSheetInfo 的插件照常调用它', async () => {
        const getMusicSheetInfo = jest.fn(async () => ({
            isEnd: true,
            musicList: [],
        }));

        await methodsOf({ getMusicSheetInfo }).getPlaylistInfo(
            embedded as never,
            1,
        );

        expect(getMusicSheetInfo).toHaveBeenCalled();
    });
});

describe('defaultRecommendTagOf 推荐歌单默认分类', () => {
    it('走兼容的插件 → 空 id 的默认分类，每次现造', () => {
        expect(defaultRecommendTagOf({})).toEqual({ id: '' });
        expect(defaultRecommendTagOf({ appVersion: '^0.6.0' })).toEqual({
            id: '',
        });
        expect(defaultRecommendTagOf({})).not.toBe(defaultRecommendTagOf({}));
    });

    it('范围排除了 0.x 的插件 → 没有默认分类', () => {
        expect(defaultRecommendTagOf({ appVersion: '^1.0.0' })).toBeUndefined();
    });
});
