package xyz.merchedits.snezhok.nativeapp.ui.screens

import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import coil3.compose.AsyncImage
import coil3.compose.AsyncImagePainter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import xyz.merchedits.snezhok.nativeapp.AppGraph
import xyz.merchedits.snezhok.nativeapp.R
import xyz.merchedits.snezhok.nativeapp.data.model.Attachment
import xyz.merchedits.snezhok.nativeapp.data.remote.MEDIA_SESSION_HEADER
import xyz.merchedits.snezhok.nativeapp.ui.i18n.*

@Stable
class FileActions(private val actions: ScreenActions, private val openFile: suspend (String, String, String?) -> Unit) {
    val error get() = actions.error
    val busy get() = actions.busy
    fun open(path: String, filename: String, mime: String?) = actions.run { openFile(path, filename, mime) }
}

@Composable
fun rememberFileActions(graph: AppGraph, account: String): FileActions {
    val context = LocalContext.current
    val actions = rememberActions()
    return remember(context, account, actions) {
        FileActions(actions) { path, filename, mime ->
            val uri = graph.media.download(account, path, filename)
            val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime ?: context.contentResolver.getType(uri) ?: "application/octet-stream")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            context.startActivity(Intent.createChooser(intent, null))
        }
    }
}

@Composable
@androidx.annotation.OptIn(UnstableApi::class)
fun MediaViewerDialog(graph: AppGraph, account: String, attachment: Attachment, close: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val files = rememberFileActions(graph, account)
    var savedNotice by remember { mutableStateOf<String?>(null) }
    val savedLabel = tr("Saved to gallery", "Сохранено в галерею")
    val saveFailLabel = tr("Couldn’t save to gallery", "Не удалось сохранить")
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        val view = LocalView.current
        SideEffect {
            (view.parent as? DialogWindowProvider)?.window?.let { window ->
                WindowCompat.getInsetsController(window, view).apply {
                    isAppearanceLightStatusBars = false
                    isAppearanceLightNavigationBars = false
                }
            }
        }
        Column(Modifier.fillMaxSize().background(Color(0xFF171220)).safeDrawingPadding()) {
            CompositionLocalProvider(LocalContentColor provides Color.White) {
                Row(Modifier.fillMaxWidth().padding(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    GlyphButton(R.drawable.p_x, tr("Close photo or video", "Закрыть просмотр"), click = close)
                    Text(attachment.filename, modifier = Modifier.weight(1f), color = Color.White, maxLines = 1)
                    if (attachment.kind == "image" || attachment.kind == "video") {
                        TextButton(onClick = {
                            scope.launch {
                                val ok = saveToGallery(context, graph, account, attachment)
                                savedNotice = if (ok) savedLabel else saveFailLabel
                            }
                        }) { Text(tr("Save", "Сохранить"), color = Color.White) }
                    }
                    GlyphButton(R.drawable.p_download_simple, tr("Download and open", "Скачать и открыть"), !files.busy) {
                        files.open(attachment.url, attachment.filename, attachment.mimeType)
                    }
                }
            }
            savedNotice?.let { Text(it, Modifier.padding(horizontal = 16.dp, vertical = 4.dp), color = Color(0xFFAAE2C7), style = MaterialTheme.typography.labelMedium) }
            if (files.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            files.error?.let { ErrorRow(it) }
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                if (attachment.kind == "video") VideoPlayback(graph, account, attachment.url)
                else {
                    var failed by remember(attachment.url) { mutableStateOf(false) }
                    var scale by remember(attachment.url) { mutableFloatStateOf(1f) }
                    var offset by remember(attachment.url) { mutableStateOf(Offset.Zero) }
                    val model = mediaModel(graph, account, attachment.url)
                    if (model == null || failed) Text(tr("Couldn’t open this photo.", "Не удалось открыть фото."), color = Color.White)
                    else AsyncImage(
                        model = model,
                        contentDescription = attachment.filename,
                        modifier = Modifier
                            .fillMaxSize()
                            .pointerInput(attachment.url) {
                                detectTapGestures(onDoubleTap = {
                                    if (scale > 1.05f) { scale = 1f; offset = Offset.Zero } else { scale = 2.5f }
                                })
                            }
                            .pointerInput(attachment.url) {
                                detectTransformGestures { _, pan, zoom, _ ->
                                    val nextScale = (scale * zoom).coerceIn(1f, 5f)
                                    scale = nextScale
                                    offset = if (nextScale <= 1.05f) Offset.Zero else offset + pan
                                }
                            }
                            .graphicsLayer(
                                scaleX = scale,
                                scaleY = scale,
                                translationX = offset.x,
                                translationY = offset.y,
                            ),
                        contentScale = ContentScale.Fit,
                        onState = { failed = it is AsyncImagePainter.State.Error },
                    )
                }
            }
        }
    }
}

