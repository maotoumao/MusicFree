/** 字符串按 JSON 写出后的 UTF-8 字节数（含两侧引号）；与 JSON.stringify 口径一致，不实际生成字符串 */
function jsonStringBytes(text: string): number {
    let bytes = 2;
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        if (c < 0x20) {
            // \b \t \n \f \r 两字节，其余控制字符 \u00XX
            bytes +=
                c === 8 || c === 9 || c === 10 || c === 12 || c === 13 ? 2 : 6;
        } else if (c === 0x22 || c === 0x5c) bytes += 2;
        else if (c < 0x80) bytes += 1;
        else if (c < 0x800) bytes += 2;
        else if (c >= 0xd800 && c <= 0xdfff) {
            const next = c < 0xdc00 ? text.charCodeAt(i + 1) : 0;
            if (next >= 0xdc00 && next <= 0xdfff) {
                bytes += 4;
                i++;
            } else bytes += 6; // 落单的代理项写成 \udXXX
        } else bytes += 3;
    }
    return bytes;
}

export { jsonStringBytes };
