/**
 * 封面按 URL 隔离图片实例：上一源迟到的失败不能记到新源头上，当前源自己的失败照常回退图标
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MediaCover } from './MediaCover';

/** 图片实例的挂载 / 卸载日志：守住「按 URL 隔离实例」（key={uri}） */
const mockImageLifecycle: string[] = [];

jest.mock('./Image', () => {
    const { createElement, useEffect } = jest.requireActual('react');
    return {
        Image: (props: { source: string }) => {
            // 只在挂载时记下当时的 source：同一实例换源不会再记一条 mount
            useEffect(() => {
                const source = props.source;
                mockImageLifecycle.push(`mount ${source}`);
                return () => {
                    mockImageLifecycle.push(`unmount ${source}`);
                };
                // eslint-disable-next-line react-hooks/exhaustive-deps
            }, []);
            return createElement('Image', props);
        },
    };
});
jest.mock('./Icon', () => ({ Icon: 'Icon' }));
jest.mock('@/design', () => ({
    radius: { md: 8, full: 999 },
    useColors: () => ({ surfaceVariant: '#eee' }),
}));

let renderer: ReactTestRenderer | undefined;

// 每条用例独立：自建 renderer、结束即卸载并清空实例日志，单独运行任意一条都成立
afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockImageLifecycle.length = 0;
});

function render(source: string) {
    act(() => {
        if (renderer) {
            renderer.update(
                <MediaCover source={source} fallbackIcon="disc-3" size={40} />,
            );
        } else {
            renderer = create(
                <MediaCover source={source} fallbackIcon="disc-3" size={40} />,
            );
        }
    });
}

function root() {
    if (!renderer) {
        throw new Error('先 render 再取节点');
    }
    return renderer.root;
}

function image() {
    return root().findAllByType('Image' as never)[0];
}

it('换源后上一源迟到的失败被忽略：失败回调按 URL 归属各自的实例', () => {
    render('https://a.jpg');
    const staleOnError = image()?.props.onError;
    render('https://b.jpg');
    // A 的失败在 B 提交后才到达
    act(() => staleOnError());
    expect(image()?.props.source).toBe('https://b.jpg');
    expect(root().findAllByType('Icon' as never)).toHaveLength(0);
});

it('当前源自己的失败回退到兜底图标', () => {
    render('https://c.jpg');
    act(() => image()?.props.onError());
    expect(root().findAllByType('Image' as never)).toHaveLength(0);
    expect(root().findAllByType('Icon' as never)).toHaveLength(1);
});

it('换 URI 时旧图片实例卸载、新实例挂载（不复用同一实例跨源）', () => {
    render('https://d.jpg');
    render('https://e.jpg');
    expect(mockImageLifecycle).toEqual([
        'mount https://d.jpg',
        'unmount https://d.jpg',
        'mount https://e.jpg',
    ]);
});
