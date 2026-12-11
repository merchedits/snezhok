package xyz.merchedits.snezhok.nativeapp.data.repository

import android.util.Log
import androidx.room.withTransaction
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.*
import xyz.merchedits.snezhok.nativeapp.data.local.*
import xyz.merchedits.snezhok.nativeapp.data.model.*
import xyz.merchedits.snezhok.nativeapp.data.remote.*

class ChatRepository(private val api: SnezhokApi, private val db: SnezhokDatabase) {
    private val dao = db.local()
    private val dispatch = Mutex()

    fun account(id: String) = dao.observeAccount(id).distinctUntilChanged()
    fun conversations(id: String) = combine(dao.observeConversations(id), presence(id)) { rows, presence ->
        rows.mapNotNull { parse<ConversationSummary>(it.payload) }.map { conversation ->
            conversation.copy(participants = conversation.participants.map { it.withPresence(presence[it.id]) })
        }.sortedWith(compareByDescending<ConversationSummary> { it.pinned }.thenByDescending { it.updatedAt })
    }.distinctUntilChanged().flowOn(Dispatchers.Default)

    fun friends(id: String) = combine(dao.observeFriends(id), presence(id)) { rows, presence ->
        rows.mapNotNull { parse<FriendEntry>(it.payload) }.map { entry ->
            entry.copy(user = entry.user.withPresence(presence[entry.user.id]))
        }.sortedBy { it.user.displayName.lowercase() }
    }.distinctUntilChanged().flowOn(Dispatchers.Default)

    private fun presence(id: String) = dao.observePresence(id).map { rows ->
        rows.mapNotNull { parse<PresenceUpdate>(it.payload) }.associateBy { it.userId }
    }

    fun calls(id: String) = dao.observeCalls(id).map { rows ->
        rows.mapNotNull { if (it.dismissed) null else parse<CallUpdate>(it.payload) }
    }.distinctUntilChanged()

    fun messages(id: String, stream: String, user: String, limit: Int, through: Long = Long.MAX_VALUE): Flow<List<Message>> = combine(
        dao.observeMessages(id, stream, limit, through), dao.observeAttachments(id, stream), dao.observeReads(id, stream),
    ) { rows, attachments, reads ->
        val media = attachments.associateBy { it.id }
        val readByPeer = reads.filter { it.user != user }.maxOfOrNull { it.sequence } ?: 0
        rows.mapNotNull { row ->
            val message = parse<Message>(row.payload) ?: return@mapNotNull null
            val ids = parse<List<String>>(row.attachmentIds).orEmpty()
            message.copy(
                attachments = if (message.deletedAt == null) ids.mapNotNull { key ->
                    val attachment = media[key]
                    attachment?.payload?.let { parse<Attachment>(it) }
                        ?.copy(status = attachment.status, updatedAt = attachment.revision)
                } else emptyList(),
                readByOthers = message.readByOthers == true ||
                    (message.sender.id == user && message.sequence in 1..readByPeer),
            )
        }
    }.distinctUntilChanged().flowOn(Dispatchers.Default)

    suspend fun load(account: String, stream: String, before: String? = null): MessagePage {
        val page = api.json<MessagePage>(account, "streams/$stream/messages", query = mapOf("before" to before, "limit" to "50"))
        db.withTransaction { page.items.forEach { merge(account, it) } }
        return page
    }

    suspend fun context(account: String, stream: String, messageId: String): Long {
        val result = api.json<MessageContext>(account, "messages/$messageId/context")
        val target = result.items.firstOrNull { it.id == result.targetId }
            ?: throw ApiFailure(404, "MESSAGE_NOT_FOUND")
        if (result.streamId != stream || result.targetId != messageId) throw ApiFailure(502, "INVALID_RESPONSE")
        db.withTransaction { result.items.forEach { merge(account, it) } }
        return target.sequence
    }

    suspend fun oldest(account: String, stream: String) = dao.oldestSequence(account, stream)?.toString()

