package xyz.merchedits.snezhok.nativeapp.ui.screens

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.*
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.twilio.audioswitch.AudioDevice
import io.livekit.android.renderer.TextureViewRenderer
import io.livekit.android.room.Room
import io.livekit.android.room.track.VideoTrack
import kotlinx.coroutines.delay
import livekit.org.webrtc.RendererCommon
import xyz.merchedits.snezhok.nativeapp.AppGraph
import xyz.merchedits.snezhok.nativeapp.R
import xyz.merchedits.snezhok.nativeapp.calls.*
import xyz.merchedits.snezhok.nativeapp.ui.i18n.tr
import xyz.merchedits.snezhok.nativeapp.ui.theme.*

private val stage = Color(0xFF171220)
private val controls = Color(0xFF2A2136)
private val banner = Color(0xFF35234A)
private val lavender = Color(0xFFD7B9FF)
private val white = Color(0xFFF8F2FC)
private val secondary = Color(0xFFC4B6CF)
private val red = Color(0xFFD93B5E)

@Composable
fun IncomingCallOverlay(graph: AppGraph, account: String, incoming: IncomingCall, name: String, photo: String?) {
    val controller = graph.calls
    val answer = rememberCallPermission(controller) { controller.answer(incoming.id, it) }
    Surface(Modifier.fillMaxSize(), color = stage, contentColor = white) {
        Column(Modifier.fillMaxSize().safeDrawingPadding().padding(horizontal = 16.dp, vertical = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally) {
            Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    val pulse = pulsingValue()
                    val compact = LocalConfiguration.current.screenHeightDp < 500
                    Box(Modifier.size(if (compact) 72.dp else 174.dp), contentAlignment = Alignment.Center) {
                        if (!compact) Canvas(Modifier.fillMaxSize()) {
                            drawCircle(lavender.copy(alpha = .24f * (1f - .50f * pulse)), radius = (59 + 8 * pulse).dp.toPx(), style = Stroke(1.dp.toPx()))
                            drawCircle(lavender.copy(alpha = .18f * (1f - .50f * pulse)), radius = (74 + 9 * pulse).dp.toPx(), style = Stroke(1.dp.toPx()))
                        }
                        Avatar(graph, account, name, photo, if (compact) 64 else 96, identity = incoming.stream)
                    }
                    Text(name, style = MaterialTheme.typography.headlineLarge, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text(tr("Incoming call", "Входящий звонок"), color = secondary)
                }
            }
            Row(Modifier.widthIn(max = 440.dp).fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                CallControl(R.drawable.p_phone_disconnect, tr("Decline", "Отклонить"), red, Color(0xFF171220), size = 64.dp) { controller.decline() }
                CallControl(R.drawable.p_phone, tr("Answer", "Ответить"), Color(0xFF2E9E6E), stage, size = 64.dp) { answer(false) }
                CallControl(R.drawable.p_video_camera, tr("Video", "Видео"), Color(0xFF623AA3), white, size = 64.dp) { answer(true) }
            }
        }
    }
}

