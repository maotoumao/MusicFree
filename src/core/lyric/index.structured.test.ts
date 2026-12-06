/**
 * 歌词管理器接入结构化歌词：取词 → 落缓存 → 解析发布 → 当前行 → 交给编辑器的文本
 * 取词链路本身（竞态、负缓存、自动搜索、关联等）的用例在 index.test.ts
 */
import { atomStore } from '@/utils/atomStore';
import { mediaKey } from '@/utils/media';

import {
    readCachedLyric,
    readCustomLyric,
    writeCachedLyric,
    writeCachedMiss,
} from './fileStore';
import { currentLineAtom, lyricAtom } from './store';

import { Lyric } from '.';

import type { LyricContent } from './types';
import type { IConfig } from '@/core/config';
import type { IMediaMeta } from '@/core/mediaMeta';
import type { IPlayer } from '@/core/player';
import type { IPluginManager } from '@/core/plugin';
import type { Progress } from '@/native/audioEngine';
import type { LyricOverride, MediaRef, MusicItem, RawLyric } from '@/types';

jest.mock('./fileStore', () => ({
    readCachedLyric: jest.fn(async () => ({ kind: 'absent' })),
    readCustomLyric: jest.fn(async () => null),
    writeCustomLyric: jest.fn(async () => undefined),
    writeCachedLyric: jest.fn(async () => undefined),
    writeCachedMiss: jest.fn(async () => undefined),
    deleteCustomLyric: jest.fn(async () => undefined),
    pruneLyricCache: jest.fn(async () => undefined),
    pruneCustomLyricTemps: jest.fn(async () => undefined),
}));
// 0.x 上传歌词兼容要读盘：这里恒当没有，另见 legacyUploadedLyric.test.ts
jest.mock('./legacyUploadedLyric', () => ({
    readLegacyUploadedLyric: jest.fn(async () => null),
    removeLegacyUploadedLyric: jest.fn(async () => undefined),
}));
jest.mock('@/infra/timer', () => ({
    withTimeout: <T>(promise: Promise<T>) => promise,
}));

const mockReadCache = jest.mocked(readCachedLyric);
const mockReadCustom = jest.mocked(readCustomLyric);
const mockWriteCache = jest.mocked(writeCachedLyric);
const mockWriteMiss = jest.mocked(writeCachedMiss);

beforeEach(() => {
    mockReadCache.mockReset().mockResolvedValue({ kind: 'absent' });
    mockReadCustom.mockReset().mockResolvedValue(null);
    mockWriteCache.mockReset().mockResolvedValue(undefined);
    mockWriteMiss.mockReset().mockResolvedValue(undefined);
});

const SONG: MusicItem = {
    platform: 'p',
    id: '1',
    title: '',
    artist: '',
    album: '',
    artwork: '',
    duration: 0,
};

/** 逐字原文 + 行内音译，译文放在顶层由宿主合并；第二行是和声 */
const STRUCTURED = {
    rawLrc: '[00:09.00]顶层原文不读',
    translation: '[00:01.00]你好\n[00:03.00]世界',
    lines: [
        {
            start: 1000,
            end: 2500,
            original: [
                { start: 1000, end: 1400, text: 'Hel' },
                { start: 1400, text: 'lo' },
            ],
            romanization: 'hello',
            // 插件多给的字段：不认识，不进缓存
            singerId: 7,
        },
        { start: 2000, original: '(ooh)', isBackground: true },
        { start: 3000, original: 'World' },
    ],
};

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function makeHarness(getLyric: () => Promise<unknown>) {
    let currentCb: ((item: MusicItem | null) => void) | undefined;
    let progressCb: ((progress: Progress) => void) | undefined;
    let position = 0;
    const overrides = new Map<string, LyricOverride>();
    const pluginGetLyric = jest.fn(getLyric);
    const lyric = new Lyric({
        config: {
            get: () => undefined,
            subscribe: () => () => undefined,
        } as unknown as IConfig,
        player: {
            subscribeCurrentMusic: (cb: (item: MusicItem | null) => void) => {
                currentCb = cb;
                cb(null);
                return () => {};
            },
            subscribeProgress: (cb: (progress: Progress) => void) => {
                progressCb = cb;
                return () => {};
            },
            getProgress: (): Progress => ({
                position,
                duration: 0,
                buffered: 0,
            }),
        } as unknown as IPlayer,
        pluginManager: {
            getByMediaItem: () => ({
                platform: 'p',
                supportedMethods: new Set(['getLyric']),
                methods: { getLyric: pluginGetLyric },
            }),
            getSearchablePlugins: () => [],
        } as unknown as IPluginManager,
        mediaMeta: {
            getLyricOffset: () => 0,
            setLyricOffset: () => {},
            getLyricOverride: (ref: MediaRef) => overrides.get(mediaKey(ref)),
            setLyricOverride: (ref: MediaRef, value: LyricOverride) => {
                overrides.set(mediaKey(ref), value);
                return true;
            },
            clearLyricOverride: () => {},
        } as unknown as IMediaMeta,
    });
    lyric.setup();
    return {
        lyric,
        pluginGetLyric,
        overrides,
        async play(item: MusicItem) {
            currentCb?.(item);
            await flush();
        },
        seek(pos: number) {
            position = pos;
            progressCb?.({ position: pos, duration: 0, buffered: 0 });
        },
    };
}

