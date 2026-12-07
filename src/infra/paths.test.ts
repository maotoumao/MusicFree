/** basePath 选目录：外部私有目录能写 MMKV 才用，否则退到内部文件目录（#740） */

const EXTERNAL = '/storage/emulated/0/Android/data/app/files';
const DOCUMENT = '/data/user/0/app/files';

function loadBasePath(options: {
    os?: string;
    external?: string | null;
    setFails?: boolean;
}): { basePath: string; createMMKV: jest.Mock; set: jest.Mock } {
    const set = jest.fn(() => {
        if (options.setFails) {
            throw new Error('MMKV.set(...): Failed to set value for key "ok"!');
        }
    });
    const createMMKV = jest.fn(() => ({ set }));
    let basePath = '';
    jest.isolateModules(() => {
        jest.doMock('@dr.pogodin/react-native-fs', () => ({
            DocumentDirectoryPath: DOCUMENT,
            ExternalDirectoryPath: options.external,
        }));
        jest.doMock('react-native-mmkv', () => ({ createMMKV }));
        jest.doMock('@/infra/device', () => ({ os: options.os ?? 'android' }));
        ({ basePath } = require('./paths'));
    });
    return { basePath, createMMKV, set };
}

describe('basePath', () => {
    it('外部私有目录可写时沿用它（与 0.x 同路径）', () => {
        const { basePath, createMMKV, set } = loadBasePath({
            external: EXTERNAL,
        });
        expect(basePath).toBe(EXTERNAL);
        // 空键会被原生 MMKV 拒绝，可写的设备也会误退到内部目录
        expect(set).toHaveBeenCalledWith('ok', true);
        expect(createMMKV).toHaveBeenCalledWith({
            id: 'App.storageProbe',
            path: `${EXTERNAL}/mmkv`,
        });
    });

    it('外部目录写不进 MMKV 时退到内部文件目录', () => {
        expect(
            loadBasePath({ external: EXTERNAL, setFails: true }).basePath,
        ).toBe(DOCUMENT);
    });

    it('外部目录不可用（为 null）时退到内部文件目录，不建探针', () => {
        const { basePath, createMMKV } = loadBasePath({ external: null });
        expect(basePath).toBe(DOCUMENT);
        expect(createMMKV).not.toHaveBeenCalled();
    });

    it('iOS 走文档目录，不建探针', () => {
        const { basePath, createMMKV } = loadBasePath({
            os: 'ios',
            external: EXTERNAL,
        });
        expect(basePath).toBe(DOCUMENT);
        expect(createMMKV).not.toHaveBeenCalled();
    });
});