@Composable
fun CallScreen(controller: CallController, call: ActiveCall) {
    val routes by controller.audio.routes.collectAsStateWithLifecycle()
    var audioMenu by remember { mutableStateOf(false) }
    var endMenu by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val cameraPermissions = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        if (it) controller.toggleCamera() else controller.error(CallError.Camera)
    }
    val bluetooth = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { audioMenu = true }
    val ready = call.connection == CallConnection.Connected
    val portrait = LocalConfiguration.current.orientation == android.content.res.Configuration.ORIENTATION_PORTRAIT
    val room = call.room
    Surface(Modifier.fillMaxSize(), color = stage, contentColor = white) {
        Column(Modifier.fillMaxSize().safeDrawingPadding()) {
            Row(Modifier.fillMaxWidth().heightIn(min = 62.dp).padding(end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                GlyphButton(R.drawable.p_caret_down, tr("Minimize call", "Свернуть звонок")) { controller.minimize(true) }
                Column(Modifier.weight(1f)) {
                    Text(call.title, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    CallStatus(call)
                }
            }
            Box(Modifier.weight(1f).fillMaxWidth().padding(horizontal = if (call.peers.size == 1 && call.peers.none { it.screenTrack != null }) 0.dp else 8.dp)) {
                val screenPeer = call.peers.firstOrNull { it.screenTrack != null }
                if (room != null && call.peers.isNotEmpty()) {
                    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (screenPeer?.screenTrack != null) {
                            Box(Modifier.weight(1.35f).fillMaxWidth().clip(cardShape).background(Color.Black)) {
                                key(screenPeer.screenTrack) {
                                    VideoTile(room, screenPeer.screenTrack, mirror = false, fit = true)
                                }
                                Surface(Modifier.align(Alignment.BottomStart).padding(8.dp), shape = CircleShape, color = stage.copy(alpha = .84f), contentColor = white) {
                                    Text("${screenPeer.name} · ${tr("Screen", "Экран")}", Modifier.padding(horizontal = 8.dp, vertical = 4.dp), style = MaterialTheme.typography.labelMedium)
                                }
                            }
                        }
                        Box(Modifier.weight(1f).fillMaxWidth()) {
                            when {
                                call.peers.size == 1 && screenPeer == null -> PeerTile(
                                    room, call.peers.first(), Modifier.fillMaxSize(), bare = true,
                                    localMuted = call.peers.first().key in call.localMutedKeys,
                                    onToggleLocalMute = { controller.togglePeerLocalMute(call.peers.first().key) },
                                )
                                call.peers.size == 2 && portrait && screenPeer == null -> Column(
                                    Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    call.peers.forEach { peer ->
                                        key(peer.key) {
                                            PeerTile(room, peer, Modifier.weight(1f).fillMaxWidth(),
                                                localMuted = peer.key in call.localMutedKeys,
                                                onToggleLocalMute = { controller.togglePeerLocalMute(peer.key) })
                                        }
                                    }
                                }
                                call.peers.size <= 4 -> Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    call.peers.chunked(2).forEach { pair ->
                                        Row(Modifier.weight(1f).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            pair.forEach { peer ->
                                                key(peer.key) {
                                                    PeerTile(
                                                        room, peer, Modifier.weight(1f).fillMaxHeight(),
                                                        localMuted = peer.key in call.localMutedKeys,
                                                        onToggleLocalMute = { controller.togglePeerLocalMute(peer.key) },
                                                    )
                                                }
                                            }
                                            if (pair.size == 1 && call.peers.size > 1) Spacer(Modifier.weight(1f))
                                        }
                                    }
                                }
                                else -> LazyVerticalGrid(
                                    columns = GridCells.Fixed(2),
                                    modifier = Modifier.fillMaxSize(),
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    verticalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    items(call.peers, key = { it.key }) { peer ->
                                        PeerTile(
                                            room, peer, Modifier.fillMaxWidth().aspectRatio(.85f),
                                            localMuted = peer.key in call.localMutedKeys,
                                            onToggleLocalMute = { controller.togglePeerLocalMute(peer.key) },
                                        )
                                    }
                                }
                            }
                        }
                    }
                } else Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    ParticipantInitials(call.title, 96.dp)
                    if (call.connection != CallConnection.Connected) CircularProgressIndicator(Modifier.size(22.dp), color = lavender, strokeWidth = 2.dp)
                    if (ready) Text(tr("Waiting for others", "Ожидаем собеседников"), color = secondary)
                }
                val local = call.local
                if (room != null && local?.track != null && call.camera) {
                    Box(Modifier.align(Alignment.BottomEnd).padding(10.dp).width(106.dp).aspectRatio(.75f)) {
                        PeerTile(room, local.copy(name = tr("You", "Вы")), Modifier.fillMaxSize(), mirror = true)
                        Surface(Modifier.align(Alignment.TopEnd).padding(4.dp), shape = CircleShape, color = stage.copy(alpha = .8f), contentColor = white) {
                            GlyphButton(R.drawable.p_camera_rotate, tr("Switch camera", "Переключить камеру"), ready, controller::flip)
                        }
                    }
                }
            }
            Surface(Modifier.align(Alignment.CenterHorizontally).widthIn(max = 490.dp).fillMaxWidth().padding(horizontal = 12.dp, vertical = 12.dp),
                shape = androidx.compose.foundation.shape.RoundedCornerShape(28.dp), color = controls, contentColor = white) {
                Row(Modifier.padding(horizontal = 6.dp, vertical = 10.dp), horizontalArrangement = Arrangement.SpaceEvenly) {
                    CallControl(if (call.muted) R.drawable.p_microphone_slash else R.drawable.p_microphone,
                        if (call.muted) tr("Unmute", "Вкл. микрофон") else tr("Mute", "Микрофон"),
                        if (call.muted) white else banner, if (call.muted) Color(0xFF97274D) else white, enabled = ready, click = controller::toggleMute)
                    CallControl(R.drawable.p_speaker_slash,
                        if (call.deafened) tr("Listen", "Вкл. звук") else tr("Silence", "Без звука"),
                        if (call.deafened) white else banner, if (call.deafened) Color(0xFF97274D) else white, enabled = ready, click = controller::toggleDeafen)
                    CallControl(if (call.camera) R.drawable.p_video_camera else R.drawable.p_video_camera_slash,
                        if (call.camera) tr("Stop video", "Выкл. видео") else tr("Camera", "Камера"), if (call.camera) lavender else banner, if (call.camera) stage else white, enabled = ready) {
                        if (call.camera || ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED)
                            controller.toggleCamera()
                        else cameraPermissions.launch(Manifest.permission.CAMERA)
                    }
                    val audioRouteLabel = when (val selected = routes.selected) {
                        is AudioDevice.BluetoothHeadset -> selected.name
                        is AudioDevice.WiredHeadset -> tr("Wired headset", "Проводная гарнитура")
                        is AudioDevice.Earpiece -> tr("Earpiece", "Динамик телефона")
                        is AudioDevice.Speakerphone -> tr("Speaker", "Громкая связь")
                        null -> null
                    }
                    CallControl(R.drawable.p_speaker_high, tr("Audio", "Звук"),
                        if (routes.selected is AudioDevice.Speakerphone) lavender else banner,
                        if (routes.selected is AudioDevice.Speakerphone) stage else white, enabled = ready,
                        contentDescription = audioRouteLabel?.let { tr("Audio output: $it", "Вывод звука: $it") } ?: tr("Audio output", "Вывод звука")) {
                        if (Build.VERSION.SDK_INT >= 31 &&
                            ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED)
                            bluetooth.launch(Manifest.permission.BLUETOOTH_CONNECT)
                        else audioMenu = true
                    }
                    CallControl(R.drawable.p_phone_disconnect, tr("End", "Завершить"), red, stage) {
                        if (controller.mayEndForEveryone()) endMenu = true else controller.hangUp()
                    }
                }
            }
        }
    }
    if (audioMenu) SnezhokTheme("dark", null, null, LocalReducedMotion.current) {
        LilacSheet(tr("Audio output", "Вывод звука"), { audioMenu = false }) {
            if (routes.devices.isEmpty()) StatusText(tr("System audio output", "Системный вывод звука"))
            for (device in routes.devices) {
                val label = when (device) {
                    is AudioDevice.BluetoothHeadset -> device.name
                    is AudioDevice.WiredHeadset -> tr("Wired headset", "Проводная гарнитура")
                    is AudioDevice.Earpiece -> tr("Earpiece", "Динамик телефона")
                    is AudioDevice.Speakerphone -> tr("Speaker", "Громкая связь")
                }
                SheetAction(if (routes.selected == device) R.drawable.lilac_check else R.drawable.p_speaker_high, label) {
                    controller.audio.select(device)
                    audioMenu = false
                }
            }
        }
    }
    if (endMenu) SnezhokTheme("dark", null, null, LocalReducedMotion.current) {
        EndCallSheet(controller) { endMenu = false }
    }
}

