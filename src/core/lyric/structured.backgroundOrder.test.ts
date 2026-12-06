/**
 * 背景行与主行同时开始时的先后：数组顺序不承载信息，归一后主行在前、背景行在后，
 * 背景行才会挂在同时开始的主行下面，而不是上一句下面
 */
import { findActiveLine } from './parser';
import { normalizeRawLyric, parseRawLyric } from './structured';

/** 归一后各行的 [start, 原文, 是否背景行] */
function order(lines: unknown[]) {
    return normalizeRawLyric({ lines }).lines?.map(line => [
        line.start,
        line.original,
        line.isBackground === true,
    ]);
}

describe('同 start 的主行排在背景行前面', () => {
    it('背景行在数组里排在主行前面：归一后挪到主行后面', () => {
        expect(
            order([
                { start: 1000, original: '上一句' },
                { start: 2000, original: '和声', isBackground: true },
                { start: 2000, original: '主唱' },
            ]),
        ).toEqual([
            [1000, '上一句', false],
            [2000, '主唱', false],
            [2000, '和声', true],
        ]);
    });

    it('主行之间、背景行之间保持插件给的先后', () => {
        expect(
            order([
                { start: 2000, original: '和1', isBackground: true },
                { start: 2000, original: '甲' },
                { start: 2000, original: '和2', isBackground: true },
                { start: 2000, original: '乙' },
                { start: 1000, original: '前' },
            ]),
        ).toEqual([
            [1000, '前', false],
            [2000, '甲', false],
            [2000, '乙', false],
            [2000, '和1', true],
            [2000, '和2', true],
        ]);
    });

    it('start 不同时仍只按 start 排：更早的背景行不会被挪到更晚的主行后面', () => {
        expect(
            order([
                { start: 2000, original: '主' },
                { start: 1500, original: '和', isBackground: true },
                { start: 1000, original: '前' },
            ]),
        ).toEqual([
            [1000, '前', false],
            [1500, '和', true],
            [2000, '主', false],
        ]);
    });

    it('isBackground 不是 true（非布尔、字符串）：按主行处理，不影响排序', () => {
        expect(
            order([
                { start: 2000, original: '甲', isBackground: 'yes' },
                { start: 2000, original: '和', isBackground: true },
                { start: 2000, original: '乙', isBackground: 1 },
            ]),
        ).toEqual([
            [2000, '甲', false],
            [2000, '乙', false],
            [2000, '和', true],
        ]);
    });

    it('已归一的对象（缓存读回）再归一一次：旧顺序被纠正，结果稳定', () => {
        const cachedInOldOrder = {
            lines: [
                { start: 1000, original: '上一句' },
                { start: 2000, original: '和声', isBackground: true },
                { start: 2000, original: '主唱' },
            ],
        };
        const once = normalizeRawLyric(cachedInOldOrder);
        expect(once.lines?.map(line => line.original)).toEqual([
            '上一句',
            '主唱',
            '和声',
        ]);
        expect(normalizeRawLyric(once)).toEqual(once);
    });

    it('当前行仍是同 start 里排在最后的主行，背景行不抢当前行', () => {
        const { lines } = parseRawLyric({
            lines: [
                { start: 1000, original: '上一句' },
                { start: 2000, original: '和声', isBackground: true },
                { start: 2000, original: '甲' },
                { start: 2000, original: '乙' },
                { start: 3000, original: '下一句' },
            ],
        });
        expect(lines.map(line => line.text)).toEqual([
            '上一句',
            '甲',
            '乙',
            '和声',
            '下一句',
        ]);
        expect(findActiveLine(lines, 2.5).line?.text).toBe('乙');
        expect(findActiveLine(lines, 2.5, 1).line?.text).toBe('乙');
        expect(findActiveLine(lines, 2.5, 3).line?.text).toBe('乙');
    });
});
