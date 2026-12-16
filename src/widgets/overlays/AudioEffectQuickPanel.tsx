/**
 * 音效快捷面板（播放页入口）：标题 + 总开关；「均衡器」「音效」两行显示当前选择，点了在上面叠开选择面板；
 * 最后是「打开调音台」进音效设置页
 * 总开关关着时两行变淡、不可点（开关本身照常可拨）
 * 引擎不是 ready（未授权 / 缺组件 / 探测中）时入口不弹这个面板、直接进页面，由页面解释（见 useOpenAudioEffect）
 * 面板渲染在 OverlayHost 里（导航树之外），跳页走 navigationRef
 */
import { Pressable, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { usePressFade } from '@/components/hooks/usePressFade';
import { definePanel } from '@/components/overlay';
import { Button } from '@/components/ui/Button';
import { Icon } from '@/components/ui/Icon';
import { SoundMark } from '@/components/ui/SoundMark';
import { Switch } from '@/components/ui/Switch';
import { Text } from '@/components/ui/Text';
import {
    audioEffect,
    useAudioEffectEnabled,
    useCurrentEffectId,
    useEffectPresets,
    useEqPresetId,
    useEqPresets,
} from '@/core/audioEffect';
import { borderWidth, layout, opacity, space, useColors } from '@/design';
import { useT } from '@/i18n';
import { navigationRef } from '@/infra/navigation';
import { EqMiniCurve } from '@/widgets/audioEffect/EqMiniCurve';
import { soundMarkKindOf } from '@/widgets/audioEffect/soundMarkKind';
import { usePresetLabel } from '@/widgets/hooks/usePresetLabel';
import { showEffectPickerPanel } from '@/widgets/overlays/EffectPickerPanel';
import { showEqPresetPanel } from '@/widgets/overlays/EqPresetPanel';

import type { OverlayProps } from '@/components/overlay';
import type { ReactElement } from 'react';

/** 行首小图的宽：迷你曲线与音效小图同宽，两行标签对齐 */
const MARK_WIDTH = space['3xl'];
const MARK_HEIGHT = space.xl;

interface QuickRowProps {
    mark: ReactElement;
    label: string;
    value: string;
    disabled: boolean;
    separatorBefore?: boolean;
    onPress: () => void;
}

/** 一行：小图 + 标签 + 行尾当前值 ›；整行可点 */
function QuickRow({
    mark,
    label,
    value,
    disabled,
    separatorBefore = false,
    onPress,
}: QuickRowProps) {
    const colors = useColors();
    const { overlayStyle, onPressIn, onPressOut } = usePressFade();
    return (
        <Pressable
            onPress={disabled ? undefined : onPress}
            onPressIn={disabled ? undefined : onPressIn}
            onPressOut={disabled ? undefined : onPressOut}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityValue={{ text: value }}
            accessibilityState={{ disabled }}
            style={[
                styles.row,
                separatorBefore
                    ? {
                          borderTopWidth: borderWidth.hairline,
                          borderTopColor: colors.border,
                      }
                    : null,
                disabled ? styles.disabled : null,
            ]}
        >
            <Animated.View
                pointerEvents="none"
                style={[
                    StyleSheet.absoluteFill,
                    { backgroundColor: colors.ripple },
                    overlayStyle,
                ]}
            />
            <View style={styles.mark}>{mark}</View>
            <Text
                size="md"
                weight="medium"
                numberOfLines={1}
                style={styles.label}
            >
                {label}
            </Text>
            <Text
                size="sm"
                color="textSecondary"
                numberOfLines={1}
                style={styles.value}
            >
                {value}
            </Text>
            <Icon name="chevron-right" size="sm" color="textSecondary" />
        </Pressable>
    );
}

function AudioEffectQuickPanelView({ close }: OverlayProps<void, void>) {
    const t = useT();
    const presetLabel = usePresetLabel();
    const enabled = useAudioEffectEnabled();
    const eqPresetId = useEqPresetId();
    const eqPresets = useEqPresets();
    // 只订阅选中的 id 与列表：拖旋钮时面板不重渲染
    const effectId = useCurrentEffectId();
    const effectPresets = useEffectPresets();

    const eqPreset = eqPresets.find(p => p.id === eqPresetId);
    const eqName = eqPreset
        ? presetLabel(eqPreset)
        : t('media.audioEffect.custom');
    const effect = effectPresets.find(p => p.id === effectId);
    const effectName = effect
        ? presetLabel(effect)
        : t('media.audioEffect.none');
    const disabled = !enabled;
    const label = t('media.audioEffect.title');

    const openPage = () => {
        close();
        navigationRef.navigate('AudioEffect');
    };
    const managePacks = () => {
        close();
        navigationRef.navigate('AudioEffect', { tab: 'packs' });
    };

    return (
        <View>
            <View style={styles.header}>
                <Text
                    size="xl"
                    weight="bold"
                    numberOfLines={1}
                    accessibilityRole="header"
                    style={styles.title}
                >
                    {label}
                </Text>
                <Switch
                    checked={enabled}
                    onChange={next => audioEffect.setEnabled(next)}
                    accessibilityLabel={t('audioEffect.enabled')}
                />
            </View>
            <QuickRow
                mark={
                    <EqMiniCurve
                        presetId={eqPresetId}
                        width={MARK_WIDTH}
                        height={MARK_HEIGHT}
                    />
                }
                label={t('audioEffectQuickPanel.equalizer')}
                value={eqName}
                disabled={disabled}
                onPress={() => showEqPresetPanel()}
            />
            <QuickRow
                mark={
                    <SoundMark
                        kind={soundMarkKindOf(effect ?? null)}
                        color="primary"
                        height={MARK_HEIGHT}
                    />
                }
                label={t('audioEffectQuickPanel.effect')}
                value={effectName}
                disabled={disabled}
                separatorBefore
                onPress={() =>
                    showEffectPickerPanel({ onManagePacks: managePacks })
                }
            />
            <View style={styles.footer}>
                <Button
                    variant="filled"
                    tone="neutral"
                    size="lg"
                    icon="external-link"
                    onPress={openPage}
                >
                    {t('audioEffectQuickPanel.openPage')}
                </Button>
            </View>
        </View>
    );
}

/** 打开音效快捷面板 */
const showAudioEffectQuickPanel = definePanel<void, void>(
    AudioEffectQuickPanelView,
);

const styles = StyleSheet.create({
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: layout.screenGutter,
        minHeight: layout.hitTarget,
        marginBottom: space.sm,
    },
    title: {
        flex: 1,
        marginRight: space.sm,
    },
    row: {
        minHeight: layout.listRowMinHeight,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingHorizontal: layout.screenGutter,
        paddingVertical: space.md,
    },
    disabled: {
        opacity: opacity.disabled,
    },
    mark: {
        width: MARK_WIDTH,
        alignItems: 'center',
    },
    label: {
        flexShrink: 0,
    },
    value: {
        flex: 1,
        textAlign: 'right',
    },
    footer: {
        paddingHorizontal: layout.screenGutter,
        paddingTop: space.lg,
    },
});

export { showAudioEffectQuickPanel };
