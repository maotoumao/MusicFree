import { useRoute, type RouteProp } from '@react-navigation/native';
import { useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppBar } from '@/components/layout/AppBar';
import { PaperPane } from '@/components/layout/PaperPane';
import { Screen } from '@/components/layout/Screen';
import { Loading } from '@/components/ui/Loading';
import { Tabs } from '@/components/ui/Tabs';
import { useAudioEffectAvailable, useEngineStatus } from '@/core/audioEffect';
import { useHasCurrentMusic } from '@/core/player';
import { layout, space } from '@/design';
import { useBackAction } from '@/hooks/useBackAction';
import { useContentColumn } from '@/hooks/useContentColumn';
import { useT } from '@/i18n';
import { CastLatencyNotice } from '@/widgets/cast/CastLatencyNotice';
import { MusicBar } from '@/widgets/MusicBar';

import { EffectSection } from './components/EffectSection';
import { EqualizerSection } from './components/EqualizerSection';
import { PacksTab } from './components/PacksTab';
import { UnavailableNotice } from './components/UnavailableNotice';
import { useAudioEffectTab } from './hooks/useAudioEffectTab';
import { useExportCurrent } from './hooks/useExportCurrent';
import { useScrollWhenOverflow } from './hooks/useScrollWhenOverflow';

import type { AudioEffectTab } from './hooks/useAudioEffectTab';

/** 路由参数：tab = 进页时落在哪个 tab（缺省均衡器；播放页「管理 ›」传 packs，全部均衡预设里再点自定义传 equalizer） */
type AudioEffectParams = { tab?: AudioEffectTab };

/**
 * 音效设置页：三个 tab（均衡器 / 音效 / 音效包）+ 底部 MusicBar，全局即时生效
 * 没有总开关：均衡选「原声」、音效选「无」、音量提升归 0 即关闭（直通）
 * 顶栏右侧「导出当前预设」：均衡器 tab 导出当前均衡，音效 tab 导出当前音效（选「无」时不显示），音效包 tab 不显示
 * tab 首次切到才挂载、之后常驻、只显示当前那个：切 tab 不丢状态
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
    // 平板：均衡器 tab 限阅读宽（音效 / 音效包 tab 各自限宽）
    const column = useContentColumn('reading');
    const { tab, setTab, mounted } = useAudioEffectTab(route.params);
    const eqScroll = useScrollWhenOverflow();
    const exportAction = useExportCurrent(tab);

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
    // MusicBar 在场时它承接底部安全区；缺席时内容自让出
    const bottomInset = { paddingBottom: hasCurrent ? 0 : insets.bottom };

    return (
        <Screen edges={[]}>
            <AppBar
                title={t('audioEffect.title')}
                leading={back}
                contentWidth="reading"
                actions={ready && exportAction ? [exportAction] : undefined}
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
                        <CastLatencyNotice withIcon style={styles.castNotice} />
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
                                    contentContainerStyle={[
                                        column,
                                        styles.eqContent,
                                    ]}
                                    scrollEnabled={eqScroll.scrollEnabled}
                                    onLayout={eqScroll.onLayout}
                                    onContentSizeChange={
                                        eqScroll.onContentSizeChange
                                    }
                                >
                                    <EqualizerSection />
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
                                <EffectSection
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
    castNotice: {
        paddingHorizontal: layout.screenGutter,
        paddingVertical: space.sm,
    },
    body: {
        flex: 1,
    },
    pane: {
        flex: 1,
    },
    // 放得下时撑满视口，均衡器推杆随之伸展；放不下时按内容高、可滚
    eqContent: {
        flexGrow: 1,
    },
    // 非当前 tab：留挂载、不参与布局（滚动位置等状态都保留）
    hidden: {
        display: 'none',
        // Android 上 display:none 只是 INVISIBLE：返回转场里整页视图会被当作 disappearing view 照样画出来，
        // 隐藏的 tab 就叠在当前 tab 上闪一下；alpha 0 让它在转场里也画不出来
        opacity: 0,
    },
});

export type { AudioEffectParams };
