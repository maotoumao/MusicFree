/**
 * legacyEq：0.x 系统均衡器关着的用户迁移后落到「原声」（新版没有总开关，否则升级后音效会自己开起来）
 */
import { FLAT_EQ_PRESET_ID } from './catalog';
import { migrateLegacyEq } from './legacyEq';
import { builtinEqCurve } from './spec/presets';

import type { EqState } from './types';
import type { ConfigKey, ConfigSchema, IConfig } from '@/core/config';

function makeConfig(
    initial: Record<string, unknown>,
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

const FLAT = Array(10).fill(0);

function migrated(initial: Record<string, unknown>) {
    const config = makeConfig(initial);
    migrateLegacyEq(config);
    return config.store.get('audioEffect.eq');
}

describe('migrateLegacyEq：旧均衡器关着', () => {
    it('选着预设：落到原声，原来的自定义快照保留', () => {
        const eq = migrated({
            'audioEffect.eqEnabled': false,
            'audioEffect.eqPreset': 'Rock',
            'audioEffect.eqGains': [0, 0, 0, 0, 0],
            'audioEffect.eqCustomGains': [0, 0, 0, 0, 1200],
        }) as EqState;
        expect(eq.presetId).toBe(FLAT_EQ_PRESET_ID);
        expect(eq.gains).toEqual(FLAT);
        expect(eq.customGains?.[0]).toBe(0);
        expect(eq.customGains?.[9]).toBe(12);
    });

    it('用着自定义曲线：落到原声，当前曲线留作自定义快照（切回自定义能找回）', () => {
        const eq = migrated({
            'audioEffect.eqEnabled': false,
            'audioEffect.eqGains': [600, 0, 0, 0, 0],
            'audioEffect.eqCustomGains': [0, 0, 0, 0, 1200],
        }) as EqState;
        expect(eq.presetId).toBe(FLAT_EQ_PRESET_ID);
        expect(eq.gains).toEqual(FLAT);
        expect(eq.customGains?.[0]).toBe(6);
        expect(eq.customGains?.[9]).toBe(0);
    });

    it('选着厂商预设（映射不到内置）：原来的自定义快照保留，不被预设曲线覆盖', () => {
        const eq = migrated({
            'audioEffect.eqEnabled': false,
            'audioEffect.eqPreset': 'Dolby Movie',
            'audioEffect.eqGains': [600, 0, 0, 0, 0],
            'audioEffect.eqCustomGains': [0, 0, 0, 0, 1200],
        }) as EqState;
        expect(eq.presetId).toBe(FLAT_EQ_PRESET_ID);
        expect(eq.customGains?.[0]).toBe(0);
        expect(eq.customGains?.[9]).toBe(12);
    });

    it('选着厂商预设、没有自定义快照：当前曲线留作快照', () => {
        const eq = migrated({
            'audioEffect.eqEnabled': false,
            'audioEffect.eqPreset': 'Dolby Movie',
            'audioEffect.eqGains': [600, 0, 0, 0, 0],
        }) as EqState;
        expect(eq.customGains?.[0]).toBe(6);
    });

    it('没有旧曲线：落到原声，自定义快照是平直', () => {
        expect(migrated({ 'audioEffect.eqEnabled': false })).toEqual({
            gains: FLAT,
            presetId: FLAT_EQ_PRESET_ID,
            customGains: FLAT,
        });
    });

    it('开着或缺省：维持原映射', () => {
        const rock = {
            gains: [...builtinEqCurve('builtin/rock')!],
            presetId: 'builtin/rock',
        };
        expect(
            migrated({
                'audioEffect.eqEnabled': true,
                'audioEffect.eqPreset': 'Rock',
            }),
        ).toEqual(rock);
        expect(migrated({ 'audioEffect.eqPreset': 'Rock' })).toEqual(rock);
    });
});
