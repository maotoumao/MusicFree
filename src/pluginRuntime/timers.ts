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
    queueMicrotask(fn: () => void): void;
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
    /** 实例卸载或加载失败：清掉已有的，之后它再起的也不生效 */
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
    const disposed = new WeakSet<InstanceId>();
    let sequence = 0;

    const clear = (id?: number) => {
        if (id !== undefined && timers.delete(id)) port.clearTimer(id);
    };

    // 不用引擎自带的 queueMicrotask：手机没有；回调抛错在桌面是未捕获异常
    const defer = (by: InstanceId, fn: () => void) => {
        Promise.resolve().then(() => run(by, fn));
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
                const by = owner();
                if (disposed.has(by)) return id;
                const timer: Timer = { owner: by, run: () => fn(...args) };
                if (repeat) timer.every = delay;
                timers.set(id, timer);
                port.setTimer(id, delay, by);
                return id;
            };
            return {
                setTimeout: (fn, ms, ...args) => add(fn, ms, args, false),
                setInterval: (fn, ms, ...args) => add(fn, ms, args, true),
                setImmediate: (fn, ...args) => {
                    const id = ++sequence;
                    const by = owner();
                    if (disposed.has(by)) return id;
                    immediates.set(id, by);
                    defer(by, () => {
                        if (immediates.delete(id)) fn(...args);
                    });
                    return id;
                },
                clearTimeout: clear,
                clearInterval: clear,
                clearImmediate: id => {
                    if (id !== undefined) immediates.delete(id);
                },
                queueMicrotask: fn => {
                    if (typeof fn !== 'function')
                        throw new TypeError('Expected a function');
                    defer(owner(), fn);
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
            disposed.add(owner);
            for (const [id, timer] of timers)
                if (timer.owner === owner) clear(id);
            for (const [id, o] of immediates)
                if (o === owner) immediates.delete(id);
        },
    };
}

export { createTimers };
export type { TimerApi, Timers };
