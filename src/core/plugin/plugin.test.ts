import { PluginImpl } from './plugin';
import { compile } from './sandbox';

import type { PluginMetaRecord } from './types';

jest.mock('./sandbox', () => ({
    compile: jest.fn(),
    createSandboxEnv: jest.fn(() => ({})),
}));

const mockCompile = jest.mocked(compile);

const meta: PluginMetaRecord = {
    file: 'a.js',
    hash: 'h',
    supportedMethods: [],
};

function makePlugin(readSource: () => Promise<string>): PluginImpl {
    return new PluginImpl('p', meta, {
        readSource,
        getUserVariables: () => ({}),
        getLocale: () => 'zh-CN',
    });
}

beforeEach(() => {
    mockCompile.mockReset();
    mockCompile.mockReturnValue({
        definition: { platform: 'p' },
        supportedMethods: [],
    } as never);
});

describe('PluginImpl.load', () => {
    it('读源失败标为 sourceUnavailable，且下次调用会重试', async () => {
        const readSource = jest
            .fn<Promise<string>, []>()
            .mockRejectedValueOnce(new Error('EIO'))
            .mockResolvedValueOnce('source');
        const plugin = makePlugin(readSource);

        await expect(plugin.load()).rejects.toThrow('EIO');
        expect(plugin.state).toBe('error');
        expect(plugin.errorReason).toBe('sourceUnavailable');

        await expect(plugin.load()).resolves.toBeUndefined();
        expect(plugin.state).toBe('ready');
        expect(plugin.errorReason).toBeUndefined();
        expect(readSource).toHaveBeenCalledTimes(2);
    });

    it('编译失败标为 parseError，同一份源码不反复编译', async () => {
        mockCompile.mockImplementation(() => {
            throw new SyntaxError('bad');
        });
        const readSource = jest.fn(() => Promise.resolve('source'));
        const plugin = makePlugin(readSource);

        await expect(plugin.load()).rejects.toThrow('bad');
        await expect(plugin.load()).rejects.toThrow('bad');
        expect(plugin.errorReason).toBe('parseError');
        expect(mockCompile).toHaveBeenCalledTimes(1);
    });
});
