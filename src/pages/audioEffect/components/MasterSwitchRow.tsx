/**
 * 总开关行：关 = 直通（各项选择都保留），整行可点
 */
import { ListItem } from '@/components/ui/ListItem';
import { Switch } from '@/components/ui/Switch';
import { Text } from '@/components/ui/Text';
import { audioEffect, useAudioEffectEnabled } from '@/core/audioEffect';
import { useT } from '@/i18n';

export function MasterSwitchRow() {
    const t = useT();
    const enabled = useAudioEffectEnabled();
    const label = t('audioEffect.enabled');
    const toggle = (next: boolean) => audioEffect.setEnabled(next);
    return (
        <ListItem
            title={<Text weight="medium">{label}</Text>}
            // 与设置页开关行同一做法：尾部进入行主体，点开关由它自己接、点别处由行接
            trailing={
                <Switch
                    checked={enabled}
                    onChange={toggle}
                    dense
                    accessibilityLabel={label}
                />
            }
            trailingInline
            dense
            onPress={() => toggle(!enabled)}
            accessibilityChecked={enabled}
            accessibilityLabel={label}
        />
    );
}
