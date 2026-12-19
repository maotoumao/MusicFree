/**
 * 单曲「更多」快捷键里带状态的三格：
 * 收藏（已收藏时实心 + 强调色、toggle 语义）；定时关闭、倍速（开着时文字换成当前值并用强调色，读屏名仍是功能名）
 * 用真实的 QuickAction 渲染，只替换图标 / 文字原子，看着色与读屏属性
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
    FavoriteQuickAction,
    PlaybackRateQuickAction,
    SleepTimerQuickAction,
} from './MusicItemQuickActions';

import type { MusicItem } from '@/types';

const mockState = {
    rate: 1,
    summary: undefined as string | undefined,
    favorited: false,
};
const mockToggleFavorite = jest.fn((_item: unknown) => Promise.resolve());
const mockShowSleepTimer = jest.fn();
const mockShowRatePicker = jest.fn();

jest.mock('react-native-reanimated', () => {
    const { View } = jest.requireActual('react-native');
    return { __esModule: true, default: { View } };
});
jest.mock('@/components/hooks/usePressFade', () => ({
    usePressFade: () => ({
        overlayStyle: {},
        onPressIn: () => {},
        onPressOut: () => {},
    }),
}));
jest.mock('@/components/ui/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/components/overlay', () => ({ showToast: jest.fn() }));
jest.mock('@/core/playlist', () => ({
    playlist: { toggleFavorite: (item: unknown) => mockToggleFavorite(item) },
    useIsFavorite: () => mockState.favorited,
}));
jest.mock('@/core/player', () => ({
    usePlaybackRate: () => mockState.rate,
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
jest.mock('@/widgets/hooks/useSleepTimerSummary', () => ({
    useSleepTimerSummary: () => mockState.summary,
}));
jest.mock('./playbackRatePicker', () => ({
    formatPlaybackRate: (rate: number) => `${rate}×`,
    showPlaybackRatePicker: (rate: number) => mockShowRatePicker(rate),
}));
jest.mock('./SleepTimerPanel', () => ({
    showSleepTimerPanel: () => mockShowSleepTimer(),
}));

let renderer: ReactTestRenderer;
const close = jest.fn();

function render(element: React.ReactElement) {
    act(() => {
        renderer = create(element);
    });
}

function label(): unknown {
    return renderer.root.findByType('Text' as never).props;
}

function icon(): unknown {
    return renderer.root.findByType('Icon' as never).props;
}

function pressable() {
    return renderer.root.find(
        node => typeof node.props.accessibilityRole === 'string',
    );
}

beforeEach(() => {
    jest.clearAllMocks();
    mockState.rate = 1;
    mockState.summary = undefined;
    mockState.favorited = false;
});
afterEach(() => act(() => renderer.unmount()));

describe('定时关闭', () => {
    it('未开启：显示功能名，中性色', () => {
        render(<SleepTimerQuickAction close={close} />);
        expect(label()).toMatchObject({
            children: 'musicItemOptionsPanel.actions.sleepTimer',
            color: 'text',
        });
        expect(icon()).toMatchObject({ name: 'timer', color: 'text' });
    });

    it('倒计时中：文字换成剩余时间，图标和文字用强调色', () => {
        mockState.summary = '23:41';
        render(<SleepTimerQuickAction close={close} />);
        expect(label()).toMatchObject({ children: '23:41', color: 'primary' });
        expect(icon()).toMatchObject({ color: 'primary' });
        expect(pressable().props).toMatchObject({
            accessibilityLabel: 'musicItemOptionsPanel.actions.sleepTimer',
            accessibilityValue: { text: '23:41' },
        });
    });

    it('点按：先收面板再开定时面板', () => {
        render(<SleepTimerQuickAction close={close} />);
        act(() => pressable().props.onPress());
        expect(close).toHaveBeenCalledTimes(1);
        expect(mockShowSleepTimer).toHaveBeenCalledTimes(1);
    });
});

describe('倍速', () => {
    it('1×：显示功能名，中性色', () => {
        render(<PlaybackRateQuickAction close={close} />);
        expect(label()).toMatchObject({
            children: 'media.playbackRate',
            color: 'text',
        });
        expect(icon()).toMatchObject({ name: 'gauge' });
    });

    it('不是 1×：文字显示当前倍速，强调色；点按打开倍速选择器', () => {
        mockState.rate = 1.25;
        render(<PlaybackRateQuickAction close={close} />);
        // tight 行高：纯拉丁标签与中文标签同高
        expect(label()).toMatchObject({
            children: '1.25×',
            color: 'primary',
            lineHeight: 'tight',
        });
        act(() => pressable().props.onPress());
        expect(close).toHaveBeenCalledTimes(1);
        expect(mockShowRatePicker).toHaveBeenCalledWith(1.25);
    });
});

describe('收藏', () => {
    const ITEM = { platform: 'p', id: '1', title: 't' } as MusicItem;

    it('未收藏：空心图标、中性色，toggle 语义报未选中', () => {
        render(<FavoriteQuickAction item={ITEM} />);
        expect(icon()).toMatchObject({ name: 'heart', color: 'text' });
        expect(pressable().props).toMatchObject({
            accessibilityRole: 'togglebutton',
            accessibilityState: { checked: false },
        });
    });

    it('已收藏：实心图标、图标与文字强调色，文字仍是「收藏」；点按切换且不收面板', () => {
        mockState.favorited = true;
        render(<FavoriteQuickAction item={ITEM} />);
        expect(icon()).toMatchObject({
            name: 'heart-filled',
            color: 'primary',
        });
        expect(label()).toMatchObject({
            children: 'musicItemOptionsPanel.actions.favorite',
            color: 'primary',
        });
        expect(pressable().props.accessibilityState).toEqual({ checked: true });
        act(() => pressable().props.onPress());
        expect(mockToggleFavorite).toHaveBeenCalledWith(ITEM);
    });
});
