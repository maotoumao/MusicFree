/**
 * 空列表续拉：只在「空 + 还有下一页 + 无请求在途 + 未失败」时自动续拉，限次；
 * pending 必须在续拉失败后落回 false（否则页面永远转圈、跳过重试）
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
    MAX_AUTO_PAGES,
    useEmptyPageContinuation,
} from './useEmptyPageContinuation';

interface Input {
    identity?: string;
    pageCount?: number;
    isEmpty: boolean;
    hasNextPage: boolean;
    isFetching: boolean;
    isFetchNextPageError: boolean;
}

const fetchNextPage = jest.fn();
let pending = false;
let renderer: ReactTestRenderer | undefined;

function Probe(props: Input) {
    pending = useEmptyPageContinuation({
        identity: 'q',
        pageCount: 1,
        ...props,
        fetchNextPage,
    });
    return null;
}

function render(input: Input) {
    act(() => {
        if (renderer) {
            renderer.update(<Probe {...input} />);
        } else {
            renderer = create(<Probe {...input} />);
        }
    });
}

const idleEmpty: Input = {
    isEmpty: true,
    hasNextPage: true,
    isFetching: false,
    isFetchNextPageError: false,
};

beforeEach(() => {
    fetchNextPage.mockClear();
    act(() => renderer?.unmount());
    renderer = undefined;
});

it('空且还有下一页：自动续拉，期间 pending', () => {
    render(idleEmpty);
    expect(fetchNextPage).toHaveBeenCalledTimes(1);
    expect(pending).toBe(true);
});

it('续拉失败：停止自动续拉、pending 落回 false，交给重试', () => {
    render(idleEmpty);
    render({ ...idleEmpty, isFetching: true });
    render({ ...idleEmpty, isFetchNextPageError: true });
    expect(fetchNextPage).toHaveBeenCalledTimes(1);
    expect(pending).toBe(false);
});

it('手动重试在途时算 pending', () => {
    render({ ...idleEmpty, isFetchNextPageError: true });
    render({ ...idleEmpty, isFetchNextPageError: true, isFetching: true });
    expect(pending).toBe(true);
});

it('连续空页续拉到上限即停，pending 落回 false', () => {
    render(idleEmpty);
    for (let i = 0; i < MAX_AUTO_PAGES + 2; i++) {
        render({ ...idleEmpty, isFetching: true, pageCount: i + 1 });
        render({ ...idleEmpty, pageCount: i + 2 });
    }
    expect(fetchNextPage).toHaveBeenCalledTimes(MAX_AUTO_PAGES);
    expect(pending).toBe(false);
});

it('有内容或已到底：不续拉', () => {
    render({ ...idleEmpty, isEmpty: false });
    render({ ...idleEmpty, hasNextPage: false });
    expect(fetchNextPage).not.toHaveBeenCalled();
    expect(pending).toBe(false);
});

it('请求起止合并进同一次渲染：页数变化仍触发下一次续拉', () => {
    render(idleEmpty);
    render({ ...idleEmpty, pageCount: 2 });
    render({ ...idleEmpty, pageCount: 3 });
    expect(fetchNextPage).toHaveBeenCalledTimes(3);
});

it('查询身份变化：限额重新计', () => {
    render(idleEmpty);
    for (let page = 2; page <= MAX_AUTO_PAGES + 1; page++) {
        render({ ...idleEmpty, pageCount: page });
    }
    expect(fetchNextPage).toHaveBeenCalledTimes(MAX_AUTO_PAGES);
    expect(pending).toBe(false);
    render({ ...idleEmpty, identity: 'other', pageCount: 1 });
    expect(fetchNextPage).toHaveBeenCalledTimes(MAX_AUTO_PAGES + 1);
    expect(pending).toBe(true);
});
