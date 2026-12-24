import { act, create } from 'react-test-renderer';

import { useSelectedRecommendTag } from './useSelectedRecommendTag';

import type { RecommendPlaylistTagsResult } from '@/types';

type Selection = ReturnType<typeof useSelectedRecommendTag>;

/** 渲染 hook，返回读最新结果的函数 */
function render(platform: string, tags?: RecommendPlaylistTagsResult) {
    let latest: Selection;
    function Probe() {
        latest = useSelectedRecommendTag(platform, tags);
        return null;
    }
    act(() => {
        create(<Probe />);
    });
    return () => latest;
}

it('第一个总是默认分类，未选过时选中它；插件自己的空 id 不重复出现', () => {
    const read = render('a', {
        pinned: [
            { id: '', title: '插件的默认' },
            { id: 'pop', title: '流行' },
        ],
        data: [],
    });
    expect(read().pinnedTags.map(tag => tag.id)).toEqual(['', 'pop']);
    expect(read().selectedTag.id).toBe('');
    expect(read().hasChoice).toBe(true);
});

it('选了别的分类后还能选回默认', () => {
    const read = render('b', {
        pinned: [],
        data: [{ title: '组', data: [{ id: 'rock', title: '摇滚' }] }],
    });
    act(() => read().selectTag({ id: 'rock' }));
    expect(read().selectedTag.id).toBe('rock');
    act(() => read().selectTag(read().pinnedTags[0]!));
    expect(read().selectedTag.id).toBe('');
});

it('取不到标签时只剩默认分类', () => {
    const read = render('c', undefined);
    expect(read().selectedTag.id).toBe('');
    expect(read().hasChoice).toBe(false);
});
