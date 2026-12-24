/** Event / EventTarget / CustomEvent / DOMException / AbortController 的纯 JS 实现 */

/** 旧式数字 code；名单外的 name 为 0 */
const DOM_EXCEPTION_CODES: Record<string, number> = {
    IndexSizeError: 1,
    InvalidCharacterError: 5,
    NotFoundError: 8,
    NotSupportedError: 9,
    InvalidStateError: 11,
    SyntaxError: 12,
    InvalidAccessError: 15,
    SecurityError: 18,
    NetworkError: 19,
    AbortError: 20,
    QuotaExceededError: 22,
    TimeoutError: 23,
    DataCloneError: 25,
};

class DOMException extends Error {
    readonly code: number;

    constructor(message = '', name = 'Error') {
        super(message);
        Object.defineProperty(this, 'name', {
            value: name,
            configurable: true,
        });
        this.code = DOM_EXCEPTION_CODES[name] ?? 0;
    }
}

interface EventInit {
    bubbles?: boolean;
    cancelable?: boolean;
    composed?: boolean;
}

/** 派发过程中的内部状态，不挂在事件对象上 */
interface Dispatch {
    target: EventTarget | null;
    phase: number;
    stopped: boolean;
    prevented: boolean;
}
const dispatches = new WeakMap<Event, Dispatch>();
const stateOf = (event: Event) => dispatches.get(event)!;

class Event {
    readonly type: string;
    readonly bubbles: boolean;
    readonly cancelable: boolean;
    readonly composed: boolean;
    readonly timeStamp = Date.now();
    readonly isTrusted = false;

    constructor(type: string, init: EventInit = {}) {
        this.type = String(type);
        this.bubbles = !!init.bubbles;
        this.cancelable = !!init.cancelable;
        this.composed = !!init.composed;
        dispatches.set(this, {
            target: null,
            phase: 0,
            stopped: false,
            prevented: false,
        });
    }
    get target() {
        return stateOf(this).target;
    }
    get currentTarget() {
        const { phase, target } = stateOf(this);
        return phase ? target : null;
    }
    get eventPhase() {
        return stateOf(this).phase;
    }
    get defaultPrevented() {
        return stateOf(this).prevented;
    }
    preventDefault() {
        if (this.cancelable) stateOf(this).prevented = true;
    }
    // 没有事件树，stopPropagation 不产生效果
    stopPropagation() {}
    stopImmediatePropagation() {
        stateOf(this).stopped = true;
    }
}

class CustomEvent extends Event {
    readonly detail: unknown;
    constructor(type: string, init: EventInit & { detail?: unknown } = {}) {
        super(type, init);
        this.detail = init.detail ?? null;
    }
}

type Listener =
    | ((event: Event) => void)
    | { handleEvent(event: Event): void }
    | null;
interface ListenerOptions {
    capture?: boolean;
    once?: boolean;
    signal?: AbortSignal;
}
interface Entry {
    listener: NonNullable<Listener>;
    capture: boolean;
    once: boolean;
}

const listeners = new WeakMap<EventTarget, Map<string, Entry[]>>();
const captureOf = (options?: boolean | ListenerOptions) =>
    typeof options === 'object' ? !!options?.capture : !!options;

class EventTarget {
    constructor() {
        listeners.set(this, new Map());
    }
    addEventListener(
        type: string,
        listener: Listener,
        options?: boolean | ListenerOptions,
    ) {
        if (!listener) return;
        const { once = false, signal } =
            typeof options === 'object' && options ? options : {};
        if (signal?.aborted) return;
        const capture = captureOf(options);
        const table = listeners.get(this)!;
        const list = table.get(type) ?? [];
        if (list.some(e => e.listener === listener && e.capture === capture))
            return;
        table.set(type, [...list, { listener, capture, once }]);
        signal?.addEventListener(
            'abort',
            () => this.removeEventListener(type, listener, capture),
            { once: true },
        );
    }
    removeEventListener(
        type: string,
        listener: Listener,
        options?: boolean | ListenerOptions,
    ) {
        const table = listeners.get(this)!;
        const capture = captureOf(options);
        const list = table.get(type);
        if (list)
            table.set(
                type,
                list.filter(
                    e => e.listener !== listener || e.capture !== capture,
                ),
            );
    }
    dispatchEvent(event: Event): boolean {
        const state = stateOf(event);
        state.target = this;
        state.phase = 2;
        const invoke = (fn: () => void) => {
            // 一个监听器抛错不影响其余的，与浏览器一致
            try {
                fn();
            } catch (e) {
                console.error(e);
            }
        };
        const handler = (this as unknown as Record<string, unknown>)[
            'on' + event.type
        ];
        if (typeof handler === 'function')
            invoke(() => handler.call(this, event));
        for (const entry of listeners.get(this)!.get(event.type) ?? []) {
            if (state.stopped) break;
            const { listener, capture, once } = entry;
            if (once) this.removeEventListener(event.type, listener, capture);
            invoke(() =>
                typeof listener === 'function'
                    ? listener.call(this, event)
                    : listener.handleEvent(event),
            );
        }
        state.phase = 0;
        return !state.prevented;
    }
}

const createAbortError = () =>
    new DOMException('The operation was aborted.', 'AbortError');

const aborts = new WeakMap<
    AbortSignal,
    { aborted: boolean; reason: unknown }
>();

/** 只执行一次 */
function abortSignal(signal: AbortSignal, reason: unknown) {
    const state = aborts.get(signal)!;
    if (state.aborted) return;
    state.aborted = true;
    state.reason = reason === undefined ? createAbortError() : reason;
    signal.dispatchEvent(new Event('abort'));
}

class AbortSignal extends EventTarget {
    onabort: ((event: Event) => void) | null = null;

    constructor() {
        super();
        aborts.set(this, { aborted: false, reason: undefined });
    }
    get aborted(): boolean {
        return aborts.get(this)!.aborted;
    }
    get reason(): unknown {
        return aborts.get(this)!.reason;
    }
    throwIfAborted() {
        if (this.aborted) throw this.reason;
    }
    static abort(reason?: unknown): AbortSignal {
        const signal = new AbortSignal();
        abortSignal(signal, reason);
        return signal;
    }
    static timeout(ms: number): AbortSignal {
        const signal = new AbortSignal();
        setTimeout(
            () =>
                abortSignal(
                    signal,
                    new DOMException('signal timed out', 'TimeoutError'),
                ),
            ms,
        );
        return signal;
    }
    static any(signals: Iterable<AbortSignal>): AbortSignal {
        const result = new AbortSignal();
        for (const source of signals) {
            if (source.aborted) {
                abortSignal(result, source.reason);
                break;
            }
            source.addEventListener(
                'abort',
                () => abortSignal(result, source.reason),
                { once: true, signal: result },
            );
        }
        return result;
    }
}

class AbortController {
    readonly signal = new AbortSignal();
    abort(reason?: unknown) {
        abortSignal(this.signal, reason);
    }
}

// 类名参与 instanceof 之外的判断（axios、插件会看 toString 标签）
for (const [name, Class] of Object.entries({
    DOMException,
    Event,
    CustomEvent,
    EventTarget,
    AbortSignal,
    AbortController,
}))
    Object.defineProperty(Class.prototype, Symbol.toStringTag, {
        value: name,
        configurable: true,
    });

export {
    AbortController,
    AbortSignal,
    createAbortError,
    CustomEvent,
    DOMException,
    Event,
    EventTarget,
};
