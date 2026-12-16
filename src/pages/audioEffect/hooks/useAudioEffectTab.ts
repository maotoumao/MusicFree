/**
 * 音效页当前 tab：页面自己的状态，不持久化；栈里同时有两个音效页时各管各的
 * - 进页按路由参数落位（缺省均衡器）；页面还在时再带参数进来（如播放页「管理 ›」），按新参数切过去
 * - mounted：访问过的 tab。首次切到才挂载、之后常驻（均衡器的撤销历史、宫格的滚动位置都保留）
 */
import { useState } from 'react';

type AudioEffectTab = 'equalizer' | 'effect' | 'packs';

interface AudioEffectTabState {
    tab: AudioEffectTab;
    setTab: (tab: AudioEffectTab) => void;
    mounted: ReadonlySet<AudioEffectTab>;
}

const DEFAULT_TAB: AudioEffectTab = 'equalizer';

/** @param params 路由参数（按引用判断是否又带参数进来了一次） */
function useAudioEffectTab(
    params: { tab?: AudioEffectTab } | undefined,
): AudioEffectTabState {
    const [tab, setTab] = useState<AudioEffectTab>(params?.tab ?? DEFAULT_TAB);
    const [seenParams, setSeenParams] = useState(params);
    const [mounted, setMounted] = useState<ReadonlySet<AudioEffectTab>>(
        () => new Set([tab]),
    );
    // 渲染期间按新参数校正（同一次提交里生效，不闪旧 tab）
    if (seenParams !== params) {
        setSeenParams(params);
        setTab(params?.tab ?? DEFAULT_TAB);
    }
    if (!mounted.has(tab)) {
        setMounted(new Set(mounted).add(tab));
    }
    return { tab, setTab, mounted };
}

export { useAudioEffectTab };
export type { AudioEffectTab };