@Composable
private fun EndCallSheet(controller: CallController, close: () -> Unit) {
    LilacSheet(tr("End call?", "Завершить звонок?"), close) {
        SheetAction(R.drawable.p_phone_disconnect, tr("Leave call", "Выйти из звонка")) { close(); controller.hangUp() }
        SheetAction(R.drawable.p_phone_disconnect, tr("End for everyone", "Завершить для всех"), destructive = true) {
            close()
            controller.hangUp(endForEveryone = true)
        }
    }
}

@Composable
fun InCallBar(call: ActiveCall, controller: CallController) {
    var endMenu by remember { mutableStateOf(false) }
    Surface(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 12.dp, vertical = 4.dp),
        shape = cardShape, color = banner, contentColor = white) {
        Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            val pulse = pulsingValue()
            Box(Modifier.size(9.dp).clip(CircleShape).background(Color(0xFFAAE2C7).copy(alpha = 1f - pulse * .35f)))
            Column(Modifier.weight(1f).clickable { controller.minimize(false) }.padding(vertical = 7.dp)) {
                Text(call.title, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleSmall)
                CallStatus(call)
            }
            GlyphButton(if (call.muted) R.drawable.p_microphone_slash else R.drawable.p_microphone,
                if (call.muted) tr("Unmute", "Включить микрофон") else tr("Mute", "Выключить микрофон"),
                call.connection == CallConnection.Connected, controller::toggleMute)
            GlyphButton(R.drawable.p_phone_disconnect, tr("Hang up", "Завершить звонок")) {
                if (controller.mayEndForEveryone()) endMenu = true else controller.hangUp()
            }
        }
    }
    if (endMenu) EndCallSheet(controller) { endMenu = false }
}

