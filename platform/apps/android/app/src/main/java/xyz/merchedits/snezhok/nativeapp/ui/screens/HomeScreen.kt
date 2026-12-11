package xyz.merchedits.snezhok.nativeapp.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import xyz.merchedits.snezhok.nativeapp.AppGraph
import xyz.merchedits.snezhok.nativeapp.R
import xyz.merchedits.snezhok.nativeapp.data.model.*
import xyz.merchedits.snezhok.nativeapp.data.repository.SyncStatus
import xyz.merchedits.snezhok.nativeapp.ui.i18n.*
import xyz.merchedits.snezhok.nativeapp.ui.theme.*

@Composable
fun HomeScreen(
    graph: AppGraph, account: String, me: UserSummary?, settings: AppSettings?,
    conversations: List<ConversationSummary>, ready: Boolean, sync: SyncStatus,
    tab: Int, selectTab: (Int) -> Unit, create: () -> Unit, search: (String) -> Unit,
    open: (String, String) -> Unit, active: Boolean,
) {
    var archived by rememberSaveable { mutableStateOf(false) }
    var addFriend by remember { mutableStateOf(false) }
    val friendsFlow = remember(account) { graph.chats.friends(account) }
    val requestsFlow = remember(friendsFlow) { friendsFlow.map { friends -> friends.count { it.relationship == "incoming" } }.distinctUntilChanged() }
    val requests by requestsFlow.collectAsStateWithLifecycle(0)
    val savedTabs = rememberSaveableStateHolder()
    val colors = LocalLilac.current
    val archiveView = tab == 0 && archived
    BackHandler(active && archiveView) { archived = false }
    Column(Modifier.fillMaxSize().background(colors.page)) {
        PageBar(when (tab) {
            1 -> tr("Friends", "Друзья")
            2 -> tr("Settings", "Настройки")
            else -> if (archiveView) tr("Archived chats", "Архив") else tr("Chats", "Чаты")
        }, back = if (archiveView) ({ archived = false }) else null, display = true) {
            if (tab == 0 && !archiveView) {
                GlyphButton(R.drawable.p_magnifying_glass, tr("Search messages", "Поиск сообщений")) { search("") }
                GlyphButton(R.drawable.lilac_edit, tr("New chat", "Новый чат"), click = create)
            }
            if (tab == 1) GlyphButton(R.drawable.lilac_user_plus, tr("Add friend", "Добавить друга")) { addFriend = true }
        }
        Crossfade(tab, Modifier.weight(1f), animationSpec = if (LocalReducedMotion.current) snap() else tween(170), label = "Home tab") { page ->
            savedTabs.SaveableStateProvider(page) {
                when (page) {
                    1 -> FriendsScreen(graph, account, friendsFlow, sync, open)
                    2 -> SettingsScreen(graph, account, me, settings, sync)
                    else -> Inbox(graph, account, conversations, me?.id, ready, sync, archived, { archived = true }, create, search, open,
                        active && page == tab)
                }
            }
        }
        if (!archiveView) Dock(tab, conversations.filter { !it.archived }.sumOf { it.unreadCount.toLong() }.coerceAtMost(Int.MAX_VALUE.toLong()).toInt(),
            requests, selectTab)
        else Spacer(Modifier.navigationBarsPadding())
    }
    if (addFriend) AddFriendSheet(graph, account) { addFriend = false }
}

