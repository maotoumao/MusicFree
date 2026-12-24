/**
 * @jest-environment node
 *
 * 从插件实体到插件源码走完整条路：只有原生模块是假的（前导跑在 Node 的 vm 里），
 * 运行时池、消息编解码、前导、返回值标准化都是真的
 */
import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import vm from 'vm';

import { RuntimePool } from '@/pluginRuntime/host/runtimePool';

import { PluginImpl } from './plugin';

import type { PluginMetaRecord, PluginMethods } from './types';
import type { MusicItem } from '@/types';

type OnMessage = (
    rt: number,
    pid: number,
    igen: number,
    json: string,
    binary?: ArrayBuffer,
) => void;

const mockHost = {
    prelude: '',
    broken: false,
    rts: new Map<number, (json: string) => void>(),
    onMessage: (() => undefined) as OnMessage,
};

jest.mock('@/native/specs/pluginRuntime', () => ({
    __esModule: true,
    default: {
        setListener: (onMessage: OnMessage) => {
            mockHost.onMessage = onMessage;
        },
        open: (rt: number) => mockOpen(rt),
        post: (rt: number, _pid: number, _igen: number, json: string) =>
            // 真的桥也是异步送达
            setImmediate(() => mockHost.rts.get(rt)?.(json)),
        close: (rt: number) => mockHost.rts.delete(rt),
        grantNetwork: () => undefined,
        revokeNetwork: () => undefined,
        clearCookies: () => undefined,
        heapBytes: () => 0,
    },
}));

function mockOpen(rt: number) {
    if (mockHost.broken) throw new Error('打不开');
    const send = (
        pid: number,
        igen: number,
        json: string,
        binary?: ArrayBuffer,
    ) => setImmediate(() => mockHost.onMessage(rt, pid, igen, json, binary));
    const context = vm.createContext({
        TextDecoder,
        TextEncoder,
        atob,
        btoa,
        queueMicrotask,
        __mfNative: {
            send,
            sendNetwork: () => undefined,
            setTimer: () => undefined,
            clearTimer: () => undefined,
            fillRandom: () => undefined,
            nowMs: () => 0,
        },
    });
    vm.runInContext(mockHost.prelude, context);
    const api = context.__mfPreludeExport;
    mockHost.rts.set(rt, json => api.onMessage(json));
}

beforeAll(() => {
    const dir = mkdtempSync(join(tmpdir(), 'plugin-integration-'));
    const root = join(__dirname, '../../..');
    execFileSync(
        'node',
        [join(root, 'scripts/build-plugin-runtime.mjs'), 'hermes'],
        { env: { ...process.env, PLUGIN_RUNTIME_OUT: dir } },
    );
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockHost.prelude = readFileSync(
        join(dir, 'hermes/pluginRuntime.js'),
        'utf8',
    );
}, 60000);

function setup() {
    const { pluginRuntime } =
        require('@/native/pluginRuntime') as typeof import('@/native/pluginRuntime');
    mockHost.rts.clear();
    mockHost.broken = false;
    const pool = new RuntimePool({
        bridge: pluginRuntime!,
        store: {
            read: () => ({}),
            set: () => undefined,
            remove: () => undefined,
            clear: () => undefined,
        } as never,
        getHostInfo: () => ({
            appVersion: '1.1.0',
            os: 'android',
            lang: 'zh-CN',
            capabilities: { structuredLyric: true },
            verbose: false,
        }),
        getPlayingPlatform: () => undefined,
        onLog: () => undefined,
    });
    const install = (platform: string, body: string) =>
        new PluginImpl(
            platform,
            {
                file: `${platform}.js`,
                hash: platform,
                supportedMethods: [],
            } as unknown as PluginMetaRecord,
            {
                runtime: pool,
                readSource: async () =>
                    `module.exports = { platform: '${platform}', ${body} }`,
                getUserVariables: () => ({ token: 't' }),
            },
        );
    return { pool, install };
}

const song = { id: '1', platform: 'a', title: 'x' } as MusicItem;

/** 少写、多写都过不了类型检查 */
const ALL_METHODS: Record<keyof PluginMethods, true> = {
    search: true,
    getMediaSource: true,
    getMusicInfo: true,
    getLyric: true,
    getAlbumInfo: true,
    getArtistWorks: true,
    getPlaylistInfo: true,
    getTopLists: true,
    getTopListDetail: true,
    getRecommendPlaylistTags: true,
    getRecommendPlaylistsByTag: true,
    getMusicComments: true,
    importMusicItem: true,
    importPlaylist: true,
};

test('App 会调用的方法，运行时都认得', async () => {
    const { pool, install } = setup();
    const names = Object.keys(ALL_METHODS);
    install('a', names.map(name => `${name}(){}`).join());
    const { supportedMethods } = await pool.load('a', 'a');
    expect([...supportedMethods].sort()).toEqual(names.sort());
});

test('结果按各自的调用返回，后发先回也不串', async () => {
    const { install } = setup();
    const plugin = install(
        'a',
        `search(q) {
            return new Promise(done => {
                const reply = () => done({ isEnd: true, data: [{ id: 7, title: q + env.getUserVariables().token }] });
                if (q === 'first') this.reply = reply;
                else { reply(); Promise.resolve().then(() => Promise.resolve()).then(this.reply); }
            });
        }`,
    );
    const order: string[] = [];
    const search = async (query: string) => {
        const { data } = await plugin.methods.search(query, 1, 'music');
        order.push(query);
        return data;
    };
    const [first, second] = await Promise.all([
        search('first'),
        search('second'),
    ]);
    expect(order).toEqual(['second', 'first']);
    expect(first).toMatchObject([{ id: '7', platform: 'a', title: 'firstt' }]);
    expect(second).toMatchObject([
        { id: '7', platform: 'a', title: 'secondt' },
    ]);
});

test('返回几兆的二进制：这次调用失败，插件照常可用', async () => {
    const { install } = setup();
    const plugin = install(
        'a',
        `getMusicInfo(item) {
            return item.id === '1' ? new Uint8Array(3e6) : { artwork: 'ok' };
        }`,
    );
    await expect(plugin.methods.getMusicInfo(song)).rejects.toMatchObject({
        code: 'RESULT_INVALID',
    });
    await expect(
        plugin.methods.getMusicInfo({ ...song, id: '2' }),
    ).resolves.toMatchObject({ artwork: 'ok' });
});

test('运行时建不起来时调用失败，好了之后同一个插件能用', async () => {
    const { install } = setup();
    const plugin = install('a', `getMusicInfo: () => ({ artwork: 'ok' })`);
    mockHost.broken = true;
    await expect(plugin.methods.getMusicInfo(song)).rejects.toMatchObject({
        code: 'RUNTIME_FAULT',
    });
    expect(plugin.state).toBe('error');
    mockHost.broken = false;
    await expect(plugin.methods.getMusicInfo(song)).resolves.toMatchObject({
        artwork: 'ok',
    });
    expect(plugin.state).toBe('ready');
});
