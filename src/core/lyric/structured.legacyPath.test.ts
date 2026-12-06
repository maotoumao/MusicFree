/**
 * 只返回行级文本（rawLrc / translation）的旧插件：接入结构化歌词之后，解析结果必须与之前逐字节一致
 * 「之前」的算法照抄在 parseBefore 里当基准；另留几条写死的期望值，防止基准和新路径一起漂移
 */
import { parseLyric } from './parser';
import { parseRawLyric } from './structured';

import type { RawLyric } from '@/types';

/** 接入结构化歌词之前，歌词管理器解析一份来源的做法（原 Lyric#parseSource） */
function parseBefore(source: RawLyric | null | undefined) {
    const rawLrc = typeof source?.rawLrc === 'string' ? source.rawLrc : '';
    const translation =
        typeof source?.translation === 'string'
            ? source.translation
            : undefined;
    return parseLyric(rawLrc, { translation });
}

const TIMED = '[ti:歌名]\n[offset:300]\n[00:01.00]a\n[00:03.50]b\n[00:05.00]';
const TIMED_TRANSLATION = '[00:01.00]甲\n[00:03.50]乙';

const LEGACY_RESULTS: [string, unknown][] = [
    ['只有带时间轴的 rawLrc', { rawLrc: TIMED }],
    [
        'rawLrc + 带时间轴的译文',
        { rawLrc: TIMED, translation: TIMED_TRANSLATION },
    ],
    ['rawLrc + 纯文本译文', { rawLrc: TIMED, translation: '甲\n乙' }],
    ['一行多时间戳', { rawLrc: '[00:01.00][00:09.00]副歌\n[00:05.00]主歌' }],
    ['正文另起一行', { rawLrc: '[00:01.00]\n第一句\n[00:02.00]第二句' }],
    ['纯文本', { rawLrc: '第一行\n\n第二行', translation: 'one\ntwo' }],
    ['只有译文', { translation: TIMED_TRANSLATION }],
    ['空白', { rawLrc: '  \n ' }],
    ['只有头部标签', { rawLrc: '[ti:歌名]\n[ar:歌手]' }],
    ['CRLF 换行', { rawLrc: '[00:01.00]a\r\n[00:02.00]b\r\n' }],
    ['带旧协议的歌词 URL', { rawLrc: TIMED, lrc: 'https://ex/a.lrc' }],
    ['字段类型不对', { rawLrc: 42, translation: ['甲'] }],
    ['译文类型不对', { rawLrc: TIMED, translation: null }],
    ['带不认识的字段', { rawLrc: TIMED, extra: { deep: true } }],
    ['null', null],
    ['undefined', undefined],
];

describe('旧插件路径：解析结果与接入结构化歌词之前逐字节一致', () => {
    it.each(LEGACY_RESULTS)('%s', (_name, raw) => {
        const before = parseBefore(raw as RawLyric);
        const after = parseRawLyric(raw as RawLyric);

        expect(JSON.stringify(after)).toBe(JSON.stringify(before));
        // 连「有没有这个键」也要一致：不能多出值为 undefined 的新字段
        expect(after).toStrictEqual(before);
    });

    it('写死的期望值：带时间轴的 rawLrc + 译文', () => {
        expect(
            JSON.stringify(
                parseRawLyric({
                    rawLrc: TIMED,
                    translation: TIMED_TRANSLATION,
                }),
            ),
        ).toBe(
            '{"lines":[' +
                '{"time":1,"text":"a","index":0,"translation":"甲"},' +
                '{"time":3.5,"text":"b","index":1,"translation":"乙"},' +
                '{"time":5,"text":"","index":2}' +
                '],"meta":{"ti":"歌名","offset":0.3},"timed":true,"sourceLines":2}',
        );
    });

    it('写死的期望值：纯文本 rawLrc + 纯文本译文', () => {
        expect(
            JSON.stringify(
                parseRawLyric({ rawLrc: '第一行\n第二行', translation: 'one' }),
            ),
        ).toBe(
            '{"lines":[' +
                '{"time":0,"text":"第一行","index":0,"translation":"one"},' +
                '{"time":0,"text":"第二行","index":1}' +
                '],"meta":{},"timed":false,"sourceLines":2}',
        );
    });

    it('写死的期望值：只有译文时拿译文当正文', () => {
        expect(
            JSON.stringify(parseRawLyric({ translation: '[00:02.00]only' })),
        ).toBe(
            '{"lines":[{"time":2,"text":"only","index":0}],' +
                '"meta":{},"timed":true,"sourceLines":1}',
        );
    });
});

describe('行级路径上的音译', () => {
    it('两轨都有时间轴 → 按时间戳配，与译文互不影响', () => {
        expect(
            parseRawLyric({
                rawLrc: '[00:01.00]君\n[00:02.00]僕',
                translation: '[00:02.00]我',
                romanization: '[00:01.00]kimi\n[00:02.00]boku',
            }).lines,
        ).toStrictEqual([
            { time: 1, text: '君', index: 0, romanization: 'kimi' },
            {
                time: 2,
                text: '僕',
                index: 1,
                translation: '我',
                romanization: 'boku',
            },
        ]);
    });

    it('音译是纯文本 → 按行号逐行配（与译文同一套规则）', () => {
        expect(
            parseRawLyric({
                rawLrc: '[00:01.00]君\n[00:02.00]僕',
                romanization: 'kimi\n\nboku\nextra',
            }).lines,
        ).toStrictEqual([
            { time: 1, text: '君', index: 0, romanization: 'kimi' },
            { time: 2, text: '僕', index: 1, romanization: 'boku' },
        ]);
    });

    it('rawLrc 缺失、译文顶替正文时，音译合到顶替上来的那一轨上', () => {
        expect(
            parseRawLyric({
                translation: '[ti:译]\n[00:01.00]你\n[00:02.00]我',
                romanization: '[00:02.00]wo',
            }),
        ).toStrictEqual({
            lines: [
                { time: 1, text: '你', index: 0 },
                { time: 2, text: '我', index: 1, romanization: 'wo' },
            ],
            meta: { ti: '译' },
            timed: true,
            sourceLines: 2,
        });
        // 纯文本同理，按行号配
        expect(
            parseRawLyric({
                rawLrc: '[ar:x]',
                translation: '你\n我',
                romanization: 'ni',
            }).lines,
        ).toStrictEqual([
            { time: 0, text: '你', index: 0, romanization: 'ni' },
            { time: 0, text: '我', index: 1 },
        ]);
    });

    it('正文没有歌词行时，音译不顶替正文', () => {
        expect(parseRawLyric({ romanization: '[00:01.00]kimi' }).lines).toEqual(
            [],
        );
    });
});
