package xyz.merchedits.snezhok.nativeapp.ui.screens

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil3.compose.AsyncImage
import java.io.File
import kotlinx.coroutines.*
import xyz.merchedits.snezhok.nativeapp.AppGraph
import xyz.merchedits.snezhok.nativeapp.R
import xyz.merchedits.snezhok.nativeapp.data.model.*
import xyz.merchedits.snezhok.nativeapp.data.repository.*
import xyz.merchedits.snezhok.nativeapp.ui.i18n.*
import xyz.merchedits.snezhok.nativeapp.ui.theme.*

@Composable
fun ChatComposer(
    graph: AppGraph, account: String, stream: String, text: String, change: (String) -> Unit,
    reply: MessagePreview?, edit: String?, settings: AppSettings?, closeMode: () -> Unit, sent: () -> Unit,
    canUpload: Boolean, maxBytes: Long?, online: Boolean, playback: VoicePlayback, active: Boolean,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val recorder = remember { VoiceRecorder(context) }
    val actions = rememberActions()
    val transferActions = rememberActions()
    val keyboard = LocalSoftwareKeyboardController.current
    val focus = LocalFocusManager.current
    val requester = remember { FocusRequester() }
    val colors = LocalLilac.current
    val reducedMotion = LocalReducedMotion.current
    var recording by remember { mutableStateOf<Long?>(null) }
    var selectedUris by rememberSaveable { mutableStateOf(arrayListOf<String>()) }
    var drafts by remember { mutableStateOf<List<MediaDraft>>(emptyList()) }
    var draftRestoring by remember { mutableStateOf(selectedUris.isNotEmpty()) }
    var attach by remember { mutableStateOf(false) }
    var panel by remember { mutableStateOf(false) }
    var silentMenu by remember { mutableStateOf(false) }
    var permissionDenied by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<Throwable?>(null) }
    var focused by remember { mutableStateOf(false) }
    var fieldState by remember(edit) { mutableStateOf(TextFieldValue(text, TextRange(text.length))) }
    val field = if (fieldState.text == text) fieldState else TextFieldValue(text, TextRange(text.length))
    val flow = remember(account, stream) { graph.transfers.observe(account, stream) }
    val transfers by flow.collectAsStateWithLifecycle(initialValue = emptyList())
    val editable = !actions.busy && !draftRestoring

    DisposableEffect(recorder) { onDispose { recorder.cancel() } }
    LaunchedEffect(edit) {
        if (edit != null) {
            panel = false
            requester.requestFocus()
        }
    }
    BackHandler(active && (panel || recording != null)) {
        if (recording != null) { recorder.cancel(); recording = null } else panel = false
    }

    fun remove(draft: MediaDraft) {
        drafts = drafts - draft
        selectedUris = ArrayList(selectedUris - draft.uri.toString())
        if (draft.purpose == "voice") draft.uri.path?.let { File(it).delete() }
    }

    LaunchedEffect(Unit) {
        if (!draftRestoring) return@LaunchedEffect
        try {
            drafts = selectedUris.map { raw ->
                val uri = Uri.parse(raw)
                if (uri.scheme == "file") MediaDraft(uri, "voice.m4a", "audio/mp4", "audio", "voice")
                else graph.media.inspect(uri)
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            failure = error
            selectedUris = arrayListOf()
        } finally {
            draftRestoring = false
        }
    }

    fun add(uris: List<Uri>) {
        if (uris.isEmpty()) return
        actions.run {
            val next = uris.distinct().filterNot { uri -> drafts.any { it.uri == uri } }.map { uri ->
                try {
                    context.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                } catch (_: SecurityException) {
                    // Some providers only grant access for this activity. The staged transfer owns its own copy.
                }
                graph.media.inspect(uri)
            }
            drafts = drafts + next
            selectedUris = ArrayList(drafts.map { it.uri.toString() })
        }
    }

    val photo = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(10), ::add)
    val document = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> uri?.let { add(listOf(it)) } }

    fun startRecording() {
        failure = null
        permissionDenied = false
        playback.stop()
        panel = false
        focus.clearFocus()
        keyboard?.hide()
        try {
            recorder.start()
            recording = SystemClock.elapsedRealtime()
        } catch (error: Exception) {
            recorder.cancel()
            failure = error
        }
    }
    val mic = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        if (it) startRecording() else permissionDenied = true
    }

    fun finishRecording(): MediaDraft? {
        return try {
            recorder.finish().also {
                drafts = drafts + it
                selectedUris = ArrayList(drafts.map { draft -> draft.uri.toString() })
            }
        } catch (error: Exception) {
            failure = error
            null
        } finally {
            recording = null
        }
    }

    LaunchedEffect(active) {
        if (!active && recording != null) finishRecording()
    }

    fun send(quietly: Boolean = false, attachments: List<MediaDraft> = drafts) {
        if (!editable || (text.isBlank() && (attachments.isEmpty() || edit != null))) return
        failure = null
        actions.run {
            if (edit != null) {
                graph.chats.edit(account, edit, text)
                closeMode()
            } else {
                if (attachments.isEmpty()) {
                    graph.chats.enqueue(account, stream, text, reply, null, "text", quietly)
                    graph.sync.flush()
                } else {
                    graph.transfers.enqueueBatch(account, stream, attachments, text, reply, quietly, settings, maxBytes)
                    attachments.forEach(::remove)
                }
                change("")
                closeMode()
                sent()
            }
        }
    }

    Surface(color = colors.surface) {
        Column(Modifier.fillMaxWidth()) {
            HorizontalDivider(color = colors.line)
            Column(Modifier.fillMaxWidth().padding(horizontal = 7.dp, vertical = 5.dp)) {
                (failure ?: actions.error)?.let { ErrorRow(it) }
                transferActions.error?.let { ErrorRow(it) }
                if (actions.busy || draftRestoring) LinearProgressIndicator(Modifier.fillMaxWidth())
                if (transfers.isNotEmpty()) {
                    androidx.compose.foundation.lazy.LazyColumn(Modifier.heightIn(max = 130.dp),
                        verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        items(transfers, key = { it.id }) { job ->
                            Surface(color = colors.hover, shape = controlShape) {
                                Row(Modifier.fillMaxWidth().padding(start = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                                    Glyph(R.drawable.lilac_file, tint = colors.action)
                                    Column(Modifier.weight(1f).padding(horizontal = 8.dp)) {
                                        Text(job.filename, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium)
                                        when {
                                            job.failure != null -> Text(tr("Upload failed", "Не удалось загрузить файл"), color = colors.dangerInk, style = tabularStyle)
                                            !online -> Text(tr("Waiting for a connection", "Ожидание подключения"), style = tabularStyle)
                                            else -> LinearProgressIndicator({ (job.sent.toFloat() / job.size.coerceAtLeast(1)).coerceIn(0f, 1f) }, Modifier.fillMaxWidth())
                                        }
                                    }
                                    if (job.failure != null) TextButton({ transferActions.run { graph.transfers.retry(account, job.id) } },
                                        enabled = !transferActions.busy) { Text(tr("Retry", "Повторить")) }
                                    GlyphButton(R.drawable.p_x, tr("Cancel upload", "Отменить загрузку"), !transferActions.busy) {
                                        transferActions.run { graph.transfers.cancel(account, job.id) }
                                    }
                                }
                            }
                        }
                    }
                }
                if (permissionDenied) Text(tr("Allow microphone access to record a voice message.", "Разрешите доступ к микрофону, чтобы записать голосовое сообщение."),
                    color = colors.dangerInk, modifier = Modifier.padding(8.dp))
                if (edit != null || reply != null) ComposerMode(
                    if (edit != null) tr("Editing message", "Редактирование сообщения") else tr("Reply to ${reply?.senderName}", "Ответ для ${reply?.senderName}"),
                    if (edit != null) text else reply?.let { messagePreviewText(it.text, it.kind, it.stickerId) }.orEmpty(), closeMode)
                if (drafts.isNotEmpty() && edit == null) {
                    LazyRow(Modifier.fillMaxWidth().padding(bottom = 4.dp), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                        items(drafts, key = { it.uri.toString() }) { draft ->
                            Surface(shape = controlShape, color = colors.hover) {
                                Row(Modifier.padding(start = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                                    if (draft.purpose == "voice") GlyphButton(R.drawable.p_play, tr("Preview recording", "Прослушать запись"), editable) {
                                        playback.toggle("draft", draft.uri.toString(), local = true)
                                    } else if (draft.kind == "image") AsyncImage(draft.uri, null, Modifier.size(30.dp).clip(controlShape), contentScale = ContentScale.Crop)
                                    else Glyph(R.drawable.lilac_file, tint = colors.action)
                                    Text(if (draft.purpose == "voice") tr("Voice message", "Голосовое сообщение") else draft.filename,
                                        Modifier.widthIn(max = 130.dp).padding(start = 6.dp), maxLines = 1, overflow = TextOverflow.Ellipsis, style = tabularStyle)
                                    GlyphButton(R.drawable.p_x, tr("Remove attachment", "Удалить вложение"), editable) {
                                        if (draft.purpose == "voice") playback.stop()
                                        remove(draft)
                                    }
                                }
                            }
                        }
                    }
                }
                val started = recording
                if (started != null) RecordingBar(started, discard = { recorder.cancel(); recording = null }) {
                    if (finishRecording() != null) send(attachments = drafts)
                } else {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
                        GlyphButton(if (panel) R.drawable.p_x else R.drawable.lilac_smile,
                            if (panel) tr("Close stickers", "Закрыть стикеры") else tr("Stickers and emoji", "Стикеры и эмодзи"), editable) {
                            if (!panel) { focus.clearFocus(); keyboard?.hide() }
                            panel = !panel
                        }
                        val placeholder = tr("Message", "Сообщение")
                        BasicTextField(field, { next ->
                            if (next.text.length <= 16_000) { fieldState = next; change(next.text) }
                        }, Modifier.weight(1f).defaultMinSize(minHeight = 44.dp).focusRequester(requester)
                            .onFocusChanged { focused = it.isFocused; if (focused) panel = false }
                            .semantics { contentDescription = placeholder }
                            .then(if (reducedMotion) Modifier else Modifier.animateContentSize()),
                            enabled = editable, maxLines = 5, textStyle = MaterialTheme.typography.bodyLarge.copy(color = colors.ink),
                            cursorBrush = SolidColor(colors.action), decorationBox = { inner ->
                                Box(Modifier.fillMaxWidth().clip(controlShape).background(colors.page)
                                    .border(if (focused) 1.5.dp else 1.dp, if (focused) colors.action else colors.fieldBorder, controlShape)
                                    .heightIn(min = 44.dp).padding(horizontal = 12.dp, vertical = 9.dp), contentAlignment = Alignment.CenterStart) {
                                    if (text.isEmpty()) Text(placeholder, color = colors.muted, style = MaterialTheme.typography.bodyLarge, maxLines = 1)
                                    inner()
                                }
                            })
                        GlyphButton(R.drawable.p_paperclip, tr("Attach", "Прикрепить"), canUpload && editable && edit == null) { attach = true }
                        if (text.isNotBlank() || drafts.isNotEmpty() || edit != null) {
                            Box(Modifier.padding(bottom = 2.dp)) {
                                val label = if (edit != null) tr("Save edit", "Сохранить") else tr("Send", "Отправить")
                                val enabled = editable && (edit == null || (online && text.isNotBlank()))
                                Box(Modifier.size(44.dp).clip(CircleShape).background(if (enabled) colors.action else colors.selected)
                                    .combinedClickable(enabled = enabled, role = Role.Button, onClickLabel = label,
                                        onLongClickLabel = if (edit == null) tr("Send options", "Параметры отправки") else null,
                                        onLongClick = if (edit == null) ({ silentMenu = true }) else null, onClick = { send() }),
                                    contentAlignment = Alignment.Center) {
                                    Glyph(if (edit == null) R.drawable.p_paper_plane_tilt else R.drawable.lilac_check, label,
                                        tint = if (enabled) colors.onAction else colors.muted)
                                }
                                DropdownMenu(silentMenu, { silentMenu = false }) {
                                    DropdownMenuItem({ Text(tr("Send silently", "Отправить без звука")) }, {
                                        silentMenu = false
                                        send(quietly = true)
                                    }, leadingIcon = { Glyph(R.drawable.p_bell_slash) })
                                }
                            }
                        } else GlyphButton(R.drawable.p_microphone, tr("Record voice message", "Записать голосовое"), canUpload && editable) {
                            if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) startRecording()
                            else mic.launch(Manifest.permission.RECORD_AUDIO)
                        }
                    }
                    if (panel) StickerPanel(canUpload && editable && edit == null, { sticker ->
                        actions.run {
                            graph.transfers.enqueueSticker(account, stream, sticker.id, reply, maxBytes)
                            if (reply != null) closeMode()
                            sent()
                            panel = false
                        }
                    }, { emoji ->
                        val selection = field.selection
                        val inserted = text.replaceRange(selection.min, selection.max, emoji)
                        if (inserted.length <= 16_000) {
                            fieldState = TextFieldValue(inserted, TextRange(selection.min + emoji.length))
                            change(inserted)
                        }
                    })
                }
            }
        }
    }
    if (attach && active) LilacSheet(tr("Attach", "Прикрепить"), { attach = false }) {
        SheetAction(R.drawable.lilac_image, tr("Photos and videos", "Фото и видео")) {
            attach = false
            photo.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo))
        }
        SheetAction(R.drawable.lilac_file, tr("File", "Файл")) {
            attach = false
            document.launch(arrayOf("*/*"))
        }
    }
}

