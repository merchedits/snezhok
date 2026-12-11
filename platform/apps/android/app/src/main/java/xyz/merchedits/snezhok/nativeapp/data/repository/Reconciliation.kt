package xyz.merchedits.snezhok.nativeapp.data.repository

import xyz.merchedits.snezhok.nativeapp.data.model.Message

fun Message.stableKey(): String = clientId?.let { "$streamId:${sender.id}:$it" } ?: id

fun newerMessage(old: Message?, incoming: Message): Message {
    if (old == null || old.pending == true || old.failed == true) return incoming
    if (incoming.pending == true || incoming.failed == true) return old
    if (old.deletedAt != null && incoming.deletedAt == null) return old
    val oldRevision = old.revision ?: 0
    val incomingRevision = incoming.revision ?: 0
    if (oldRevision != incomingRevision) return if (incomingRevision > oldRevision) incoming else old
    if ((old.editedAt ?: 0) > (incoming.editedAt ?: 0)) return old
    return incoming
}

data class EventCheckpoint(val highWater: Long, val confirmed: Long) {
    fun shouldApply(cursor: Long, alreadyApplied: Boolean): Boolean = cursor > confirmed && !alreadyApplied
    fun after(cursor: Long) = copy(highWater = maxOf(cursor, highWater))
    fun afterReplay(through: Long) = copy(confirmed = maxOf(confirmed, through))
}
