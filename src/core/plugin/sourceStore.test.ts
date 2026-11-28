import { readDir, readFile, unlink } from '@dr.pogodin/react-native-fs';

import { PluginSourceStore } from './sourceStore';

jest.mock('@dr.pogodin/react-native-fs', () => ({
    exists: jest.fn(() => Promise.resolve(true)),
    mkdir: jest.fn(),
    readDir: jest.fn(),
    readFile: jest.fn(() => Promise.resolve('src')),
    unlink: jest.fn(() => Promise.resolve()),
    writeFile: jest.fn(),
}));
jest.mock('@/infra/paths', () => ({ basePath: '/base' }));

describe('PluginSourceStore 文件名边界', () => {
    const store = new PluginSourceStore();

    it.each(['a'.repeat(64) + '.js', 'V1StGXR8_Z5jdHi6B-myT.js'])(
        '合规文件名 %s 照常读删',
        async file => {
            await expect(store.read(file)).resolves.toBe('src');
            await expect(store.remove(file)).resolves.toBeUndefined();
            expect(readFile).toHaveBeenCalledWith(
                `/base/plugins/${file}`,
                'utf8',
            );
            expect(unlink).toHaveBeenCalledWith(`/base/plugins/${file}`);
        },
    );

    it.each(['../mmkv/x.js', 'a/b.js', '.js', 'a.txt', 'a.b.js'])(
        '不合规文件名 %s 读删都被拒，不触达文件系统',
        async file => {
            jest.mocked(readFile).mockClear();
            jest.mocked(unlink).mockClear();
            await expect(store.read(file)).rejects.toThrow();
            await expect(store.remove(file)).rejects.toThrow();
            expect(readFile).not.toHaveBeenCalled();
            expect(unlink).not.toHaveBeenCalled();
        },
    );

    it('列目录只返回合规的源码文件', async () => {
        jest.mocked(readDir).mockResolvedValue([
            { name: 'ok.js', isFile: () => true },
            { name: 'bad.name.js', isFile: () => true },
            { name: 'dir.js', isFile: () => false },
        ] as never);
        await expect(store.list()).resolves.toEqual(['ok.js']);
    });
});
