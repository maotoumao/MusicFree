import { toGridRows } from './gridRows';

import type { PlaylistItemBase } from '@/types';

function item(id: string): PlaylistItemBase {
    return { platform: 'p', id, title: id } as PlaylistItemBase;
}

const ids = (rows: PlaylistItemBase[][]) =>
    rows.map(row => row.map(cell => cell.id).join(''));

const items = ['a', 'b', 'c', 'd', 'e'].map(item);

it('两列（手机）：两个一行、末尾单个成行', () => {
    expect(ids(toGridRows(items, 2))).toEqual(['ab', 'cd', 'e']);
});

it('四列：末行不满', () => {
    expect(ids(toGridRows(items, 4))).toEqual(['abcd', 'e']);
});

it('列数多于条目：一行装完', () => {
    expect(ids(toGridRows(items, 8))).toEqual(['abcde']);
});

it('空列表没有行；非正列数按一列算', () => {
    expect(toGridRows([], 3)).toEqual([]);
    expect(ids(toGridRows(items.slice(0, 2), 0))).toEqual(['a', 'b']);
});
