/**
 * 有界的 JSON 解析：先按 UTF-8 字节数与嵌套深度扫一遍再 JSON.parse，挡住超大文本与病态嵌套
 * 一遍线性扫描；开头的 UTF-8 BOM 去掉（Windows 记事本保存的文件常带它，JSON.parse 不认）
 *
 * 移动端 src/core/audioEffect/spec 与桌面端 src/common/audioEffect 按桌面端 Prettier 配置格式化后内容一致。
 * 本目录只允许纯 TS、零外部 import（只能 import 目录内文件），不依赖 RN / Node / DOM。
 */
type BoundedJsonResult =
    | { ok: true; value: unknown }
    | { ok: false; error: 'tooLarge' | 'invalid' };

/** 字符串按 UTF-8 编码的字节数：成对的代理项 4 字节，孤立的代理项按替换字符 3 字节 */
function utf8Bytes(text: string): number {
    let bytes = 0;
    for (let i = 0; i < text.length; i += 1) {
        const code = text.charCodeAt(i);
        if (code < 0x80) {
            bytes += 1;
        } else if (code < 0x800) {
            bytes += 2;
        } else if (code >= 0xd800 && code <= 0xdbff) {
            const next = text.charCodeAt(i + 1);
            if (next >= 0xdc00 && next <= 0xdfff) {
                bytes += 4;
                i += 1;
            } else {
                bytes += 3;
            }
        } else {
            bytes += 3;
        }
    }
    return bytes;
}

/** 嵌套深度是否超过 maxDepth（字符串里的括号不算） */
function tooDeep(text: string, maxDepth: number): boolean {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = 0; i < text.length; i += 1) {
        const code = text.charCodeAt(i);
        if (inString) {
            if (escaped) {
                escaped = false;
            } else if (code === 0x5c) {
                escaped = true;
            } else if (code === 0x22) {
                inString = false;
            }
        } else if (code === 0x22) {
            inString = true;
        } else if (code === 0x5b || code === 0x7b) {
            depth += 1;
            if (depth > maxDepth) {
                return true;
            }
        } else if (code === 0x5d || code === 0x7d) {
            depth -= 1;
        }
    }
    return false;
}

/** 字节数按原始输入算（含 BOM），BOM 只在解析前去掉 */
function parseBoundedJson(
    text: string,
    maxBytes: number,
    maxDepth: number,
): BoundedJsonResult {
    if (typeof text !== 'string') {
        return { ok: false, error: 'invalid' };
    }
    // UTF-8 字节数 ≥ UTF-16 码元数：码元数已超就不必再数
    if (text.length > maxBytes || utf8Bytes(text) > maxBytes) {
        return { ok: false, error: 'tooLarge' };
    }
    const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    if (tooDeep(body, maxDepth)) {
        return { ok: false, error: 'invalid' };
    }
    try {
        return { ok: true, value: JSON.parse(body) };
    } catch {
        return { ok: false, error: 'invalid' };
    }
}

export { parseBoundedJson, utf8Bytes };
export type { BoundedJsonResult };