@Composable
private fun Inbox(
    graph: AppGraph, account: String, conversations: List<ConversationSummary>, self: String?,
    ready: Boolean, sync: SyncStatus, archived: Boolean, showArchive: () -> Unit, create: () -> Unit,
    search: (String) -> Unit, open: (String, String) -> Unit, active: Boolean,
) {
    val colors = LocalLilac.current
    val typing by graph.sync.typing.collectAsStateWithLifecycle()
    val actions = rememberActions()
    var query by rememberSaveable(archived) { mutableStateOf("") }
    var selected by remember { mutableStateOf<String?>(null) }
    val savedTitle = tr("Saved messages", "Избранное")
    val items = remember(conversations, archived, query, savedTitle) {
        conversations.filter { it.archived == archived && (if (it.saved) savedTitle else it.title).contains(query.trim(), ignoreCase = true) }
    }
    val archivedCount = conversations.count { it.archived }
    val list = key(archived) { rememberLazyListState() }
    DisposableEffect(active) {
        onDispose { if (active) graph.sync.watchInboxTyping(emptySet()) }
    }
    LaunchedEffect(list, active) {
        if (!active) return@LaunchedEffect
        snapshotFlow {
            list.layoutInfo.visibleItemsInfo.asSequence().filter { it.contentType == "conversation" }
                .mapNotNull { it.key as? String }.take(16).toSet()
        }.collect(graph.sync::watchInboxTyping)
    }
    Column(Modifier.fillMaxSize().background(colors.surface)) {
        SearchPill(query, { query = it.take(128) }, tr("Search chats", "Найти в чатах"), Modifier.padding(horizontal = 16.dp, vertical = 9.dp))
        if (sync != SyncStatus.Online) {
            Row(Modifier.fillMaxWidth().background(colors.warningFill).padding(horizontal = 16.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Glyph(R.drawable.lilac_cloud_off, tint = colors.warningInk)
                Text(if (sync == SyncStatus.Connecting) tr("Connecting…", "Подключение…") else tr("No connection", "Нет подключения"),
                    color = colors.warningInk, style = MaterialTheme.typography.bodyMedium)
            }
        }
        actions.error?.let { ErrorRow(it) }
        if (query.isNotBlank()) TextButton({ search(query.trim()) }, Modifier.padding(horizontal = 10.dp)) {
            Text(tr("Find messages “${query.trim()}”", "Найти сообщения «${query.trim()}»"), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        key(archived) {
            LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = PaddingValues(bottom = 8.dp)) {
                if (!archived && archivedCount > 0 && query.isBlank()) item("archive") {
                    Row(Modifier.fillMaxWidth().clickable(onClick = showArchive).heightIn(min = 54.dp).padding(horizontal = 17.dp),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Box(Modifier.size(40.dp).clip(CircleShape).background(colors.selected), contentAlignment = Alignment.Center) {
                            Glyph(R.drawable.lilac_archive, tint = colors.action)
                        }
                        Text(tr("Archived chats", "Архив"), Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
                        CountBadge(archivedCount, colors.hover, colors.muted)
                        Glyph(R.drawable.lilac_chevron_right, tint = colors.muted)
                    }
                    HorizontalDivider(color = colors.line)
                }
                if (items.isEmpty()) item("empty") {
                    when {
                        query.isNotBlank() -> StatusText(tr("No matching chats.", "Чаты не найдены."))
                        ready && archived -> StatusText(tr("No archived chats.", "В архиве пока пусто."))
                        ready -> Column(Modifier.fillMaxWidth().padding(vertical = 16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                            KittenEmpty(tr("No chats yet", "У вас пока нет чатов"), tr("Find a friend and say hello.", "Найдите друга и поздоровайтесь."))
                            Button(create, shape = controlShape) { Text(tr("Start a chat", "Начать чат")) }
                        }
                        sync == SyncStatus.Offline -> StatusText(tr("Connect to load your chats.", "Подключитесь к сети, чтобы загрузить чаты."))
                        else -> LinearProgressIndicator(Modifier.fillMaxWidth())
                    }
                }
                items(items, key = { it.id }, contentType = { "conversation" }) { chat ->
                    ConversationItem(graph, account, chat, self, typing[chat.id].orEmpty().any { it != self },
                        { selected = chat.id }) { open(chat.id, chat.title) }
                }
            }
        }
    }
    conversations.firstOrNull { it.id == selected }?.let { chat ->
        LilacSheet(chat.displayTitle(), { if (!actions.busy) selected = null }, dismissEnabled = !actions.busy) {
            actions.error?.let { ErrorRow(it) }
            if (actions.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            chatPreferences(chat).forEach { preference ->
                SheetAction(preference.icon, preference.label, sync == SyncStatus.Online && !actions.busy) {
                    actions.run {
                        graph.chats.preferences(account, chat.id, preference.field, !preference.checked)
                        selected = null
                    }
                }
            }
        }
    }
}

@Composable
private fun Dock(tab: Int, unread: Int, requests: Int, select: (Int) -> Unit) {
    val colors = LocalLilac.current
    val labels = listOf(tr("Chats", "Чаты"), tr("Friends", "Друзья"), tr("Settings", "Настройки"))
    val glyphs = listOf(R.drawable.p_chats, R.drawable.p_users, R.drawable.p_gear)
    val fills = listOf(R.drawable.p_chats_fill, R.drawable.p_users_fill, R.drawable.p_gear_fill)
    Column(Modifier.fillMaxWidth().background(colors.surface)) {
        HorizontalDivider(color = colors.line)
        Row(Modifier.navigationBarsPadding().fillMaxWidth().selectableGroup().padding(horizontal = 4.dp, vertical = 4.dp)) {
            labels.forEachIndexed { index, label ->
                val active = index == tab
                val color = if (active) colors.action else colors.muted
                val count = when (index) { 0 -> unread; 1 -> requests; else -> 0 }
                Column(Modifier.weight(1f).clip(controlShape).selectable(active, role = Role.Tab) { select(index) }
                    .heightIn(min = 52.dp).padding(vertical = 3.dp),
                    horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Box(Modifier.width(64.dp).height(29.dp).clip(CircleShape).background(if (active) colors.selected else Color.Transparent),
                        contentAlignment = Alignment.Center) {
                        Glyph(if (active) fills[index] else glyphs[index], tint = color)
                    }
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(label, color = color, style = MaterialTheme.typography.labelSmall, maxLines = 1)
                        if (count > 0) CountBadge(count, colors.action, colors.onAction)
                    }
                }
            }
        }
    }
}

@Composable
private fun CountBadge(count: Int, fill: Color, ink: Color) {
    Surface(shape = CircleShape, color = fill, contentColor = ink) {
        Text(if (count > 999) "999+" else count.toString(), Modifier.padding(horizontal = 5.dp, vertical = 1.dp), style = tabularStyle)
    }
}

@Composable
private fun ConversationItem(
    graph: AppGraph, account: String, chat: ConversationSummary, self: String?, typing: Boolean, menu: () -> Unit, click: () -> Unit,
) {
    val colors = LocalLilac.current
    val title = chat.displayTitle()
    val peer = chat.takeIf { it.kind == "direct" }?.participants?.firstOrNull { it.id != self }
    val last = chat.lastMessage
    val preview = last?.let {
        val prefix = if (it.senderId == self && !chat.saved) tr("You: ", "Вы: ") else ""
        prefix + messagePreviewText(it.text, it.kind, it.stickerId)
    }
    Row(Modifier.fillMaxWidth().combinedClickable(onClick = click, onLongClick = menu,
        onLongClickLabel = tr("Chat options", "Действия чата")).heightIn(min = 74.dp).padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Avatar(graph, account, title, chat.avatarUrl ?: peer?.avatarUrl, 50, online = peer?.presence == "online",
            saved = chat.saved, identity = peer?.id ?: chat.id)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(title, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (chat.muted) Icon(painterResource(R.drawable.p_bell_slash), tr("Muted", "Без уведомлений"), Modifier.size(15.dp), tint = colors.muted)
                    if (chat.pinned) Icon(painterResource(R.drawable.p_push_pin), tr("Pinned", "Закреплён"), Modifier.size(15.dp), tint = colors.muted)
                }
                if (last != null) Text(formatChatTime(last.createdAt, LocalEnglish.current), color = colors.muted, style = tabularStyle)
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(if (typing) tr("Typing…", "Печатает…") else preview ?: tr("No messages yet", "Пока нет сообщений"),
                    Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis,
                    color = if (typing) colors.action else colors.muted, style = MaterialTheme.typography.bodyMedium)
                if (chat.unreadCount > 0) CountBadge(chat.unreadCount,
                    if (chat.muted) colors.hover else colors.action, if (chat.muted) colors.muted else colors.onAction)
            }
        }
    }
    HorizontalDivider(Modifier.padding(start = 78.dp), color = colors.line)
}

@Composable
fun messagePreviewText(text: String, kind: String, stickerId: String? = null): String {
    if (text.isNotBlank()) return text
    if (stickerId != null) {
        val sticker = Sticker.entries.firstOrNull { it.id == stickerId }
        return if (sticker != null) tr("Sticker: ${sticker.english}", "Стикер: ${sticker.russian}") else tr("Sticker", "Стикер")
    }
    return messageKind(kind)
}

@Composable
fun messagePreviewText(message: Message): String {
    val sticker = message.attachments.singleOrNull()?.let { Sticker.match(it.filename, it.kind, message.text) }
    return messagePreviewText(message.text, message.kind, sticker?.id)
}

@Composable
fun messageKind(kind: String): String = when (kind) {
    "voice" -> tr("Voice message", "Голосовое сообщение")
    "video-note" -> tr("Video message", "Видеосообщение")
    "media" -> tr("Photo or video", "Фото или видео")
    "file" -> tr("Attachment", "Вложение")
    "system" -> tr("Chat update", "Событие чата")
    else -> ""
}

