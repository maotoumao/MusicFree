import { useInfiniteQuery } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import { pluginQueryKey, usePlugin } from '@/core/plugin';
import { useEmptyPageContinuation } from '@/hooks/useEmptyPageContinuation';

import type { Comment, MusicItem } from '@/types';

export interface CommentsQuery {
    comments: readonly Comment[];
    /** 首屏加载中（尚无任何数据） */
    isLoading: boolean;
    /** 首屏失败，或列表仍空时续拉下一页失败 */
    isError: boolean;
    /** 该音源不支持评论：入口本应置灰，此处兜底不发请求 */
    unsupported: boolean;
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    /** 加载下一页失败（已有数据，页尾可重试） */
    isFetchNextPageError: boolean;
    fetchNextPage: () => void;
    /** isError 后重试：首屏失败重拉，空列表续拉失败则重拉下一页 */
    retry: () => void;
}

/**
 * 歌曲评论分页查询：插件 getMusicComments 逐页拉取，isEnd 即到底
 * 只读；评论无稳定唯一键（id 可缺），列表 key 由调用方按位置兜底
 */
export function useMusicComments(item: MusicItem | undefined): CommentsQuery {
    const plugin = usePlugin(item?.platform ?? '');
    const supported = plugin?.supportedMethods.has('getMusicComments') ?? false;
    const enabled = item != null && supported;
    const queryKey = useMemo(
        () =>
            pluginQueryKey(
                item?.platform,
                'musicComments',
                plugin?.hash,
                item?.id,
            ),
        [item?.platform, item?.id, plugin?.hash],
    );
    const {
        data,
        isLoading,
        isLoadingError,
        isFetching,
        hasNextPage,
        isFetchingNextPage,
        isFetchNextPageError,
        fetchNextPage,
        refetch,
    } = useInfiniteQuery({
        queryKey,
        enabled,
        // 评论时效性弱，返回本页时不重新请求；超过 1 分钟再进入才刷新
        staleTime: 60_000,
        initialPageParam: 1,
        queryFn: ({ pageParam }) =>
            item && plugin?.methods.getMusicComments
                ? plugin.methods.getMusicComments(item, pageParam)
                : Promise.resolve({ data: [], isEnd: true }),
        getNextPageParam: (last, all) =>
            last.isEnd ? undefined : all.length + 1,
    });

    const comments = useMemo<readonly Comment[]>(
        () => data?.pages.flatMap(page => page.data ?? []) ?? [],
        [data],
    );

    // 不打断进行中的请求，避免快速滚动时反复取消重发
    const loadNextPage = useCallback(() => {
        fetchNextPage({ cancelRefetch: false }).catch(() => {});
    }, [fetchNextPage]);
    // 归一会丢掉无正文的脏条目，插件也可能返回非终止空页 —— 一整页被清空时列表不渲染，
    // 触底回调无从触发，会卡在空态。故无内容且还有下一页时自动续拉（限次）
    const isEmpty = enabled && comments.length === 0;
    const continuing = useEmptyPageContinuation({
        identity: queryKey.join('|'),
        isEmpty,
        hasNextPage,
        pageCount: data?.pages.length ?? 0,
        isFetching,
        isFetchNextPageError,
        fetchNextPage: loadNextPage,
    });
    // 空列表上的续拉失败等同首屏失败：没有页尾可放重试，整页给重试
    const emptyNextPageFailed = isEmpty && isFetchNextPageError;

    return {
        comments,
        // 续拉过程对用户就是「还在加载」，别闪一下空态
        isLoading: enabled && (isLoading || continuing),
        // 只认首屏失败：翻页失败另有页尾重试，不该把整页顶掉（空列表除外，见上）
        isError: isLoadingError || emptyNextPageFailed,
        unsupported: item != null && !supported,
        hasNextPage,
        isFetchingNextPage,
        isFetchNextPageError,
        fetchNextPage: loadNextPage,
        retry: () => {
            if (emptyNextPageFailed) {
                loadNextPage();
            } else {
                refetch().catch(() => {});
            }
        },
    };
}
