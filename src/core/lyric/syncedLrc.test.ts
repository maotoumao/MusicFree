/**
 * 整首歌词订阅（车机滚动用）：只给有时间轴的词、按有效偏移校正、只含正文
 */
import { AppState } from 'react-native';

import {
    NO_LYRIC_OFFSET,
    publishLyricOffset,
    setLyricState,
    subscribeSyncedLrc,
} from './store';

import type { LyricState } from './types';
import type { ParsedLyric } from '@/types';

jest.spyOn(AppState, 'addEventListener').mockImplementation(((
    _event: string,
) => ({ remove: jest.fn() })) as unknown as typeof AppState.addEventListener);

const LINES: ParsedLyric = [
    { time: 1, text: '第一句', translation: 'first' },
    { time: 2.5, text: '和声', isBackground: true },
    { time: 3, text: '第二句' },
];

function state(patch: Partial<LyricState>): LyricState {
    return {
        status: 'loaded',
        lines: LINES,
        meta: {},
        hasTranslation: true,
        hasRomanization: false,
        timed: true,
        origin: { kind: 'plugin' },
        ...patch,
    };
}

beforeEach(() => {
    publishLyricOffset(NO_LYRIC_OFFSET);
    setLyricState(state({ status: 'unavailable', lines: [] }));
});

describe('subscribeSyncedLrc', () => {
    it('有时间轴的词：只含正文的行级 LRC，不带译文与背景人声', () => {
        const seen: (string | null)[] = [];
        const unsub = subscribeSyncedLrc(lrc => seen.push(lrc));
        setLyricState(state({}));
        expect(seen.at(-1)).toBe('[00:01.00]第一句\n[00:03.00]第二句');
        unsub();
    });

    it('加载中、无词、纯文本歌词都是 null', () => {
        const seen: (string | null)[] = [];
        const unsub = subscribeSyncedLrc(lrc => seen.push(lrc));
        setLyricState(state({ status: 'loading' }));
        setLyricState(state({ timed: false }));
        expect(seen).toEqual([null, null, null]);
        unsub();
    });

    it('有效偏移变化时按偏移校正后重发；只改用户偏移显示值不重发', () => {
        const seen: (string | null)[] = [];
        setLyricState(state({}));
        const unsub = subscribeSyncedLrc(lrc => seen.push(lrc));
        seen.length = 0;

        // 有效偏移 +0.5：行在 time + 0.5 时成为当前行
        publishLyricOffset({ effective: 0.5, user: -0.5 });
        expect(seen).toEqual(['[00:01.50]第一句\n[00:03.50]第二句']);

        publishLyricOffset({ effective: 0.5, user: -0.5 });
        expect(seen).toHaveLength(1);

        // 校正后为负的按 0 算（App 里这几行从头就是当前行）
        publishLyricOffset({ effective: -2, user: 2 });
        expect(seen.at(-1)).toBe('[00:00.00]第一句\n[00:01.00]第二句');
        unsub();
    });

    it('退订后不再收到', () => {
        const seen: (string | null)[] = [];
        const unsub = subscribeSyncedLrc(lrc => seen.push(lrc));
        unsub();
        setLyricState(state({}));
        expect(seen).toEqual([null]);
    });
});
