/**
 * 歌词画布右下角的「翻译」「音译」开关：两个小图标按钮，叠在歌词之上
 * 各自只在当前歌曲有对应内容时出现，都没有就什么都不渲染（纯文本歌词、无歌词、加载中自然落在这里）
 * 「翻译」写 lyric.showTranslation（歌词画布与悬浮歌词共读同一真相），「音译」写 lyric.showRomanization
 *
 * 父级要给一层与歌词画布等大的容器（见 index.tsx / NowPlayingWide 的 lyricCanvas）；
 * 本组件绝对定位贴其右下，容器本身 box-none，只有两个按钮接触摸，歌词其余部分照常拖动。
 * 一行横排、高度就是一个命中壳（44）：当前行恒居中、末行滚到底也停在中线，
 * 只有落在视口底边、且长到触及右侧的非当前行会与按钮重叠
 * 关态用 coverTextSecondary 而非 coverText：用户把主色设成白色时 coverAccent 也是白，
 * 只靠「强调色 vs 正文色」区分不了开关（原工具行靠关态的次级色标签区分）
 */
import { memo, useCallback } from 'react';
import { StyleSheet, View } from 'react-native';

import { IconButton } from '@/components/ui/IconButton';
import { config, useConfig } from '@/core/config';
import { useLyric } from '@/core/lyric';
import { useT } from '@/i18n';

const LyricToggles = memo(function LyricTogglesBase() {
    const t = useT();
    const { hasTranslation, hasRomanization } = useLyric();
    const showTranslation = useConfig('lyric.showTranslation') ?? false;
    const showRomanization = useConfig('lyric.showRomanization') ?? false;
    const toggleTranslation = useCallback(() => {
        config.set('lyric.showTranslation', !showTranslation);
    }, [showTranslation]);
    const toggleRomanization = useCallback(() => {
        config.set('lyric.showRomanization', !showRomanization);
    }, [showRomanization]);
    if (!hasTranslation && !hasRomanization) {
        return null;
    }
    return (
        <View pointerEvents="box-none" style={styles.corner}>
            {/* checked：与工具行的开关同口径，读屏按 togglebutton 报开 / 关，标签不随状态变 */}
            {hasTranslation ? (
                <IconButton
                    icon="languages"
                    size="sm"
                    tone={
                        showTranslation ? 'coverAccent' : 'coverTextSecondary'
                    }
                    checked={showTranslation}
                    // 最右那个向外拉一个壳内留白，图标本体落在歌词的内容线上
                    edgeAlign={hasRomanization ? undefined : 'end'}
                    accessibilityLabel={t('musicDetail.lyricTools.translate')}
                    onPress={toggleTranslation}
                />
            ) : null}
            {hasRomanization ? (
                <IconButton
                    icon="speech"
                    size="sm"
                    tone={
                        showRomanization ? 'coverAccent' : 'coverTextSecondary'
                    }
                    checked={showRomanization}
                    edgeAlign="end"
                    accessibilityLabel={t(
                        'musicDetail.lyricTools.romanization',
                    )}
                    onPress={toggleRomanization}
                />
            ) : null}
        </View>
    );
});

const styles = StyleSheet.create({
    // 贴右下：留白由命中壳自带（图标四周各一个壳内留白），不另加边距
    corner: {
        position: 'absolute',
        right: 0,
        bottom: 0,
        flexDirection: 'row',
    },
});

export { LyricToggles };
