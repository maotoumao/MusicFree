/**
 * 音效快捷面板（播放页入口）：标题；「均衡器」「音效」两行显示当前选择，点了在上面叠开选择面板；「音量提升」直接在这里拖；
 * 最后是「打开调音台」进音效设置页
 * 没有总开关：均衡选「原声」、音效选「无」、音量提升归 0 即关闭
 * 引擎不是 ready（未授权 / 缺组件 / 探测中）时入口不弹这个面板、直接进页面，由页面解释（见 useOpenAudioEffect）
 * 面板渲染在 OverlayHost 里（导航树之外），跳页走 navigationRef
 */
import { Pressable, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { usePressFade } from '@/components/hooks/usePressFade';
import { definePanel } from '@/components/overlay';
import { Button } from '@/components/ui/Button';
import { Icon } from '@/components/ui/Icon';
import { Text } from '@/components/ui/Text';
import {
    useCurrentEffectId,
    useEffectPresets,
    useEqPresetId,
    useEqPresets,
} from '@/core/audioEffect';
import { borderWidth, layout, space, useColors } from '@/design';
import { useT } from '@/i18n';
import { navigationRef } from '@/infra/navigation';
import { effectIconOf } from '@/widgets/audioEffect/effectIcon';
import { EqMiniCurve } from '@/widgets/audioEffect/EqMiniCurve';
import { VolumeBoostRow } from '@/widgets/audioEffect/VolumeBoostRow';
import { CastLatencyNotice } from '@/widgets/cast/CastLatencyNotice';
import { usePresetLabel } from '@/widgets/hooks/usePresetLabel';
import { showEffectPickerPanel } from '@/widgets/overlays/EffectPickerPanel';
import { showEqPresetPanel } from '@/widgets/overlays/EqPresetPanel';

import type { OverlayProps } from '@/components/overlay';
import type { ReactElement } from 'react';

/** 行首小图的宽：迷你曲线与音效图标占同宽的一格，两行标签对齐 */
const MARK_WIDTH = space['3xl'];
const MARK_HEIGHT = space.xl;

interface QuickRowProps {
    mark: ReactElement;
    label: string;
    value: string;
    separatorBefore?: boolean;
    onPress: () => void;
}

/** 一行：小图 + 标签 + 行尾当前值 ›；整行可点 */
function QuickRow({
    mark,
    label,
    value,
    separatorBefore = false,
    onPress,
}: QuickRowProps) {
    const colors = useColors();
    const { overlayStyle, onPressIn, onPressOut } = usePressFade();
    return (
        <Pressable
            onPress={onPress}
            onPressIn={onPressIn}
            onPressOut={onPressOut}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityValue={{ text: value }}
            style={[
                styles.row,
                separatorBefore
                    ? {
                          borderTopWidth: borderWidth.hairline,
                          borderTopColor: colors.border,
                      }
                    : null,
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
    const colors = useColors();
    const presetLabel = usePresetLabel();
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
            </View>
            {/* 投放时音效要过几秒才听得到：标题下一行小字说明，免得以为没生效 */}
            <CastLatencyNotice style={styles.castNotice} />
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
                onPress={() => showEqPresetPanel()}
            />
            <QuickRow
                mark={
                    <Icon
                        name={effectIconOf(effect ?? null)}
                        size="lg"
                        color="primary"
                    />
                }
                label={t('audioEffectQuickPanel.effect')}
                value={effectName}
                separatorBefore
                onPress={() =>
                    showEffectPickerPanel({ onManagePacks: managePacks })
                }
            />
            <VolumeBoostRow
                style={{ ...styles.boost, borderTopColor: colors.border }}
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
    castNotice: {
        paddingHorizontal: layout.screenGutter,
        marginTop: -space.sm,
        marginBottom: space.sm,
    },
    row: {
        minHeight: layout.listRowMinHeight,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingHorizontal: layout.screenGutter,
        paddingVertical: space.md,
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
    boost: {
        borderTopWidth: borderWidth.hairline,
        paddingHorizontal: layout.screenGutter,
        paddingTop: space.lg,
    },
    footer: {
        paddingHorizontal: layout.screenGutter,
        paddingTop: space.lg,
    },
});

export { showAudioEffectQuickPanel };
