import { useEffect, useRef } from 'react';

interface EmptyPageContinuationInput {
    /** 已拉到的条目为空（且查询启用）：列表不渲染行，触底回调无从触发 */
    isEmpty: boolean;
    hasNextPage: boolean;
    /** 任一请求在途（首屏 / 翻页 / 刷新）：在途时不续拉 */
    isFetching: boolean;
    /** 翻下一页失败：停止自动续拉，交给空态上的重试 */
    isFetchNextPageError: boolean;
    fetchNextPage: () => void;
}

/** 空列表最多自动续拉的页数，防插件连续返回空页把请求刷爆 */
const MAX_AUTO_PAGES = 3;

/**
 * 无限分页的空页续拉：条目全空而插件声明还有下一页时自动续拉，限次
 *
 * 插件可能返回非终止的空页（或整页被归一清空），列表为空就没有触底回调，
 * 不续拉会卡在空态。返回 pending：续拉将要发起或在途，调用方应按「加载中」呈现；
 * 续拉失败或达上限且无请求在途时为 false，空态据 isFetchNextPageError / hasNextPage 决定给重试
 */
function useEmptyPageContinuation({
    isEmpty,
    hasNextPage,
    isFetching,
    isFetchNextPageError,
    fetchNextPage,
}: EmptyPageContinuationInput): boolean {
    const autoPagesRef = useRef(0);
    const emptyWithMore = isEmpty && hasNextPage;
    useEffect(() => {
        if (!emptyWithMore) {
            autoPagesRef.current = 0;
            return;
        }
        if (
            isFetching ||
            isFetchNextPageError ||
            autoPagesRef.current >= MAX_AUTO_PAGES
        ) {
            return;
        }
        autoPagesRef.current += 1;
        fetchNextPage();
    }, [emptyWithMore, isFetching, isFetchNextPageError, fetchNextPage]);
    // 在途（含空态上手动重试）一律算 pending；不在途时只有「还会自动续拉」才算
    return (
        emptyWithMore &&
        (isFetching ||
            (!isFetchNextPageError && autoPagesRef.current < MAX_AUTO_PAGES))
    );
}

export { MAX_AUTO_PAGES, useEmptyPageContinuation };
