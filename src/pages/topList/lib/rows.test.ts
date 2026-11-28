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
    const keys = flattenGroups(groups).map(row => row.key);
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
    const keys = flattenGroups(groups).map(row => row.key);
    expect(new Set(keys).size).toBe(keys.length);
});

it('分组身份稳定：刷新后同一数据得到同一组 key', () => {
    const make = (): PlaylistGroup[] => [
        { title: '官方', data: [item('a'), item('b')] },
        { title: '特色', data: [item('a')] },
    ];
    expect(flattenGroups(make()).map(row => row.key)).toEqual(
        flattenGroups(make()).map(row => row.key),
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
    const keys = flattenGroups(groups).map(row => row.key);
    expect(new Set(keys).size).toBe(keys.length);
});
