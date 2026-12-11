package xyz.merchedits.snezhok.nativeapp

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import org.junit.Assert.*
import org.junit.Test
import kotlinx.serialization.json.decodeFromJsonElement
import xyz.merchedits.snezhok.nativeapp.data.model.EventEnvelope
import xyz.merchedits.snezhok.nativeapp.data.model.Message
import xyz.merchedits.snezhok.nativeapp.data.model.wire
import xyz.merchedits.snezhok.nativeapp.ui.screens.*

class StickerAndFormattingTest {
    private val zone = ZoneId.of("Europe/Moscow")
    private val today = LocalDate.of(2026, 11, 22)
    private fun at(instant: String) = Instant.parse(instant).toEpochMilli()

    @Test fun stickerFilenamesMapOnlyUncaptionedSingleImageCandidates() {
        assertEquals(6, Sticker.entries.map { it.art }.distinct().size)
        for (sticker in Sticker.entries) assertEquals(sticker, Sticker.match(sticker.filename, "image", ""))
        assertNull(Sticker.match("snezhok-sticker-wave.png", "document", ""))
        assertNull(Sticker.match("snezhok-sticker-wave.png", "image", "hello"))
        assertNull(Sticker.match("snezhok-sticker-wave.png.jpg", "image", ""))
        assertNull(Sticker.match("snezhok-sticker-other.png", "image", ""))
    }

    @Test fun transcriptGroupsOnlySameSenderAndLocalDayWithinFiveMinutes() {
        val event = wire.decodeFromString<EventEnvelope>(fixture("message-event"))
        val sample = wire.decodeFromJsonElement<Message>(event.payload).copy(kind = "text")
        val current = sample.copy(id = "current", createdAt = at("2026-11-21T21:08:00Z"))
        val sibling = sample.copy(id = "sibling", createdAt = at("2026-11-21T21:03:00Z"))
        val differentSender = sample.copy(id = "different", createdAt = at("2026-11-21T21:02:00Z"), sender = sample.sender.copy(id = "other"))
        val priorDay = sample.copy(id = "yesterday", createdAt = at("2026-11-21T20:59:00Z"), sender = differentSender.sender)
        val old = sample.copy(id = "old", createdAt = at("2026-11-21T20:53:59Z"), sender = differentSender.sender)
        val rows = transcriptRows(listOf(current, sibling, differentSender, priorDay, old), false, zone)
        assertTrue(rows[0].joinsOlder)
        assertTrue(rows[1].joinsNewer)
        assertFalse(rows[1].joinsOlder)
        assertFalse(rows[2].joinsOlder)
        assertFalse(rows[3].joinsOlder)
        assertEquals(today, rows[2].day)
        assertNull(rows[3].day)
        assertEquals(today.minusDays(1), rows.last().day)
        assertNull(transcriptRows(listOf(old), true, zone).single().day)
    }

    @Test fun chatTimestampsUseLocalTimeAndLocalizedDayLabels() {
        assertEquals("14:32", formatChatTime(at("2026-11-22T11:32:00Z"), true, zone, today))
        assertEquals("Вчера", formatChatTime(at("2026-11-21T20:59:00Z"), false, zone, today))
        assertEquals("Yesterday", formatChatTime(at("2026-11-21T20:59:00Z"), true, zone, today))
        assertEquals("18 ноя", formatChatTime(at("2026-11-18T12:00:00Z"), false, zone, today))
        assertEquals("18 Nov", formatChatTime(at("2026-11-18T12:00:00Z"), true, zone, today))
        assertEquals("18 ноября", formatChatDay(today.minusDays(4), false, today))
        assertEquals("05:14", durationLabel(314_500, padded = true))
    }
}

