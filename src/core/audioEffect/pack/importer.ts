/**
 * 导入两步走（契约 §5.4）：prepare（复制到缓存 → 解析 → 返回待确认摘要）→ confirm（落盘）/ cancel（清理）
 * Equalizer APO 参数文本走同一流程：先转成只含 manifest 的 .mfeffect，再按包解析，原文件就是这个生成的包
 * 每次导入一个临时目录（缓存下 fx-import-<token>），结束即删；进程被杀留下的残留在启动时清
 */
import {
    copyFile,
    exists,
    hash,
    mkdir,
    read,
    readDir,
    stat,
    unlink,
} from '@dr.pogodin/react-native-fs';

import { createArchive } from '@/infra/archive';
import { readUtf8File } from '@/infra/fileSystem';
import { decodeBase64 } from '@/utils/base64';
import { uriToLocalPath } from '@/utils/media';

import { packSourceOf } from '../catalog';
import { cacheDir, IMPORT_TEMP_PREFIX, importTempDir } from '../paths';
import { parseApo } from '../spec/apo';
import { APO_LIMITS, PACK_LIMITS } from '../spec/limits';
import { buildManifest } from '../spec/packBuild';
import { apoPackId, wavPackId } from '../spec/packId';
import { checkWavHeader, WAV_HEADER_BYTES } from '../spec/wav';

import { analyzePack } from './analyze';

import type { AnalyzedPack } from './analyze';
import type { PackStore } from './packStore';
import type { EngineSupport, PackManifest } from '../spec/types';
import type {
    ConfirmImportResult,
    ImportErrorCode,
    ImportPreview,
    PrepareImportResult,
} from '../types';

interface Session {
    dir: string;
    zipPath: string;
    analyzed: AnalyzedPack;
}

/** zip 的本地文件头魔数 PK\x03\x04 */
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];
/** 单个 wav 转成的包里，IR 的条目名 */
const SINGLE_WAV_ENTRY = 'ir/impulse.wav';

function isWavHead(head: Uint8Array): boolean {
    const text = String.fromCharCode(...head.subarray(0, 12));
    return text.startsWith('RIFF') && text.slice(8, 12) === 'WAVE';
}

/** 单个 wav → 一个卷积预设（设计 §4.4）；旋钮调干湿比，默认偏干（混响类 IR 的常见用法） */
function singleWavManifest(id: string, name: string): PackManifest {
    return buildManifest({
        id,
        name,
        presets: [
            {
                id: 'impulse',
                name,
                kind: 'effect',
                nodes: [
                    {
                        id: 'ir',
                        type: 'convolver',
                        bypass: false,
                        ir: SINGLE_WAV_ENTRY,
                        wet: 0.3,
                        dry: 0.7,
                        normalize: true,
                    },
                ],
                knobs: [
                    {
                        id: 'mix',
                        label: 'Mix',
                        default: 0.3,
                        targets: [
                            { node: 'ir', param: 'wet', from: 0, to: 1 },
                            { node: 'ir', param: 'dry', from: 1, to: 0 },
                        ],
                    },
                ],
            },
        ],
    });
}

function newToken(): string {
    return `${Date.now().toString(36)}${Math.random()
        .toString(36)
        .slice(2, 10)}`;
}

/** 文件名去掉目录与扩展名，作 APO 包名 */
function baseName(fileName: string): string {
    const last = fileName.split(/[/\\]/).pop() ?? '';
    let decoded = last;
    try {
        decoded = decodeURIComponent(last);
    } catch {
        // 解不开就用原样
    }
    return decoded.replace(/\.[^.]*$/, '').trim();
}

async function removeQuietly(path: string): Promise<void> {
    try {
        if (await exists(path)) {
            await unlink(path);
        }
    } catch {
        // 缓存目录里的残留，下次启动再清
    }
}

class PackImporter {
    readonly #store: PackStore;
    readonly #sessions = new Map<string, Session>();

    constructor(store: PackStore) {
        this.#store = store;
    }

    /** @param support 引擎能力：包里的链引用的内置音效 id、链版本按它核对 */
    async prepare(
        uri: string,
        fileName: string | undefined,
        support: EngineSupport,
    ): Promise<PrepareImportResult> {
        const token = newToken();
        const dir = importTempDir(token);
        const fail = async (
            error: ImportErrorCode,
        ): Promise<PrepareImportResult> => {
            await removeQuietly(dir);
            return { ok: false, error };
        };
        try {
            const from = uriToLocalPath(uri);
            // 能先看大小就先看（file:// / 裸路径），超限不必复制；content:// 等 stat 不了的复制后再查
            const before = await stat(from).catch(() => undefined);
            if (before && before.size > PACK_LIMITS.compressedBytes) {
                return await fail('tooLarge');
            }
            await mkdir(dir);
            const source = `${dir}/source`;
            await copyFile(from, source);
            const { size } = await stat(source);
            if (size > PACK_LIMITS.compressedBytes) {
                return await fail('tooLarge');
            }
            const zipPath = await this.#toZip(
                source,
                size,
                dir,
                fileName ?? uri,
            );
            if (typeof zipPath !== 'string') {
                return await fail(zipPath.error);
            }
            const result = await analyzePack(zipPath, `${dir}/ir`, support);
            if (result.ok === false) {
                return await fail(result.error);
            }
            this.#sessions.set(token, { dir, zipPath, analyzed: result.pack });
            return { ok: true, preview: this.#preview(token, result.pack) };
        } catch {
            return fail('failed');
        }
    }

