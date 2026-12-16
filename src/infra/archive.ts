/** zip 读写：领域无关的平台能力，薄封装原生 NativeArchive（仅 Android） */
import NativeArchive from '@/native/specs/NativeArchive';

import type {
    ArchiveEntry,
    ArchiveSource,
    ExtractedEntry,
} from '@/native/specs/NativeArchive';

/**
 * 原生 reject 的错误码（wire 契约，与 Kotlin ZipArchive 一致），经 rejection 的 `code` 字段原样透传
 * 桥故障等未预期错误也可能以其他 code 出现，调用方按未知错误处理
 */
const ArchiveErrorCode = {
    /** 不是 zip / 已损坏 / 参数不合法 */
    Invalid: 'E_ARCHIVE_INVALID',
    /** 条目数或实际读出字节超出上限 */
    Limit: 'E_ARCHIVE_LIMIT',
    /** 条目或来源文件不存在 */
    NotFound: 'E_ARCHIVE_NOT_FOUND',
    Io: 'E_ARCHIVE_IO',
} as const;

/** 当前平台是否提供 zip 能力（iOS 无） */
const isArchiveSupported = NativeArchive != null;

/** 不支持的平台上调用时抛错；各函数都是 async，所以调用方拿到的是 rejected Promise */
function required(): NonNullable<typeof NativeArchive> {
    if (NativeArchive == null) {
        throw new Error('[Archive] zip 读写在当前平台不可用');
    }
    return NativeArchive;
}

/** 列出条目；条目数超过 maxEntries 时以 E_ARCHIVE_LIMIT 失败 */
async function listEntries(
    zipPath: string,
    maxEntries: number,
): Promise<ArchiveEntry[]> {
    return required().list(zipPath, maxEntries);
}

/** 按条目名精确匹配读 UTF-8 文本；实际读出超过 maxBytes 时以 E_ARCHIVE_LIMIT 失败 */
async function readEntryText(
    zipPath: string,
    entry: string,
    maxBytes: number,
): Promise<string> {
    return required().readText(zipPath, entry, maxBytes);
}

/** 按条目名精确匹配解压到 destDir/<sha1>[.<扩展名>]；实际读出超过 maxBytes 时以 E_ARCHIVE_LIMIT 失败 */
async function extractEntry(
    zipPath: string,
    entry: string,
    destDir: string,
    maxBytes: number,
): Promise<ExtractedEntry> {
    return required().extract(zipPath, entry, destDir, maxBytes);
}

/** 把若干来源（文件或文本）打包到 destPath，覆盖已有文件 */
async function createArchive(
    destPath: string,
    entries: ArchiveSource[],
): Promise<void> {
    return required().create(destPath, entries);
}

export type { ArchiveEntry, ArchiveSource, ExtractedEntry };
export {
    ArchiveErrorCode,
    isArchiveSupported,
    listEntries,
    readEntryText,
    extractEntry,
    createArchive,
};
