package `fun`.upup.musicfree.cast

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CastVolumeTest {
    private var now = 1_000_000_000L
    private val gains = mutableListOf<Float>()
    private val vol = CastVolume({ gains += it }, {}, { now })

    private fun ms(v: Long) = v * 1_000_000

    /** 设一次音量并立刻结算（SetVolume 很快返回） */
    private fun setAndSend(v: Int) {
        assertEquals(v, vol.set(v))
        vol.sent()
    }

    @Test
    fun honoredSetKeepsUsingDevice() {
        vol.onRead(100, now)
        setAndSend(50)
        // 保持期内读到旧值：不回写
        vol.onRead(100, now + ms(700))
        assertEquals(50, vol.value)
        // 保持期后设备读回新值：照常走设备
        vol.onRead(50, now + ms(1600))
        assertFalse(vol.usingStreamGain)
        assertEquals(30, vol.set(30))
        assertTrue(gains.isEmpty())
    }

    @Test
    fun ignoredSetSwitchesToStreamGain() {
        vol.onRead(100, now)
        setAndSend(50)
        vol.onRead(100, now + ms(1600))
        assertTrue(vol.usingStreamGain)
        assertEquals(50, vol.value)
        assertEquals(0.25f, gains.last(), 1e-6f)
        // 之后不再发 SetVolume、也不采信设备读数
        assertNull(vol.set(80))
        assertEquals(0.64f, gains.last(), 1e-6f)
        vol.onRead(100, now + ms(5000))
        assertEquals(80, vol.value)
    }

    @Test
    fun slowSetIsNotJudgedWhileInFlight() {
        vol.onRead(60, now)
        vol.set(0)
        // SetVolume 排队 / 设备响应慢：在途期间读到旧值不判定
        vol.onRead(60, now + ms(1700))
        vol.onRead(60, now + ms(3000))
        assertFalse(vol.usingStreamGain)
        now += ms(3500)
        vol.sent()
        // 结算后保持期内照样不采信，之后读回目标值
        vol.onRead(60, now + ms(700))
        vol.onRead(0, now + ms(1600))
        assertFalse(vol.usingStreamGain)
        assertEquals(0, vol.value)
    }

    @Test
    fun networkFailureCancelsCheck() {
        vol.onRead(0, now)
        vol.set(50)
        // 请求没送到设备：读回原值说明不了什么，照常采信、之后还能走设备
        vol.sent(checkable = false)
        vol.onRead(0, now + ms(1600))
        assertFalse(vol.usingStreamGain)
        assertEquals(0, vol.value)
        assertEquals(100, vol.set(100))
    }

    @Test
    fun targetSeenDuringHoldSkipsCheck() {
        vol.onRead(60, now)
        setAndSend(30)
        // 保持期内已读到目标值：设备认；之后遥控器改回 60 照常跟随，不误判
        vol.onRead(30, now + ms(700))
        vol.onRead(60, now + ms(1600))
        assertFalse(vol.usingStreamGain)
        assertEquals(60, vol.value)
    }

    @Test
    fun smallJumpReadBackIsNotJudged() {
        // 差得少时读回原值可能只是档位取整：采信设备，不切增益
        vol.onRead(100, now)
        setAndSend(95)
        vol.onRead(100, now + ms(1600))
        assertFalse(vol.usingStreamGain)
        assertEquals(100, vol.value)
    }

    @Test
    fun quantizedReadBackStaysOnDevice() {
        vol.onRead(100, now)
        setAndSend(50)
        vol.onRead(47, now + ms(1600))
        assertFalse(vol.usingStreamGain)
        assertEquals(47, vol.value)
    }

    @Test
    fun laterPhysicalButtonChangeIsFollowed() {
        vol.onRead(60, now)
        setAndSend(30)
        vol.onRead(30, now + ms(1600))
        // 核对只做一次：之后设备实体按键改回 60 照常跟随
        vol.onRead(60, now + ms(3000))
        assertFalse(vol.usingStreamGain)
        assertEquals(60, vol.value)
    }

    @Test
    fun repeatedKeyPressesWithinHoldAreJudgedAgainstLastRead() {
        vol.onRead(100, now)
        setAndSend(95)
        now += ms(300)
        setAndSend(90)
        vol.onRead(100, now + ms(1600))
        assertTrue(vol.usingStreamGain)
        assertEquals(90, vol.value)
    }
}
