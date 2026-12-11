package xyz.merchedits.snezhok.nativeapp.data.repository

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.core.content.FileProvider
import java.io.File
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import xyz.merchedits.snezhok.nativeapp.data.remote.SnezhokApi
import xyz.merchedits.snezhok.nativeapp.data.remote.ApiFailure
import xyz.merchedits.snezhok.nativeapp.data.remote.ChunkedUploader

data class MediaDraft(val uri: Uri, val filename: String, val mime: String, val kind: String, val purpose: String)

class MediaRepository(private val context: Context, private val api: SnezhokApi) {
    suspend fun inspect(uri: Uri): MediaDraft = withContext(Dispatchers.IO) {
        val resolver = context.contentResolver
        val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
            if (it.moveToFirst()) it.getString(0) else null
        }
        val mime = resolver.getType(uri) ?: when (name?.substringAfterLast('.')?.lowercase()) {
            null -> "application/octet-stream"
            else -> android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.').lowercase())
                ?: "application/octet-stream"
        }
        val kind = when (mime.substringBefore('/')) {
            "image" -> "image"
            "video" -> "video"
            "audio" -> "audio"
            else -> "document"
        }
        MediaDraft(uri, name ?: "attachment", mime, kind, "standard")
    }

    suspend fun uploadProfilePhoto(account: String, uri: Uri, maxBytes: Long?) = withContext(Dispatchers.IO) {
        val draft = inspect(uri)
        if (draft.kind != "image") throw ApiFailure(400, "INVALID_FILE")
        val file = File.createTempFile("profile-photo-", ".image", context.cacheDir)
        try {
            val input = context.contentResolver.openInputStream(uri) ?: throw IOException("Source not available")
            input.use { source -> file.outputStream().use { output ->
                val buffer = ByteArray(64 * 1024)
                var bytes = 0L
                while (true) {
                    currentCoroutineContext().ensureActive()
                    val length = source.read(buffer)
                    if (length < 0) break
                    bytes += length
                    if (bytes > (maxBytes ?: 25L * 1024 * 1024)) throw ApiFailure(413, "FILE_TOO_LARGE")
                    output.write(buffer, 0, length)
                }
                if (bytes == 0L) throw ApiFailure(400, "EMPTY_FILE")
            } }
            ChunkedUploader(api).upload(account, file, draft.filename, draft.mime, "image", "auto", true, "standard") { _, _ -> }
        } finally {
            file.delete()
        }
    }

    suspend fun download(account: String, url: String, filename: String): Uri = withContext(Dispatchers.IO) {
        val root = File(context.cacheDir, "downloads").apply { mkdirs() }
        val cutoff = System.currentTimeMillis() - 24 * 60 * 60 * 1000L
        root.listFiles()?.forEach { entry -> if (entry.lastModified() < cutoff) entry.deleteRecursively() }
        val dir = kotlin.io.path.createTempDirectory(root.toPath(), "file-").toFile()
        val cleanName = filename.substringAfterLast('/').substringAfterLast('\\').take(160)
            .takeUnless { it.isBlank() || it == "." || it == ".." } ?: "attachment"
        val target = File(dir, cleanName)
        try {
            api.download(account, url, target)
            FileProvider.getUriForFile(context, "${context.packageName}.files", target)
        } catch (failure: Exception) {
            dir.deleteRecursively()
            throw failure
        }
    }
}
