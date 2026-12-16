/**
 * 音效 tab：音效宫格（内置 / 已导入两组，可滚动）+ 底部固定的当前音效条
 * 撑满父级给的高度：宫格行均分剩余空间，放不下时宫格区滚动；平板按阅读列限宽
 * 关闭态（disabled）：宫格降到 opacity.disabled；格子、「管理」、当前音效条各自带 disabled（触摸与读屏激活都挡住），
 * 外层不加 pointerEvents，宫格照样能滚；横幅由页面负责
 */
import { ScrollView, StyleSheet, View } from 'react-native';

import { opacity, space } from '@/design';
import { useContentColumn } from '@/hooks/useContentColumn';
import { CurrentEffectBar } from '@/widgets/audioEffect/CurrentEffectBar';
import { EffectGrid } from '@/widgets/audioEffect/EffectGrid';

interface EffectSectionProps {
    /** 总开关关着 */
    disabled?: boolean;
    /** 「已导入音效」的「管理 ›」：切到音效包 tab */
    onManagePacks?: () => void;
}

export function EffectSection({
    disabled = false,
    onManagePacks,
}: EffectSectionProps) {
    // 平板：限阅读宽（手机 undefined，样式原样）
    const column = useContentColumn('reading');
    return (
        <View style={styles.root}>
            <ScrollView
                style={[styles.root, disabled && styles.dimmed]}
                contentContainerStyle={[styles.content, column]}
            >
                <EffectGrid disabled={disabled} onManagePacks={onManagePacks} />
            </ScrollView>
            {/* 当前音效条自己按 disabled 变淡：它的按钮自带禁用态，外层再降一次会叠成两倍淡 */}
            <View style={column}>
                <CurrentEffectBar disabled={disabled} />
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
    dimmed: {
        opacity: opacity.disabled,
    },
});
