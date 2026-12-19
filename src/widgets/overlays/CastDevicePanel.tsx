/**
 * 投放设备面板（底部 Panel）：本机 + 局域网里搜到的 DLNA 设备，选哪台就在哪台上播
 * · 面板开着就持续搜索（core 管生命周期，进后台停）；只在第一轮显示「正在搜索…」
 * · 第一轮结束仍没有设备：空状态 + 自动展开排查建议 + 重新搜索
 * · 投放中：顶部卡片（设备名 / 远端音量 / 断开），列表不再重复当前设备
 * · 失败或意外断开：顶部红条 + 重试，关面板或发起新连接时清掉
 * 点「本机」= 切回手机继续播；点「断开」= 回本机并暂停（暂停由原生做）
 * 连接成功后面板留着（方便马上调音量），任何操作都不收面板
 */
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { definePanel } from '@/components/overlay';
import { Button } from '@/components/ui/Button';
import { Icon } from '@/components/ui/Icon';
import { PanelRow } from '@/components/ui/PanelRow';
import { Slider } from '@/components/ui/Slider';
import { Spinner } from '@/components/ui/Spinner';
import { Tag } from '@/components/ui/Tag';
import { Text } from '@/components/ui/Text';
import {
    cast,
    useCastDevices,
    useCastProblem,
    useCastState,
    useLanAvailable,
    type CastDevice,
    type CastProblem,
} from '@/core/cast';
import { useConfig } from '@/core/config';
import { PlaybackState, usePlaybackState } from '@/core/player';
import {
    borderWidth,
    iconSize,
    layout,
    radius,
    space,
    useColors,
} from '@/design';
import { useT } from '@/i18n';
import { shareText } from '@/infra/share';
import { castProblemText } from '@/widgets/cast/castProblemText';

import type { OverlayProps } from '@/components/overlay';

const TIP_KEYS = ['sameWifi', 'apIsolation', 'vpn', 'enableDlna'] as const;

interface CastDeviceRowProps {
    device: CastDevice;
    connecting: boolean;
    disabled: boolean;
    lastUsed: boolean;
    onPress: () => void;
    onCancel: () => void;
}

/** 设备行：名称 + 「厂商 · 型号」（同一台电视上的多个接收端靠它区分） */
function CastDeviceRow({
    device,
    connecting,
    disabled,
    lastUsed,
    onPress,
    onCancel,
}: CastDeviceRowProps) {
    const t = useT();
    const detail = [device.manufacturer, device.model]
        .filter(s => s.trim().length > 0)
        .join(' · ');
    const subtitle = connecting ? t('castPanel.connecting') : detail;
    const tone = disabled ? 'textDisabled' : 'text';
    return (
        <Pressable
            onPress={disabled || connecting ? undefined : onPress}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel={t('castPanel.a11y.deviceRow', {
                name: device.name,
            })}
            accessibilityHint={subtitle || undefined}
            accessibilityState={{ disabled, busy: connecting }}
            style={styles.row}
        >
            <View style={styles.iconSlot}>
                <Icon name="monitor-speaker" size="md" color={tone} />
            </View>
            <View style={styles.rowText}>
                <Text size="md" color={tone} numberOfLines={1}>
                    {device.name}
                </Text>
                {subtitle ? (
                    <Text
                        size="sm"
                        color={disabled ? 'textDisabled' : 'textSecondary'}
                        numberOfLines={1}
                    >
                        {subtitle}
                    </Text>
                ) : null}
            </View>
            {lastUsed ? <Tag label={t('castPanel.lastUsed')} /> : null}
            {connecting ? (
                <>
                    <Spinner size="md" color="textSecondary" />
                    <Button size="sm" variant="ghost" onPress={onCancel}>
                        {t('castPanel.cancel')}
                    </Button>
                </>
            ) : null}
        </Pressable>
    );
}

