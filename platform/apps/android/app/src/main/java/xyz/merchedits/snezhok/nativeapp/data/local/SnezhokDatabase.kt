package xyz.merchedits.snezhok.nativeapp.data.local

import androidx.room.*
import kotlinx.coroutines.flow.Flow

@Entity(tableName = "account_state")
data class AccountState(
    @PrimaryKey val account: String,
    val user: String,
    val settings: String? = null,
    val capabilities: String? = null,
    val cursor: Long = 0,
    val confirmedCursor: Long = 0,
    val bootstrapped: Boolean = false,
)

@Entity(tableName = "conversations", primaryKeys = ["account", "id"])
data class ConversationRow(val account: String, val id: String, val payload: String)

@Entity(tableName = "friends", primaryKeys = ["account", "id"])
data class FriendRow(val account: String, val id: String, val payload: String)

@Entity(
    tableName = "messages", primaryKeys = ["account", "rowKey"],
    indices = [Index("account", "id", unique = true), Index("account", "stream", "sequence")],
)
data class MessageRow(
    val account: String, val rowKey: String, val id: String, val stream: String,
    val sequence: Long, val clientOrder: Long, val payload: String, val attachmentIds: String,
    val hidden: Boolean = false,
)

@Entity(tableName = "attachments", primaryKeys = ["account", "id"])
data class AttachmentRow(val account: String, val id: String, val revision: Long, val status: String?, val payload: String?)

@Entity(
    tableName = "message_attachments",
    primaryKeys = ["account", "messageKey", "attachmentId"],
    foreignKeys = [ForeignKey(entity = MessageRow::class, parentColumns = ["account", "rowKey"],
        childColumns = ["account", "messageKey"], onDelete = ForeignKey.CASCADE)],
    indices = [Index("account", "attachmentId"), Index("account", "stream")],
)
data class AttachmentRef(val account: String, val messageKey: String, val attachmentId: String, val stream: String)

@Entity(tableName = "applied_events", primaryKeys = ["account", "cursor"])
data class AppliedEvent(val account: String, val cursor: Long)

@Entity(tableName = "entity_events", primaryKeys = ["account", "kind", "id"])
data class EntityEvent(val account: String, val kind: String, val id: String, val cursor: Long, val removedAt: Long? = null)

@Entity(tableName = "call_events", primaryKeys = ["account", "id"])
data class CallRow(val account: String, val id: String, val cursor: Long, val payload: String, val dismissed: Boolean = false)

@Entity(tableName = "read_state", primaryKeys = ["account", "stream", "user"])
data class ReadRow(val account: String, val stream: String, val user: String, val sequence: Long, val cursor: Long)

@Entity(tableName = "presence", primaryKeys = ["account", "id"])
data class PresenceRow(val account: String, val id: String, val seen: Long, val payload: String)

@Entity(tableName = "transfers", indices = [Index("account", "stream")])
data class TransferRow(
    @PrimaryKey val id: String, val account: String, val stream: String,
    val filename: String, val mime: String, val kind: String, val purpose: String,
    val text: String, val reply: String?, val silent: Boolean, val quality: String, val stripLocation: Boolean,
    val size: Long, val createdAt: Long, val sent: Long = 0, val remote: String? = null,
    val failure: String? = null,
)

@Dao
interface LocalDao {
    @Query("SELECT * FROM transfers WHERE account=:account AND stream=:stream ORDER BY createdAt")
    fun observeTransfers(account: String, stream: String): Flow<List<TransferRow>>
    @Query("SELECT * FROM transfers WHERE account=:account AND failure IS NULL") suspend fun runnableTransfers(account: String): List<TransferRow>
    @Query("SELECT * FROM transfers WHERE id=:id") suspend fun transfer(id: String): TransferRow?
    @Insert suspend fun insertTransfer(row: TransferRow)
    @Query("UPDATE transfers SET remote=:remote, sent=0 WHERE id=:id") suspend fun transferSession(id: String, remote: String?)
    @Query("UPDATE transfers SET sent=:sent WHERE id=:id") suspend fun transferProgress(id: String, sent: Long)
    @Query("UPDATE transfers SET failure=:failure WHERE id=:id") suspend fun transferFailure(id: String, failure: String?)
    @Query("DELETE FROM transfers WHERE id=:id") suspend fun removeTransfer(id: String)

