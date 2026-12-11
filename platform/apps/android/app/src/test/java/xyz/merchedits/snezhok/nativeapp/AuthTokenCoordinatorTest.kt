package xyz.merchedits.snezhok.nativeapp

import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.*
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.Dispatcher as ServerDispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.Assert.*
import org.junit.Test
import xyz.merchedits.snezhok.nativeapp.data.model.*
import xyz.merchedits.snezhok.nativeapp.data.remote.*

class AuthTokenCoordinatorTest {
    @Test fun concurrentUnauthorizedRequestsShareOneRefreshAndRetryWithNewToken() = runBlocking {
        MockWebServer().use { server ->
            val firstWave = CountDownLatch(8)
            val rotations = AtomicInteger()
            val rejected = AtomicInteger()
            val retried = AtomicInteger()
            server.dispatcher = object : ServerDispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    if (request.path == "/api/v1/auth/refresh") {
                        rotations.incrementAndGet()
                        assertEquals("""{"refreshToken":"old-refresh"}""", request.body.readUtf8())
                        return MockResponse().setBody(fixture("auth"))
                    }
                    return when (request.getHeader("Authorization")) {
                        "Bearer old-access" -> {
                            rejected.incrementAndGet()
                            firstWave.countDown()
                            check(firstWave.await(5, TimeUnit.SECONDS))
                            MockResponse().setResponseCode(401)
                        }
                        "Bearer test-access-token" -> {
                            retried.incrementAndGet()
                            MockResponse().setBody(fixture("bootstrap"))
                        }
                        else -> MockResponse().setResponseCode(403)
                    }
                }
            }
            server.start()
            val store = TestSessionStore()
            val tokens = AuthTokenCoordinator(store)
            tokens.replace(testSession(server.url("/").toString()))
            val client = OkHttpClient.Builder().dispatcher(Dispatcher().apply { maxRequestsPerHost = 12 }).build()
            val api = SnezhokApi(tokens, client)
            withTimeout(15_000) {
                (1..8).map { async { api.json<Bootstrap>("account", "bootstrap").eventCursor } }
                    .awaitAll().forEach { assertEquals(101L, it) }
            }
            assertEquals(8, rejected.get())
            assertEquals(1, rotations.get())
            assertEquals(8, retried.get())
            assertEquals("test-refresh-token", store.read()?.refreshToken)
        }
    }

    @Test fun authenticationSendsAndroidPlatformAndRegistrationEmail() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setBody(fixture("auth")))
            server.enqueue(MockResponse().setBody(fixture("auth")))
            val api = SnezhokApi(AuthTokenCoordinator(TestSessionStore()))
            val origin = server.url("/").toString()
            api.authenticate(origin, "alina", "a-test-password", "Android", null)
            api.authenticate(origin, "alina", "a-test-password", "Android", "alina@example.com")
            val signIn = server.takeRequest()
            val create = server.takeRequest()
            assertEquals("/api/v1/auth/login", signIn.path)
            assertEquals("/api/v1/auth/register", create.path)
            assertTrue(signIn.body.readUtf8().contains("\"platform\":\"android\""))
            assertTrue(create.body.readUtf8().contains("\"email\":\"alina@example.com\""))
        }
    }

    @Test fun expiredRotationClearsSavedSession() = runBlocking {
        val store = TestSessionStore()
        val tokens = AuthTokenCoordinator(store)
        val session = testSession(DEFAULT_ORIGIN)
        tokens.replace(session)
        try {
            tokens.refresh(session) { throw ApiFailure(401, "UNAUTHORIZED") }
            fail("Refresh should fail")
        } catch (error: ApiFailure) {
            assertEquals(401, error.status)
        }
        assertNull(tokens.session.value)
        assertNull(store.read())
    }
}
