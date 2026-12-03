import axios, { AxiosHeaders, type InternalAxiosRequestConfig } from 'axios';

jest.mock('cheerio', () => ({}));
jest.mock('webdav', () => ({}));
jest.mock('@/infra/device', () => ({
    appVersion: '1.0.0-test',
    os: 'android',
}));

import { compile, createSandboxEnv } from './sandbox';

describe('插件 axios.create 继承本实例 defaults', () => {
    const captured: InternalAxiosRequestConfig[] = [];

    beforeEach(() => {
        captured.length = 0;
        jest.spyOn(axios, 'getAdapter').mockImplementation(
            () => async (config: InternalAxiosRequestConfig) => {
                captured.push(config);
                return {
                    data: { ok: true },
                    status: 200,
                    statusText: 'OK',
                    headers: new AxiosHeaders({
                        'set-cookie': ['a=1,b=2'],
                    }),
                    config,
                };
            },
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('axios.create() 以插件自己实例改过的 defaults 为底，create 传入的配置优先', async () => {
        const { definition } = compile(
            `
            const axios = require('axios');
            axios.defaults.headers.common['User-Agent'] = 'plugin-ua';
            axios.defaults.headers.common['X-Keep'] = 'keep';
            axios.defaults.timeout = 9000;
            const client = axios.create({
                baseURL: 'https://example.com',
                headers: { 'X-Keep': 'override' },
            });
            const grandChild = client.create();
            module.exports = {
                platform: 'test-create-defaults',
                async getTopLists() {
                    await client.get('/child');
                    await grandChild.get('/grand');
                    return [];
                },
            };
            `,
            createSandboxEnv(() => ({})),
        );

        await definition.getTopLists!();

        expect(captured).toHaveLength(2);
        const [child, grand] = captured;
        expect(child?.headers.get('User-Agent')).toBe('plugin-ua');
        expect(child?.headers.get('X-Keep')).toBe('override');
        expect(child?.timeout).toBe(9000);
        // 孙实例继承子实例（baseURL / 覆盖过的头），而不是退回全局 axios
        expect(grand?.baseURL).toBe('https://example.com');
        expect(grand?.headers.get('X-Keep')).toBe('override');
    });

    it('axios.create()：主实例删掉的默认头在子实例里仍是删掉的；子实例改 defaults 不回流主实例', async () => {
        const { definition } = compile(
            `
            const axios = require('axios');
            delete axios.defaults.headers.common['Accept'];
            const client = axios.create();
            client.defaults.headers.common['X-Child'] = '1';
            module.exports = {
                platform: 'test-create-delete',
                async getTopLists() {
                    await client.get('https://example.com/child');
                    await axios.get('https://example.com/parent');
                    return [];
                },
            };
            `,
            createSandboxEnv(() => ({})),
        );

        await definition.getTopLists!();

        expect(captured).toHaveLength(2);
        const [child, parent] = captured;
        expect(child?.headers.get('Accept')).toBeUndefined();
        expect(child?.headers.get('X-Child')).toBe('1');
        expect(parent?.headers.get('X-Child')).toBeUndefined();
    });

    it('axios.create()：继承插件给主实例换上的 adapter，Cookie 策略照样生效', async () => {
        const getAdapterSpy = jest.mocked(axios.getAdapter);
        const { definition } = compile(
            `
            const axios = require('axios');
            const ownAdapter = async config => ({
                data: 'own', status: 200, statusText: 'OK', headers: {}, config,
            });
            axios.defaults.adapter = ownAdapter;
            const client = axios.create();
            module.exports = {
                platform: 'test-create-adapter',
                ownAdapter,
                async getTopLists() {
                    await client.get('https://example.com/own', {
                        headers: { Cookie: 'k=v' },
                    });
                    return [];
                },
            };
            `,
            createSandboxEnv(() => ({})),
        );

        await definition.getTopLists!();

        // 测试里 getAdapter 被换成了捕获器：这里只核对子实例把哪个 adapter 交给了解析
        const { ownAdapter } = definition as unknown as { ownAdapter: unknown };
        expect(getAdapterSpy).toHaveBeenLastCalledWith(
            ownAdapter,
            expect.objectContaining({ url: 'https://example.com/own' }),
        );
        expect(captured).toHaveLength(1);
        expect(captured[0]?.withCredentials).toBe(false);
    });
});
