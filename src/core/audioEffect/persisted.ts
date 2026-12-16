/**
 * 持久化读回的校验：audioEffect.eq / effect / packs 都按不可信处理（契约 §5.5）
 * eq / effect：长度不对、NaN、类型错 → 回落默认；越界 → 夹紧；单个坏项只丢它自己
 * packs 索引：任何一项坏了就整个重建（见 readInstalledPacks）
 */
import { normalizeGraphicGains } from './spec/compose';
import {
    GRAPHIC_EQ,
    ID_MAX,
    SUPPORTED_CHAIN_VERSION,
    SUPPORTED_PACK_FORMAT,
} from './spec/limits';
import { dropPresetsWithBadIr, parseManifestObject } from './spec/manifest';

import type { PackManifest } from './spec/types';
import type { EffectState, EqState, InstalledPack } from './types';

/** 预设完整 id 的长度上限：pack.id + '/' + preset.id */
const PRESET_REF_MAX = ID_MAX * 2 + 1;
/** 旋钮值最多记多少个预设：再多就是垃圾数据，丢掉不影响使用 */
const MAX_KNOB_PRESETS = 256;
/** 索引最多多少个包（远超正常使用，挡住被写坏的巨型数组） */
const MAX_INSTALLED_PACKS = 512;
/** IR 在私有目录里的文件名 */
const IR_FILE_NAME = /^[0-9a-f]{40}\.wav$/;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function flatGains(): number[] {
    return GRAPHIC_EQ.freqs.map(() => 0);
}

/** 10 个有限数才算一条曲线；夹到 UI 范围 */
function readGains(value: unknown): number[] | undefined {
    if (!Array.isArray(value) || value.length !== GRAPHIC_EQ.freqs.length) {
        return undefined;
    }
    if (!value.every(v => typeof v === 'number' && Number.isFinite(v))) {
        return undefined;
    }
    return normalizeGraphicGains(value);
}

function readPresetRef(value: unknown): string | undefined {
    return typeof value === 'string' &&
        value.length > 0 &&
        value.length <= PRESET_REF_MAX
        ? value
        : undefined;
}

function readEqState(raw: unknown): EqState {
    try {
        if (!isRecord(raw)) {
            return { gains: flatGains() };
        }
        const state: EqState = { gains: readGains(raw.gains) ?? flatGains() };
        const presetId = readPresetRef(raw.presetId);
        const customGains = readGains(raw.customGains);
        if (presetId) state.presetId = presetId;
        if (customGains) state.customGains = customGains;
        return state;
    } catch {
        return { gains: flatGains() };
    }
}

function readKnobs(raw: unknown): Record<string, Record<string, number>> {
    const entries: [string, Record<string, number>][] = [];
    if (!isRecord(raw)) {
        return {};
    }
    let count = 0;
    for (const presetId of Object.keys(raw)) {
        if (count >= MAX_KNOB_PRESETS) {
            break;
        }
        const values = raw[presetId];
        if (!readPresetRef(presetId) || !isRecord(values)) {
            continue;
        }
        const kept: [string, number][] = [];
        for (const knobId of Object.keys(values).slice(0, 8)) {
            const v = values[knobId];
            if (
                knobId.length <= ID_MAX &&
                typeof v === 'number' &&
                Number.isFinite(v)
            ) {
                kept.push([knobId, Math.min(1, Math.max(0, v))]);
            }
        }
        if (kept.length > 0) {
            entries.push([presetId, Object.fromEntries(kept)]);
            count += 1;
        }
    }
    // fromEntries 按数据属性写入：键名为 __proto__ 也不会改到原型
    return Object.fromEntries(entries);
}

function readEffectState(raw: unknown): EffectState {
    try {
        if (!isRecord(raw)) {
            return { knobs: {} };
        }
        const state: EffectState = { knobs: readKnobs(raw.knobs) };
        const presetId = readPresetRef(raw.presetId);
        if (presetId) state.presetId = presetId;
        return state;
    } catch {
        return { knobs: {} };
    }
}

/** manifest → 索引项（去掉 format / chainVersion，presets 可替换） */
function installedPackOf(
    manifest: PackManifest,
    installedAt: number,
    presets = manifest.presets,
): InstalledPack {
    const pack: InstalledPack = {
        id: manifest.id,
        name: manifest.name,
        presets,
        installedAt,
    };
    if (manifest.author) pack.author = manifest.author;
    if (manifest.description) pack.description = manifest.description;
    if (manifest.license) pack.license = manifest.license;
    if (manifest.homepage) pack.homepage = manifest.homepage;
    return pack;
}

/** 一个索引项；坏了返回 undefined（只丢这一项） */
function readInstalledPack(raw: unknown): InstalledPack | undefined {
    if (!isRecord(raw)) {
        return undefined;
    }
    // 索引项与 manifest 同形（外加 installedAt），复用同一套校验；ir 必须是私有目录里的 sha1 文件名
    const parsed = dropPresetsWithBadIr(
        parseManifestObject({
            ...raw,
            format: SUPPORTED_PACK_FORMAT,
            chainVersion: SUPPORTED_CHAIN_VERSION,
        }),
        ir => IR_FILE_NAME.test(ir),
    );
    // 有预设被丢掉也算坏了：自己写的索引里只有合格的预设，丢了说明缓存被写坏，整个重建
    if (!parsed.ok || parsed.dropped.length > 0) {
        return undefined;
    }
    const installedAt =
        typeof raw.installedAt === 'number' && Number.isFinite(raw.installedAt)
            ? raw.installedAt
            : 0;
    return installedPackOf(parsed.manifest, installedAt);
}

/**
 * 已安装包索引；不可用返回 undefined，由调用方从原文件重建
 * 不是数组、或有任何一项坏了（`[null]` 这类被写坏的缓存）都算不可用：只丢坏项会把那个包藏起来
 */
function readInstalledPacks(raw: unknown): InstalledPack[] | undefined {
    try {
        if (!Array.isArray(raw) || raw.length > MAX_INSTALLED_PACKS) {
            return undefined;
        }
        const packs: InstalledPack[] = [];
        const seen = new Set<string>();
        for (const item of raw) {
            const pack = readInstalledPack(item);
            if (!pack) {
                return undefined;
            }
            // 包 id 不分大小写（同 paths.packKey）：出现大小写不同的重复项说明索引不可信，交给原文件重建（与桌面一致）
            const key = pack.id.toLowerCase();
            if (seen.has(key)) {
                return undefined;
            }
            seen.add(key);
            packs.push(pack);
        }
        return packs;
    } catch {
        return undefined;
    }
}

export {
    flatGains,
    installedPackOf,
    readEffectState,
    readEqState,
    readInstalledPacks,
};
