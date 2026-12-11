package xyz.merchedits.snezhok.nativeapp.notifications

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.RemoteInput
import kotlinx.coroutines.launch
import xyz.merchedits.snezhok.nativeapp.SnezhokApp

class NotificationActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        val app = context.applicationContext as? SnezhokApp ?: return
        val graph = app.graph

        when (action) {
            ACTION_REPLY -> {
                val account = intent.getStringExtra(MessageNotifier.EXTRA_ACCOUNT) ?: return
                val stream = intent.getStringExtra(MessageNotifier.EXTRA_STREAM) ?: return
                val seq = intent.getLongExtra(MessageNotifier.EXTRA_SEQUENCE, 0L)
                val text = RemoteInput.getResultsFromIntent(intent)
                    ?.getCharSequence(MessageNotifier.KEY_REPLY_TEXT)?.toString()?.trim().orEmpty()
                if (text.isBlank()) return
                val pending = goAsync()
                graph.scope.launch {
                    try {
                        graph.chats.enqueue(account, stream, text, null, null, "text", false)
                        if (seq > 0) runCatching { graph.chats.read(account, stream, seq) }
                        graph.sync.flush()
                        MessageNotifier.cancelStream(context, stream)
                    } finally {
                        pending.finish()
                    }
                }
            }
            ACTION_MARK_READ -> {
                val account = intent.getStringExtra(MessageNotifier.EXTRA_ACCOUNT) ?: return
                val stream = intent.getStringExtra(MessageNotifier.EXTRA_STREAM) ?: return
                val seq = intent.getLongExtra(MessageNotifier.EXTRA_SEQUENCE, 0L)
                val pending = goAsync()
                graph.scope.launch {
                    try {
                        if (seq > 0) runCatching { graph.chats.read(account, stream, seq) }
                        MessageNotifier.cancelStream(context, stream)
                    } finally {
                        pending.finish()
                    }
                }
            }
            ACTION_DECLINE_CALL -> {
                graph.calls.decline()
            }
        }
    }

    companion object {
        const val ACTION_REPLY = "xyz.merchedits.snezhok.action.REPLY"
        const val ACTION_MARK_READ = "xyz.merchedits.snezhok.action.MARK_READ"
        const val ACTION_DECLINE_CALL = "xyz.merchedits.snezhok.action.DECLINE_CALL"
    }
}