@Composable
private fun CallStatus(call: ActiveCall) {
    val elapsed by produceState(0L, call.connectedAt) {
        val connectedAt = call.connectedAt ?: return@produceState
        while (true) {
            value = SystemClock.elapsedRealtime() - connectedAt
            delay(1_000 - value.mod(1_000L))
        }
    }
    val connection = when (call.connection) {
        CallConnection.Connecting -> tr("Connecting", "Подключение")
        CallConnection.Connected -> tr("Connected", "На связи")
        CallConnection.Reconnecting -> tr("Reconnecting", "Переподключение")
    }
    val detail = if (call.connectedAt == null) connection else "$connection · ${durationLabel(elapsed, padded = true)}"
    Text(detail, color = secondary, style = tabularStyle, maxLines = 1, overflow = TextOverflow.Ellipsis)
}

@Composable
private fun RowScope.CallControl(icon: Int, label: String, fill: Color, ink: Color, size: Dp = 56.dp, enabled: Boolean = true, contentDescription: String = label, click: () -> Unit) {
    Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(5.dp)) {
        FilledIconButton(click, Modifier.sizeIn(maxWidth = size, maxHeight = size).aspectRatio(1f), enabled = enabled, shape = CircleShape,
            colors = IconButtonDefaults.filledIconButtonColors(containerColor = fill, contentColor = ink,
                disabledContainerColor = banner, disabledContentColor = secondary.copy(alpha = .5f))) {
            Glyph(icon, contentDescription)
        }
        Text(label, style = MaterialTheme.typography.labelSmall, color = if (enabled) white else secondary,
            textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun pulsingValue(): Float {
    if (LocalReducedMotion.current) return 0f
    val transition = rememberInfiniteTransition(label = "call activity")
    val value by transition.animateFloat(0f, 1f, infiniteRepeatable(tween(1050, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "pulse")
    return value
}

@Composable
private fun ParticipantInitials(name: String, size: Dp) {
    Box(Modifier.size(size).clip(CircleShape).background(banner), contentAlignment = Alignment.Center) {
        Text(initials(name), style = MaterialTheme.typography.titleLarge, color = lavender)
    }
}

@Composable
private fun PeerTile(
    room: Room,
    peer: CallPeer,
    modifier: Modifier,
    bare: Boolean = false,
    mirror: Boolean = false,
    localMuted: Boolean = false,
    onToggleLocalMute: (() -> Unit)? = null,
) {
    val shape = if (bare) androidx.compose.foundation.shape.RoundedCornerShape(0.dp) else cardShape
    Box(modifier.clip(shape).background(controls), contentAlignment = Alignment.Center) {
        val track = peer.track
        if (track == null) ParticipantInitials(peer.name, if (mirror) 48.dp else 72.dp)
        else key(track) { VideoTile(room, track, mirror) }
        if (peer.speaking) Box(Modifier.matchParentSize().border(2.dp, lavender, shape))
        Surface(
            Modifier.align(Alignment.BottomStart).padding(8.dp)
                .then(if (onToggleLocalMute != null) Modifier.clickable(onClick = onToggleLocalMute) else Modifier),
            shape = CircleShape, color = stage.copy(alpha = .84f), contentColor = white,
        ) {
            Row(Modifier.padding(horizontal = 8.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(4.dp),
                verticalAlignment = Alignment.CenterVertically) {
                if (peer.muted || localMuted) Icon(painterResource(R.drawable.p_microphone_slash), tr("Microphone off", "Микрофон выключен"), Modifier.size(15.dp), tint = Color(0xFFFFB7CC))
                Text(if (localMuted) "${peer.name} (0%)" else peer.name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium)
            }
        }
    }
}

@Composable
private fun VideoTile(room: Room, track: VideoTrack, mirror: Boolean, fit: Boolean = false) {
    AndroidView(factory = { context ->
        TextureViewRenderer(context).apply {
            room.initVideoRenderer(this)
            setMirror(mirror)
            setScalingType(if (fit) RendererCommon.ScalingType.SCALE_ASPECT_FIT else RendererCommon.ScalingType.SCALE_ASPECT_FILL)
            track.addRenderer(this)
        }
    }, modifier = Modifier.fillMaxSize(), onRelease = { view ->
        track.removeRenderer(view)
        view.release()
    })
}

