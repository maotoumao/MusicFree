/**
 * 深链导入的下载：把 .mfeffect 下到缓存，全程有界
 * - 走 expo/fetch 的流式响应：边读边数字节，超过 20 MB 立即中止；非 2xx 不读正文直接中止
 *   （RNFS downloadFile 在非 2xx 时会把整个错误正文无界读进内存，且只能在 2xx 的读循环里中止）
 * - 总时长上限（连接 + 下载）；调用方可经 signal 中止（被后来的链接顶替 / 用户关掉）
 * - 读满后一次写盘：上限 20 MB，内存可接受
 */
import { writeFile } from '@dr.pogodin/react-native-fs';
import { fetch } from 'expo/fetch';

import { PACK_LIMITS } from '../spec/limits';

type DownloadOutcome = 'ok' | 'tooLarge' | 'network' | 'aborted';

/** 下载进度：received 已收到的字节；total 响应头声明的总大小（没声明为 undefined） */
type DownloadProgress = (received: number, total: number | undefined) => void;

/** 连接 + 下载的总时长上限 */
const TOTAL_TIMEOUT_MS = 60_000;

const BASE64_CHARS =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** 字节 → base64（RNFS 写二进制只收 base64）；分块拼接，避免大数组一次性 apply */
function encodeBase64(bytes: Uint8Array): string {
    const parts: string[] = [];
    const CHUNK = 3 * 4096;
    for (let start = 0; start < bytes.length; start += CHUNK) {
        const end = Math.min(start + CHUNK, bytes.length);
        let out = '';
        for (let i = start; i < end; i += 3) {
            const a = bytes[i]!;
            const b = i + 1 < end ? bytes[i + 1]! : 0;
            const c = i + 2 < end ? bytes[i + 2]! : 0;
            const n = a * 65536 + b * 256 + c;
            out += BASE64_CHARS[Math.floor(n / 262144) % 64]!;
            out += BASE64_CHARS[Math.floor(n / 4096) % 64]!;
            out += i + 1 < end ? BASE64_CHARS[Math.floor(n / 64) % 64]! : '=';
            out += i + 2 < end ? BASE64_CHARS[n % 64]! : '=';
        }
        parts.push(out);
    }
    return parts.join('');
}

function concat(chunks: readonly Uint8Array[], total: number): Uint8Array {
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.length;
    }
    return out;
}

/**
 * @param signal 调用方中止（返回 aborted）
 * @param onProgress 拿到响应头时报一次 0，之后每读到一块报一次（received 单调递增）
 */
async function downloadPack(
    url: string,
    toFile: string,
    signal?: AbortSignal,
    onProgress?: DownloadProgress,
): Promise<DownloadOutcome> {
    const max = PACK_LIMITS.compressedBytes;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort);
    const timer = setTimeout(abort, TOTAL_TIMEOUT_MS);
    try {
        if (signal?.aborted) {
            return 'aborted';
        }
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) {
            return 'network';
        }
        // 压缩传输（content-encoding 非 identity）时 content-length 是压缩后的长度，读到的却是解压后的字节：按「总量未知」
        const encoding = res.headers
            .get('content-encoding')
            ?.trim()
            .toLowerCase();
        const encoded = !!encoding && encoding !== 'identity';
        // 没有这个头时 Number(null) 是 0：只认正数，0 / 非法值按「总量未知」
        const declared = encoded
            ? NaN
            : Number(res.headers.get('content-length'));
        const size =
            Number.isFinite(declared) && declared > 0 ? declared : undefined;
        if (size !== undefined && size > max) {
            return 'tooLarge';
        }
        const reader = res.body?.getReader();
        if (!reader) {
            return 'network';
        }
        onProgress?.(0, size);
        const chunks: Uint8Array[] = [];
        let total = 0;
        for (;;) {
            const { done, value } = await reader.read();
            if (done) {
                break;
            }
            total += value.length;
            if (total > max) {
                return 'tooLarge';
            }
            chunks.push(value);
            onProgress?.(total, size);
        }
        await writeFile(toFile, encodeBase64(concat(chunks, total)), 'base64');
        return 'ok';
    } catch {
        return signal?.aborted ? 'aborted' : 'network';
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        // 提前返回（非 2xx / 超限）时撤掉还在进行的请求；已正常结束时 abort 无副作用
        controller.abort();
    }
}

/** 深链地址的末段作文件名（APO 文本用它作包名） */
function fileNameOfUrl(url: string): string {
    return (
        url
            .replace(/[?#].*$/, '')
            .split('/')
            .pop() || 'effect.mfeffect'
    );
}

export { downloadPack, encodeBase64, fileNameOfUrl };
export type { DownloadOutcome, DownloadProgress };
