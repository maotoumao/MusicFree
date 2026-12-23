/**
 * 插件 axios 实例：每个插件一个，改 defaults / 拦截器不会串到别的插件
 * 拦截器、transform、validateStatus、settle 都照 axios 原样跑，只把 adapter 换成交给宿主执行的那个
 */
import type { BridgeAdapter } from './net';
import type {
    AxiosStatic,
    CreateAxiosDefaults,
    InternalAxiosRequestConfig,
} from 'axios';

/** 默认超时：0.x 起就是 2 s，宿主各调用点的总时限按它定 */
const DEFAULT_TIMEOUT_MS = 2000;

function createPluginAxios(
    base: AxiosStatic,
    adapter: BridgeAdapter,
): AxiosStatic {
    const prepare = (config: InternalAxiosRequestConfig) => {
        // 插件的拦截器常把 headers 换成普通对象
        config.headers = base.AxiosHeaders.from(config.headers);
        // 手写了 Cookie 又没指定时不用 jar；自定义 adapter 也看得到
        const cookie = config.headers.get('cookie');
        if (config.withCredentials === undefined && (cookie ?? false) !== false)
            config.withCredentials = false;
        config.adapter = adapter.resolve(config.adapter);
        return config;
    };
    const decorate = (instance: AxiosStatic): AxiosStatic => {
        // 占住 0 号：手机上插件首个 use() 一直返回 1，写 if (id) 的插件靠它
        // 请求拦截器后注册的先跑，0 号最后，插件改过的配置都看得到
        instance.interceptors.request.use(prepare);
        instance.interceptors.response.use(null);
        // 子实例以本实例当前的 defaults 为底（插件常先改 defaults 再 create）；拦截器照 axios 语义不继承
        const create = instance.create.bind(instance);
        instance.create = (config?: CreateAxiosDefaults) =>
            decorate(create(config) as AxiosStatic);
        // 静态成员：AxiosError、CancelToken、isCancel……
        const target = instance as unknown as Record<string, unknown>;
        for (const key of Object.keys(base))
            if (!(key in target))
                target[key] = (base as unknown as Record<string, unknown>)[key];
        target.default = instance;
        return instance;
    };
    return decorate(
        base.create({
            adapter: adapter.xhr,
            timeout: DEFAULT_TIMEOUT_MS,
        }) as AxiosStatic,
    );
}

export { createPluginAxios };
