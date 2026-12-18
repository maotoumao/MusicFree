/**
 * 播放条横滑切歌：上一首 / 当前 / 下一首三格并排，跟手平移；过阈值松手滑到邻格并切歌，否则回弹
 *
 * 格位是绝对的：中格摆在第 base 格，邻格在 base ± 1，第 slot 格平移 slot × 格宽，轨道平移 = -(已提交格位 × 格宽) + 跟手偏移。
 * 格子和轨道都用实测格宽算物理平移，不用百分比 / left：非整数密度下两边取整一致，RTL 下方向也不反。
 * 松手切歌时 UI 线程先把已提交格位 +1、同时把偏移补回一格（画面不动），再动画把偏移归零；
 * React 随后把 base +1、以目标曲为中格重排——目标曲本来就在这一格，内容不变。
 * 两边各自的更新都不改变屏上画面，所以不依赖 UI 线程与 React 提交的先后。
 * 例外：JS 卡顿时连续两次松手都赶在一次渲染之前，第二次会预览成第一首，在途结束后自愈。
 *
 * 显示与切歌解耦：切歌命令在播放器里串行排队，网络卡时可能迟迟不落地。
 * 在途期间以「将切到的那首」（pivot）为中格，可以接着再滑；全部结束后回到播放器的真实当前曲（失败就回原曲）。
 *
 * 播放器发布的当前曲是补全过封面 / 信息的新对象，队列里是原始快照：同一首一律用最近见过的当前曲对象，
 * 刚切走的那首滑出画面时不会退回原始快照（换封面 / 换标题）。
 */
