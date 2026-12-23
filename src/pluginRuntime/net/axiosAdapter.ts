/**
 * 插件 axios 的 adapter：直接用 axios 自带的 XHR adapter，只把底下的 XMLHttpRequest 换成桥接版
 * 请求整形、认证、取消、validateStatus、错误都跑 axios 原代码，与原来在 React Native 上一致
 */
import type { XhrClass } from './xhr';
import type {
    AxiosAdapter,
    AxiosError,
    AxiosResponse,
    AxiosStatic,
} from 'axios';

interface AxiosBridge {
    axios: AxiosStatic;
    /** 让 axios 在 run 执行期间用 create 造 XHR；XHR adapter 同步就会造好 */
    withXhr<T>(create: () => InstanceType<XhrClass>, run: () => T): T;
}

/**
 * axios 整个运行时只求值一次、各插件共用；create 时把 XMLHttpRequest 换成转手的构造函数
 * 插件自己指定 adapter: 'xhr' 时不经过下面的 adapter，落到坑位级全局的那个
 */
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

function createAxiosAdapter(bridge: AxiosBridge, Xhr: XhrClass): AxiosAdapter {
    return async config => {
        let xhr: InstanceType<XhrClass> | undefined;
        const { maxRedirects, maxContentLength, family } = config;
        const adapter = bridge.axios.getAdapter('xhr');
        try {
            const response = await bridge.withXhr(
                () =>
                    (xhr = new Xhr({
                        kind: 'axios',
                        maxRedirects,
                        // axios 默认 -1 表示不限，上限由宿主定
                        maxContentLength:
                            maxContentLength! > 0
                                ? maxContentLength
                                : undefined,
                        family: family as number | undefined,
                    })),
                () => adapter(config),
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
}

export { createAxiosAdapter, createAxiosBridge };
export type { AxiosBridge };
