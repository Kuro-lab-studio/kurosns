package cc.cd.kurosns.callbackground

import android.content.Intent
import android.os.Build
import com.getcapacitor.*
import com.getcapacitor.annotation.CapacitorPlugin

@CapacitorPlugin(name = "KuroCallBackground")
class KuroCallBackgroundPlugin : Plugin() {
    @PluginMethod
    fun start(call: PluginCall) {
        val title = call.getString("title") ?: "KURO SNS 通話中"
        val callId = call.getString("callId") ?: ""
        val intent = Intent(context, KuroCallForegroundService::class.java)
            .setAction(KuroCallForegroundService.ACTION_START)
            .putExtra(KuroCallForegroundService.EXTRA_TITLE, title)
            .putExtra(KuroCallForegroundService.EXTRA_CALL_ID, callId)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
            call.resolve()
        } catch (error: Exception) {
            call.reject("通話バックグラウンドサービスを開始できませんでした", error)
        }
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        try {
            context.stopService(Intent(context, KuroCallForegroundService::class.java))
            call.resolve()
        } catch (error: Exception) {
            call.reject("通話バックグラウンドサービスを停止できませんでした", error)
        }
    }
}
