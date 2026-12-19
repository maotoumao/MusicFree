/**
 * 乐观 seek 值必须有兜底：真实 position 追不上（不可 seek 的源 / 被夹位）时超时回到真实进度，进度条不冻住
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { Progress } from './Progress';

const mockProgress = { position: 10, duration: 200, buffered: 0 };

// 投放标签只在投放中出现，不在本测范围
jest.mock('@/widgets/cast/CastTargetLabel', () => ({
    CastTargetLabel: () => null,
}));
jest.mock('@/components/ui/SeekBar', () => ({ SeekBar: 'SeekBar' }));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/core/player', () => ({
    player: { seekTo: jest.fn(() => Promise.resolve()) },
    useProgress: () => mockProgress,
}));
jest.mock('@/design', () => ({
    space: { sm: 8 },
    useColors: () => ({
        coverBorder: '#000',
        coverAccent: '#000',
        coverText: '#ffffff',
    }),
}));
jest.mock('@/i18n', () => ({ useT: () => (key: string) => key }));

let renderer!: ReactTestRenderer;

function seekBar() {
    return renderer.root.findByType('SeekBar' as never);
}

beforeEach(() => {
    jest.useFakeTimers();
    act(() => {
        renderer = create(<Progress />);
    });
});

afterEach(() => {
    act(() => renderer.unmount());
    jest.useRealTimers();
});

it('position 追不上目标：超时后放弃乐观值、回到真实进度', async () => {
    await act(async () => seekBar().props.onSeekEnd(120));
    expect(seekBar().props.value).toBe(120);
    act(() => jest.advanceTimersByTime(1199));
    expect(seekBar().props.value).toBe(120);
    act(() => jest.advanceTimersByTime(1));
    expect(seekBar().props.value).toBe(10);
});

it('连续 seek：以最后一次为准重新计时', async () => {
    await act(async () => seekBar().props.onSeekEnd(120));
    act(() => jest.advanceTimersByTime(1000));
    await act(async () => seekBar().props.onSeekEnd(150));
    act(() => jest.advanceTimersByTime(1000));
    expect(seekBar().props.value).toBe(150);
    act(() => jest.advanceTimersByTime(200));
    expect(seekBar().props.value).toBe(10);
});
