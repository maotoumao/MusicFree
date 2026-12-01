import { resolveCover } from './audioTags';

const mockExtract = jest.fn(
    async (_source: string, dest: string) =>
        ({ status: 0, path: dest, mime: 'image/jpeg', byteCount: 1 } as const),
);

jest.mock('@dr.pogodin/react-native-fs', () => ({
    CachesDirectoryPath: '/cache',
    exists: jest.fn(async () => false),
}));
jest.mock('@/native/specs/NativeAudioTags', () => ({
    __esModule: true,
    default: {
        extractPrimaryCover: (source: string, dest: string) =>
            mockExtract(source, dest),
    },
}));

describe('resolveCover 缓存文件名', () => {
    beforeEach(() => mockExtract.mockClear());

    it('不同平台的同一 id 落到不同缓存文件', async () => {
        await resolveCover(JSON.stringify(['a', '1']), '/music/a.mp3');
        await resolveCover(JSON.stringify(['b', '1']), '/music/b.mp3');

        const [first, second] = mockExtract.mock.calls.map(([, dest]) => dest);
        expect(first).not.toBe(second);
    });

    it('键里的路径分隔符不改变落盘位置：文件名是定长 hex', async () => {
        await resolveCover('../../evil/id', '/music/a.mp3');

        const [[, dest]] = mockExtract.mock.calls as [[string, string]];
        expect(dest).toMatch(/^\/cache\/localCover_[0-9a-f]{32}\.jpg$/);
    });
});
