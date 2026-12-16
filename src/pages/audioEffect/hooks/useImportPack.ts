/**
 * 「导入」：先选来源（从文件 / 从链接），再走与深链共用的确认流程（effectImport）
 * - 从文件：选文件 → 解析 → 确认面板；解析失败弹「无法导入」，可直接重新选择
 * - 从链接：输入框收链接后交给 core 的 importFromLink；下载进度、确认、失败提示都由
 *   App 根上的 useEffectLinkImport 接住（与深链同一条路）
 * importing 只覆盖选文件 + 解析这段（按钮转圈）；确认面板弹出前就结束
 */
import { useCallback, useRef, useState } from 'react';

import { showToast } from '@/components/overlay';
import { audioEffect, useEngineStatus } from '@/core/audioEffect';
import { useT } from '@/i18n';
import { normalizeHttpUrl } from '@/utils/url';
import { showActionSheetPanel } from '@/widgets/overlays/ActionSheetPanel';
import {
    handlePreparedImport,
    importErrorMessage,
} from '@/widgets/overlays/effectImport';
import { showTextPromptPanel } from '@/widgets/overlays/TextPromptPanel';

interface ImportPack {
    importing: boolean;
    /** 打开来源选择（从文件 / 从链接） */
    chooseSource: () => void;
}

export function useImportPack(): ImportPack {
    const t = useT();
    const [importing, setImporting] = useState(false);
    // 连点防重入：state 要等下一次渲染才生效
    const busy = useRef(false);
    // 结果是异步回来的：按回来那一刻的引擎状态选「不支持」的文案
    const engineStatus = useEngineStatus();
    const status = useRef(engineStatus);
    status.current = engineStatus;

    const fromFile = useCallback(() => {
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
            .then(next => {
                if (next === 'retry') {
                    fromFile();
                }
            })
            .catch(() => {
                finish();
                showToast(importErrorMessage('failed'), { type: 'error' });
            });
    }, []);

    const fromLink = useCallback(() => {
        showTextPromptPanel<void>({
            title: t('audioEffect.pack.linkPrompt.title'),
            placeholder: t('audioEffect.pack.linkPrompt.placeholder'),
            inputMode: 'url',
            autoCapitalize: 'none',
            autoCorrect: false,
            onSubmit: async value => {
                const url = normalizeHttpUrl(value.trim());
                if (!url) {
                    showToast(t('audioEffect.pack.linkPrompt.invalid'), {
                        type: 'error',
                    });
                    return { ok: false };
                }
                // 不等下载：进度面板马上接上，面板收起
                audioEffect.importFromLink(url).catch(() => undefined);
                return { ok: true, result: undefined };
            },
        });
    }, [t]);

    const chooseSource = useCallback(() => {
        showActionSheetPanel({
            items: [
                {
                    icon: 'folder-open',
                    label: t('audioEffect.pack.importFromFile'),
                    onPress: fromFile,
                },
                {
                    icon: 'link',
                    label: t('audioEffect.pack.importFromLink'),
                    onPress: fromLink,
                },
            ],
        });
    }, [t, fromFile, fromLink]);

    return { importing, chooseSource };
}
