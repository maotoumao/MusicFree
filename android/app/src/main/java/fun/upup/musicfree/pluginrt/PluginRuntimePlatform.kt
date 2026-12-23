package `fun`.upup.musicfree.pluginrt

import android.app.Application
import com.facebook.proguard.annotations.DoNotStrip
import com.facebook.react.modules.network.OkHttpClientProvider
import `fun`.upup.musicfree.BuildConfig
import java.io.File
import java.io.OutputStream
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit
import org.json.JSONArray
import org.json.JSONObject

/** C++ 插件运行时（cpp/plugin-runtime）在安卓上要的东西：前导字节码与网络执行器 */
@DoNotStrip
internal object PluginRuntimePlatform {
    private const val PRELUDE_ASSET = "pluginRuntime.hbc"

    private lateinit var application: Application

    fun attach(application: Application) {
        this.application = application
    }

    /** 只读映射，各运行时共用同一份内存；资源必须不压缩（build.gradle 的 noCompress） */
    @DoNotStrip
    @JvmStatic
    fun mapPrelude(): ByteBuffer = application.assets.openFd(PRELUDE_ASSET).use { asset ->
        asset.createInputStream().channel.use {
            it.map(FileChannel.MapMode.READ_ONLY, asset.startOffset, asset.length)
        }
    }

    @DoNotStrip
    @JvmStatic
    fun createHttp(handle: Long): PluginHttp = PluginHttp(handle) { sink ->
        val timers = ScheduledThreadPoolExecutor(1) { Thread(it, "mf-plugin-http").apply { isDaemon = true } }.apply {
            removeOnCancelPolicy = true
            setKeepAliveTime(30, TimeUnit.SECONDS)
            allowCoreThreadTimeOut(true)
        }
        PluginHttpExecutor(
            OkHttpClientProvider.getOkHttpClient(),
            PluginCookies(File(application.filesDir, "pluginCookies"), timers),
            "MusicFree/${BuildConfig.VERSION_NAME}",
            timers,
            sink,
        )
    }
}

/** 执行器与 C++ 之间的转换；消息字段见 src/pluginRuntime/protocol.ts */
@DoNotStrip
internal class PluginHttp(private val handle: Long, create: (ResponseSink) -> PluginHttpExecutor) : ResponseSink {
    private val executor = create(this)

    @DoNotStrip
    fun grant(rt: Int, pid: Int, igen: Int, pluginId: String) = executor.grant(InstanceKey(rt, pid, igen), pluginId)

    @DoNotStrip
    fun revoke(rt: Int, pid: Int, igen: Int) = executor.revoke(InstanceKey(rt, pid, igen))

    @DoNotStrip
    fun revokeRuntime(rt: Int) = executor.revokeRuntime(rt)

    @DoNotStrip
    fun clearCookies(pluginId: String) = executor.clearCookies(pluginId)

    @DoNotStrip
    fun handle(rt: Int, pid: Int, igen: Int, json: String, body: ByteArray?) {
        val from = InstanceKey(rt, pid, igen)
        val message = JSONObject(json)
        val rid = message.getInt("rid")
        when (message.getString("t")) {
            "request" -> executor.execute(from, rid, parse(message, body))
            "abort" -> executor.abort(from, rid)
            "responseAck" -> executor.acknowledge(from, rid)
        }
    }

    private fun parse(message: JSONObject, binary: ByteArray?): PluginRequest {
        val headers = message.getJSONObject("headers")
        return PluginRequest(
            url = message.getString("url"),
            method = message.getString("method"),
            headers = headers.keys().asSequence().map { it to headers.getString(it) }.toList(),
            body = binary ?: if (message.isNull("body")) null else message.getString("body").toByteArray(),
            timeoutMs = message.getDouble("timeout").toLong(),
            maxRedirects = if (message.has("maxRedirects")) message.getInt("maxRedirects") else null,
            maxContentLength = if (message.has("maxContentLength")) message.getLong("maxContentLength") else null,
            withCredentials = message.getBoolean("withCredentials"),
            asText = message.getString("responseType") == "text",
            family = if (message.has("family")) message.getInt("family") else null,
        )
    }

    override fun openBody(): OutputStream = NativeBody()

    override fun onResponse(from: InstanceKey, rid: Int, response: PluginResponse) {
        val headers = JSONObject()
        for ((name, values) in response.headers)
            headers.put(name, if (name == "set-cookie") JSONArray(values) else values.first())
        val message = reply("response", from, rid)
            .put("status", response.status)
            .put("statusText", response.statusText)
            .put("headers", headers)
            .put("finalUrl", response.finalUrl)
        deliver(handle, from.rt, from.pid, from.igen, message.toString(), (response.body as NativeBody).take(), response.isText)
    }

    override fun onError(from: InstanceKey, rid: Int, error: PluginRequestError) {
        val message = reply("requestError", from, rid)
            .put("code", error.code)
            .put("message", error.message)
            .put("cause", error.cause)
        deliver(handle, from.rt, from.pid, from.igen, message.toString(), 0, false)
    }

    private fun reply(type: String, to: InstanceKey, rid: Int) =
        JSONObject().put("t", type).put("pid", to.pid).put("igen", to.igen).put("rid", rid)

    private companion object {
        /** 交回插件线程，并接管 body（0 表示没有）；handle 对应的宿主已销毁时只释放 body */
        @DoNotStrip
        @JvmStatic
        external fun deliver(
            handle: Long,
            rt: Int,
            pid: Int,
            igen: Int,
            json: String,
            body: Long,
            isText: Boolean,
        )
    }
}

/** 直接写进原生内存的响应体；只在一条线程上用 */
@DoNotStrip
internal class NativeBody : OutputStream() {
    private var body = create()

    override fun write(byte: Int) = write(byteArrayOf(byte.toByte()))

    override fun write(bytes: ByteArray, offset: Int, length: Int) = append(body, bytes, offset, length)

    /** 交出所有权 */
    fun take(): Long = body.also { body = 0 }

    override fun close() {
        if (body != 0L) release(take())
    }

    private companion object {
        @DoNotStrip
        @JvmStatic
        external fun create(): Long

        @DoNotStrip
        @JvmStatic
        external fun append(body: Long, bytes: ByteArray, offset: Int, length: Int)

        @DoNotStrip
        @JvmStatic
        external fun release(body: Long)
    }
}
