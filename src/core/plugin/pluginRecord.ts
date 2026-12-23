/** 插件的注册记录：探测源码取元数据，拼出要写进注册表的那条 */
import CryptoJS from 'crypto-js';

import { PluginRuntimeError } from '@/pluginRuntime/host/runtimeErrors';
import { isLocalPlatform } from '@/utils/media';
import { looksLikeHttpUrl } from '@/utils/url';

import type { PluginSourceStore } from './sourceStore';
import type { PluginMetaRecord } from './types';
import type { RuntimePool } from '@/pluginRuntime/host/runtimePool';
import type { PluginDefinition } from '@/types';

/** 来源元数据：注册记录里与「从哪来、往哪更新」有关的字段 */
type SourceMeta = Pick<
    PluginMetaRecord,
    'srcUrl' | 'installUrl' | 'declaredSrcUrl' | 'lastFetchedUrl'
>;

/** 取值里第一个 http(s) 地址 */
function firstHttpUrl(...values: unknown[]): string | undefined {
    return values.find(
        (value): value is string =>
            typeof value === 'string' && looksLikeHttpUrl(value),
    );
}

/**
 * 一次安装 / 更新 / 收养后的来源元数据
 * - srcUrl：安装地址（1.0 语义）；更新沿用原值，本地文件装的取插件声明值
 * - installUrl：最初的网络安装地址，更新沿用（旧记录没有该字段，其 srcUrl 就是安装地址）
 * - declaredSrcUrl：本次编译读到的声明值（未声明记 null）
 * - lastFetchedUrl：本次取到源码的地址
 */
function sourceMetaOf(
    definition: PluginDefinition,
    fetchUrl: string | undefined,
    existing: PluginMetaRecord | undefined,
    isUpdate: boolean,
): SourceMeta {
    return {
        srcUrl: isUpdate
            ? existing?.srcUrl ?? fetchUrl
            : fetchUrl ?? definition.srcUrl,
        installUrl: isUpdate
            ? existing?.installUrl ?? existing?.srcUrl ?? fetchUrl
            : fetchUrl,
        declaredSrcUrl: firstHttpUrl(definition.srcUrl) ?? null,
        lastFetchedUrl: fetchUrl,
    };
}

/** 去掉值为 undefined 的键：展开覆盖时不把已有字段抹成 undefined */
function withoutUndefined<T extends object>(value: T): Partial<T> {
    return Object.fromEntries(
        Object.entries(value).filter(([, field]) => field !== undefined),
    ) as Partial<T>;
}

function buildRecord(
    file: string,
    hash: string,
    definition: PluginDefinition,
    supportedMethods: string[],
    sourceMeta: SourceMeta,
): PluginMetaRecord {
    return {
        file,
        hash,
        version: definition.version,
        author: definition.author,
        description: definition.description,
        ...withoutUndefined(sourceMeta),
        appVersion: definition.appVersion,
        supportedMethods,
        // raw 存（可含 legacy 'sheet'），在方法调用边界归一化
        defaultSearchType: definition.defaultSearchType,
        supportedSearchTypes: definition.supportedSearchType,
        userVariables: definition.userVariables,
    };
}

/** 执行一遍源码取元数据，不给用户变量；安装、收养、补字段共用 */
async function probePlugin(
    runtime: Pick<RuntimePool, 'probe'>,
    source: string,
) {
    const { meta, supportedMethods } = await runtime.probe(source);
    return {
        definition: meta as unknown as PluginDefinition,
        supportedMethods: [...supportedMethods],
    };
}

/** 源码本身的错；超时、运行时故障不算 */
const isSourceError = (e: unknown): boolean =>
    e instanceof PluginRuntimeError && e.code === 'SOURCE_ERROR';

/** 启动时探测没登记过的文件。只有源码本身的错才算损坏；读不出、超时、运行时故障都留着下次启动再试 */
async function probeStranger(
    runtime: Pick<RuntimePool, 'probe'>,
    store: Pick<PluginSourceStore, 'read'>,
    file: string,
) {
    try {
        const source = await store.read(file);
        const { definition, supportedMethods } = await probePlugin(
            runtime,
            source,
        );
        const { platform } = definition;
        if (isLocalPlatform(platform))
            return { ok: false, isBroken: true } as const;
        const record = buildRecord(
            file,
            CryptoJS.SHA256(source).toString(),
            definition,
            supportedMethods,
            sourceMetaOf(definition, undefined, undefined, false),
        );
        return { ok: true, platform, record } as const;
    } catch (e) {
        return { ok: false, isBroken: isSourceError(e) } as const;
    }
}

export {
    buildRecord,
    firstHttpUrl,
    isSourceError,
    probePlugin,
    probeStranger,
    sourceMetaOf,
    withoutUndefined,
};
export type { SourceMeta };
