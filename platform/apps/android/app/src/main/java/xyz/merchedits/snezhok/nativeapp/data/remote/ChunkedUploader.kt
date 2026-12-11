package xyz.merchedits.snezhok.nativeapp.data.remote

import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.put
import xyz.merchedits.snezhok.nativeapp.data.model.*

class ChunkedUploader(private val api: SnezhokApi) {
    suspend fun upload(
        account: String, file: File, filename: String, mime: String, kind: String,
        quality: String, stripLocation: Boolean, purpose: String,
        onProgress: (Long, Long) -> Unit,
    ): Attachment = transfer(account, file, filename, mime, kind, quality, stripLocation, purpose,
        resume = null, keepSession = false, onSession = {}, onProgress = { sent, total -> onProgress(sent, total) })

    suspend fun transfer(
        account: String, file: File, filename: String, mime: String, kind: String,
        quality: String, stripLocation: Boolean, purpose: String, resume: UploadSession?, keepSession: Boolean,
        onSession: suspend (UploadSession) -> Unit, onProgress: suspend (Long, Long) -> Unit,
    ): Attachment = withContext(Dispatchers.IO) {
        val size = file.length()
        require(size > 0)
        val init = if (resume == null) api.json<UploadInit>(account, "uploads/init", "POST", obj {
            put("filename", filename)
            put("mimeType", mime)
            put("bytes", size)
            put("kind", kind)
            put("quality", quality)
            put("stripLocation", stripLocation)
            put("purpose", purpose)
        }) else UploadInit(resume.id, resume)
        val upload = init.upload
        try {
            if (upload.id != init.uploadId || upload.offset !in 0..size || upload.chunkBytes !in 1..16_777_216)
                throw ApiFailure(502, "INVALID_UPLOAD_SESSION")
            if (resume == null) onSession(upload)
            var offset = if (resume == null) upload.offset else api.uploadOffset(account, upload.id)
            if (offset !in 0..size) throw ApiFailure(502, "INVALID_UPLOAD_OFFSET")
            onProgress(offset, size)
            RandomAccessFile(file, "r").use { input ->
                while (offset < size) {
                    input.seek(offset)
                    val bytes = ByteArray(minOf(upload.chunkBytes.toLong(), size - offset).toInt())
                    input.readFully(bytes)
                    val expected = offset + bytes.size
                    val received = try {
                        api.chunk(account, upload.id, offset, bytes)
                    } catch (failure: ApiFailure) {
                        if (!failure.retryable && failure.status != 409) throw failure
                        // Recover an ambiguous chunk commit via the server's current offset.
                        when (api.uploadOffset(account, upload.id)) {
                            expected -> expected
                            offset -> api.chunk(account, upload.id, offset, bytes)
                            else -> throw ApiFailure(502, "INVALID_UPLOAD_OFFSET")
                        }
                    }
                    if (received != expected) throw ApiFailure(502, "INVALID_UPLOAD_OFFSET")
                    offset = received
                    onProgress(offset, size)
                }
            }
            api.json<AttachmentResult>(account, "uploads/${upload.id}/complete", "POST").attachment
        } catch (failure: Exception) {
            if (!keepSession) withContext(NonCancellable) {
                withTimeoutOrNull(3_000) {
                    try {
                        api.request(account, "uploads/${upload.id}", "DELETE")
                    } catch (_: IOException) {
                        // The original failure is surfaced. Expiry bounds an unreachable cleanup.
                    }
                }
            }
            throw failure
        }
    }
}