    suspend fun enqueue(account: String, stream: String, text: String, reply: MessagePreview?, attachment: Attachment?, kind: String, silent: Boolean, clientId: String = UUID.randomUUID().toString()) {
        val local = dao.account(account) ?: throw ApiFailure(401, "SESSION_CHANGED")
        val sender = decode<UserSummary>(local.user)
        val uuid = clientId
        val message = Message(
            uuid, stream, "conversation", Long.MAX_VALUE, sender, kind, text, reply, listOfNotNull(attachment),
            emptyList(), System.currentTimeMillis(), null, null, null, clientId = uuid, silent = silent, pending = true,
        )
        db.withTransaction { merge(account, message) }
    }

    suspend fun retry(account: String, message: Message) {
        val key = message.stableKey()
        db.withTransaction {
            val row = dao.messageByKey(account, key) ?: return@withTransaction
            val current = parse<Message>(row.payload) ?: return@withTransaction
            if (current.failed == true) dao.save(row.copy(payload = wire.encodeToString(current.copy(failed = false, pending = true))))
        }
    }

    suspend fun discard(account: String, message: Message) = db.withTransaction {
        val row = dao.messageByKey(account, message.stableKey()) ?: return@withTransaction
        if (row.sequence == Long.MAX_VALUE && parse<Message>(row.payload)?.failed == true)
            dao.forgetMessage(account, row.rowKey)
    }

