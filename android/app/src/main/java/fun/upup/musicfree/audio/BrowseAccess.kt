package `fun`.upup.musicfree.audio

import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.os.Build
import android.os.Process
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaSession
import java.security.MessageDigest

/**
 * 浏览树准入：浏览树会列出用户的歌单与播放历史，只对可信调用方开放（点播同样要求可浏览）。
 * 调用方的包名一律以系统按 uid 给出的归属为准：控制器自报且经系统核实的包名须在其中，未核实的看该 uid 名下全部包
 */
@OptIn(UnstableApi::class)
object BrowseAccess {

    /** 手机端 Android Auto，车机投屏与桌面车机模拟器都经它浏览 */
    private const val ANDROID_AUTO = "com.google.android.projection.gearhead"

    /**
     * Android Auto 签名证书（DER）的 SHA-256，来源：android/uamp 的
     * common/src/main/res/xml/allowed_media_browser_callers.xml 中 Android Auto 条目。
     * 正式版（release="true"，原 key 与轮换后的 key）任何安装方式都认
     */
    private val ANDROID_AUTO_RELEASE_CERT_SHA256 = setOf(
        "fdb00c43dbde8b51cb312aa81d3b5fa17713adb94b28f598d77f8eb89daceedf",
        "1ca8dcc0bed3cbd872d2cb791200c0292ca9975768a82d676b8b424fb65b5295",
    )

    /** 同一来源中 release="false" 的两项（模拟器系统镜像预装的桩包即用它签名）：只在随系统预装时认，侧载的不认 */
    private val ANDROID_AUTO_PREINSTALLED_CERT_SHA256 = setOf(
        "1975b2f17177bc89a5dff31f9e64a6cae281a53dc1d1d59b1d147fe1c82afa00",
        "70811a3eacfd2e83e18da9bfede52df16ce91f2e69a44d21f18ab66991130771",
    )

    /** Android Automotive 车机系统的媒体中心与桌面：只认系统应用或平台签名 */
    private val AUTOMOTIVE_PACKAGES = setOf("com.android.car.media", "com.android.car.carlauncher")

    fun canBrowse(context: Context, controller: MediaSession.ControllerInfo): Boolean {
        // 本应用自身：通知栏 controller、进程内保活 controller 与调试工具
        if (controller.uid == Process.myUid()) return true
        val pm = context.packageManager
        val packages = callerPackages(pm, controller)
        if (packages.isEmpty()) return false
        // 系统认可的媒体控制方只在它本身是系统应用时放行：用户授予通知使用权的第三方应用同样被判为可信，但不该读到歌单与历史
        if (controller.isTrusted && packages.all { isSystemApp(pm, it) }) return true
        return packages.any { pkg ->
            when (pkg) {
                ANDROID_AUTO -> isSignedBy(pm, pkg, ANDROID_AUTO_RELEASE_CERT_SHA256) ||
                    (isSystemApp(pm, pkg) && isSignedBy(pm, pkg, ANDROID_AUTO_PREINSTALLED_CERT_SHA256))
                in AUTOMOTIVE_PACKAGES -> isSystemApp(pm, pkg) || isPlatformSigned(pm, pkg)
                else -> false
            }
        }
    }

    /** 该控制器能代表的包：系统按 uid 给出的归属；自报包名经核实时只取它（且须属于该 uid） */
    private fun callerPackages(pm: PackageManager, controller: MediaSession.ControllerInfo): List<String> {
        val owned = pm.getPackagesForUid(controller.uid)?.toList().orEmpty()
        return if (controller.isPackageNameVerified) owned.filter { it == controller.packageName } else owned
    }

    private fun isSystemApp(pm: PackageManager, pkg: String): Boolean {
        val flags = applicationInfo(pm, pkg)?.flags ?: return false
        return flags and (ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0
    }

    private fun isPlatformSigned(pm: PackageManager, pkg: String): Boolean =
        pm.checkSignatures("android", pkg) == PackageManager.SIGNATURE_MATCH

    /** 多签名须全部在名单内；单签名看签名轮换链上任一证书 */
    private fun isSignedBy(pm: PackageManager, pkg: String, allowed: Set<String>): Boolean {
        val (signers, multiple) = signers(pm, pkg) ?: return false
        if (signers.isEmpty()) return false
        val digests = signers.map(::sha256)
        return if (multiple) digests.all { it in allowed } else digests.any { it in allowed }
    }

    /** 签名证书及是否多签名；查不到返回 null */
    @SuppressLint("PackageManagerGetSignatures")
    @Suppress("DEPRECATION")
    fun signers(pm: PackageManager, pkg: String): Pair<List<Signature>, Boolean>? = try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val info = pm.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES).signingInfo
            when {
                info == null -> null
                info.hasMultipleSigners() -> info.apkContentsSigners.toList() to true
                else -> info.signingCertificateHistory.toList() to false
            }
        } else {
            val signatures = pm.getPackageInfo(pkg, PackageManager.GET_SIGNATURES).signatures.orEmpty().toList()
            signatures to (signatures.size > 1)
        }
    } catch (_: PackageManager.NameNotFoundException) {
        null
    }

    fun sha256(signature: Signature): String =
        MessageDigest.getInstance("SHA-256").digest(signature.toByteArray()).joinToString("") { "%02x".format(it) }

    private fun applicationInfo(pm: PackageManager, pkg: String): ApplicationInfo? = try {
        pm.getApplicationInfo(pkg, 0)
    } catch (_: PackageManager.NameNotFoundException) {
        null
    }
}
