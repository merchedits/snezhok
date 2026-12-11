package xyz.merchedits.snezhok.nativeapp

import org.junit.Assert.*
import org.junit.Test
import xyz.merchedits.snezhok.nativeapp.data.model.*
import xyz.merchedits.snezhok.nativeapp.data.repository.*

class ReconciliationTest {
    private val server = wire.decodeFromString<MessagePage>(fixture("message-page")).items.single()

    @Test fun optimisticAndCommittedRowsShareOneKeyInEitherArrivalOrder() {
        val pending = server.copy(id = requireNotNull(server.clientId), sequence = Long.MAX_VALUE, revision = null, pending = true)
        val rows = linkedMapOf<String, Message>()
        for (message in listOf(pending, server, server, pending)) {
            rows[message.stableKey()] = newerMessage(rows[message.stableKey()], message)
        }
        assertEquals(listOf(server), rows.values.toList())
    }

    @Test fun staleHistoryCannotOverwriteNewRealtimeRevisionOrDeletion() {
        val updated = server.copy(revision = 4, text = "Updated")
        val deleted = updated.copy(deletedAt = 1760000000400L, text = "")
        assertSame(updated, newerMessage(updated, server))
        assertSame(deleted, newerMessage(deleted, updated))
    }

    @Test fun reorderedEventsApplyOnceWithoutMovingCheckpointBack() {
        var checkpoint = EventCheckpoint(100, 100)
        val applied = mutableSetOf<Long>()
        val accepted = mutableListOf<Long>()
        for (cursor in listOf(105L, 103L, 105L, 99L, 107L)) {
            if (!checkpoint.shouldApply(cursor, cursor in applied)) continue
            applied += cursor
            checkpoint = checkpoint.after(cursor)
            accepted += cursor
        }
        assertEquals(listOf(105L, 103L, 107L), accepted)
        assertEquals(107L, checkpoint.highWater)
        assertEquals(100L, checkpoint.confirmed)
        checkpoint = checkpoint.afterReplay(105)
        assertFalse(checkpoint.shouldApply(103, false))
        assertFalse(checkpoint.shouldApply(107, true))
        assertTrue(checkpoint.shouldApply(106, false))
    }
}
