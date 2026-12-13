package xyz.merchedits.snezhok.nativeapp.ui.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.animation.*
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import xyz.merchedits.snezhok.nativeapp.AppGraph
import xyz.merchedits.snezhok.nativeapp.R
import xyz.merchedits.snezhok.nativeapp.data.model.*
import xyz.merchedits.snezhok.nativeapp.data.repository.*
import xyz.merchedits.snezhok.nativeapp.ui.i18n.*
import xyz.merchedits.snezhok.nativeapp.ui.theme.*

@Composable
fun ChatScreen(
    graph: AppGraph, account: String, self: String, stream: String, conversation: ConversationSummary?,
    fallbackTitle: String, conversations: List<ConversationSummary>, settings: AppSettings?,
    target: String?, clearTarget: () -> Unit, back: () -> Unit, search: () -> Unit, info: () -> Unit,
    active: Boolean,
) {
    var window by rememberSaveable { mutableIntStateOf(75) }
    var through by rememberSaveable { mutableLongStateOf(Long.MAX_VALUE) }
    var cursor by rememberSaveable { mutableStateOf<String?>(null) }
    var initial by rememberSaveable { mutableStateOf(false) }
    var loading by remember { mutableStateOf(false) }
    var olderBusy by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<Throwable?>(null) }
    var olderFailure by remember { mutableStateOf<Throwable?>(null) }
    var reload by remember { mutableIntStateOf(0) }
    var jump by remember { mutableStateOf<String?>(null) }
    var marked by remember { mutableStateOf<String?>(null) }
    val flow = remember(account, stream, self, window, through) { graph.chats.messages(account, stream, self, window, through) }
    val messages by flow.collectAsStateWithLifecycle(initialValue = emptyList())
    val sync by graph.sync.status.collectAsStateWithLifecycle()
    val online = sync == SyncStatus.Online
    val typingFlow = remember(stream) { graph.sync.typing.map { it[stream].orEmpty() }.distinctUntilChanged() }
    val peersTyping by typingFlow.collectAsStateWithLifecycle(initialValue = emptySet())
    val capabilityFlow = remember(account) {
        graph.chats.account(account).map { it?.capabilities }.distinctUntilChanged().map { raw ->
            raw?.let { parse<RuntimeCapabilities>(it) }
        }
    }
    val caps by capabilityFlow.collectAsStateWithLifecycle(initialValue = null)
    val context = LocalContext.current
    val playback = remember(account, stream) { VoicePlayback(context, graph, account) }
    val files = rememberFileActions(graph, account)
    val actions = rememberActions()
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    val colors = LocalLilac.current
    val reduced = LocalReducedMotion.current
    var text by rememberSaveable { mutableStateOf("") }
    var reply by rememberSaveable { mutableStateOf<String?>(null) }
    var edit by rememberSaveable { mutableStateOf<String?>(null) }
    var editText by rememberSaveable { mutableStateOf("") }
    var selected by remember { mutableStateOf<String?>(null) }
    var attachment by remember { mutableStateOf<Attachment?>(null) }
    var menu by remember { mutableStateOf(false) }
    var showPins by remember { mutableStateOf(false) }
    var pins by remember { mutableStateOf<List<Message>>(emptyList()) }
    var pinsBusy by remember { mutableStateOf(false) }
    var pinsError by remember { mutableStateOf<Throwable?>(null) }
    var pinsRefresh by remember { mutableIntStateOf(0) }
    val cachedPins = remember(messages) { messages.filter { it.pinnedAt != null && it.deletedAt == null }.map { it.id to it.pinnedAt } }
    val quote = remember(reply) { reply?.let { parse<MessagePreview>(it) } }
    val latest = messages.firstOrNull { it.sequence != Long.MAX_VALUE }
    val anchor = jump ?: target
    val followDistance = with(LocalDensity.current) { 24.dp.roundToPx() }

    DisposableEffect(playback) { onDispose { playback.stop() } }
    LaunchedEffect(active) {
        if (!active) {
            playback.stop()
            attachment = null
        }
    }
    LaunchedEffect(active, anchor, reload, online) {
        if (!active) return@LaunchedEffect
        failure = null
        if (!online) {
            if (sync == SyncStatus.Offline && anchor != null && messages.none { it.id == anchor }) failure = IOException()
            return@LaunchedEffect
        }
        loading = true
        olderFailure = null
        try {
            if (anchor != null) {
                val existing = messages.firstOrNull { it.id == anchor }
                if (existing == null) {
                    through = graph.chats.context(account, stream, anchor)
                    cursor = messages.takeIf { current -> current.any { it.sequence == through } }
                        ?.lastOrNull { it.sequence != Long.MAX_VALUE }?.sequence?.toString()
                }
            } else if (through == Long.MAX_VALUE) {
                val latestPage = graph.chats.load(account, stream)
                if (!initial || window <= 75) cursor = latestPage.nextCursor
            }
            initial = true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            failure = error
        } finally {
            loading = false
        }
    }
    LaunchedEffect(anchor, messages, loading) {
        if (anchor == null || loading) return@LaunchedEffect
        val index = messages.indexOfFirst { it.id == anchor }
        if (index < 0) return@LaunchedEffect
        if (through != Long.MAX_VALUE && cursor == null) cursor = messages.lastOrNull { it.sequence != Long.MAX_VALUE }?.sequence?.toString()
        list.scrollToItem(index)
        marked = anchor
        jump = null
        clearTarget()
    }
    LaunchedEffect(messages.firstOrNull()?.stableKey(), active) {
        if (active && through == Long.MAX_VALUE && anchor == null && list.firstVisibleItemIndex == 0 &&
            list.firstVisibleItemScrollOffset <= followDistance
        ) list.requestScrollToItem(0)
    }
    LaunchedEffect(marked) {
        if (marked != null) {
            delay(1_600)
            marked = null
        }
    }

    val next = cursor
    LaunchedEffect(list, next, online, active, loading, olderFailure) {
        if (!active || !online || next == null || loading || olderFailure != null) return@LaunchedEffect
        snapshotFlow {
            val layout = list.layoutInfo
            val last = layout.visibleItemsInfo.maxOfOrNull { it.index } ?: -1
            last >= 0 && last >= layout.totalItemsCount - 8
        }.distinctUntilChanged().collect { nearEnd ->
            if (!nearEnd || cursor != next || olderBusy) return@collect
            olderBusy = true
            try {
                val page = graph.chats.load(account, stream, next)
                window += page.items.size
                cursor = page.nextCursor?.takeUnless { it == next }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                olderFailure = error
            } finally {
                olderBusy = false
            }
        }
    }
    LaunchedEffect(active, online, cachedPins, pinsRefresh) {
        if (!active || !online) return@LaunchedEffect
        pinsBusy = true
        pinsError = null
        try {
            pins = graph.chats.pins(account, stream)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            pinsError = error
        } finally {
            pinsBusy = false
        }
    }
    val viewingLatest by remember(list, through, anchor, followDistance) {
        derivedStateOf { through == Long.MAX_VALUE && anchor == null &&
            list.firstVisibleItemIndex == 0 && list.firstVisibleItemScrollOffset <= followDistance }
    }
    LaunchedEffect(latest?.sequence, viewingLatest, online, active) {
        if (!active || !online || !viewingLatest || latest == null) return@LaunchedEffect
        delay(170)
        try {
            graph.chats.read(account, stream, latest.sequence)
        } catch (failure: IOException) {
            graph.sync.read(stream, latest.sequence)
        }
    }
    LaunchedEffect(text, online, active) {
        if (!online || !active) return@LaunchedEffect
        graph.sync.sendTyping(stream, text.isNotBlank())
        if (text.isNotBlank()) {
            delay(2_000)
            graph.sync.sendTyping(stream, false)
        }
    }
    fun goLatest() {
        if (through != Long.MAX_VALUE) {
            cursor = null
            window = 75
            reload++
        }
        jump = null
        clearTarget()
        through = Long.MAX_VALUE
        scope.launch { if (reduced) list.scrollToItem(0) else list.animateScrollToItem(0) }
    }
    fun replyTo(message: Message) {
        edit = null
        reply = wire.encodeToString(message.preview())
    }
    fun retry(message: Message) { actions.run { graph.chats.retry(account, message); graph.sync.flush() } }

    val title = conversation?.displayTitle() ?: fallbackTitle.ifBlank { tr("Chat", "Чат") }
    val peer = conversation?.takeIf { it.kind == "direct" }?.participants?.firstOrNull { it.id != self }
    val typing = peersTyping.any { it != self }
    val subtitle = chatSubtitle(conversation, peer, typing, sync)
    val beginCall = rememberCallPermission(graph.calls, targetStreamId = { stream }) { video ->
        playback.stop()
        graph.calls.start(CallRequest(stream), title, video)
    }
    val canCall = online && caps?.calls != false && conversation?.saved != true
    val rows = remember(messages, cursor, initial) { transcriptRows(messages, cursor != null || !initial) }
    val knownMessages = remember(messages) { messages.associateBy { it.id } }
    val visiblePins = remember(pins, knownMessages) {
        (pins.map { knownMessages[it.id] ?: it } + knownMessages.values.filter { it.pinnedAt != null })
            .filter { it.pinnedAt != null && it.deletedAt == null }
            .distinctBy { it.id }.sortedByDescending { it.pinnedAt }
    }
    val pinned = visiblePins.firstOrNull()
    Column(Modifier.fillMaxSize().background(colors.paper).imePadding().navigationBarsPadding()) {
        Surface(color = colors.surface) {
            Column(Modifier.statusBarsPadding()) {
                Row(Modifier.fillMaxWidth().heightIn(min = 64.dp), verticalAlignment = Alignment.CenterVertically) {
                    GlyphButton(R.drawable.p_arrow_left, tr("Back", "Назад"), click = back)
                    Row(Modifier.weight(1f).clickable(onClick = info).padding(vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Avatar(graph, account, title, conversation?.avatarUrl ?: peer?.avatarUrl, 40,
                            online = peer?.presence == "online", saved = conversation?.saved == true, identity = peer?.id ?: stream)
                        Column {
                            Text(title, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            subtitle?.let { Text(it, color = if (typing) colors.action else if (online && peer?.presence == "online") colors.onlineInk else colors.muted,
                                style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                        }
                    }
                    if (conversation?.saved != true) {
                        GlyphButton(R.drawable.p_phone, tr("Voice call", "Аудиозвонок"), canCall) { beginCall(false) }
                        GlyphButton(R.drawable.p_video_camera, tr("Video call", "Видеозвонок"), canCall) { beginCall(true) }
                    }
                    Box {
                        GlyphButton(R.drawable.p_dots_three_vertical, tr("Chat options", "Действия чата")) { menu = true }
                        DropdownMenu(menu, { menu = false }) {
                            DropdownMenuItem({ Text(tr("Search in chat", "Поиск в чате")) }, { menu = false; search() })
                            DropdownMenuItem({ Text(tr("Pinned messages", "Закреплённые сообщения")) }, { menu = false; showPins = true })
                            conversation?.let { chat ->
                                for (item in chatPreferences(chat)) DropdownMenuItem({ Text(item.label) }, {
                                    menu = false
                                    actions.run { graph.chats.preferences(account, stream, item.field, !item.checked) }
                                }, enabled = online && !actions.busy)
                            }
                            DropdownMenuItem({ Text(tr("Chat info", "О чате")) }, { menu = false; info() })
                        }
                    }
                }
                HorizontalDivider(color = colors.line)
            }
        }
        if (pinned != null) Surface(color = colors.surface) {
            Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.width(2.dp).height(30.dp).background(colors.action))
                Column(Modifier.weight(1f).clickable { jump = pinned.id }.padding(horizontal = 10.dp, vertical = 4.dp)) {
                    Text(tr("Pinned message", "Закреплённое сообщение"), style = MaterialTheme.typography.labelMedium, color = colors.action)
                    Text(messagePreviewText(pinned), style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                GlyphButton(R.drawable.p_push_pin, tr("Pinned messages", "Закреплённые сообщения")) { showPins = true }
            }
        }
        failure?.let { ErrorRow(it) { reload++ } }
        actions.error?.let { ErrorRow(it) }
        files.error?.let { ErrorRow(it) }
        if ((loading && messages.isEmpty()) || files.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        Box(Modifier.weight(1f).fillMaxWidth()) {
            if (messages.isEmpty()) {
                when {
                    initial && failure == null -> KittenEmpty(tr("Start the conversation", "Начните переписку"),
                        tr("Send a message or sticker.", "Отправьте сообщение или стикер."), Modifier.align(Alignment.Center))
                    !online && failure == null -> StatusText(tr("Connect to load messages.", "Подключитесь, чтобы загрузить сообщения."), Modifier.align(Alignment.Center))
                }
            } else {
                LazyColumn(Modifier.fillMaxSize(), state = list, reverseLayout = true,
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp)) {
                    items(rows, key = { it.message.stableKey() }, contentType = { "message" }) { row ->
                        val message = row.message
                        MessageBubble(graph, account, self, row, playback, conversation?.kind == "group", online, marked == message.id,
                            onMenu = { selected = message.stableKey() }, reply = { replyTo(message) }, jump = { jump = it },
                            react = { emoji -> actions.run { graph.chats.reaction(account, message, emoji) } }, retry = { retry(message) }) { media ->
                            when (media.kind) {
                                "image", "video" -> attachment = media
                                "audio" -> playback.toggle(media.id, media.url)
                                else -> files.open(media.url, media.filename, media.mimeType)
                            }
                        }
                    }
                    if (olderBusy || olderFailure != null) item(key = "older") {
                        Box(Modifier.fillMaxWidth().padding(8.dp), contentAlignment = Alignment.Center) {
                            if (olderBusy) CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp)
                            olderFailure?.let { ErrorRow(it) { olderFailure = null } }
                        }
                    }
                }
            }
            val showLatest = !viewingLatest && messages.isNotEmpty() && anchor == null
            androidx.compose.animation.AnimatedVisibility(showLatest, Modifier.align(Alignment.BottomEnd).padding(20.dp),
                enter = if (reduced) EnterTransition.None else fadeIn(), exit = if (reduced) ExitTransition.None else fadeOut()) {
                LatestButton(conversation?.unreadCount ?: 0, ::goLatest)
            }
            SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter))
        }
        ChatComposer(graph, account, stream, if (edit == null) text else editText,
            { if (edit == null) text = it else editText = it }, quote.takeIf { edit == null }, edit, settings,
            closeMode = { if (edit != null) edit = null else reply = null }, sent = ::goLatest,
            canUpload = caps?.uploads != false, maxBytes = caps?.maxUploadBytes, online = online, playback = playback, active = active)
    }
    val copied = tr("Message copied", "Сообщение скопировано")
    messages.firstOrNull { it.stableKey() == selected }?.let { message ->
        MessageActions(graph, account, self, conversation, conversations, message, online, close = { selected = null },
            reply = { replyTo(message); selected = null },
            edit = { edit = message.id; editText = message.text; selected = null },
            copy = {
                context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("Снежок", message.text))
                selected = null
                scope.launch { snackbar.showSnackbar(copied, duration = SnackbarDuration.Short) }
            }, onRetry = { retry(message); selected = null },
            onDiscard = { actions.run { graph.chats.discard(account, message) }; selected = null },
            onPin = { pinsRefresh++ })
    }
    if (showPins) PinnedSheet(visiblePins, pinsBusy, pinsError, { pinsRefresh++ }, { showPins = false }) {
        showPins = false
        jump = it.id
    }
    attachment?.takeIf { active }?.let { MediaViewerDialog(graph, account, it) { attachment = null } }
}


@Composable
private fun LatestButton(unread: Int, onClick: () -> Unit) {
    val colors = LocalLilac.current
    val label = tr("Go to latest", "К последним сообщениям")
    BadgedBox(badge = {
        if (unread > 0) Badge(containerColor = colors.action, contentColor = colors.onAction) {
            Text(if (unread > 99) "99+" else unread.toString())
        }
    }) {
        FloatingActionButton(onClick, Modifier.size(48.dp), shape = androidx.compose.foundation.shape.CircleShape,
            containerColor = colors.surface, contentColor = colors.action) {
            Glyph(R.drawable.lilac_arrow_down, if (unread > 0)
                tr("$label, $unread unread", "$label, непрочитанных: $unread") else label)
        }
    }
}
