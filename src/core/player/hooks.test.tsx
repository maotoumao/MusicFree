/**
 * 收窄订阅的派生 hooks：值不变就不重渲（这是它们存在的全部理由）
 * 直接写 atom（绕开 uiMirror 的前后台缓冲），只数渲染次数
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { atomStore } from '@/utils/atomStore';

import {
    useCanSkipInQueue,
    useHasCurrentMusic,
    useIsCurrentMusic,
} from './hooks';
import { currentMusicAtom, queueAtom } from './store';

import type { MusicItem } from '@/types';

// store 只从 audioEngine 取 PlaybackState 这个枚举，不需要真桥
jest.mock('@/native/audioEngine', () => ({
    PlaybackState: { Idle: 'idle' },
}));

function song(id: string): MusicItem {
    return { platform: 'p', id, title: id } as MusicItem;
}

const renders: Record<string, number> = {};
/** 挂载完成时的渲染计数：订阅建立时 jotai 会补一次同步渲染，断言只看之后的增量 */
const mounted: Record<string, number> = {};

function rerenders(key: string): number {
    return (renders[key] ?? 0) - (mounted[key] ?? 0);
}
const values: Record<string, boolean> = {};

function Row({ id }: { id: string }) {
    const isCurrent = useIsCurrentMusic({ platform: 'p', id });
    renders[id] = (renders[id] ?? 0) + 1;
    values[id] = isCurrent;
    return null;
}

function Inset() {
    values.has = useHasCurrentMusic();
    renders.has = (renders.has ?? 0) + 1;
    return null;
}

function Skip() {
    values.skip = useCanSkipInQueue();
    renders.skip = (renders.skip ?? 0) + 1;
    return null;
}

let renderer: ReactTestRenderer | undefined;

function set<T>(fn: () => T) {
    act(() => {
        fn();
    });
}

beforeEach(() => {
    for (const key of Object.keys(renders)) {
        delete renders[key];
    }
    atomStore.set(currentMusicAtom, song('a'));
    atomStore.set(queueAtom, [song('a')]);
    act(() => {
        renderer = create(
            <>
                <Row id="a" />
                <Row id="b" />
                <Row id="c" />
                <Inset />
                <Skip />
            </>,
        );
    });
    Object.assign(mounted, renders);
});

afterEach(() => {
    act(() => renderer?.unmount());
});

it('切歌只重渲新旧两行', () => {
    set(() => atomStore.set(currentMusicAtom, song('b')));
    expect(values).toMatchObject({ a: false, b: true, c: false });
    expect([rerenders('a'), rerenders('b'), rerenders('c')]).toEqual([
        1, 1, 0,
    ]);
});

it('当前曲换了另一首：有无未翻转，不重渲', () => {
    set(() => atomStore.set(currentMusicAtom, song('b')));
    expect(rerenders('has')).toBe(0);
    set(() => atomStore.set(currentMusicAtom, null));
    expect(values.has).toBe(false);
    expect(rerenders('has')).toBe(1);
});

it('队列增删只在「多于一首」翻转时重渲', () => {
    expect(values.skip).toBe(false);
    set(() => atomStore.set(queueAtom, [song('a'), song('b')]));
    set(() => atomStore.set(queueAtom, [song('a'), song('b'), song('c')]));
    expect(values.skip).toBe(true);
    expect(rerenders('skip')).toBe(1);
});
