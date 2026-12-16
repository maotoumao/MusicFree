/**
 * 旧系统均衡器配置 → 新音效配置的一次性迁移（设计 §6.3）
 *
 * - 完成标记：新键 audioEffect.eq 已存在即视为迁移过（迁移时无论有没有旧数据都会写它）
 * - eqEnabled 原样迁到 enabled
 * - eqPreset 是 AOSP 预设名 → 同名内置预设（Normal / Flat → 原声）；其他名字按曲线迁
 * - 5 段曲线（millibel）按 60 / 230 / 910 / 3600 / 14000 Hz 在对数频率上线性插值到 10 段，再 ÷100 成 dB；
 *   其他段数 → 平直（接受的体验损失：少数非 5 段设备的自定义曲线被重置）
 * - 旧键保留不删（wire 冻结），以后不再读
 * 读写抛错就整体跳过、不写标记、返回 false，下次启动重试；调用方这次启动也不得写 audioEffect.eq
 */
import { FLAT_EQ_PRESET_ID } from './catalog';
import { flatGains } from './persisted';
import { normalizeGraphicGains } from './spec/compose';
import { GRAPHIC_EQ } from './spec/limits';
import { builtinEqCurve } from './spec/presets';

import type { EqState } from './types';
import type { IConfig } from '@/core/config';

/** 旧版最常见的 5 段中心频率（Hz） */
const LEGACY_FREQS = [60, 230, 910, 3600, 14000] as const;

/** AOSP 预设名（小写）→ 内置预设 id */
const AOSP_PRESETS: Record<string, string> = {
    normal: FLAT_EQ_PRESET_ID,
    flat: FLAT_EQ_PRESET_ID,
    classical: 'builtin/classical',
    dance: 'builtin/dance',
    folk: 'builtin/folk',
    'heavy metal': 'builtin/heavyMetal',
    'hip hop': 'builtin/hipHop',
    jazz: 'builtin/jazz',
    pop: 'builtin/pop',
    rock: 'builtin/rock',
};

/** 5 段 millibel → 10 段 dB；不是 5 个有限数 → undefined */
function interpolateLegacyGains(millibels: unknown): number[] | undefined {
    if (!Array.isArray(millibels) || millibels.length !== LEGACY_FREQS.length) {
        return undefined;
    }
    if (!millibels.every(v => typeof v === 'number' && Number.isFinite(v))) {
        return undefined;
    }
    const db = (millibels as number[]).map(mb => mb / 100);
    const logs = LEGACY_FREQS.map(f => Math.log2(f));
    const gains = GRAPHIC_EQ.freqs.map(freq => {
        const x = Math.log2(freq);
        // 两端外推按端点值平延（31 Hz 取 60 Hz 的值，16 kHz 取 14 kHz 的值）
        if (x <= logs[0]!) {
            return db[0]!;
        }
        for (let i = 1; i < logs.length; i += 1) {
            if (x <= logs[i]!) {
                const t = (x - logs[i - 1]!) / (logs[i]! - logs[i - 1]!);
                return db[i - 1]! + (db[i]! - db[i - 1]!) * t;
            }
        }
        return db[db.length - 1]!;
    });
    // 保留两位小数，免得存进去一串浮点尾巴
    return normalizeGraphicGains(gains.map(g => Math.round(g * 100) / 100));
}

/** 返回 true = 迁移过了（或不需要）；false = 这次失败了 */
function migrateLegacyEq(config: IConfig): boolean {
    try {
        if (config.getStored('audioEffect.eq') !== undefined) {
            return true;
        }
        const enabled = config.getStored('audioEffect.eqEnabled');
        const presetName = config.getStored('audioEffect.eqPreset');
        const gains = config.getStored('audioEffect.eqGains');
        const customGains = config.getStored('audioEffect.eqCustomGains');

        const eq: EqState = {
            gains: interpolateLegacyGains(gains) ?? flatGains(),
        };
        const key =
            typeof presetName === 'string'
                ? presetName.trim().toLowerCase()
                : '';
        const presetId = Object.prototype.hasOwnProperty.call(AOSP_PRESETS, key)
            ? AOSP_PRESETS[key]
            : undefined;
        const curve = presetId ? builtinEqCurve(presetId) : undefined;
        if (presetId && curve) {
            eq.presetId = presetId;
            eq.gains = [...curve];
        }
        const custom = interpolateLegacyGains(customGains);
        if (custom) {
            eq.customGains = custom;
        }
        if (
            typeof enabled === 'boolean' &&
            config.getStored('audioEffect.enabled') === undefined
        ) {
            config.set('audioEffect.enabled', enabled);
        }
        // 最后写 eq：它就是完成标记，前面任一步抛错都不会留下半截标记
        config.set('audioEffect.eq', eq);
        return true;
    } catch {
        // 下次启动重试
        return false;
    }
}

export { interpolateLegacyGains, migrateLegacyEq };
