/**
 * Plugin 实体：pending 即可读缓存元数据，方法调用时自动加载（源码在隔离的运行时里执行）
 * 无定时器、无 Initializing/Loading 中间态；纯事件驱动（首次使用触发加载）
 */
import {
    PluginRuntimeError,
    type PluginRuntimeErrorCode,
} from '@/pluginRuntime/host/runtimeErrors';

import { buildMethods, type MethodAdapter } from './methods';
import { normalizeSearchTypes } from './normalizer';

import type {
    Plugin,
    PluginErrorReason,
    PluginMetaRecord,
    PluginMethods,
    PluginState,
} from './types';
import type { RuntimePool } from '@/pluginRuntime/host/runtimePool';
import type { MediaType, PluginDefinition, UserVariable } from '@/types';

/** Plugin 运行期依赖（由 PluginManager 装配：源码读取来自 store，用户变量来自 meta） */
export interface PluginRuntimeDeps {
    runtime: Pick<
        RuntimePool,
        'register' | 'load' | 'call' | 'refusalOf' | 'failureStreakOf'
    >;
    /** 读源码（按注册表 file 名） */
    readSource(file: string): Promise<string>;
    /** 该插件的用户变量（注入插件 env） */
    getUserVariables(): Record<string, string>;
    /** 方法归口的调用适配（见 MethodContext.adaptFn） */
    adaptFn?: MethodAdapter;
}

const ERROR_REASONS: Partial<
    Record<PluginRuntimeErrorCode, PluginErrorReason>
> = {
    SOURCE_ERROR: 'parseError',
    SOURCE_UNAVAILABLE: 'sourceUnavailable',
};

export class PluginImpl implements Plugin {
    readonly platform: string;
    readonly hash: string;
    readonly version?: string;
    readonly appVersion?: string;
    readonly author?: string;
    readonly description?: string;
    readonly srcUrl?: string;
    readonly userVariables?: UserVariable[];
    readonly supportedMethods: ReadonlySet<keyof PluginMethods>;
    readonly supportedSearchTypes?: readonly MediaType[];
    readonly methods: PluginMethods;

    #state: PluginState = 'pending';
    #errorReason?: PluginErrorReason;
    #definition?: PluginDefinition;
    readonly #deps: PluginRuntimeDeps;

    constructor(
        platform: string,
        meta: PluginMetaRecord,
        deps: PluginRuntimeDeps,
        initial?: { state: 'error'; errorReason: 'versionMismatch' },
    ) {
        this.platform = platform;
        this.hash = meta.hash;
        this.version = meta.version;
        this.appVersion = meta.appVersion;
        this.author = meta.author;
        this.description = meta.description;
        this.srcUrl = meta.srcUrl;
        this.userVariables = meta.userVariables;
        this.supportedMethods = new Set(
            meta.supportedMethods as (keyof PluginMethods)[],
        );
        // 声明的可搜索类型（'sheet'→'playlist' 归一）；undefined = 未声明 = 支持全部（对齐 legacy）
        this.supportedSearchTypes = normalizeSearchTypes(
            meta.supportedSearchTypes,
        );
        this.#deps = deps;
        deps.runtime.register({
            platform,
            hash: meta.hash,
            readSource: () => deps.readSource(meta.file),
            getUserVariables: deps.getUserVariables,
        });
        // setup 可播种初始态（如启动免编译判出的 versionMismatch）
        if (initial) {
            this.#state = initial.state;
            this.#errorReason = initial.errorReason;
        }
        this.methods = buildMethods({
            platform: this.platform,
            supportedSearchTypes: meta.supportedSearchTypes,
            adaptFn: deps.adaptFn,
            getDefinition: () => this.#definition,
            ensureLoaded: () => this.load(),
        });
    }

    get state(): PluginState {
        return this.errorReason ? 'error' : this.#state;
    }

    get errorReason(): PluginErrorReason | undefined {
        if (this.#errorReason) return this.#errorReason;
        const refusal = this.#deps.runtime.refusalOf(this.platform);
        return refusal && (ERROR_REASONS[refusal] ?? 'loadFailed');
    }

    get failureStreak(): number {
        return this.#deps.runtime.failureStreakOf(this.platform);
    }

    get definition(): PluginDefinition | undefined {
        return this.#definition;
    }

    /**
     * 加载并取得 definition，已取得时立即返回；并发去重、哪些失败不再重试都由运行时池管
     * 运行时后来被重建也不用再调：方法调用时会自己重新加载
     */
    async load(): Promise<void> {
        // 预置 versionMismatch：不加载，保持 error（其 methods 走兜底、插件不可用）
        if (this.#definition || this.#errorReason === 'versionMismatch') {
            return;
        }
        const { runtime } = this.#deps;
        try {
            const { meta, supportedMethods } = await runtime.load(
                this.platform,
                this.hash,
            );
            const methods = supportedMethods.map(method => [
                method,
                (...args: unknown[]) =>
                    runtime.call(this.platform, this.hash, method, args),
            ]);
            this.#definition = {
                ...meta,
                ...Object.fromEntries(methods),
            } as PluginDefinition;
            this.#state = 'ready';
            this.#errorReason = undefined;
        } catch (e) {
            // 运行时池不再加载的由 refusalOf 给出原因，重新启用后会跟着消失，这里不另记
            if (runtime.refusalOf(this.platform)) {
                this.#state = 'pending';
                this.#errorReason = undefined;
                throw e;
            }
            this.#state = 'error';
            this.#errorReason =
                e instanceof PluginRuntimeError
                    ? ERROR_REASONS[e.code] ?? 'loadFailed'
                    : 'loadFailed';
            throw e;
        }
    }
}
