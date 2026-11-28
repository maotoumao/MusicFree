import { flattenGroups } from './rows';

import type { PlaylistGroup, PlaylistItemBase } from '@/types';

function item(id: string): PlaylistItemBase {
    return { platform: 'p', id, title: id } as PlaylistItemBase;
}

it('同一榜单出现在两个分组：行 key 不重复', () => {
    const groups: PlaylistGroup[] = [
        { title: '官方', data: [item('a'), item('b'), item('c')] },
        { title: '特色', data: [item('a'), item('b'), item('c')] },
    ];
    const keys = flattenGroups(groups, 2).map(row => row.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toHaveLength(6);
});

it('同名分组、无标题分组、组内重复条目：key 仍全表唯一', () => {
    const groups = [
        { title: '榜', data: [item('a')] },
        { title: '榜', data: [item('a')] },
        { data: [item('a'), item('a'), item('a'), item('a')] },
        { data: [item('a')] },
    ] as PlaylistGroup[];
    const keys = flattenGroups(groups, 2).map(row => row.key);
    expect(new Set(keys).size).toBe(keys.length);
});

it('分组身份稳定：刷新后同一数据得到同一组 key', () => {
    const make = (): PlaylistGroup[] => [
        { title: '官方', data: [item('a'), item('b')] },
        { title: '特色', data: [item('a')] },
    ];
    expect(flattenGroups(make(), 2).map(row => row.key)).toEqual(
        flattenGroups(make(), 2).map(row => row.key),
    );
});

it('合法标题恰好长得像去重后缀（榜单、榜单、榜单#1）：key 仍全表唯一', () => {
    const groups: PlaylistGroup[] = [
        { title: '榜单', data: [item('a')] },
        { title: '榜单', data: [item('a')] },
        { title: '榜单#1', data: [item('a')] },
        { title: '榜单|i:0', data: [item('a')] },
        { data: [item('a')] },
    ];
    const keys = flattenGroups(groups, 2).map(row => row.key);
    expect(new Set(keys).size).toBe(keys.length);
});

describe('按列数成行', () => {
    const groups: PlaylistGroup[] = [
        { title: '官方', data: ['a', 'b', 'c', 'd', 'e'].map(item) },
        { title: '特色', data: ['f', 'g'].map(item) },
    ];
    const cellIds = (columns: number) =>
        flattenGroups(groups, columns).map(row =>
            row.type === 'header'
                ? row.title
                : row.items.map(cell => cell.id).join(''),
        );

    it('两列（手机）：两个一行、组末单个成行', () => {
        expect(cellIds(2)).toEqual(['官方', 'ab', 'cd', 'e', '特色', 'fg']);
    });

    it('四列：组末行不满、下一组另起一行', () => {
        expect(cellIds(4)).toEqual(['官方', 'abcd', 'e', '特色', 'fg']);
    });

    it('列数多于条目：整组一行', () => {
        expect(cellIds(8)).toEqual(['官方', 'abcde', '特色', 'fg']);
    });

    it.each([2, 3, 4, 6])(
        '%i 列：key 全表唯一（同一榜单跨组出现）',
        columns => {
            const dup: PlaylistGroup[] = [
                { title: '官方', data: ['a', 'b', 'c'].map(item) },
                { title: '特色', data: ['a', 'b', 'c'].map(item) },
                { data: ['a', 'a', 'a', 'a', 'a'].map(item) },
            ];
            const keys = flattenGroups(dup, columns).map(row => row.key);
            expect(new Set(keys).size).toBe(keys.length);
        },
    );

    it('组内空洞不占格：其后的条目前移补齐', () => {
        const holey = [
            { title: '榜', data: [item('a'), undefined, item('b')] },
        ] as unknown as PlaylistGroup[];
        const rows = flattenGroups(holey, 2);
        expect(
            rows.map(row =>
                row.type === 'cells' ? row.items.map(c => c.id).join('') : '',
            ),
        ).toEqual(['', 'ab']);
    });

    it('首项是空洞的组不整组消失；全是空洞的组才跳过', () => {
        const holey = [
            { title: '榜', data: [undefined, item('a'), item('b')] },
            { title: '空', data: [undefined, undefined] },
        ] as unknown as PlaylistGroup[];
        expect(
            flattenGroups(holey, 2).map(row =>
                row.type === 'header'
                    ? row.title
                    : row.items.map(c => c.id).join(''),
            ),
        ).toEqual(['榜', 'ab']);
    });
});
