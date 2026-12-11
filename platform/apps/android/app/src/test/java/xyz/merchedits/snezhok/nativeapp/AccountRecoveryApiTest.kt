package xyz.merchedits.snezhok.nativeapp

import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import xyz.merchedits.snezhok.nativeapp.data.remote.*

class AccountRecoveryApiTest {
    @Test fun passwordResetAndRecoveryCodeRequestsMatchApiContract() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setResponseCode(200).setBody("""{"delivery":"recovery","expiresInMinutes":15}"""))
            server.enqueue(MockResponse().setResponseCode(200).setBody("""{"success":true}"""))
            server.enqueue(MockResponse().setResponseCode(200).setBody("""{"codes":["AAAA-BBBB-CCCC","DDDD-EEEE-FFFF"]}"""))
            server.enqueue(MockResponse().setResponseCode(401).setBody("""{"code":"INVALID_PASSWORD","message":"Current password is incorrect."}"""))

            val store = TestSessionStore()
            val tokens = AuthTokenCoordinator(store)
            val origin = server.url("/").toString()
            val session = testSession(origin)
            tokens.replace(session)
            val api = SnezhokApi(tokens)

            withTimeout(5_000) {
                api.requestPasswordReset(origin, "alice")
                api.confirmPasswordReset(origin, "alice", "AAAA-BBBB-CCCC", "NewStrongPass123!")
                val codes = api.regenerateRecoveryCodes(session.id, "NewStrongPass123!")
                assertEquals(listOf("AAAA-BBBB-CCCC", "DDDD-EEEE-FFFF"), codes)
            }

            try {
                withTimeout(5_000) { api.changePassword(session.id, "wrong-password", "AnotherPass123!") }
                fail("Expected wrong password rejection")
            } catch (error: ApiFailure) {
                assertEquals(401, error.status)
            }

            assertEquals("/api/v1/auth/password-reset/request", server.takeRequest().path)
            assertEquals("/api/v1/auth/password-reset/confirm", server.takeRequest().path)
            assertEquals("/api/v1/auth/recovery-codes/regenerate", server.takeRequest().path)
            assertEquals("/api/v1/auth/change-password", server.takeRequest().path)
            assertEquals(4, server.requestCount)
            assertEquals(session, store.read())
        }
    }
}
