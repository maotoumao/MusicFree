package `fun`.upup.musicfree.audio

import androidx.media3.common.Player
import org.junit.Assert.assertEquals
import org.junit.Test
import java.lang.reflect.Proxy

class MusicFreeForwardingPlayerTest {
    private fun recordingPlayer(calls: MutableList<String>): Player =
        Proxy.newProxyInstance(Player::class.java.classLoader, arrayOf(Player::class.java)) { _, method, _ ->
            calls += method.name
            when (method.returnType) {
                java.lang.Boolean.TYPE -> false
                Integer.TYPE -> 0
                java.lang.Long.TYPE -> 0L
                java.lang.Float.TYPE -> 0f
                else -> null
            }
        } as Player

    @Test
    fun `外部点播失败窗口内拦截远程播放，本机命令照常执行`() {
        val calls = mutableListOf<String>()
        val remote = mutableListOf<String>()
        val player = MusicFreeForwardingPlayer(recordingPlayer(calls)) { remote += it }
        player.remotePlaybackGate = { false }

        player.play()
        assertEquals(0, calls.count { it == "play" })

        player.runLocalCommand { player.play() }
        assertEquals(1, calls.count { it == "play" })
        assertEquals(listOf(MusicFreeForwardingPlayer.CMD_PLAY), remote)

        // 本机命令结束后窗口照旧生效
        player.play()
        assertEquals(1, calls.count { it == "play" })
    }
}
