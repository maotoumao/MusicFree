import { Platform } from 'react-native';

import { Section } from '@/components/ui/Section';
import { useT } from '@/i18n';

import { SwitchRow } from './SettingRows';

import type { ReactElement } from 'react';

/**
 * 车机与蓝牙分区：在车机 / 蓝牙设备上显示歌词
 * 依赖 Android 媒体会话，iOS 整块不渲染
 */
export function CarSection(): ReactElement | null {
    const t = useT();
    if (Platform.OS !== 'android') {
        return null;
    }
    return (
        <Section title={t('settings.car.section')}>
            <SwitchRow
                configKey="sessionLyric.enabled"
                label={t('settings.car.showLyric')}
                description={t('settings.car.showLyricHint')}
            />
        </Section>
    );
}
