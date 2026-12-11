package xyz.merchedits.snezhok.nativeapp.data.model

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement

val wire = Json { ignoreUnknownKeys = true }

@Immutable
@Serializable data class UserSummary(
    val id: String, val username: String, val displayName: String, val avatarUrl: String?,
    val avatarColor: String, val bio: String, val statusText: String, val presence: String,
    val lastSeenAt: Long, val isAdmin: Boolean? = null,
)

@Serializable data class SessionDevice(
    val id: String, val label: String, val platform: String, val ipAddress: String,
    val lastUsedAt: Long, val current: Boolean, val userAgent: String? = null,
    val createdAt: Long? = null, val expiresAt: Long? = null,
)

@Serializable data class AuthenticatedUser(
    val id: String, val sessionId: String, val username: String, val displayName: String,
    val avatarUrl: String?, val avatarColor: String, val bio: String, val statusText: String,
    val isAdmin: Boolean, val platform: String,
)
@Serializable data class AuthenticatedUserResult(val user: AuthenticatedUser)

@Serializable data class AuthResult(
    val user: UserSummary, val accessToken: String, val refreshToken: String, val expiresIn: Long? = null,
)

@Immutable
@Serializable data class FriendEntry(val user: UserSummary, val relationship: String, val requestId: String? = null)

@Immutable
@Serializable data class ConversationSummary(
    val id: String, val kind: String, val title: String, val avatarUrl: String?,
    val participants: List<UserSummary>, val lastMessage: MessagePreview?, val unreadCount: Int,
    val mentionCount: Int, val muted: Boolean, val pinned: Boolean, val archived: Boolean,
    val saved: Boolean,
    val updatedAt: Long,
)

@Immutable
@Serializable data class MessagePreview(
    val id: String, val senderId: String, val senderName: String, val text: String,
    val kind: String, val createdAt: Long, val stickerId: String? = null,
)

@Immutable
@Serializable data class Attachment(
    val id: String, val ownerId: String, val kind: String, val filename: String,
    val mimeType: String, val bytes: Long, val width: Int?, val height: Int?, val durationMs: Long?,
    val quality: String, val url: String, val thumbnailUrl: String?, val checksum: String,
    val originalUrl: String? = null, val primaryChecksum: String? = null,
    val waveform: List<Double>? = null, val status: String? = null, val updatedAt: Long? = null,
    val thumbHash: String? = null,
)

@Serializable data class AttachmentLifecycleUpdate(
    val id: String, val status: String, val updatedAt: Long, val attachment: Attachment?,
)

@Immutable
@Serializable data class ReactionSummary(
    val emoji: String, val count: Int, val reacted: Boolean, val userIds: List<String>,
)

@Immutable
@Serializable data class Message(
    val id: String, val streamId: String, val streamKind: String, val sequence: Long,
    val sender: UserSummary, val kind: String, val text: String, val replyTo: MessagePreview?,
    val attachments: List<Attachment>, val reactions: List<ReactionSummary>, val createdAt: Long,
    val editedAt: Long?, val deletedAt: Long?, val pinnedAt: Long?,
    val revision: Long? = null, val clientId: String? = null, val forwardedFrom: MessagePreview? = null,
    val activity: JsonElement? = null, val silent: Boolean? = null, val readByOthers: Boolean? = null,
    val pending: Boolean? = null, val failed: Boolean? = null,
) {
    fun preview() = MessagePreview(id, sender.id, sender.displayName, text, kind, createdAt,
        attachments.singleOrNull()?.let { stickerId(it.filename, it.kind, text) })
}

