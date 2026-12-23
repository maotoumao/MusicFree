/** 插件看到的 env 与 process（包装参数） */
import type { StringMap } from './protocol';

interface HostInfo {
    appVersion: string;
    os: string;
    lang: string;
    capabilities: Record<string, unknown>;
}

interface EnvControl {
    env: Record<string, unknown>;
    setVars(vars: StringMap): void;
}

/** host 是运行时共用的一份，语言变化时宿主改它，各插件下次读到新值 */
function createEnv(host: HostInfo, initialVars: StringMap): EnvControl {
    let vars = initialVars;
    let langOverride: { value: unknown } | undefined;
    const env = Object.defineProperties({} as Record<string, unknown>, {
        getUserVariables: {
            value: () => vars,
            writable: true,
            enumerable: true,
        },
        userVariables: { get: () => vars, enumerable: true },
        appVersion: {
            value: host.appVersion,
            writable: true,
            enumerable: true,
        },
        os: { value: host.os, writable: true, enumerable: true },
        // 插件可以自己赋值（0.x 起是可写属性）；没赋过值时跟随界面语言
        lang: {
            get: () => (langOverride ? langOverride.value : host.lang),
            set: (value: unknown) => {
                langOverride = { value };
            },
            enumerable: true,
        },
        // setter 留成空操作：严格模式下 `env.capabilities = env.capabilities || {}` 不该抛错
        capabilities: {
            get: () => host.capabilities,
            set: () => undefined,
            enumerable: true,
        },
    });
    return {
        env,
        setVars: next => {
            vars = next;
        },
    };
}

export { createEnv };
export type { EnvControl, HostInfo };