/** 投放中卡片：设备名、状态、远端音量、断开 */
function CastingCard({
    device,
    volume,
}: {
    device: CastDevice;
    volume: number | null;
}) {
    const t = useT();
    const colors = useColors();
    const playback = usePlaybackState();
    const playing =
        playback === PlaybackState.Playing ||
        playback === PlaybackState.Buffering ||
        playback === PlaybackState.Loading;
    // 拖动期间以本地值为准，松手才发给设备；设备回报的新值在下一次拖动前覆盖本地值
    const [dragging, setDragging] = useState<number | null>(null);
    return (
        <View style={[styles.card, { backgroundColor: colors.primarySoft }]}>
            <View style={styles.cardHead}>
                <Icon name="cast" size="md" color="primary" />
                <View style={styles.rowText}>
                    <Text size="md" weight="bold" numberOfLines={1}>
                        {device.name}
                    </Text>
                    <Text size="sm" color="onPrimarySoft" numberOfLines={1}>
                        {playing
                            ? t('castPanel.casting')
                            : t('castPanel.connected')}
                    </Text>
                </View>
                <Button
                    size="sm"
                    variant="outline"
                    tone="neutral"
                    onPress={() => {
                        cast.disconnect().catch(() => {});
                    }}
                >
                    {t('castPanel.disconnect')}
                </Button>
            </View>
            {device.hasVolume && volume !== null ? (
                <View style={styles.volume}>
                    <Icon name="volume-1" size="sm" color="textSecondary" />
                    <Slider
                        value={dragging ?? volume}
                        min={0}
                        max={100}
                        step={1}
                        onChange={setDragging}
                        onChangeEnd={v => {
                            setDragging(null);
                            cast.setRemoteVolume(Math.round(v)).catch(() => {});
                        }}
                        onChangeCancel={() => setDragging(null)}
                        accessibilityLabel={t('castPanel.a11y.volume')}
                        accessibilityStep={5}
                        style={styles.volumeSlider}
                    />
                    <Icon name="volume-2" size="sm" color="textSecondary" />
                </View>
            ) : null}
        </View>
    );
}

/** 失败 / 断开红条 + 重试 */
function ProblemBanner({ problem }: { problem: CastProblem }) {
    const t = useT();
    const colors = useColors();
    return (
        <View
            style={[styles.banner, { backgroundColor: colors.surfaceVariant }]}
        >
            <Text size="sm" color="danger" style={styles.bannerText}>
                {castProblemText(problem)}
            </Text>
            <Button
                size="sm"
                variant="ghost"
                tone="danger"
                onPress={() => {
                    // 重试只需要 udn 与名字；设备不在这一轮列表里时原生会报 UNREACHABLE
                    cast.connect({
                        udn: problem.udn,
                        name: problem.name,
                        manufacturer: '',
                        model: '',
                        hasVolume: false,
                    }).catch(() => {});
                }}
            >
                {t('castPanel.retry')}
            </Button>
        </View>
    );
}

function Tips() {
    const t = useT();
    return (
        <View style={styles.tips}>
            {TIP_KEYS.map(key => (
                <Text key={key} size="sm" color="textSecondary">
                    {`· ${t(`castPanel.tips.${key}`)}`}
                </Text>
            ))}
        </View>
    );
}

function exportDiagnostics(title: string) {
    cast.getDiagnostics()
        .then(text => shareText(text, title))
        .catch(() => {});
}