    suspend fun flush(account: String) = dispatch.withLock {
        for (row in dao.queued(account).sortedBy { parse<Message>(it.payload)?.createdAt }) {
            val message = parse<Message>(row.payload) ?: continue
            if (message.pending != true) continue
            val clientId = message.clientId ?: continue
            val body = SendMessage(clientId, message.text, message.kind, message.replyTo?.id,
                parse<List<String>>(row.attachmentIds).orEmpty(), message.silent == true)
            try {
                val result = api.json<MessageResult>(account, "streams/${row.stream}/messages", "POST", wire.encodeToJsonElement(body))
                db.withTransaction {
                    merge(account, result.message)
                    projectMessage(account, result.message, newlyCreated = true, cursor = 0)
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: ApiFailure) {
                if (error.retryable || error.status == 401) throw error
                db.withTransaction {
                    val current = dao.messageByKey(account, row.rowKey)
                    if (current?.sequence == Long.MAX_VALUE)
                        dao.save(current.copy(payload = wire.encodeToString(message.copy(pending = false, failed = true))))
                }
            }
        }
    }

    suspend fun read(account: String, stream: String, sequence: Long) {
        api.request(account, "streams/$stream/read", "POST", obj { put("sequence", sequence) })
    }

    suspend fun pins(account: String, stream: String) = api.json<MessageList>(account, "streams/$stream/pins").messages
    suspend fun edit(account: String, id: String, text: String) = mutate(account, "messages/$id", "PATCH", obj { put("text", text) })
    suspend fun reaction(account: String, message: Message, emoji: String) =
        mutate(account, "messages/${message.id}/reactions", "PUT", obj {
            put("emoji", emoji)
            put("active", message.reactions.none { it.emoji == emoji && it.reacted })
        })

    suspend fun pin(account: String, message: Message) = mutate(account, "messages/${message.id}/pin", "PUT", obj { put("pinned", message.pinnedAt == null) })
    suspend fun forward(account: String, message: Message, stream: String) =
        mutate(account, "messages/${message.id}/forward", "POST", obj {
            put("targetStreamId", stream)
            put("clientId", UUID.randomUUID().toString())
        })

    suspend fun delete(account: String, message: Message, everyone: Boolean) {
        val raw = api.request(account, "messages/${message.id}", "DELETE", query = mapOf("scope" to if (everyone) "everyone" else "me"))
        db.withTransaction {
            if (everyone) merge(account, decode<MessageResult>(raw).message)
            else dao.message(account, message.id)?.let { dao.save(it.copy(hidden = true)) }
        }
    }

    private suspend fun mutate(account: String, path: String, method: String, body: JsonObject) {
        val result = api.json<MessageResult>(account, path, method, body)
        db.withTransaction { merge(account, result.message) }
    }

    suspend fun create(account: String, users: List<String>, title: String? = null): ConversationSummary =
        api.json<ConversationResult>(account, "conversations", "POST", obj {
            put("participantIds", JsonArray(users.map(::JsonPrimitive)))
            title?.let { put("title", it) }
        }).conversation.also { putConversation(account, it) }

    suspend fun conversationSnapshot(account: String, streamId: String): ConversationSummary? =
        dao.conversation(account, streamId)?.payload?.let { parse<ConversationSummary>(it) }

    suspend fun searchLocal(account: String, query: String, stream: String?): List<Message> {
        val term = query.trim()
        if (term.isEmpty()) return emptyList()
        return dao.searchLocalMessages(account, term, stream, 40)
            .mapNotNull { parse<Message>(it.payload) }
            .filter { it.deletedAt == null && it.text.contains(term, ignoreCase = true) }
    }

    suspend fun renameGroup(account: String, id: String, title: String) {
        val result = api.json<ConversationResult>(account, "conversations/$id", "PATCH", obj { put("title", title.trim()) })
        putConversation(account, result.conversation)
    }

    suspend fun addGroupMember(account: String, id: String, userId: String) {
        val result = api.json<ConversationResult>(account, "conversations/$id/members", "POST", obj {
            put("userId", userId)
            put("role", "member")
        })
        putConversation(account, result.conversation)
    }

    suspend fun removeGroupMember(account: String, id: String, userId: String) {
        api.request(account, "conversations/$id/members/$userId", "DELETE")
        bootstrap(account, resetCursor = false)
    }

    suspend fun leaveGroup(account: String, id: String) {
        api.request(account, "conversations/$id/members/me", "DELETE")
        db.withTransaction {
            dao.removeConversation(account, id)
            dao.removeStream(account, id)
        }
    }

    suspend fun preferences(account: String, id: String, field: String, value: Boolean) {
        val result = api.json<ConversationResult>(account, "conversations/$id/preferences", "PATCH", obj { put(field, value) })
        putConversation(account, result.conversation)
    }

    suspend fun users(account: String, query: String) =
        api.json<UsersResult>(account, "users/search", query = mapOf("q" to query)).users

    suspend fun search(account: String, query: String, stream: String?, scope: String) =
        api.json<SearchResult>(account, "search", query = mapOf("q" to query, "streamId" to stream, "scope" to scope))

    suspend fun friendRequest(account: String, username: String) = friendAction(account, "friends/requests", "POST", obj { put("username", username.trim()) })

    suspend fun friendResponse(account: String, id: String, accept: Boolean) =
        friendAction(account, "friends/requests/$id/respond", "POST", obj { put("action", if (accept) "accept" else "decline") })

    suspend fun friendAction(account: String, path: String, method: String, body: JsonObject? = null) {
        api.request(account, path, method, body)
        val result = api.json<FriendsResult>(account, "friends")
        db.withTransaction {
            val friendIds = result.friends.map { it.user.id }
            if (friendIds.isEmpty()) dao.clearFriends(account) else dao.retainFriends(account, friendIds)
            result.friends.forEach { putFriend(account, it) }
        }
    }

    suspend fun uploadProfilePhoto(account: String, media: MediaRepository, uri: android.net.Uri, maxBytes: Long?) {
        val attachment = media.uploadProfilePhoto(account, uri, maxBytes)
        val result = api.json<ProfileResult>(account, "users/me/profile-photos", "POST", obj {
            put("attachmentId", attachment.id)
        })
        db.withTransaction { dao.account(account)?.let { dao.save(it.copy(user = wire.encodeToString(result.profile.user))) } }
        bootstrap(account, resetCursor = false)
    }

    suspend fun updateProfile(account: String, displayName: String, bio: String, statusText: String) {
        val user = api.json<UserResult>(account, "users/me", "PATCH", obj {
            put("displayName", displayName.trim())
            put("bio", bio.trim())
            put("statusText", statusText.trim())
        }).user
        db.withTransaction { dao.account(account)?.let { dao.save(it.copy(user = wire.encodeToString(user))) } }
    }

    suspend fun updateSettings(account: String, field: String, value: JsonPrimitive) {
        val settings = api.json<SettingsResult>(account, "settings", "PATCH", obj { put(field, value) }).settings
        db.withTransaction { dao.account(account)?.let { dao.save(it.copy(settings = wire.encodeToString(settings))) } }
    }

    suspend fun bootstrap(account: String, resetCursor: Boolean) {
        val snapshot = api.json<Bootstrap>(account, "bootstrap")
        if (api.tokens.requireSession(account).userId != snapshot.me.id) throw ApiFailure(502, "INVALID_SESSION_USER")
        val ids = snapshot.conversations.map { it.id }
        val recent = if (resetCursor) dao.cachedStreams(account).filter { it in ids }.associateWith { stream ->
            api.json<MessagePage>(account, "streams/$stream/messages", query = mapOf("limit" to "50"))
        } else emptyMap()
        db.withTransaction {
            val current = dao.account(account) ?: return@withTransaction
            dao.cachedStreams(account).filterNot { it in ids }.forEach { dao.removeStream(account, it) }
            if (ids.isEmpty()) dao.clearConversations(account) else dao.retainConversations(account, ids)
            val friendIds = snapshot.friends.map { it.user.id }
            if (friendIds.isEmpty()) dao.clearFriends(account) else dao.retainFriends(account, friendIds)
            snapshot.conversations.forEach { putConversation(account, it) }
            snapshot.friends.forEach { putFriend(account, it) }
            for ((stream, page) in recent) {
                val visible = page.items.map { it.id }.toSet()
                val windowStart = if (page.nextCursor == null) 0L else page.items.first().sequence
                val windowEnd = page.items.lastOrNull()?.sequence ?: Long.MAX_VALUE - 1
                dao.historyWindow(account, stream, windowStart, windowEnd)
                    .filterNot { it.id in visible }.forEach { dao.save(it.copy(hidden = true)) }
                page.items.forEach { merge(account, it) }
            }
            if (resetCursor) {
                dao.pruneEvents(account, Long.MAX_VALUE)
                dao.resetEntityEvents(account)
            }
            val replace = resetCursor || !current.bootstrapped
            dao.save(current.copy(
                user = wire.encodeToString(snapshot.me), settings = wire.encodeToString(snapshot.settings),
                capabilities = snapshot.capabilities?.let { wire.encodeToString(it) },
                cursor = if (replace) snapshot.eventCursor else current.cursor,
                confirmedCursor = if (replace) snapshot.eventCursor else current.confirmedCursor, bootstrapped = true,
            ))
        }
    }

    suspend fun checkpoint(account: String) = dao.account(account)
    suspend fun confirm(account: String, cursor: Long) = db.withTransaction {
        val current = dao.account(account) ?: return@withTransaction
        val next = EventCheckpoint(current.cursor, current.confirmedCursor).afterReplay(cursor)
        dao.save(current.copy(confirmedCursor = next.confirmed))
        dao.pruneEvents(account, next.confirmed)
    }

    suspend fun reduce(account: String, event: EventEnvelope) = db.withTransaction {
        val local = dao.account(account) ?: return@withTransaction
        val checkpoint = EventCheckpoint(local.cursor, local.confirmedCursor)
        if (!checkpoint.shouldApply(event.cursor, dao.applied(account, event.cursor))) return@withTransaction
        when (event.name) {
            "message:created", "message:updated" -> {
                val message = wire.decodeFromJsonElement<Message>(event.payload)
                if (dao.entityEvent(account, "conversation", message.streamId)?.removedAt == null) {
                    merge(account, message)
                    dao.message(account, message.id)?.takeUnless { it.hidden }?.let { row ->
                        parse<Message>(row.payload)?.let { projectMessage(account, it, event.name == "message:created", event.cursor) }
                    }
                }
            }
            "message:deleted" -> {
                val deleted = wire.decodeFromJsonElement<DeletedMessage>(event.payload)
                dao.save(EntityEvent(account, "message-delete", deleted.id, event.cursor, deleted.deletedAt))
                dao.message(account, deleted.id)?.let { row ->
                    parse<Message>(row.payload)?.let { message ->
                        dao.save(row.copy(payload = wire.encodeToString(message.copy(deletedAt = deleted.deletedAt, text = "")), attachmentIds = "[]"))
                        dao.clearRefs(account, row.rowKey)
                        projectMessage(account, message.copy(deletedAt = deleted.deletedAt), false, event.cursor)
                    }
                }
            }
            "attachment:updated" -> {
                val update = wire.decodeFromJsonElement<AttachmentLifecycleUpdate>(event.payload)
                putAttachment(account, update.id, update.updatedAt, update.status, update.attachment)
            }
            "conversation:updated" -> {
                val conversation = wire.decodeFromJsonElement<ConversationSummary>(event.payload)
                if (trackEntityEvent(account, "conversation", conversation.id, event.cursor))
                    putConversation(account, conversation, newerOnly = true)
            }
            "conversation:removed" -> {
                val id = wire.decodeFromJsonElement<IdEvent>(event.payload).id
                if (trackEntityEvent(account, "conversation", id, event.cursor, removed = true)) {
                    dao.removeConversation(account, id)
                    dao.removeStream(account, id)
                }
            }
            "friend:updated" -> {
                val entry = wire.decodeFromJsonElement<FriendEntry>(event.payload)
                if (trackEntityEvent(account, "friend", entry.user.id, event.cursor)) putFriend(account, entry)
            }
            "friend:removed" -> {
                val id = wire.decodeFromJsonElement<FriendRemoved>(event.payload).userId
                if (trackEntityEvent(account, "friend", id, event.cursor, removed = true)) dao.removeFriend(account, id)
            }
            "presence:updated" -> recordPresence(account, wire.decodeFromJsonElement<PresenceUpdate>(event.payload))
            "read:updated" -> {
                val update = wire.decodeFromJsonElement<ReadUpdate>(event.payload)
                val old = dao.read(account, update.streamId, update.userId)
                if (old == null || event.cursor > old.cursor) {
                    val sequence = if (update.markedUnread) old?.sequence ?: 0 else maxOf(old?.sequence ?: 0, update.sequence)
                    dao.save(ReadRow(account, update.streamId, update.userId, sequence, event.cursor))
                    if (update.userId == api.tokens.session.value?.userId) {
                        val conversation = dao.conversation(account, update.streamId)?.let { parse<ConversationSummary>(it.payload) }
                        if (conversation != null) {
                            val last = conversation.lastMessage?.let { dao.message(account, it.id) }
                            if (update.markedUnread) putConversation(account, conversation.copy(unreadCount = maxOf(1, conversation.unreadCount)))
                            else if (last != null && last.sequence <= sequence)
                                putConversation(account, conversation.copy(unreadCount = 0, mentionCount = 0))
                        }
                    }
                }
            }
            "call:updated" -> {
                val call = wire.decodeFromJsonElement<CallUpdate>(event.payload)
                val old = dao.call(account, call.roomId)
                if (old == null || event.cursor > old.cursor)
                    dao.save(CallRow(account, call.roomId, event.cursor, wire.encodeToString(call), old?.dismissed == true && call.state != "ended"))
            }
        }
        dao.save(AppliedEvent(account, event.cursor))
        dao.save(local.copy(cursor = checkpoint.after(event.cursor).highWater))
    }

    suspend fun recordPresence(account: String, update: PresenceUpdate) {
        val old = dao.presence(account, update.userId)
        if (old == null || update.lastSeenAt >= old.seen)
            dao.save(PresenceRow(account, update.userId, update.lastSeenAt, wire.encodeToString(update)))
    }

    suspend fun dismissCall(account: String, id: String) = dao.dismissCall(account, id)
    suspend fun callEnded(account: String, id: String) =
        dao.call(account, id)?.let { parse<CallUpdate>(it.payload)?.state == "ended" } == true

    suspend fun conversationMuted(account: String, id: String) =
        dao.conversation(account, id)?.let { parse<ConversationSummary>(it.payload)?.muted } == true

    private suspend fun merge(account: String, candidate: Message) {
        if (candidate.streamKind != "conversation") return
        if (dao.entityEvent(account, "conversation", candidate.streamId)?.removedAt != null) return
        val removed = dao.entityEvent(account, "message-delete", candidate.id)?.removedAt
        val incoming = if (removed == null) candidate else candidate.copy(
            deletedAt = removed, text = "", attachments = emptyList(), reactions = emptyList(), replyTo = null, forwardedFrom = null,
        )
        val byId = dao.message(account, incoming.id)
        val oldRow = byId ?: dao.messageByKey(account, incoming.stableKey())
        val old = oldRow?.let { parse<Message>(it.payload) }
        val selected = newerMessage(old, incoming)
        if (selected !== incoming) return
        val key = oldRow?.rowKey ?: incoming.stableKey()
        val refs = incoming.attachments.map { attachment ->
            putAttachment(account, attachment.id, attachment.updatedAt ?: 0, attachment.status, attachment)
            AttachmentRef(account, key, attachment.id, incoming.streamId)
        }
        dao.save(MessageRow(account, key, incoming.id, incoming.streamId, incoming.sequence, incoming.createdAt,
            wire.encodeToString(incoming.copy(attachments = emptyList())), wire.encodeToString(refs.map { it.attachmentId }),
            hidden = oldRow?.hidden == true))
        dao.clearRefs(account, key)
        dao.save(refs)
        if (incoming.preview().stickerId != null) projectMessage(account, incoming, newlyCreated = false, cursor = 0)
    }

    private suspend fun trackEntityEvent(account: String, kind: String, id: String, cursor: Long, removed: Boolean = false): Boolean {
        val old = dao.entityEvent(account, kind, id)
        if (old != null && cursor <= old.cursor) return false
        dao.save(EntityEvent(account, kind, id, cursor, if (removed) 1L else null))
        return true
    }

    private suspend fun projectMessage(account: String, message: Message, newlyCreated: Boolean, cursor: Long) {
        val data = dao.conversation(account, message.streamId) ?: return
        val old = parse<ConversationSummary>(data.payload) ?: return
        val last = old.lastMessage
        val newer = last == null || (dao.message(account, last.id)?.sequence?.let { message.sequence > it }
            ?: (message.createdAt > last.createdAt))
        if (last?.id != message.id && (!newlyCreated || !newer)) return
        val self = api.tokens.session.value?.takeIf { it.id == account }?.userId
        val read = self?.let { dao.read(account, message.streamId, it) }
        val unread = newlyCreated && newer && last?.id != message.id && message.sender.id != self &&
            cursor > (read?.cursor ?: 0) && message.sequence > (read?.sequence ?: 0)
        dao.save(data.copy(payload = wire.encodeToString(old.copy(
            lastMessage = if (message.deletedAt == null) message.preview() else null,
            unreadCount = old.unreadCount + if (unread) 1 else 0,
            updatedAt = maxOf(old.updatedAt, message.createdAt),
        ))))
    }

    private suspend fun putAttachment(account: String, id: String, revision: Long, status: String?, attachment: Attachment?) {
        val old = dao.attachment(account, id)
        if (old == null || revision >= old.revision) {
            dao.save(AttachmentRow(account, id, revision, status,
                attachment?.let { wire.encodeToString(it) } ?: old?.payload))
        }
    }

    private suspend fun putConversation(account: String, conversation: ConversationSummary, newerOnly: Boolean = false) {
        val last = conversation.lastMessage
        val previous = if (newerOnly || (last?.kind == "media" && last.text.isBlank())) {
            dao.conversation(account, conversation.id)?.let { parse<ConversationSummary>(it.payload) }
        } else null
        if (newerOnly && previous != null && previous.updatedAt > conversation.updatedAt) return
        val sticker = previous?.lastMessage?.takeIf { it.id == last?.id }?.stickerId
        val enriched = if (last != null && sticker != null && last.text.isBlank()) {
            conversation.copy(lastMessage = last.copy(stickerId = sticker))
        } else conversation
        dao.save(ConversationRow(account, conversation.id, wire.encodeToString(enriched)))
    }

    private suspend fun putFriend(account: String, entry: FriendEntry) =
        dao.save(FriendRow(account, entry.user.id, wire.encodeToString(entry)))
}

fun UserSummary.withPresence(update: PresenceUpdate?) =
    update?.let { copy(presence = it.presence, lastSeenAt = it.lastSeenAt) } ?: this

inline fun <reified T> parse(raw: String): T? = try {
    wire.decodeFromString<T>(raw)
} catch (_: kotlinx.serialization.SerializationException) {
    Log.w("SnezhokCache", "Skipped invalid ${T::class.simpleName} record")
    null
}
