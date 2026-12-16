/**
 * 导出 .mfeffect 并打开系统分享面板；导出或分享失败给一条 toast，用户取消分享不提示
 */
import { useCallback } from 'react';

import { showToast } from '@/components/overlay';
import { useT } from '@/i18n';
import { shareFile } from '@/infra/share';

/** .mfeffect 是自定义扩展名，没有登记的 MIME 类型 */
const MFEFFECT_MIME = 'application/octet-stream';

export function useShareExport(): (
    exporter: () => Promise<string>,
    title: string,
) => void {
    const t = useT();
    return useCallback(
        (exporter, title) => {
            exporter()
                .then(path => shareFile(path, MFEFFECT_MIME, title))
                .catch(() => {
                    showToast(t('audioEffect.exportFailed'), { type: 'error' });
                });
        },
        [t],
    );
}
