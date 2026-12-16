/**
 * 链接导入（深链 musicfree://effect/...，或音效页「从链接导入」）的界面侧：盯住 core 的 pendingImport，按进行态弹进度 / 确认
 * 挂在 App 根上（DeferredInit），从任何页面打开链接都能弹出；确认 UI 与音效页的导入共用 effectImport
 * - downloading：新一代链接开始——立即关掉上一代还开着的确认面板（core 已作废它的 token），打开下载进度面板
 *   （进度面板自己订阅进度；用户取消 / 关掉它 = dismissPendingImport(打开时的下载 id)，只中止那次下载）
 * - failed：同样先关旧面板，提示原因后 dismiss
 * - ready：弹本代的确认面板；confirmImport / cancelImport 会顺带清掉 pendingImport
 * - null：同样关掉还开着的面板（core 清场即作废）
 * 进度面板只在进行态离开 downloading 时由这里关闭：下载多久它就留多久，不会像定时 toast 那样先消失
 * 一代链接 = 从 downloading（或直接 failed）开始、到 ready 结束；core 每接一个新链接都先写 downloading / failed，
 * 所以这两种状态就是「换代」的标志，下载、失败、确认共用这一代的会话
 */
import { useEffect, useRef } from 'react';

import { showToast, type OverlayHandle } from '@/components/overlay';
import {
    audioEffect,
    useEngineStatus,
    usePendingImport,
} from '@/core/audioEffect';
import {
    showEffectDownloadPanel,
    type EffectDownloadResult,
} from '@/widgets/overlays/EffectDownloadPanel';
import {
    importErrorMessage,
    reviewEffectImport,
    type ImportReview,
} from '@/widgets/overlays/effectImport';

import type { PendingImport } from '@/core/audioEffect';

export function useEffectLinkImport(): void {
    const pending = usePendingImport();
    // 与 pending 同一次渲染读到：core 写 failed 之前已落定引擎状态
    const status = useEngineStatus();
    // 同一个进行态只处理一次（StrictMode 双跑 effect 不重复弹）
    const handled = useRef<PendingImport | null>(null);
    // 当前这一代链接的确认面板
    const review = useRef<ImportReview | null>(null);
    // 下载进度面板：一次下载开一个，进度更新不重开；id 是它打开时绑定的那次下载
    const download = useRef<{
        id: number;
        handle: OverlayHandle<EffectDownloadResult>;
    } | null>(null);

    useEffect(() => {
        if (handled.current === pending) {
            return;
        }
        handled.current = pending;
        if (pending?.status !== 'ready') {
            // 换代 / 清场：上一代的面板不能在新链接下载 / 失败时还留着可点
            // （null 多半是确认 / 取消后的清场，那时面板已结算，再关一次是空操作）
            review.current?.close();
            review.current = null;
        }
        if (pending?.status === 'downloading') {
            if (download.current?.id === pending.id) {
                return;
            }
            // 没经过清场就换了一次下载（两次写入并进同一次渲染）：旧面板绑着旧 id，换一个
            download.current?.handle.close('done');
            const id = pending.id;
            const handle = showEffectDownloadPanel();
            download.current = { id, handle };
            handle
                .then(result => {
                    const current = download.current?.handle === handle;
                    if (current) {
                        download.current = null;
                    }
                    // 只取消自己这次下载：面板已被换下，或取消迟到、新链接已接手时，core 按 id 判出不是它
                    if (result !== 'done' && current) {
                        audioEffect
                            .dismissPendingImport(id)
                            .catch(() => undefined);
                    }
                })
                .catch(() => undefined);
            return;
        }
        // 下载有了结果（成功 / 失败 / 被取消）：先收起进度面板，不和后面的确认 / 提示叠在一起
        if (download.current) {
            const { handle } = download.current;
            download.current = null;
            handle.close('done');
        }
        if (!pending) {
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
    }, [pending, status]);
}