describe('插件返回结构化歌词', () => {
    it('发布的歌词行带片段、音译、背景标记；译文由顶层合进非背景行', async () => {
        const h = makeHarness(async () => STRUCTURED);

        await h.play(SONG);

        const state = atomStore.get(lyricAtom);
        expect(state.status).toBe('loaded');
        expect(state.timed).toBe(true);
        expect(state.hasTranslation).toBe(true);
        expect(state.hasRomanization).toBe(true);
        expect(state.lines).toStrictEqual([
            {
                time: 1,
                end: 2.5,
                text: 'Hello',
                textSegments: [
                    { time: 1, end: 1.4, text: 'Hel' },
                    { time: 1.4, text: 'lo' },
                ],
                romanization: 'hello',
                translation: '你好',
                index: 0,
            },
            { time: 2, text: '(ooh)', isBackground: true, index: 1 },
            { time: 3, text: 'World', translation: '世界', index: 2 },
        ]);
    });

    it('落缓存的是归一后的协议对象：毫秒、顶层字符串原样留着、不认识的字段去掉', async () => {
        const h = makeHarness(async () => STRUCTURED);

        await h.play(SONG);

        expect(mockWriteCache).toHaveBeenCalledTimes(1);
        expect(mockWriteCache.mock.calls[0]?.[1]).toStrictEqual({
            rawLrc: STRUCTURED.rawLrc,
            translation: STRUCTURED.translation,
            lines: [
                {
                    start: 1000,
                    end: 2500,
                    original: STRUCTURED.lines[0]?.original,
                    romanization: 'hello',
                },
                { start: 2000, original: '(ooh)', isBackground: true },
                { start: 3000, original: 'World' },
            ],
        });
        expect(mockWriteMiss).not.toHaveBeenCalled();
    });

    it('没有 rawLrc、只有 lines：照样有词，不记负缓存', async () => {
        const h = makeHarness(async () => ({
            lines: [{ start: 0, original: 'only' }],
        }));

        await h.play(SONG);

        expect(atomStore.get(lyricAtom).lines.map(l => l.text)).toEqual([
            'only',
        ]);
        expect(mockWriteMiss).not.toHaveBeenCalled();
    });

    it('lines 全部无效、也没有行级文本：记负缓存', async () => {
        const h = makeHarness(async () => ({
            lines: [{ start: -1, original: 'x' }],
        }));

        await h.play(SONG);

        expect(atomStore.get(lyricAtom).status).toBe('unavailable');
        expect(mockWriteMiss).toHaveBeenCalledTimes(1);
        expect(mockWriteCache).not.toHaveBeenCalled();
    });

    it('lines 无效时降回行级文本，缓存里不留坏掉的 lines', async () => {
        const h = makeHarness(async () => ({
            rawLrc: '[00:01.00]a',
            lines: 'oops',
        }));

        await h.play(SONG);

        expect(atomStore.get(lyricAtom).lines).toStrictEqual([
            { time: 1, text: 'a', index: 0 },
        ]);
        expect(mockWriteCache.mock.calls[0]?.[1]).toStrictEqual({
            rawLrc: '[00:01.00]a',
        });
    });

    it('从缓存读回同一份对象，发布结果与首次取词一致', async () => {
        const first = makeHarness(async () => STRUCTURED);
        await first.play(SONG);
        const fresh = atomStore.get(lyricAtom).lines;
        const cached = mockWriteCache.mock.calls[0]?.[1] as RawLyric;

        mockReadCache.mockResolvedValue({
            kind: 'hit',
            lyric: JSON.parse(JSON.stringify(cached)),
        });
        const second = makeHarness(async () => null);
        await second.play(SONG);

        expect(second.pluginGetLyric).not.toHaveBeenCalled();
        expect(atomStore.get(lyricAtom).lines).toStrictEqual(fresh);
    });
});

