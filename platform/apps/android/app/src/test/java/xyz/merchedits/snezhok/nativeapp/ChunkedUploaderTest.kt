package xyz.merchedits.snezhok.nativeapp

import java.io.File
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import xyz.merchedits.snezhok.nativeapp.data.remote.*

class ChunkedUploaderTest {
    @Test fun sendsExactOffsetAndBytesAndFinalizesOnlyAfterAcknowledgedProgress() = runBlocking {
        scenario { server, api, file ->
            server.enqueue(init())
            server.enqueue(chunk(3))
            server.enqueue(chunk(6))
            server.enqueue(chunk(7))
            server.enqueue(complete())
            val progress = mutableListOf<Long>()
            val result = upload(api, file) { sent, _ -> progress += sent }
            assertEquals("image.jpg", result.filename)
            assertEquals(listOf(0L, 3L, 6L, 7L), progress)
            assertEquals("/api/v1/uploads/init", server.takeRequest().path)
            listOf("0" to "abc", "3" to "def", "6" to "g").forEach { (offset, bytes) ->
                val request = server.takeRequest()
                assertEquals("PATCH", request.method)
                assertEquals(offset, request.getHeader("upload-offset"))
                assertEquals("application/offset+octet-stream", request.getHeader("Content-Type"))
                assertEquals("Bearer old-access", request.getHeader("Authorization"))
                assertEquals(bytes, request.body.readUtf8())
            }
            assertEquals("/api/v1/uploads/upload/complete", server.takeRequest().path)
        }
    }

    @Test fun mismatchStopsUploadAndCancelsUnfinishedServerSession() = runBlocking {
        scenario { server, api, file ->
            server.enqueue(init())
            server.enqueue(chunk(5))
            server.enqueue(MockResponse().setBody("{}"))
            try {
                upload(api, file)
                fail("Expected an invalid offset")
            } catch (failure: ApiFailure) {
                assertEquals("INVALID_UPLOAD_OFFSET", failure.code)
            }
            assertEquals("POST", server.takeRequest().method)
            assertEquals("PATCH", server.takeRequest().method)
            val cleanup = server.takeRequest()
            assertEquals("DELETE", cleanup.method)
            assertEquals("/api/v1/uploads/upload", cleanup.path)
        }
    }

    @Test fun conflictWithCommittedChunkUsesHeadOffsetWithoutResendingBytes() = runBlocking {
        scenario { server, api, file ->
            server.enqueue(init())
            server.enqueue(MockResponse().setResponseCode(409))
            server.enqueue(chunk(3))
            server.enqueue(chunk(6))
            server.enqueue(chunk(7))
            server.enqueue(complete())
            upload(api, file)
            val requests = (1..6).map { server.takeRequest() }
            assertEquals(listOf("POST", "PATCH", "HEAD", "PATCH", "PATCH", "POST"), requests.map { it.method })
            assertEquals("3", requests[3].getHeader("upload-offset"))
        }
    }

    @Test fun persistedUploadResumesFromServerOffsetWithoutInitializingAgain() = runBlocking {
        scenario { server, api, file ->
            server.enqueue(chunk(6))
            server.enqueue(chunk(7))
            server.enqueue(complete())
            val offsets = mutableListOf<Long>()
            ChunkedUploader(api).transfer("account", file, "image.jpg", "image/jpeg", "image",
                "auto", true, "standard",
                xyz.merchedits.snezhok.nativeapp.data.model.UploadSession("upload", 0, 3, Long.MAX_VALUE, "dummy"),
                keepSession = true, onSession = { fail("Resumed upload should reuse the session") },
                onProgress = { sent, _ -> offsets += sent })
            assertEquals(listOf(6L, 7L), offsets)
            assertEquals("HEAD", server.takeRequest().method)
            val finalChunk = server.takeRequest()
            assertEquals("6", finalChunk.getHeader("upload-offset"))
            assertEquals("g", finalChunk.body.readUtf8())
            assertEquals("/api/v1/uploads/upload/complete", server.takeRequest().path)
        }
    }

    private suspend fun scenario(block: suspend (MockWebServer, SnezhokApi, File) -> Unit) {
        MockWebServer().use { server ->
            server.start()
            val tokens = AuthTokenCoordinator(TestSessionStore())
            tokens.replace(testSession(server.url("/").toString()))
            val file = kotlin.io.path.createTempFile("snezhok-upload").toFile()
            try {
                file.writeText("abcdefg")
                block(server, SnezhokApi(tokens), file)
            } finally {
                file.delete()
            }
        }
    }

    private suspend fun upload(api: SnezhokApi, file: File, progress: (Long, Long) -> Unit = { _, _ -> }) =
        ChunkedUploader(api).upload("account", file, "image.jpg", "image/jpeg", "image", "auto", true, "standard", progress)

    private fun init() = MockResponse().setResponseCode(201).setBody(
        """{"uploadId":"upload","upload":{"id":"upload","offset":0,"chunkBytes":3,"expiresAt":1760000000500,"capability":"dummy"}}""",
    )
    private fun chunk(offset: Long) = MockResponse().setResponseCode(204).setHeader("upload-offset", offset)
    private fun complete() = MockResponse().setBody(fixture("attachment"))
}