    @Query("SELECT * FROM account_state WHERE account=:account") fun observeAccount(account: String): Flow<AccountState?>
    @Query("SELECT * FROM account_state WHERE account=:account") suspend fun account(account: String): AccountState?
    @Upsert suspend fun save(row: AccountState)
    @Query("SELECT * FROM conversations WHERE account=:account") fun observeConversations(account: String): Flow<List<ConversationRow>>
    @Query("SELECT * FROM conversations WHERE account=:account AND id=:id") suspend fun conversation(account: String, id: String): ConversationRow?
    @Upsert suspend fun save(row: ConversationRow)
    @Query("DELETE FROM conversations WHERE account=:account AND id=:id") suspend fun removeConversation(account: String, id: String)
    @Query("DELETE FROM conversations WHERE account=:account AND id NOT IN (:ids)") suspend fun retainConversations(account: String, ids: List<String>)
    @Query("DELETE FROM conversations WHERE account=:account") suspend fun clearConversations(account: String)
    @Query("SELECT * FROM friends WHERE account=:account") fun observeFriends(account: String): Flow<List<FriendRow>>
    @Upsert suspend fun save(row: FriendRow)
    @Query("DELETE FROM friends WHERE account=:account AND id=:id") suspend fun removeFriend(account: String, id: String)
    @Query("DELETE FROM friends WHERE account=:account AND id NOT IN (:ids)") suspend fun retainFriends(account: String, ids: List<String>)
    @Query("DELETE FROM friends WHERE account=:account") suspend fun clearFriends(account: String)
    @Query("SELECT * FROM messages WHERE account=:account AND stream=:stream AND hidden=0 AND sequence<=:through ORDER BY sequence DESC, clientOrder DESC, rowKey DESC LIMIT :limit")
    fun observeMessages(account: String, stream: String, limit: Int, through: Long): Flow<List<MessageRow>>
    @Query("SELECT min(sequence) FROM messages WHERE account=:account AND stream=:stream AND sequence < 9223372036854775807")
    suspend fun oldestSequence(account: String, stream: String): Long?
    @Query("SELECT * FROM messages WHERE account=:account AND id=:id") suspend fun message(account: String, id: String): MessageRow?
    @Query("SELECT * FROM messages WHERE account=:account AND rowKey=:key") suspend fun messageByKey(account: String, key: String): MessageRow?
    @Query("SELECT * FROM messages WHERE account=:account AND sequence=9223372036854775807 AND hidden=0") suspend fun queued(account: String): List<MessageRow>
    @Upsert suspend fun save(row: MessageRow)
    @Query("DELETE FROM messages WHERE account=:account AND rowKey=:key") suspend fun forgetMessage(account: String, key: String)
    @Query("DELETE FROM messages WHERE account=:account AND stream=:id") suspend fun removeStream(account: String, id: String)
    @Query("SELECT DISTINCT stream FROM messages WHERE account=:account") suspend fun cachedStreams(account: String): List<String>
    @Query("SELECT * FROM messages WHERE account=:account AND stream=:stream AND sequence BETWEEN :low AND :high")
    suspend fun historyWindow(account: String, stream: String, low: Long, high: Long): List<MessageRow>
    @Query("SELECT DISTINCT a.* FROM attachments a JOIN message_attachments r ON r.account=a.account AND r.attachmentId=a.id WHERE r.account=:account AND r.stream=:stream")
    fun observeAttachments(account: String, stream: String): Flow<List<AttachmentRow>>
    @Query("SELECT * FROM attachments WHERE account=:account AND id=:id") suspend fun attachment(account: String, id: String): AttachmentRow?
    @Upsert suspend fun save(row: AttachmentRow)
    @Upsert suspend fun save(refs: List<AttachmentRef>)
    @Query("DELETE FROM message_attachments WHERE account=:account AND messageKey=:key") suspend fun clearRefs(account: String, key: String)
    @Query("SELECT EXISTS(SELECT 1 FROM applied_events WHERE account=:account AND cursor=:cursor)")
    suspend fun applied(account: String, cursor: Long): Boolean
    @Insert suspend fun save(row: AppliedEvent)
    @Query("DELETE FROM applied_events WHERE account=:account AND cursor<=:cursor")
    suspend fun pruneEvents(account: String, cursor: Long)
    @Query("SELECT * FROM entity_events WHERE account=:account AND kind=:kind AND id=:id")
    suspend fun entityEvent(account: String, kind: String, id: String): EntityEvent?
    @Upsert suspend fun save(row: EntityEvent)
    @Query("DELETE FROM entity_events WHERE account=:account AND kind IN ('friend','conversation')") suspend fun resetEntityEvents(account: String)
    @Query("SELECT * FROM call_events WHERE account=:account ORDER BY cursor DESC LIMIT 24") fun observeCalls(account: String): Flow<List<CallRow>>
    @Query("SELECT * FROM call_events WHERE account=:account AND id=:id") suspend fun call(account: String, id: String): CallRow?
    @Upsert suspend fun save(row: CallRow)
    @Query("UPDATE call_events SET dismissed=1 WHERE account=:account AND id=:id")
    suspend fun dismissCall(account: String, id: String)
    @Query("SELECT * FROM read_state WHERE account=:account AND stream=:stream") fun observeReads(account: String, stream: String): Flow<List<ReadRow>>
    @Query("SELECT * FROM read_state WHERE account=:account AND stream=:stream AND user=:user") suspend fun read(account: String, stream: String, user: String): ReadRow?
    @Upsert suspend fun save(row: ReadRow)
    @Query("SELECT * FROM presence WHERE account=:account") fun observePresence(account: String): Flow<List<PresenceRow>>
    @Query("SELECT * FROM presence WHERE account=:account AND id=:id") suspend fun presence(account: String, id: String): PresenceRow?
    @Upsert suspend fun save(row: PresenceRow)

