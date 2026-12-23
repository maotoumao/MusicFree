/** 消息在通道上的样子（两端入口共用）：JSON + 一块二进制 */
import type { RuntimeMessage } from './protocol';

/** 二进制拼成一块随 JSON 一起传，JSON 里记路径、类型和区间 */
function encode(message: RuntimeMessage): [string, ArrayBuffer?] {
    if (message.t === 'request' && message.body instanceof ArrayBuffer)
        return [JSON.stringify({ ...message, body: null }), message.body];
    if (message.t !== 'result' || !message.binaries.length)
        return [JSON.stringify(message)];
    let length = 0;
    const slots = message.binaries.map(({ path, data }) => {
        const slot = {
            path,
            type: Object.prototype.toString.call(data).slice(8, -1),
            offset: length,
            length: data.byteLength,
        };
        length += data.byteLength;
        return slot;
    });
    const binary = new Uint8Array(length);
    message.binaries.forEach(({ data }, i) =>
        binary.set(
            // 转纯数据时已经各自拷贝过，区间就是整个底层 buffer
            new Uint8Array(ArrayBuffer.isView(data) ? data.buffer : data),
            slots[i]!.offset,
        ),
    );
    return [JSON.stringify({ ...message, binaries: slots }), binary.buffer];
}

export { encode };
