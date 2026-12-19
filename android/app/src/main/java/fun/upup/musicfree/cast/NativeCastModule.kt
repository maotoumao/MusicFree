package `fun`.upup.musicfree.cast

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.WritableMap
import com.facebook.react.module.annotations.ReactModule
import `fun`.upup.musicfree.cast.dlna.UpnpDevice
import `fun`.upup.musicfree.specs.NativeCastSpec

/**
 * DLNA 投放的桥：只做参数 / 事件转换，规则都在 [CastController]。
 * 契约见 src/native/specs/NativeCast.ts；NativeCastSpec 由 codegen 生成，首次 build 后才存在
 */
@ReactModule(name = NativeCastModule.NAME)
class NativeCastModule(reactContext: ReactApplicationContext) : NativeCastSpec(reactContext) {
    private val listener = object : CastController.Listener {
        override fun onDevices(devices: List<UpnpDevice>, searching: Boolean) = emitOnDevices(devicesEvent(devices, searching))

        override fun onState(state: CastController.State) = emitOnState(stateEvent(state))

        override fun onEnded(udn: String, name: String, code: String) = emitOnEnded(
            Arguments.createMap().apply {
                putString("udn", udn)
                putString("name", name)
                putString("code", code)
            },
        )

        override fun onLanChange(available: Boolean) =
            emitOnLanChange(Arguments.createMap().apply { putBoolean("available", available) })
    }

    init {
        CastController.init(reactContext)
        CastController.setListener(listener)
    }

    override fun startDiscovery() = CastController.startDiscovery()

    override fun stopDiscovery() = CastController.stopDiscovery()

    override fun connect(udn: String, preferredFormat: String, promise: Promise) =
        CastController.connect(udn, preferredFormat, { promise.resolve(null) }, { code, message -> promise.reject(code, message) })

    override fun disconnect(promise: Promise) {
        CastController.disconnect()
        promise.resolve(null)
    }

    override fun switchToLocal(promise: Promise) {
        CastController.switchToLocal()
        promise.resolve(null)
    }

    override fun setRemoteVolume(volume: Double, promise: Promise) =
        CastController.setRemoteVolume(volume.toInt()) { e ->
            when (e) {
                null -> promise.resolve(null)
                is CastFailure -> promise.reject(e.code, e.message)
                else -> promise.reject(CastCode.UNREACHABLE, e.message ?: e.toString())
            }
        }

    override fun getState(promise: Promise) = promise.resolve(stateEvent(CastController.state()))

    override fun isLanAvailable(): Boolean = CastController.isLanAvailable

    override fun getDiagnostics(promise: Promise) = promise.resolve(CastController.diagnostics())

    override fun invalidate() {
        CastController.clearListener(listener)
        super.invalidate()
    }

    private fun devicesEvent(devices: List<UpnpDevice>, searching: Boolean): WritableMap {
        val list = Arguments.createArray()
        devices.forEach { d ->
            list.pushMap(
                Arguments.createMap().apply {
                    putString("udn", d.udn)
                    putString("name", d.name)
                    putString("manufacturer", d.manufacturer)
                    putString("model", d.model)
                    putBoolean("hasVolume", d.renderingControl != null)
                },
            )
        }
        return Arguments.createMap().apply {
            putArray("devices", list)
            putBoolean("searching", searching)
        }
    }

    private fun stateEvent(s: CastController.State): WritableMap = Arguments.createMap().apply {
        val d = s.device
        putString("state", s.phase)
        putString("udn", d?.udn.orEmpty())
        putString("name", d?.name.orEmpty())
        putString("manufacturer", d?.manufacturer.orEmpty())
        putString("model", d?.model.orEmpty())
        putBoolean("hasVolume", d?.renderingControl != null)
        putString("format", s.format)
        putDouble("remoteVolume", s.remoteVolume.toDouble())
        putDouble("latencyMs", s.latencyMs.toDouble())
    }

    companion object {
        const val NAME = "NativeCast"
    }
}
