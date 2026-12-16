/**
 * 按内容生成的包 id（APO 文本 / 单个 wav / 导出）：同一份内容重复导入会覆盖而不是多出一个
 *
 * 移动端 src/core/audioEffect/spec 与桌面端 src/common/audioEffect 按桌面端 Prettier 配置格式化后内容一致。
 * 本目录只允许纯 TS、零外部 import（只能 import 目录内文件），不依赖 RN / Node / DOM。
 */

/**
 * 内容哈希（8 位 hex），不求密码学强度
 * 多项式滚动哈希 mod 2^32，只用算术运算（中间值 < 2^38，不丢精度）
 */
function contentHash(text: string): string {
    let hash = 0;
    for (let i = 0; i < text.length; i += 1) {
        hash = (hash * 31 + text.charCodeAt(i)) % 4294967296;
    }
    return hash.toString(16).padStart(8, '0');
}

/** APO 文本的包 id */
function apoPackId(text: string): string {
    return `apo-${contentHash(text)}`;
}

/** 单个 wav 的包 id：sha1（hex）取前 16 位（64 bit，足够区分）；不是 hex 时退回内容哈希 */
function wavPackId(sha1: string): string {
    return /^[0-9a-f]{16,}$/i.test(sha1)
        ? `wav-${sha1.slice(0, 16).toLowerCase()}`
        : `wav-${contentHash(sha1)}`;
}

/** 导出包的 id：按预设内容（kind / nodes / knobs 的 JSON） */
function exportPackId(body: string): string {
    return `export-${contentHash(body)}`;
}

export { apoPackId, contentHash, exportPackId, wavPackId };