@Serializable data class AppSettings(
    val theme: String, val accent: String, val fontScale: Double, val density: String, val bubbleRadius: Int,
    val reducedMotion: Boolean, val highContrast: Boolean, val language: String, val readReceipts: Boolean,
    val showLastSeen: Boolean, val stripMediaLocation: Boolean, val defaultUploadQuality: String,
    val autoDownloadWifi: Boolean, val autoDownloadMobile: Boolean, val noiseSuppression: String,
    val echoCancellation: Boolean, val autoGainControl: Boolean, val microphoneMode: String,
    val callAudioRoute: String, val callQuality: String, val screenShareQuality: String,
    val pushToTalk: Boolean, val cooperativeMatureContent: Boolean, val messageNotifications: Boolean? = null,
    val callNotifications: Boolean? = null, val notificationPreviews: Boolean? = null,
    val notificationSound: Boolean? = null, val notificationMobile: Boolean? = null,
    val notificationMentionsOnly: Boolean? = null, val quietHoursStart: Int? = null,
    val quietHoursEnd: Int? = null, val quietHoursTimezoneOffsetMinutes: Int? = null,
    val quietHoursDays: List<Int>? = null,
)

@Serializable data class Bootstrap(
    val me: UserSummary, val conversations: List<ConversationSummary>, val servers: List<JsonElement>,
    val categories: List<JsonElement>, val channels: List<JsonElement>, val friends: List<FriendEntry>,
    val settings: AppSettings, val eventCursor: Long, val capabilities: RuntimeCapabilities? = null,
)

@Serializable data class RuntimeCapabilities(
    val schemaVersion: Int, val revision: Long, val sourceRevision: String, val uploads: Boolean,
    val calls: Boolean, val activities: Boolean, val servers: Boolean, val maxUploadBytes: Long,
)

@Serializable data class MessagePage(val items: List<Message>, val nextCursor: String?)
@Serializable data class MessageResult(val message: Message)
@Serializable data class MessageList(val messages: List<Message>)
@Serializable data class UserResult(val user: UserSummary)
@Serializable data class ProfileResult(val profile: UserResult)
@Serializable data class UsersResult(val users: List<UserSummary>)
@Serializable data class FriendsResult(val friends: List<FriendEntry>)
@Serializable data class FriendResult(val entry: FriendEntry?)
@Serializable data class SessionsResult(val sessions: List<SessionDevice>)
@Serializable data class ConversationResult(val conversation: ConversationSummary)
@Serializable data class SettingsResult(val settings: AppSettings)
@Serializable data class SearchResult(val users: List<UserSummary>, val messages: List<Message>, val files: List<SearchFile>)
@Serializable data class SearchFile(val id: String, val filename: String, val kind: String, val bytes: Long, val url: String)

@Serializable data class UploadInit(val uploadId: String, val upload: UploadSession)
@Serializable data class UploadSession(val id: String, val offset: Long, val chunkBytes: Int, val expiresAt: Long, val capability: String)
@Serializable data class AttachmentResult(val attachment: Attachment)
@Serializable data class CallToken(val callId: String, val roomName: String, val url: String, val token: String, val canEnd: Boolean)
@Serializable data class CallRequest(val streamId: String, val expectedCallId: String? = null)
@Serializable data class CallUpdate(
    val roomId: String, val state: String, val participantIds: List<String>,
    val streamId: String? = null, val streamKind: String? = null, val title: String? = null,
    val callerId: String? = null, val callerName: String? = null, val startedAt: Long? = null,
    val endedAt: Long? = null, val answeredByIds: List<String>? = null, val reason: String? = null,
)

@Serializable data class EventEnvelope(val cursor: Long, val name: String, val payload: JsonElement)
@Serializable data class DeletedMessage(val id: String, val streamId: String, val deletedAt: Long)
@Serializable data class IdEvent(val id: String)
@Serializable data class FriendRemoved(val userId: String)
@Serializable data class ReadUpdate(val streamId: String, val userId: String, val sequence: Long, val markedUnread: Boolean = false)
@Serializable data class PresenceUpdate(val userId: String, val presence: String, val lastSeenAt: Long)
@Serializable data class TypingUpdate(val streamId: String, val userId: String, val typing: Boolean)
@Serializable data class HttpErrorBody(val code: String, val message: String)
@Serializable data class SendMessage(
    val clientId: String, val text: String, val kind: String, val replyToId: String?,
    val attachmentIds: List<String>, val silent: Boolean,
)

@Serializable data class MessageContext(val streamId: String, val targetId: String, val items: List<Message>)
