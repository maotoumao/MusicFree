/**
 * 悬浮歌词设置面板里的行：滑杆行、开关行
 */
import { StyleSheet, View } from 'react-native';

import { useSliderPreview } from '@/components/hooks/useSliderPreview';
import { ListItem } from '@/components/ui/ListItem';
import { Slider } from '@/components/ui/Slider';
import { Switch } from '@/components/ui/Switch';
import { Text } from '@/components/ui/Text';
import { layout, space } from '@/design';

/**
 * 标签 + 实时数值 + 滑杆的一行
 *
 * 单独成组件而不是内联进面板：拖动中每帧要刷新数值，挂在面板上会把整张表连预览一起重渲
 */
function SliderRow({
    label,
    value,
    min,
    max,
    step,
    format,
    onChangeEnd,
}: {
    label: string;
    value: number;
    min: number;
    max: number;
    step: number;
    /** 值 → 展示文案；拖动中喂的是手势值，故不能在外面提前算好 */
    format: (value: number) => string;
    onChangeEnd: (value: number) => void;
}) {
    const preview = useSliderPreview(value, { onChangeEnd });
    return (
        <View style={styles.row}>
            <Text style={styles.label}>{label}</Text>
            <Text size="sm" color="textSecondary">
                {format(preview.displayValue)}
            </Text>
            <Slider
                style={styles.slider}
                value={value}
                min={min}
                max={max}
                step={step}
                onChange={preview.onChange}
                onChangeEnd={preview.onChangeEnd}
                onChangeCancel={preview.onChangeCancel}
                accessibilityLabel={label}
                // 朗读已提交值而非拖动值：读屏用的是加减档（只走 onChangeEnd）
                accessibilityValueText={format(value)}
            />
        </View>
    );
}

/** 整行可点的开关 */
function SwitchRow({
    label,
    checked,
    onChange,
}: {
    label: string;
    checked: boolean;
    onChange: (next: boolean) => void;
}) {
    return (
        <View style={styles.bleedRow}>
            <ListItem
                title={<Text>{label}</Text>}
                trailing={
                    <Switch
                        checked={checked}
                        onChange={onChange}
                        dense
                        accessibilityLabel={label}
                    />
                }
                trailingInline
                dense
                onPress={() => onChange(!checked)}
                accessibilityChecked={checked}
                accessibilityLabel={label}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        minHeight: layout.hitTarget,
    },
    label: {
        flexShrink: 0,
    },
    slider: {
        flex: 1,
    },
    // ListItem 自带行内边距，抵消面板的横向留白：文字与其余项对齐，按压反馈整行贯通
    bleedRow: {
        marginHorizontal: -space.lg,
    },
});

export { SliderRow, SwitchRow };
