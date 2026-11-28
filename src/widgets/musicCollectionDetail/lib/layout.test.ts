import {
    collectionDetailLayoutFor,
    collectionPaneVisibleHeightFor,
    collectionSidePaneFor,
} from './layout';

import type { CollectionSidePaneMetrics } from './layout';

jest.mock('@/design', () => ({
    layout: jest.requireActual('@/design/tokens/layout').layout,
    space: jest.requireActual('@/design/tokens/space').space,
    borderWidth: jest.requireActual('@/design/tokens/borderWidth').borderWidth,
    fontSize: jest.requireActual('@/design/tokens/typography').fontSize,
    breakpoints: jest.requireActual('@/design/tokens/breakpoints').breakpoints,
}));
jest.mock('react-native', () => ({
    Dimensions: { get: jest.fn(), addEventListener: jest.fn() },
}));

/*
 * 播放条底边的独立记账（不复用实现里的常量，从组件样式逐项相加）：
 * 原生行高按 1.5 倍字号；两行 2xl 标题 72、创建者 + 事实各一行 md（23）+ 间距 4、
 * 播放条 44 + 2×4 + 发丝线 1 = 53
 */
const TITLE_2XL_TWO_LINES = 72;
const TITLE_XL_TWO_LINES = 60;
const META = 23 + 4 + 23;
const PLAY_ALL_BAR = 53;

/** stacked：栏顶 24 · 封面 · 12 · 标题行（8 + 两行标题）· 12 · 事实 · 12 · 播放条（8 + 条） */
function stackedPlayAllBottom(coverSize: number): number {
    return (
        24 +
        coverSize +
        12 +
        8 +
        TITLE_2XL_TWO_LINES +
        12 +
        META +
        12 +
        8 +
        PLAY_ALL_BAR
    );
}

/** inline：栏顶 16 · max(封面, 标题列) · 12 · 播放条 */
function inlinePlayAllBottom(coverSize: number): number {
    const textColumn = TITLE_XL_TWO_LINES + 4 + META;
    return 16 + Math.max(coverSize, textColumn) + 12 + PLAY_ALL_BAR;
}

/** toolsFirst：固定播放条区 = 栏内距 16 + 播放条（在滚动区之外） */
const TOOLS_FIRST_PLAY_ALL_BOTTOM = 16 + PLAY_ALL_BAR;

function playAllBottom(pane: CollectionSidePaneMetrics): number {
    switch (pane.variant) {
        case 'inline':
            return inlinePlayAllBottom(pane.coverSize);
        case 'toolsFirst':
            return TOOLS_FIRST_PLAY_ALL_BOTTOM;
        default:
            return stackedPlayAllBottom(pane.coverSize);
    }
}

/** inline 封面行的标题列宽：栏宽 − 右边框 1 − 两侧内距 32 − 封面 − 两个间距 24 − 收藏键 44 */
function inlineTextColumnWidth(pane: CollectionSidePaneMetrics): number {
    return pane.width - 1 - 32 - pane.coverSize - 24 - 44;
}

describe('走哪种布局', () => {
    it.each([
        [320, 568],
        [360, 780],
        [411, 891],
        [430, 932],
    ])('手机竖屏 %i × %i：折叠头图', (w, h) => {
        expect(collectionDetailLayoutFor('phone', w, h)).toBe('collapsing');
    });

    it('平板竖屏折叠头图，平板横屏分栏', () => {
        expect(collectionDetailLayoutFor('tabletPortrait', 800, 1280)).toBe(
            'collapsing',
        );
        expect(collectionDetailLayoutFor('tabletLandscape', 1280, 800)).toBe(
            'panes',
        );
        expect(collectionDetailLayoutFor('tabletLandscape', 841, 701)).toBe(
            'panes',
        );
    });

    it.each([
        ['手机横屏 780 × 360', 780, 360],
        ['手机横屏扣 24dp 侧边安全区', 756, 360],
        ['手机横屏 915 × 412', 915, 412],
        ['车机 1536 × 576', 1536, 576],
        ['内容宽恰好 600', 600, 560],
    ])('%s：分栏', (_label, w, h) => {
        expect(collectionDetailLayoutFor('phone', w, h)).toBe('panes');
    });

    it.each([
        ['横屏左右分屏 457 × 412', 457, 412],
        ['内容宽 599', 599, 360],
        ['近方形 600 × 600', 600, 600],
    ])('%s：折叠头图', (_label, w, h) => {
        expect(collectionDetailLayoutFor('phone', w, h)).toBe('collapsing');
    });
});

