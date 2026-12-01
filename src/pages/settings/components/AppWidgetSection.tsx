import { useEffect } from 'react';

import { showToast } from '@/components/overlay';
import { Section } from '@/components/ui/Section';
import {
    appWidget,
    isAppWidgetSupported,
    useAppWidgetBackgroundStyle,
} from '@/core/appWidget';
import { useT } from '@/i18n';

import { ControlledChoiceRow } from './SettingRows';

import type { AppWidgetBackgroundStyle } from '@/core/appWidget';
import type { ReactElement } from 'react';

/** 桌面小部件分区（仅 Android）：全部小部件共用的背景风格 */
export function AppWidgetSection(): ReactElement | null {
    const t = useT();
    const style = useAppWidgetBackgroundStyle();
    useEffect(() => {
        if (!isAppWidgetSupported) {
            return;
        }
        // 读不到就停在默认值上，下次进设置再读
        appWidget.load().catch(() => {});
    }, []);
    if (!isAppWidgetSupported) {
        return null;
    }
    return (
        <Section title={t('settings.appWidget.section')}>
            <ControlledChoiceRow<AppWidgetBackgroundStyle>
                label={t('settings.appWidget.backgroundStyle')}
                description={t('settings.appWidget.backgroundStyleHint')}
                options={[
                    {
                        value: 'system',
                        label: t(
                            'settings.appWidget.backgroundStyleOption.system',
                        ),
                    },
                    {
                        value: 'cover',
                        label: t(
                            'settings.appWidget.backgroundStyleOption.cover',
                        ),
                    },
                ]}
                value={style}
                onChange={next => {
                    appWidget.setBackgroundStyle(next).catch(() => {
                        showToast(t('settings.appWidget.saveFailed'), {
                            type: 'error',
                        });
                    });
                }}
            />
        </Section>
    );
}
