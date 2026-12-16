/**
 * 包摘要的来源字段：按包 id 前缀派生（APO 文本 / 单个 wav 的 id 由 spec/packId 生成），不落库
 */
import { buildCatalog, packSourceOf } from './catalog';
import { apoPackId, exportPackId, wavPackId } from './spec/packId';

import type { InstalledPack } from './types';

function pack(id: string): InstalledPack {
    return { id, name: id, presets: [], installedAt: 0 };
}

describe('packSourceOf', () => {
    it('APO 文本导入的包是 apo', () => {
        expect(packSourceOf(apoPackId('Preamp: -6 dB'))).toBe('apo');
    });

    it('单个 wav 导入的包是 impulse（sha1 与回退哈希两种 id）', () => {
        expect(packSourceOf(wavPackId('0123456789abcdef0123'))).toBe('impulse');
        expect(packSourceOf(wavPackId('not-hex'))).toBe('impulse');
    });

    it('.mfeffect 与导出的包都是 pack', () => {
        expect(packSourceOf('com.example.soundlab')).toBe('pack');
        expect(packSourceOf(exportPackId('{}'))).toBe('pack');
        // 只认前缀：中间含 apo- 不算
        expect(packSourceOf('my-apo-pack')).toBe('pack');
    });
});

describe('buildCatalog 的包摘要', () => {
    it('每个包带上派生的 source', () => {
        const catalog = buildCatalog(
            [pack('apo-1234abcd'), pack('wav-0123456789abcdef'), pack('lab')],
            [],
            name => `file:///ir/${name}`,
        );
        expect(catalog.packs.map(p => [p.id, p.source])).toEqual([
            ['apo-1234abcd', 'apo'],
            ['wav-0123456789abcdef', 'impulse'],
            ['lab', 'pack'],
        ]);
    });
});
