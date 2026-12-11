package xyz.merchedits.snezhok.nativeapp

import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import xyz.merchedits.snezhok.nativeapp.data.remote.*

class AccountDeletionRequestTest {
    @Test fun wrongPasswordDoesNotReplayDeletionOrClearSession() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setResponseCode(401))
            val store = TestSessionStore()
            val tokens = AuthTokenCoordinator(store)
            val session = testSession(server.url("/").toString())
            tokens.replace(session)
            try {
                withTimeout(5_000) { SnezhokApi(tokens).deleteOwnAccount(session.id, "incorrect-password") }
                fail("Expected the server to reject the password")
            } catch (error: ApiFailure) {
                assertEquals(401, error.status)
            }
            val request = server.takeRequest()
            assertEquals("DELETE", request.method)
            assertEquals("/api/v1/users/me", request.path)
            assertEquals("""{"password":"incorrect-password","confirmation":"DELETE"}""", request.body.readUtf8())
            assertEquals(1, server.requestCount)
            assertEquals(session, store.read())
        }
    }
}
