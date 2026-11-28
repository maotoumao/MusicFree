/**
 * 接真实 useInfiniteQuery：插件连续返回非终止空页、且请求立即结算（起止合并进同一次渲染）时，
 * 仍要续拉到上限，最终 pending 落回 false
 */
import {
    QueryClient,
    QueryClientProvider,
    notifyManager,
    useInfiniteQuery,
} from '@tanstack/react-query';
import { useCallback } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
    MAX_AUTO_PAGES,
    useEmptyPageContinuation,
} from './useEmptyPageContinuation';

const requested: number[] = [];
let pending = true;

function Probe() {
    const query = useInfiniteQuery({
        queryKey: ['empty-pages'],
        initialPageParam: 1,
        queryFn: ({ pageParam }) => {
            requested.push(pageParam);
            return Promise.resolve({ data: [] as string[], isEnd: false });
        },
        getNextPageParam: (last, all) =>
            last.isEnd ? undefined : all.length + 1,
    });
    // 与调用方一致：稳定引用，续拉 effect 不因回调身份变化而重跑
    const { fetchNextPage } = query;
    const loadNextPage = useCallback(() => {
        fetchNextPage({ cancelRefetch: false }).catch(() => {});
    }, [fetchNextPage]);
    const items = query.data?.pages.flatMap(page => page.data) ?? [];
    pending = useEmptyPageContinuation({
        identity: 'empty-pages',
        isEmpty: query.data !== undefined && items.length === 0,
        hasNextPage: query.hasNextPage,
        pageCount: query.data?.pages.length ?? 0,
        isFetching: query.isFetching,
        isFetchNextPageError: query.isFetchNextPageError,
        fetchNextPage: loadNextPage,
    });
    return null;
}

let renderer: ReactTestRenderer | undefined;
let client: QueryClient | undefined;

afterEach(() => {
    act(() => renderer?.unmount());
    client?.clear();
    notifyManager.setScheduler(callback => setTimeout(callback, 0));
});

it('空页立即结算时仍续拉到上限，最终不再 pending', async () => {
    // 通知调度放慢到请求结算之后：「开始请求」与「拿到结果」合并进同一次渲染
    notifyManager.setScheduler(callback => setTimeout(callback, 5));
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    });
    client = queryClient;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={queryClient}>
                <Probe />
            </QueryClientProvider>,
        );
    });
    for (let i = 0; i < 20; i++) {
        await act(async () => {
            await new Promise(resolve => setTimeout(resolve, 10));
        });
    }
    expect(requested).toEqual(
        Array.from({ length: MAX_AUTO_PAGES + 1 }, (_, i) => i + 1),
    );
    expect(pending).toBe(false);
});