    @Query("SELECT * FROM messages WHERE account=:account AND hidden=0 AND (:stream IS NULL OR stream=:stream) AND payload LIKE '%' || :query || '%' ORDER BY sequence DESC LIMIT :limit")
    suspend fun searchLocalMessages(account: String, query: String, stream: String?, limit: Int = 40): List<MessageRow>

    @Query("SELECT id FROM transfers WHERE account=:account")
    suspend fun transferIds(account: String): List<String>

    @Query("DELETE FROM account_state WHERE account=:account") suspend fun deleteAccountState(account: String)
    @Query("DELETE FROM messages WHERE account=:account") suspend fun deleteAllMessages(account: String)
    @Query("DELETE FROM attachments WHERE account=:account") suspend fun deleteAllAttachments(account: String)
    @Query("DELETE FROM message_attachments WHERE account=:account") suspend fun deleteAllAttachmentRefs(account: String)
    @Query("DELETE FROM applied_events WHERE account=:account") suspend fun deleteAllAppliedEvents(account: String)
    @Query("DELETE FROM entity_events WHERE account=:account") suspend fun deleteAllEntityEvents(account: String)
    @Query("DELETE FROM call_events WHERE account=:account") suspend fun deleteAllCallEvents(account: String)
    @Query("DELETE FROM read_state WHERE account=:account") suspend fun deleteAllReadStates(account: String)
    @Query("DELETE FROM presence WHERE account=:account") suspend fun deleteAllPresence(account: String)
    @Query("DELETE FROM transfers WHERE account=:account") suspend fun deleteAllTransfers(account: String)

    @Transaction
    suspend fun purgeAccount(account: String) {
        deleteAllAttachmentRefs(account)
        deleteAllAttachments(account)
        deleteAllMessages(account)
        clearConversations(account)
        clearFriends(account)
        deleteAllAppliedEvents(account)
        deleteAllEntityEvents(account)
        deleteAllCallEvents(account)
        deleteAllReadStates(account)
        deleteAllPresence(account)
        deleteAllTransfers(account)
        deleteAccountState(account)
    }
}

@Database(
    entities = [AccountState::class, ConversationRow::class, FriendRow::class, MessageRow::class,
        AttachmentRow::class, AttachmentRef::class, AppliedEvent::class, EntityEvent::class, CallRow::class, ReadRow::class, PresenceRow::class, TransferRow::class],
    version = 1,
    exportSchema = true,
)
abstract class SnezhokDatabase : RoomDatabase() {
    abstract fun local(): LocalDao
}