private suspend fun saveToGallery(
    context: android.content.Context,
    graph: AppGraph,
    account: String,
    attachment: Attachment,
): Boolean = withContext(Dispatchers.IO) {
    runCatching {
        val tempUri = graph.media.download(account, attachment.url, attachment.filename)
        val isVideo = attachment.kind == "video"
        val collection = if (Build.VERSION.SDK_INT >= 29) {
            if (isVideo) MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
            else MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        } else {
            if (isVideo) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        }
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, attachment.filename)
            put(MediaStore.MediaColumns.MIME_TYPE, attachment.mimeType.ifBlank { if (isVideo) "video/mp4" else "image/jpeg" })
            if (Build.VERSION.SDK_INT >= 29) {
                put(MediaStore.MediaColumns.RELATIVE_PATH, if (isVideo) "${Environment.DIRECTORY_MOVIES}/Snezhok" else "${Environment.DIRECTORY_PICTURES}/Snezhok")
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            }
        }
        val dest = context.contentResolver.insert(collection, values) ?: return@runCatching false
        context.contentResolver.openInputStream(tempUri)?.use { input ->
            context.contentResolver.openOutputStream(dest)?.use { output -> input.copyTo(output) }
        } ?: return@runCatching false
        if (Build.VERSION.SDK_INT >= 29) {
            val done = ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }
            context.contentResolver.update(dest, done, null, null)
        }
        true
    }.getOrDefault(false)
}

@Composable
@androidx.annotation.OptIn(UnstableApi::class)
private fun VideoPlayback(graph: AppGraph, account: String, path: String) {
    val context = LocalContext.current
    val url = remember(account, path) { graph.api.mediaUrl(account, path) }
    var failed by remember(url) { mutableStateOf(false) }
    var loading by remember(url) { mutableStateOf(true) }
    var generation by remember(url) { mutableIntStateOf(0) }
    if (url == null || failed) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(tr("Couldn’t play this video.", "Не удалось воспроизвести видео."), color = Color.White)
            if (url != null) Button({ failed = false; loading = true; generation++ }) { Text(tr("Retry", "Повторить")) }
        }
        return
    }
    val player = remember(url, generation) { createPlayer(context, graph, account) }
    DisposableEffect(player) {
        val listener = object : Player.Listener {
            override fun onPlayerError(error: PlaybackException) { failed = true }
            override fun onPlaybackStateChanged(playbackState: Int) { loading = playbackState == Player.STATE_BUFFERING }
        }
        player.addListener(listener)
        player.setMediaItem(MediaItem.fromUri(url))
        player.prepare()
        player.play()
        onDispose {
            player.removeListener(listener)
            player.release()
        }
    }
    AndroidView(factory = { PlayerView(it).apply { this.player = player } }, modifier = Modifier.fillMaxSize(),
        onRelease = { it.player = null })
    if (loading) CircularProgressIndicator()
}

data class VoiceState(val id: String? = null, val playing: Boolean = false, val loading: Boolean = false, val failed: Boolean = false, val speed: Float = 1f)

@androidx.annotation.OptIn(UnstableApi::class)
class VoicePlayback(private val context: android.content.Context, private val graph: AppGraph, private val account: String) {
    private val ui = MutableStateFlow(VoiceState())
    val state = ui.asStateFlow()
    private var player: ExoPlayer? = null
    private var selected: String? = null
    private var speed = 1f

    fun progress(id: String): Float {
        val active = player?.takeIf { selected == id && it.duration > 0 } ?: return 0f
        return (active.currentPosition.toFloat() / active.duration).coerceIn(0f, 1f)
    }

    fun cycleSpeed(id: String, path: String) {
        if (selected != id || ui.value.failed) toggle(id, path)
        if (selected != id) return
        speed = when (speed) { 1f -> 1.5f; 1.5f -> 2f; else -> 1f }
        player?.setPlaybackSpeed(speed)
        ui.update { it.copy(speed = speed) }
    }

    fun toggle(id: String, path: String, local: Boolean = false) {
        val url = if (local) path else graph.api.mediaUrl(account, path)
        if (url == null) { ui.value = VoiceState(id, failed = true); return }
        if (selected == id && !ui.value.failed) {
            val playing = player ?: return
            if (playing.playWhenReady && playing.playbackState != Player.STATE_ENDED) playing.pause()
            else {
                if (playing.playbackState == Player.STATE_ENDED) playing.seekTo(0)
                playing.play()
            }
            return
        }
        stop()
        selected = id
        ui.value = VoiceState(id, loading = true)
        player = createPlayer(context, graph, account).apply {
            addListener(object : Player.Listener {
                override fun onPlayerError(error: PlaybackException) {
                    if (selected == id) ui.value = VoiceState(id, failed = true)
                }

                override fun onEvents(player: Player, events: Player.Events) {
                    if (selected == id && !ui.value.failed) ui.value = VoiceState(id, player.isPlaying, player.playbackState == Player.STATE_BUFFERING, speed = speed)
                }
            })
            setPlaybackSpeed(speed)
            setMediaItem(MediaItem.fromUri(Uri.parse(url)))
            prepare()
            play()
        }
    }

    fun stop() {
        selected = null
        player?.release()
        player = null
        ui.value = VoiceState()
    }
}

@androidx.annotation.OptIn(UnstableApi::class)
private fun createPlayer(context: android.content.Context, graph: AppGraph, account: String): ExoPlayer {
    val source = OkHttpDataSource.Factory(graph.api.mediaClient).setDefaultRequestProperties(mapOf(MEDIA_SESSION_HEADER to account))
    return ExoPlayer.Builder(context).setMediaSourceFactory(DefaultMediaSourceFactory(context).setDataSourceFactory(
        androidx.media3.datasource.DefaultDataSource.Factory(context, source)))
        .setAudioAttributes(androidx.media3.common.AudioAttributes.DEFAULT, true).build()
}
