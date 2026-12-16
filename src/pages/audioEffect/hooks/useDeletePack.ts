/**
 * 删除已安装的音效包：先二次确认，结果用 toast 回执
 * 正文分两种：包里有预设正在用（删后均衡切回自定义、音效改为无，与 core 的回落一致）/ 没在用
 */
import { useCallback } from 'react';

import { showToast } from '@/components/overlay';
import {
    audioEffect,
    useCurrentEffectId,
    useEqPresetId,
} from '@/core/audioEffect';
import { useT } from '@/i18n';
import { showConfirmDialog } from '@/widgets/overlays/ConfirmDialog';

import type { InstalledPackSummary } from '@/core/audioEffect';

export function useDeletePack(): (pack: InstalledPackSummary) => void {
    const t = useT();
    const eqPresetId = useEqPresetId();
    const effectId = useCurrentEffectId();
    return useCallback(
        pack => {
            const inUse = pack.presets.some(
                preset => preset.id === eqPresetId || preset.id === effectId,
            );
            showConfirmDialog({
                title: t('audioEffect.pack.deleteTitle', { name: pack.name }),
                message: inUse
                    ? t('audioEffect.pack.deleteInUse')
                    : t('audioEffect.pack.deleteNotInUse'),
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
        [t, eqPresetId, effectId],
    );
}
