/** 插件实例的网络出口：axios adapter、fetch、XHR 都交给宿主执行 */
import type { AxiosAdapter } from 'axios';

interface InstanceNet {
    adapter: AxiosAdapter;
    fetch: typeof fetch;
    XMLHttpRequest: unknown;
    Headers: unknown;
    Request: unknown;
    Response: unknown;
}

/** 网络桥接入之前的占位：形状齐全，一调用就报错 */
function createNet(): InstanceNet {
    const unavailable = () =>
        Promise.reject(new TypeError('Network request failed'));
    class Unavailable {
        constructor() {
            throw new TypeError('Network request failed');
        }
    }
    return {
        adapter: unavailable,
        fetch: unavailable,
        XMLHttpRequest: Unavailable,
        Headers: Unavailable,
        Request: Unavailable,
        Response: Unavailable,
    };
}

export { createNet };
export type { InstanceNet };
