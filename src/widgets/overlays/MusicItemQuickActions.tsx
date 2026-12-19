/**
 * 单曲「更多」面板快捷键里带状态的几格：收藏、定时关闭、倍速
 * 开着时（已收藏 / 定时中 / 倍速不是 1×）图标与文字用强调色，定时与倍速的文字换成当前值
 * 每格自己订阅状态：定时关闭的剩余时间每秒变，重渲只关在这一格内
 */
import { showToast } from '@/components/overlay';
import { QuickAction } from '@/components/ui/QuickAction';
import { usePlaybackRate } from '@/core/player';
import { playlist, useIsFavorite } from '@/core/playlist';
import { useT } from '@/i18n';
import { useSleepTimerSummary } from '@/widgets/hooks/useSleepTimerSummary';

import {
    formatPlaybackRate,
    showPlaybackRatePicker,
} from './playbackRatePicker';
import { showSleepTimerPanel } from './SleepTimerPanel';

import type { MusicItem } from '@/types';

/** 收藏：文字恒为「收藏」，状态靠实心图标 + 强调色与读屏选中态表达；切换后不收面板，让翻转可见 */
function FavoriteQuickAction({ item }: { item: MusicItem }) {
    const t = useT();
    const isFavorited = useIsFavorite(item);
    return (
        <QuickAction
            icon={isFavorited ? 'heart-filled' : 'heart'}
            label={t('musicItemOptionsPanel.actions.favorite')}
            accent={isFavorited}
            checked={isFavorited}
            onPress={() => {
                playlist.toggleFavorite(item).catch(() =>
                    showToast(t('feedback.operationFailed'), {
                        type: 'error',
                    }),
                );
            }}
        />
    );
}

/** 定时关闭：开着时文字换成剩余时间（或「定时已到」）；先收面板再开定时面板，免得两张面板叠着 */
function SleepTimerQuickAction({ close }: { close: () => void }) {
    const t = useT();
    const summary = useSleepTimerSummary();
    const title = t('musicItemOptionsPanel.actions.sleepTimer');
    return (
        <QuickAction
            icon="timer"
            label={summary ?? title}
            accent={summary !== undefined}
            accessibilityLabel={title}
            accessibilityValue={summary}
            onPress={() => {
                close();
                showSleepTimerPanel();
            }}
        />
    );
}

/** 倍速：不是 1× 时文字显示当前倍速 */
function PlaybackRateQuickAction({ close }: { close: () => void }) {
    const t = useT();
    const rate = usePlaybackRate();
    const title = t('media.playbackRate');
    const changed = rate !== 1;
    return (
        <QuickAction
            icon="gauge"
            label={changed ? formatPlaybackRate(rate) : title}
            accent={changed}
            accessibilityLabel={title}
            accessibilityValue={formatPlaybackRate(rate)}
            onPress={() => {
                close();
                showPlaybackRatePicker(rate);
            }}
        />
    );
}

export { FavoriteQuickAction, PlaybackRateQuickAction, SleepTimerQuickAction };