describe('当前行与派生内容', () => {
    it('和声开始不换当前行；悬浮歌词 / 小部件拿到的是主行的整行文字', async () => {
        const h = makeHarness(async () => STRUCTURED);
        const seen: LyricContent[] = [];
        const unsub = h.lyric.subscribeLyricContent(content =>
            seen.push(content),
        );
        await h.play(SONG);

        h.seek(1.2);
        expect(atomStore.get(currentLineAtom).index).toBe(0);
        // 2.2 秒：和声（2 秒起）已经开始，当前行不变、也不重复通知
        const notified = seen.length;
        h.seek(2.2);
        expect(atomStore.get(currentLineAtom).index).toBe(0);
        expect(seen).toHaveLength(notified);

        const latest = seen[seen.length - 1];
        expect(latest).toMatchObject({
            kind: 'line',
            line: { text: 'Hello', translation: '你好' },
            next: { text: 'World' },
        });

        h.seek(3.1);
        expect(atomStore.get(currentLineAtom).index).toBe(2);
        unsub();
    });
});

describe('交给编辑器的文本', () => {
    it('结构化歌词 → 行级 LRC（由解析出的行生成）；缓存里的结构化数据不动', async () => {
        const h = makeHarness(async () => STRUCTURED);

        await expect(h.lyric.getEffectiveLyric(SONG)).resolves.toStrictEqual({
            text: {
                rawLrc: '[00:01.00]Hello\n[00:02.00](ooh)\n[00:03.00]World',
                translation: '[00:01.00]你好\n[00:03.00]世界',
            },
            origin: { kind: 'plugin' },
        });
        expect(mockWriteCache.mock.calls[0]?.[1]).toHaveProperty('lines');
    });

    it('行级歌词原样给，音译不进编辑器', async () => {
        const h = makeHarness(async () => ({
            rawLrc: '[00:01.000]a',
            translation: '甲',
            romanization: 'A',
        }));

        await expect(h.lyric.getEffectiveLyric(SONG)).resolves.toStrictEqual({
            text: { rawLrc: '[00:01.000]a', translation: '甲' },
            origin: { kind: 'plugin' },
        });
    });

    it('关联来源是结构化歌词时同样换成 LRC', async () => {
        const source = { ...SONG, id: 'src' };
        const h = makeHarness(async () => STRUCTURED);
        h.overrides.set(mediaKey(SONG), {
            kind: 'associated',
            musicItem: source,
        });

        const effective = await h.lyric.getEffectiveLyric(SONG);

        expect(effective.origin).toEqual({
            kind: 'associated',
            musicItem: source,
        });
        expect(effective.text?.rawLrc).toBe(
            '[00:01.00]Hello\n[00:02.00](ooh)\n[00:03.00]World',
        );
    });

    it('取不到词 → text 为 null', async () => {
        const h = makeHarness(async () => null);

        await expect(h.lyric.getEffectiveLyric(SONG)).resolves.toEqual({
            text: null,
            origin: { kind: 'plugin' },
        });
    });
});

describe('只返回行级文本的旧插件', () => {
    it('发布的状态、落缓存的内容与接入结构化歌词之前一致', async () => {
        const h = makeHarness(async () => ({
            rawLrc: '[ti:歌名]\n[00:01.00]a\n[00:02.00]b',
            translation: '[00:01.00]甲',
            lrc: 'https://ex/a.lrc',
        }));

        await h.play(SONG);

        const state = atomStore.get(lyricAtom);
        expect(JSON.stringify(state.lines)).toBe(
            '[{"time":1,"text":"a","index":0,"translation":"甲"},' +
                '{"time":2,"text":"b","index":1}]',
        );
        expect(state).toMatchObject({
            status: 'loaded',
            meta: { ti: '歌名' },
            hasTranslation: true,
            hasRomanization: false,
            timed: true,
        });
        expect(mockWriteCache.mock.calls[0]?.[1]).toStrictEqual({
            rawLrc: '[ti:歌名]\n[00:01.00]a\n[00:02.00]b',
            translation: '[00:01.00]甲',
        });
    });

    it('行级音译：hasRomanization 为真，行上带 romanization', async () => {
        const h = makeHarness(async () => ({
            rawLrc: '[00:01.00]君',
            romanization: '[00:01.00]kimi',
        }));

        await h.play(SONG);

        const state = atomStore.get(lyricAtom);
        expect(state.hasRomanization).toBe(true);
        expect(state.hasTranslation).toBe(false);
        expect(state.lines).toStrictEqual([
            { time: 1, text: '君', index: 0, romanization: 'kimi' },
        ]);
    });
});
