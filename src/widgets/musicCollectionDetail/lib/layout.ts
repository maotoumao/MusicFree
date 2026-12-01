import { appBarOuterHeightFor } from '@/components/layout/appBarLayout';
import { borderWidth, fontSize, layout, space } from '@/design';
import { isCompactHeight } from '@/hooks/useCompactHeight';

import type { LayoutClass } from '@/hooks/useLayoutClass';

/**
 * 集合详情页的布局（纯计算）
 *
 * - collapsing：折叠头图 + 列表（手机竖向、平板竖屏、宽度不够并排的窗口）
 * - panes：左栏头部 + 右栏列表（平板横屏，以及够宽的横向手机窗口）
 */
type CollectionDetailLayout = 'collapsing' | 'panes';

/**
 * 分栏左栏的构图
 * - tablet：平板横屏——封面在上，播放条在简介与 banner 之后
 * - stacked：手机分栏、栏够高够宽——封面在上，播放条紧跟标题与事实
 * - inline：手机分栏、栏矮或窄——封面与标题并排，播放条紧随其下
 * - toolsFirst：手机分栏、矮到 inline 的封面行与播放条放不进首屏——播放条固定在栏顶、不随左栏滚动，
 *   其下滚动区放 inline 的封面行、简介与 banner
 *
 * 手机构图里播放条优先进入首屏
 */
type CollectionSidePaneVariant = 'tablet' | 'stacked' | 'inline' | 'toolsFirst';

/** 分栏左栏的尺寸与构图 */
interface CollectionSidePaneMetrics {
    /** 栏宽（dp） */
    width: number;
    /** 封面边长（dp） */
    coverSize: number;
    variant: CollectionSidePaneVariant;
}

/** 手机分栏里左栏、右栏各自的最小宽（dp） */
const PANE_MIN_WIDTH = 300;
/** 横向手机窗口走分栏的最小内容宽（dp）：左栏、右栏各至少 PANE_MIN_WIDTH */
const PHONE_PANES_MIN_WIDTH = PANE_MIN_WIDTH * 2;

/** 平板横屏左栏：定宽 detailPaneWidth，封面撑满栏宽减两侧平板内容线 */
const TABLET_SIDE_PANE: CollectionSidePaneMetrics = {
    width: layout.detailPaneWidth,
    coverSize: layout.detailPaneWidth - layout.gutter.tablet * 2,
    variant: 'tablet',
};

/** 未指定 lineHeight 的文字按原生字体度量排；高度预算按 1.5 倍字号记 */
const nativeLineHeight = (size: number) => Math.ceil(size * 1.5);
/** 播放条外框高（dp） */
const PLAY_ALL_BAR_HEIGHT = layout.hitTarget + 2 * space.xs + 1;
/** 事实区高（dp）：创建者与事实各一行 */
const META_HEIGHT = 2 * nativeLineHeight(fontSize.md) + space.xs;

/** stacked 构图里播放条底边以上、封面以外的高度（dp） */
const STACKED_RESERVE =
    space.xl +
    space.md +
    space.sm +
    Math.max(layout.hitTarget, 2 * nativeLineHeight(fontSize['2xl'])) +
    space.md +
    META_HEIGHT +
    space.md +
    space.sm +
    PLAY_ALL_BAR_HEIGHT;
/** stacked 封面下限（dp）：更小时改并排构图 */
const STACKED_MIN_COVER = 140;
/** stacked 栏宽下限（dp）：给标题留折行宽度，右栏余宽不够时让位 */
const STACKED_MIN_WIDTH = 320;

/** inline 构图的栏内距（dp）：手机档内容线 */
const INLINE_GUTTER = layout.gutter.compact;
/** inline 标题列高上界（dp） */
const INLINE_TEXT_HEIGHT =
    2 * nativeLineHeight(fontSize.xl) + space.xs + META_HEIGHT;
/** inline 标题列最小宽（dp） */
const INLINE_TEXT_MIN_WIDTH = 140;
/** inline 封面行里封面以外的横向占用（dp，含左栏右边框，按有收藏键记） */
const INLINE_ROW_RESERVE =
    borderWidth.hairline +
    INLINE_GUTTER * 2 +
    space.md * 2 +
    layout.hitTarget +
    INLINE_TEXT_MIN_WIDTH;
/** inline 构图里封面行以外、播放条底边以上的高度（dp） */
const INLINE_RESERVE = INLINE_GUTTER + space.md + PLAY_ALL_BAR_HEIGHT;
/** inline 封面上限与按高封顶的下限（dp） */
const INLINE_MAX_COVER = 120;
const INLINE_MIN_COVER = 72;
/** inline 栏宽占内容宽的比例 */
const INLINE_WIDTH_RATIO = 0.45;

/**
 * 详情页走哪种布局：平板按尺寸类；手机只有「横向（内容宽 > 窗口高）且内容宽 ≥ 600」才分栏
 *
 * @param contentWidth 窗口宽扣掉左右安全区（Screen 恒缩左右）
 * @param windowHeight 窗口高
 */
