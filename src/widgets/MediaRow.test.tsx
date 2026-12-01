/**
 * 插件返回的展示字段不可信：非字符串 / 全空白不得让行崩溃，一律回落到缺省文案
 * 组件替换成字符串宿主，只核传给它们的 props
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MediaRow } from './MediaRow';

import type { AlbumItemBase, ArtistItem, PlaylistItemBase } from '@/types';

jest.mock('@/components/ui/Box', () => ({ Box: 'Box' }));
// 行容器把各槽位原样渲染出来，才能核到槽位里的宿主
jest.mock('@/components/ui/ListItem', () => {
    const { createElement } = jest.requireActual('react');
    return {
        ListItem: (props: Record<string, unknown>) =>
            createElement(
                'ListItem',
                { accessibilityLabel: props.accessibilityLabel },
                props.leading,
                props.title,
                props.subtitle,
            ),
    };
});
jest.mock('@/components/ui/MediaCover', () => ({ MediaCover: 'MediaCover' }));
jest.mock('@/components/ui/Tag', () => ({ Tag: 'Tag' }));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/design', () => ({ layout: { mediaThumbnail: 48 } }));
jest.mock('@/i18n', () => ({
    useT: () => (key: string, params?: Record<string, unknown>) =>
        `${key}${params ? JSON.stringify(params) : ''}`,
}));

/** 故意塞脏值：类型声明之外的运行时形态 */
function dirty<T>(value: Record<string, unknown>): T {
    return value as T;
}

function render(element: React.ReactElement): ReactTestRenderer {
    let renderer!: ReactTestRenderer;
    act(() => {
        renderer = create(element);
    });
    return renderer;
}

function texts(renderer: ReactTestRenderer): unknown[] {
    return renderer.root
        .findAllByType('Text' as never)
        .map(node => node.props.children);
}

function cover(renderer: ReactTestRenderer): unknown {
    return renderer.root.findByType('MediaCover' as never).props.source;
}

it('专辑：封面 / 标题 / 歌手为非字符串时不崩溃并回落', () => {
    const item = dirty<AlbumItemBase>({
        platform: 'p',
        id: '1',
        artwork: 0,
        title: { text: 'x' },
        artist: 42,
        worksNum: '12',
    });
    const renderer = render(
        <MediaRow type="album" item={item} onPress={() => {}} />,
    );
    expect(cover(renderer)).toBeUndefined();
    expect(texts(renderer)).toEqual(['media.unknownAlbum']);
    expect(
        renderer.root.findByType('ListItem' as never).props.accessibilityLabel,
    ).toBe('media.type.album，media.unknownAlbum，p');
});

it('歌手：名字 / 头像为非字符串时不崩溃并回落', () => {
    const item = dirty<ArtistItem>({
        platform: 'p',
        id: '1',
        avatar: [],
        name: null,
    });
    const renderer = render(
        <MediaRow type="artist" item={item} onPress={() => {}} />,
    );
    expect(cover(renderer)).toBeUndefined();
    expect(texts(renderer)).toEqual(['media.unknownArtist']);
});

it('歌单：首个空白封面跳过、取下一个有效候选并去空白', () => {
    const item = dirty<PlaylistItemBase>({
        platform: 'p',
        id: '1',
        artwork: '   ',
        coverImg: ' https://example.com/c.jpg ',
        title: '  歌单  ',
        artist: 7,
        worksNum: 3,
    });
    const renderer = render(
        <MediaRow type="playlist" item={item} onPress={() => {}} />,
    );
    expect(cover(renderer)).toBe('https://example.com/c.jpg');
    expect(texts(renderer)).toEqual(['歌单', 'media.songCount{"count":3}']);
});
