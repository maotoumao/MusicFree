/**
 * 导入流程：文件选择 / 深链下载 → 解析预览 → 确认落盘；以及删包
 * 导入前统一过一道闸：平台不支持、引擎不可用时直接拒绝（不弹选择器、不下载）；
 * 内置音效清单没取到（启动时偶发失败）就再取一次，仍取不到按 failed（不知道引擎认哪些内置音效，没法校验）
 */
import { pickFile } from '@/infra/documentPicker';
import { atomStore } from '@/utils/atomStore';
import { normalizeHttpUrl } from '@/utils/url';

import { downloadPack, fileNameOfUrl } from './pack/linkDownload';
import { cacheDir, IMPORT_TEMP_PREFIX } from './paths';
import { pendingImportAtom } from './store';

import type { EngineLink } from './engine';
import type { PackImporter } from './pack/importer';
import type { PackStore } from './pack/packStore';
import type { EngineSupport } from './spec/types';
import type {
    ConfirmImportResult,
    ImportErrorCode,
    PrepareImportResult,
} from './types';

interface ImportFlowDeps {
    importer: PackImporter;
    packs: PackStore;
    engine: EngineLink;
    /** 等 setup 完成，返回当前平台能否用音效 */
    ready: () => Promise<boolean>;
    /** 重新取内置音效清单（并更新目录） */
    reloadBuiltins: () => Promise<void>;
    /** 已安装包变了（导入 / 删除之后） */
    onPacksChanged: () => void;
}

/** 下载进度写进 pendingImport 的最短间隔 */
const PROGRESS_INTERVAL_MS = 100;

type Gate =
    | { ok: true; support: EngineSupport }
    | { ok: false; error: ImportErrorCode };

class ImportFlow {
    readonly #deps: ImportFlowDeps;
    /** 深链导入代次：后来的链接顶替先来的 */
    #linkSeq = 0;
    /** 正在进行的深链下载；被顶替 / 关掉时中止 */
    #download: AbortController | undefined;

    constructor(deps: ImportFlowDeps) {
        this.#deps = deps;
    }

    async prepareImport(
        uri: string,
        fileName?: string,
    ): Promise<PrepareImportResult> {
        const gate = await this.#gate();
        if (gate.ok === false) {
            return gate;
        }
        return this.#deps.importer.prepare(uri, fileName, gate.support);
    }

