import { readLocalFileLyric } from './localFileLyric';

import type { IMediaMeta } from '@/core/mediaMeta';
import type { IPluginManager } from '@/core/plugin';
import type { MusicItem } from '@/types';

const item = {
    platform: '酷我',
    id: '1',
    title: 't',
    artist: 'a',
} as MusicItem;

function deps(paths: string[], getLyric: jest.Mock) {
    const mediaMeta = {
        getLocalFiles: () => paths.map(path => ({ path })),
    } as unknown as IMediaMeta;
    const pluginManager = {
        getByPlatform: () => ({ methods: { getLyric } }),
    } as unknown as IPluginManager;
    return [mediaMeta, pluginManager] as const;
}

describe('readLocalFileLyric', () => {
    it('插件歌有本机文件：按本地歌读它旁边的歌词', async () => {
        const getLyric = jest.fn(async () => ({ rawLrc: '[00:01.00]你好' }));
        const text = await readLocalFileLyric(
            item,
            ...deps(['/sdcard/Music/歌.mp3'], getLyric),
        );
        expect(text).toEqual({ rawLrc: '[00:01.00]你好' });
        expect(getLyric).toHaveBeenCalledWith(
            expect.objectContaining({
                platform: '本地',
                id: '1',
                url: `file:///sdcard/Music/${encodeURIComponent('歌.mp3')}`,
            }),
        );
    });

    it('0.x 的 file:// 锚点（未编码原始路径）按裸路径重新编码，# 与 % 不被当成 URI 语法', async () => {
        const getLyric = jest.fn(async () => ({ rawLrc: '[00:01.00]x' }));
        await readLocalFileLyric(
            item,
            ...deps(['file:///sdcard/Music/C# 100%.mp3'], getLyric),
        );
        expect(getLyric).toHaveBeenCalledWith(
            expect.objectContaining({
                url: 'file:///sdcard/Music/C%23%20100%25.mp3',
            }),
        );
    });

    it('没有本机文件 / 本地平台 / 读不出 / 读取抛错 → null', async () => {
        const ok = jest.fn(async () => ({ rawLrc: '[00:01.00]x' }));
        expect(await readLocalFileLyric(item, ...deps([], ok))).toBeNull();
        expect(
            await readLocalFileLyric(
                { ...item, platform: '本地' },
                ...deps(['/a.mp3'], ok),
            ),
        ).toBeNull();
        const empty = jest.fn(async () => null);
        expect(
            await readLocalFileLyric(item, ...deps(['/a.mp3'], empty)),
        ).toBeNull();
        const boom = jest.fn(async () => {
            throw new Error('gone');
        });
        expect(
            await readLocalFileLyric(item, ...deps(['/a.mp3'], boom)),
        ).toBeNull();
    });
});
