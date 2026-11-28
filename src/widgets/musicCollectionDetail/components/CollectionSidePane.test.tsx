/**
 * 左栏各构图的子节点顺序、标题行数、事实行数、栏底内距，toolsFirst 的固定播放条与 ScrollView 不重挂
 * 组件替换成字符串宿主，只核结构与传入的 props
 */
import { ScrollView, StyleSheet } from 'react-native';
import {
    act,
    create,
    type ReactTestRenderer,
    type ReactTestRendererJSON,
} from 'react-test-renderer';

import { CollectionSidePane } from './CollectionSidePane';

import type { CollectionSidePaneVariant } from '../lib/layout';
import type { MusicItem } from '@/types';

jest.mock('@/components/ui/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@/components/ui/Image', () => ({ Image: 'Image' }));
jest.mock('@/components/ui/MediaCover', () => ({ MediaCover: 'MediaCover' }));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/widgets/PlayAllBar', () => ({ PlayAllBar: 'PlayAllBar' }));
jest.mock('./CollectionHeader', () => ({ StarButton: 'StarButton' }));
jest.mock('../lib/layout', () => ({ INLINE_GUTTER: 16 }));
jest.mock('@/design', () => ({
    layout: jest.requireActual('@/design/tokens/layout').layout,
    radius: jest.requireActual('@/design/tokens/radius').radius,
    space: jest.requireActual('@/design/tokens/space').space,
    borderWidth: jest.requireActual('@/design/tokens/borderWidth').borderWidth,
    useColors: () => ({
        surface: '#fff',
        border: '#ccc',
        surfaceVariant: '#eee',
    }),
}));

const MUSIC = [{ platform: 'p', id: '1', title: 't' }] as MusicItem[];

function pane(
    variant: CollectionSidePaneVariant,
    bottomInset = 0,
    musicList: readonly MusicItem[] = MUSIC,
) {
    return (
        <CollectionSidePane
            width={320}
            coverSize={157}
            variant={variant}
            bottomInset={bottomInset}
            header={{
                fallbackIcon: 'list-music',
                title: '标题',
                description: '简介',
                creator: { name: '创建者' },
                details: ['事实'],
            }}
            banner="只读"
            musicList={musicList}
        />
    );
}

let mounted: ReactTestRenderer[] = [];

function render(
    variant: CollectionSidePaneVariant,
    bottomInset = 0,
): ReactTestRenderer {
    let renderer!: ReactTestRenderer;
    act(() => {
        renderer = create(pane(variant, bottomInset));
    });
    mounted.push(renderer);
    return renderer;
}

afterEach(() => {
    act(() => {
        mounted.forEach(renderer => renderer.unmount());
    });
    mounted = [];
});

/** 按文档序列出关心的节点：封面 / 标题 / 事实 / 播放条 / 简介 / banner */
function order(renderer: ReactTestRenderer): string[] {
    const names: Record<string, string> = {
        标题: 'title',
        事实: 'details',
        简介: 'description',
        只读: 'banner',
    };
    const out: string[] = [];
    const walk = (node: ReactTestRendererJSON | string) => {
        if (typeof node === 'string') {
            return;
        }
        if (node.type === 'MediaCover') {
            out.push('cover');
        } else if (node.type === 'PlayAllBar') {
            out.push('playAll');
        } else if (node.type === 'Text') {
            const text = node.children?.[0];
            if (typeof text === 'string' && names[text]) {
                out.push(names[text]);
            }
        }
        node.children?.forEach(walk);
    };
    walk(renderer.toJSON() as ReactTestRendererJSON);
    return out;
}

function textProps(renderer: ReactTestRenderer, content: string) {
    return renderer.root
        .findAllByType('Text' as never)
        .find(node => node.props.children === content)?.props;
}

it('tablet：标题 3 行、事实不限行，播放条在简介与 banner 之后', () => {
    const renderer = render('tablet');
    expect(order(renderer)).toEqual([
        'cover',
        'title',
        'details',
        'description',
        'banner',
        'playAll',
    ]);
    expect(textProps(renderer, '标题')?.numberOfLines).toBe(3);
    expect(textProps(renderer, '事实')?.numberOfLines).toBeUndefined();
});

it('stacked：标题 2 行、事实 1 行，播放条在简介与 banner 之前', () => {
    const renderer = render('stacked');
    expect(order(renderer)).toEqual([
        'cover',
        'title',
        'details',
        'playAll',
        'description',
        'banner',
    ]);
    expect(textProps(renderer, '标题')?.numberOfLines).toBe(2);
    expect(textProps(renderer, '事实')?.numberOfLines).toBe(1);
});

