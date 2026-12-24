/** 插件的网络出口：fetch、XMLHttpRequest、axios adapter 都交给宿主执行 */
import { createAxiosAdapter } from './axiosAdapter';
import { createFetch } from './fetch';
import { createXhrKit } from './xhr';

import type { AxiosBridge, BridgeAdapter } from './axiosAdapter';
import type { SendRequest } from './client';
import type { XhrClass } from './xhr';

/** 按归属绑定的一套网络 API：每个插件实例一套，坑位级全局一套 */
interface Net {
    fetch: ReturnType<typeof createFetch>;
    XMLHttpRequest: XhrClass;
    createAxiosAdapter(bridge: AxiosBridge): BridgeAdapter;
}

function createNet(send: SendRequest): Net {
    const xhr = createXhrKit(send);
    const fetch = createFetch(send);
    return {
        fetch,
        XMLHttpRequest: xhr.XMLHttpRequest,
        createAxiosAdapter: bridge =>
            createAxiosAdapter(bridge, { createXhr: xhr.createXhr, fetch }),
    };
}

export { createAxiosBridge } from './axiosAdapter';
export { createNetClient } from './client';
export { Headers, Request, Response } from './fetch';
export { createNet };
export type { AxiosBridge, BridgeAdapter, Net };
