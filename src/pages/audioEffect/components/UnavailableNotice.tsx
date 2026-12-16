/**
 * 音效不可用时整页只放这一条说明：不支持的设备 / 非官方安装包 / 缺音效组件
 * 不给任何音效控件，导入入口也不出现；非官方安装包 / 缺组件时补一句「仍以原声播放」，再给一个「返回」
 */
import { StyleSheet } from 'react-native';

import { ContentUnavailable } from '@/components/ui/ContentUnavailable';
import { useT } from '@/i18n';

import type { EngineStatus } from '@/core/audioEffect';

type UnavailableReason =
    | 'unsupported'
    | Exclude<EngineStatus, 'ready' | 'pending'>;

interface UnavailableNoticeProps {
    reason: UnavailableReason;
    onBack: () => void;
}

function UnavailableNotice({ reason, onBack }: UnavailableNoticeProps) {
    const t = useT();
    const hint =
        reason === 'unlicensed'
            ? t('audioEffect.unavailable.unlicensedHint')
            : reason === 'missing'
            ? t('audioEffect.unavailable.missingHint')
            : undefined;
    const description = hint
        ? `${hint}\n${t('audioEffect.unavailable.originalPlayback')}`
        : undefined;
    return (
        <ContentUnavailable
            icon="sliders-vertical"
            title={t(`audioEffect.unavailable.${reason}`)}
            description={description}
            action={{ label: t('common.back'), onPress: onBack }}
            style={styles.root}
        />
    );
}

const styles = StyleSheet.create({
    root: {
        flex: 1,
    },
});

export { UnavailableNotice };
export type { UnavailableReason };
