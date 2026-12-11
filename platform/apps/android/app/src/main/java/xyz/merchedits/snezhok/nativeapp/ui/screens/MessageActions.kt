package xyz.merchedits.snezhok.nativeapp.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import xyz.merchedits.snezhok.nativeapp.AppGraph
import xyz.merchedits.snezhok.nativeapp.R
import xyz.merchedits.snezhok.nativeapp.data.model.*
import xyz.merchedits.snezhok.nativeapp.ui.i18n.tr
import xyz.merchedits.snezhok.nativeapp.ui.theme.LocalLilac

private enum class MessageAction { Menu, Forward, Delete }

@Composable
fun MessageActions(
    graph: AppGraph, account: String, self: String, conversation: ConversationSummary?, chats: List<ConversationSummary>,
    message: Message, online: Boolean, close: () -> Unit, reply: () -> Unit, edit: () -> Unit, copy: () -> Unit,
    onRetry: () -> Unit, onDiscard: () -> Unit, onPin: () -> Unit,
) {
    val actions = rememberActions()
    val colors = LocalLilac.current
    var mode by remember { mutableStateOf(MessageAction.Menu) }
    var query by remember { mutableStateOf("") }
    val queued = message.pending == true || message.failed == true
    val mine = message.sender.id == self
    val enabled = online && !actions.busy
    val title = when (mode) {
        MessageAction.Menu -> tr("Message actions", "Действия с сообщением")
        MessageAction.Forward -> tr("Forward to…", "Переслать в…")
        MessageAction.Delete -> tr("Delete message?", "Удалить сообщение?")
    }
    fun run(action: suspend () -> Unit) { actions.run { action(); close() } }

    LilacSheet(title, close, dismissEnabled = !actions.busy) {
        if (mode != MessageAction.Menu) TextButton({ mode = MessageAction.Menu }, enabled = !actions.busy) {
            Text(tr("Back to message actions", "К действиям с сообщением"))
        }
        actions.error?.let { ErrorRow(it) }
        if (actions.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        when (mode) {
            MessageAction.Menu -> {
                if (queued) {
                    if (message.failed == true) {
                        SheetAction(R.drawable.lilac_clock, tr("Retry send", "Отправить снова"), click = onRetry)
                        SheetAction(R.drawable.lilac_trash, tr("Discard message", "Удалить сообщение"), destructive = true, click = onDiscard)
                    } else Text(tr("This message will send when connected.", "Сообщение будет отправлено при подключении."), Modifier.padding(8.dp))
                } else {
                    Row(Modifier.fillMaxWidth().padding(bottom = 8.dp), horizontalArrangement = Arrangement.SpaceEvenly) {
                        for (emoji in listOf("👍", "❤️", "😂", "🔥", "😮", "😢")) {
                            val selected = message.reactions.any { it.emoji == emoji && it.reacted }
                            Surface({ run { graph.chats.reaction(account, message, emoji) } }, Modifier.size(44.dp),
                                enabled = enabled, shape = CircleShape, color = if (selected) colors.selected else colors.hover,
                                border = if (selected) androidx.compose.foundation.BorderStroke(1.dp, colors.action) else null) {
                                Box(contentAlignment = Alignment.Center) { Text(emoji, style = MaterialTheme.typography.titleMedium) }
                            }
                        }
                    }
                    SheetAction(R.drawable.lilac_reply, tr("Reply", "Ответить"), click = reply)
                    if (message.text.isNotBlank()) {
                        SheetAction(R.drawable.lilac_copy, tr("Copy", "Копировать"), click = copy)
                        if (mine) SheetAction(R.drawable.lilac_edit, tr("Edit", "Изменить"), enabled, click = edit)
                    }
                    SheetAction(R.drawable.p_push_pin, if (message.pinnedAt == null) tr("Pin", "Закрепить") else tr("Unpin", "Открепить"), enabled) {
                        run { graph.chats.pin(account, message); onPin() }
                    }
                    SheetAction(R.drawable.lilac_forward, tr("Forward", "Переслать"), enabled) { mode = MessageAction.Forward }
                    SheetAction(R.drawable.lilac_trash, tr("Delete…", "Удалить…"), enabled, destructive = true) { mode = MessageAction.Delete }
                }
            }
            MessageAction.Forward -> {
                SearchPill(query, { query = it }, tr("Find a chat", "Найти чат"))
                val savedTitle = tr("Saved messages", "Избранное")
                val results = chats.filter { (if (it.saved) savedTitle else it.title).contains(query.trim(), ignoreCase = true) }
                if (results.isEmpty()) StatusText(tr("No chats found.", "Чаты не найдены."))
                LazyColumn(Modifier.heightIn(max = 320.dp)) {
                    items(results, key = { it.id }) { chat ->
                        ListItem(headlineContent = { Text(chat.displayTitle(), maxLines = 1, overflow = TextOverflow.Ellipsis) },
                            leadingContent = { Avatar(graph, account, chat.title, chat.avatarUrl, 38, saved = chat.saved, identity = chat.id) },
                            modifier = Modifier.clickable(enabled = enabled) { run { graph.chats.forward(account, message, chat.id) } })
                    }
                }
            }
            MessageAction.Delete -> {
                SheetAction(R.drawable.lilac_trash, tr("Delete for me", "Удалить у меня"), enabled) {
                    run { graph.chats.delete(account, message, false); onPin() }
                }
                if (mine || conversation?.kind == "direct")
                    SheetAction(R.drawable.lilac_trash, tr("Delete for everyone", "Удалить у всех"), enabled, destructive = true) {
                        run { graph.chats.delete(account, message, true); onPin() }
                    }
            }
        }
    }
}

@Composable
fun PinnedSheet(messages: List<Message>, loading: Boolean, error: Throwable?, retry: () -> Unit, close: () -> Unit, select: (Message) -> Unit) {
    LilacSheet(tr("Pinned messages", "Закреплённые сообщения"), close) {
        error?.let { ErrorRow(it, retry) }
        if (loading) LinearProgressIndicator(Modifier.fillMaxWidth())
        if (messages.isEmpty() && !loading && error == null) StatusText(tr("No pinned messages.", "Нет закреплённых сообщений."))
        LazyColumn(Modifier.heightIn(max = 340.dp)) {
            items(messages, key = { it.id }) { message ->
                ListItem(headlineContent = { Text(messagePreviewText(message),
                    maxLines = 2, overflow = TextOverflow.Ellipsis) },
                    supportingContent = { Text(message.sender.displayName) },
                    modifier = Modifier.clickable { select(message) })
            }
        }
    }
}

@Composable
fun ConversationSummary.displayTitle() = if (saved) tr("Saved messages", "Избранное") else title

