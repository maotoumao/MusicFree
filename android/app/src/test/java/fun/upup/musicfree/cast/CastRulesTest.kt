package `fun`.upup.musicfree.cast

import `fun`.upup.musicfree.cast.dlna.UpnpException
import `fun`.upup.musicfree.cast.stream.StreamCodec
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.ConnectException
import java.net.SocketTimeoutException

class CastRulesTest {
    @Test
    fun castingNeedsLeadPlusOneSecondSentSinceFirstGet() {
        assertFalse(CastRules.reachedCasting(sentMs = 3000, startSentMs = -1))
        assertFalse(CastRules.reachedCasting(sentMs = 5000, startSentMs = 2000))
        assertTrue(CastRules.reachedCasting(sentMs = 5001, startSentMs = 2000))
        assertTrue(CastRules.reachedCasting(sentMs = 3001, startSentMs = 0))
    }

    @Test
    fun deviceRejectionNeedsUpnpFaultCode() {
        assertTrue(CastRules.isDeviceRejection(UpnpException("SetAVTransportURI HTTP 500 upnp=714", 500, 714)))
        // 没有 SOAP fault 的 HTTP 错误不算拒绝：不换格式重试，按控制请求失败处理
        assertFalse(CastRules.isDeviceRejection(UpnpException("SetAVTransportURI HTTP 500", 500)))
        assertFalse(CastRules.isDeviceRejection(UpnpException("SetAVTransportURI HTTP 503", 503)))
        assertFalse(CastRules.isDeviceRejection(UpnpException("SetAVTransportURI HTTP 404", 404)))
        assertFalse(CastRules.isDeviceRejection(UpnpException("response too large")))
        assertFalse(CastRules.isDeviceRejection(ConnectException("refused")))
        assertFalse(CastRules.isDeviceRejection(SocketTimeoutException("timeout")))
    }

    @Test
    fun stallCodeByProgress() {
        assertEquals(CastCode.NOT_READY, CastRules.stallCode(switched = false, remoteStarted = false, everFetched = false))
        assertEquals(CastCode.UNREACHABLE, CastRules.stallCode(switched = true, remoteStarted = false, everFetched = false))
        assertEquals(CastCode.NO_FETCH, CastRules.stallCode(switched = true, remoteStarted = true, everFetched = false))
        assertEquals(CastCode.STOPPED_BY_DEVICE, CastRules.stallCode(switched = true, remoteStarted = true, everFetched = true))
    }

    private val sinkAll = "http-get:*:audio/L16;rate=44100;channels=2:*,http-get:*:audio/x-wav:*,http-get:*:audio/x-flac:*,http-get:*:audio/mpeg:*"

    private fun keys(order: List<Pair<StreamCodec, String>>) = order.map { it.first.key }

    @Test
    fun formatOrderFollowsDeclaredFlacWavL16WithDeviceMime() {
        val order = CastRules.formatOrder("", sinkAll)
        assertEquals(listOf("flac", "wav", "l16"), keys(order))
        assertEquals("audio/x-flac", order[0].second)
        assertEquals("audio/x-wav", order[1].second)
        assertEquals(StreamCodec.L16.defaultMime, order[2].second)
    }

    @Test
    fun preferredFormatGoesFirstWithoutDuplicates() {
        assertEquals(listOf("l16", "flac", "wav"), keys(CastRules.formatOrder("l16", sinkAll)))
        // 上次可用但这次没声明的格式也先试
        assertEquals(listOf("flac", "wav"), keys(CastRules.formatOrder("flac", "http-get:*:audio/wav:*")))
        assertEquals(listOf("flac", "wav", "l16"), keys(CastRules.formatOrder("bogus", sinkAll)))
    }

    @Test
    fun onlyL16DeviceGetsOnlyL16() {
        assertEquals(listOf("l16"), keys(CastRules.formatOrder("", "http-get:*:audio/L16;rate=48000;channels=2:*")))
    }

    @Test
    fun nothingDeclaredTriesAllStartingWithWav() {
        assertEquals(listOf("wav", "flac", "l16"), keys(CastRules.formatOrder("", "")))
        assertEquals(listOf("wav", "flac", "l16"), keys(CastRules.formatOrder("", "http-get:*:audio/mpeg:*")))
    }

    @Test
    fun wholeSecondRelTimeSamplesOnlyOnTickWithSteadyClock() {
        // 整秒位置没跳：不采样
        assertNull(CastRules.latencySample(5000, 5000, 9000, 8300, 1700, 1000, 1000, playing = true))
        // 跳秒且时钟与墙钟同速：取区间中点
        assertEquals(
            (8300L + 9000L) / 2 - 1000 - 6000,
            CastRules.latencySample(6000, 5000, 9000, 8300, 1700, 1000, 1000, playing = true),
        )
        // 时钟比墙钟慢（本地暂停 / 断流）：不采样
        assertNull(CastRules.latencySample(6000, 5000, 8500, 8300, 1700, 1000, 1000, playing = true))
        // 还没有基准：不采样
        assertNull(CastRules.latencySample(6000, 5000, 9000, 8300, 1700, 1000, -1, playing = true))
    }

    @Test
    fun fractionalRelTimeUsesCurrentClock() {
        assertEquals(9000L - 1000 - 5500, CastRules.latencySample(5500, 5000, 9000, 8300, 1700, 1000, 1000, playing = true))
        assertNull(CastRules.latencySample(5500, 5600, 9000, 8300, 1700, 1000, 1000, playing = false))
    }

    @Test
    fun compensationCappedSoLeadPlusCompensationStaysWithinEightSeconds() {
        assertEquals(700, CastRules.compensationMs(700))
        assertEquals(6000, CastRules.compensationMs(9000))
        assertEquals(0, CastRules.compensationMs(-300))
        assertEquals(300L, CastRules.median(listOf(500L, 100L, 300L)))
        assertNull(CastRules.median(emptyList()))
    }
}
