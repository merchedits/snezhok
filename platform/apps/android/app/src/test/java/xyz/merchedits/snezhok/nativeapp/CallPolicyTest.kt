package xyz.merchedits.snezhok.nativeapp

import kotlinx.serialization.json.decodeFromJsonElement
import org.junit.Assert.*
import org.junit.Test
import xyz.merchedits.snezhok.nativeapp.calls.*
import xyz.merchedits.snezhok.nativeapp.data.model.*

class CallPolicyTest {
    private val event = wire.decodeFromJsonElement<CallUpdate>(wire.decodeFromString<EventEnvelope>(fixture("call-event")).payload)
    private val start = requireNotNull(event.startedAt)
    private val self = wire.decodeFromString<Bootstrap>(fixture("bootstrap")).me.id

    @Test fun freshIncomingCallCarriesExactExpectedCallIdWhenAnswering() {
        val incoming = requireNotNull(incomingAfter(null, event, self, start + RING_WINDOW_MS - 1))
        val request = incoming.answer()
        assertEquals(event.roomId, request.expectedCallId)
        assertEquals(event.streamId, request.streamId)
        val raw = wire.encodeToString(request)
        assertTrue(raw.contains("\"expectedCallId\":\"${event.roomId}\""))
    }

    @Test fun invalidOrStaleIncomingEventsAreIgnored() {
        assertNull(incomingAfter(null, event, self, start + RING_WINDOW_MS))
        assertNull(incomingAfter(null, event, self, start - 1))
        assertNull(incomingAfter(null, event.copy(callerId = self), self, start))
        assertNull(incomingAfter(null, event.copy(streamKind = "channel"), self, start))
        assertNull(incomingAfter(null, event.copy(answeredByIds = listOf(self)), self, start))
    }

    @Test fun endDismissesMatchingCallEvenWithoutStreamDetails() {
        val current = incomingAfter(null, event, self, start)
        assertNotNull(current)
        assertSame(current, incomingAfter(current, CallUpdate("other", "ended", emptyList()), self, start))
        assertNull(incomingAfter(current, CallUpdate(event.roomId, "ended", emptyList()), self, start + 1))
    }

    @Test fun normalRoomShutdownDoesNotTriggerUnexpectedDisconnectError() {
        assertTrue(isExpectedDisconnect(io.livekit.android.events.DisconnectReason.CLIENT_INITIATED))
        assertTrue(isExpectedDisconnect(io.livekit.android.events.DisconnectReason.ROOM_DELETED))
        assertTrue(isExpectedDisconnect(io.livekit.android.events.DisconnectReason.ROOM_CLOSED))
        assertTrue(isExpectedDisconnect(io.livekit.android.events.DisconnectReason.PARTICIPANT_REMOVED))
        assertFalse(isExpectedDisconnect(io.livekit.android.events.DisconnectReason.CONNECTION_TIMEOUT))
        assertFalse(isExpectedDisconnect(io.livekit.android.events.DisconnectReason.MEDIA_FAILURE))
        assertFalse(isExpectedDisconnect(io.livekit.android.events.DisconnectReason.SIGNAL_CLOSE))
        assertFalse(isExpectedDisconnect(null))
    }
}
