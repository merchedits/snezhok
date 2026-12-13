package xyz.merchedits.snezhok.nativeapp.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import xyz.merchedits.snezhok.nativeapp.AppGraph
import xyz.merchedits.snezhok.nativeapp.R
import xyz.merchedits.snezhok.nativeapp.data.model.*
import xyz.merchedits.snezhok.nativeapp.data.repository.SyncStatus
import xyz.merchedits.snezhok.nativeapp.ui.i18n.*
import xyz.merchedits.snezhok.nativeapp.ui.theme.*

data class ChatPreference(val field: String, val checked: Boolean, val icon: Int, val label: String, val title: String)

@Composable
fun chatPreferences(chat: ConversationSummary) = listOf(
    ChatPreference("pinned", chat.pinned, R.drawable.p_push_pin,
        if (chat.pinned) tr("Unpin chat", "Открепить чат") else tr("Pin chat", "Закрепить чат"), tr("Pin chat", "Закрепить чат")),
    ChatPreference("muted", chat.muted, R.drawable.p_bell_slash,
        if (chat.muted) tr("Unmute chat", "Включить уведомления") else tr("Mute chat", "Без уведомлений"), tr("Mute chat", "Без уведомлений")),
    ChatPreference("archived", chat.archived, R.drawable.lilac_archive,
        if (chat.archived) tr("Unarchive chat", "Вернуть из архива") else tr("Archive chat", "В архив"), tr("Archived", "В архиве")),
)

@Composable
fun chatSubtitle(chat: ConversationSummary?, peer: UserSummary?, typing: Boolean, sync: SyncStatus): String? {
    val english = LocalEnglish.current
    return when {
        typing -> tr("Typing…", "Печатает…")
        sync == SyncStatus.Offline -> tr("No connection", "Нет подключения")
        sync == SyncStatus.Connecting -> tr("Connecting…", "Подключение…")
        chat?.kind == "group" -> tr("Members: ${chat.participants.size}", "Участники: ${chat.participants.size}")
        peer?.presence == "online" -> tr("Online", "В сети")
        peer != null && peer.lastSeenAt > 0 -> {
            val time = formatChatTime(peer.lastSeenAt, english)
            tr("Last seen $time", "Был(а) в сети $time")
        }
        else -> null
    }
}

