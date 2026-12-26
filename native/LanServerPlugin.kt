package com.lastfall.game

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

@CapacitorPlugin(name = "LanServer")
class LanServerPlugin : Plugin() {
    private var server: LanServer? = null

    @PluginMethod
    fun start(call: PluginCall) {
        server?.stop()
        try {
            // Browsers that join get the same web build this app is running.
            val s = LanServer(call.getInt("port") ?: 47912, { path ->
                runCatching { context.assets.open("public/$path").use { it.readBytes() } }.getOrNull()
            }) { from, data -> notifyListeners("message", JSObject().put("from", from).put("data", data)) }
            s.start()
            server = s
            call.resolve()
        } catch (e: Exception) {
            call.reject(e.message ?: "Could not open the game port")
        }
    }

    @PluginMethod
    fun send(call: PluginCall) {
        server?.send(call.getString("to") ?: "", call.getString("data") ?: "")
        call.resolve()
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        server?.stop()
        server = null
        call.resolve()
    }

    override fun handleOnDestroy() {
        server?.stop()
    }
}
