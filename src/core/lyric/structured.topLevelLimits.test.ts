/**
 * 顶层译文 / 音译合进结构化行时的两道闸：
 * 判别「是否带时间标签」对行分隔符 U+2028 / U+2029 也是线性的；单行超过 1000 字的不合入
 */
import { parseRawLyric } from './structured';

import type { RawLyric } from '@/types';

/** U+2028 / U+2029：正则的多行模式把它们当行首，同时它们又算空白 */
const LINE_SEPARATOR = String.fromCharCode(0x2028);
const PARAGRAPH_SEPARATOR = String.fromCharCode(0x2029);

const LINES = [
    { start: 0, original: 'a' },
    { start: 1000, original: 'b' },
    { start: 2000, original: 'c' },
];

function column(raw: RawLyric, role: 'translation' | 'romanization') {
    return parseRawLyric(raw).lines.map(line => line[role]);
}

describe('判别顶层文本是否带时间标签：行分隔符不引发平方级扫描', () => {
    it.each([
        ['U+2028', LINE_SEPARATOR],
        ['U+2029', PARAGRAPH_SEPARATOR],
    ])('8 万个 %s 夹在两个字之间：200 ms 内判完', (_name, separator) => {
        const translation = `甲${separator.repeat(80_000)}乙`;

        const startedAt = performance.now();
        const translated = column({ lines: LINES, translation }, 'translation');
        const elapsed = performance.now() - startedAt;

        expect(elapsed).toBeLessThan(200);
        // 没有 CR / LF，整段是一行纯文本；它超过单行字数上限，配不上
        expect(translated).toEqual([undefined, undefined, undefined]);
    });

    it('判定口径不变：U+2028 / U+2029 之后的时间标签仍算「行首有标签」', () => {
        // 解析器只按 CR / LF 分行，这两份都解析不出带时间的行；
        // 但行分隔符后面跟着时间标签，本意是带时间轴，不按纯文本的行序号配
        for (const separator of [LINE_SEPARATOR, PARAGRAPH_SEPARATOR]) {
            expect(
                column(
                    {
                        lines: LINES,
                        translation: `甲${separator} [00:01.00]乙`,
                    },
                    'translation',
                ),
            ).toEqual([undefined, undefined, undefined]);
        }
    });

    it('判定口径不变：标签不在行首、或标签没写对，仍是纯文本', () => {
        expect(
            column(
                { lines: LINES, translation: '甲 [00:01.00]\n[00:xx]乙\n丙' },
                'translation',
            ),
        ).toEqual(['甲 [00:01.00]', '[00:xx]乙', '丙']);
    });

    it('判定口径不变：行首标签数值溢出，按带时间轴处理（一行都配不上）', () => {
        const overflow = `[${'9'.repeat(400)}:00.00]`;

        expect(
            column(
                { lines: LINES, translation: `  ${overflow}甲\n乙` },
                'translation',
            ),
        ).toEqual([undefined, undefined, undefined]);
    });
});

describe('顶层单行超过 1000 字：这一行配不上，其余照常', () => {
    const tooLong = '长'.repeat(1200);
    const longest = '满'.repeat(1000);

    it('带时间轴：超长的那一行不合入，前后的行照配；正好 1000 字的合入', () => {
        expect(
            column(
                {
                    lines: LINES,
                    translation: `[00:00.00]甲\n[00:01.00]${tooLong}\n[00:02.00]${longest}`,
                },
                'translation',
            ),
        ).toEqual(['甲', undefined, longest]);
    });

    it('纯文本：超长的那一行仍占它的行序号，后面的行不前移', () => {
        expect(
            column(
                { lines: LINES, romanization: `jia\n${tooLong}\n${longest}` },
                'romanization',
            ),
        ).toEqual(['jia', undefined, longest]);
    });

    it.each([
        ['带时间轴', `[00:00.00]${tooLong}\n[00:01.00]乙\n[00:02.00]丙`],
        ['纯文本', `${tooLong}\n乙\n丙`],
    ])(
        '%s：超长的行不占整首的字数预算，也不让这一类停止合并',
        (_name, translation) => {
            // 原文占掉 298,799 字，整首预算（30 万）剩 1201 字：
            // 超长行（1200 字）要是记了账，后两行就只放得下一行
            const filler = Array.from({ length: 299 }, (_line, i) => ({
                start: 10_000 + i,
                original: '字'.repeat(i === 0 ? 796 : 1000),
            }));

            const translated = column(
                { lines: [...LINES, ...filler], translation },
                'translation',
            );

            expect(translated.slice(0, 3)).toEqual([undefined, '乙', '丙']);
            // 预算确实只剩这么多：再多一个字就放不下
            expect(
                column(
                    {
                        lines: [...LINES, ...filler],
                        translation: `${'满'.repeat(1000)}\n${'满'.repeat(
                            202,
                        )}`,
                    },
                    'translation',
                ).slice(0, 3),
            ).toEqual(['满'.repeat(1000), undefined, undefined]);
        },
    );
});