@Composable
fun ChatInfoScreen(
    graph: AppGraph, account: String, self: String, stream: String, chat: ConversationSummary?, title: String,
    sync: SyncStatus, callsEnabled: Boolean, back: () -> Unit, search: () -> Unit,
) {
    val colors = LocalLilac.current
    val actions = rememberActions()
    val peer = chat?.takeIf { it.kind == "direct" }?.participants?.firstOrNull { it.id != self }
    val name = chat?.displayTitle() ?: title
    val start = rememberCallPermission(graph.calls, targetStreamId = { stream }) { graph.calls.start(CallRequest(stream), name, it) }
    val online = sync == SyncStatus.Online
    Column(Modifier.fillMaxSize().navigationBarsPadding()) {
        PageBar(tr("Chat info", "О чате"), back)
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Avatar(graph, account, name, chat?.avatarUrl ?: peer?.avatarUrl, 84, peer?.presence == "online", chat?.saved == true, peer?.id ?: stream)
                Text(name, style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
                peer?.let { Text("@${it.username}", color = colors.action) }
                chatSubtitle(chat, peer, false, sync)?.let { Text(it, color = colors.muted) }
                peer?.let {
                    if (it.statusText.isNotBlank()) Text(it.statusText, textAlign = TextAlign.Center)
                    if (it.bio.isNotBlank()) Text(it.bio, color = colors.muted, textAlign = TextAlign.Center)
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally)) {
                if (chat?.saved != true) {
                    InfoAction(R.drawable.p_phone, tr("Call", "Позвонить"), online && callsEnabled) { start(false) }
                    InfoAction(R.drawable.p_video_camera, tr("Video", "Видео"), online && callsEnabled) { start(true) }
                }
                InfoAction(R.drawable.p_magnifying_glass, tr("Search", "Поиск"), true, search)
            }
            actions.error?.let { ErrorRow(it) }
            if (chat != null) {
                Surface(shape = cardShape, color = colors.surface) {
                    Column {
                        chatPreferences(chat).forEach {
                            ListItem(headlineContent = { Text(it.title) }, leadingContent = { Glyph(it.icon, tint = colors.action) },
                                trailingContent = { Switch(it.checked, { checked ->
                                    actions.run { graph.chats.preferences(account, chat.id, it.field, checked) }
                                }, enabled = online && !actions.busy) })
                        }
                    }
                }
                if (chat.kind == "group") {
                    var renaming by remember { mutableStateOf(false) }
                    var adding by remember { mutableStateOf(false) }
                    var leaving by remember { mutableStateOf(false) }
                    var groupName by remember(chat.title) { mutableStateOf(chat.title) }
                    var searchQuery by remember { mutableStateOf("") }
                    var searchUsers by remember { mutableStateOf<List<UserSummary>>(emptyList()) }
                    LaunchedEffect(adding, searchQuery) {
                        if (!adding || searchQuery.trim().length < 2) { searchUsers = emptyList(); return@LaunchedEffect }
                        kotlinx.coroutines.delay(250)
                        val memberIds = chat.participants.mapTo(HashSet()) { it.id }
                        searchUsers = runCatching { graph.chats.users(account, searchQuery.trim()) }
                            .getOrDefault(emptyList()).filterNot { it.id in memberIds }
                    }
                    Surface(shape = cardShape, color = colors.surface) {
                        Column {
                            Row(
                                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text(tr("Members", "Участники"), style = MaterialTheme.typography.titleSmall)
                                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    TextButton({ groupName = chat.title; renaming = true }, enabled = online && !actions.busy) {
                                        Text(tr("Rename", "Переименовать"))
                                    }
                                    TextButton({ searchQuery = ""; adding = true }, enabled = online && !actions.busy) {
                                        Text(tr("Add", "Добавить"))
                                    }
                                }
                            }
                            chat.participants.forEach { user ->
                                ListItem(
                                    headlineContent = { Text(user.displayName) },
                                    supportingContent = { Text("@${user.username}") },
                                    leadingContent = { Avatar(graph, account, user.displayName, user.avatarUrl, 40, user.presence == "online", identity = user.id) },
                                    trailingContent = if (user.id != self) ({
                                        TextButton(
                                            onClick = { actions.run { graph.chats.removeGroupMember(account, chat.id, user.id) } },
                                            enabled = online && !actions.busy,
                                        ) { Text(tr("Remove", "Убрать"), color = colors.dangerInk) }
                                    }) else null,
                                )
                            }
                            HorizontalDivider(color = colors.line)
                            ListItem(
                                headlineContent = { Text(tr("Leave group", "Покинуть группу"), color = colors.dangerInk) },
                                modifier = Modifier.clickable(enabled = online && !actions.busy) { leaving = true },
                            )
                        }
                    }
                    if (renaming) LilacSheet(tr("Rename group", "Название группы"), { renaming = false }) {
                        OutlinedTextField(groupName, { groupName = it.take(80) }, Modifier.fillMaxWidth().padding(horizontal = 16.dp),
                            singleLine = true, label = { Text(tr("Group name", "Название")) })
                        Row(Modifier.fillMaxWidth().padding(16.dp), horizontalArrangement = Arrangement.End) {
                            TextButton({ renaming = false }) { Text(tr("Cancel", "Отмена")) }
                            Button(
                                onClick = {
                                    actions.run {
                                        graph.chats.renameGroup(account, chat.id, groupName)
                                        renaming = false
                                    }
                                },
                                enabled = groupName.trim().isNotEmpty() && !actions.busy,
                            ) { Text(tr("Save", "Сохранить")) }
                        }
                    }
                    if (adding) LilacSheet(tr("Add member", "Добавить участника"), { adding = false }) {
                        SearchPill(searchQuery, { searchQuery = it.take(64) }, tr("Search people", "Поиск людей"), Modifier.padding(16.dp))
                        searchUsers.forEach { candidate ->
                            ListItem(
                                headlineContent = { Text(candidate.displayName) },
                                supportingContent = { Text("@${candidate.username}") },
                                leadingContent = { Avatar(graph, account, candidate.displayName, candidate.avatarUrl, 38, identity = candidate.id) },
                                modifier = Modifier.clickable(enabled = !actions.busy) {
                                    actions.run {
                                        graph.chats.addGroupMember(account, chat.id, candidate.id)
                                        adding = false
                                    }
                                },
                            )
                        }
                    }
                    if (leaving) LilacSheet(tr("Leave group?", "Покинуть группу?"), { leaving = false }) {
                        SheetAction(R.drawable.lilac_forward, tr("Leave group", "Покинуть группу"), destructive = true) {
                            actions.run {
                                graph.chats.leaveGroup(account, chat.id)
                                leaving = false
                                back()
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun InfoAction(icon: Int, label: String, enabled: Boolean, click: () -> Unit) {
    val colors = LocalLilac.current
    FilledTonalButton(click, enabled = enabled, shape = controlShape, contentPadding = PaddingValues(horizontal = 11.dp, vertical = 8.dp)) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Glyph(icon, tint = if (enabled) colors.action else colors.muted)
            Text(label, style = MaterialTheme.typography.labelSmall)
        }
    }
}