function CastDevicePanelView(_: OverlayProps<void, void>) {
    const t = useT();
    const colors = useColors();
    const state = useCastState();
    const { devices, searching } = useCastDevices();
    const lan = useLanAvailable();
    const problem = useCastProblem();
    const lastDevice = useConfig('cast.lastDevice') ?? null;
    const [helpOpen, setHelpOpen] = useState(false);

    useEffect(() => {
        cast.openPanel();
        return () => cast.closePanel();
    }, []);

    const { phase, target } = state;
    const connecting = phase === 'connecting';
    const active = (phase === 'prepared' || phase === 'casting') && target;
    // 连接中的设备可能不在这一轮列表里（如从红条重试）：补到最前，好显示「正在连接…」与取消
    const listed =
        connecting && target && !devices.some(d => d.udn === target.udn)
            ? [target, ...devices]
            : devices;
    // 投放中：当前设备在顶部卡片里，列表不重复
    const others = active ? listed.filter(d => d.udn !== target.udn) : listed;
    const empty = !searching && others.length === 0 && phase === 'idle';
    // 已有设备时搜索转圈放在标题旁：列表底部的搜索行一消失，底部面板整体下移，正要点的行会错位
    const searchingInHead = searching && !connecting && listed.length > 0;
    const cancel = () => {
        cast.disconnect().catch(() => {});
    };

    return (
        <View style={styles.root}>
            <View style={styles.head}>
                <Text
                    size="xl"
                    weight="bold"
                    lineHeight="tight"
                    numberOfLines={1}
                >
                    {t('castPanel.title')}
                </Text>
                <Tag label={t('castPanel.experimental')} />
                {searchingInHead ? (
                    <View
                        accessible
                        accessibilityLabel={t('castPanel.searching')}
                    >
                        <Spinner size="sm" color="textSecondary" />
                    </View>
                ) : null}
            </View>
            <ScrollView style={styles.body}>
                {problem ? <ProblemBanner problem={problem} /> : null}
                {active ? (
                    <CastingCard device={target} volume={state.remoteVolume} />
                ) : null}
                <PanelRow
                    icon="smartphone"
                    label={t('castPanel.local')}
                    selected={phase === 'idle'}
                    disabled={connecting}
                    onPress={() => {
                        if (phase !== 'idle') {
                            cast.switchToLocal().catch(() => {});
                        }
                    }}
                />
                {!lan ? (
                    <View style={styles.noLan}>
                        <Icon name="wifi-off" size="md" color="textSecondary" />
                        <Text
                            size="sm"
                            color="textSecondary"
                            style={styles.rowText}
                        >
                            {t('castPanel.noLan')}
                        </Text>
                    </View>
                ) : (
                    <>
                        {others.map(device => {
                            const isTarget = target?.udn === device.udn;
                            return (
                                <CastDeviceRow
                                    key={device.udn}
                                    device={device}
                                    connecting={connecting && isTarget}
                                    disabled={connecting && !isTarget}
                                    lastUsed={
                                        phase === 'idle' &&
                                        lastDevice?.udn === device.udn
                                    }
                                    onPress={() => {
                                        cast.connect(device).catch(() => {});
                                    }}
                                    onCancel={cancel}
                                />
                            );
                        })}
                        {searching && !connecting && listed.length === 0 ? (
                            <View style={styles.searching}>
                                <Spinner size="sm" color="textSecondary" />
                                <Text size="sm" color="textSecondary">
                                    {t('castPanel.searching')}
                                </Text>
                            </View>
                        ) : null}
                        {empty ? (
                            <View style={styles.empty}>
                                <Text size="md">{t('castPanel.empty')}</Text>
                                <Tips />
                                <View style={styles.emptyActions}>
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        tone="neutral"
                                        icon="refresh-cw"
                                        onPress={() => cast.rescan()}
                                    >
                                        {t('castPanel.rescan')}
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        onPress={() =>
                                            exportDiagnostics(
                                                t('castPanel.title'),
                                            )
                                        }
                                    >
                                        {t('castPanel.exportDiagnostics')}
                                    </Button>
                                </View>
                            </View>
                        ) : null}
                    </>
                )}
            </ScrollView>
            {lan && !empty ? (
                <View style={[styles.foot, { borderTopColor: colors.border }]}>
                    <Pressable
                        onPress={() => setHelpOpen(open => !open)}
                        accessibilityRole="button"
                        accessibilityState={{ expanded: helpOpen }}
                        style={styles.helpRow}
                    >
                        <Icon
                            name="circle-help"
                            size="sm"
                            color="textSecondary"
                        />
                        <Text
                            size="sm"
                            color="textSecondary"
                            style={styles.rowText}
                        >
                            {t('castPanel.help')}
                        </Text>
                        <Icon
                            name={helpOpen ? 'chevron-up' : 'chevron-down'}
                            size="sm"
                            color="textSecondary"
                        />
                    </Pressable>
                    {helpOpen ? (
                        <>
                            <Tips />
                            <View style={styles.emptyActions}>
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    onPress={() =>
                                        exportDiagnostics(t('castPanel.title'))
                                    }
                                >
                                    {t('castPanel.exportDiagnostics')}
                                </Button>
                            </View>
                        </>
                    ) : null}
                </View>
            ) : null}
        </View>
    );
}

/** 投放设备面板：`showCastDevicePanel()` */
export const showCastDevicePanel = definePanel<void, void>(CastDevicePanelView);

const styles = StyleSheet.create({
    root: {
        flexGrow: 1,
        flexShrink: 1,
    },
    head: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        paddingHorizontal: space.lg,
        paddingBottom: space.md,
    },
    body: {
        flexGrow: 0,
        flexShrink: 1,
    },
    row: {
        minHeight: layout.listRowMinHeight,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingHorizontal: space.lg,
        paddingVertical: space.sm,
    },
    iconSlot: {
        width: iconSize.lg,
        alignItems: 'center',
    },
    rowText: {
        flex: 1,
        minWidth: 0,
    },
    card: {
        marginHorizontal: space.lg,
        marginBottom: space.sm,
        padding: space.md,
        borderRadius: radius.lg,
        gap: space.sm,
    },
    cardHead: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
    },
    volume: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
    },
    volumeSlider: {
        flex: 1,
        // 拇指圆心落在轨道端点、半个拇指伸出轨道：两侧再让出一点，拖到头时不贴图标
        marginHorizontal: space.sm,
    },
    banner: {
        marginHorizontal: space.lg,
        marginBottom: space.sm,
        paddingLeft: space.md,
        paddingVertical: space.xs,
        borderRadius: radius.md,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
    },
    bannerText: {
        flex: 1,
        paddingVertical: space.xs,
    },
    noLan: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: space.md,
        paddingHorizontal: space.lg,
        paddingVertical: space.md,
    },
    searching: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingHorizontal: space.lg,
        minHeight: layout.hitTarget,
    },
    empty: {
        paddingHorizontal: space.lg,
        paddingTop: space.sm,
        gap: space.sm,
    },
    emptyActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        paddingTop: space.xs,
        paddingBottom: space.sm,
    },
    tips: {
        gap: space.xs,
    },
    foot: {
        borderTopWidth: borderWidth.hairline,
        paddingHorizontal: space.lg,
    },
    helpRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        minHeight: layout.hitTarget,
    },
});