describe('左栏可见高', () => {
    it('实测：有迷你播放条时整块可见，没有时扣掉底部安全区', () => {
        expect(
            collectionPaneVisibleHeightFor(
                { height: 212, hasMusicBar: true },
                360,
                24,
                24,
                true,
            ),
        ).toBe(212);
        expect(
            collectionPaneVisibleHeightFor(
                { height: 288, hasMusicBar: false },
                360,
                24,
                24,
                false,
            ),
        ).toBe(264);
    });

    it('未量到：按窗口高 − 上下安全区 − 顶栏外框（行高 + 1dp 底边框）− 迷你播放条估，矮窗取矮档', () => {
        // 780 × 360 是矮窗：顶栏 48 + 1、迷你播放条 52
        expect(
            collectionPaneVisibleHeightFor(undefined, 360, 24, 24, true),
        ).toBe(211);
        expect(
            collectionPaneVisibleHeightFor(undefined, 360, 24, 24, false),
        ).toBe(263);
        // 1536 × 576 不是矮窗：顶栏 56 + 1、迷你播放条 64
        expect(
            collectionPaneVisibleHeightFor(undefined, 576, 24, 24, true),
        ).toBe(407);
    });

    /** 分栏区实测高的独立记账：窗口 − 上安全区 − 顶栏（行高 + 1dp 边框）−（迷你播放条 + 下安全区） */
    function measuredPanesHeight(
        windowHeight: number,
        top: number,
        bottom: number,
        hasMusicBar: boolean,
    ): number {
        const compact = windowHeight < 480;
        const appBar = (compact ? 48 : 56) + 1;
        const musicBar = hasMusicBar ? (compact ? 52 : 64) + bottom : 0;
        return windowHeight - top - appBar - musicBar;
    }

    it('整数 dp 下估值等于实测（逐 1dp 扫，含 780 × 291 这类跨 toolsFirst 阈值的高度）', () => {
        for (let h = 200; h <= 700; h += 1) {
            for (const [top, bottom] of [
                [24, 24],
                [0, 24],
                [24, 48],
            ] as const) {
                for (const hasMusicBar of [true, false]) {
                    const measured = collectionPaneVisibleHeightFor(
                        {
                            height: measuredPanesHeight(
                                h,
                                top,
                                bottom,
                                hasMusicBar,
                            ),
                            hasMusicBar,
                        },
                        h,
                        top,
                        bottom,
                        hasMusicBar,
                    );
                    expect(
                        collectionPaneVisibleHeightFor(
                            undefined,
                            h,
                            top,
                            bottom,
                            hasMusicBar,
                        ),
                    ).toBe(measured);
                }
            }
        }
    });
});

describe('迷你播放条显隐那一帧', () => {
    /** 显隐前已量到的旧实测 → 显隐那一帧（按估值）→ 分栏区重新回报后：三帧的构图 */
    function variantsAcrossToggle(
        windowWidth: number,
        windowHeight: number,
        top: number,
        bottom: number,
        from: boolean,
    ) {
        const to = !from;
        const compact = windowHeight < 480;
        const panes = (hasMusicBar: boolean) =>
            windowHeight -
            top -
            ((compact ? 48 : 56) + 1) -
            (hasMusicBar ? (compact ? 52 : 64) + bottom : 0);
        const frame = (
            measured: { height: number; hasMusicBar: boolean },
            hasMusicBar: boolean,
        ) =>
            collectionSidePaneFor(
                'phone',
                windowWidth,
                collectionPaneVisibleHeightFor(
                    measured,
                    windowHeight,
                    top,
                    bottom,
                    hasMusicBar,
                ),
            ).variant;
        return [
            frame({ height: panes(from), hasMusicBar: from }, from),
            frame({ height: panes(from), hasMusicBar: from }, to),
            frame({ height: panes(to), hasMusicBar: to }, to),
        ];
    }

    it('780 × 291、上下安全区 24，播放条消失：显隐那一帧与重新回报后构图一致', () => {
        const [, toggling, settled] = variantsAcrossToggle(
            780,
            291,
            24,
            24,
            true,
        );
        expect(toggling).toBe(settled);
    });

    it('整数 dp 下估值等于实测：跨阈值高度逐 1dp 扫，播放条显隐不产生构图往返', () => {
        for (let h = 200; h <= 520; h += 1) {
            for (const from of [true, false]) {
                const [, toggling, settled] = variantsAcrossToggle(
                    780,
                    h,
                    24,
                    24,
                    from,
                );
                expect(toggling).toBe(settled);
            }
        }
    });

    it('播放条消失、分栏区还没重新回报：不用旧实测，按估值算', () => {
        const stale = {
            height: 360 - 24 - (48 + 1) - (52 + 24),
            hasMusicBar: true,
        };
        const visible = collectionPaneVisibleHeightFor(
            stale,
            360,
            24,
            24,
            false,
        );
        expect(visible).toBe(
            collectionPaneVisibleHeightFor(undefined, 360, 24, 24, false),
        );
        expect(collectionSidePaneFor('phone', 780, visible).variant).toBe(
            'inline',
        );
    });

    it('播放条出现、分栏区还没重新回报：同样按估值', () => {
        const stale = { height: 360 - 24 - (48 + 1), hasMusicBar: false };
        expect(collectionPaneVisibleHeightFor(stale, 360, 24, 24, true)).toBe(
            collectionPaneVisibleHeightFor(undefined, 360, 24, 24, true),
        );
    });
});

