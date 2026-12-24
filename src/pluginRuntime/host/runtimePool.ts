/**
 * 插件运行时池（宿主侧，两端共用）：插件放在哪个坑位、什么时候加载、调用与结果的对应、出事后怎么收尾
 * 一个坑位是一个插件运行时，可以住几个插件；插件首次被调用时才加载，放好后本次启动内不搬家
 * 运行时发来的消息内容都由插件控制，只有随消息给出的 rt / pid / igen 可信
 */
import { pickSlot, SLOT_COUNT } from './placement';
import { PluginData } from './pluginData';
import {
    loadTimeout,
    methodError,
    PluginRuntimeError,
    restarted,
    stuck,
} from './runtimeErrors';

import type {
    HostMessage,
    InstanceId,
    LogLevel,
    RuntimeMessage,
    StringMap,
} from '../protocol';
import type { PluginDataStore } from './pluginData';
import type { RuntimeBridge, RuntimeFault } from './runtimeBridge';
import type { PluginRuntimeErrorCode } from './runtimeErrors';

/** 同时进行的加载数，含探测 */
const MAX_LOADING = 4;
/** 更新前最多等这么久，让旧实例写过的存储都落下来 */
const DRAIN_MS = 1000;

/** 已登记的插件；platform 是插件身份，hash 是源码身份 */
interface PluginSource {
    readonly platform: string;
    readonly hash: string;
    readSource(): Promise<string>;
    getUserVariables(): StringMap;
}

interface LoadedPlugin {
    /** 插件声明的静态字段，内容不可信 */
    readonly meta: Record<string, unknown>;
    readonly supportedMethods: readonly string[];
}

interface RuntimePoolOptions {
    bridge: RuntimeBridge;
    store: PluginDataStore;
    getHostInfo(): Omit<Extract<HostMessage, { t: 'init' }>, 't'>;
    /** 正在给当前歌曲取源的插件 */
    getPlayingPlatform(): string | undefined;
    /** 每次调用结束时问一下：插件占的内存太多了吗 */
    isMemoryTight?(): boolean;
    /** refusalOf 或 failureStreakOf 的结果变了 */
    onStatusChange?(platform: string): void;
    /** platform 为空表示插件还在探测 */
    onLog(platform: string | undefined, level: LogLevel, args: string[]): void;
}

interface Pending<T> {
    resolve(value: T): void;
    reject(error: unknown): void;
}

/** 一次加载出来的插件实例；坑位重建、插件更新后作废，不再复用 */
interface Instance {
    readonly id: InstanceId;
    /** 探测加载没有归属 */
    readonly tenant?: Tenant;
    readonly loaded: Promise<LoadedPlugin>;
    readonly loading: Pending<LoadedPlugin>;
    readonly calls: Map<number, Pending<unknown>>;
    /** 真正开始加载时才有 */
    rt?: number;
    retired: boolean;
}

/** 已登记的插件在池里的状态 */
interface Tenant {
    source: PluginSource;
    slot?: Slot;
    /** 是否算进坑位里的插件数：停用、加载失败的不算 */
    counted: boolean;
    /** 连着卡死、弄崩运行时的次数，有一次调用成功就清零；只给界面提示 */
    failureStreak: number;
    /** 不再加载的原因 */
    refusal?: PluginRuntimeError;
    instance?: Instance;
}

interface Slot {
    readonly index: number;
    rt?: number;
}

/** 消息内容由插件控制，onLog 会拿它当 console 的方法名 */
const LOG_LEVELS = new Set(['log', 'info', 'debug', 'warn', 'error']);

