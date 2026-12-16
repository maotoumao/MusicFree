/**
 * wav 头校验（契约 §5.3）：声道 1 / 2 / 4、采样率 8 kHz..192 kHz、PCM16 / PCM24 / Float32、时长 ≤ 4 s
 * 只看 RIFF 头里的 fmt / data 块，不解码样本；解码时的复核由原生 / Web Audio 负责
 *
 * 移动端 src/core/audioEffect/spec 与桌面端 src/common/audioEffect 按桌面端 Prettier 配置格式化后内容一致。
 * 本目录只允许纯 TS、零外部 import（只能 import 目录内文件），不依赖 RN / Node / DOM。
 */
import { PACK_LIMITS } from './limits';

interface WavInfo {
    format: 'pcm16' | 'pcm24' | 'float32';
    channels: number;
    sampleRate: number;
    /** 样本数据字节数 */
    dataBytes: number;
    seconds: number;
}

type WavCheckResult =
    | { ok: true; info: WavInfo }
    | { ok: false; reason: 'invalid' | 'unsupported' | 'tooLong' };

/** 读头时只需文件开头这么多字节（大块的 LIST 元数据排在 data 前面时也够用） */
const WAV_HEADER_BYTES = 64 * 1024;

const WAVE_FORMAT_PCM = 1;
const WAVE_FORMAT_FLOAT = 3;
const WAVE_FORMAT_EXTENSIBLE = 0xfffe;
/** KSDATAFORMAT_SUBTYPE_* GUID 在格式码之后的 14 个固定字节（…-0000-0010-8000-00AA00389B71） */
const SUBFORMAT_GUID_TAIL = [
    0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38,
    0x9b, 0x71,
];

function ascii(bytes: Uint8Array, offset: number): string {
    return String.fromCharCode(
        bytes[offset]!,
        bytes[offset + 1]!,
        bytes[offset + 2]!,
        bytes[offset + 3]!,
    );
}

function u16(bytes: Uint8Array, offset: number): number {
    return bytes[offset]! + bytes[offset + 1]! * 0x100;
}

function u32(bytes: Uint8Array, offset: number): number {
    return (
        bytes[offset]! +
        bytes[offset + 1]! * 0x100 +
        bytes[offset + 2]! * 0x10000 +
        bytes[offset + 3]! * 0x1000000
    );
}

/**
 * 解析并校验 wav 头
 * @param header 文件开头的字节（至少到 data 块头）
 * @param fileSize 文件实际大小：data 块声明的长度超出文件末尾 → 文件被截断，按无效
 */
function checkWavHeader(header: Uint8Array, fileSize: number): WavCheckResult {
    if (
        header.length < 12 ||
        ascii(header, 0) !== 'RIFF' ||
        ascii(header, 8) !== 'WAVE'
    ) {
        return { ok: false, reason: 'invalid' };
    }
    let fmt:
        | { code: number; channels: number; sampleRate: number; bits: number }
        | undefined;
    let offset = 12;
    // 每轮至少前进 8 字节，循环次数受 header 长度约束
    while (offset + 8 <= header.length) {
        const id = ascii(header, offset);
        const size = u32(header, offset + 4);
        const body = offset + 8;
        if (id === 'fmt ') {
            if (size < 16 || body + 16 > header.length) {
                return { ok: false, reason: 'invalid' };
            }
            let code = u16(header, body);
            if (code === WAVE_FORMAT_EXTENSIBLE) {
                // 扩展格式：真正的格式码在子格式 GUID 的前两个字节，其余 14 字节必须是标准 GUID 尾
                if (size < 40 || body + 40 > header.length) {
                    return { ok: false, reason: 'invalid' };
                }
                code = u16(header, body + 24);
                const tail = SUBFORMAT_GUID_TAIL.every(
                    (b, i) => header[body + 26 + i] === b,
                );
                if (!tail) {
                    return { ok: false, reason: 'unsupported' };
                }
            }
            fmt = {
                code,
                channels: u16(header, body + 2),
                sampleRate: u32(header, body + 4),
                bits: u16(header, body + 14),
            };
        } else if (id === 'data') {
            if (!fmt) {
                return { ok: false, reason: 'invalid' };
            }
            if (body + size > fileSize) {
                return { ok: false, reason: 'invalid' };
            }
            return validate(fmt, size);
        }
        // 块长度按偶数对齐
        offset = body + size + (size % 2);
    }
    return { ok: false, reason: 'invalid' };
}

function validate(
    fmt: { code: number; channels: number; sampleRate: number; bits: number },
    dataBytes: number,
): WavCheckResult {
    const format =
        fmt.code === WAVE_FORMAT_PCM && fmt.bits === 16
            ? 'pcm16'
            : fmt.code === WAVE_FORMAT_PCM && fmt.bits === 24
            ? 'pcm24'
            : fmt.code === WAVE_FORMAT_FLOAT && fmt.bits === 32
            ? 'float32'
            : undefined;
    if (!format) {
        return { ok: false, reason: 'unsupported' };
    }
    if (fmt.channels !== 1 && fmt.channels !== 2 && fmt.channels !== 4) {
        return { ok: false, reason: 'unsupported' };
    }
    if (
        fmt.sampleRate < PACK_LIMITS.wavMinSampleRate ||
        fmt.sampleRate > PACK_LIMITS.wavMaxSampleRate
    ) {
        return { ok: false, reason: 'unsupported' };
    }
    const frameBytes = fmt.channels * (fmt.bits / 8);
    const seconds = dataBytes / frameBytes / fmt.sampleRate;
    if (dataBytes < frameBytes) {
        return { ok: false, reason: 'invalid' };
    }
    if (seconds > PACK_LIMITS.wavSeconds) {
        return { ok: false, reason: 'tooLong' };
    }
    return {
        ok: true,
        info: {
            format,
            channels: fmt.channels,
            sampleRate: fmt.sampleRate,
            dataBytes,
            seconds,
        },
    };
}

export { checkWavHeader, WAV_HEADER_BYTES };
export type { WavCheckResult, WavInfo };
