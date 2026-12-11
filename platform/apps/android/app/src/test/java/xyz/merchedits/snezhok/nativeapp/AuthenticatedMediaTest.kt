package xyz.merchedits.snezhok.nativeapp

import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.Request
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import xyz.merchedits.snezhok.nativeapp.data.remote.*

class AuthenticatedMediaTest {
    @Test fun authenticatesRangesAndStripsLocalSessionHeader() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setResponseCode(206).setHeader("Content-Range", "bytes 1-2/3").setBody("bc"))
            val tokens = AuthTokenCoordinator(TestSessionStore())
            tokens.replace(testSession(server.url("/").toString()))
            val api = SnezhokApi(tokens)
            val url = requireNotNull(api.mediaUrl("account", "/api/v1/files/photo?variant=thumb"))
            val request = Request.Builder().url(url).header("Range", "bytes=1-2")
                .header(MEDIA_SESSION_HEADER, "account").build()
            api.mediaClient.newCall(request).execute().use { assertEquals(206, it.code) }
            val received = server.takeRequest()
            assertEquals("/api/v1/files/photo?variant=thumb", received.path)
            assertEquals("Bearer old-access", received.getHeader("Authorization"))
            assertEquals("bytes=1-2", received.getHeader("Range"))
            assertNull(received.getHeader(MEDIA_SESSION_HEADER))
        }
    }

    @Test fun rejectsOffOriginMediaAndDoesNotFollowAuthenticatedRedirects() = runBlocking {
        MockWebServer().use { server ->
            MockWebServer().use { foreign ->
                val target = foreign.url("/api/v1/files/target").toString()
                server.enqueue(MockResponse().setResponseCode(302).setHeader("Location", target))
                val tokens = AuthTokenCoordinator(TestSessionStore())
                tokens.replace(testSession(server.url("/").toString()))
                val api = SnezhokApi(tokens)
                assertNull(api.mediaUrl("account", target))
                assertNull(api.mediaUrl("account", "/api/v1/auth/me"))
                val request = Request.Builder().url(requireNotNull(api.mediaUrl("account", "/api/v1/files/source")))
                    .header(MEDIA_SESSION_HEADER, "account").build()
                api.mediaClient.newCall(request).execute().use { assertEquals(302, it.code) }
                assertEquals(0, foreign.requestCount)
            }
        }
    }
    @Test fun socketHandshakeRejectsRedirectBeforeSendingCredentials() = runBlocking {
        MockWebServer().use { server ->
            MockWebServer().use { foreign ->
                server.enqueue(MockResponse().setResponseCode(302)
                    .setHeader("Location", foreign.url("/socket.io/").toString()))
                val tokens = AuthTokenCoordinator(TestSessionStore())
                val session = testSession(server.url("/").toString())
                tokens.replace(session)
                SnezhokApi(tokens).realtime(session, pollingFirst = false).use { socket ->
                    socket.connect()
                    val signal = withTimeout(5_000) { socket.signals.receive() }
                    assertEquals(SnezhokSocketClient.Signal.ConnectionError(auth = false), signal)
                    assertTrue(server.takeRequest().path.orEmpty().startsWith("/socket.io/"))
                    assertEquals(0, foreign.requestCount)
                }
            }
        }
    }

    @Test fun supportsSubpathOriginsForRestMediaAndSocketIo() = runBlocking {
        assertEquals("https://merchedits.xyz/chat", normalizeOrigin("https://merchedits.xyz/chat/"))
        assertEquals("https://chat.merchedits.xyz", normalizeOrigin("https://chat.merchedits.xyz/"))
        assertThrows(IllegalArgumentException::class.java) { normalizeOrigin("https://merchedits.xyz/chat/../admin") }
        assertThrows(IllegalArgumentException::class.java) { normalizeOrigin("http://merchedits.xyz/chat") }

        MockWebServer().use { server ->
            server.enqueue(MockResponse().setResponseCode(200).setBody("ok"))
            val subpathOrigin = server.url("/chat").toString()
            val tokens = AuthTokenCoordinator(TestSessionStore())
            val session = testSession(subpathOrigin)
            tokens.replace(session)
            val api = SnezhokApi(tokens)
            val media = requireNotNull(api.mediaUrl("account", "/api/v1/files/photo"))
            assertTrue(media.endsWith("/chat/api/v1/files/photo"))
            assertNull(api.mediaUrl("account", "/api/v1/auth/me"))
            val req = Request.Builder().url(media).header(MEDIA_SESSION_HEADER, "account").build()
            api.mediaClient.newCall(req).execute().use { assertEquals(200, it.code) }
            assertEquals("/chat/api/v1/files/photo", server.takeRequest().path)
        }
    }

    @Test fun decodesThumbHashBytesIntoValidRgbaGrid() {
        val raw = java.util.Base64.getDecoder().decode("1QcSHQRnh493V4dIh4eXh1h4kJUI")
        val (w, h, rgba) = xyz.merchedits.snezhok.nativeapp.ui.media.ThumbHashDecoder.toRgba(raw)
        assertTrue(w > 0 && h > 0)
        assertEquals(w * h * 4, rgba.size)
    }
}
