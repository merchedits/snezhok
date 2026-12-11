package xyz.merchedits.snezhok.nativeapp.data.remote

import java.io.IOException
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.*
import okhttp3.*
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import xyz.merchedits.snezhok.nativeapp.data.model.*

private val jsonType = "application/json".toMediaType()
const val MEDIA_SESSION_HEADER = "X-Local-Media-Session"

class ApiFailure(val status: Int, val code: String, val requestId: String? = null) : IOException(code) {
    val retryable get() = status == 0 || status == 408 || status == 429 || status >= 500
}

class SnezhokApi(val tokens: AuthTokenCoordinator, client: OkHttpClient = OkHttpClient()) {
    private val http = client.newBuilder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .followRedirects(false).followSslRedirects(false)
        .retryOnConnectionFailure(false).build()
    private val socketHttp = http.newBuilder().readTimeout(0, TimeUnit.MILLISECONDS).build()

    // The media adapters use a separate dispatcher so refresh cannot wait for
    // a slot occupied by a media request that is itself waiting for refresh.
    val mediaClient: OkHttpClient = http.newBuilder().dispatcher(Dispatcher()).addInterceptor { chain ->
        val original = chain.request()
        val id = original.header(MEDIA_SESSION_HEADER) ?: throw ApiFailure(401, "SESSION_CHANGED")
        val current = tokens.requireSession(id)
        val uri = current.origin.toHttpUrl()
        val filesPrefix = "${uri.encodedPath.trimEnd('/')}/api/v1/files/"
        if (original.url.scheme != uri.scheme || original.url.host != uri.host || original.url.port != uri.port ||
            !original.url.encodedPath.startsWith(filesPrefix)) throw ApiFailure(400, "INVALID_MEDIA_URL")
        val request = original.newBuilder().removeHeader(MEDIA_SESSION_HEADER).build()
        val response = chain.proceed(request.bearer(current))
        if (response.code != 401) return@addInterceptor response
        response.close()
        val renewed = kotlinx.coroutines.runBlocking { renew(current) }
        chain.proceed(request.bearer(renewed))
    }.build()

    fun realtime(session: Session, pollingFirst: Boolean) =
        SnezhokSocketClient(session, socketHttp, pollingFirst)

    fun mediaUrl(id: String, url: String): String? {
        val origin = tokens.session.value?.takeIf { it.id == id }?.origin?.toHttpUrl() ?: return null
        val basePath = origin.encodedPath.trimEnd('/')
        val filesPrefix = "$basePath/api/v1/files/"
        val adjusted = if (basePath.isNotEmpty() && url.startsWith("/api/v1/files/")) "$basePath$url" else url
        return origin.resolve(adjusted)?.takeIf {
            it.scheme == origin.scheme && it.host == origin.host && it.port == origin.port &&
                it.username.isEmpty() && it.password.isEmpty() && it.encodedPath.startsWith(filesPrefix)
        }?.toString()
    }

    suspend fun authenticate(origin: String, username: String, password: String, device: String, email: String?): AuthResult {
        val url = endpoint(origin, if (email == null) "auth/login" else "auth/register")
        val payload = obj {
            put("username", username)
            put("password", password)
            put("deviceName", device)
            put("platform", "android")
            email?.let { put("email", it) }
        }
        return decode(exchange(request(url, "POST", payload), null))
    }

    suspend fun requestPasswordReset(origin: String, identifier: String) {
        val url = endpoint(origin, "auth/password-reset/request")
        exchange(request(url, "POST", obj { put("identifier", identifier) }), null)
    }

    suspend fun confirmPasswordReset(origin: String, identifier: String, code: String, newPassword: String) {
        val url = endpoint(origin, "auth/password-reset/confirm")
        exchange(request(url, "POST", obj {
            put("identifier", identifier)
            put("code", code)
            put("newPassword", newPassword)
        }), null)
    }

    suspend fun renew(session: Session): Session = tokens.refresh(session) {
        val body = obj { put("refreshToken", it.refreshToken) }
        decode(exchange(request(endpoint(it.origin, "auth/refresh"), "POST", body), null))
    }

    suspend fun request(
        account: String, path: String, method: String = "GET", body: JsonElement? = null,
        query: Map<String, String?> = emptyMap(),
    ): String {
        val session = tokens.requireSession(account)
        val url = endpoint(session.origin, path).newBuilder().apply {
            query.forEach { (key, value) -> if (value != null) addQueryParameter(key, value) }
        }.build()
        return authorized(session, request(url, method, body)) { it.body?.string().orEmpty() }
    }

    suspend inline fun <reified T> json(
        account: String, path: String, method: String = "GET", body: JsonElement? = null,
        query: Map<String, String?> = emptyMap(),
    ): T = decode(request(account, path, method, body, query))

    suspend fun deleteOwnAccount(account: String, password: String) {
        val session = tokens.requireSession(account)
        val body = obj { put("password", password); put("confirmation", "DELETE") }
        val deletion = request(endpoint(session.origin, "users/me"), "DELETE", body).bearer(session)
        // An incorrect password returns 401 as well. Never replay this destructive request.
        consume(perform(deletion), session.id) { Unit }
    }

    suspend fun changePassword(account: String, currentPassword: String, newPassword: String) {
        val session = tokens.requireSession(account)
        val body = obj { put("currentPassword", currentPassword); put("newPassword", newPassword) }
        val req = request(endpoint(session.origin, "auth/change-password"), "POST", body).bearer(session)
        consume(perform(req), session.id) { Unit }
    }

