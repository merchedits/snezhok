package xyz.merchedits.snezhok.nativeapp.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.Alignment
import xyz.merchedits.snezhok.nativeapp.R
import xyz.merchedits.snezhok.nativeapp.ui.theme.LocalLilac
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import xyz.merchedits.snezhok.nativeapp.AppGraph
import xyz.merchedits.snezhok.nativeapp.data.model.SearchResult
import xyz.merchedits.snezhok.nativeapp.ui.i18n.*
import xyz.merchedits.snezhok.nativeapp.ui.theme.controlShape

@Composable
fun SearchScreen(graph: AppGraph, account: String, stream: String?, initialQuery: String, back: () -> Unit, open: (String, String, String?) -> Unit) {
    var query by rememberSaveable(stream) { mutableStateOf(initialQuery) }
    var scope by rememberSaveable(stream) { mutableStateOf("all") }
    var retry by remember { mutableIntStateOf(0) }
    var results by remember { mutableStateOf<SearchResult?>(null) }
    var error by remember { mutableStateOf<Throwable?>(null) }
    val actions = rememberActions()
    val fileActions = rememberFileActions(graph, account)
    val scopes = listOf("all" to tr("All", "Всё"), "messages" to tr("Messages", "Сообщения"),
        "media" to tr("Media", "Медиа"), "files" to tr("Files", "Файлы"), "links" to tr("Links", "Ссылки"))
    LaunchedEffect(query, scope, retry) {
        results = null
        error = null
        val term = query.trim().take(128)
        if (term.isBlank() && scope == "all") return@LaunchedEffect
        // Instant local SQLite offline preview before remote search returns
        if (term.isNotBlank() && (scope == "all" || scope == "messages")) {
            val cached = runCatching { graph.chats.searchLocal(account, term, stream) }.getOrDefault(emptyList())
            if (cached.isNotEmpty()) {
                results = SearchResult(emptyList(), cached, emptyList())
            }
        }
        delay(250)
        try {
            val result = graph.chats.search(account, term, stream, scope)
            results = result.copy(messages = result.messages.filter { it.streamKind == "conversation" })
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            if (results == null) error = failure
        }
    }
    Column(Modifier.fillMaxSize().imePadding().navigationBarsPadding()) {
        PageBar(if (stream == null) tr("Search", "Поиск") else tr("Search in chat", "Поиск в чате"), back)
        SearchPill(query, { query = it.take(128) }, tr("Search", "Поиск"), Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
        LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            items(scopes, key = { it.first }) { (key, title) -> FilterChip(scope == key, { scope = key }, { Text(title) }) }
        }
        error?.let { ErrorRow(it) { retry++ } }
        actions.error?.let { ErrorRow(it) }
        fileActions.error?.let { ErrorRow(it) }
        if (fileActions.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        val current = results
        when {
            current == null && query.isBlank() && scope == "all" -> StatusText(tr("Search people, messages and files.", "Найдите людей, сообщения и файлы."))
            current == null && error == null -> LinearProgressIndicator(Modifier.fillMaxWidth())
            current == null -> Unit
            current.users.isEmpty() && current.messages.isEmpty() && current.files.isEmpty() -> StatusText(tr("No results found", "Ничего не найдено"))
            else -> LazyColumn(Modifier.weight(1f)) {
                items(current.users, key = { "user/${it.id}" }) { user ->
                    SearchRow(user.displayName, "@${user.username}", { Avatar(graph, account, user.displayName, user.avatarUrl, 42, identity = user.id) }) {
                        actions.run {
                            val conversation = graph.chats.create(account, listOf(user.id))
                            open(conversation.id, conversation.title, null)
                        }
                    }
                }
                items(current.messages, key = { "message/${it.id}" }) { message ->
                    val sender = message.sender
                    SearchRow(messagePreviewText(message),
                        sender.displayName, { Avatar(graph, account, sender.displayName, sender.avatarUrl, 42, identity = sender.id) }) {
                        open(message.streamId, message.sender.displayName, message.id)
                    }
                }
                items(current.files, key = { "file/${it.id}" }) { file ->
                    SearchRow(file.filename, tr("Open file", "Открыть файл"), { Glyph(R.drawable.lilac_file, tint = LocalLilac.current.action) }) { fileActions.open(file.url, file.filename, null) }
                }
            }
        }
    }
}

@Composable
private fun SearchRow(title: String, detail: String, icon: @Composable () -> Unit, click: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = click).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.size(42.dp), contentAlignment = Alignment.Center) { icon() }
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(detail, style = MaterialTheme.typography.bodySmall, color = LocalLilac.current.muted)
        }
        Glyph(R.drawable.lilac_chevron_right, tint = LocalLilac.current.muted)
    }
}
