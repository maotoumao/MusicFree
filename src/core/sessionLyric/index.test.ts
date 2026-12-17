/**
 * 车机 / 蓝牙歌词协调器：开关下发与还原、按换句推送去重、切歌后旧句作废
 */
jest.mock('@/infra/device', () => ({ os: 'android' }));
jest.mock('@/native/sessionLyric', () => ({
    sessionLyric: {
        setEnabled: jest.fn(),
        setLine: jest.fn(),
        setWholeLyric: jest.fn(),
    },
}));

import { sessionLyric as nativeSessionLyric } from '@/native/sessionLyric';

import { lineTextOf, SessionLyric } from '.';

import type { IConfig } from '@/core/config';
import type { ILyric, LyricContent } from '@/core/lyric';
import type { IPlayer } from '@/core/player';
import type { MusicItem } from '@/types';

const native = jest.mocked(nativeSessionLyric);

function song(id: string): MusicItem {
    return { platform: 'demo', id, title: `t${id}`, artist: 'a' } as MusicItem;
}

function line(text: string): LyricContent {
    return { kind: 'line', line: { time: 0, text } } as LyricContent;
}

function makeHarness(enabled: boolean) {
    let on = enabled;
    let configCb: (() => void) | undefined;
    let currentCb: ((item: MusicItem | null) => void) | undefined;
    let contentCb: ((content: LyricContent) => void) | undefined;
    let lrcCb: ((lrc: string | null) => void) | undefined;
    const unsubLrc = jest.fn(() => {
        lrcCb = undefined;
    });
    let lrc: string | null = '[00:01.00]第一句';
    let current: MusicItem | null = song('1');
    let content: LyricContent = line('第一句');
    const config = {
        get: (key: string) => (key === 'sessionLyric.enabled' ? on : undefined),
        subscribe: (_keys: unknown, cb: () => void) => {
            configCb = cb;
            return () => undefined;
        },
    };
    const player = {
        subscribeCurrentMusic: (cb: (item: MusicItem | null) => void) => {
            currentCb = cb;
            cb(current);
            return () => undefined;
        },
    };
    const lyric = {
        subscribeLyricContent: (cb: (c: LyricContent) => void) => {
            contentCb = cb;
            cb(content);
            return () => undefined;
        },
        subscribeSyncedLrc: jest.fn((cb: (l: string | null) => void) => {
            lrcCb = cb;
            cb(lrc);
            return unsubLrc;
        }),
    };
    const instance = new SessionLyric({
        config: config as unknown as IConfig,
        player: player as unknown as IPlayer,
        lyric: lyric as unknown as ILyric,
    });
    return {
        instance,
        lyric,
        unsubLrc,
        toggle(next: boolean) {
            on = next;
            configCb?.();
        },
        /** 切歌：与真实时序一致，歌词模块先同步清掉旧内容，再轮到本模块收到当前歌 */
        switchTo(item: MusicItem | null) {
            content = { kind: 'none' };
            contentCb?.(content);
            lrc = null;
            lrcCb?.(lrc);
            current = item;
            currentCb?.(item);
        },
        setContent(next: LyricContent) {
            content = next;
            contentCb?.(next);
        },
        setLrc(next: string | null) {
            lrc = next;
            lrcCb?.(next);
        },
    };
}

beforeEach(() => {
    jest.clearAllMocks();
});

describe('lineTextOf', () => {
    it('有行取去空白后的文本；空白行与无内容按无行处理', () => {
        expect(lineTextOf(line('  你好 '))).toBe('你好');
        expect(lineTextOf(line('   '))).toBeNull();
        expect(lineTextOf({ kind: 'none' })).toBeNull();
    });
});

