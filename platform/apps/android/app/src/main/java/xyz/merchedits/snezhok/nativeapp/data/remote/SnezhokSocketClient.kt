package xyz.merchedits.snezhok.nativeapp.data.remote

import io.socket.client.Ack
import io.socket.client.IO
import io.socket.client.Socket
import java.net.URI
import kotlinx.coroutines.channels.Channel
import okhttp3.OkHttpClient
import org.json.JSONObject

@Suppress("UNCHECKED_CAST")
internal fun socketAuthentication(token: String): Map<String, String> =
    mapOf("token" to token, "eventEnvelopeVersion" to 1) as Map<String, String>

class SnezhokSocketClient(session: Session, transport: OkHttpClient, pollingFirst: Boolean) : AutoCloseable {
    sealed interface Signal {
        data object Connected : Signal
        data object Disconnected : Signal
        data class ConnectionError(val auth: Boolean) : Signal
        data class Resumed(val accepted: Boolean) : Signal
        data class Packet(val name: String, val payload: String) : Signal
    }

    val signals = Channel<Signal>(12_000)
    private val socket = run {
        val parsed = URI(session.origin)
        val basePath = parsed.rawPath.orEmpty().trimEnd('/')
        val hostUri = URI(parsed.scheme, parsed.rawAuthority, "/", null, null)
        IO.socket(hostUri, IO.Options().apply {
            path = "$basePath/socket.io"
            transports = if (pollingFirst) arrayOf("polling", "websocket") else arrayOf("websocket", "polling")
            callFactory = transport
            webSocketFactory = transport
            forceNew = true
            reconnection = false
            auth = socketAuthentication(session.accessToken)
            timeout = 15_000
        })
    }

    init {
        socket.on(Socket.EVENT_CONNECT) { deliver(Signal.Connected) }
        socket.on(Socket.EVENT_DISCONNECT) { deliver(Signal.Disconnected) }
        socket.on(Socket.EVENT_CONNECT_ERROR) { args ->
            val error = args.firstOrNull() as? JSONObject
            deliver(Signal.ConnectionError(error?.optString("message") == "Authentication required"))
        }
        for (name in listOf("sync:event", "typing:updated", "presence:updated")) {
            socket.on(name) { args -> deliver(Signal.Packet(name, args.firstOrNull().toString())) }
        }
    }

    private fun deliver(signal: Signal) {
        if (signals.trySend(signal).isFailure) signals.close()
    }

    fun connect() { socket.connect() }
    fun resume(cursor: Long) {
        socket.emit("sync:resume", JSONObject().put("cursor", cursor), Ack { args ->
            deliver(Signal.Resumed(args.firstOrNull() == true))
        })
    }

    fun join(stream: String, done: (Boolean) -> Unit) {
        if (!socket.connected()) return done(false)
        socket.emit("stream:join", JSONObject().put("streamId", stream), Ack { args ->
            done(args.firstOrNull() == true)
        })
    }

    fun emit(event: String, stream: String, field: String? = null, value: Any? = null) {
        if (!socket.connected()) return
        val data = JSONObject().put("streamId", stream)
        if (field != null) data.put(field, value)
        socket.emit(event, data)
    }

    override fun close() {
        socket.off()
        socket.disconnect()
        signals.close()
    }
}
