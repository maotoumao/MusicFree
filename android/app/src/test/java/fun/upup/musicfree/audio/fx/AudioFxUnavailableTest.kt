package `fun`.upup.musicfree.audio.fx

import `fun`.upup.musicfree.audiofx.FxNative
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** JVM 上没有 libaudiofx.so，正好覆盖「原生库缺失」路径：不崩、不挂处理器、调用都安全 */
class AudioFxUnavailableTest {

    @Test
    fun `缺原生库时不可用且不挂处理器`() {
        assertFalse(FxNative.available)
        assertFalse(AudioFx.available)
        assertNull(AudioFx.newProcessor())
    }

    @Test
    fun `缺原生库时各调用都不抛`() {
        AudioFx.setParam("g", "db", -6.0)
        val stats = AudioFx.takeStats()
        assertFalse(stats.active)
        assertEquals(0, stats.sampleRate)

        val done = CountDownLatch(1)
        var error: String? = null
        AudioFx.setChain("{\"version\":1,\"nodes\":[]}") {
            error = it
            done.countDown()
        }
        done.await(5, TimeUnit.SECONDS)
        assertNotNull(error)
    }
}