it('inline：封面与标题 / 事实并排，播放条在简介与 banner 之前', () => {
    const renderer = render('inline');
    expect(order(renderer)).toEqual([
        'cover',
        'title',
        'details',
        'playAll',
        'description',
        'banner',
    ]);
    expect(textProps(renderer, '标题')?.numberOfLines).toBe(2);
    expect(textProps(renderer, '事实')?.numberOfLines).toBe(1);
});

it('toolsFirst：播放条在栏顶，其后是并排的封面行、简介与 banner', () => {
    const renderer = render('toolsFirst');
    expect(order(renderer)).toEqual([
        'playAll',
        'cover',
        'title',
        'details',
        'description',
        'banner',
    ]);
    expect(textProps(renderer, '标题')?.numberOfLines).toBe(2);
    expect(textProps(renderer, '事实')?.numberOfLines).toBe(1);
});

it('栏底补底部安全区：在原有栏底内距上叠加', () => {
    const scrollPaddingBottom = (renderer: ReactTestRenderer) => {
        const scroll = renderer.root.findByProps({
            showsVerticalScrollIndicator: false,
        });
        const style = [scroll.props.contentContainerStyle].flat(Infinity);
        return (
            Object.assign({}, ...style.filter(Boolean)).paddingBottom ??
            undefined
        );
    };
    expect(scrollPaddingBottom(render('stacked', 24))).toBe(32 + 24);
    expect(scrollPaddingBottom(render('inline', 24))).toBe(16 + 24);
    expect(scrollPaddingBottom(render('tablet', 0))).toBeUndefined();
});

describe('toolsFirst', () => {
    /** PlayAllBar 是否在左栏 ScrollView 之内 */
    const playAllInScroll = (renderer: ReactTestRenderer) => {
        const scroll = renderer.root.findByType(ScrollView);
        return scroll.findAllByType('PlayAllBar' as never).length > 0;
    };

    it('播放条固定在 ScrollView 外的上方；其他构图在 ScrollView 内', () => {
        const toolsFirst = render('toolsFirst');
        expect(
            toolsFirst.root.findAllByType('PlayAllBar' as never),
        ).toHaveLength(1);
        expect(playAllInScroll(toolsFirst)).toBe(false);
        for (const variant of ['inline', 'stacked', 'tablet'] as const) {
            expect(playAllInScroll(render(variant))).toBe(true);
        }
    });

    it('构图在 toolsFirst 与其他构图之间切换：ScrollView 实例不变（不重挂、滚动位置保留）', () => {
        const renderer = render('inline');
        const scroll = renderer.root.findByType(ScrollView).instance;
        for (const variant of [
            'toolsFirst',
            'inline',
            'toolsFirst',
            'stacked',
            'toolsFirst',
        ] as const) {
            act(() => {
                renderer.update(pane(variant));
            });
            expect(renderer.root.findByType(ScrollView).instance).toBe(scroll);
        }
    });

    it('没有曲目时不留空的固定播放条区', () => {
        const renderer = render('toolsFirst');
        act(() => {
            renderer.update(pane('toolsFirst', 0, []));
        });
        expect(renderer.root.findAllByType('PlayAllBar' as never)).toHaveLength(
            0,
        );
        const slot = renderer.root.findByType(ScrollView).parent?.children[0];
        if (typeof slot !== 'object') {
            throw new Error('固定槽位缺失');
        }
        expect(
            StyleSheet.flatten(slot.props.style)?.paddingTop,
        ).toBeUndefined();
    });

    it('有曲目时固定播放条区带栏顶内距', () => {
        const slot =
            render('toolsFirst').root.findByType(ScrollView).parent
                ?.children[0];
        if (typeof slot !== 'object') {
            throw new Error('固定槽位缺失');
        }
        expect(StyleSheet.flatten(slot.props.style)?.paddingTop).toBe(16);
    });

    it('封面行顶对齐；inline 仍居中对齐', () => {
        const headerAlign = (renderer: ReactTestRenderer) => {
            const cover = renderer.root.findByType('MediaCover' as never);
            return StyleSheet.flatten(cover.parent?.props.style).alignItems;
        };
        expect(headerAlign(render('toolsFirst'))).toBe('flex-start');
        expect(headerAlign(render('inline'))).toBe('center');
    });
});
