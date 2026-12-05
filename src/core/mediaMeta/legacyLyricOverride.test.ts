import {
    hasLegacyAssociation,
    legacyAssociatedOverride,
    withoutLegacyAssociation,
} from './legacyLyricOverride';

const target = { platform: '网易', id: '9', title: 't', artist: 'a' };

describe('0.x 关联歌词兼容', () => {
    it('旧字段里存着整条目标曲目 → 当成一条关联', () => {
        expect(legacyAssociatedOverride({ associatedLrc: target })).toEqual({
            kind: 'associated',
            musicItem: target,
        });
    });

    it('没有旧字段 / 形状不对 → undefined', () => {
        expect(legacyAssociatedOverride(undefined)).toBeUndefined();
        expect(legacyAssociatedOverride({})).toBeUndefined();
        expect(
            legacyAssociatedOverride({ associatedLrc: { platform: '网易' } }),
        ).toBeUndefined();
        expect(
            legacyAssociatedOverride({ associatedLrc: 'x' }),
        ).toBeUndefined();
    });

    it('取消关联时去掉旧字段、保留其它字段', () => {
        const stored = { associatedLrc: target, lyricOffset: 1.5 };
        expect(hasLegacyAssociation(stored)).toBe(true);
        expect(withoutLegacyAssociation(stored)).toEqual({ lyricOffset: 1.5 });
        expect(stored).toHaveProperty('associatedLrc'); // 不改入参
        expect(hasLegacyAssociation({ lyricOffset: 1 })).toBe(false);
    });
});
