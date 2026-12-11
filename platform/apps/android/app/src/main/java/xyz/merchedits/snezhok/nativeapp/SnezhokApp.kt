package xyz.merchedits.snezhok.nativeapp

import android.app.Application
import android.app.NotificationManager
import android.util.Log
import androidx.room.Room
import androidx.work.WorkManager
import coil3.ImageLoader
import coil3.SingletonImageLoader
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import java.io.File
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import xyz.merchedits.snezhok.nativeapp.calls.CallController
import xyz.merchedits.snezhok.nativeapp.data.local.*
import xyz.merchedits.snezhok.nativeapp.data.model.AppSettings
import xyz.merchedits.snezhok.nativeapp.data.remote.*
import xyz.merchedits.snezhok.nativeapp.data.repository.*

class SnezhokApp : Application(), SingletonImageLoader.Factory {
    val graph by lazy { AppGraph(this) }

    override fun onCreate() {
        super.onCreate()
        graph.start()
    }

    override fun newImageLoader(context: android.content.Context): ImageLoader =
        ImageLoader.Builder(context)
            .components { add(OkHttpNetworkFetcherFactory(callFactory = { graph.api.mediaClient })) }
            .build()
}

class AppGraph(app: Application) {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    val tokens = AuthTokenCoordinator(SessionPreferences(app))
    val api = SnezhokApi(tokens)
    private val db = Room.databaseBuilder(app, SnezhokDatabase::class.java, "snezhok.db").build()
    val auth = AuthRepository(api, db) { account ->
        withContext(Dispatchers.IO) {
            val work = WorkManager.getInstance(app)
            runCatching {
                db.local().transferIds(account).forEach { id ->
                    work.cancelUniqueWork("snezhok-attachment-$id")
                    File(File(app.filesDir, "outgoing_media"), id).delete()
                }
            }
            runCatching { File(app.filesDir, "outgoing_media").listFiles()?.forEach { it.delete() } }
            runCatching {
                val loader = SingletonImageLoader.get(app)
                loader.memoryCache?.clear()
                loader.diskCache?.clear()
            }
            runCatching { app.getSystemService(NotificationManager::class.java)?.cancelAll() }
        }
    }
    val chats = ChatRepository(api, db)
    val sync = SyncCoordinator(app, api, chats, scope)
    val calls = CallController(app, api, chats, scope)
    val media = MediaRepository(app, api)
    val transfers = TransferRepository(app, api, db, chats, sync::flush)
    val restored = MutableStateFlow(false)
    val restoreFailed = MutableStateFlow(false)
    val english = MutableStateFlow(false)

    @OptIn(ExperimentalCoroutinesApi::class)
    fun start() {
        scope.launch {
            tokens.session.map { it?.id }.distinctUntilChanged().flatMapLatest { id ->
                if (id == null) flowOf(null) else chats.account(id).map { it?.settings?.let { raw -> parse<AppSettings>(raw) } }
            }.collect { english.value = it?.language == "en" }
        }
        scope.launch {
            tokens.session.map { it?.id }.distinctUntilChanged().filterNotNull().collect { transfers.restore(it) }
        }
        restore()
    }

    fun restore() {
        scope.launch {
            try {
                tokens.restore()
                restoreFailed.value = false
                restored.value = true
            } catch (failure: java.io.IOException) {
                Log.w("SnezhokSession", "Session store unavailable")
                restoreFailed.value = true
            }
        }
    }
}
