import { useRoute, type RouteProp } from '@react-navigation/native';
import { useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppBar } from '@/components/layout/AppBar';
import { PaperPane } from '@/components/layout/PaperPane';
import { Screen } from '@/components/layout/Screen';
import { Loading } from '@/components/ui/Loading';
import { Switch } from '@/components/ui/Switch';
import { Tabs } from '@/components/ui/Tabs';
import {
    audioEffect,
    useAudioEffectAvailable,
    useAudioEffectEnabled,
    useEngineStatus,
} from '@/core/audioEffect';
import { useHasCurrentMusic } from '@/core/player';
import { useBackAction } from '@/hooks/useBackAction';
import { useContentColumn } from '@/hooks/useContentColumn';
import { useT } from '@/i18n';
import { MusicBar } from '@/widgets/MusicBar';

import { EffectSection } from './components/EffectSection';
import { EqualizerSection } from './components/EqualizerSection';
import { OffBanner } from './components/OffBanner';
import { PacksTab } from './components/PacksTab';
import { UnavailableNotice } from './components/UnavailableNotice';
import { useAudioEffectTab } from './hooks/useAudioEffectTab';
import { useEqHistory } from './hooks/useEqHistory';
import { useScrollWhenOverflow } from './hooks/useScrollWhenOverflow';

import type { AudioEffectTab } from './hooks/useAudioEffectTab';

/** 路由参数：tab = 进页时落在哪个 tab（缺省均衡器；播放页「管理 ›」传 packs） */
type AudioEffectParams = { tab?: AudioEffectTab };

/**
 * 音效设置页：顶栏总开关 + 三个 tab（均衡器 / 音效 / 音效包）+ 底部 MusicBar，全局即时生效
 * tab 首次切到才挂载、之后常驻、只显示当前那个：切 tab 不丢状态
 * 均衡器的撤销历史挂在本组件上：平板旋转时 PaperPane 多 / 少包一层，tab 内容会重挂，历史不能放在里面
 * 总开关关着时，均衡器 / 音效两个 tab 顶部给横幅，控件变淡不可操作；音效包 tab 不受影响
 * 不可用（不支持的设备 / 非官方安装包 / 缺音效组件）时只给标题和一条说明；引擎还在探测时给加载态
 */
export default function AudioEffectScreen() {
    const t = useT();
    const back = useBackAction();
    const route =
        useRoute<
            RouteProp<
                { AudioEffect: AudioEffectParams | undefined },
                'AudioEffect'
            >
        >();
    const insets = useSafeAreaInsets();
    const hasCurrent = useHasCurrentMusic();
    const available = useAudioEffectAvailable();
    const status = useEngineStatus();
    const enabled = useAudioEffectEnabled();
    // 平板：均衡器 tab 限阅读宽（音效 / 音效包 tab 各自限宽）
    const column = useContentColumn('reading');
    const { tab, setTab, mounted } = useAudioEffectTab(route.params);
    const eqScroll = useScrollWhenOverflow();
    const eqHistory = useEqHistory();

    const tabs = useMemo(
        () => [
            {
                key: 'equalizer' as const,
                label: t('audioEffect.equalizer.title'),
            },
            { key: 'effect' as const, label: t('audioEffect.effect.title') },
            { key: 'packs' as const, label: t('audioEffect.pack.title') },
        ],
        [t],
    );

    // available 在 setup 时同步落定（iOS 恒 false）；引擎探测随后才出结果，探测中给加载态而不是「不支持」
    const unavailable = !available
        ? 'unsupported'
        : status === 'unlicensed' || status === 'missing'
        ? status
        : null;
    const ready = !unavailable && status === 'ready';
    const disabled = !enabled;
    // MusicBar 在场时它承接底部安全区；缺席时内容自让出
    const bottomInset = { paddingBottom: hasCurrent ? 0 : insets.bottom };

    return (
        <Screen edges={[]}>
            <AppBar
                title={t('audioEffect.title')}
                leading={back}
                contentWidth="reading"
                trailing={
                    ready ? (
                        <Switch
                            checked={enabled}
                            onChange={next => audioEffect.setEnabled(next)}
                            dense
                            accessibilityLabel={t('audioEffect.enabled')}
                        />
                    ) : undefined
                }
            />
            <View style={[styles.body, bottomInset]}>
                {unavailable ? (
                    <UnavailableNotice
                        reason={unavailable}
                        onBack={back.onPress}
                    />
                ) : !ready ? (
                    <Loading variant="fullscreen" />
                ) : (
                    <PaperPane width="reading">
                        <Tabs
                            items={tabs}
                            value={tab}
                            onChange={setTab}
                            align="fill"
                            fontSize="md"
                        />
                        {/* 放不下一屏（矮窗 / 小屏带播放条）时才可滚，正常高度不滚，免得和竖推杆抢手势 */}
                        {mounted.has('equalizer') ? (
                            <View
                                style={[
                                    styles.pane,
                                    tab !== 'equalizer' && styles.hidden,
                                ]}
                            >
                                <ScrollView
                                    style={styles.pane}
                                    contentContainerStyle={column}
                                    scrollEnabled={eqScroll.scrollEnabled}
                                    onLayout={eqScroll.onLayout}
                                    onContentSizeChange={
                                        eqScroll.onContentSizeChange
                                    }
                                >
                                    {disabled ? <OffBanner /> : null}
                                    <EqualizerSection
                                        history={eqHistory}
                                        disabled={disabled}
                                    />
                                </ScrollView>
                            </View>
                        ) : null}
                        {mounted.has('effect') ? (
                            <View
                                style={[
                                    styles.pane,
                                    tab !== 'effect' && styles.hidden,
                                ]}
                            >
                                {disabled ? <OffBanner /> : null}
                                <EffectSection
                                    disabled={disabled}
                                    onManagePacks={() => setTab('packs')}
                                />
                            </View>
                        ) : null}
                        {mounted.has('packs') ? (
                            <View
                                style={[
                                    styles.pane,
                                    tab !== 'packs' && styles.hidden,
                                ]}
                            >
                                <PacksTab />
                            </View>
                        ) : null}
                    </PaperPane>
                )}
            </View>
            <MusicBar />
        </Screen>
    );
}

const styles = StyleSheet.create({
    body: {
        flex: 1,
    },
    pane: {
        flex: 1,
    },
    // 非当前 tab：留挂载、不参与布局（撤销历史、滚动位置都保留）
    hidden: {
        display: 'none',
    },
});

export type { AudioEffectParams };
