import {
    localAnchorToUri,
    mediaHash,
    mediaKey,
    parseMediaKey,
    pickSimilarMusic,
    similarSearchTitle,
} from './media';

import type { MediaRef, MusicItem } from '@/types';

describe('mediaHash', () => {
    /**
     * 摘要是自定义歌词等不可再生文件的文件名，属冻结的持久化契约
     * 这条断言就是防线：改 SHA 算法或改 mediaKey 编码都会让它失败，
     * 提醒改动者存量文件会全部失联、且被孤儿清理删掉
     */
    it('固定 ref 的摘要被锁定，改了要先写迁移', () => {
        const ref: MediaRef = { platform: 'demo', id: '1' };

        expect(mediaKey(ref)).toBe('["demo","1"]');
        expect(mediaHash(ref)).toBe(
            '921f41020d8f180a755310cf2b26b151c8f473d315e0caaf9342e83baafe58b6',
        );
    });

    it('输出恒为 64 位小写十六进制，可直接当文件名', () => {
        for (const ref of [
            { platform: 'demo', id: '1' },
            { platform: '本地', id: '/sdcard/a b.mp3' },
            { platform: 'x', id: '😀'.repeat(50) },
        ] satisfies MediaRef[]) {
            expect(mediaHash(ref)).toMatch(/^[0-9a-f]{64}$/);
        }
    });

    it('不同身份不撞名，同一身份稳定', () => {
        const a = mediaHash({ platform: 'demo', id: '1' });

        expect(mediaHash({ platform: 'demo', id: '1' })).toBe(a);
        expect(mediaHash({ platform: 'demo', id: '2' })).not.toBe(a);
        expect(mediaHash({ platform: 'other', id: '1' })).not.toBe(a);
    });

    it('分隔符不会让两首歌撞名（沿用 mediaKey 的 JSON 编码）', () => {
        expect(mediaHash({ platform: 'a', id: 'b:c' })).not.toBe(
            mediaHash({ platform: 'a:b', id: 'c' }),
        );
    });
});

describe('parseMediaKey', () => {
    it('是 mediaKey 的逆：含分隔符、斜杠、非 ASCII 的身份都能原样还原', () => {
        for (const ref of [
            { platform: 'demo', id: '1' },
            { platform: '本地', id: '/sdcard/a b.mp3' },
            { platform: 'a:b', id: 'c/"d"' },
        ] satisfies MediaRef[]) {
            expect(parseMediaKey(mediaKey(ref))).toEqual(ref);
        }
    });

    it('不是 mediaKey 编码出的串一律 null', () => {
        for (const key of [
            '',
            'demo@1',
            '{"platform":"demo","id":"1"}',
            '["demo"]',
            '["demo","1","x"]',
            '["demo",1]',
            '[',
        ]) {
            expect(parseMediaKey(key)).toBeNull();
        }
    });
});

describe('pickSimilarMusic', () => {
    const song = (title: string, artist = '歌手', alias?: string): MusicItem =>
        ({ platform: 'p', id: title, title, artist, alias } as MusicItem);

    it('有 alias 时按 alias 比对，与搜索用的标题一致', () => {
        const target = song('原名（Live）', '歌手', '原名');
        const hit = song('原名');

        expect(similarSearchTitle(target)).toBe('原名');
        expect(pickSimilarMusic(target, [hit])).toBe(hit);
    });

    it('有 alias 时，候选标题与原标题、歌手都完全一致也接受', () => {
        const target = song('Original Name', '歌手', '中文别名');
        const exact = song('original name', '歌手');

        expect(pickSimilarMusic(target, [exact])).toBe(exact);
    });

    it('原标题一致但歌手不同：不放宽，仍按 alias 模糊比对拒绝', () => {
        const target = song('Original Name', '歌手', '中文别名');

        expect(
            pickSimilarMusic(target, [song('Original Name', '别人')]),
        ).toBeNull();
    });

    it('目标有别名而无歌手：原标题一致也不按回退接受', () => {
        const target = {
            platform: 'p',
            id: 't',
            title: 'Original Name',
            alias: '中文别名',
        } as MusicItem;

        expect(
            pickSimilarMusic(target, [
                { platform: 'q', id: 'x', title: 'Original Name' } as MusicItem,
            ]),
        ).toBeNull();
    });

    it('别名精确且歌手一致优先于原标题 + 歌手回退', () => {
        const target = song('Original Name', '歌手', '中文别名');
        const byOriginal = song('Original Name', '歌手');
        const byAlias = song('中文别名', '歌手');

        expect(pickSimilarMusic(target, [byOriginal, byAlias])).toBe(byAlias);
    });

    it('翻唱撞别名不压过同歌手原曲', () => {
        const target = song('Original Name', '歌手', '中文别名');
        const cover = song('中文别名', '翻唱者');
        const original = song('Original Name', '歌手');

        expect(pickSimilarMusic(target, [cover, original])).toBe(original);
    });

    it('别名精确但歌手不同：没有更好的候选时仍接受', () => {
        const target = song('Original Name', '歌手', '中文别名');
        const cover = song('中文别名', '翻唱者');

        expect(pickSimilarMusic(target, [cover])).toBe(cover);
    });

    it('标题不像就拒绝，即使歌手相同', () => {
        expect(pickSimilarMusic(song('甲乙丙'), [song('丁戊己')])).toBeNull();
    });

    it('同标题候选里按歌手择优', () => {
        const other = song('同一首', '别人');
        const best = song('同一首', '歌手');

        expect(pickSimilarMusic(song('同一首'), [other, best])).toBe(best);
    });

    it('超长标题只接受完整相等，不跑编辑距离', () => {
        const long = 'a'.repeat(300);
        const nearly = song(`${long}b`);
        const exact = song(long);

        expect(pickSimilarMusic(song(long), [nearly])).toBeNull();
        expect(pickSimilarMusic(song(long), [nearly, exact])).toBe(exact);
    });
});

describe('localAnchorToUri', () => {
    it('裸路径按段编码', () => {
        expect(localAnchorToUri('/sdcard/Music/C# 100%.mp3')).toBe(
            'file:///sdcard/Music/C%23%20100%25.mp3',
        );
    });

    it('0.x 的 file:// 锚点（未编码原始路径）先剥 scheme 再编码，# 与 % 不再被当成 URI 语法', () => {
        expect(localAnchorToUri('file:///sdcard/Music/C#调 50%25.mp3')).toBe(
            `file:///sdcard/Music/C%23${encodeURIComponent(
                '调',
            )}%2050%2525.mp3`,
        );
    });

    it('其他 scheme 原样返回', () => {
        expect(localAnchorToUri('content://media/external/audio/1')).toBe(
            'content://media/external/audio/1',
        );
    });
});
