/**
 * 播放页顶栏的默认尾键：支持投放时只留投放键，不支持时那格放分享，恒为一个键
 * 首部只有返回键、不补占位，中段分段与两端等宽，天然居中
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { NowPlayingNav } from './NowPlayingNav';

const mockCast = { available: false };
const mockShowShare = jest.fn();
const mockCurrent = { platform: 'p', id: '1', title: '示例歌曲', artist: 'A' };

jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ goBack: jest.fn() }),
}));
jest.mock('react-native-reanimated', () => {
    const { View } = jest.requireActual('react-native');
    return {
        __esModule: true,
        default: { View },
        Extrapolation: { CLAMP: 'clamp' },
        interpolate: () => 0,
        useAnimatedStyle: () => ({}),
        useSharedValue: (value: unknown) => ({ value }),
    };
});
jest.mock('@/components/ui/IconButton', () => ({
    IconButton: 'IconButton',
    iconButtonEdgeInset: (value: number) => value,
}));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/core/cast', () => ({
    cast: {
        get available() {
            return mockCast.available;
        },
    },
}));
jest.mock('@/core/player', () => ({
    player: { getCurrentMusic: () => mockCurrent },
}));
jest.mock('@/design', () => {
    const token = new Proxy({}, { get: () => 8 });
    return {
        layout: token,
        radius: token,
        space: token,
        useColors: () => new Proxy({}, { get: () => '#000' }),
    };
});
jest.mock('@/i18n', () => ({ useT: () => (key: string) => key }));
jest.mock('@/widgets/cast/CastButton', () => ({ CastButton: 'CastButton' }));
jest.mock('@/widgets/overlays/SharePosterPanel', () => ({
    showSharePosterPanel: (input: unknown) => mockShowShare(input),
}));
jest.mock('../lib/layout', () => ({
    PLAYER_COMPACT_NAV_HEIGHT: 44,
    PLAYER_NAV_HEIGHT: 52,
}));

let renderer: ReactTestRenderer;

function render() {
    act(() => {
        renderer = create(
            <NowPlayingNav
                position={{ value: 0 } as never}
                mode="cover"
                onModeChange={() => {}}
            />,
        );
    });
}

function iconButtons() {
    return renderer.root.findAllByType('IconButton' as never);
}

beforeEach(() => {
    mockCast.available = false;
    mockShowShare.mockClear();
});
afterEach(() => act(() => renderer.unmount()));

it('支持投放：右上角只有投放键，没有分享键', () => {
    mockCast.available = true;
    render();
    expect(renderer.root.findAllByType('CastButton' as never)).toHaveLength(1);
    expect(iconButtons().map(node => node.props.icon)).toEqual([
        'chevron-left',
    ]);
});

it('不支持投放：那格放分享键，点了用当前曲打开分享海报', () => {
    render();
    expect(renderer.root.findAllByType('CastButton' as never)).toHaveLength(0);
    const share = iconButtons().find(node => node.props.icon === 'share-2');
    expect(share).toBeDefined();
    act(() => share?.props.onPress());
    expect(mockShowShare).toHaveBeenCalledWith(
        expect.objectContaining({ title: '示例歌曲', artist: 'A' }),
    );
});

it.each([true, false])(
    '两端各一个键、首部不补占位（支持投放：%s），中段分段居中',
    available => {
        mockCast.available = available;
        render();
        const tree = renderer.toJSON() as { children: unknown[] };
        // 返回键 · 分段 · 尾键，正好三格
        expect(tree.children).toHaveLength(3);
    },
);
