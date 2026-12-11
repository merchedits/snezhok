package xyz.merchedits.snezhok.nativeapp.data.remote

import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import xyz.merchedits.snezhok.nativeapp.data.model.AuthResult

const val DEFAULT_ORIGIN = "https://chat.merchedits.xyz"

@Serializable
data class Session(val id: String, val userId: String, val origin: String, val accessToken: String, val refreshToken: String)

interface SessionStore {
    suspend fun read(): Session?
    suspend fun write(session: Session?)
}

class AuthTokenCoordinator(private val store: SessionStore) {
    private val mutex = Mutex()
    private val active = MutableStateFlow<Session?>(null)
    val session: StateFlow<Session?> = active

    suspend fun restore() = mutex.withLock { active.value = store.read() }

    suspend fun replace(session: Session?) = mutex.withLock { persist(session) }

    suspend fun refresh(rejected: Session, request: suspend (Session) -> AuthResult): Session =
        mutex.withLock {
            val current = requireSession(rejected.id)
            if (current.refreshToken != rejected.refreshToken) return@withLock current
            // A cancelled request must still persist a successful rotation.
            withContext(NonCancellable) {
                try {
                    val result = request(current)
                    if (result.user.id != current.userId) throw ApiFailure(502, "INVALID_SESSION_USER")
                    current.copy(accessToken = result.accessToken, refreshToken = result.refreshToken)
                        .also { persist(it) }
                } catch (error: ApiFailure) {
                    if (error.status == 401) persist(null)
                    throw error
                }
            }
        }

    fun requireSession(id: String): Session =
        active.value?.takeIf { it.id == id } ?: throw ApiFailure(401, "SESSION_CHANGED")

    private suspend fun persist(session: Session?) = withContext(NonCancellable) {
        store.write(session)
        active.value = session
    }
}
