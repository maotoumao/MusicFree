import { TurboModuleRegistry, type TurboModule } from 'react-native';

/**
 * zip 读写桥（Android 专用；iOS 无实现，取到 null）
 * 原生只做机械读写与字节上限：不解析任何业务格式，不按条目名写文件系统
 * 失败 reject 的 code：E_ARCHIVE_INVALID（不是 zip / 损坏）、E_ARCHIVE_LIMIT（超出上限）、
 * E_ARCHIVE_NOT_FOUND（条目或来源文件不存在）、E_ARCHIVE_IO
 * 路径参数接受裸绝对路径，或按 URI 规则编码的 file:///…（不允许 authority，非法 URI 算 E_ARCHIVE_INVALID）
 * 条目名先按 UTF-8 解，解不了整包改按 GBK；解压结果按条目元数据复核长度与 CRC32，不符算 E_ARCHIVE_INVALID
 * Android 14+（targetSdk ≥ 34）上，含 `..` 或以 `/` 开头条目名的 zip 会在打开时被系统 ZipPathValidator
 * 整包拒绝（E_ARCHIVE_INVALID），而不是照常列出
 */

/** zip 内的一个条目 */
export interface ArchiveEntry {
    /** 原样的条目名（可能含 `..`、以 `/` 开头等，调用方自行判断） */
    name: string;
    /** zip 头声明的解压大小（字节，未知为 -1），不可信，仅供参考 */
    size: number;
    isDirectory: boolean;
}

/** extract 的结果 */
export interface ExtractedEntry {
    /** 落盘的绝对路径：destDir/<sha1>[.<扩展名>] */
    path: string;
    /** 内容 sha1（小写十六进制） */
    sha1: string;
    /** 实际解压出的字节数 */
    size: number;
}

/** create 的一个条目来源：path 与 text 二选一 */
export interface ArchiveSource {
    /** 写进 zip 的条目名 */
    name: string;
    /** 来源文件路径 */
    path?: string;
    /** 来源文本（UTF-8 写入） */
    text?: string;
}

export interface Spec extends TurboModule {
    /** 列出条目；条目数超过 maxEntries reject E_ARCHIVE_LIMIT */
    list(zipPath: string, maxEntries: number): Promise<ArchiveEntry[]>;
    /** 按条目名精确匹配读文本（UTF-8）；实际解压出的字节超过 maxBytes reject E_ARCHIVE_LIMIT */
    readText(zipPath: string, entry: string, maxBytes: number): Promise<string>;
    /** 按条目名精确匹配解压到 destDir，文件名由内容 sha1 决定；超过 maxBytes reject E_ARCHIVE_LIMIT */
    extract(
        zipPath: string,
        entry: string,
        destDir: string,
        maxBytes: number,
    ): Promise<ExtractedEntry>;
    /** 打包到 destPath（覆盖已有文件）；条目名重复或来源不合法 reject E_ARCHIVE_INVALID */
    create(destPath: string, entries: ArchiveSource[]): Promise<void>;
}

export default TurboModuleRegistry.get<Spec>('NativeArchive');
