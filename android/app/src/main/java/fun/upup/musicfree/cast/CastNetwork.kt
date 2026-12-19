package `fun`.upup.musicfree.cast

import android.content.Context
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.util.Log
import java.net.Inet4Address
import java.net.URL
import java.net.URLConnection

/**
 * 投放用的局域网：已连接、带 Wi‑Fi 或以太网传输的网络（不要求 VALIDATED / 能上外网，也排除 VPN）。
 * 系统默认网络可能是蜂窝或 VPN，所以 SSDP、设备描述、SOAP 都绑到这里给出的 [network]，推流地址取它上面的 IPv4
 * 线程：ConnectivityManager 回调在系统的 ConnectivityThread，状态经 [lock] 串行；[onChange] 在该线程上回调
 */
internal object CastNetwork {
    /** 网络集合有变化：[available] 是否还有局域网，[lost] 刚断开的那个（没有为 null） */
    fun interface Listener {
        fun onChange(available: Boolean, lost: Network?)
    }

    private const val TAG = "MusicFreeCast"
    private val lock = Any()
    private val networks = LinkedHashMap<Network, LinkProperties?>()

    @Volatile private var started = false

    @Volatile var listener: Listener? = null

    /** 幂等；进程内只注册一次，回调常驻（开销只是系统推送网络变化） */
    fun init(context: Context) {
        if (started) return
        synchronized(lock) {
            if (started) return
            started = true
        }
        val cm = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        val request = NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .addTransportType(NetworkCapabilities.TRANSPORT_ETHERNET)
            // 只有局域网、连不上外网的 Wi‑Fi 也算
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()
        // 先同步取一次快照，isLanAvailable 在回调到来前也能答对
        @Suppress("DEPRECATION")
        runCatching {
            cm.allNetworks.forEach { n ->
                val caps = cm.getNetworkCapabilities(n) ?: return@forEach
                if (isLan(caps)) synchronized(lock) { networks[n] = cm.getLinkProperties(n) }
            }
        }
        runCatching {
            cm.registerNetworkCallback(request, object : ConnectivityManager.NetworkCallback() {
                // Android 8 以下不保证 onAvailable 之后跟一次 onCapabilitiesChanged，这里自己补
                override fun onAvailable(network: Network) {
                    cm.getNetworkCapabilities(network)?.let { onCapabilitiesChanged(network, it) }
                }

                override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
                    if (!isLan(caps)) return onLost(network)
                    val added = synchronized(lock) {
                        val isNew = !networks.containsKey(network)
                        if (isNew) networks[network] = cm.getLinkProperties(network)
                        isNew
                    }
                    if (added) notifyChange(null)
                }

                override fun onLinkPropertiesChanged(network: Network, lp: LinkProperties) {
                    synchronized(lock) { if (networks.containsKey(network)) networks[network] = lp }
                }

                override fun onLost(network: Network) {
                    val removed = synchronized(lock) { networks.containsKey(network).also { networks.remove(network) } }
                    if (removed) notifyChange(network)
                }
            })
        }.onFailure { Log.w(TAG, "registerNetworkCallback failed", it) }
    }

    private fun isLan(caps: NetworkCapabilities): Boolean =
        !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) &&
            (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))

    private fun notifyChange(lost: Network?) {
        listener?.onChange(available, lost)
    }

    val available: Boolean get() = synchronized(lock) { networks.isNotEmpty() }

    /** 当前用来投放的局域网；多个时取最早连上的那个 */
    fun network(): Network? = synchronized(lock) { networks.keys.firstOrNull() }

    /** 该网络的网卡名（如 wlan0），SSDP 组播从这张卡发 */
    fun interfaceName(network: Network): String? = synchronized(lock) { networks[network]?.interfaceName }

    /** 该网络上本机的 IPv4，作为推流地址的主机；没有为 null */
    fun ipv4(network: Network): String? = synchronized(lock) {
        networks[network]?.linkAddresses
            ?.map { it.address }
            ?.firstOrNull { it is Inet4Address && !it.isLoopbackAddress && !it.isLinkLocalAddress }
            ?.hostAddress
    }

    /** UpnpSoap 的连接方式：有局域网就绑上去 */
    fun open(url: URL): URLConnection = network()?.openConnection(url) ?: url.openConnection()
}