import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
} from 'react';
import { type LayoutChangeEvent } from 'react-native';
import { usePanGesture } from 'react-native-gesture-handler';
import {
    Easing,
    useAnimatedStyle,
    useSharedValue,
    withSpring,
    withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { player, useAdjacentMusic } from '@/core/player';
import { space } from '@/design';
import { isSameMediaRef } from '@/utils/media';

import type { MusicItem } from '@/types';

/** 三格内容：邻格为 null 表示无可切（队列不足两首） */
interface MusicBarPanes {
    prev: MusicItem | null;
    center: MusicItem;
    next: MusicItem | null;
}

/** 1 = 下一首（内容左移），-1 = 上一首 */
type Direction = 1 | -1;

// 相邻两格之间的留白
const PANE_GAP = space.xl;
// 横滑判定阈值
const ACTIVATE_X = 12;
const FAIL_Y = 8;
const TRIGGER_VELOCITY = 650;
const TRIGGER_MAX_DIST = 80;
// 滑到邻格的时长区间（毫秒）：按剩余距离与松手速度折算后夹在这里
const SETTLE_MIN_MS = 120;
const SETTLE_MAX_MS = 240;
// 不可切时的跟手阻尼：只示意「到头了」
const RUBBER_BAND = 0.15;

/** 回弹：clamp 过冲，settle 回 0 不来回晃 */
const SPRING_BACK = { damping: 30, stiffness: 220, overshootClamping: true };

/** 最近两首当前曲（新的在前）：切歌后正在滑出的那首仍用它补全过的对象 */
function useRecentCurrent(current: MusicItem | null): MusicItem[] {
    const [recent, setRecent] = useState<MusicItem[]>(() =>
        current ? [current] : [],
    );
    // 渲染期按 props 调整 state（React 文档推荐写法）：同一次渲染内生效，不多一帧旧内容
    if (current && recent[0] !== current) {
        setRecent([
            current,
            ...recent.filter(m => !isSameMediaRef(m, current)).slice(0, 1),
        ]);
    }
    return recent;
}

function useMusicBarSwipe(current: MusicItem | null) {
    const [pivot, setPivot] = useState<MusicItem | null>(null);
    /** 中格所在的绝对格位（React 侧） */
    const [base, setBase] = useState(0);
    const recent = useRecentCurrent(current);
    const shown = (item: MusicItem): MusicItem =>
        recent.find(m => isSameMediaRef(m, item)) ?? item;
    const center = pivot ?? current;
    const adjacent = useAdjacentMusic(center);
    const panes: MusicBarPanes | null = center
        ? {
              prev: adjacent.prev && shown(adjacent.prev),
              center: shown(center),
              next: adjacent.next && shown(adjacent.next),
          }
        : null;
    const canSkip = adjacent.next !== null;

    /** UI 侧已提交的格位：松手切歌时先于 React 的 base 更新 */
    const index = useSharedValue(0);
    /** 相对已提交格位的偏移：跟手、回弹、滑入邻格都只动它 */
    const drag = useSharedValue(0);
    /** 一格的步长 = 主区宽 + 格间留白；0 = 还没量到 */
    const pitch = useSharedValue(0);
    /** 本次手势开始时的偏移：动画途中再抓住，从当时的位置接着跟手 */
    const dragStart = useSharedValue(0);
    /** 本次手势是否已激活 / 已判定切歌：决定收尾时要不要回弹 */
    const dragging = useSharedValue(false);
    const committed = useSharedValue(false);
    // 供手势 worklet 读取的可切标记（React 态不能直接进 worklet）
    const canSkipShared = useSharedValue(canSkip);
    useEffect(() => {
        canSkipShared.value = canSkip;
    }, [canSkip, canSkipShared]);

    // 松手时 JS 侧以「此刻画面上的三格」为准决定切到哪首
    const panesRef = useRef(panes);
    useLayoutEffect(() => {
        panesRef.current = panes;
    });
    const pendingRef = useRef(0);

    const commit = useCallback(
        (dir: Direction) => {
            const target =
                dir > 0 ? panesRef.current?.next : panesRef.current?.prev;
            if (!target) {
                // 竞态：松手瞬间队列缩到一首。退回原格位（偏移同步补回，画面不跳）再回弹
                scheduleOnUI(() => {
                    'worklet';
                    index.value -= dir;
                    drag.value -= dir * pitch.value;
                    drag.value = withSpring(0, SPRING_BACK);
                });
                return;
            }
            setBase(b => b + dir);
            setPivot(target);
            pendingRef.current += 1;
            const skip =
                dir > 0 ? player.skipToNext() : player.skipToPrevious();
            skip.catch(() => {}).finally(() => {
                pendingRef.current -= 1;
                if (pendingRef.current === 0) {
                    setPivot(null);
                }
            });
        },
        [drag, index, pitch],
    );

    /** 手指位移 → 偏移：可切时跟手（不超过一格），不可切时强阻尼 */
    const follow = (translationX: number): number => {
        'worklet';
        if (!canSkipShared.value) {
            return dragStart.value + translationX * RUBBER_BAND;
        }
        const limit = pitch.value;
        return Math.max(
            -limit,
            Math.min(limit, dragStart.value + translationX),
        );
    };

    const pan = usePanGesture({
        activeOffsetX: [-ACTIVATE_X, ACTIVATE_X],
        failOffsetY: [-FAIL_Y, FAIL_Y],
        onActivate: () => {
            'worklet';
            dragging.value = true;
            committed.value = false;
            dragStart.value = drag.value;
        },
        onUpdate: e => {
            'worklet';
            // 赋值即打断进行中的回弹 / 滑入动画
            drag.value = follow(e.translationX);
        },
        onDeactivate: e => {
            'worklet';
            // 仅识别成功（非取消 / 被父手势抢占）才切歌
            if (e.canceled) {
                return;
            }
            // 松手那一帧的位移不一定经过 onUpdate（Android 抬手时直接结束）：按松手事件重算
            const x = follow(e.translationX);
            drag.value = x;
            const w = pitch.value;
            if (!canSkipShared.value || w <= 0 || x === 0) {
                return;
            }
            const farEnough =
                Math.abs(x) >=
                Math.min(0.25 * (w - PANE_GAP), TRIGGER_MAX_DIST);
            const fast = Math.abs(e.velocityX) >= TRIGGER_VELOCITY;
            const sameWay = Math.sign(e.velocityX) === Math.sign(x);
            // 快甩须与位移同向；往回甩得快是放弃，哪怕已经拖过阈值
            const decided = (farEnough || fast) && !(fast && !sameWay);
            // 方向须明显水平，避免竖滑误判
            const horizontal =
                Math.abs(e.velocityX) >= 1.5 * Math.abs(e.velocityY);
            if (!decided || !horizontal) {
                return;
            }
            const dir: Direction = x < 0 ? 1 : -1;
            committed.value = true;
            // 提交格位、偏移补回一格：两者相抵，画面不动
            index.value += dir;
            drag.value = x + dir * w;
            const remaining = w - Math.abs(x);
            const speed = Math.max(Math.abs(e.velocityX), 1);
            const duration = Math.min(
                SETTLE_MAX_MS,
                Math.max(SETTLE_MIN_MS, (remaining / speed) * 1000),
            );
            drag.value = withTiming(0, {
                duration,
                easing: Easing.out(Easing.cubic),
            });
            scheduleOnRN(commit, dir);
        },
        onFinalize: () => {
            'worklet';
            // 没激活（点按）不碰进行中的动画；激活了没切歌就回弹
            if (dragging.value && !committed.value) {
                drag.value = withSpring(0, SPRING_BACK);
            }
            dragging.value = false;
        },
    });

    const trackStyle = useAnimatedStyle(() => ({
        transform: [{ translateX: drag.value - index.value * pitch.value }],
    }));

    const onMainLayout = useCallback(
        (e: LayoutChangeEvent) => {
            pitch.value = e.nativeEvent.layout.width + PANE_GAP;
        },
        [pitch],
    );

    return { panes, base, canSkip, pan, pitch, trackStyle, onMainLayout };
}

export { useMusicBarSwipe };
export type { MusicBarPanes };
