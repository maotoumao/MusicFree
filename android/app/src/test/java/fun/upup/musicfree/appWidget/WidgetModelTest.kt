package `fun`.upup.musicfree.appWidget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetPresenterTest {

    private fun state(
        track: WidgetTrack? = WidgetTrack("歌名", "歌手", "专辑"),
        favorited: Boolean = false,
        lyricCurrent: String = "",
        lyricNext: String = "",
        positionMs: Long = 0,
        durationMs: Long = 0,
    ) = WidgetState(
        track = track,
        playback = WidgetPlayback.PLAYING,
        favorited = favorited,
        lyricCurrent = lyricCurrent,
        lyricNext = lyricNext,
        positionMs = positionMs,
        durationMs = durationMs,
        controllable = true,
    )

    @Test
    fun `无当前曲为空状态`() {
        val p = WidgetPresenter.present(state(track = null, favorited = true))
        assertTrue(p.isEmpty)
        assertFalse(p.favorited)
        assertEquals(0, p.progressPermille)
    }

    @Test
    fun `副标题缺哪项省哪项，不留孤立分隔符`() {
        assertEquals("歌手 · 专辑", WidgetPresenter.subtitleOf("歌手", "专辑"))
        assertEquals("歌手", WidgetPresenter.subtitleOf("歌手", ""))
        assertEquals("专辑", WidgetPresenter.subtitleOf("  ", "专辑"))
        assertEquals("", WidgetPresenter.subtitleOf("", " "))
    }

    @Test
    fun `有歌词时两行即当前句与下一句`() {
        val p = WidgetPresenter.present(state(lyricCurrent = " 第一句 ", lyricNext = "第二句"))
        assertTrue(p.hasLyric)
        assertEquals("第一句", p.lyricCurrent)
        assertEquals("第二句", p.lyricNext)
    }

    @Test
    fun `无歌词时当前句回退为歌手与专辑，下一句留空`() {
        val p = WidgetPresenter.present(state(lyricCurrent = "", lyricNext = "残留"))
        assertFalse(p.hasLyric)
        assertEquals("歌手 · 专辑", p.lyricCurrent)
        assertEquals("", p.lyricNext)
    }

    @Test
    fun `进度按千分比夹在区间内，时长未知时为 0`() {
        assertEquals(0, WidgetPresenter.progressPermille(1000, 0))
        assertEquals(500, WidgetPresenter.progressPermille(30_000, 60_000))
        assertEquals(1000, WidgetPresenter.progressPermille(90_000, 60_000))
        assertEquals(0, WidgetPresenter.progressPermille(-5, 60_000))
    }

    @Test
    fun `超长文字按字符截断，不切开代理对`() {
        val emoji = "\uD83C\uDFB5"
        val long = emoji.repeat(200)
        val clipped = WidgetPresenter.clip(long)
        assertEquals(WidgetPresenter.MAX_TEXT_CHARS, clipped.codePointCount(0, clipped.length))
        assertTrue(clipped.endsWith(emoji))
        assertEquals("短", WidgetPresenter.clip("短"))
        val p = WidgetPresenter.present(state(track = WidgetTrack("长".repeat(500), "", "")))
        assertEquals(WidgetPresenter.MAX_TEXT_CHARS, p.title.length)
    }
}

class WidgetLayoutPlannerTest {

    /** 字体缩放 s 下 1em 的 dp 数 */
    private fun planner(scale: Float) = WidgetLayoutPlanner { sp -> sp * scale }

    @Test
    fun `迷你条：常规 4 格放封面，高度够时封面 48dp`() {
        val low = planner(1f).plan(WidgetKind.MINI, 300f, 56f)
        assertTrue(low.showCover)
        assertEquals(40, low.coverSizeDp)
        assertEquals(48, planner(1f).plan(WidgetKind.MINI, 300f, 72f).coverSizeDp)
    }

    @Test
    fun `迷你条 280dp 档放不下 48dp 封面时退回 40dp，不整个收起`() {
        val plan = planner(1f).plan(WidgetKind.MINI, 280f, 72f)
        assertTrue(plan.showCover)
        assertEquals(40, plan.coverSizeDp)
        assertFalse(planner(1f).plan(WidgetKind.MINI, 250f, 72f).showCover)
    }

    @Test
    fun `迷你条低于 56dp 进入紧凑档：去上下内边距、只留一行标题，常规高度不紧凑`() {
        val low = planner(1f).plan(WidgetKind.MINI, 300f, 40f)
        assertTrue(low.compact)
        assertFalse(low.showSubtitle)
        assertTrue(low.showCover)
        val regular = planner(1f).plan(WidgetKind.MINI, 300f, WidgetLayoutPlanner.MINI_REGULAR)
        assertFalse(regular.compact)
        assertTrue(regular.showSubtitle)
    }