    async confirm(token: string): Promise<ConfirmImportResult> {
        const session = this.#sessions.get(token);
        if (!session) {
            return { ok: false, error: 'expired' };
        }
        this.#sessions.delete(token);
        try {
            const pack = await this.#store.install(
                session.analyzed,
                session.zipPath,
            );
            return { ok: true, packId: pack.id };
        } catch {
            return { ok: false, error: 'failed' };
        } finally {
            await removeQuietly(session.dir);
        }
    }

    async cancel(token: string): Promise<void> {
        const session = this.#sessions.get(token);
        this.#sessions.delete(token);
        if (session) {
            await removeQuietly(session.dir);
        }
    }

    /** 删一个临时文件（深链下载的原文件，prepare 已复制走） */
    /** 删一个临时文件（裸路径或 file:// URI）；删不掉不报错 */
    removeFile(path: string): Promise<void> {
        return removeQuietly(uriToLocalPath(path));
    }

    /** 清掉上次进程留下的导入临时目录（本进程正在用的不动） */
    async cleanupStale(): Promise<void> {
        try {
            const live = new Set([...this.#sessions.values()].map(s => s.dir));
            for (const item of await readDir(cacheDir)) {
                if (
                    item.name.startsWith(IMPORT_TEMP_PREFIX) &&
                    !live.has(item.path)
                ) {
                    await removeQuietly(item.path);
                }
            }
        } catch {
            // 下次再清
        }
    }

    /** 是 zip 就原样用；否则按 APO 文本转成包；都不是 → 错误 */
    async #toZip(
        source: string,
        size: number,
        dir: string,
        fileName: string,
    ): Promise<string | { error: ImportErrorCode }> {
        const head = decodeBase64(await read(source, 12, 0, 'base64'));
        if (ZIP_MAGIC.every((b, i) => head[i] === b)) {
            return source;
        }
        if (isWavHead(head)) {
            return this.#wavToZip(source, size, dir, fileName);
        }
        if (size > APO_LIMITS.bytes) {
            // .txt 多半就是 APO 参数文本，提示太大（与桌面一致）；其他格式说不认识
            return { error: /\.txt$/i.test(fileName) ? 'tooLarge' : 'invalid' };
        }
        let text: string;
        try {
            text = await readUtf8File(source, size);
        } catch {
            return { error: 'invalid' };
        }
        if (text.charCodeAt(0) === 0xfeff) {
            text = text.slice(1);
        }
        const id = apoPackId(text);
        const parsed = parseApo(text, { id, name: baseName(fileName) || id });
        if (parsed.ok === false) {
            return { error: parsed.error };
        }
        const zipPath = `${dir}/apo.mfeffect`;
        await createArchive(zipPath, [
            { name: 'manifest.json', text: JSON.stringify(parsed.manifest) },
        ]);
        return zipPath;
    }

    /** 单个 wav → 只含一个卷积预设的包 */
    async #wavToZip(
        source: string,
        size: number,
        dir: string,
        fileName: string,
    ): Promise<string | { error: ImportErrorCode }> {
        if (size > PACK_LIMITS.wavBytes) {
            return { error: 'tooLarge' };
        }
        const header = await read(source, WAV_HEADER_BYTES, 0, 'base64');
        const wav = checkWavHeader(decodeBase64(header), size);
        if (wav.ok === false) {
            return {
                error: wav.reason === 'tooLong' ? 'irTooLong' : 'invalid',
            };
        }
        // 整个文件的 sha1 作指纹（原生算，不把文件读进 JS）：同一个文件重复导入覆盖，不同文件互不影响
        const id = wavPackId(await hash(source, 'sha1'));
        const manifest = singleWavManifest(id, baseName(fileName) || id);
        const zipPath = `${dir}/wav.mfeffect`;
        await createArchive(zipPath, [
            { name: 'manifest.json', text: JSON.stringify(manifest) },
            { name: SINGLE_WAV_ENTRY, path: source },
        ]);
        return zipPath;
    }

    #preview(token: string, analyzed: AnalyzedPack): ImportPreview {
        const { manifest } = analyzed;
        const pack: ImportPreview['pack'] = {
            id: manifest.id,
            source: packSourceOf(manifest.id),
            name: manifest.name,
        };
        if (manifest.author) pack.author = manifest.author;
        if (manifest.description) pack.description = manifest.description;
        if (manifest.license) pack.license = manifest.license;
        if (manifest.homepage) pack.homepage = manifest.homepage;
        return {
            token,
            pack,
            presets: manifest.presets.map(p => ({
                id: p.id,
                name: p.name,
                kind: p.kind,
            })),
            dropped: analyzed.dropped.map(d => ({ ...d })),
            overwrites: this.#store.has(manifest.id),
        };
    }
}

export { PackImporter };
