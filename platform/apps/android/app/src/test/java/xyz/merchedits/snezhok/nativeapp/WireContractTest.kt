package xyz.merchedits.snezhok.nativeapp

import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.decodeFromJsonElement
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import xyz.merchedits.snezhok.nativeapp.data.model.*
import xyz.merchedits.snezhok.nativeapp.data.remote.socketAuthentication

class WireContractTest {
    @Test fun bootstrapReadsAccountSettingsConversationsAndCapabilities() {
        val payload = wire.decodeFromString<Bootstrap>(fixture("bootstrap"))
        assertEquals("ru", payload.settings.language)
        assertEquals(101L, payload.eventCursor)
        assertEquals("Лёша", payload.conversations.single().title)
        assertTrue(payload.capabilities?.calls == true)
        assertEquals(payload, wire.decodeFromString<Bootstrap>(wire.encodeToString(payload)))
    }

    @Test fun messagePagePreservesRevisionClientIdAndSequenceCursor() {
        val page = wire.decodeFromString<MessagePage>(fixture("message-page"))
        val message = page.items.single()
        assertEquals(23L, message.sequence)
        assertEquals("23", page.nextCursor)
        assertEquals(3L, message.revision)
        assertEquals("10432d7b-5c7b-46db-b9a2-1ce4e3903036", message.clientId)
        assertEquals("👍", message.reactions.single().emoji)
    }

    @Test fun attachmentLifecycleUsesRelativeAuthenticatedVariantPath() {
        val lifecycle = wire.decodeFromString<AttachmentLifecycleUpdate>(fixture("attachment"))
        val attachment = requireNotNull(lifecycle.attachment)
        assertEquals(lifecycle.id, attachment.id)
        assertEquals("ready", lifecycle.status)
        assertEquals("/api/v1/files/${attachment.id}?variant=thumb", attachment.thumbnailUrl)
        assertNull(attachment.durationMs)
        assertEquals(40_332L, attachment.bytes)
    }

    @Test fun messageAndCallEnvelopesDecodeDirectPayloads() {
        val msg = wire.decodeFromString<EventEnvelope>(fixture("message-event"))
        val call = wire.decodeFromString<EventEnvelope>(fixture("call-event"))
        assertEquals(105L, msg.cursor)
        assertEquals("message:created", msg.name)
        assertEquals("Привет!", wire.decodeFromJsonElement<Message>(msg.payload).text)
        assertEquals("call:updated", call.name)
        assertEquals("started", wire.decodeFromJsonElement<CallUpdate>(call.payload).state)
    }

    @Test fun socketHandshakeSendsNumericEnvelopeVersion() {
        val auth = JSONObject(socketAuthentication("token"))
        assertEquals(1, auth.get("eventEnvelopeVersion"))
        assertEquals("token", auth.get("token"))
    }

    @Test(expected = SerializationException::class)
    fun envelopeWithoutCursorIsRejected() {
        wire.decodeFromString<EventEnvelope>("""{"name":"call:updated","payload":{}}""")
    }
}
