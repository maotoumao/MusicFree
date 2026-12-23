import { useEffect } from 'react';

import { showToast } from '@/components/overlay';
import { Section } from '@/components/ui/Section';
import {
    appWidget,
    isAppWidgetSupported,
    useAppWidgetBackgroundOpacity,
    useAppWidgetBackgroundStyle,
    WIDGET_BACKGROUND_OPACITY,
} from '@/core/appWidget';
import { useT } from '@/i18n';

import { ControlledChoiceRow, ControlledSliderRow } from './SettingRows';

import type { AppWidgetBackgroundStyle } from '@/core/appWidget';
import type { ReactElement } from 'react';

/** 桌面小部件分区（仅 Android）：全部小部件共用的背景风格与不透明度 */
export function AppWidgetSection(): ReactElement | null {
    const t = useT();
    const style = useAppWidgetBackgroundStyle();
    const opacity = useAppWidgetBackgroundOpacity();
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
            <ControlledSliderRow
                label={t('settings.appWidget.backgroundOpacity')}
                description={t('settings.appWidget.backgroundOpacityHint')}
                value={opacity}
                min={WIDGET_BACKGROUND_OPACITY.min}
                max={WIDGET_BACKGROUND_OPACITY.max}
                step={WIDGET_BACKGROUND_OPACITY.step}
                format={value => `${Math.round(value)}%`}
                onChangeEnd={next => {
                    appWidget
                        .setBackgroundOpacity(Math.round(next))
                        .catch(() => {
                            showToast(
                                t('settings.appWidget.opacitySaveFailed'),
                                { type: 'error' },
                            );
                        });
                }}
            />
        </Section>
    );
}