    suspend fun regenerateRecoveryCodes(account: String, password: String): List<String> {
        val session = tokens.requireSession(account)
        val body = obj { put("password", password) }
        val req = request(endpoint(session.origin, "auth/recovery-codes/regenerate"), "POST", body).bearer(session)
        val raw = consume(perform(req), session.id) { it.body?.string().orEmpty() }
        val envelope = wire.parseToJsonElement(raw).jsonObject["codes"]?.jsonArray.orEmpty()
        return envelope.mapNotNull { it.jsonPrimitive.contentOrNull }
    }

    suspend fun chunk(account: String, uploadId: String, offset: Long, bytes: ByteArray): Long {
        val session = tokens.requireSession(account)
        val request = Request.Builder().url(endpoint(session.origin, "uploads/$uploadId/chunk"))
            .header("upload-offset", offset.toString())
            .patch(bytes.toRequestBody("application/offset+octet-stream".toMediaType())).build()
        return authorized(session, request, ::offsetHeader)
    }

    suspend fun uploadOffset(account: String, uploadId: String): Long {
        val session = tokens.requireSession(account)
        val request = Request.Builder().url(endpoint(session.origin, "uploads/$uploadId")).head().build()
        return authorized(session, request, ::offsetHeader)
    }

    suspend fun download(account: String, relativeUrl: String, file: java.io.File) {
        val url = mediaUrl(account, relativeUrl) ?: throw ApiFailure(400, "INVALID_MEDIA_URL")
        val session = tokens.requireSession(account)
        authorized(session, Request.Builder().url(url).build()) { response ->
            file.outputStream().use { output ->
                (response.body ?: throw ApiFailure(502, "EMPTY_FILE")).byteStream().use { it.copyTo(output) }
            }
        }
    }

    suspend fun registerPushDevice(
        account: String,
        token: String,
        installationId: String,
        appVersion: String,
        provider: String = "fcm",
    ) {
        request(account, "notifications/devices", "POST", obj {
            put("token", token)
            put("installationId", installationId)
            put("appVersion", appVersion)
            put("platform", "android")
            put("provider", provider)
        })
    }

    private fun offsetHeader(response: Response): Long =
        response.header("upload-offset")?.toLongOrNull() ?: throw ApiFailure(502, "INVALID_UPLOAD_OFFSET")

    private suspend fun <T> authorized(session: Session, request: Request, consume: (Response) -> T): T {
        val first = perform(request.bearer(session))
        if (first.code != 401) return consume(first, session.id, consume)
        first.close()
        return consume(perform(request.bearer(renew(session))), session.id, consume)
    }

    private suspend fun exchange(request: Request, id: String?): String =
        consume(perform(request), id) { it.body?.string().orEmpty() }

    private suspend fun <T> consume(response: Response, account: String?, block: (Response) -> T): T =
        withContext(Dispatchers.IO) {
            response.use {
                if (!response.isSuccessful) {
                    val raw = response.peekBody(4096).string()
                    val failure = runCatching { wire.decodeFromString<HttpErrorBody>(raw) }.getOrNull()
                    throw ApiFailure(response.code, failure?.code ?: "HTTP_${response.code}", response.header("x-request-id"))
                }
                val result = block(response)
                account?.let(tokens::requireSession)
                result
            }
        }

    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    private suspend fun perform(request: Request): Response = suspendCancellableCoroutine { continuation ->
        val call = http.newCall(request)
        continuation.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) = continuation.resumeWithException(ApiFailure(0, "NETWORK"))
            override fun onResponse(call: Call, response: Response) {
                continuation.resume(response) { _, resource, _ -> resource.close() }
            }
        })
    }

    private fun request(url: HttpUrl, method: String, body: JsonElement?): Request =
        Request.Builder().url(url).header("X-Request-ID", UUID.randomUUID().toString())
            .method(method, when {
                body != null -> body.toString().toRequestBody(jsonType)
                method in setOf("POST", "PUT", "PATCH") -> "{}".toRequestBody(jsonType)
                else -> null
            }).build()

    private fun endpoint(origin: String, path: String): HttpUrl {
        val base = origin.toHttpUrl()
        val prefix = base.encodedPath.trimEnd('/')
        val cleanPath = path.trimStart('/')
        return base.newBuilder().encodedPath("$prefix/api/v1/$cleanPath").build()
    }

    private fun Request.bearer(session: Session) = newBuilder().header("Authorization", "Bearer ${session.accessToken}").build()
}

fun normalizeOrigin(input: String): String {
    val trimmed = input.trim().trimEnd('/')
    require(trimmed.isNotEmpty() && !trimmed.split('/').any { it == ".." })
    val url = trimmed.toHttpUrlOrNull()
    require(url != null && url.isHttps && url.username.isEmpty() && url.password.isEmpty() &&
        url.query == null && url.fragment == null)
    val basePath = url.encodedPath.trimEnd('/')
    return if (basePath.isEmpty() || basePath == "/") {
        url.newBuilder().encodedPath("/").build().toString().removeSuffix("/")
    } else {
        url.newBuilder().encodedPath(basePath).build().toString().removeSuffix("/")
    }
}

fun obj(builder: JsonObjectBuilder.() -> Unit) = buildJsonObject(builder)

inline fun <reified T> decode(raw: String): T = try {
    wire.decodeFromString<T>(raw)
} catch (error: SerializationException) {
    throw ApiFailure(502, "INVALID_RESPONSE")
}
