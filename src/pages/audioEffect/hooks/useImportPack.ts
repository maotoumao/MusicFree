/**
 * 「导入音效包」：选文件 → 解析 → 确认面板（与深链共用 effectImport）
 * importing 只覆盖选文件 + 解析这段（入口行转圈）；确认面板弹出前就结束
 */
import { useCallback, useRef, useState } from 'react';

import { showToast } from '@/components/overlay';
import { audioEffect, useEngineStatus } from '@/core/audioEffect';
import {
    handlePreparedImport,
    importErrorMessage,
} from '@/widgets/overlays/effectImport';

export function useImportPack(): { importing: boolean; start: () => void } {
    const [importing, setImporting] = useState(false);
    // 连点防重入：state 要等下一次渲染才生效
    const busy = useRef(false);
    // 结果是异步回来的：按回来那一刻的引擎状态选「不支持」的文案
    const engineStatus = useEngineStatus();
    const status = useRef(engineStatus);
    status.current = engineStatus;

    const start = useCallback(() => {
        if (busy.current) {
            return;
        }
        busy.current = true;
        setImporting(true);
        const finish = () => {
            busy.current = false;
            setImporting(false);
        };
        audioEffect
            .pickAndPrepareImport()
            .then(result => {
                finish();
                return handlePreparedImport(result, status.current);
            })
            .catch(() => {
                finish();
                showToast(importErrorMessage('failed'), { type: 'error' });
            });
    }, []);

    return { importing, start };
}
