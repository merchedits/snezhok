package xyz.merchedits.snezhok.nativeapp.data.repository

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.room.withTransaction
import androidx.work.*
import java.io.File
import java.io.IOException
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import xyz.merchedits.snezhok.nativeapp.AppGraph
import xyz.merchedits.snezhok.nativeapp.SnezhokApp
import xyz.merchedits.snezhok.nativeapp.data.local.*
import xyz.merchedits.snezhok.nativeapp.data.model.*
import xyz.merchedits.snezhok.nativeapp.data.remote.*

class TransferRepository(
    private val context: Context, private val api: SnezhokApi, private val db: SnezhokDatabase,
    private val chats: ChatRepository, private val requestSend: () -> Unit,
) {
    private val dao = db.local()
    private val uploader = ChunkedUploader(api)
    private val directory = File(context.filesDir, "outgoing_media")
    private val work get() = WorkManager.getInstance(context)

    fun observe(account: String, stream: String) = dao.observeTransfers(account, stream)

    suspend fun restore(account: String) {
        dao.runnableTransfers(account).forEach { schedule(it.id) }
    }

    suspend fun enqueue(
        account: String, stream: String, draft: MediaDraft, text: String, reply: MessagePreview?, silent: Boolean,
        settings: AppSettings?, maxBytes: Long?,
    ) = enqueueBatch(account, stream, listOf(draft), text, reply, silent, settings, maxBytes)

    suspend fun enqueueSticker(account: String, stream: String, assetId: String, reply: MessagePreview?, maxBytes: Long?) =
        withContext(Dispatchers.IO) {
            require(assetId in setOf("wave", "laugh", "love", "surprised", "sleepy", "sad"))
            val file = File.createTempFile("sticker-", ".png", context.cacheDir)
            try {
                context.assets.open("stickers/$assetId.png").use { input -> file.outputStream().use { input.copyTo(it) } }
                val draft = MediaDraft(Uri.fromFile(file), "snezhok-sticker-$assetId.png", "image/png", "image", "standard")
                enqueueBatch(account, stream, listOf(draft), "", reply, false, null, maxBytes, quality = "original")
            } finally {
                file.delete()
            }
        }

    suspend fun enqueueBatch(
        account: String, stream: String, drafts: List<MediaDraft>, text: String, reply: MessagePreview?,
        silent: Boolean, settings: AppSettings?, maxBytes: Long?, quality: String = settings?.defaultUploadQuality ?: "auto",
    ) = withContext(Dispatchers.IO) {
        require(drafts.isNotEmpty())
        check(directory.isDirectory || directory.mkdirs() || directory.isDirectory)
        val ids = drafts.map { UUID.randomUUID().toString() }
        try {
            val batch = drafts.mapIndexed { index, draft ->
                val id = ids[index]
                val target = source(id)
                val (size, finalFilename, finalMime) = stageWithCompression(draft, target, quality, maxBytes ?: 2_147_483_648L)
                TransferRow(id, account, stream, finalFilename, finalMime, draft.kind, draft.purpose,
                    if (index == 0) text else "", if (index == 0) reply?.let { wire.encodeToString(it) } else null,
                    silent, quality, settings?.stripMediaLocation ?: true, size, System.currentTimeMillis())
            }
            api.tokens.requireSession(account)
            // Commit the entire batch before scheduling any worker. Restore can schedule surviving rows.
            withContext(NonCancellable) {
                db.withTransaction { batch.forEach { dao.insertTransfer(it) } }
                batch.forEach { schedule(it.id) }
            }
        } catch (error: Exception) {
            withContext(NonCancellable) { ids.forEach { if (dao.transfer(it) == null) source(it).delete() } }
            throw error
        }
    }

    suspend fun retry(account: String, id: String) {
        api.tokens.requireSession(account)
        val row = dao.transfer(id)?.takeIf { it.account == account } ?: return
        if (row.failure == null) return
        dao.transferFailure(id, null)
        schedule(id, ExistingWorkPolicy.REPLACE)
    }

    suspend fun cancel(account: String, id: String) {
        api.tokens.requireSession(account)
        val row = db.withTransaction {
            val current = dao.transfer(id)?.takeIf { it.account == account } ?: return@withTransaction null
            dao.removeTransfer(id)
            current
        } ?: return
        work.cancelUniqueWork(workName(id))
        withContext(Dispatchers.IO) { source(id).delete() }
        val upload = row.remote?.let { parse<UploadSession>(it) }
        if (upload != null) try {
            api.request(account, "uploads/${upload.id}", "DELETE")
        } catch (failure: IOException) {
            // The canceled local job cannot publish a message. Server expiry cleans an inaccessible upload.
            android.util.Log.w("SnezhokUpload", "Remote cancellation unavailable")
        }
    }

    suspend fun run(id: String, attempt: Int): Boolean {
        val row = dao.transfer(id) ?: return true
        if (row.failure != null) return true
        if (api.tokens.session.value?.id != row.account) return true
        val source = source(id)
        val remote = row.remote?.let { parse<UploadSession>(it) }
        val durableSession = remote?.takeIf { it.expiresAt > System.currentTimeMillis() }
        try {
            if (!source.isFile || source.length() != row.size) throw ApiFailure(400, "SOURCE_UNAVAILABLE")
            val attachment = uploader.transfer(row.account, source, row.filename, row.mime, row.kind, row.quality,
                row.stripLocation, row.purpose, durableSession, keepSession = true, onSession = {
                    dao.transferSession(id, wire.encodeToString(it))
                }, onProgress = { sent, _ -> dao.transferProgress(id, sent) })
            val sent = db.withTransaction {
                val current = dao.transfer(id)?.takeIf { it.account == row.account } ?: return@withTransaction false
                val kind = when {
                    current.purpose == "voice" -> "voice"
                    current.kind == "image" || current.kind == "video" -> "media"
                    else -> "file"
                }
                api.tokens.requireSession(row.account)
                chats.enqueue(row.account, row.stream, row.text, row.reply?.let { parse<MessagePreview>(it) },
                    attachment, kind, row.silent, clientId = row.id)
                dao.removeTransfer(id)
                true
            }
            if (sent) {
                withContext(Dispatchers.IO) { source.delete() }
                requestSend()
            }
            return true
        } catch (canceled: CancellationException) {
            throw canceled
        } catch (failure: IOException) {
            val error = failure as? ApiFailure
            if (error?.status == 401 && api.tokens.session.value?.id != row.account) return true
            if (durableSession != null && error?.status in listOf(404, 410)) {
                dao.transferSession(id, null)
                return false
            }
            if (attempt < 5 && (error == null || error.retryable)) return false
            dao.transferFailure(id, error?.code ?: "FILE_UNAVAILABLE")
            return true
        }
    }

    private suspend fun stageWithCompression(
        draft: MediaDraft,
        target: File,
        quality: String,
        maxBytes: Long,
    ): Triple<Long, String, String> {
        val rawSize = stage(draft, target, maxBytes)
        val shouldCompress = draft.kind == "image" &&
            quality != "original" &&
            !draft.filename.startsWith("snezhok-sticker-") &&
            draft.mime != "image/gif" &&
            rawSize > 180_000L
        if (!shouldCompress) return Triple(rawSize, draft.filename, draft.mime)

        val maxDim = when (quality) {
            "data-saver" -> 1280
            "high" -> 2560
            else -> 1920
        }
        val jpegQuality = when (quality) {
            "data-saver" -> 76
            "high" -> 90
            else -> 84
        }
        return runCatching {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(target.absolutePath, bounds)
            val w = bounds.outWidth
            val h = bounds.outHeight
            if (w <= 0 || h <= 0) return@runCatching Triple(rawSize, draft.filename, draft.mime)
            var sample = 1
            while ((w / sample) > maxDim * 2 || (h / sample) > maxDim * 2) sample *= 2
            val decoded = BitmapFactory.decodeFile(target.absolutePath, BitmapFactory.Options().apply { inSampleSize = sample })
                ?: return@runCatching Triple(rawSize, draft.filename, draft.mime)
            val largest = maxOf(decoded.width, decoded.height)
            val scaled = if (largest > maxDim) {
                val factor = maxDim.toFloat() / largest.toFloat()
                Bitmap.createScaledBitmap(
                    decoded,
                    (decoded.width * factor).toInt().coerceAtLeast(1),
                    (decoded.height * factor).toInt().coerceAtLeast(1),
                    true,
                ).also { if (it !== decoded) decoded.recycle() }
            } else decoded
            val temp = File(directory, "${target.name}.compressed")
            try {
                temp.outputStream().use { out ->
                    check(scaled.compress(Bitmap.CompressFormat.JPEG, jpegQuality, out))
                    out.fd.sync()
                }
                if (temp.length() in 1 until rawSize) {
                    check(temp.renameTo(target))
                    val nextName = draft.filename.substringBeforeLast('.', draft.filename) + ".jpg"
                    Triple(target.length(), nextName, "image/jpeg")
                } else {
                    temp.delete()
                    Triple(rawSize, draft.filename, draft.mime)
                }
            } finally {
                scaled.recycle()
                if (temp.exists()) temp.delete()
            }
        }.getOrElse { Triple(rawSize, draft.filename, draft.mime) }
    }

    private suspend fun stage(draft: MediaDraft, target: File, maxBytes: Long): Long {
        val input = if (draft.uri.scheme == "file") File(requireNotNull(draft.uri.path)).inputStream()
            else context.contentResolver.openInputStream(draft.uri) ?: throw IOException("Source not available")
        return input.use { source ->
            target.outputStream().use { output ->
                val buffer = ByteArray(64 * 1024)
                var copied = 0L
                while (true) {
                    currentCoroutineContext().ensureActive()
                    val read = source.read(buffer)
                    if (read < 0) break
                    copied += read
                    if (copied > maxBytes) throw ApiFailure(413, "FILE_TOO_LARGE")
                    output.write(buffer, 0, read)
                }
                if (copied == 0L) throw ApiFailure(400, "EMPTY_FILE")
                output.fd.sync()
                copied
            }
        }
    }

    private fun source(id: String) = File(directory, id)

    private fun schedule(id: String, policy: ExistingWorkPolicy = ExistingWorkPolicy.KEEP) {
        val request = OneTimeWorkRequestBuilder<AttachmentWorker>()
            .setInputData(workDataOf(TRANSFER_ID to id))
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.SECONDS).build()
        work.enqueueUniqueWork(workName(id), policy, request)
    }

    private fun workName(id: String) = "snezhok-attachment-$id"

    companion object { const val TRANSFER_ID = "transferId" }
}

class AttachmentWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val id = inputData.getString(TransferRepository.TRANSFER_ID) ?: return Result.failure()
        val graph: AppGraph = (applicationContext as SnezhokApp).graph
        val ready = combine(graph.restored, graph.restoreFailed) { restored, failed ->
            when { restored -> true; failed -> false; else -> null }
        }.first { it != null }
        if (ready != true) return Result.retry()
        return if (graph.transfers.run(id, runAttemptCount)) Result.success() else Result.retry()
    }
}
