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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import xyz.merchedits.snezhok.nativeapp.AppGraph
import xyz.merchedits.snezhok.nativeapp.R
import xyz.merchedits.snezhok.nativeapp.data.model.*
import xyz.merchedits.snezhok.nativeapp.ui.i18n.*
import xyz.merchedits.snezhok.nativeapp.ui.theme.controlShape

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NewChatSheet(graph: AppGraph, account: String, self: String, close: () -> Unit, created: (ConversationSummary) -> Unit) {
    val flow = remember(account) { graph.chats.friends(account) }
    val known by flow.collectAsStateWithLifecycle(initialValue = emptyList())
    var group by rememberSaveable { mutableStateOf(false) }
    var groupTitle by rememberSaveable { mutableStateOf("") }
    var query by rememberSaveable { mutableStateOf("") }
    var results by remember { mutableStateOf<List<UserSummary>?>(null) }
    var failure by remember { mutableStateOf<Throwable?>(null) }
    var retry by remember { mutableIntStateOf(0) }
    var selected by remember { mutableStateOf<List<UserSummary>>(emptyList()) }
    val actions = rememberActions()
    LaunchedEffect(query, retry) {
        failure = null
        results = null
        if (query.isBlank()) return@LaunchedEffect
        delay(180)
        try {
            results = graph.chats.users(account, query.trim().removePrefix("@"))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            failure = error
        }
    }
    val users = (if (query.isBlank()) known.filter { it.relationship == "friend" }.map { it.user } else results.orEmpty())
        .filterNot { it.id == self }
    LilacSheet(tr("New chat", "Новый чат"), { if (!actions.busy) close() }, dismissEnabled = !actions.busy) {
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(bottom = 8.dp)) {
            listOf(tr("Direct", "Личный чат"), tr("New group", "Новая группа")).forEachIndexed { index, label ->
                SegmentedButton(selected = group == (index == 1), onClick = { group = index == 1 }, enabled = !actions.busy,
                    shape = SegmentedButtonDefaults.itemShape(index, 2)) { Text(label) }
            }
        }
        if (group) {
            OutlinedTextField(groupTitle, { groupTitle = it.take(80) }, Modifier.fillMaxWidth().padding(bottom = 8.dp),
                label = { Text(tr("Group name", "Название группы")) }, singleLine = true, enabled = !actions.busy, shape = controlShape)
            if (selected.isNotEmpty()) LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                items(selected, key = { it.id }) { user ->
                    InputChip(true, { selected = selected.filterNot { it.id == user.id } }, label = {
                        Text(user.displayName, Modifier.widthIn(max = 115.dp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }, enabled = !actions.busy, trailingIcon = { Glyph(R.drawable.p_x) })
                }
            }
        }
        SearchPill(query, { query = it.take(100) }, tr("Name or username", "Имя или имя пользователя"))
        actions.error?.let { ErrorRow(it) }
        failure?.let { ErrorRow(it) { retry++ } }
        when {
            actions.busy || (query.isNotBlank() && results == null && failure == null) -> LinearProgressIndicator(Modifier.fillMaxWidth())
            users.isEmpty() && failure == null -> StatusText(if (query.isBlank()) tr("Search for someone to start a chat.", "Найдите собеседника по имени.")
                else tr("No people found.", "Ничего не найдено."))
        }
        LazyColumn(Modifier.weight(1f, fill = false).heightIn(max = if (group) 212.dp else 300.dp)) {
            items(users, key = { it.id }) { user ->
                val checked = selected.any { it.id == user.id }
                ListItem(headlineContent = { Text(user.displayName, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    supportingContent = { Text("@${user.username}") },
                    leadingContent = { Avatar(graph, account, user.displayName, user.avatarUrl, 40, identity = user.id) },
                    trailingContent = if (group) ({ Checkbox(checked, onCheckedChange = null) }) else null,
                    modifier = Modifier.clickable(enabled = !actions.busy && (!group || checked || selected.size < 99)) {
                        if (group) selected = if (checked) selected.filterNot { it.id == user.id } else selected + user
                        else actions.run { created(graph.chats.create(account, listOf(user.id))) }
                    })
            }
        }
        if (group) Button({ actions.run { created(graph.chats.create(account, selected.map { it.id }, groupTitle.trim())) } },
            Modifier.fillMaxWidth().padding(top = 6.dp), enabled = selected.size >= 2 && groupTitle.isNotBlank() && !actions.busy, shape = controlShape) {
            Text(if (selected.size < 2) tr("Choose at least two people", "Выберите хотя бы двух человек") else tr("Create group", "Создать группу"))
        }
    }
}