    @Test
    fun `迷你条字体放大：标题区不足四个字先收起封面，放不下两行只留标题`() {
        val big = planner(2f).plan(WidgetKind.MINI, 300f, 56f)
        assertFalse(big.showCover)
        assertFalse(big.showSubtitle)
        assertTrue(planner(1f).plan(WidgetKind.MINI, 300f, 56f).showSubtitle)
    }

    @Test
    fun `方块只按高度决定歌手行`() {
        assertTrue(planner(1f).plan(WidgetKind.SQUARE, 110f, 110f).showSubtitle)
        assertFalse(planner(2f).plan(WidgetKind.SQUARE, 110f, 110f).showSubtitle)
    }

    @Test
    fun `标准款：高度 ≥170 放大封面与标题，最矮档收起封面与副标题但保留进度`() {
        val tall = planner(1f).plan(WidgetKind.STANDARD, 300f, 200f)
        assertEquals(84, tall.coverSizeDp)
        assertEquals(16f, tall.titleSp)
        val normal = planner(1f).plan(WidgetKind.STANDARD, 300f, 150f)
        assertEquals(64, normal.coverSizeDp)
        assertEquals(15f, normal.titleSp)
        val low = planner(1f).plan(WidgetKind.STANDARD, 300f, 110f)
        assertFalse(low.showCover)
        assertFalse(low.showSubtitle)
        assertTrue(low.showProgress)
    }

    @Test
    fun `方块最矮档：两行压条会碰到播放键时只留标题`() {
        assertTrue(planner(1f).plan(WidgetKind.SQUARE, 110f, 110f).showSubtitle)
        assertFalse(planner(1.15f).plan(WidgetKind.SQUARE, 110f, 110f).showSubtitle)
        assertTrue(planner(1.15f).plan(WidgetKind.SQUARE, 150f, 150f).showSubtitle)
    }

    @Test
    fun `方块无封面的唱片图标只在播放键与压条之间放得下时显示`() {
        assertFalse(planner(1f).plan(WidgetKind.SQUARE, 110f, 110f).showGlyph)
        assertFalse(planner(1f).plan(WidgetKind.SQUARE, 150f, 130f).showGlyph)
        assertTrue(planner(1f).plan(WidgetKind.SQUARE, 150f, 180f).showGlyph)
        assertFalse(planner(2f).plan(WidgetKind.SQUARE, 150f, 180f).showGlyph)
    }

    @Test
    fun `标准款最窄档留住 40dp 小封面，标题让到 4 个字`() {
        val narrow = planner(1f).plan(WidgetKind.STANDARD, 180f, 150f)
        assertTrue(narrow.showCover)
        assertEquals(40, narrow.coverSizeDp)
        assertEquals(64, planner(1f).plan(WidgetKind.STANDARD, 300f, 150f).coverSizeDp)
        // 高 ≥170 的最窄档不放大标题，小封面照样留住
        val narrowTall = planner(1f).plan(WidgetKind.STANDARD, 180f, 170f)
        assertEquals(15f, narrowTall.titleSp)
        assertEquals(40, narrowTall.coverSizeDp)
    }

    @Test
    fun `控制行最窄档也放得下三键加内边距，宽了间距舒展但有上限`() {
        val narrow = planner(1f).plan(WidgetKind.STANDARD, 180f, 140f)
        assertTrue(24 + 3 * 44 + 2 * narrow.controlGapDp <= 180)
        assertTrue(narrow.controlGapDp >= 8)
        assertEquals(28, planner(1f).plan(WidgetKind.STANDARD, 340f, 140f).controlGapDp)
    }

    @Test
    fun `歌词卡行数随字体缩放逐级减少：先让出下一句`() {
        val normal = planner(1f).plan(WidgetKind.LYRIC, 250f, 220f)
        assertEquals(2, normal.lyricLines)
        assertTrue(normal.showLyricNext)
        val big = planner(2f).plan(WidgetKind.LYRIC, 250f, 180f)
        assertEquals(1, big.lyricLines)
        assertFalse(big.showLyricNext)
    }

    @Test
    fun `布局只看尺寸与字号：同一尺寸结果恒定`() {
        val p = planner(1.3f)
        assertEquals(p.plan(WidgetKind.LYRIC, 260f, 220f), p.plan(WidgetKind.LYRIC, 260f, 220f))
    }
}
