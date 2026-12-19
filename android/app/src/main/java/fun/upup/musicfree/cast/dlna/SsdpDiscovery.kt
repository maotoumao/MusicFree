package `fun`.upup.musicfree.cast.dlna

import android.content.Context
import android.net.Network
import android.net.wifi.WifiManager
import java.net.DatagramPacket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.MulticastSocket
import java.net.NetworkInterface
import java.net.SocketTimeoutException

/** SSDP 搜索渲染器（同步，调用方在后台线程）：发 M-SEARCH，收集响应里的 LOCATION */
internal object SsdpDiscovery {
    private const val ADDRESS = "239.255.255.250"
    private const val PORT = 1900
    /** 实测有渲染器（100TV，CyberLinkJava）只回 rootdevice / ssdp:all，按类型搜不到；rootdevice 是 UPnP 设备必须回应的 */
    private val TARGETS = listOf(
        "urn:schemas-upnp-org:device:MediaRenderer:1",
        UpnpDevice.AV_TRANSPORT,
        "upnp:rootdevice",
    )

    /** [network] / [interfaceName] 是局域网那张网卡：socket 绑上去，组播从它发，不走蜂窝 / VPN */
    fun search(context: Context, timeoutMs: Int, network: Network?, interfaceName: String?, onLocation: (String) -> Unit) {
        val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        val lock = wifi?.createMulticastLock("MusicFree:ssdp")?.apply {
            setReferenceCounted(false)
            acquire()
        }
        try {
            MulticastSocket(null as java.net.SocketAddress?).use { socket ->
                socket.reuseAddress = true
                socket.bind(InetSocketAddress(0))
                network?.let { runCatching { it.bindSocket(socket) } }
                socket.timeToLive = 2
                (interfaceName?.let { runCatching { NetworkInterface.getByName(it) }.getOrNull() } ?: lanInterface())
                    ?.let { runCatching { socket.networkInterface = it } }
                val group = InetAddress.getByName(ADDRESS)
                repeat(2) {
                    for (st in TARGETS) {
                        val msg = "M-SEARCH * HTTP/1.1\r\nHOST: $ADDRESS:$PORT\r\nMAN: \"ssdp:discover\"\r\n" +
                            "MX: 2\r\nST: $st\r\nUSER-AGENT: Android UPnP/1.1 MusicFree/1\r\n\r\n"
                        val bytes = msg.toByteArray(Charsets.US_ASCII)
                        socket.send(DatagramPacket(bytes, bytes.size, group, PORT))
                    }
                }
                val seen = HashSet<String>()
                val deadline = System.currentTimeMillis() + timeoutMs
                val buf = ByteArray(4096)
                while (true) {
                    val left = deadline - System.currentTimeMillis()
                    if (left <= 0) break
                    socket.soTimeout = left.toInt()
                    val packet = DatagramPacket(buf, buf.size)
                    try {
                        socket.receive(packet)
                    } catch (e: SocketTimeoutException) {
                        break
                    }
                    val text = String(packet.data, 0, packet.length, Charsets.UTF_8)
                    val location = text.lineSequence()
                        .firstOrNull { it.startsWith("location:", ignoreCase = true) }
                        ?.substringAfter(':')?.trim()
                    if (location != null && seen.add(location)) onLocation(location)
                }
            }
        } finally {
            lock?.release()
        }
    }

    /** Wi‑Fi（或以太网）上的 IPv4 网卡，组播从这里发 */
    private fun lanInterface(): NetworkInterface? = NetworkInterface.getNetworkInterfaces()?.toList()
        ?.filter { it.isUp && !it.isLoopback && it.supportsMulticast() && it.inetAddresses.toList().any { a -> a is Inet4Address } }
        ?.sortedBy { if (it.name.startsWith("wlan")) 0 else 1 }
        ?.firstOrNull()
}
