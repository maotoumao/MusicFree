/**
 * 封面跨源复用同一原生实例：上一源迟到的失败不能记到新源头上，当前源自己的失败照常回退图标
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MediaCover } from './MediaCover';

jest.mock('./Image', () => ({ Image: 'Image' }));
jest.mock('./Icon', () => ({ Icon: 'Icon' }));
jest.mock('@/design', () => ({
    radius: { md: 8, full: 999 },
    useColors: () => ({ surfaceVariant: '#eee' }),
}));

let renderer!: ReactTestRenderer;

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

function image() {
    return renderer.root.findAllByType('Image' as never)[0];
}

it('换源后上一源迟到的失败被忽略', () => {
    render('https://a.jpg');
    act(() => image()?.props.onLoadStart());
    render('https://b.jpg');
    // 新源的加载还没开始，A 的失败此时才到
    act(() => image()?.props.onError());
    expect(image()?.props.source).toBe('https://b.jpg');
    expect(renderer.root.findAllByType('Icon' as never)).toHaveLength(0);
});

it('当前源自己的失败回退到兜底图标', () => {
    render('https://c.jpg');
    act(() => image()?.props.onLoadStart());
    act(() => image()?.props.onError());
    expect(renderer.root.findAllByType('Image' as never)).toHaveLength(0);
    expect(renderer.root.findAllByType('Icon' as never)).toHaveLength(1);
});
