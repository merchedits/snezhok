package xyz.merchedits.snezhok.nativeapp.calls

import android.app.*
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.app.NotificationManagerCompat
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import xyz.merchedits.snezhok.nativeapp.MainActivity
import xyz.merchedits.snezhok.nativeapp.R
import xyz.merchedits.snezhok.nativeapp.SnezhokApp

class SnezhokCallForegroundService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val app get() = application as SnezhokApp
    private val controller get() = app.graph.calls
    private var started = false

    override fun onCreate() {
        super.onCreate()
        channels(this)
        scope.launch {
            combine(
                controller.state.map { state -> state.active?.let { Triple(it.title, it.muted, it.connection) } }.distinctUntilChanged(),
                app.graph.english,
            ) { summary, _ -> summary }.collect {
                val active = controller.state.value.active
                if (started && active != null) {
                    getSystemService(NotificationManager::class.java).notify(ACTIVE_ID, notification(active))
                }
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            HANG_UP -> controller.hangUp()
            MUTE -> controller.toggleMute()
            PROMOTE -> try {
                val call = controller.state.value.active
                if (call == null) {
                    controller.foregroundResult(false)
                    stopSelf()
                    return START_NOT_STICKY
                }
                val type = if (android.os.Build.VERSION.SDK_INT >= 30)
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or
                        (if (intent.getBooleanExtra("camera", false)) ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA else 0)
                else 0
                ServiceCompat.startForeground(this, ACTIVE_ID, notification(call), type)
                started = true
                controller.foregroundResult(true)
            } catch (_: RuntimeException) {
                controller.foregroundResult(false)
                if (!started) stopSelf()
            }
            else -> stopSelf()
        }
        return START_NOT_STICKY
    }

    private fun notification(call: ActiveCall): Notification {
        val en = app.graph.english.value
        val title = call.title.ifBlank { if (en) "Снежок call" else "Звонок в Снежок" }
        val caller = androidx.core.app.Person.Builder().setName(title).build()
        val hangUpIntent = action(HANG_UP, 3)
        return NotificationCompat.Builder(this, CHANNEL_ACTIVE)
            .setSmallIcon(R.drawable.ic_stat_call)
            .setContentTitle(if (en) "Снежок call" else "Звонок в Снежок")
            .setContentText(title)
            .setOngoing(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setContentIntent(openApp(this))
            .setStyle(NotificationCompat.CallStyle.forOngoingCall(caller, hangUpIntent))
            .addAction(0, if (call.muted) { if (en) "Unmute" else "Включить микрофон" } else { if (en) "Mute" else "Выключить микрофон" }, action(MUTE, 2))
            .build()
    }

    private fun action(name: String, code: Int) = PendingIntent.getService(this, code,
        Intent(this, javaClass).setAction(name), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    override fun onDestroy() {
        scope.cancel()
        controller.foregroundEnded()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        const val PROMOTE = "call.foreground"
        private const val MUTE = "call.mute"
        private const val HANG_UP = "call.hangup"
        private const val CHANNEL_ACTIVE = "active_calls"
        private const val CHANNEL_INCOMING = "incoming_calls"
        private const val ACTIVE_ID = 41
        const val INCOMING_ID = 42

        private fun channels(context: Context) {
            val manager = context.getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(NotificationChannel(CHANNEL_ACTIVE, "Звонки / Calls", NotificationManager.IMPORTANCE_LOW))
            manager.createNotificationChannel(NotificationChannel(CHANNEL_INCOMING, "Входящие / Incoming", NotificationManager.IMPORTANCE_HIGH).apply {
                setSound(null, null)
            })
        }

        private fun openApp(context: Context) = PendingIntent.getActivity(context, 1,
            Intent(context, MainActivity::class.java).setAction("call.open").addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

        fun notifyIncoming(context: Context, call: IncomingCall, en: Boolean, preview: Boolean) {
            channels(context)
            if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return
            val callerName = if (preview && call.title.isNotBlank()) call.title else if (en) "Incoming call" else "Входящий звонок"
            val caller = androidx.core.app.Person.Builder().setName(callerName).build()
            val answerIntent = openApp(context)
            val declineIntent = PendingIntent.getBroadcast(
                context,
                43,
                Intent(context, xyz.merchedits.snezhok.nativeapp.notifications.NotificationActionReceiver::class.java)
                    .setAction(xyz.merchedits.snezhok.nativeapp.notifications.NotificationActionReceiver.ACTION_DECLINE_CALL),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            val notification = NotificationCompat.Builder(context, CHANNEL_INCOMING)
                .setSmallIcon(R.drawable.ic_stat_call)
                .setContentTitle(if (en) "Снежок call" else "Звонок в Снежок")
                .setContentText(call.title.takeIf { preview })
                .setContentIntent(answerIntent)
                .setFullScreenIntent(answerIntent, true)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setOngoing(true)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, declineIntent, answerIntent))
                .setTimeoutAfter((call.expiresAt - System.currentTimeMillis()).coerceAtLeast(1))
                .build()
            context.getSystemService(NotificationManager::class.java).notify(INCOMING_ID, notification)
        }
    }
}
