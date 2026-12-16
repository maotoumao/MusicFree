/**
 * 音效 tab：音效宫格（内置 / 已导入两组，可滚动）+ 底部固定的当前音效条
 * 撑满父级给的高度：宫格行均分剩余空间，放不下时宫格区滚动；平板按阅读列限宽
 */
import { ScrollView, StyleSheet, View } from 'react-native';

import { space } from '@/design';
import { useContentColumn } from '@/hooks/useContentColumn';
import { CurrentEffectBar } from '@/widgets/audioEffect/CurrentEffectBar';
import { EffectGrid } from '@/widgets/audioEffect/EffectGrid';

interface EffectSectionProps {
    /** 「已导入音效」的「管理 ›」：切到音效包 tab */
    onManagePacks?: () => void;
}

export function EffectSection({ onManagePacks }: EffectSectionProps) {
    // 平板：限阅读宽（手机 undefined，样式原样）
    const column = useContentColumn('reading');
    return (
        <View style={styles.root}>
            <ScrollView
                style={styles.root}
                contentContainerStyle={[styles.content, column]}
            >
                <EffectGrid onManagePacks={onManagePacks} />
            </ScrollView>
            <View style={column}>
                <CurrentEffectBar />
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    root: {
        flex: 1,
    },
    content: {
        flexGrow: 1,
        paddingVertical: space.xs,
    },
});
