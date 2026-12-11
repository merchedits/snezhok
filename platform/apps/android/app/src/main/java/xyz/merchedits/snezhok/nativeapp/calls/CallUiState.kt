package xyz.merchedits.snezhok.nativeapp.calls

import io.livekit.android.room.Room
import io.livekit.android.room.track.VideoTrack

enum class CallConnection { Connecting, Connected, Reconnecting }
data class CallPeer(
    val key: String,
    val name: String,
    val track: VideoTrack?,
    val speaking: Boolean,
    val muted: Boolean = false,
    val screenTrack: VideoTrack? = null,
)
data class ActiveCall(
    val title: String,
    val connection: CallConnection = CallConnection.Connecting,
    val room: Room? = null,
    val id: String? = null,
    val muted: Boolean = false,
    val deafened: Boolean = false,
    val camera: Boolean = false,
    val minimized: Boolean = false,
    val local: CallPeer? = null,
    val peers: List<CallPeer> = emptyList(),
    val localMutedKeys: Set<String> = emptySet(),
    val connectedAt: Long? = null,
)
data class CallUiState(
    val incoming: IncomingCall? = null,
    val active: ActiveCall? = null,
    val error: CallError? = null,
    val incomingCallerId: String? = null,
    val incomingCallerName: String? = null,
)
enum class CallError { Connection, Microphone, Camera, Service, Decline, End }
