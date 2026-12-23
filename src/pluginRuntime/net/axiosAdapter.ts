/**
 * 插件 axios 的 adapter：直接用 axios 自带的 XHR adapter，只把底下的 XMLHttpRequest 换成桥接版
 * 请求整形、认证、取消、validateStatus、错误都跑 axios 原代码，与原来在 React Native 上一致
 */
import type { XhrClass, XhrKit } from './xhr';
import type {
    AxiosAdapter,
    AxiosError,
    AxiosResponse,
    AxiosStatic,
    CreateAxiosDefaults,
    InternalAxiosRequestConfig,
} from 'axios';

interface AxiosBridge {
    axios: AxiosStatic;
    /** 让 axios 在 run 执行期间用 create 造 XHR；XHR adapter 同步就会造好 */
    withXhr<T>(create: () => InstanceType<XhrClass>, run: () => T): T;
}

type AdapterOption = CreateAxiosDefaults['adapter'];

interface BridgeAdapter {
    /** 插件 axios 默认用的 adapter */
    xhr: AxiosAdapter;
    /** 把插件写的 'xhr' / 'fetch' 换成桥接版，自定义函数等其余写法不动 */
    resolve(option: AdapterOption): AdapterOption;
}

interface Transport {
    createXhr: XhrKit['createXhr'];
    fetch: unknown;
}

/** axios 整个运行时只求值一次、各插件共用；create 时把 XMLHttpRequest 换成转手的构造函数 */
function createAxiosBridge(
    load: (XMLHttpRequest: unknown) => AxiosStatic,
): AxiosBridge {
    let createXhr = () => new XMLHttpRequest() as object;
    function CurrentXhr() {
        return createXhr();
    }
    return {
        axios: load(CurrentXhr),
        withXhr(create, run) {
            const outer = createXhr;
            createXhr = create;
            try {
                return run();
            } finally {
                createXhr = outer;
            }
        },
    };
}

/** 安卓一直提供的写法：全部 set-cookie 连成一串，放在单元素数组里 */
function addJoinedCookies(response: AxiosResponse | undefined) {
    const cookies: unknown = response?.headers['set-cookie'];
    if (Array.isArray(cookies))
        response!.headers['x-set-cookie'] = [cookies.join(', ')];
}

/** axios 用负数表示不限；Infinity 传不过 JSON，也当不限 */
const toCount = (value: unknown) =>
    typeof value === 'number' && value >= 0 && value < Infinity
        ? value
        : undefined;

/**
 * axios 在 XHR 事件回调里调 validateStatus，它抛错会被事件派发吞掉，请求就再也没有结果
 * 这里先接住，等 axios 自己收尾后再抛出来
 */
async function runGuarded(
    config: InternalAxiosRequestConfig,
    run: () => Promise<AxiosResponse>,
): Promise<AxiosResponse> {
    const { validateStatus } = config;
    if (!validateStatus) return run();
    let thrown: { error: unknown } | undefined;
    config.validateStatus = status => {
        try {
            return validateStatus(status);
        } catch (error) {
            thrown = { error };
            return true;
        }
    };
    try {
        const response = await run();
        if (thrown) throw thrown.error;
        return response;
    } finally {
        config.validateStatus = validateStatus;
    }
}

function createAxiosAdapter(
    bridge: AxiosBridge,
    { createXhr, fetch }: Transport,
): BridgeAdapter {
    const viaFetch: AxiosAdapter = config => {
        // 插件没自带 fetch 时用它自己那份，归属才对
        const env = { fetch, ...config.env };
        const own = { ...config, env } as InternalAxiosRequestConfig;
        const getAdapter = bridge.axios.getAdapter as (
            name: string,
            config: InternalAxiosRequestConfig,
        ) => AxiosAdapter;
        return getAdapter('fetch', own)(config);
    };
    const viaXhr: AxiosAdapter = async config => {
        let xhr: InstanceType<XhrClass> | undefined;
        const { maxRedirects, maxContentLength, family } = config;
        const adapter = bridge.axios.getAdapter('xhr');
        try {
            const response = await runGuarded(config, () =>
                bridge.withXhr(
                    () =>
                        (xhr = createXhr({
                            kind: 'axios',
                            maxRedirects: toCount(maxRedirects),
                            maxContentLength: toCount(maxContentLength),
                            family:
                                family === 4 || family === 6
                                    ? family
                                    : undefined,
                        })),
                    () => adapter(config),
                ),
            );
            addJoinedCookies(response);
            return response;
        } catch (e) {
            const error = e as AxiosError;
            addJoinedCookies(error?.response);
            // XHR adapter 把失败一律记成 ERR_NETWORK，换回宿主给的
            if (xhr?.failure && error?.request === xhr) {
                error.code = xhr.failure.code;
                if (xhr.failure.cause)
                    error.cause = new Error(xhr.failure.cause);
            }
            throw e;
        }
    };

    const resolveOne = (option: unknown) => {
        if (typeof option !== 'string') return option;
        const name = option.toLowerCase();
        if (name === 'xhr') return viaXhr;
        return name === 'fetch' ? viaFetch : option;
    };
    return {
        xhr: viaXhr,
        resolve: option =>
            (Array.isArray(option)
                ? option.map(resolveOne)
                : resolveOne(option)) as AdapterOption,
    };
}

export { createAxiosAdapter, createAxiosBridge };
export type { AxiosBridge, BridgeAdapter };
