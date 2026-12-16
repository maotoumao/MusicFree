/**
 * 组装 manifest（导出 / 单个 wav 转包时用）：format / chainVersion 固定为当前版本
 *
 * 移动端 src/core/audioEffect/spec 与桌面端 src/common/audioEffect 按桌面端 Prettier 配置格式化后内容一致。
 * 本目录只允许纯 TS、零外部 import（只能 import 目录内文件），不依赖 RN / Node / DOM。
 */
import { SUPPORTED_CHAIN_VERSION, SUPPORTED_PACK_FORMAT } from './limits';

import type { EffectPreset, PackManifest } from './types';

/** 导出用：生成可写进 manifest.json 的对象（format / chainVersion 固定为当前版本） */
function buildManifest(pack: {
    id: string;
    name: string;
    author?: string;
    description?: string;
    license?: string;
    homepage?: string;
    presets: readonly EffectPreset[];
}): PackManifest {
    const manifest: PackManifest = {
        format: SUPPORTED_PACK_FORMAT,
        id: pack.id,
        name: pack.name,
        chainVersion: SUPPORTED_CHAIN_VERSION,
        presets: pack.presets.map(p => ({
            ...p,
            nodes: [...p.nodes],
            knobs: [...p.knobs],
        })),
    };
    if (pack.author) manifest.author = pack.author;
    if (pack.description) manifest.description = pack.description;
    if (pack.license) manifest.license = pack.license;
    if (pack.homepage) manifest.homepage = pack.homepage;
    return manifest;
}

export { buildManifest };
