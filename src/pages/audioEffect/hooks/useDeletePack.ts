/**
 * 删除已安装的音效包：先二次确认（正在用的预设会被停用），结果用 toast 回执
 */
import { useCallback } from 'react';

import { showToast } from '@/components/overlay';
import { audioEffect } from '@/core/audioEffect';
import { useT } from '@/i18n';
import { showConfirmDialog } from '@/widgets/overlays/ConfirmDialog';

import type { InstalledPackSummary } from '@/core/audioEffect';

export function useDeletePack(): (pack: InstalledPackSummary) => void {
    const t = useT();
    return useCallback(
        pack => {
            showConfirmDialog({
                title: t('audioEffect.pack.deleteTitle'),
                message: t('audioEffect.pack.deleteMessage', {
                    name: pack.name,
                }),
                confirmText: t('common.delete'),
                danger: true,
            })
                .then(async ok => {
                    if (!ok) {
                        return;
                    }
                    await audioEffect.deletePack(pack.id);
                    showToast(t('feedback.deleted'), { type: 'success' });
                })
                .catch(() => {
                    showToast(t('feedback.operationFailed'), {
                        type: 'error',
                    });
                });
        },
        [t],
    );
}