@Composable
private fun ComposerMode(title: String, detail: String, close: () -> Unit) {
    val colors = LocalLilac.current
    Row(Modifier.fillMaxWidth().padding(start = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.width(2.dp).height(32.dp).background(colors.action))
        Column(Modifier.weight(1f).padding(horizontal = 8.dp)) {
            Text(title, color = colors.action, style = MaterialTheme.typography.labelMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(detail, color = colors.muted, style = tabularStyle, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        GlyphButton(R.drawable.p_x, tr("Cancel", "Отмена"), click = close)
    }
}

@Composable
private fun RecordingBar(started: Long, discard: () -> Unit, send: () -> Unit) {
    val elapsed by produceState(0L, started) {
        while (true) {
            value = SystemClock.elapsedRealtime() - started
            delay(250)
        }
    }
    val colors = LocalLilac.current
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        GlyphButton(R.drawable.p_x, tr("Discard recording", "Удалить запись"), click = discard)
        Box(Modifier.size(9.dp).clip(CircleShape).background(colors.dangerInk.copy(alpha = if (LocalReducedMotion.current || (elapsed / 500) % 2 == 0L) 1f else .5f)))
        Text(durationLabel(elapsed), Modifier.weight(1f).padding(start = 8.dp), color = colors.dangerInk,
            style = MaterialTheme.typography.titleMedium.copy(fontFeatureSettings = "tnum"))
        FilledIconButton(send) { Glyph(R.drawable.p_paper_plane_tilt, tr("Send recording", "Отправить запись")) }
    }
}

