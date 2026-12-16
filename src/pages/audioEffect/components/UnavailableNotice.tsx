/**
 * 音效不可用时整页只放这一条说明：不支持的设备 / 非官方安装包 / 缺音效组件
 * 不给任何控件，导入入口也不出现
 */
import { StyleSheet } from 'react-native';

import { ContentUnavailable } from '@/components/ui/ContentUnavailable';
import { useT } from '@/i18n';

import type { EngineStatus } from '@/core/audioEffect';

type UnavailableReason =
    | 'unsupported'
    | Exclude<EngineStatus, 'ready' | 'pending'>;

export function UnavailableNotice({ reason }: { reason: UnavailableReason }) {
    const t = useT();
    const description =
        reason === 'unlicensed'
            ? t('audioEffect.unavailable.unlicensedHint')
            : reason === 'missing'
            ? t('audioEffect.unavailable.missingHint')
            : undefined;
    return (
        <ContentUnavailable
            icon="sliders-vertical"
            title={t(`audioEffect.unavailable.${reason}`)}
            description={description}
            style={styles.root}
        />
    );
}

const styles = StyleSheet.create({
    root: {
        flex: 1,
    },
});
