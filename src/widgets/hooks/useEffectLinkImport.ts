/**
 * 深链导入（musicfree://effect/...）的界面侧：盯住 core 的 pendingImport，按进行态弹提示 / 确认
 * 挂在 App 根上（DeferredInit），从任何页面打开链接都能弹出；确认 UI 与音效页的导入共用 effectImport
 * - downloading：新一代深链开始——立即关掉上一代还开着的确认面板（core 已作废它的 token），再提示正在下载
 *   （进行态一变就先收起这条提示）
 * - failed：同样先关旧面板，提示原因后 dismiss
 * - ready：弹本代的确认面板；confirmImport / cancelImport 会顺带清掉 pendingImport
 * - null：同样关掉还开着的面板（core 清场即作废）
 * 一代深链 = 从 downloading（或直接 failed）开始、到 ready 结束；core 每接一个新链接都先写 downloading / failed，
 * 所以这两种状态就是「换代」的标志，下载、失败、确认共用这一代的会话
 */
import { useEffect, useRef } from 'react';

import { dismissToast, showToast } from '@/components/overlay';
import {
    audioEffect,
    useEngineStatus,
    usePendingImport,
} from '@/core/audioEffect';
import { useT } from '@/i18n';
import {
    importErrorMessage,
    reviewEffectImport,
    type ImportReview,
} from '@/widgets/overlays/effectImport';

import type { PendingImport } from '@/core/audioEffect';

export function useEffectLinkImport(): void {
    const t = useT();
    const pending = usePendingImport();
    // 与 pending 同一次渲染读到：core 写 failed 之前已落定引擎状态
    const status = useEngineStatus();
    // 同一个进行态只处理一次（StrictMode 双跑 effect、t 变化重跑都不重复弹）
    const handled = useRef<PendingImport | null>(null);
    // 当前这一代深链的确认面板
    const review = useRef<ImportReview | null>(null);
    // 「正在下载」提示：下载有结果（成功 / 失败 / 被顶替或取消）时先收起，不和后面的提示叠在一起
    const downloadToast = useRef<string | null>(null);

    useEffect(() => {
        if (handled.current === pending) {
            return;
        }
        handled.current = pending;
        if (downloadToast.current) {
            dismissToast(downloadToast.current);
            downloadToast.current = null;
        }
        if (pending?.status !== 'ready') {
            // 换代 / 清场：上一代的面板不能在新链接下载 / 失败时还留着可点
            // （null 多半是确认 / 取消后的清场，那时面板已结算，再关一次是空操作）
            review.current?.close();
            review.current = null;
        }
        if (!pending) {
            return;
        }
        if (pending.status === 'downloading') {
            downloadToast.current = showToast(
                t('effectImportPanel.downloading'),
                { type: 'info' },
            );
            return;
        }
        if (pending.status === 'failed') {
            showToast(importErrorMessage(pending.error, status), {
                type: 'error',
            });
            audioEffect.dismissPendingImport().catch(() => undefined);
            return;
        }
        const current = reviewEffectImport(pending.preview);
        review.current = current;
        current.done
            .catch(() => undefined)
            .finally(() => {
                if (review.current === current) {
                    review.current = null;
                }
            });
    }, [pending, status, t]);
}
