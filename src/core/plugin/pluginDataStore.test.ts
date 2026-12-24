import { pluginDataStore } from './pluginDataStore';

const mockFiles = new Map<string, Map<string, string>>();
let mockBroken = false;
jest.mock('react-native-mmkv', () => ({
    createMMKV: ({ id }: { id: string }) => {
        const items = new Map<string, string>();
        mockFiles.set(id, items);
        return {
            getAllKeys: () => [...items.keys()],
            getString: (key: string) => {
                if (mockBroken) throw new Error('读不出来');
                return items.get(key);
            },
            set: (key: string, value: string) => {
                // 与真的 MMKV 一样
                if (!key || mockBroken) throw new Error('空键或空间不足');
                items.set(key, value);
            },
            remove: (key: string) => items.delete(key),
            clearAll: () => items.clear(),
        };
    },
}));
jest.mock('@dr.pogodin/react-native-fs', () => ({}));
jest.mock('@/infra/paths', () => ({ basePath: '/test' }));

test('按插件分开存，platform 里的路径字符进不了文件名；清空只影响自己', () => {
    pluginDataStore.set('../a', 'k', '值\ud800');
    pluginDataStore.set('../a', 'x', '1');
    pluginDataStore.remove('../a', 'x');
    pluginDataStore.set('b', '__proto__', '2');
    expect([...mockFiles.keys()]).toEqual([
        expect.stringMatching(/^PluginStorage\.[0-9a-f]{64}$/),
        expect.stringMatching(/^PluginStorage\.[0-9a-f]{64}$/),
    ]);
    expect(pluginDataStore.read('../a')).toEqual({ k: '值\ud800' });
    expect(Object.entries(pluginDataStore.read('b'))).toEqual([
        ['__proto__', '2'],
    ]);
    pluginDataStore.clear('../a');
    expect(pluginDataStore.read('../a')).toEqual({});
    expect(Object.keys(pluginDataStore.read('b'))).toHaveLength(1);
});

test('落盘格式固定，空键也能存', () => {
    pluginDataStore.set('d', '', 'x');
    const id = `PluginStorage.18ac3e7343f016890c510e93f935261169d9e3f565436429830faf0934f4f8e4`;
    expect([...mockFiles.get(id)!]).toEqual([['""', '"x"']]);
    expect(pluginDataStore.read('d')).toEqual({ '': 'x' });
});

test('写盘出错不往外抛；读不出来要抛，不能当成空的', () => {
    const error = jest.spyOn(console, 'error').mockImplementation();
    pluginDataStore.set('c', 'k', '1');
    mockBroken = true;
    pluginDataStore.set('c', 'k', '2');
    expect(error).toHaveBeenCalledTimes(1);
    expect(() => pluginDataStore.read('c')).toThrow();
    mockBroken = false;
    expect(pluginDataStore.read('c')).toEqual({ k: '1' });
    // 有这一项但内容坏了，也算读不出来
    [...mockFiles.values()].at(-1)!.set('"bad"', '{');
    expect(() => pluginDataStore.read('c')).toThrow();
});
