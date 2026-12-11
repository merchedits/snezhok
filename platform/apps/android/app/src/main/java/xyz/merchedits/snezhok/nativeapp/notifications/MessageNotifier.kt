package xyz.merchedits.snezhok.nativeapp.notifications

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import java.time.ZonedDateTime
import xyz.merchedits.snezhok.nativeapp.MainActivity
import xyz.merchedits.snezhok.nativeapp.R
import xyz.merchedits.snezhok.nativeapp.data.model.AppSettings
import xyz.merchedits.snezhok.nativeapp.data.model.ConversationSummary
import xyz.merchedits.snezhok.nativeapp.data.model.Message

object MessageNotifier {
    const val CHANNEL_MESSAGES = "messages"
    const val CHANNEL_SILENT = "messages_silent"
    const val KEY_REPLY_TEXT = "snezhok_reply_text"
    const val EXTRA_ACCOUNT = "account"
    const val EXTRA_STREAM = "stream"
    const val EXTRA_SEQUENCE = "sequence"
    const val EXTRA_TITLE = "title"

    private fun ensureChannels(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_MESSAGES, "Сообщения / Messages", NotificationManager.IMPORTANCE_HIGH),
        )
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_SILENT, "Тихие сообщения / Silent", NotificationManager.IMPORTANCE_LOW).apply {
                setSound(null, null)
                enableVibration(false)
            },
        )
    }

    fun isQuietHours(settings: AppSettings?): Boolean {
        val start = settings?.quietHoursStart ?: return false
        val end = settings.quietHoursEnd ?: return false
        val now = ZonedDateTime.now()
        val days = settings.quietHoursDays
        val dayOfWeek = now.dayOfWeek.value % 7 // Sunday = 0 .. Saturday = 6
        if (days != null && days.isNotEmpty() && dayOfWeek !in days) return false
        val minutes = now.hour * 60 + now.minute
        return if (start <= end) minutes in start until end else (minutes >= start || minutes < end)
    }

    fun notifyMessage(
        context: Context,
        account: String,
        selfUserId: String,
        message: Message,
        conversation: ConversationSummary?,
        settings: AppSettings?,
    ) {
        if (message.sender.id == selfUserId || message.deletedAt != null || message.kind == "system") return
        if (settings?.messageNotifications == false) return
        if (conversation?.muted == true) return
        if (isQuietHours(settings)) return
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return
        ensureChannels(context)

        val en = settings?.language == "en"
        val previews = settings?.notificationPreviews != false
        val silent = message.silent == true || settings?.notificationSound == false
        val channelId = if (silent) CHANNEL_SILENT else CHANNEL_MESSAGES
        val chatTitle = conversation?.title?.ifBlank { message.sender.displayName } ?: message.sender.displayName
        val body = if (!previews) {
            if (en) "New message" else "Новое сообщение"
        } else when {
            message.text.isNotBlank() -> message.text
            message.kind == "voice" -> if (en) "Voice message" else "Голосовое сообщение"
            message.kind == "video-note" -> if (en) "Video message" else "Видеосообщение"
            message.attachments.any { it.kind == "image" } -> if (en) "Photo" else "Фото"
            message.attachments.any { it.kind == "video" } -> if (en) "Video" else "Видео"
            else -> if (en) "Attachment" else "Вложение"
        }

        val notifId = notificationId(message.streamId)
        val openIntent = PendingIntent.getActivity(
            context,
            notifId,
            Intent(context, MainActivity::class.java)
                .setAction("chat.open")
                .putExtra(EXTRA_STREAM, message.streamId)
                .putExtra(EXTRA_TITLE, chatTitle)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

        val sender = Person.Builder()
            .setKey(message.sender.id)
            .setName(message.sender.displayName)
            .build()
        val me = Person.Builder().setKey(selfUserId).setName(if (en) "You" else "Вы").build()
        val style = NotificationCompat.MessagingStyle(me)
            .setGroupConversation(conversation?.kind == "group")
            .setConversationTitle(if (conversation?.kind == "group") chatTitle else null)
            .addMessage(body, message.createdAt, sender)

        val remoteInput = RemoteInput.Builder(KEY_REPLY_TEXT)
            .setLabel(if (en) "Reply…" else "Ответить…")
            .build()
        val replyPending = PendingIntent.getBroadcast(
            context,
            notifId + 1,
            Intent(context, NotificationActionReceiver::class.java)
                .setAction(NotificationActionReceiver.ACTION_REPLY)
                .putExtra(EXTRA_ACCOUNT, account)
                .putExtra(EXTRA_STREAM, message.streamId)
                .putExtra(EXTRA_SEQUENCE, message.sequence),
            PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val replyAction = NotificationCompat.Action.Builder(
            R.drawable.p_paper_plane_tilt,
            if (en) "Reply" else "Ответить",
            replyPending,
        ).addRemoteInput(remoteInput).setAllowGeneratedReplies(true).build()

        val markReadPending = PendingIntent.getBroadcast(
            context,
            notifId + 2,
            Intent(context, NotificationActionReceiver::class.java)
                .setAction(NotificationActionReceiver.ACTION_MARK_READ)
                .putExtra(EXTRA_ACCOUNT, account)
                .putExtra(EXTRA_STREAM, message.streamId)
                .putExtra(EXTRA_SEQUENCE, message.sequence),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

        val notification = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_stat_call)
            .setStyle(style)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            .setSilent(silent)
            .setVisibility(if (previews) NotificationCompat.VISIBILITY_PRIVATE else NotificationCompat.VISIBILITY_SECRET)
            .setContentIntent(openIntent)
            .addAction(replyAction)
            .addAction(0, if (en) "Mark read" else "Прочитано", markReadPending)
            .build()

        context.getSystemService(NotificationManager::class.java).notify(notifId, notification)
    }

    fun cancelStream(context: Context, streamId: String) {
        context.getSystemService(NotificationManager::class.java).cancel(notificationId(streamId))
    }

    private fun notificationId(streamId: String): Int = 10_000 + (streamId.hashCode() and 0x7FFF)
}
