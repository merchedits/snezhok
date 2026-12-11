package xyz.merchedits.snezhok.nativeapp.data.repository

import java.util.UUID
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import xyz.merchedits.snezhok.nativeapp.data.local.AccountState
import xyz.merchedits.snezhok.nativeapp.data.local.SnezhokDatabase
import xyz.merchedits.snezhok.nativeapp.data.model.*
import xyz.merchedits.snezhok.nativeapp.data.remote.*

class AuthRepository(
    private val api: SnezhokApi,
    private val db: SnezhokDatabase,
    private val onLogoutWipe: suspend (String) -> Unit = {},
) {
    suspend fun login(origin: String, username: String, password: String, device: String, email: String?) {
        val normalized = normalizeOrigin(origin)
        val auth = api.authenticate(normalized, username.trim(), password, device.take(80), email?.trim())
        val id = UUID.randomUUID().toString()
        db.local().save(AccountState(id, wire.encodeToString(auth.user)))
        api.tokens.replace(Session(id, auth.user.id, normalized, auth.accessToken, auth.refreshToken))
    }

    suspend fun logout(account: String, localOnly: Boolean = false) {
        if (!localOnly) api.request(account, "auth/logout", "POST")
        api.tokens.requireSession(account)
        withContext(NonCancellable) {
            runCatching { onLogoutWipe(account) }
            runCatching { db.local().purgeAccount(account) }
            api.tokens.replace(null)
        }
    }

    suspend fun deleteAccount(account: String, password: String) {
        me(account) // Confirm the current credentials, allowing the shared transport to refresh if needed.
        withContext(NonCancellable) {
            api.deleteOwnAccount(account, password)
            logout(account, localOnly = true)
        }
    }

    suspend fun changePassword(account: String, currentPassword: String, newPassword: String) {
        me(account) // Refresh expired access token before verifying current password.
        api.changePassword(account, currentPassword, newPassword)
    }

    suspend fun regenerateRecoveryCodes(account: String, password: String): List<String> {
        me(account) // Refresh expired access token before verifying current password.
        return api.regenerateRecoveryCodes(account, password)
    }

    suspend fun me(account: String) = api.json<AuthenticatedUserResult>(account, "auth/me").user

    suspend fun sessions(account: String) = api.json<SessionsResult>(account, "auth/sessions").sessions
    suspend fun revoke(account: String, id: String, current: Boolean) {
        api.request(account, "auth/sessions/$id", "DELETE")
        if (current) logout(account, localOnly = true)
    }
    suspend fun revokeOthers(account: String) { api.request(account, "auth/sessions/revoke-others", "POST") }
}
