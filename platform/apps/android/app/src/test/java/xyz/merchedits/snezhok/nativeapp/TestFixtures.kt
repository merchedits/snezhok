package xyz.merchedits.snezhok.nativeapp

import xyz.merchedits.snezhok.nativeapp.data.model.AuthResult
import xyz.merchedits.snezhok.nativeapp.data.model.wire
import xyz.merchedits.snezhok.nativeapp.data.remote.*

internal fun fixture(name: String): String =
    checkNotNull(object {}.javaClass.getResource("/wire/$name.json")).readText()

internal fun testSession(origin: String): Session = Session(
    "account", wire.decodeFromString<AuthResult>(fixture("auth")).user.id, origin, "old-access", "old-refresh",
)

internal class TestSessionStore : SessionStore {
    private var saved: Session? = null
    override suspend fun read() = saved
    override suspend fun write(session: Session?) { saved = session }
}
