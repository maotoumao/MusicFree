/** 最多同时有几个坑位（插件运行时） */
const SLOT_COUNT = 4;

/**
 * 插件第一次加载时放进哪个坑位：先用空的，都有插件就放进最少的那个，一样多取编号最小的
 * 都有插件时避开正在播放的来源所在的坑位：同住的插件互相排队，会拖慢取源
 */
function pickSlot(
    occupancy: readonly number[],
    playing: number | null,
): number {
    const empty = occupancy.indexOf(0);
    if (empty >= 0) return empty;
    let best = -1;
    occupancy.forEach((count, slot) => {
        if (slot === playing) return;
        if (best < 0 || count < occupancy[best]!) best = slot;
    });
    return best;
}

export { pickSlot, SLOT_COUNT };