function collectionDetailLayoutFor(
    layoutClass: LayoutClass,
    contentWidth: number,
    windowHeight: number,
): CollectionDetailLayout {
    if (layoutClass === 'tabletLandscape') {
        return 'panes';
    }
    if (layoutClass === 'tabletPortrait') {
        return 'collapsing';
    }
    return contentWidth > windowHeight && contentWidth >= PHONE_PANES_MIN_WIDTH
        ? 'panes'
        : 'collapsing';
}

/** 一次分栏区实测：高度连同量它时迷你播放条在不在 */
interface PanesMeasurement {
    height: number;
    hasMusicBar: boolean;
}

/**
 * 左栏可见高（dp）：手机构图要求播放条底边不超过它
 *
 * 有迷你播放条时它在分栏区下方、自己承接底部安全区，分栏区整块可见；
 * 没有时分栏区铺到窗口底，最下面那段底部安全区不算可见（左栏内容在那里另补内距）。
 * 实测只在迷你播放条在场与否和量它时一致时采用；未量到或已不一致时按
 * 「窗口高 − 上下安全区 − 顶栏外框 − 迷你播放条」估
 *
 * @param measured 分栏区实测；未量到传 undefined
 */
function collectionPaneVisibleHeightFor(
    measured: PanesMeasurement | undefined,
    windowHeight: number,
    insetsTop: number,
    insetsBottom: number,
    hasMusicBar: boolean,
): number {
    if (measured !== undefined && measured.hasMusicBar === hasMusicBar) {
        return measured.height - (hasMusicBar ? 0 : insetsBottom);
    }
    const compact = isCompactHeight(windowHeight);
    const musicBar = !hasMusicBar
        ? 0
        : compact
        ? layout.miniPlayerCompactHeight
        : layout.miniPlayerHeight;
    return (
        windowHeight -
        insetsTop -
        insetsBottom -
        appBarOuterHeightFor(compact) -
        musicBar
    );
}

/**
 * inline / toolsFirst：右栏留够最小宽；封面让位给标题列（栏宽封顶优先于按高的下限）；
 * 封面行与播放条放不进可见高时改 toolsFirst。
 * toolsFirst：播放条固定在栏顶、恒在首屏，封面行在其下的滚动区。
 * 两者封面同式，切换时封面不跳
 */
function inlinePaneFor(
    contentWidth: number,
    visibleHeight: number,
): CollectionSidePaneMetrics {
    const width = Math.min(
        layout.detailPaneWidth,
        contentWidth - PANE_MIN_WIDTH,
        Math.max(PANE_MIN_WIDTH, Math.round(contentWidth * INLINE_WIDTH_RATIO)),
    );
    const coverSize = Math.min(
        width - INLINE_ROW_RESERVE,
        Math.max(
            INLINE_MIN_COVER,
            Math.min(
                INLINE_MAX_COVER,
                Math.floor(visibleHeight - INLINE_RESERVE),
            ),
        ),
    );
    const variant =
        visibleHeight >= INLINE_RESERVE + INLINE_TEXT_HEIGHT
            ? 'inline'
            : 'toolsFirst';
    return { width, coverSize, variant };
}

/**
 * 分栏左栏尺寸与构图
 *
 * 平板横屏恒为 TABLET_SIDE_PANE（tablet 构图，不看栏高）。
 * 手机分栏：stacked 封面先按栏高（播放条进入首屏）与左栏可用宽（右栏留够最小宽）封顶，
 * 封顶后够大才走 stacked，否则并排构图；构图只由这一个比较决定，同一构图内封面随宽高连续变化
 *
 * @param contentWidth 窗口宽扣掉左右安全区
 * @param visibleHeight 左栏可见高（collectionPaneVisibleHeightFor）
 */
function collectionSidePaneFor(
    layoutClass: LayoutClass,
    contentWidth: number,
    visibleHeight: number,
): CollectionSidePaneMetrics {
    if (layoutClass !== 'phone') {
        return TABLET_SIDE_PANE;
    }
    const maxWidth = Math.min(
        layout.detailPaneWidth,
        contentWidth - PANE_MIN_WIDTH,
    );
    const coverSize = Math.min(
        TABLET_SIDE_PANE.coverSize,
        Math.floor(visibleHeight - STACKED_RESERVE),
        maxWidth - layout.gutter.tablet * 2 - borderWidth.hairline,
    );
    if (coverSize >= STACKED_MIN_COVER) {
        const width = Math.min(
            maxWidth,
            Math.max(
                coverSize + layout.gutter.tablet * 2 + borderWidth.hairline,
                STACKED_MIN_WIDTH,
            ),
        );
        return { width, coverSize, variant: 'stacked' };
    }
    return inlinePaneFor(contentWidth, visibleHeight);
}

export {
    collectionDetailLayoutFor,
    collectionPaneVisibleHeightFor,
    collectionSidePaneFor,
    INLINE_GUTTER,
};
export type {
    PanesMeasurement,
    CollectionDetailLayout,
    CollectionSidePaneMetrics,
    CollectionSidePaneVariant,
};
