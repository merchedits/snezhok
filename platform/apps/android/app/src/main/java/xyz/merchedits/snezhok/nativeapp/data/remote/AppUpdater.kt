package xyz.merchedits.snezhok.nativeapp.data.remote

import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import xyz.merchedits.snezhok.nativeapp.data.model.wire

@Serializable
data class AndroidReleaseManifest(
    val version: String,
    val versionCode: Int,
    val minimumVersionCode: Int = 1,
    val mandatory: Boolean = false,
    val bytes: Long,
    val sha256: String,
    val downloadUrl: String,
    val releaseNotes: List<String> = emptyList(),
)

/**
 * Resumable, SHA-256 verified in-app APK updater backed by Snezhok's release manifest endpoint.
 */
object AppUpdater {
    private val http = OkHttpClient.Builder()
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    suspend fun checkForUpdate(origin: String): AndroidReleaseManifest = withContext(Dispatchers.IO) {
        val base = origin.toHttpUrl()
        val prefix = base.encodedPath.trimEnd('/')
        val url = base.newBuilder().encodedPath("$prefix/api/v1/client/android/manifest").build()
        http.newCall(Request.Builder().url(url).build()).execute().use { res ->
            if (!res.isSuccessful) throw ApiFailure(res.code, "UPDATE_CHECK_FAILED")
            wire.decodeFromString<AndroidReleaseManifest>(res.body?.string().orEmpty())
        }
    }

    suspend fun downloadAndVerify(
        context: Context,
        origin: String,
        manifest: AndroidReleaseManifest,
        onProgress: (Float) -> Unit,
    ): File = withContext(Dispatchers.IO) {
        val dir = File(context.cacheDir, "updates").apply { mkdirs() }
        val target = File(dir, "snezhok-${manifest.version}.apk")
        val part = File(dir, "snezhok-${manifest.version}.apk.part")

        if (target.isFile && sha256(target).equals(manifest.sha256, ignoreCase = true)) {
            onProgress(1f)
            return@withContext target
        }

        val base = origin.toHttpUrl()
        val downloadUrl = if (manifest.downloadUrl.startsWith("http://") || manifest.downloadUrl.startsWith("https://")) {
            manifest.downloadUrl.toHttpUrl()
        } else {
            val basePath = base.encodedPath.trimEnd('/')
            val path = if (basePath.isNotEmpty() && !manifest.downloadUrl.startsWith(basePath)) {
                "$basePath${manifest.downloadUrl}"
            } else manifest.downloadUrl
            base.newBuilder().encodedPath(path).build()
        }
        require(downloadUrl.scheme == base.scheme && downloadUrl.host == base.host && downloadUrl.port == base.port) {
            "Off-origin APK download blocked"
        }

        var existing = if (part.isFile) part.length().coerceAtMost(manifest.bytes) else 0L
        val reqBuilder = Request.Builder().url(downloadUrl)
        if (existing > 0L) reqBuilder.header("Range", "bytes=$existing-")

        http.newCall(reqBuilder.build()).execute().use { res ->
            val append = res.code == 206 && existing > 0L
            if (!res.isSuccessful && res.code != 206) throw ApiFailure(res.code, "UPDATE_DOWNLOAD_FAILED")
            if (!append) existing = 0L
            val body = res.body ?: throw ApiFailure(502, "EMPTY_UPDATE_BODY")
            var written = existing
            FileOutputStream(part, append).use { out ->
                body.byteStream().use { input ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, n)
                        written += n
                        onProgress((written.toFloat() / manifest.bytes.coerceAtLeast(1L)).coerceIn(0f, 1f))
                    }
                    out.fd.sync()
                }
            }
        }

        val actual = sha256(part)
        if (!actual.equals(manifest.sha256, ignoreCase = true)) {
            part.delete()
            throw ApiFailure(502, "UPDATE_CHECKSUM_MISMATCH")
        }
        if (target.exists()) target.delete()
        check(part.renameTo(target))
        onProgress(1f)
        target
    }

    fun installApk(context: Context, apk: File) {
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", apk)
        val intent = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
    }

    private fun sha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                digest.update(buf, 0, n)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }
}
