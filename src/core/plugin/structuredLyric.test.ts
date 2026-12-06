/**
 * 结构化歌词协议的插件侧：env.capabilities 能力声明，以及 getLyric 返回值经归口 / 0.x 兼容适配后新字段不丢
 * （字段的校验降级在歌词模块，见 core/lyric/structured）
 */
import axios from 'axios';

import { createLegacyAdapter } from './legacyCompat';
import { buildMethods } from './methods';
import { compile, createSandboxEnv } from './sandbox';

import type { MusicItem, PluginDefinition } from '@/types';

jest.mock('cheerio', () => ({}));
jest.mock('webdav', () => ({}));
jest.mock('@/infra/device', () => ({ appVersion: '1.0.0', os: 'android' }));
jest.mock('@/native/specs/NativeTimer', () => ({
    __esModule: true,
    default: {
        onTimerFire: () => undefined,
        setTimeout: () => undefined,
        clearTimeout: () => undefined,
    },
}));

const MUSIC = {
    platform: 'p',
    id: '1',
    title: 't',
    artist: 'a',
    album: '',
    artwork: '',
    duration: 0,
} as MusicItem;

const STRUCTURED = {
    rawLrc: '[00:01.00]Hello',
    translation: '[00:01.00]你好',
    romanization: '[00:01.00]hello',
    lines: [
        {
            start: 1000,
            original: [{ start: 1000, text: 'Hello' }],
            isBackground: false,
        },
    ],
};

/** 用假 definition 装配真实归口；legacy=true 时套上 0.x 兼容适配（没声明 App 版本范围的插件都会走） */
function methodsOf(definition: Record<string, unknown>, legacy: boolean) {
    return buildMethods({
        platform: 'p',
        getDefinition: () => definition as unknown as PluginDefinition,
        ensureLoaded: () => Promise.resolve(),
        adaptFn: legacy ? createLegacyAdapter({}) : undefined,
    });
}

afterEach(() => {
    jest.restoreAllMocks();
});

describe('env.capabilities', () => {
    it('插件能读到 structuredLyric === true（env 与 process.env 是同一份）', async () => {
        const { definition } = compile(
            `
            module.exports = {
                platform: 'caps',
                async getLyric() {
                    return {
                        rawLrc: String(env.capabilities && env.capabilities.structuredLyric)
                            + '/' + String(process.env.capabilities.structuredLyric),
                    };
                },
            };
            `,
            createSandboxEnv(() => ({})),
        );

        await expect(definition.getLyric?.(MUSIC)).resolves.toEqual({
            rawLrc: 'true/true',
        });
    });

    it('只读：插件改不动（插件代码是严格模式，写入直接抛错），也不会影响别的插件拿到的值', () => {
        const env = createSandboxEnv(() => ({}));
        const tamper = (statement: string) =>
            compile(
                `
                module.exports = {
                    platform: 'tamper',
                    getLyric() { ${statement} },
                };
                `,
                env,
            ).definition.getLyric?.(MUSIC);

        expect(Object.isFrozen(env.capabilities)).toBe(true);
        expect(() =>
            tamper('env.capabilities.structuredLyric = false;'),
        ).toThrow(TypeError);
        expect(() => tamper('env.capabilities = {};')).toThrow(TypeError);
        expect(env.capabilities).toEqual({ structuredLyric: true });
        expect(createSandboxEnv(() => ({})).capabilities).toEqual({
            structuredLyric: true,
        });
    });
});

describe('getLyric 返回值里的新字段', () => {
    it.each([
        ['不走兼容适配', false],
        ['走 0.x 兼容适配', true],
    ])('%s：romanization / lines 原样到达调用方', async (_name, legacy) => {
        const methods = methodsOf({ getLyric: async () => STRUCTURED }, legacy);

        await expect(methods.getLyric(MUSIC)).resolves.toEqual(STRUCTURED);
    });

    it('0.x 兼容适配补上条目自带的 rawLrc 时，lines 还在', async () => {
        const linesOnly = { lines: [] as unknown[], romanization: 'ro' };
        const methods = methodsOf({ getLyric: async () => linesOnly }, true);

        await expect(
            methods.getLyric({ ...MUSIC, rawLrc: '[00:01.00]embedded' }),
        ).resolves.toEqual({ ...linesOnly, rawLrc: '[00:01.00]embedded' });
    });

    it('只给了 lines（rawLrc 省略）：不按旧协议去下载歌词 URL', async () => {
        const get = jest.spyOn(axios, 'get');
        const linesOnly = { lines: STRUCTURED.lines };
        const methods = methodsOf({ getLyric: async () => linesOnly }, true);

        await expect(
            methods.getLyric({ ...MUSIC, lrc: 'https://ex/a.lrc' }),
        ).resolves.toEqual(linesOnly);
        expect(get).not.toHaveBeenCalled();
    });

    it('lines 是空数组不算新协议：仍按旧协议补拉', async () => {
        const get = jest
            .spyOn(axios, 'get')
            .mockResolvedValue({ data: '[00:01.00]fetched' });
        const methods = methodsOf(
            { getLyric: async () => ({ lines: [] }) },
            true,
        );

        await expect(
            methods.getLyric({ ...MUSIC, lrc: 'https://ex/a.lrc' }),
        ).resolves.toEqual({ lines: [], rawLrc: '[00:01.00]fetched' });
        expect(get).toHaveBeenCalledTimes(1);
    });
});
