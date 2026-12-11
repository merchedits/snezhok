package xyz.merchedits.snezhok.nativeapp.calls

import io.livekit.android.events.DisconnectReason
import xyz.merchedits.snezhok.nativeapp.data.model.CallRequest
import xyz.merchedits.snezhok.nativeapp.data.model.CallUpdate

const val RING_WINDOW_MS = 90_000L
data class IncomingCall(val id: String, val stream: String, val title: String, val expiresAt: Long) {
    fun answer() = CallRequest(stream, expectedCallId = id)
}

fun incomingAfter(current: IncomingCall?, event: CallUpdate, self: String, now: Long): IncomingCall? {
    if (event.state == "ended") return current?.takeUnless { it.id == event.roomId }
    if (event.state != "started" || event.streamKind != "conversation" || event.callerId == null ||
        event.callerId == self || self in event.answeredByIds.orEmpty()) return current
    val stream = event.streamId ?: return current
    val started = event.startedAt ?: return current
    if (now - started !in 0 until RING_WINDOW_MS) return current
    return IncomingCall(event.roomId, stream, event.title ?: event.callerName.orEmpty(), started + RING_WINDOW_MS)
}

fun isExpectedDisconnect(reason: DisconnectReason?): Boolean = when (reason) {
    DisconnectReason.CLIENT_INITIATED,
    DisconnectReason.ROOM_DELETED,
    DisconnectReason.ROOM_CLOSED,
    DisconnectReason.PARTICIPANT_REMOVED -> true
    else -> false
}
