/**
 * 解析一个 .mfeffect（契约 §5.2–§5.4）：list → readText(manifest) → parseManifest → 逐个 extract 被引用的 wav 并校验
 * 只读 manifest.json 与 manifest 引用到的条目；解出的 wav 由原生按 sha1 命名（不按条目名写文件系统，防 zip slip）
 * 体量：条目数 / manifest / 单个 wav 由原生按实际读出字节卡；解压总量在这里按实际读出字节累计
 */
import { read, unlink } from '@dr.pogodin/react-native-fs';

import {
    ArchiveErrorCode,
    extractEntry,
    listEntries,
    readEntryText,
} from '@/infra/archive';
import { decodeBase64 } from '@/utils/base64';
import { utf8ByteLength } from '@/utils/text';

import { PACK_LIMITS } from '../spec/limits';
import { dropPresetsWithBadIr, parseManifest } from '../spec/manifest';
import { checkWavHeader, WAV_HEADER_BYTES } from '../spec/wav';

import type { DroppedPreset, EngineSupport, PackManifest } from '../spec/types';
import type { ImportErrorCode } from '../types';

/** 解出并校验过的 IR */
interface ExtractedIr {
    /** 临时文件路径 */
    path: string;
    /** 小写 hex */
    sha1: string;
    /** 字节数（落盘后核对完整性用） */
    size: number;
}

interface AnalyzedPack {
    manifest: PackManifest;
    dropped: DroppedPreset[];
    /** 包内相对路径 → 解出的 IR */
    irs: Map<string, ExtractedIr>;
}

type AnalyzeResult =
    | { ok: true; pack: AnalyzedPack }
    | { ok: false; error: ImportErrorCode };

const SHA1 = /^[0-9a-f]{40}$/i;

function errorCodeOf(e: unknown): string | undefined {
    const code =
        typeof e === 'object' && e !== null
            ? (e as { code?: unknown }).code
            : undefined;
    return typeof code === 'string' ? code : undefined;
}

/** 整包级的归档错误：坏 zip → invalid，超限 → tooLarge，其余（IO、桥故障）→ failed */
function packErrorOf(e: unknown): ImportErrorCode {
    switch (errorCodeOf(e)) {
        case ArchiveErrorCode.Invalid:
        case ArchiveErrorCode.NotFound:
            return 'invalid';
        case ArchiveErrorCode.Limit:
            return 'tooLarge';
        default:
            return 'failed';
    }
}

/**
 * 解一个 wav 并校验头；IO 故障往外抛
 * 返回 ir = 合格的 IR；坏的（损坏 / 超限 / 不支持）ir 为 undefined，解出的文件当场删掉；
 * size = 实际解出的字节（坏的也算进解压总量）
 */
async function extractIr(
    zipPath: string,
    entry: string,
    workDir: string,
): Promise<{
    ir?: ExtractedIr;
    size: number;
    corrupt?: true;
    tooLong?: boolean;
}> {
    let extracted;
    try {
        extracted = await extractEntry(
            zipPath,
            entry,
            workDir,
            PACK_LIMITS.wavBytes,
        );
    } catch (e) {
        const code = errorCodeOf(e);
        // 解压后 CRC / 大小校验失败：zip 本身坏了，已解压的字节也记不清，整包按无效
        if (code === ArchiveErrorCode.Invalid) {
            return { size: 0, corrupt: true };
        }
        if (
            code === ArchiveErrorCode.Limit ||
            code === ArchiveErrorCode.NotFound
        ) {
            // 超限时原生中途停下、不留文件；按上限计入总量
            return {
                size:
                    code === ArchiveErrorCode.Limit ? PACK_LIMITS.wavBytes : 0,
            };
        }
        throw e;
    }
    const size = extracted.size;
    const wav = SHA1.test(extracted.sha1)
        ? checkWavHeader(
              decodeBase64(
                  await read(extracted.path, WAV_HEADER_BYTES, 0, 'base64'),
              ),
              size,
          )
        : undefined;
    if (!wav || wav.ok === false) {
        await unlink(extracted.path).catch(() => undefined);
        return { size, tooLong: wav?.reason === 'tooLong' };
    }
    return {
        ir: { path: extracted.path, sha1: extracted.sha1.toLowerCase(), size },
        size,
    };
}

/**
 * 解析 zip；不改动已安装的东西，解出的 wav 都在 workDir 里
 * IO 故障等意外以 failed 返回，不抛出
 * @param support 引擎能力（导入时传，核对内置音效 id 与链版本）；从已安装文件重建索引时省略
 */
async function analyzePack(
    zipPath: string,
    workDir: string,
    support?: EngineSupport,
): Promise<AnalyzeResult> {
    try {
        let entries;
        try {
            entries = await listEntries(zipPath, PACK_LIMITS.entries);
        } catch (e) {
            return { ok: false, error: packErrorOf(e) };
        }
        const files = new Set(
            entries.filter(e => !e.isDirectory).map(e => e.name),
        );
        if (!files.has('manifest.json')) {
            return { ok: false, error: 'invalid' };
        }
        let text: string;
        try {
            text = await readEntryText(
                zipPath,
                'manifest.json',
                PACK_LIMITS.manifestBytes,
            );
        } catch (e) {
            return { ok: false, error: packErrorOf(e) };
        }
        const parsed = parseManifest(text, support);
        if (parsed.ok === false) {
            return { ok: false, error: parsed.error };
        }
        let total = utf8ByteLength(text);
        const irs = new Map<string, ExtractedIr>();
        const tooLongIrs = new Set<string>();
        for (const ref of parsed.irRefs) {
            if (!files.has(ref)) {
                continue;
            }
            const result = await extractIr(zipPath, ref, workDir);
            if (result.corrupt) {
                return { ok: false, error: 'invalid' };
            }
            total += result.size;
            if (total > PACK_LIMITS.totalBytes) {
                return { ok: false, error: 'tooLarge' };
            }
            if (result.ir) {
                irs.set(ref, result.ir);
            } else if (result.tooLong) {
                tooLongIrs.add(ref);
            }
        }
        const final = dropPresetsWithBadIr(
            parsed,
            ref => irs.has(ref),
            tooLongIrs,
        );
        if (final.ok === false) {
            return { ok: false, error: final.error };
        }
        return {
            ok: true,
            pack: { manifest: final.manifest, dropped: final.dropped, irs },
        };
    } catch {
        return { ok: false, error: 'failed' };
    }
}

export { analyzePack };
export type { AnalyzedPack, ExtractedIr };
