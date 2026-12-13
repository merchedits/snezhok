package xyz.merchedits.snezhok.nativeapp.calls

import android.Manifest
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.content.ContextCompat
import io.livekit.android.AudioOptions
import io.livekit.android.LiveKit
import io.livekit.android.LiveKitOverrides
import io.livekit.android.RoomOptions
import io.livekit.android.events.RoomEvent
import io.livekit.android.events.collect
import io.livekit.android.room.Room
import io.livekit.android.room.participant.Participant
import io.livekit.android.room.track.LocalAudioTrackOptions
import io.livekit.android.room.track.LocalVideoTrack
import io.livekit.android.room.track.RemoteAudioTrack
import io.livekit.android.room.track.Track
import io.livekit.android.room.track.VideoTrack
import java.io.IOException
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.serialization.json.encodeToJsonElement
import xyz.merchedits.snezhok.nativeapp.data.model.*
import xyz.merchedits.snezhok.nativeapp.data.remote.SnezhokApi
import xyz.merchedits.snezhok.nativeapp.data.repository.ChatRepository
import xyz.merchedits.snezhok.nativeapp.data.repository.parse

class CallController(
    private val context: Context, private val api: SnezhokApi,
    private val chats: ChatRepository, private val scope: CoroutineScope,
) {
    private val ui = MutableStateFlow(CallUiState())
    val state = ui.asStateFlow()
    val audio = CallAudioManager()
    private var room: Room? = null
    private var connection: Job? = null
    private var events: Job? = null
    private var ringTimer: Job? = null
    private var ringtone: Ringtone? = null
    private var serviceReady: CompletableDeferred<Boolean>? = null
    private var activeCallId: String? = null
    private var activeAccount: String? = null
    private var activeRequest: CallRequest? = null
    private var canEnd = false
    private var microphoneChange: Job? = null
    private var cameraChange: Job? = null
    private var preDeafenMuted: Boolean = false
    private var proximityWakeLock: PowerManager.WakeLock? = null

    init {
        scope.launch {
            audio.routes.collect { routes -> syncProximitySensor(routes.selected) }
        }
        scope.launch {
            api.tokens.session.map { it?.let { session -> session.id to session.userId } }.distinctUntilChanged()
                .collectLatest { identity ->
                    if (activeAccount != identity?.first) disconnect(report = false, notifyServer = false)
                    clearRing()
                    if (identity != null) chats.calls(identity.first).collect { applyCalls(identity.first, identity.second, it) }
                }
        }
    }

    private suspend fun applyCalls(account: String, self: String, updates: List<CallUpdate>) {
        val now = System.currentTimeMillis()
        var next: IncomingCall? = null
        for (call in updates.asReversed()) {
            if (call.state == "ended" && call.roomId in listOf(activeCallId, activeRequest?.expectedCallId)) {
                disconnect(report = false, notifyServer = false)
            }
            if (ui.value.active == null) next = incomingAfter(next, call, self, now)
        }
        if (ui.value.incoming?.id == next?.id) return
        clearRing()
        if (next == null) return
        val caller = updates.firstOrNull { it.roomId == next.id && it.state == "started" }
        ui.update { it.copy(incoming = next, incomingCallerId = caller?.callerId, incomingCallerName = caller?.callerName) }
        val settings = chats.checkpoint(account)?.settings?.let { parse<AppSettings>(it) }
        val muted = chats.conversationMuted(account, next.stream)
        if (settings?.callNotifications != false && !muted) {
            if (settings?.notificationSound != false) {
                ringtone = RingtoneManager.getRingtone(context, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE))
                if (Build.VERSION.SDK_INT >= 28) ringtone?.isLooping = true
                ringtone?.play()
                vibrator()?.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 400, 1000), 0))
            }
            SnezhokCallForegroundService.notifyIncoming(context, next, settings?.language == "en", settings?.notificationPreviews != false)
        }
        ringTimer = scope.launch {
            delay((next.expiresAt - System.currentTimeMillis()).coerceAtLeast(0))
            clearRing()
        }
    }

    fun answer(id: String, video: Boolean) {
        val incoming = ui.value.incoming?.takeIf { it.id == id } ?: return
        if (incoming.expiresAt <= System.currentTimeMillis()) {
            clearRing()
            return
        }
        start(incoming.answer(), incoming.title, video)
    }

    fun start(request: CallRequest, title: String, video: Boolean) {
        if (ui.value.active != null) return
        val account = api.tokens.session.value?.id ?: return
        if (!allowed(Manifest.permission.RECORD_AUDIO)) return error(CallError.Microphone)
        if (video && !allowed(Manifest.permission.CAMERA)) return error(CallError.Camera)
        clearRing()
        activeAccount = account
        activeRequest = request
        ui.value = CallUiState(active = ActiveCall(title))
        connection = scope.launch {
            try {
                if (!promote(camera = false, initial = true)) {
                    disconnect(report = false, notifyServer = false)
                    error(CallError.Service)
                    return@launch
                }
                val cameraPromoted = if (video) {
                    val ok = promote(camera = true, initial = false)
                    if (!ok) error(CallError.Camera)
                    ok
                } else false
                request.expectedCallId?.let { chats.dismissCall(account, it) }
                withTimeout(30_000) {
                    val result = api.json<CallToken>(account, "calls/token", "POST", wire.encodeToJsonElement(request))
                    activeCallId = result.callId
                    if (chats.callEnded(account, result.callId)) {
                        disconnect(report = false, notifyServer = false)
                        return@withTimeout
                    }
                    canEnd = result.canEnd
                    val settings = chats.checkpoint(account)?.settings?.let { parse<AppSettings>(it) }
                    val capture = LocalAudioTrackOptions(
                        noiseSuppression = settings?.noiseSuppression != "off",
                        echoCancellation = settings?.echoCancellation != false,
                        autoGainControl = settings?.autoGainControl != false,
                    )
                    val audioOptions = AudioOptions(javaAudioDeviceModuleCustomizer = { builder ->
                        if (!capture.echoCancellation) builder.setUseHardwareAcousticEchoCanceler(false)
                        if (!capture.noiseSuppression) builder.setUseHardwareNoiseSuppressor(false)
                    })
                    val media = LiveKit.create(context, RoomOptions(audioTrackCaptureDefaults = capture),
                        LiveKitOverrides(audioOptions = audioOptions))
                    room = media
                    audio.attach(media.audioSwitchHandler)
                    subscribe(media)
                    update { it.copy(room = media, id = result.callId) }
                    media.connect(result.url, result.token)
                    val micEnabled = try {
                        media.localParticipant.setMicrophoneEnabled(true)
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: Exception) {
                        false
                    }
                    val cameraEnabled = if (cameraPromoted) {
                        try {
                            media.localParticipant.setCameraEnabled(true)
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (_: Exception) {
                            false
                        }
                    } else false
                    update { it.copy(connection = CallConnection.Connected, muted = !micEnabled, camera = cameraEnabled,
                        connectedAt = it.connectedAt ?: SystemClock.elapsedRealtime()) }
                    if (!micEnabled) error(CallError.Microphone)
                    else if (cameraPromoted && !cameraEnabled) error(CallError.Camera)
                    updatePeers(media)
                }
            } catch (failure: TimeoutCancellationException) {
                failConnection()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                failConnection()
            }
        }
    }

    private fun subscribe(media: Room) {
        events = scope.launch(start = CoroutineStart.UNDISPATCHED) {
            media.events.collect { event ->
                when (event) {
                    is RoomEvent.Reconnecting -> update { it.copy(connection = CallConnection.Reconnecting) }
                    is RoomEvent.Reconnected -> update { it.copy(connection = CallConnection.Connected, connectedAt = it.connectedAt ?: SystemClock.elapsedRealtime()) }
                    is RoomEvent.Disconnected -> if (room === media) {
                        val expected = isExpectedDisconnect(event.reason)
                        disconnect(report = false, notifyServer = !expected)
                        if (!expected) error(CallError.Connection)
                    }
                    else -> Unit
                }
                if (room === media) updatePeers(media)
            }
        }
    }

    fun decline() {
        val incoming = ui.value.incoming ?: return
        val account = api.tokens.session.value?.id ?: return
        clearRing()
        scope.launch {
            chats.dismissCall(account, incoming.id)
            try {
                api.request(account, "calls/${incoming.id}/decline", "POST")
            } catch (failure: IOException) {
                error(CallError.Decline)
            }
        }
    }

    fun mayEndForEveryone() = canEnd

    fun hangUp(endForEveryone: Boolean = false) = disconnect(report = true, notifyServer = true, end = endForEveryone && canEnd)

    private fun disconnect(report: Boolean, notifyServer: Boolean, end: Boolean = false) {
        val account = activeAccount
        val id = activeCallId
        connection?.cancel()
        events?.cancel()
        cameraChange?.cancel()
        microphoneChange?.cancel()
        connection = null
        events = null
        serviceReady?.cancel()
        clearRing()
        updateActive(null)
        canEnd = false
        activeCallId = null
        activeAccount = null
        activeRequest = null
        audio.attach(null)
        releaseProximityLock()
        val previousRoom = room
        room = null
        previousRoom?.disconnect()
        previousRoom?.release()
        context.stopService(Intent(context, SnezhokCallForegroundService::class.java))
        if (notifyServer && id != null && account != null) {
            scope.launch {
                try {
                    api.request(account, "calls/$id/${if (end) "end" else "leave"}", "POST")
                } catch (failure: IOException) {
                    if (report) error(CallError.End)
                }
            }
        }
    }

    fun toggleMute() {
        val media = room ?: return
        val call = ui.value.active ?: return
        if (call.connection == CallConnection.Connecting || microphoneChange?.isActive == true) return
        microphoneChange = scope.launch {
            try {
                val enable = call.muted
                check(media.localParticipant.setMicrophoneEnabled(enable))
                update { it.copy(muted = !enable, deafened = if (enable) false else it.deafened) }
                if (enable && call.deafened) applyRemoteAudioGains(media, false, call.localMutedKeys)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                error(CallError.Microphone)
            }
        }
    }

    fun toggleDeafen() {
        val media = room ?: return
        val call = ui.value.active ?: return
        if (call.connection == CallConnection.Connecting || microphoneChange?.isActive == true) return
        val nextDeafened = !call.deafened
        microphoneChange = scope.launch {
            try {
                if (nextDeafened) {
                    preDeafenMuted = call.muted
                    if (!call.muted) media.localParticipant.setMicrophoneEnabled(false)
                    applyRemoteAudioGains(media, true, call.localMutedKeys)
                    update { it.copy(deafened = true, muted = true) }
                } else {
                    applyRemoteAudioGains(media, false, call.localMutedKeys)
                    val restoreMic = !preDeafenMuted
                    if (restoreMic) media.localParticipant.setMicrophoneEnabled(true)
                    update { it.copy(deafened = false, muted = !restoreMic) }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                error(CallError.Microphone)
            }
        }
    }

    fun togglePeerLocalMute(peerKey: String) {
        val media = room ?: return
        val call = ui.value.active ?: return
        val nextKeys = if (peerKey in call.localMutedKeys) call.localMutedKeys - peerKey else call.localMutedKeys + peerKey
        applyRemoteAudioGains(media, call.deafened, nextKeys)
        update { it.copy(localMutedKeys = nextKeys) }
    }

    private fun applyRemoteAudioGains(media: Room, deafened: Boolean, localMutedKeys: Set<String>) {
        media.remoteParticipants.values.forEach { participant ->
            val key = participant.sid.value.ifBlank { participant.identity?.value.orEmpty() }
            val muted = deafened || key in localMutedKeys
            participant.audioTrackPublications.forEach { (_, track) ->
                (track as? RemoteAudioTrack)?.setVolume(if (muted) 0.0 else 1.0)
            }
        }
    }

    private fun syncProximitySensor(selected: com.twilio.audioswitch.AudioDevice?) {
        val active = ui.value.active
        val shouldHold = active != null && !active.camera &&
            (selected is com.twilio.audioswitch.AudioDevice.Earpiece)
        if (shouldHold) {
            if (proximityWakeLock == null) {
                val pm = context.getSystemService(PowerManager::class.java)
                if (pm?.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK) == true) {
                    proximityWakeLock = pm.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "snezhok:call_proximity")
                }
            }
            if (proximityWakeLock?.isHeld == false) runCatching { proximityWakeLock?.acquire(4 * 60 * 60 * 1000L) }
        } else {
            releaseProximityLock()
        }
    }

    private fun releaseProximityLock() {
        if (proximityWakeLock?.isHeld == true) runCatching { proximityWakeLock?.release(PowerManager.RELEASE_FLAG_WAIT_FOR_NO_PROXIMITY) }
    }

    fun toggleCamera() {
        val media = room ?: return
        val call = ui.value.active ?: return
        if (call.connection == CallConnection.Connecting || cameraChange?.isActive == true) return
        cameraChange = scope.launch {
            try {
                val enable = !call.camera
                if (enable && (!allowed(Manifest.permission.CAMERA) || !promote(camera = true, initial = false))) {
                    error(CallError.Camera)
                    return@launch
                }
                check(media.localParticipant.setCameraEnabled(enable))
                update { it.copy(camera = enable) }
                syncProximitySensor(audio.routes.value.selected)
                if (!enable) promote(camera = false, initial = false)
                updatePeers(media)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                error(CallError.Camera)
            }
        }
    }

    fun flip() {
        (room?.localParticipant?.getTrackPublication(Track.Source.CAMERA)?.track as? LocalVideoTrack)?.switchCamera()
    }

    fun minimize(value: Boolean) = update { it.copy(minimized = value) }
    fun returnToCallIfActive(streamId: String): Boolean {
        if (ui.value.active == null || activeRequest?.streamId != streamId) return false
        minimize(false)
        return true
    }
    fun dismissError() { ui.update { it.copy(error = null) } }
    fun error(kind: CallError) { ui.update { it.copy(error = kind) } }
    fun foregroundResult(started: Boolean) { serviceReady?.complete(started) }
    fun foregroundEnded() {
        if (ui.value.active != null && serviceReady?.isActive != true) {
            disconnect(report = false, notifyServer = true)
            error(CallError.Service)
        }
    }

    private suspend fun promote(camera: Boolean, initial: Boolean): Boolean {
        val ready = CompletableDeferred<Boolean>()
        serviceReady = ready
        val intent = Intent(context, SnezhokCallForegroundService::class.java)
            .setAction(SnezhokCallForegroundService.PROMOTE).putExtra("camera", camera)
        return try {
            ContextCompat.startForegroundService(context, intent)
            withTimeoutOrNull(5_000) { ready.await() } == true
        } catch (_: IllegalStateException) {
            false
        } catch (_: SecurityException) {
            false
        } finally {
            if (serviceReady === ready) serviceReady = null
        }
    }

    private fun failConnection() {
        disconnect(report = false, notifyServer = true)
        error(CallError.Connection)
    }

    private fun updatePeers(media: Room) {
        fun peer(participant: Participant): CallPeer {
            val video = participant.getTrackPublication(Track.Source.CAMERA)?.takeIf { !it.muted && it.track is VideoTrack }
            val screen = participant.getTrackPublication(Track.Source.SCREEN_SHARE)?.takeIf { !it.muted && it.track is VideoTrack }
            val key = participant.sid.value.ifBlank { participant.identity?.value ?: "local" }
            val name = participant.name?.takeIf { it.isNotBlank() } ?: participant.identity?.value.orEmpty()
            return CallPeer(
                key = key,
                name = name,
                track = video?.track as? VideoTrack,
                speaking = participant.isSpeaking,
                muted = !participant.isMicrophoneEnabled,
                screenTrack = screen?.track as? VideoTrack,
            )
        }
        val active = ui.value.active
        if (active != null && (active.deafened || active.localMutedKeys.isNotEmpty())) {
            applyRemoteAudioGains(media, active.deafened, active.localMutedKeys)
        }
        update { it.copy(local = peer(media.localParticipant), peers = media.remoteParticipants.values.map(::peer)) }
    }

    private fun update(block: (ActiveCall) -> ActiveCall) { ui.update { it.copy(active = it.active?.let(block)) } }
    private fun updateActive(call: ActiveCall?) { ui.update { it.copy(active = call) } }
    private fun allowed(permission: String) = ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED
    private fun vibrator(): Vibrator? = if (Build.VERSION.SDK_INT >= 31) {
        context.getSystemService(VibratorManager::class.java)?.defaultVibrator
    } else {
        @Suppress("DEPRECATION")
        context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
    }

    private fun clearRing() {
        ringTimer?.cancel()
        ringTimer = null
        ringtone?.stop()
        ringtone = null
        vibrator()?.cancel()
        context.getSystemService(NotificationManager::class.java).cancel(SnezhokCallForegroundService.INCOMING_ID)
        ui.update { it.copy(incoming = null, incomingCallerId = null, incomingCallerName = null) }
    }
}
