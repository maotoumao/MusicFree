/**
 * 定时器：每个插件实例一套，返回数字；回调按所属实例归因
 * setImmediate 走微任务，与安卓现状一致（sync > immediate > promise > microtask > timeout 0）
 */
import type { HostPort, InstanceId } from './protocol';

type Callback = (...args: unknown[]) => void;

interface TimerApi {
    setTimeout(fn: Callback, ms?: number, ...args: unknown[]): number;
    setInterval(fn: Callback, ms?: number, ...args: unknown[]): number;
    setImmediate(fn: Callback, ...args: unknown[]): number;
    clearTimeout(id?: number): void;
    clearInterval(id?: number): void;
    clearImmediate(id?: number): void;
}

interface Timer {
    owner: InstanceId;
    run: () => void;
    /** 重复间隔；一次性的为 undefined */
    every?: number;
}

interface Timers {
    /** owner 每次调用时取值：插件实例固定，坑位级全局取当前片段的发起者 */
    createApi(owner: () => InstanceId): TimerApi;
    /** 宿主通知到期；已清除的返回 undefined */
    take(timerId: number): Pick<Timer, 'owner' | 'run'> | undefined;
    dispose(owner: InstanceId): void;
}

/** setInterval 的最短间隔，与浏览器一致：间隔 0 不会占满线程 */
const MIN_INTERVAL = 4;

/** 与浏览器一致：非数字、负数、NaN 当 0 */
const toDelay = (ms: unknown) => Math.max(0, Number(ms) || 0);

/** run：以某个实例的名义执行回调（归因、兜住抛错） */
function createTimers(
    port: HostPort,
    run: (owner: InstanceId, fn: () => void) => void,
): Timers {
    const timers = new Map<number, Timer>();
    const immediates = new Map<number, InstanceId>();
    let sequence = 0;

    const clear = (id?: number) => {
        if (id !== undefined && timers.delete(id)) port.clearTimer(id);
    };

    return {
        createApi(owner) {
            const add = (
                fn: Callback,
                ms: unknown,
                args: unknown[],
                repeat: boolean,
            ) => {
                const id = ++sequence;
                const delay = Math.max(repeat ? MIN_INTERVAL : 0, toDelay(ms));
                const timer: Timer = { owner: owner(), run: () => fn(...args) };
                if (repeat) timer.every = delay;
                timers.set(id, timer);
                port.setTimer(id, delay, timer.owner);
                return id;
            };
            return {
                setTimeout: (fn, ms, ...args) => add(fn, ms, args, false),
                setInterval: (fn, ms, ...args) => add(fn, ms, args, true),
                setImmediate: (fn, ...args) => {
                    const id = ++sequence;
                    const by = owner();
                    immediates.set(id, by);
                    queueMicrotask(() => {
                        if (immediates.delete(id)) run(by, () => fn(...args));
                    });
                    return id;
                },
                clearTimeout: clear,
                clearInterval: clear,
                clearImmediate: id => {
                    if (id !== undefined) immediates.delete(id);
                },
            };
        },
        take(id) {
            const timer = timers.get(id);
            if (!timer) return undefined;
            if (timer.every === undefined) timers.delete(id);
            else port.setTimer(id, timer.every, timer.owner);
            return timer;
        },
        dispose(owner) {
            for (const [id, timer] of timers)
                if (timer.owner === owner) clear(id);
            for (const [id, o] of immediates)
                if (o === owner) immediates.delete(id);
        },
    };
}

export { createTimers };
export type { TimerApi, Timers };
