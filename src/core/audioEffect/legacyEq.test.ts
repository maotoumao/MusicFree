/**
 * legacyEq：旧系统均衡器键 → 新键的一次性迁移
 */
import { interpolateLegacyGains, migrateLegacyEq } from './legacyEq';
import { builtinEqCurve } from './spec/presets';

import type { ConfigKey, ConfigSchema, IConfig } from '@/core/config';

function makeConfig(
    initial: Record<string, unknown> = {},
): IConfig & { store: Map<string, unknown> } {
    const store = new Map<string, unknown>(Object.entries(initial));
    return {
        store,
        get: <K extends ConfigKey>(key: K) =>
            store.get(key) as ConfigSchema[K] | undefined,
        getStored: <K extends ConfigKey>(key: K) =>
            store.get(key) as ConfigSchema[K] | undefined,
        set: <K extends ConfigKey>(key: K, value?: ConfigSchema[K]) => {
            if (value === undefined) store.delete(key);
            else store.set(key, value);
        },
        isValid: <K extends ConfigKey>(
            _k: K,
            _v: unknown,
        ): _v is ConfigSchema[K] => true,
        subscribe: () => () => undefined,
    };
}

describe('interpolateLegacyGains', () => {
    it('5 段 millibel → 10 段 dB：端点外平延，中间按对数频率线性插值', () => {
        const gains = interpolateLegacyGains([300, 0, 0, 0, 600])!;
        expect(gains).toHaveLength(10);
        // 31 / 62 Hz：≤ 60 Hz 取第一段（62 Hz 略高于 60，极接近 3）
        expect(gains[0]).toBe(3);
        expect(gains[1]).toBeCloseTo(
            3 * (1 - Math.log2(62 / 60) / Math.log2(230 / 60)),
            1,
        );
        // 16 kHz：≥ 14 kHz 取最后一段
        expect(gains[9]).toBe(6);
        // 1 kHz 落在 910–3600 之间，两端都是 0
        expect(gains[5]).toBe(0);
    });

    it('恰好落在旧频点上时取原值（独立算一遍：125 Hz 在 60 与 230 之间）', () => {
        const gains = interpolateLegacyGains([0, 1200, 0, 0, 0])!;
        const t =
            (Math.log2(125) - Math.log2(60)) / (Math.log2(230) - Math.log2(60));
        expect(gains[2]).toBeCloseTo(12 * t, 1);
        expect(gains[3]).toBeCloseTo(
            12 *
                (1 -
                    (Math.log2(250) - Math.log2(230)) /
                        (Math.log2(910) - Math.log2(230))),
            1,
        );
    });

    it('夹到 ±12 dB；非 5 段 / 含非数 → undefined', () => {
        expect(interpolateLegacyGains([1500, 1500, 1500, 1500, 1500])).toEqual(
            Array(10).fill(12),
        );
        expect(interpolateLegacyGains([0, 0, 0])).toBeUndefined();
        expect(interpolateLegacyGains([0, 0, 0, 0, 'x'])).toBeUndefined();
        expect(interpolateLegacyGains([0, 0, 0, 0, NaN])).toBeUndefined();
        expect(interpolateLegacyGains('nope')).toBeUndefined();
    });
});

describe('migrateLegacyEq', () => {
    it('AOSP 预设名 → 同名内置预设（大小写不敏感），Normal / Flat → 原声', () => {
        for (const [name, id] of [
            ['Heavy Metal', 'builtin/heavyMetal'],
            ['hip hop', 'builtin/hipHop'],
            ['Normal', 'builtin/flat'],
            ['Flat', 'builtin/flat'],
            ['Rock', 'builtin/rock'],
        ] as const) {
            const config = makeConfig({
                'audioEffect.eqPreset': name,
                'audioEffect.eqGains': [0, 0, 0, 0, 0],
            });
            migrateLegacyEq(config);
            expect(config.store.get('audioEffect.eq')).toEqual({
                gains: [...builtinEqCurve(id)!],
                presetId: id,
            });
        }
    });

    it('厂商自定义预设名：不对应预设，按曲线迁', () => {
        const config = makeConfig({
            'audioEffect.eqPreset': 'Dolby Movie',
            'audioEffect.eqGains': [600, 0, 0, 0, 0],
        });
        migrateLegacyEq(config);
        const eq = config.store.get('audioEffect.eq') as {
            gains: number[];
            presetId?: string;
        };
        expect(eq.presetId).toBeUndefined();
        expect(eq.gains[0]).toBe(6);
    });

    it('开关原样迁；自定义槽一并迁；非 5 段 → 平直', () => {
        const config = makeConfig({
            'audioEffect.eqEnabled': true,
            'audioEffect.eqGains': [0, 0, 0, 0, 0, 0, 0],
            'audioEffect.eqCustomGains': [0, 0, 0, 0, 1200],
        });
        migrateLegacyEq(config);
        expect(config.store.get('audioEffect.enabled')).toBe(true);
        const eq = config.store.get('audioEffect.eq') as {
            gains: number[];
            customGains: number[];
        };
        expect(eq.gains).toEqual(Array(10).fill(0));
        expect(eq.customGains[9]).toBe(12);
    });

    it('没有旧数据：写平直曲线作完成标记，不碰开关', () => {
        const config = makeConfig();
        migrateLegacyEq(config);
        expect(config.store.get('audioEffect.eq')).toEqual({
            gains: Array(10).fill(0),
        });
        expect(config.store.has('audioEffect.enabled')).toBe(false);
    });

    it('完成标记在：不再迁移；旧键保留不删', () => {
        const config = makeConfig({
            'audioEffect.eq': { gains: Array(10).fill(1) },
            'audioEffect.eqEnabled': true,
            'audioEffect.eqPreset': 'Rock',
        });
        migrateLegacyEq(config);
        expect(config.store.get('audioEffect.eq')).toEqual({
            gains: Array(10).fill(1),
        });
        expect(config.store.has('audioEffect.enabled')).toBe(false);
        const fresh = makeConfig({
            'audioEffect.eqEnabled': false,
            'audioEffect.eqPreset': 'Rock',
        });
        migrateLegacyEq(fresh);
        expect(fresh.store.get('audioEffect.eqPreset')).toBe('Rock');
        expect(fresh.store.get('audioEffect.enabled')).toBe(false);
    });

    it('新开关已有值时不覆盖', () => {
        const config = makeConfig({
            'audioEffect.eqEnabled': true,
            'audioEffect.enabled': false,
        });
        migrateLegacyEq(config);
        expect(config.store.get('audioEffect.enabled')).toBe(false);
    });

    it('读写抛错：整体跳过、不留标记（下次启动重试）', () => {
        const config = makeConfig({ 'audioEffect.eqEnabled': true });
        config.set = () => {
            throw new Error('disk full');
        };
        expect(() => migrateLegacyEq(config)).not.toThrow();
        expect(config.store.has('audioEffect.eq')).toBe(false);
    });
});
