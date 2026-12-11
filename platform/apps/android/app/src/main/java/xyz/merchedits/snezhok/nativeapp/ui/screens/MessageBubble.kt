package xyz.merchedits.snezhok.nativeapp.ui.screens

import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import coil3.compose.AsyncImagePainter
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import xyz.merchedits.snezhok.nativeapp.AppGraph
import xyz.merchedits.snezhok.nativeapp.R
import xyz.merchedits.snezhok.nativeapp.data.model.*
import xyz.merchedits.snezhok.nativeapp.ui.i18n.LocalEnglish
import xyz.merchedits.snezhok.nativeapp.ui.i18n.tr
import xyz.merchedits.snezhok.nativeapp.ui.media.ThumbHashDecoder
import xyz.merchedits.snezhok.nativeapp.ui.text.formatRichText
import xyz.merchedits.snezhok.nativeapp.ui.theme.*
import kotlin.math.roundToInt

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MessageBubble(
    graph: AppGraph, account: String, self: String, row: TranscriptRow, playback: VoicePlayback,
    group: Boolean, online: Boolean, highlighted: Boolean, onMenu: () -> Unit, reply: () -> Unit,
    jump: (String) -> Unit, react: (String) -> Unit, retry: () -> Unit, open: (Attachment) -> Unit,
) {
    val message = row.message
    val mine = message.sender.id == self
    val system = message.kind == "system"
    val deleted = message.deletedAt != null
    val interactive = !system && !deleted
    val committed = interactive && message.pending != true && message.failed != true
    val colors = LocalLilac.current
    val radius = LocalBubbleRadius.current.dp
    val corner = if (!row.joinsNewer) 5.dp else radius
    val shape = RoundedCornerShape(radius, radius, if (mine) corner else radius, if (mine) radius else corner)
    val sticker = remember(message) { message.attachments.singleOrNull()?.let { Sticker.match(it.filename, it.kind, message.text) } }
    val longLabel = tr("Message actions", "Действия с сообщением")
    val replyLabel = tr("Reply", "Ответить")
    val haptics = LocalHapticFeedback.current
    val currentReply by rememberUpdatedState(reply)
    val currentMenu by rememberUpdatedState(onMenu)
    val threshold = with(LocalDensity.current) { 62.dp.toPx() }
    var drag by remember { mutableFloatStateOf(0f) }
    val gesture = Modifier
        .then(if (interactive) Modifier.pointerInput(message.id) {
            detectTapGestures(onLongPress = {
                haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                currentMenu()
            })
        }.semantics {
            onLongClick(longLabel) { currentMenu(); true }
            if (committed) customActions = listOf(CustomAccessibilityAction(replyLabel) { currentReply(); true })
        } else Modifier)
        .then(if (committed) Modifier.pointerInput(message.id, threshold) {
            detectHorizontalDragGestures(onDragEnd = {
                if (drag >= threshold) currentReply()
                drag = 0f
            }, onDragCancel = { drag = 0f }) { _, amount ->
                val next = (drag - amount).coerceIn(0f, threshold * 1.14f)
                if (drag < threshold && next >= threshold) haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                drag = next
            }
        } else Modifier)
    val position = if (system) Alignment.CenterHorizontally else if (mine) Alignment.End else Alignment.Start

    Column(Modifier.fillMaxWidth().background(if (highlighted) colors.selected else Color.Transparent)
        .padding(bottom = if (row.joinsNewer) 3.dp else 12.dp)) {
        if (row.day != null) {
            Surface(Modifier.align(Alignment.CenterHorizontally).padding(top = 10.dp, bottom = 12.dp), shape = CircleShape, color = colors.hover) {
                Text(formatChatDay(row.day, LocalEnglish.current), Modifier.padding(horizontal = 12.dp, vertical = 3.dp),
                    color = colors.muted, style = MaterialTheme.typography.labelSmall)
            }
        }
        Box(Modifier.fillMaxWidth()) {
            if (drag > 0f) Glyph(R.drawable.lilac_reply, replyLabel, Modifier.align(Alignment.CenterEnd).padding(end = 6.dp), colors.action)
            Row(Modifier.fillMaxWidth().offset { IntOffset(-drag.roundToInt(), 0) },
                horizontalArrangement = if (mine) Arrangement.End else if (system) Arrangement.Center else Arrangement.Start,
                verticalAlignment = Alignment.Bottom) {
                if (group && !mine && !system) {
                    Box(Modifier.width(36.dp).padding(bottom = 20.dp)) {
                        if (!row.joinsNewer) Avatar(graph, account, message.sender.displayName, message.sender.avatarUrl, 28,
                            identity = message.sender.id)
                    }
                }
                Column(Modifier.fillMaxWidth(.83f), horizontalAlignment = position) {
                    if (sticker != null && interactive) {
                        if (group && !mine && !row.joinsOlder)
                            Text(message.sender.displayName, style = MaterialTheme.typography.labelMedium, color = colors.action)
                        Image(painterResource(sticker.art), tr("Sticker: ${sticker.english}", "Стикер: ${sticker.russian}"),
                            Modifier.size(124.dp).then(gesture))
                    } else {
                        val fill = when { system -> colors.hover; mine -> colors.outgoing; else -> colors.incoming }
                        val bubble = Modifier.clip(shape).background(fill).then(
                            if (!mine && !system) Modifier.border(1.dp, colors.line, shape) else Modifier
                        ).then(gesture)
                        val onlyVisual = interactive && message.text.isBlank() && message.forwardedFrom == null &&
                            message.replyTo == null && message.attachments.singleOrNull()?.kind in setOf("image", "video")
                        Column(bubble.padding(horizontal = if (onlyVisual) 3.dp else 11.dp, vertical = if (onlyVisual) 3.dp else 8.dp),
                            verticalArrangement = Arrangement.spacedBy(5.dp)) {
                            if (group && !mine && interactive && !row.joinsOlder)
                                Text(message.sender.displayName, style = MaterialTheme.typography.labelMedium, color = colors.action)
                            if (interactive) {
                                message.forwardedFrom?.let {
                                    Text(tr("Forwarded from ${it.senderName}", "Переслано от ${it.senderName}"),
                                        color = colors.action, style = MaterialTheme.typography.labelMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                                message.replyTo?.let { quote ->
                                    Row(Modifier.height(IntrinsicSize.Min).clip(RoundedCornerShape(8.dp)).background(colors.hover)
                                        .clickable { jump(quote.id) }.padding(end = 8.dp)) {
                                        Box(Modifier.width(3.dp).fillMaxHeight().background(colors.action))
                                        Column(Modifier.padding(start = 8.dp, top = 5.dp, bottom = 5.dp)) {
                                            Text(quote.senderName, color = colors.action, style = MaterialTheme.typography.labelMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                            Text(messagePreviewText(quote.text, quote.kind, quote.stickerId), style = MaterialTheme.typography.bodySmall,
                                                maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        }
                                    }
                                }
                                message.attachments.forEach { attachment ->
                                    key(attachment.id) {
                                        AttachmentContent(graph, account, attachment, playback,
                                            onLongClick = { haptics.performHapticFeedback(HapticFeedbackType.LongPress); currentMenu() }) { open(attachment) }
                                    }
                                }
                            }
                            if (deleted) {
                                Text(tr("Message deleted", "Сообщение удалено"), color = colors.muted, style = MaterialTheme.typography.bodyLarge)
                            } else if (message.text.isNotEmpty()) {
                                val styled = remember(message.text, colors.action, colors.hover, colors.muted) {
                                    formatRichText(message.text, colors.action, colors.hover, colors.muted)
                                }
                                Text(styled, color = colors.ink, style = MaterialTheme.typography.bodyLarge)
                            }
                        }
                    }
                    if (interactive && message.reactions.isNotEmpty()) {
                        FlowRow(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            message.reactions.forEach { reaction ->
                                FilterChip(reaction.reacted, { react(reaction.emoji) }, { Text("${reaction.emoji} ${reaction.count}") },
                                    enabled = committed && online, shape = CircleShape,
                                    border = FilterChipDefaults.filterChipBorder(enabled = committed && online, selected = reaction.reacted,
                                        borderColor = colors.line, selectedBorderColor = colors.action))
                            }
                        }
                    }
                    MessageFooter(message, mine && interactive, retry)
                }
            }
        }
    }
}

@Composable
private fun MessageFooter(message: Message, delivery: Boolean, retry: () -> Unit) {
    val colors = LocalLilac.current
    val time = remember(message.createdAt) { formatMessageTime(message.createdAt) }
    Row(Modifier.padding(top = 4.dp, start = 4.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        Text(time, style = tabularStyle, color = colors.muted)
        if (message.editedAt != null && message.deletedAt == null) Text(tr("edited", "изм."), style = tabularStyle, color = colors.muted)
        if (message.pinnedAt != null && message.deletedAt == null) FooterIcon(R.drawable.p_push_pin, tr("Pinned", "Закреплено"), colors.muted)
        if (delivery) when {
            message.failed == true -> {
                FooterIcon(R.drawable.lilac_info, tr("Failed", "Сбой"), colors.dangerInk)
                Text(tr("Not sent", "Не отправлено"), color = colors.dangerInk, style = tabularStyle)
                Box(Modifier.heightIn(min = 28.dp).clickable(onClick = retry), contentAlignment = Alignment.Center) {
                    Text(tr("Retry", "Повторить"), color = colors.dangerInk, style = tabularStyle, textDecoration = TextDecoration.Underline)
                }
            }
            message.pending == true -> FooterIcon(R.drawable.lilac_clock, tr("Queued", "В очереди"), colors.muted)
            message.readByOthers == true -> FooterIcon(R.drawable.lilac_checks, tr("Read", "Прочитано"), colors.action)
            else -> FooterIcon(R.drawable.lilac_check, tr("Sent", "Отправлено"), colors.muted)
        }
    }
}

@Composable
private fun FooterIcon(icon: Int, label: String, color: Color) {
    Icon(painterResource(icon), label, Modifier.size(14.dp), tint = color)
}

@Composable
private fun AttachmentContent(graph: AppGraph, account: String, media: Attachment, playback: VoicePlayback, onLongClick: () -> Unit, open: () -> Unit) {
    val colors = LocalLilac.current
    val longLabel = tr("Message actions", "Действия с сообщением")
    when {
        media.status == "failed" -> Text(tr("Couldn’t prepare this attachment.", "Не удалось обработать вложение."),
            color = colors.dangerInk, style = MaterialTheme.typography.bodySmall)
        media.kind == "audio" -> VoiceNote(media, playback, open)
        media.kind == "image" || media.kind == "video" -> {
            val path = media.thumbnailUrl ?: media.url.takeIf { media.kind == "image" }
            val model = mediaModel(graph, account, path)
            val shape = RoundedCornerShape(12.dp)
            val ratio = ((media.width ?: 4).toFloat() / (media.height ?: 3).coerceAtLeast(1)).coerceIn(.65f, 2.1f)
            Surface(color = colors.hover, shape = shape) {
                Box(Modifier.width(240.dp).aspectRatio(ratio)
                    .combinedClickable(onClick = open, onLongClick = onLongClick, onLongClickLabel = longLabel),
                    contentAlignment = Alignment.Center) {
                    var failed by remember(path) { mutableStateOf(false) }
                    val thumb = remember(media.thumbHash) { ThumbHashDecoder.decode(media.thumbHash) }
                    if (thumb != null) {
                        Image(thumb, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                    }
                    if (model != null) AsyncImage(model, if (media.kind == "image") tr("Open photo", "Открыть фото") else null,
                        Modifier.fillMaxSize(), contentScale = ContentScale.Crop, onState = { failed = it is AsyncImagePainter.State.Error })
                    if (media.kind == "video") {
                        Surface(shape = CircleShape, color = Color(0xB3251D30)) {
                            Glyph(R.drawable.p_play, tr("Play video", "Воспроизвести видео"), Modifier.padding(10.dp), Color.White)
                        }
                        media.durationMs?.let {
                            Surface(Modifier.align(Alignment.BottomEnd).padding(6.dp), shape = CircleShape, color = Color(0xB3251D30)) {
                                Text(durationLabel(it), Modifier.padding(horizontal = 7.dp, vertical = 3.dp), color = Color.White, style = tabularStyle)
                            }
                        }
                    } else if (model == null || failed) Text(tr("Open photo", "Открыть фото"))
                }
            }
        }
        else -> Surface(shape = controlShape, color = colors.hover) {
            Row(Modifier.widthIn(max = 250.dp)
                .combinedClickable(onClick = open, onLongClick = onLongClick, onLongClickLabel = longLabel)
                .padding(10.dp), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Glyph(R.drawable.lilac_file, tint = colors.action)
                Column(Modifier.weight(1f, fill = false)) {
                    Text(media.filename, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleSmall)
                    Text(fileSizeLabel(media.bytes), color = colors.muted, style = tabularStyle)
                }
                Glyph(R.drawable.p_download_simple, tr("Download", "Скачать"), tint = colors.action)
            }
        }
    }
}

@Composable
private fun VoiceNote(media: Attachment, playback: VoicePlayback, open: () -> Unit) {
    val colors = LocalLilac.current
    val flow = remember(playback, media.id) { playback.state.map { if (it.id == media.id) it else VoiceState() }.distinctUntilChanged() }
    val voice by flow.collectAsState(initial = VoiceState())
    val progress by produceState(0f, voice.id, voice.playing, voice.loading) {
        if (voice.id == null) { value = 0f; return@produceState }
        do {
            value = playback.progress(media.id)
            if (voice.playing) delay(120)
        } while (voice.playing)
    }
    val bars = remember(media.waveform) {
        val samples = media.waveform.orEmpty().filter { it.isFinite() && it >= 0 }
        val peak = samples.maxOrNull()?.takeIf { it > 0 }
        List(28) { i ->
            if (peak == null) (.22 + ((i * 19 + i * i * 3) % 17) / 25.0).toFloat()
            else (samples[i * samples.size / 28] / peak).toFloat().coerceIn(.12f, 1f)
        }
    }
    Row(Modifier.widthIn(max = 248.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        FilledIconButton(open, modifier = Modifier.size(44.dp)) {
            if (voice.loading) CircularProgressIndicator(Modifier.size(18.dp), color = colors.onAction, strokeWidth = 2.dp)
            else Glyph(if (voice.playing) R.drawable.p_pause else R.drawable.p_play,
                if (voice.playing) tr("Pause recording", "Приостановить запись") else tr("Play recording", "Воспроизвести запись"))
        }
        Column(Modifier.weight(1f)) {
            Canvas(Modifier.fillMaxWidth().height(24.dp)) {
                val spacing = size.width / bars.size
                bars.forEachIndexed { index, height ->
                    val x = (index + .5f) * spacing
                    val half = height * size.height * .44f
                    drawLine(if (index < bars.size * progress) colors.action else colors.fieldBorder,
                        androidx.compose.ui.geometry.Offset(x, size.height / 2 - half),
                        androidx.compose.ui.geometry.Offset(x, size.height / 2 + half), strokeWidth = minOf(2.dp.toPx(), spacing * .65f), cap = StrokeCap.Round)
                }
            }
            Text(if (voice.failed) tr("Playback failed. Tap to retry.", "Не удалось воспроизвести. Повторите.")
                else durationLabel(media.durationMs ?: 0), style = tabularStyle, color = if (voice.failed) colors.dangerInk else colors.muted)
        }
        val speed = voice.speed
        TextButton({ playback.cycleSpeed(media.id, media.url) }, contentPadding = PaddingValues(horizontal = 6.dp)) {
            Text(when (speed) { 1.5f -> "1.5×"; 2f -> "2×"; else -> "1×" }, style = tabularStyle)
        }
    }
}

