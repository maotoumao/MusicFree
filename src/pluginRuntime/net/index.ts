/** 插件的网络出口：fetch、XMLHttpRequest、axios adapter 都交给宿主执行 */
import { createAxiosAdapter } from './axiosAdapter';
import { createFetch } from './fetch';
import { createXMLHttpRequest } from './xhr';

import type { AxiosBridge } from './axiosAdapter';
import type { SendRequest } from './client';
import type { XhrClass } from './xhr';
import type { AxiosAdapter } from 'axios';

/** 按归属绑定的一套网络 API：每个插件实例一套，坑位级全局一套 */
interface Net {
    fetch: ReturnType<typeof createFetch>;
    XMLHttpRequest: XhrClass;
    createAxiosAdapter(bridge: AxiosBridge): AxiosAdapter;
}

function createNet(send: SendRequest): Net {
    const XMLHttpRequest = createXMLHttpRequest(send);
    return {
        fetch: createFetch(send),
        XMLHttpRequest,
        createAxiosAdapter: bridge =>
            createAxiosAdapter(bridge, XMLHttpRequest),
    };
}

export { createAxiosBridge } from './axiosAdapter';
export { createNetClient } from './client';
export { Headers, Request, Response } from './fetch';
export { createNet };
export type { AxiosBridge, Net };