class RuntimePool {
    readonly #options: RuntimePoolOptions;
    readonly #data: PluginData;
    readonly #slots: Slot[] = Array.from(
        { length: SLOT_COUNT },
        (_, index) => ({ index }),
    );
    readonly #tenants = new Map<string, Tenant>();
    /** 还没作废的实例，按 igen 找 */
    readonly #instances = new Map<number, Instance>();
    readonly #loading = new Set<Instance>();
    /** 等名额的加载 */
    #waiting: { instance: Instance; start: () => void }[] = [];
    #lastRt = 0;
    #lastId = 0;
    #lastCall = 0;
    readonly #pings = new Map<number, { rt: number; done: () => void }>();
    #lastPing = 0;

    constructor(options: RuntimePoolOptions) {
        this.#options = options;
        this.#data = new PluginData(options.store, (platform, scope) =>
            options.onLog(platform, 'error', [
                `存储（${scope}）超过上限，未保存`,
            ]),
        );
        options.bridge.setListener({
            onMessage: (rt, from, message) =>
                this.#onMessage(rt, from, message),
            onFault: (rt, kind, by, detail) =>
                this.#onFault(rt, kind, by, detail),
        });
    }

    /** 登记插件，不加载。源码没变时不动正在用的实例；变了就作废旧实例，坑位不变 */
    register(source: PluginSource): void {
        const tenant = this.#tenants.get(source.platform);
        if (!tenant) {
            this.#tenants.set(source.platform, {
                source,
                counted: false,
                failureStreak: 0,
            });
            return;
        }
        const changed = tenant.source.hash !== source.hash;
        tenant.source = source;
        if (!changed) return;
        tenant.failureStreak = 0;
        tenant.refusal = undefined;
        this.#evict(tenant, '插件已更新');
        this.#data.clearSession(source.platform);
    }

    /** 卸载：存储和 Cookie 一起删；没登记过的也删，补完上次中断的卸载 */
    remove(platform: string): void {
        const tenant = this.#tenants.get(platform);
        this.#tenants.delete(platform);
        if (tenant) {
            this.#evict(tenant, '插件已卸载');
            this.#leave(tenant);
        }
        this.#data.clear(platform);
        this.#options.bridge.clearCookies(platform);
    }

    /** 停用：坑位留着，再用到时回原处。启用：加载超时的可以再试 */
    setEnabled(platform: string, enabled: boolean): void {
        const tenant = this.#tenants.get(platform);
        if (tenant && !enabled) {
            this.#evict(tenant, '插件已停用');
            this.#leave(tenant);
        }
        if (!enabled || tenant?.refusal?.code !== 'LOAD_TIMEOUT') return;
        tenant.refusal = undefined;
        this.#options.onStatusChange?.(platform);
    }

    failureStreakOf(platform: string): number {
        return this.#tenants.get(platform)?.failureStreak ?? 0;
    }

    refusalOf(platform: string): PluginRuntimeErrorCode | undefined {
        return this.#tenants.get(platform)?.refusal?.code;
    }

    /** 内存紧张：关掉闲着的坑位，归属不变，插件下次调用时重新加载；正在播放的来源和有事在做的留着 */
    trim(): void {
        const playing = this.#playingSlot();
        for (const slot of this.#slots) {
            const residents = [...this.#instances.values()].filter(
                it => it.tenant?.slot === slot,
            );
            const isBusy = residents.some(
                it =>
                    it.calls.size ||
                    it.rt === undefined ||
                    this.#loading.has(it),
            );
            if (slot.rt === undefined || slot === playing || isBusy) continue;
            this.#close(slot.rt);
            for (const instance of residents) {
                instance.rt = undefined;
                this.#retire(instance, restarted());
            }
        }
    }

    /** 已加载时立即返回；并发调用只加载一次 */
    async load(platform: string, hash: string): Promise<LoadedPlugin> {
        return this.#ensure(platform, hash).loaded;
    }

    /** 没加载过先加载。插件方法抛的错原样传出，池自己的错是 PluginRuntimeError */
    async call(
        platform: string,
        hash: string,
        method: string,
        args: readonly unknown[],
    ): Promise<unknown> {
        const instance = this.#ensure(platform, hash);
        await instance.loaded;
        if (instance.retired) throw restarted();
        // 消息是 JSON，undefined 会变成 null，插件的参数默认值就不起作用了
        const sent = [...args];
        while (sent.length && sent[sent.length - 1] === undefined) sent.pop();
        const cid = ++this.#lastCall;
        this.#options.bridge.post(instance.rt!, {
            t: 'call',
            cid,
            ...instance.id,
            method,
            args: sent,
        });
        return new Promise((resolve, reject) =>
            instance.calls.set(cid, { resolve, reject }),
        );
    }

    /** 用户变量变了，推给已加载的实例 */
    pushUserVariables(platform: string): void {
        const tenant = this.#tenants.get(platform);
        const instance = tenant?.instance;
        if (instance?.rt === undefined) return;
        this.#options.bridge.post(instance.rt, {
            t: 'vars',
            ...instance.id,
            vars: tenant!.source.getUserVariables(),
        });
    }

    /** 界面语言变了，推给所有运行时 */
    pushLang(): void {
        const { bridge, getHostInfo } = this.#options;
        const { lang } = getHostInfo();
        const rts = [...this.#slots, ...this.#instances.values()].map(
            it => it.rt,
        );
        for (const rt of new Set(rts))
            if (rt !== undefined) bridge.post(rt, { t: 'env', lang });
    }

    /** 更新插件前调用：等它已经写过的存储都收到；没加载时立即返回 */
    async drain(platform: string): Promise<void> {
        const rt = this.#tenants.get(platform)?.instance?.rt;
        if (rt === undefined) return;
        const seq = ++this.#lastPing;
        await new Promise<void>(resolve => {
            const timer = setTimeout(resolve, DRAIN_MS);
            const done = () => {
                clearTimeout(timer);
                resolve();
            };
            this.#pings.set(seq, { rt, done });
            this.#options.bridge.post(rt, { t: 'ping', seq });
        });
        this.#pings.delete(seq);
    }

    /**
     * 在临时运行时里执行一遍源码，取回元数据后销毁；不占坑位，不给凭据、Cookie 和已有数据
     * 这时还没确认它就是它自称的插件
     */
    probe(code: string): Promise<LoadedPlugin> {
        const instance = this.#createInstance();
        this.#enqueue(instance, () => {
            const rt = this.#open();
            this.#post(instance, rt, { code, vars: {} });
        });
        return instance.loaded;
    }

    #ensure(platform: string, hash: string): Instance {
        const tenant = this.#tenants.get(platform);
        // 更新、卸载之前拿到的旧对象
        if (tenant?.source.hash !== hash) throw restarted();
        if (tenant.refusal) throw tenant.refusal;
        return tenant.instance ?? this.#startLoading(tenant);
    }

    #startLoading(tenant: Tenant): Instance {
        const { source } = tenant;
        const instance = this.#createInstance(tenant);
        tenant.instance = instance;
        // 选坑位和占位要在同一段同步代码里，否则同时首次加载的插件会选中同一个空坑位
        const slot = (tenant.slot ??= this.#pickSlot());
        tenant.counted = true;
        source.readSource().then(
            code =>
                this.#enqueue(instance, () => {
                    slot.rt ??= this.#open();
                    this.#post(instance, slot.rt, {
                        code,
                        vars: source.getUserVariables(),
                        platform: source.platform,
                    });
                }),
            error =>
                this.#retire(
                    instance,
                    new PluginRuntimeError(
                        'SOURCE_UNAVAILABLE',
                        `读取插件源码失败: ${error?.message ?? error}`,
                    ),
                ),
        );
        return instance;
    }

    #createInstance(tenant?: Tenant): Instance {
        const n = ++this.#lastId;
        let loading: Pending<LoadedPlugin>;
        const loaded = new Promise<LoadedPlugin>((resolve, reject) => {
            loading = { resolve, reject };
        });
        // 没人在等时加载失败不算未处理的异常
        loaded.catch((): void => undefined);
        const instance: Instance = {
            id: { pid: n, igen: n },
            tenant,
            loaded,
            loading: loading!,
            calls: new Map(),
            retired: false,
        };
        this.#instances.set(n, instance);
        return instance;
    }

    #pickSlot(): Slot {
        const occupancy = this.#slots.map(() => 0);
        for (const { slot, counted } of this.#tenants.values())
            if (slot && counted) occupancy[slot.index]!++;
        return this.#slots[
            pickSlot(occupancy, this.#playingSlot()?.index ?? null)
        ]!;
    }

    #playingSlot(): Slot | undefined {
        const playing = this.#options.getPlayingPlatform();
        return playing === undefined
            ? undefined
            : this.#tenants.get(playing)?.slot;
    }

    #open(): number {
        const { bridge, getHostInfo } = this.#options;
        const rt = ++this.#lastRt;
        bridge.open(rt);
        bridge.post(rt, { t: 'init', ...getHostInfo() });
        return rt;
    }

    /** 不给 platform（探测）就没有已有数据和 Cookie */
    #post(
        instance: Instance,
        rt: number,
        {
            code,
            vars,
            platform = '',
        }: { code: string; vars: StringMap; platform?: string },
    ): void {
        const { bridge } = this.#options;
        instance.rt = rt;
        // 先放行再加载：没放行的请求会被直接丢掉
        bridge.grantNetwork(rt, instance.id, platform);
        bridge.post(rt, {
            t: 'load',
            ...instance.id,
            code,
            vars,
            ...(platform
                ? this.#data.snapshot(platform)
                : { storage: {}, session: {} }),
        });
    }

    #enqueue(instance: Instance, start: () => void): void {
        if (instance.retired) return;
        this.#waiting.push({ instance, start });
        this.#startWaiting();
    }

    #startWaiting(): void {
        while (this.#waiting.length && this.#loading.size < MAX_LOADING) {
            const { instance, start } = this.#waiting.shift()!;
            this.#loading.add(instance);
            try {
                start();
            } catch (e) {
                // 比如运行时建不起来：结清它，名额还回去
                this.#retire(
                    instance,
                    new PluginRuntimeError('RUNTIME_FAULT', String(e)),
                );
            }
        }
    }

    #finishLoading(instance: Instance): void {
        if (this.#loading.delete(instance)) this.#startWaiting();
    }

    /** 作废一个实例：结清等它的所有人，之后它发来的消息一律不认 */
    #retire(instance: Instance, error: PluginRuntimeError): void {
        if (instance.retired) return;
        const { id, rt, tenant, calls } = instance;
        const { bridge } = this.#options;
        instance.retired = true;
        this.#instances.delete(id.igen);
        if (tenant?.instance === instance) tenant.instance = undefined;
        if (tenant) this.#data.release(tenant.source.platform);
        instance.loading.reject(error);
        for (const { reject } of calls.values()) reject(error);
        calls.clear();
        this.#waiting = this.#waiting.filter(it => it.instance !== instance);
        if (rt !== undefined) {
            bridge.revokeNetwork(rt, id);
            // 探测用的运行时只为它一个开
            if (tenant) bridge.post(rt, { t: 'unload', ...id });
            else bridge.close(rt);
        }
        this.#finishLoading(instance);
    }

    #evict(tenant: Tenant, reason: string): void {
        if (tenant.instance) this.#retire(tenant.instance, restarted(reason));
    }

    /** 不再算进坑位；坑位里没有算数的插件了就关掉它的运行时 */
    #leave(tenant: Tenant): void {
        const { slot } = tenant;
        tenant.counted = false;
        if (slot?.rt === undefined) return;
        for (const other of this.#tenants.values())
            if (other.slot === slot && other.counted) return;
        this.#close(slot.rt);
    }

    #close(rt: number): void {
        const slot = this.#slots.find(it => it.rt === rt);
        if (slot) slot.rt = undefined;
        this.#options.bridge.close(rt);
        for (const ping of this.#pings.values())
            if (ping.rt === rt) ping.done();
    }

    /** 不再加载，直到插件更新、App 重启；加载超时的重新启用也行 */
    #refuse(tenant: Tenant, error: PluginRuntimeError): void {
        tenant.refusal = error;
        this.#leave(tenant);
        this.#options.onStatusChange?.(tenant.source.platform);
    }

    #setFailureStreak(tenant: Tenant | undefined, count: number): void {
        if (!tenant || tenant.failureStreak === count) return;
        tenant.failureStreak = count;
        this.#options.onStatusChange?.(tenant.source.platform);
    }

    #onMessage(rt: number, from: InstanceId, message: RuntimeMessage): void {
        // 运行时自己的消息，不属于哪个插件
        if (from.pid === 0) {
            const ping =
                message.t === 'pong' ? this.#pings.get(message.seq) : undefined;
            if (ping?.rt === rt) ping.done();
            return;
        }
        const instance = this.#instances.get(from.igen);
        // 已作废的实例、已关掉的运行时的迟到消息
        if (!instance || instance.rt !== rt || instance.id.pid !== from.pid)
            return;
        switch (message.t) {
            case 'loaded':
                return this.#onLoaded(instance, message);
            case 'loadError':
                return this.#onSourceError(
                    instance,
                    `${message.name}: ${message.message}`,
                );
            case 'storage':
                // 探测时还没确认身份，写了也不算
                if (instance.tenant)
                    this.#data.apply(instance.tenant.source.platform, message);
                return;
            case 'log': {
                const { level, args } = message;
                const platform = instance.tenant?.source.platform;
                if (LOG_LEVELS.has(level) && Array.isArray(args))
                    this.#options.onLog(platform, level, args);
                return;
            }
            case 'result': {
                const pending = this.#settle(instance, message.cid);
                if (pending) this.#setFailureStreak(instance.tenant, 0);
                return pending?.resolve(message.value);
            }
            case 'error':
                return this.#settle(instance, message.cid)?.reject(
                    methodError(message),
                );
            case 'resultInvalid':
                return this.#settle(instance, message.cid)?.reject(
                    new PluginRuntimeError(
                        'RESULT_INVALID',
                        `插件返回值无效: ${message.reason}`,
                    ),
                );
        }
    }

    #settle(instance: Instance, cid: number): Pending<unknown> | undefined {
        const pending = instance.calls.get(cid);
        instance.calls.delete(cid);
        if (this.#options.isMemoryTight?.()) this.trim();
        return pending;
    }

    #onLoaded(
        instance: Instance,
        { meta, supportedMethods }: Extract<RuntimeMessage, { t: 'loaded' }>,
    ): void {
        if (!this.#loading.has(instance)) return;
        const { tenant } = instance;
        const platform = meta?.platform;
        if (
            typeof platform !== 'string' ||
            !Array.isArray(supportedMethods) ||
            (tenant && platform !== tenant.source.platform)
        )
            return this.#onSourceError(
                instance,
                '插件的 platform 与登记的不符',
            );
        instance.loading.resolve({ meta, supportedMethods });
        if (tenant) this.#finishLoading(instance);
        else this.#retire(instance, restarted());
    }

    #onSourceError(instance: Instance, detail: string): void {
        const { tenant } = instance;
        const error = new PluginRuntimeError('SOURCE_ERROR', detail);
        this.#retire(instance, error);
        if (tenant) this.#refuse(tenant, error);
    }

    /** 整个运行时作废：惹事的插件记一笔，同坑位的其余插件下次调用时重新加载 */
    #onFault(
        rt: number,
        kind: RuntimeFault,
        by: InstanceId,
        detail: string,
    ): void {
        this.#close(rt);
        const isDown = kind === 'start' || kind === 'crash';
        for (const instance of [...this.#instances.values()]) {
            if (instance.rt !== rt) continue;
            const { id, tenant } = instance;
            // 崩溃时报的是坑位里最后跑过的那个，它闲着就不算它的
            const isCulprit =
                id.igen === by.igen &&
                (kind !== 'crash' ||
                    instance.calls.size > 0 ||
                    this.#loading.has(instance));
            instance.rt = undefined;
            let error = restarted();
            if (isDown) error = new PluginRuntimeError('RUNTIME_FAULT', detail);
            // 探测期间出的事只算这份源码没加载成功
            else if (isCulprit)
                error = kind === 'load' || !tenant ? loadTimeout() : stuck();
            this.#retire(instance, error);
            if (!isCulprit || !tenant) continue;
            if (kind === 'load') this.#refuse(tenant, loadTimeout());
            if (kind === 'cpu' || kind === 'crash')
                this.#setFailureStreak(tenant, tenant.failureStreak + 1);
        }
    }
}

export { RuntimePool };
export type { LoadedPlugin, PluginSource };