describe('SessionLyric', () => {
    it('开关关着：启动只对齐一次关闭态，不推任何句子', () => {
        const h = makeHarness(false);
        h.instance.setup();
        h.setContent(line('第二句'));
        expect(native.setEnabled).toHaveBeenCalledTimes(1);
        expect(native.setEnabled).toHaveBeenCalledWith(false);
        expect(native.setLine).not.toHaveBeenCalled();
    });

    it('开关开着：启动即推当前句，换句才重发，同一句不重复发', () => {
        const h = makeHarness(true);
        h.instance.setup();
        expect(native.setEnabled).toHaveBeenLastCalledWith(true);
        expect(native.setLine).toHaveBeenLastCalledWith('demo', '1', '第一句');

        native.setLine.mockClear();
        h.setContent(line('第一句'));
        expect(native.setLine).not.toHaveBeenCalled();

        h.setContent(line('第二句'));
        expect(native.setLine).toHaveBeenCalledTimes(1);
        expect(native.setLine).toHaveBeenLastCalledWith('demo', '1', '第二句');
    });

    it('切歌：旧句作废，新歌以无行起步，内容到来后再推', () => {
        const h = makeHarness(true);
        h.instance.setup();
        native.setLine.mockClear();

        h.switchTo(song('2'));
        expect(native.setLine).toHaveBeenLastCalledWith('demo', '2', null);
        expect(native.setLine).not.toHaveBeenCalledWith('demo', '2', '第一句');

        h.setContent(line('新歌第一句'));
        expect(native.setLine).toHaveBeenLastCalledWith(
            'demo',
            '2',
            '新歌第一句',
        );
    });

    it('关闭开关立即下发关闭（原生据此还原元数据），之后换句不再推', () => {
        const h = makeHarness(true);
        h.instance.setup();
        native.setLine.mockClear();

        h.toggle(false);
        expect(native.setEnabled).toHaveBeenLastCalledWith(false);
        h.setContent(line('第二句'));
        expect(native.setLine).not.toHaveBeenCalled();
    });

    it('重新打开开关：即使句子没变也重推一次（原生关闭时已清掉）', () => {
        const h = makeHarness(true);
        h.instance.setup();
        h.toggle(false);
        native.setLine.mockClear();

        h.toggle(true);
        expect(native.setEnabled).toHaveBeenLastCalledWith(true);
        expect(native.setLine).toHaveBeenCalledWith('demo', '1', '第一句');
    });

    it('无当前歌时不推', () => {
        const h = makeHarness(true);
        h.instance.setup();
        h.switchTo(null);
        native.setLine.mockClear();
        h.setContent(line('孤立的一句'));
        expect(native.setLine).not.toHaveBeenCalled();
    });
});

describe('SessionLyric 初始化与桥接失败', () => {
    it('初次同步失败：不留活动订阅，可重新 setup', () => {
        native.setEnabled.mockImplementationOnce(() => {
            throw new Error('bridge down');
        });
        const h = makeHarness(true);
        expect(() => h.instance.setup()).toThrow('bridge down');
        native.setLine.mockClear();
        h.setContent(line('第二句'));
        expect(native.setLine).not.toHaveBeenCalled();

        h.instance.setup();
        expect(native.setEnabled).toHaveBeenLastCalledWith(true);
        expect(native.setLine).toHaveBeenLastCalledWith('demo', '1', '第二句');
    });

    it('推句失败不提交去重状态：同一句下次再推', () => {
        const h = makeHarness(true);
        h.instance.setup();
        native.setLine.mockImplementationOnce(() => {
            throw new Error('bridge down');
        });
        h.setContent(line('第二句'));
        native.setLine.mockClear();
        h.setContent(line('第二句'));
        expect(native.setLine).toHaveBeenCalledWith('demo', '1', '第二句');
    });

    it('整首歌词：开着才推，同一首同一份不重发，变了再推', () => {
        const off = makeHarness(false);
        off.instance.setup();
        expect(native.setWholeLyric).not.toHaveBeenCalled();
        off.instance.dispose();

        const h = makeHarness(true);
        h.instance.setup();
        expect(native.setWholeLyric).toHaveBeenLastCalledWith(
            'demo',
            '1',
            '[00:01.00]第一句',
        );
        native.setWholeLyric.mockClear();
        h.setLrc('[00:01.00]第一句');
        expect(native.setWholeLyric).not.toHaveBeenCalled();

        h.setLrc('[00:01.50]第一句');
        expect(native.setWholeLyric).toHaveBeenLastCalledWith(
            'demo',
            '1',
            '[00:01.50]第一句',
        );
    });

    it('整首歌词：切歌后新歌以 null 起步，开关重开时重新下发', () => {
        const h = makeHarness(true);
        h.instance.setup();
        h.switchTo(song('2'));
        expect(native.setWholeLyric).toHaveBeenLastCalledWith('demo', '2', null);

        h.setLrc('[00:02.00]新歌');
        h.toggle(false);
        native.setWholeLyric.mockClear();
        h.toggle(true);
        expect(native.setWholeLyric).toHaveBeenLastCalledWith(
            'demo',
            '2',
            '[00:02.00]新歌',
        );
    });

    it('整首歌词只在开关开着时订阅：关着不生成，关掉即退订', () => {
        const h = makeHarness(false);
        h.instance.setup();
        expect(h.lyric.subscribeSyncedLrc).not.toHaveBeenCalled();

        h.toggle(true);
        expect(h.lyric.subscribeSyncedLrc).toHaveBeenCalledTimes(1);
        h.toggle(false);
        expect(h.unsubLrc).toHaveBeenCalledTimes(1);
        native.setWholeLyric.mockClear();
        h.setLrc('[00:03.00]关着时的变化');
        expect(native.setWholeLyric).not.toHaveBeenCalled();
    });

    it('开着时 dispose 也退订整首歌词', () => {
        const h = makeHarness(true);
        h.instance.setup();
        h.instance.dispose();
        expect(h.unsubLrc).toHaveBeenCalledTimes(1);
    });
});
