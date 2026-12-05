import { exists, readFile, unlink } from '@dr.pogodin/react-native-fs';
import CryptoJS from 'crypto-js';

import {
    readLegacyUploadedLyric,
    removeLegacyUploadedLyric,
} from './legacyUploadedLyric';

jest.mock('@dr.pogodin/react-native-fs', () => ({
    exists: jest.fn(),
    readFile: jest.fn(),
    unlink: jest.fn(),
}));
jest.mock('@/infra/paths', () => ({ basePath: '/base' }));

const files = new Map<string, string>();
jest.mocked(exists).mockImplementation(async path => files.has(path));
jest.mocked(readFile).mockImplementation(async path => files.get(path) ?? '');

const ref = { platform: '酷我', id: '42' };
const dir = `/base/local_lrc/${CryptoJS.MD5('酷我').toString()}/${CryptoJS.MD5(
    '42',
).toString()}`;

beforeEach(() => files.clear());

describe('readLegacyUploadedLyric', () => {
    it('读 0.x 上传的歌词与译文', async () => {
        files.set(`${dir}.lrc`, '[00:01.00]原文');
        files.set(`${dir}.tran.lrc`, '[00:01.00]译文');
        expect(await readLegacyUploadedLyric(ref)).toEqual({
            rawLrc: '[00:01.00]原文',
            translation: '[00:01.00]译文',
        });
    });

    it('只有原文', async () => {
        files.set(`${dir}.lrc`, '[00:01.00]原文');
        expect(await readLegacyUploadedLyric(ref)).toEqual({
            rawLrc: '[00:01.00]原文',
        });
    });

    it('没上传过 / 文件解析不出行 → null', async () => {
        expect(await readLegacyUploadedLyric(ref)).toBeNull();
        files.set(`${dir}.lrc`, '   ');
        expect(await readLegacyUploadedLyric(ref)).toBeNull();
    });
});

describe('removeLegacyUploadedLyric', () => {
    it('删掉原文与译文，文件不在也不抛', async () => {
        jest.mocked(unlink).mockImplementation(async path => {
            if (!files.delete(path)) {
                throw new Error('ENOENT');
            }
        });
        files.set(`${dir}.lrc`, '[00:01.00]原文');
        await expect(removeLegacyUploadedLyric(ref)).resolves.toBeUndefined();
        expect(files.size).toBe(0);
        expect(jest.mocked(unlink).mock.calls.map(([p]) => p)).toEqual([
            `${dir}.lrc`,
            `${dir}.tran.lrc`,
        ]);
    });
});