describe('左栏尺寸与构图', () => {
    it('平板横屏恒为 400 栏 · 336 封面 · tablet 构图，不看栏高', () => {
        const expected = { width: 400, coverSize: 336, variant: 'tablet' };
        expect(collectionSidePaneFor('tabletLandscape', 1280, 632)).toEqual(
            expected,
        );
        expect(collectionSidePaneFor('tabletLandscape', 841, 200)).toEqual(
            expected,
        );
    });

    it('手机横屏 780 × 360（有迷你播放条，可见 212）：inline，播放条在首屏', () => {
        const pane = collectionSidePaneFor('phone', 780, 212);
        expect(pane).toEqual({ width: 351, coverSize: 110, variant: 'inline' });
        expect(playAllBottom(pane)).toBeLessThanOrEqual(212);
        expect(inlineTextColumnWidth(pane)).toBeGreaterThanOrEqual(140);
        expect(780 - pane.width).toBeGreaterThanOrEqual(300);
    });

    it('车机 1536 × 576（有迷你播放条，可见 408）：stacked，按两行标题 + 两行事实记账后播放条底边 ≤ 栏高', () => {
        const pane = collectionSidePaneFor('phone', 1536, 408);
        expect(pane).toEqual({
            width: 320,
            coverSize: 157,
            variant: 'stacked',
        });
        expect(playAllBottom(pane)).toBeLessThanOrEqual(408);
    });

    it('车机无迷你播放条（可见 472）：stacked 封面更大，播放条仍在首屏', () => {
        const pane = collectionSidePaneFor('phone', 1536, 472);
        expect(pane.variant).toBe('stacked');
        expect(pane.coverSize).toBe(221);
        expect(playAllBottom(pane)).toBeLessThanOrEqual(472);
    });

    it('stacked 栏宽不超过 400，封面不超出栏内宽（扣两侧内距与右边框）', () => {
        expect(collectionSidePaneFor('phone', 1536, 1000)).toEqual({
            width: 400,
            coverSize: 335,
            variant: 'stacked',
        });
        for (let w = 600; w <= 1600; w += 13) {
            for (let h = 300; h <= 900; h += 17) {
                const pane = collectionSidePaneFor('phone', w, h);
                if (pane.variant === 'stacked') {
                    expect(pane.coverSize).toBeLessThanOrEqual(
                        pane.width - 64 - 1,
                    );
                }
            }
        }
    });

    it('刚过分栏门槛（648 × 560、侧边安全区 48，可见 432）：封面先按左栏可用宽封顶，左栏 300、右栏 300', () => {
        expect(collectionSidePaneFor('phone', 600, 432)).toEqual({
            width: 300,
            coverSize: 181,
            variant: 'stacked',
        });
    });

    it('内容宽 620：可见高 507 → 508 封面只长 1dp，不跳回 inline', () => {
        const a = collectionSidePaneFor('phone', 620, 507);
        const b = collectionSidePaneFor('phone', 620, 508);
        expect(a.variant).toBe('stacked');
        expect(b.variant).toBe('stacked');
        expect(b.coverSize - a.coverSize).toBeLessThanOrEqual(1);
        expect(620 - b.width).toBeGreaterThanOrEqual(300);
    });

    it('窄分栏 600–700 × 可见高 150–700 逐 1dp 扫：同一构图内封面相邻差 ≤ 1，构图单调、只翻向更舒展的一侧，右栏 ≥ 300', () => {
        const rank = { toolsFirst: 0, inline: 1, stacked: 2, tablet: 3 };
        for (let w = 600; w <= 700; w += 1) {
            let previous = collectionSidePaneFor('phone', w, 150);
            for (let h = 151; h <= 700; h += 1) {
                const pane = collectionSidePaneFor('phone', w, h);
                expect(w - pane.width).toBeGreaterThanOrEqual(300);
                expect(rank[pane.variant]).toBeGreaterThanOrEqual(
                    rank[previous.variant],
                );
                expect(pane.coverSize).toBeGreaterThanOrEqual(
                    previous.coverSize,
                );
                const sameFamily =
                    pane.variant === previous.variant ||
                    (pane.variant !== 'stacked' &&
                        previous.variant !== 'stacked');
                if (sameFamily) {
                    expect(
                        pane.coverSize - previous.coverSize,
                    ).toBeLessThanOrEqual(1);
                }
                previous = pane;
            }
        }
        for (let h = 150; h <= 700; h += 7) {
            let previous = collectionSidePaneFor('phone', 600, h);
            for (let w = 601; w <= 700; w += 1) {
                const pane = collectionSidePaneFor('phone', w, h);
                expect(rank[pane.variant]).toBeGreaterThanOrEqual(
                    rank[previous.variant],
                );
                if (pane.variant === previous.variant) {
                    expect(
                        Math.abs(pane.coverSize - previous.coverSize),
                    ).toBeLessThanOrEqual(1);
                }
                previous = pane;
            }
        }
    });

    it('任何手机分栏宽度下右栏都 ≥ 300、左栏 ≥ 300', () => {
        for (let w = 600; w <= 1600; w += 7) {
            for (const h of [72, 132, 160, 212, 264, 300, 408, 472, 700]) {
                const pane = collectionSidePaneFor('phone', w, h);
                expect(pane.width).toBeGreaterThanOrEqual(300);
                expect(w - pane.width).toBeGreaterThanOrEqual(300);
            }
        }
    });

    it('可见高 ≥ 69 时三种手机构图的播放条底边都 ≤ 可见高', () => {
        for (let h = 69; h <= 900; h += 1) {
            for (const w of [600, 620, 780, 1024, 1536]) {
                const pane = collectionSidePaneFor('phone', w, h);
                expect(playAllBottom(pane)).toBeLessThanOrEqual(h);
            }
        }
    });

    it('可见高 69–194 均为 toolsFirst（固定播放条区完整落在首屏）', () => {
        for (let h = TOOLS_FIRST_PLAY_ALL_BOTTOM; h < 195; h += 1) {
            for (const w of [600, 780, 1024]) {
                expect(collectionSidePaneFor('phone', w, h).variant).toBe(
                    'toolsFirst',
                );
            }
        }
    });

    it('极矮手机横屏 780 × 280（上下安全区 24、迷你播放条在场）：播放条固定在栏顶、在首屏', () => {
        const visible = collectionPaneVisibleHeightFor(
            undefined,
            280,
            24,
            24,
            true,
        );
        expect(visible).toBe(131);
        const pane = collectionSidePaneFor('phone', 780, visible);
        expect(pane.variant).toBe('toolsFirst');
        expect(playAllBottom(pane)).toBeLessThanOrEqual(visible);
    });

    it('inline → toolsFirst 只换顺序：分界两侧封面同式、相差 ≤ 1', () => {
        const inline = collectionSidePaneFor('phone', 780, 195);
        const toolsFirst = collectionSidePaneFor('phone', 780, 194);
        expect(inline.variant).toBe('inline');
        expect(toolsFirst.variant).toBe('toolsFirst');
        expect(inline.coverSize - toolsFirst.coverSize).toBeLessThanOrEqual(1);
    });

    it('栏宽 300–325：inline / toolsFirst 的标题列 ≥ 140（按有收藏键算）', () => {
        const covered = new Set<number>();
        for (let w = 600; w <= 760; w += 1) {
            for (const h of [132, 212, 264, 360]) {
                const pane = collectionSidePaneFor('phone', w, h);
                if (pane.variant === 'stacked' || pane.width > 325) {
                    continue;
                }
                covered.add(pane.width);
                expect(inlineTextColumnWidth(pane)).toBeGreaterThanOrEqual(140);
            }
        }
        expect([...covered].sort((a, b) => a - b)).toEqual(
            Array.from({ length: 26 }, (_, i) => 300 + i),
        );
    });

    it('宽裕时 inline 封面按高封顶：72…120', () => {
        expect(collectionSidePaneFor('phone', 1000, 150).coverSize).toBe(72);
        expect(collectionSidePaneFor('phone', 1000, 300).coverSize).toBe(120);
    });
});
