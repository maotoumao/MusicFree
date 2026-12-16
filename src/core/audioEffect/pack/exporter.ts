/**
 * 导出 .mfeffect（契约 §5.4）：一个预设 → manifest（format 1 / chainVersion 1，IR 改回包内相对路径）→ zip 到缓存
 * 包 id 按内容哈希：同一份内容重复导出得到同一个 id，对方重复导入会覆盖而不是多出一份
 */
import { mkdir } from '@dr.pogodin/react-native-fs';

import { createArchive } from '@/infra/archive';
import { sanitizeFileName } from '@/utils/text';

import { exportDir } from '../paths';
import { graphicEqNode, knobValueOf } from '../spec/compose';
import { presetIrRefs, rewriteIrPaths } from '../spec/manifest';
import { buildManifest } from '../spec/packBuild';
import { exportPackId } from '../spec/packId';

import type { KnobValues } from '../spec/compose';
import type { EffectPreset } from '../spec/types';
import type { ArchiveSource } from '@/infra/archive';

/** 文件名最多这么多字节（不含扩展名） */
const FILE_NAME_MAX_BYTES = 120;

/** file:///…/fx/ir/<sha1>.wav → ir/<sha1>.wav */
function relativeIrOf(uri: string): string {
    return `ir/${uri.split('/').pop() ?? 'ir.wav'}`;
}

/**
 * @param preset 可直接编排的预设（ir 是 file:// 绝对路径）
 * @param name 包名与预设名（界面传显示名）
 * @returns 缓存里的 .mfeffect 路径
 */
async function exportPreset(
    preset: EffectPreset,
    name: string,
): Promise<string> {
    const displayName = name.trim() || 'Effect';
    const nodes = rewriteIrPaths(preset.nodes, relativeIrOf);
    const body = { kind: preset.kind, nodes, knobs: preset.knobs };
    const id = exportPackId(JSON.stringify(body));
    const manifest = buildManifest({
        id,
        name: displayName,
        presets: [{ id: 'preset', name: displayName, ...body }],
    });
    const sources: ArchiveSource[] = [
        { name: 'manifest.json', text: JSON.stringify(manifest) },
    ];
    for (const uri of presetIrRefs(preset)) {
        sources.push({
            name: relativeIrOf(uri),
            path: uri.replace(/^file:\/\//, ''),
        });
    }
    await mkdir(exportDir);
    const fileName =
        sanitizeFileName(displayName, FILE_NAME_MAX_BYTES) || 'effect';
    const dest = `${exportDir}/${fileName}.mfeffect`;
    await createArchive(dest, sources);
    return dest;
}

/** 导出当前均衡：选了均衡预设就导出它，否则把 10 段曲线导成一个预设 */
function eqExportSource(
    gains: readonly number[],
    preset: EffectPreset | undefined,
    name: string,
): EffectPreset {
    return preset && preset.kind === 'eq'
        ? preset
        : {
              id: 'custom',
              name,
              kind: 'eq',
              nodes: [graphicEqNode(gains, 'eq')],
              knobs: [],
          };
}

/** 旋钮默认值取当前值：对方导入后听到的就是导出时的样子 */
function withCurrentKnobs(
    preset: EffectPreset,
    values: KnobValues,
): EffectPreset {
    const knobs = preset.knobs.map(k => ({
        ...k,
        default: knobValueOf(preset, k.id, values) ?? k.default,
    }));
    return { ...preset, knobs };
}

export { eqExportSource, exportPreset, withCurrentKnobs };
