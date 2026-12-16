import { ScrollView, StyleSheet } from 'react-native';

import { AppBar } from '@/components/layout/AppBar';
import { PaperPane } from '@/components/layout/PaperPane';
import { Screen } from '@/components/layout/Screen';
import { Loading } from '@/components/ui/Loading';
import { useAudioEffectAvailable, useEngineStatus } from '@/core/audioEffect';
import { space } from '@/design';
import { useBackAction } from '@/hooks/useBackAction';
import { useContentColumn } from '@/hooks/useContentColumn';
import { useT } from '@/i18n';

import { EffectSection } from './components/EffectSection';
import { EqualizerSection } from './components/EqualizerSection';
import { MasterSwitchRow } from './components/MasterSwitchRow';
import { PackSection } from './components/PackSection';
import { UnavailableNotice } from './components/UnavailableNotice';

/**
 * 音效页：总开关 + 均衡器 + 音效 + 音效包，全局即时生效
 * 不可用（不支持的设备 / 非官方安装包 / 缺音效组件）时整页只给一条说明；引擎还在探测时给加载态
 */
export default function AudioEffectScreen() {
    const t = useT();
    const back = useBackAction();
    const available = useAudioEffectAvailable();
    const status = useEngineStatus();
    // 平板：限阅读宽（手机 undefined，contentContainerStyle 原样）
    const column = useContentColumn('reading');
    // available 在 setup 时同步落定（iOS 恒 false）；引擎探测随后才出结果，探测中给加载态而不是「不支持」
    const unavailable = !available
        ? 'unsupported'
        : status === 'unlicensed' || status === 'missing'
        ? status
        : null;

    return (
        <Screen edges={['bottom']}>
            <AppBar
                title={t('media.audioEffect.title')}
                leading={back}
                contentWidth="reading"
            />
            {unavailable ? (
                <UnavailableNotice reason={unavailable} />
            ) : status === 'pending' ? (
                <Loading variant="fullscreen" />
            ) : (
                <PaperPane width="reading">
                    <ScrollView
                        contentContainerStyle={
                            column ? [styles.content, column] : styles.content
                        }
                    >
                        <MasterSwitchRow />
                        <EqualizerSection />
                        <EffectSection />
                        <PackSection />
                    </ScrollView>
                </PaperPane>
            )}
        </Screen>
    );
}

const styles = StyleSheet.create({
    content: {
        paddingVertical: space.md,
        gap: space.lg,
    },
});