    async pickAndPrepareImport(): Promise<PrepareImportResult | undefined> {
        // 先判引擎：不支持就别让用户白选一趟文件
        const gate = await this.#gate();
        if (gate.ok === false) {
            return gate;
        }
        const picked = await pickFile();
        if (!picked) {
            return undefined;
        }
        try {
            return await this.#deps.importer.prepare(
                picked.uri,
                picked.name,
                gate.support,
            );
        } finally {
            // 选择器复制到缓存的那份：prepare 已另拷一份，用完即删
            await this.#deps.importer.removeFile(picked.uri);
        }
    }

    async confirmImport(token: string): Promise<ConfirmImportResult> {
        this.#clearPendingFor(token);
        const result = await this.#deps.importer.confirm(token);
        if (result.ok) {
            this.#deps.onPacksChanged();
        }
        return result;
    }

    async cancelImport(token: string): Promise<void> {
        this.#clearPendingFor(token);
        await this.#deps.importer.cancel(token);
    }

    async importFromLink(url: string): Promise<void> {
        const seq = ++this.#linkSeq;
        this.#download?.abort();
        this.#download = undefined;
        // 旧面板已作废：先撤下，再 await 清理它的临时文件
        const stale = atomStore.get(pendingImportAtom);
        if (seq === this.#linkSeq) {
            atomStore.set(pendingImportAtom, null);
        }
        if (stale?.status === 'ready') {
            await this.#deps.importer.cancel(stale.preview.token);
        }
        const gate = await this.#gate();
        if (seq !== this.#linkSeq) {
            return;
        }
        if (gate.ok === false) {
            // 不支持时只提示，不下载
            atomStore.set(pendingImportAtom, {
                status: 'failed',
                error: gate.error,
            });
            return;
        }
        const target = normalizeHttpUrl(url);
        if (!target) {
            atomStore.set(pendingImportAtom, {
                status: 'failed',
                error: 'invalid',
            });
            return;
        }
        const fileName = fileNameOfUrl(target);
        // 本次下载的标识就用本代的代次号：每个链接递增、整次下载不变
        atomStore.set(pendingImportAtom, {
            status: 'downloading',
            id: seq,
            url: target,
            fileName,
            received: 0,
        });
        // 前缀与导入临时目录一致：进程中途被杀时由启动清理兜底
        const file = `${cacheDir}/${IMPORT_TEMP_PREFIX}link-${Date.now().toString(
            36,
        )}-${seq}`;
        const download = new AbortController();
        this.#download = download;
        // 进度节流写入：读循环每块都回调，界面只需约 10 次 / 秒；读满（received = total）那次不节流
        let lastWrite = 0;
        const onProgress = (received: number, total: number | undefined) => {
            // 被顶替 / 取消后还在途的回调不再写：否则会把已清掉的进行态写回来
            if (this.#download !== download) {
                return;
            }
            const now = Date.now();
            if (
                received > 0 &&
                received !== total &&
                now - lastWrite < PROGRESS_INTERVAL_MS
            ) {
                return;
            }
            lastWrite = now;
            atomStore.set(pendingImportAtom, {
                status: 'downloading',
                id: seq,
                url: target,
                fileName,
                received,
                total,
            });
        };
        const outcome = await downloadPack(
            target,
            file,
            download.signal,
            onProgress,
        );
        if (this.#download === download) {
            this.#download = undefined;
        }
        // 写盘那一步中止信号拦不住：写完时已被取消 / 顶替就不再解析整包，直接清理
        const result: PrepareImportResult | undefined =
            outcome === 'aborted' || seq !== this.#linkSeq
                ? undefined
                : outcome === 'ok'
                ? await this.#deps.importer.prepare(
                      file,
                      fileName,
                      gate.support,
                  )
                : { ok: false, error: outcome };
        await this.#deps.importer.removeFile(file);
        if (!result || seq !== this.#linkSeq) {
            // 被后来的链接顶替 / 被关掉：这次的结果作废
            if (result?.ok) {
                await this.#deps.importer.cancel(result.preview.token);
            }
            return;
        }
        atomStore.set(
            pendingImportAtom,
            result.ok
                ? { status: 'ready', preview: result.preview }
                : { status: 'failed', error: result.error },
        );
    }

    async dismissPendingImport(id?: number): Promise<void> {
        // 指名取消某次下载（进度面板）：它已被新链接顶替 / 已下完就什么都不做，免得迟到的取消作废接手的那次
        if (id !== undefined) {
            const pending = atomStore.get(pendingImportAtom);
            if (pending?.status !== 'downloading' || pending.id !== id) {
                return;
            }
        }
        // 顺带作废并中止还在下载的那次
        const seq = ++this.#linkSeq;
        this.#download?.abort();
        this.#download = undefined;
        await this.#dropPendingPreview();
        // 清理期间又来了新链接：它的进行态不能被这里抹掉
        if (seq === this.#linkSeq) {
            atomStore.set(pendingImportAtom, null);
        }
    }

    async deletePack(packId: string): Promise<void> {
        if (!(await this.#deps.ready())) {
            return;
        }
        await this.#deps.packs.remove(packId);
        this.#deps.onPacksChanged();
    }

    /** 导入前置检查；等首条链落定，发链时才报出的不可用码也判得出来 */
    async #gate(): Promise<Gate> {
        const { engine } = this.#deps;
        if (!(await this.#deps.ready())) {
            return { ok: false, error: 'unsupported' };
        }
        if (!engine.support && !engine.isDown) {
            await this.#deps.reloadBuiltins();
        }
        await engine.idle();
        if (engine.isDown) {
            return { ok: false, error: 'engineUnavailable' };
        }
        const support = engine.support;
        return support ? { ok: true, support } : { ok: false, error: 'failed' };
    }

    #clearPendingFor(token: string): void {
        const pending = atomStore.get(pendingImportAtom);
        if (pending?.status === 'ready' && pending.preview.token === token) {
            atomStore.set(pendingImportAtom, null);
        }
    }

    async #dropPendingPreview(): Promise<void> {
        const pending = atomStore.get(pendingImportAtom);
        if (pending?.status === 'ready') {
            await this.#deps.importer.cancel(pending.preview.token);
        }
    }
}

export { ImportFlow };
