package xyz.merchedits.snezhok.nativeapp.data.repository

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.util.Log
import java.io.IOException
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.*
import kotlinx.serialization.json.decodeFromJsonElement
import xyz.merchedits.snezhok.nativeapp.data.model.*
import xyz.merchedits.snezhok.nativeapp.data.remote.*
import xyz.merchedits.snezhok.nativeapp.data.remote.SnezhokSocketClient.Signal
import xyz.merchedits.snezhok.nativeapp.notifications.MessageNotifier

enum class SyncStatus { Connecting, Online, Offline }

class SyncCoordinator(
    private val context: Context, private val api: SnezhokApi, private val chats: ChatRepository,
    scope: CoroutineScope,
) {
    private val connection = MutableStateFlow(SyncStatus.Connecting)
    val status = connection.asStateFlow()
    private val network = MutableStateFlow<Boolean?>(null)
    private val wake = MutableSharedFlow<Unit>(replay = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    private val typingState = MutableStateFlow<Map<String, Set<String>>>(emptyMap())
    val typing = typingState.asStateFlow()
    private val typingExpiry = mutableMapOf<Pair<String, String>, Job>()
    private val connectivity = context.getSystemService(ConnectivityManager::class.java)
    @Volatile private var socket: SnezhokSocketClient? = null
    @Volatile private var selectedStream: String? = null
    @Volatile private var joinedStream: String? = null
    @Volatile private var inboxTypingStreams = emptySet<String>()
    private var attemptedBootstrap: String? = null

    init {
        connectivity.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(available: Network) { network.value = true }
            override fun onLost(lost: Network) { network.value = connectivity.activeNetwork != null }
        })
        if (network.value == null) network.value = connectivity.activeNetwork != null
        scope.launch {
            combine(api.tokens.session, network) { session, online -> session to online }
                .collectLatest { (session, online) ->
                    if (session == null || online != true) {
                        connection.value = SyncStatus.Offline
                        return@collectLatest
                    }
                    lifecycle(session)
                }
        }
        scope.launch {
            combine(api.tokens.session.map { it?.id }.distinctUntilChanged(), network) { id, online ->
                id.takeIf { online == true }
            }.collectLatest { account ->
                if (account == null) return@collectLatest
                wake.onStart { emit(Unit) }.conflate().collect {
                    var retryDelay = 1_000L
                    while (currentCoroutineContext().isActive) {
                        try {
                            chats.flush(account)
                            break
                        } catch (failure: IOException) {
                            if (failure is ApiFailure && !failure.retryable) break
                            delay(retryDelay)
                            retryDelay = (retryDelay * 2).coerceAtMost(30_000)
                        }
                    }
                }
            }
        }
    }

    fun flush() { wake.tryEmit(Unit) }

    fun select(stream: String?) {
        if (stream == selectedStream) return
        selectedStream?.let { previous ->
            socket?.emit("typing:set", previous, "typing", false)
            if (previous !in inboxTypingStreams) socket?.emit("stream:leave", previous)
        }
        selectedStream = stream
        joinedStream = null
        if (stream != null) MessageNotifier.cancelStream(context, stream)
        joinSelected()
    }

    fun watchInboxTyping(streams: Set<String>) {
        val previous = inboxTypingStreams
        inboxTypingStreams = streams
        val current = socket ?: return
        for (stream in previous - streams) {
            if (stream != selectedStream) current.emit("stream:leave", stream)
        }
        for (stream in streams - previous) {
            if (stream != selectedStream) joinInbox(current, stream)
        }
    }

    private fun joinInbox(client: SnezhokSocketClient, stream: String) {
        client.join(stream) { accepted ->
            if (accepted && client === socket && stream != selectedStream && stream !in inboxTypingStreams) {
                client.emit("stream:leave", stream)
            }
        }
    }

    fun sendTyping(stream: String, typing: Boolean) {
        if (stream == joinedStream) socket?.emit("typing:set", stream, "typing", typing)
    }

    fun read(stream: String, sequence: Long) { socket?.emit("read:set", stream, "sequence", sequence) }

    private fun joinSelected() {
        val current = socket ?: return
        val stream = selectedStream ?: return
        // Ack arrives on the Socket.IO event thread. No ack is required to emit
        // application reads, but typing waits until the membership is accepted.
        current.join(stream) { accepted ->
            if (accepted && current === socket) {
                if (selectedStream == stream) joinedStream = stream
                else if (stream !in inboxTypingStreams) current.emit("stream:leave", stream)
            }
        }
    }

    private suspend fun lifecycle(session: Session) {
        var backoff = 1_000L
        var pollingFirst = false
        while (currentCoroutineContext().isActive) {
            connection.value = SyncStatus.Connecting
            try {
                val checkpoint = chats.checkpoint(session.id)
                if (checkpoint?.bootstrapped != true) {
                    chats.bootstrap(session.id, resetCursor = false)
                    attemptedBootstrap = session.id
                } else if (attemptedBootstrap != session.id) {
                    try {
                        chats.bootstrap(session.id, resetCursor = false)
                        attemptedBootstrap = session.id
                    } catch (error: ApiFailure) {
                        if (error.status == 401) throw error
                        Log.w("SnezhokSync", "Startup snapshot unavailable")
                    }
                }
                if (connect(session, pollingFirst) && !pollingFirst) {
                    pollingFirst = true
                    continue
                }
                backoff = if (connection.value == SyncStatus.Online) 1_000 else backoff
            } catch (failure: IOException) {
                Log.w("SnezhokSync", "Connection interrupted (HTTP ${(failure as? ApiFailure)?.status ?: 0})")
            } catch (failure: kotlinx.serialization.SerializationException) {
                // Rebuild projections without advancing through an invalid event.
                Log.w("SnezhokSync", "Invalid realtime projection, requesting reconciliation")
                try {
                    chats.bootstrap(session.id, resetCursor = true)
                } catch (error: IOException) {
                    Log.w("SnezhokSync", "Reconciliation unavailable")
                }
            } catch (timeout: TimeoutCancellationException) {
                Log.w("SnezhokSync", "Realtime resume timed out")
            }
            connection.value = SyncStatus.Offline
            delay(backoff)
            backoff = (backoff * 2).coerceAtMost(30_000)
        }
    }

    private suspend fun connect(session: Session, pollingFirst: Boolean): Boolean = coroutineScope {
        val current = api.tokens.requireSession(session.id)
        val client = api.realtime(current, pollingFirst)
        socket = client
        var transportUnavailable = false
        val pending = mutableListOf<EventEnvelope>()
        var replaying = true
        var through = 0L
        var unconfirmed = 0
        var watchdog: Job? = launch {
            delay(25_000)
            client.close()
        }
        try {
            client.connect()
            for (signal in client.signals) {
                when (signal) {
                    Signal.Connected -> {
                        val local = chats.checkpoint(session.id)
                        through = local?.cursor ?: 0
                        client.resume(local?.confirmedCursor ?: 0)
                        joinSelected()
                        inboxTypingStreams.forEach { if (it != selectedStream) joinInbox(client, it) }
                    }
                    is Signal.Resumed -> {
                        if (!signal.accepted) {
                            client.close()
                            chats.bootstrap(session.id, resetCursor = true)
                            break
                        }
                        for (event in pending.sortedBy { it.cursor }) chats.reduce(session.id, event)
                        chats.confirm(session.id, through)
                        pending.clear()
                        replaying = false
                        unconfirmed = 0
                        watchdog?.cancel()
                        watchdog = null
                        connection.value = SyncStatus.Online
                        flush()
                    }
                    is Signal.Packet -> when (signal.name) {
                        "sync:event" -> {
                            val event = wire.decodeFromString<EventEnvelope>(signal.payload)
                            if (replaying) {
                                if (pending.size >= 12_000) throw ApiFailure(502, "REALTIME_BACKLOG")
                                pending.add(event)
                            } else {
                                chats.reduce(session.id, event)
                                if (event.name == "message:created") {
                                    runCatching {
                                        val msg = wire.decodeFromJsonElement<Message>(event.payload)
                                        if (msg.streamId != selectedStream && msg.sender.id != session.userId) {
                                            val cp = chats.checkpoint(session.id)
                                            val settings = cp?.settings?.let { parse<AppSettings>(it) }
                                            val conv = chats.conversationSnapshot(session.id, msg.streamId)
                                            MessageNotifier.notifyMessage(context, session.id, session.userId, msg, conv, settings)
                                        }
                                    }
                                }
                                unconfirmed++
                                if (unconfirmed >= 256) {
                                    val checkpoint = chats.checkpoint(session.id)
                                    if (checkpoint != null) {
                                        through = checkpoint.cursor
                                        replaying = true
                                        client.resume(checkpoint.confirmedCursor)
                                        watchdog = launch { delay(25_000); client.close() }
                                    }
                                }
                            }
                        }
                        "presence:updated" -> chats.recordPresence(session.id, wire.decodeFromString(signal.payload))
                        "typing:updated" -> updateTyping(wire.decodeFromString(signal.payload))
                    }
                    is Signal.ConnectionError -> {
                        if (signal.auth) api.renew(current)
                        else transportUnavailable = true
                        break
                    }
                    Signal.Disconnected -> break
                }
            }
        } finally {
            watchdog?.cancel()
            client.close()
            socket = null
            joinedStream = null
            typingExpiry.values.forEach { it.cancel() }
            typingExpiry.clear()
            typingState.value = emptyMap()
        }
        transportUnavailable
    }

    private fun CoroutineScope.updateTyping(event: TypingUpdate) {
        if (event.streamId != selectedStream && event.streamId !in inboxTypingStreams) return
        val key = event.streamId to event.userId
        typingExpiry.remove(key)?.cancel()
        fun publish(active: Boolean) {
            typingState.update { old ->
                val peers = old[event.streamId].orEmpty()
                val next = if (active) peers + event.userId else peers - event.userId
                if (next.isEmpty()) old - event.streamId else old + (event.streamId to next)
            }
        }
        publish(event.typing)
        if (event.typing) typingExpiry[key] = launch {
            delay(5_000)
            publish(false)
            typingExpiry.remove(key)
        }
    }
}
