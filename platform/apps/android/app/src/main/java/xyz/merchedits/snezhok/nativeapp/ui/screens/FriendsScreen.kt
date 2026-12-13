package xyz.merchedits.snezhok.nativeapp.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.distinctUntilChanged
import xyz.merchedits.snezhok.nativeapp.AppGraph
import xyz.merchedits.snezhok.nativeapp.R
import xyz.merchedits.snezhok.nativeapp.data.model.*
import xyz.merchedits.snezhok.nativeapp.data.repository.SyncStatus
import xyz.merchedits.snezhok.nativeapp.data.repository.parse
import xyz.merchedits.snezhok.nativeapp.ui.i18n.*
import xyz.merchedits.snezhok.nativeapp.ui.theme.*

@Composable
fun FriendsScreen(graph: AppGraph, account: String, flow: Flow<List<FriendEntry>>, sync: SyncStatus, open: (String, String) -> Unit) {
    val friends by flow.collectAsStateWithLifecycle(emptyList())
    val actions = rememberActions()
    val colors = LocalLilac.current
    var filter by rememberSaveable { mutableIntStateOf(0) }
    var query by rememberSaveable { mutableStateOf("") }
    var selected by remember { mutableStateOf<String?>(null) }
    var pendingCall by remember { mutableStateOf<CallRequest?>(null) }
    var callTitle by remember { mutableStateOf("") }
    val startCall = rememberCallPermission(graph.calls, targetStreamId = { pendingCall?.streamId }) { video ->
        pendingCall?.let { graph.calls.start(it, callTitle, video) }
        pendingCall = null
    }
    val online = sync == SyncStatus.Online
    val capsFlow = remember(account) {
        graph.chats.account(account).map { it?.capabilities }.distinctUntilChanged()
            .map { raw -> raw?.let { parse<RuntimeCapabilities>(it) }?.calls != false }
    }
    val callsEnabled by capsFlow.collectAsStateWithLifecycle(true)
    val incoming = friends.count { it.relationship == "incoming" }
    val labels = listOf(tr("All", "Все"), tr("Online", "В сети"), tr("Requests", "Заявки"), tr("Blocked", "Заблокированные"))
    val items = friends.filter { entry ->
        val included = when (filter) {
            1 -> entry.relationship == "friend" && entry.user.presence == "online"
            2 -> entry.relationship == "incoming" || entry.relationship == "outgoing"
            3 -> entry.relationship == "blocked"
            else -> entry.relationship != "blocked"
        }
        val q = query.trim().removePrefix("@")
        included && (entry.user.displayName.contains(q, ignoreCase = true) || entry.user.username.contains(q, ignoreCase = true))
    }
    fun dm(entry: FriendEntry, call: Boolean) {
        actions.run {
            val chat = graph.chats.create(account, listOf(entry.user.id))
            selected = null
            if (call) {
                if (graph.calls.returnToCallIfActive(chat.id)) return@run
                pendingCall = CallRequest(chat.id)
                callTitle = chat.title
                startCall(false)
            } else open(chat.id, chat.title)
        }
    }
    Column(Modifier.fillMaxSize()) {
        SearchPill(query, { query = it }, tr("Find a friend", "Найти друга"), Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
        LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            items(labels.size) { index ->
                FilterChip(filter == index, { filter = index }, { Text(if (index == 2 && incoming > 0) "${labels[index]} $incoming" else labels[index]) })
            }
        }
        actions.error?.let { ErrorRow(it) }
        if (actions.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        if (items.isEmpty()) StatusText(when {
            query.isNotBlank() -> tr("No people found.", "Ничего не найдено.")
            filter == 1 -> tr("No friends online.", "Сейчас никого нет в сети.")
            filter == 2 -> tr("No requests.", "Заявок пока нет.")
            filter == 3 -> tr("No blocked people.", "Нет заблокированных пользователей.")
            else -> tr("No friends yet.", "У вас пока нет друзей.")
        })
        LazyColumn(Modifier.weight(1f)) {
            items(items, key = { it.user.id }) { entry ->
                val user = entry.user
                Row(Modifier.fillMaxWidth().clickable(enabled = !actions.busy && (online || entry.relationship != "friend")) {
                    if (entry.relationship == "friend") dm(entry, false) else selected = user.id
                }.heightIn(min = 68.dp).padding(horizontal = 16.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Avatar(graph, account, user.displayName, user.avatarUrl, online = user.presence == "online" && entry.relationship == "friend", identity = user.id)
                    Column(Modifier.weight(1f)) {
                        Text(user.displayName, style = MaterialTheme.typography.titleMedium)
                        Text("@${user.username}", color = colors.muted, style = MaterialTheme.typography.bodySmall)
                        if (entry.relationship == "outgoing") Text(tr("Request sent", "Заявка отправлена"), color = colors.muted, style = MaterialTheme.typography.bodySmall)
                    }
                    GlyphButton(R.drawable.p_dots_three_vertical, tr("Actions", "Действия"), !actions.busy) { selected = user.id }
                }
                val request = entry.requestId
                if (entry.relationship == "incoming" && request != null) Row(Modifier.padding(start = 76.dp, bottom = 7.dp),
                    horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                    Button({ actions.run { graph.chats.friendResponse(account, request, true) } }, enabled = online && !actions.busy, shape = controlShape,
                        contentPadding = PaddingValues(horizontal = 10.dp)) { Text(tr("Accept", "Принять")) }
                    TextButton({ actions.run { graph.chats.friendResponse(account, request, false) } }, enabled = online && !actions.busy,
                        contentPadding = PaddingValues(horizontal = 6.dp)) { Text(tr("Decline", "Отклонить")) }
                }
                HorizontalDivider(Modifier.padding(start = 76.dp), color = colors.line)
            }
        }
    }
    friends.firstOrNull { it.user.id == selected }?.let { entry ->
        val id = entry.user.id
        val request = entry.requestId
        val enabled = online && !actions.busy
        fun action(block: suspend () -> Unit) { actions.run { block(); selected = null } }
        LilacSheet(entry.user.displayName, { if (!actions.busy) selected = null }, dismissEnabled = !actions.busy) {
            actions.error?.let { ErrorRow(it) }
            if (actions.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            when (entry.relationship) {
                "friend" -> {
                    SheetAction(R.drawable.p_chats, tr("Message", "Написать"), enabled) { dm(entry, false) }
                    SheetAction(R.drawable.p_phone, tr("Call", "Позвонить"), enabled && callsEnabled) { dm(entry, true) }
                    SheetAction(R.drawable.lilac_trash, tr("Remove friend", "Удалить из друзей"), enabled, destructive = true) {
                        action { graph.chats.friendAction(account, "friends/$id", "DELETE") }
                    }
                }
                "outgoing" -> if (request != null) SheetAction(R.drawable.p_x, tr("Cancel request", "Отменить заявку"), enabled) {
                    action { graph.chats.friendAction(account, "friends/requests/$request", "DELETE") }
                }
                "incoming" -> if (request != null) {
                    SheetAction(R.drawable.lilac_check, tr("Accept", "Принять"), enabled) { action { graph.chats.friendResponse(account, request, true) } }
                    SheetAction(R.drawable.p_x, tr("Decline", "Отклонить"), enabled) { action { graph.chats.friendResponse(account, request, false) } }
                }
            }
            val blocked = entry.relationship == "blocked"
            SheetAction(R.drawable.lilac_info, if (blocked) tr("Unblock", "Разблокировать") else tr("Block", "Заблокировать"), enabled, destructive = !blocked) {
                action { graph.chats.friendAction(account, "friends/$id/block", if (blocked) "DELETE" else "POST") }
            }
        }
    }
}

@Composable
fun AddFriendSheet(graph: AppGraph, account: String, close: () -> Unit) {
    var username by rememberSaveable { mutableStateOf("") }
    val actions = rememberActions()
    val value = username.trim().removePrefix("@")
    LilacSheet(tr("Add friend", "Добавить друга"), { if (!actions.busy) close() }, dismissEnabled = !actions.busy) {
        OutlinedTextField(username, { username = it.take(33) }, Modifier.fillMaxWidth(), singleLine = true, enabled = !actions.busy,
            label = { Text(tr("Username", "Имя пользователя")) }, shape = controlShape)
        actions.error?.let { ErrorRow(it) }
        if (actions.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        Button({ actions.run { graph.chats.friendRequest(account, value); close() } }, Modifier.fillMaxWidth().padding(top = 10.dp),
            enabled = !actions.busy && value.matches(Regex("[a-zA-Z0-9_.-]{3,32}")), shape = controlShape) {
            Text(tr("Send request", "Отправить заявку"))
        }
    }
}

