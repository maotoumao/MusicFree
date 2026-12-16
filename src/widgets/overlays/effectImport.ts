/**
 * 音效包导入的命令式编排：解析结果 → 确认面板 → confirmImport / cancelImport → toast 回执
 * 音效页的「导入」与链接导入（深链 / 页内「从链接导入」）共用这一份，两处看到的确认与提示一致
 * 页内选文件解析失败时弹「无法导入」面板（可重新选择）；链接导入的失败仍是 toast（可能在任何页面触发）
 * 脱离组件生命周期执行：用户在确认面板开着时离开页面，结果照样有回执
 */
import { showToast, type OverlayHandle } from '@/components/overlay';
import { audioEffect } from '@/core/audioEffect';
import { t } from '@/i18n';
import { showEffectImportFailedPanel } from '@/widgets/overlays/EffectImportFailedPanel';
import { showEffectImportPanel } from '@/widgets/overlays/EffectImportPanel';

import type {
    ConfirmImportResult,
    EngineStatus,
    ImportErrorCode,
    ImportPreview,
    PrepareImportResult,
} from '@/core/audioEffect';

type ImportFailure =
    | ImportErrorCode
    | Extract<ConfirmImportResult, { ok: false }>['error'];

/** 当前开着的确认面板：新的一次导入顶替它（被顶替的按取消处理） */
let reviewing: OverlayHandle<boolean> | null = null;

/** 一次确认会话：close 提前作废（关掉面板、按取消处理），done 在回执结束后 resolve */
interface ImportReview {
    close: () => void;
    done: Promise<void>;
}

/**
 * 导入失败原因 → 给用户的一句话
 * engineUnavailable 由「非官方安装包」与「缺音效组件」共用：按当前引擎状态选文案，与音效页的说明一致
 */
function importErrorMessage(
    error: ImportFailure,
    status?: EngineStatus,
): string {
    if (
        error === 'engineUnavailable' &&
        (status === 'unlicensed' || status === 'missing')
    ) {
        return t(`audioEffect.unavailable.${status}`);
    }
    return t(`effectImportPanel.error.${error}`);
}

/** 弹确认；确认则落盘，否则清理临时文件；结果用 toast 回执 */
function reviewEffectImport(preview: ImportPreview): ImportReview {
    reviewing?.close(false);
    const handle = showEffectImportPanel(preview);
    reviewing = handle;
    const done = settleReview(handle, preview);
    return { close: () => handle.close(false), done };
}

async function settleReview(
    handle: OverlayHandle<boolean>,
    preview: ImportPreview,
): Promise<void> {
    const accepted = await handle;
    if (reviewing === handle) {
        reviewing = null;
    }
    if (!accepted) {
        await audioEffect.cancelImport(preview.token).catch(() => undefined);
        return;
    }
    let result: ConfirmImportResult;
    try {
        result = await audioEffect.confirmImport(preview.token);
    } catch {
        result = { ok: false, error: 'failed' };
    }
    if (result.ok) {
        showToast(
            t('effectImportPanel.imported', { name: preview.pack.name }),
            { type: 'success' },
        );
    } else {
        showToast(importErrorMessage(result.error), { type: 'error' });
    }
}

/**
 * 接住 pickAndPrepareImport 的结果：失败弹「无法导入」面板，成功进确认；undefined = 用户取消了选文件
 * status：结果出来那一刻的引擎状态（选 engineUnavailable 的文案用）
 * 返回 'retry' = 用户在失败面板上点了「重新选择」
 */
async function handlePreparedImport(
    result: PrepareImportResult | undefined,
    status?: EngineStatus,
): Promise<'retry' | undefined> {
    if (!result) {
        return undefined;
    }
    if (!result.ok) {
        const retry = await showEffectImportFailedPanel({
            message: importErrorMessage(result.error, status),
        });
        return retry ? 'retry' : undefined;
    }
    await reviewEffectImport(result.preview).done;
    return undefined;
}

export { handlePreparedImport, importErrorMessage, reviewEffectImport };
export type { ImportReview };
