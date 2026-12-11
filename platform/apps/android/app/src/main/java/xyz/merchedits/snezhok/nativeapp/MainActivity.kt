package xyz.merchedits.snezhok.nativeapp

import android.Manifest
import android.app.PictureInPictureParams
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.util.Rational
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.*
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.*
import androidx.compose.ui.Alignment
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import xyz.merchedits.snezhok.nativeapp.notifications.MessageNotifier
import xyz.merchedits.snezhok.nativeapp.calls.CallError
import xyz.merchedits.snezhok.nativeapp.calls.IncomingCall
import xyz.merchedits.snezhok.nativeapp.data.model.RuntimeCapabilities
import xyz.merchedits.snezhok.nativeapp.data.model.AppSettings
import xyz.merchedits.snezhok.nativeapp.data.model.ConversationSummary
import xyz.merchedits.snezhok.nativeapp.data.model.UserSummary
import xyz.merchedits.snezhok.nativeapp.data.repository.parse
import xyz.merchedits.snezhok.nativeapp.ui.i18n.*
import xyz.merchedits.snezhok.nativeapp.ui.screens.*
import xyz.merchedits.snezhok.nativeapp.ui.theme.*

class MainActivity : ComponentActivity() {
    val graph get() = (application as SnezhokApp).graph
    val pendingChat = MutableStateFlow<Pair<String, String>?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        handleIntent(intent)
        setContent { SnezhokRoot(graph, pendingChat) }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        val active = graph.calls.state.value.active
        val hasVideo = active != null && !active.minimized && (active.camera || active.peers.any { it.track != null || it.screenTrack != null })
        if (hasVideo) {
            runCatching {
                enterPictureInPictureMode(PictureInPictureParams.Builder().setAspectRatio(Rational(9, 16)).build())
            }
        }
    }

    private fun handleIntent(intent: Intent?) {
        when (intent?.action) {
            "call.open" -> graph.calls.minimize(false)
            "chat.open" -> {
                val stream = intent.getStringExtra(MessageNotifier.EXTRA_STREAM)
                val title = intent.getStringExtra(MessageNotifier.EXTRA_TITLE).orEmpty()
                if (!stream.isNullOrBlank()) pendingChat.value = stream to title
            }
        }
    }
}

@Composable
private fun SnezhokRoot(graph: AppGraph, pendingChat: MutableStateFlow<Pair<String, String>?>) {
    val restored by graph.restored.collectAsStateWithLifecycle()
    val restoreFailed by graph.restoreFailed.collectAsStateWithLifecycle()
    val identityFlow = remember(graph) { graph.tokens.session.map { it?.let { session -> session.id to session.userId } }.distinctUntilChanged() }
    val identity by identityFlow.collectAsStateWithLifecycle(initialValue = null)
    val current = identity
    if (current != null) {
        key(current.first) { SignedIn(graph, current.first, current.second, pendingChat) }
    } else {
        SnezhokTheme(null, null, null) {
            SystemBars()
            Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                when {
                    restoreFailed -> Column(Modifier.safeDrawingPadding().padding(20.dp)) {
                        StatusText(tr("Couldn’t open the saved session.", "Не удалось открыть сохранённый сеанс."))
                        TextButton(graph::restore) { Text(tr("Retry", "Повторить")) }
                    }
                    restored -> AuthScreen(graph)
                }
            }
        }
    }
}

private enum class Destination { Home, Chat, Info, Search }
private data class Route(val destination: Destination, val stream: String? = null) {
    val depth get() = when (destination) {
        Destination.Home -> 0
        Destination.Chat -> 1
        Destination.Info -> 2
        Destination.Search -> if (stream == null) 1 else 3
    }
}
private data class AccountUi(val user: String?, val settings: String?, val capabilities: String?, val ready: Boolean)
private data class IncomingStage(val call: IncomingCall, val name: String, val photo: String?)

@Composable
private fun SignedIn(graph: AppGraph, account: String, userId: String, pendingChat: MutableStateFlow<Pair<String, String>?>) {
    val accountFlow = remember(account) {
        graph.chats.account(account).map { row ->
            row?.let { AccountUi(it.user, it.settings, it.capabilities, it.bootstrapped) }
        }.distinctUntilChanged()
    }
    val projection by accountFlow.collectAsStateWithLifecycle(null)
    val me = remember(projection?.user) { projection?.user?.let { parse<UserSummary>(it) } }
    val settings = remember(projection?.settings) { projection?.settings?.let { parse<AppSettings>(it) } }
    val caps = remember(projection?.capabilities) { projection?.capabilities?.let { parse<RuntimeCapabilities>(it) } }
    val savedScreens = rememberSaveableStateHolder()
    var tab by rememberSaveable { mutableIntStateOf(0) }
    var stream by rememberSaveable { mutableStateOf<String?>(null) }
    var fallbackTitle by rememberSaveable { mutableStateOf("") }
    var info by rememberSaveable { mutableStateOf(false) }
    var search by rememberSaveable { mutableStateOf(false) }
    var searchQuery by rememberSaveable { mutableStateOf("") }
    var targetMessage by rememberSaveable { mutableStateOf<String?>(null) }
    var newChat by rememberSaveable { mutableStateOf(false) }
    val convFlow = remember(account) { graph.chats.conversations(account) }
    val conversations by convFlow.collectAsStateWithLifecycle(initialValue = emptyList())
    val connection by graph.sync.status.collectAsStateWithLifecycle()
    val stageFlow = remember(graph) {
        graph.calls.state.map { it.active?.minimized == false || it.incoming != null }.distinctUntilChanged()
    }
    val fullStage by stageFlow.collectAsStateWithLifecycle(false)
    val activity = LocalActivity.current as? MainActivity
    val notifications = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
    var askedNotifications by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(projection?.ready) {
        if (projection?.ready == true && Build.VERSION.SDK_INT >= 33 && !askedNotifications) {
            askedNotifications = true
            if (activity?.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED)
                notifications.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }
    DisposableEffect(fullStage) {
        if (Build.VERSION.SDK_INT >= 27) activity?.setShowWhenLocked(fullStage)
        onDispose { if (Build.VERSION.SDK_INT >= 27) activity?.setShowWhenLocked(false) }
    }

    val route = when {
        search -> Route(Destination.Search, stream)
        info && stream != null -> Route(Destination.Info, stream)
        stream != null -> Route(Destination.Chat, stream)
        else -> Route(Destination.Home)
    }
    val liveChat = route.stream.takeIf { route.destination == Destination.Chat && !fullStage }
    val incomingChat by pendingChat.collectAsStateWithLifecycle()
    LaunchedEffect(incomingChat) {
        val target = incomingChat ?: return@LaunchedEffect
        stream = target.first
        fallbackTitle = target.second
        search = false
        info = false
        newChat = false
        pendingChat.value = null
    }
    DisposableEffect(liveChat) {
        graph.sync.select(liveChat)
        onDispose { graph.sync.select(null) }
    }

    fun open(id: String, title: String, target: String? = null) {
        stream = id
        fallbackTitle = title
        search = false
        info = false
        newChat = false
        targetMessage = target
    }

    fun openSearch(query: String = "") {
        searchQuery = query
        search = true
    }

    fun back() {
        when {
            search -> search = false
            info -> info = false
            stream != null -> { stream = null; targetMessage = null }
            else -> tab = 0
        }
    }

    val reduced = settings?.reducedMotion == true
    CompositionLocalProvider(LocalEnglish provides (settings?.language == "en")) {
        SnezhokTheme(settings?.theme, settings?.fontScale, settings?.bubbleRadius, reduced) {
            SystemBars(fullStage)
            Surface(Modifier.fillMaxSize(), color = LocalLilac.current.page) {
                Box(Modifier.fillMaxSize()) {
                    BackHandler(!fullStage && (route.destination != Destination.Home || tab != 0), onBack = ::back)
                    Column(Modifier.fillMaxSize()) {
                        AnimatedContent(route, Modifier.weight(1f).fillMaxWidth(), transitionSpec = {
                            if (reduced) EnterTransition.None togetherWith ExitTransition.None
                            else {
                                val forward = targetState.depth >= initialState.depth
                                val enter = slideInHorizontally(tween(250)) { if (forward) it else -it / 4 } + fadeIn(tween(200))
                                val exit = slideOutHorizontally(tween(250)) { if (forward) -it / 4 else it } + fadeOut(tween(190))
                                (enter togetherWith exit).apply { targetContentZIndex = if (forward) 1f else -1f }
                            }
                        }, label = "Messenger navigation") { screen ->
                            val id = screen.stream
                            val current = conversations.firstOrNull { it.id == id }
                            val isActive = screen == route && !fullStage
                            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopStart) {
                                when (screen.destination) {
                                    Destination.Search -> SearchScreen(graph, account, id, searchQuery, ::back, ::open)
                                    Destination.Info -> if (id != null) ChatInfoScreen(graph, account, userId, id, current, fallbackTitle,
                                        connection, caps?.calls != false, ::back, { openSearch() })
                                    Destination.Chat -> if (id != null) savedScreens.SaveableStateProvider("chat/$id") {
                                        ChatScreen(graph, account, userId, id, current, fallbackTitle, conversations, settings,
                                            targetMessage.takeIf { isActive }, { targetMessage = null }, ::back, { openSearch() }, { info = true }, isActive)
                                    }
                                    Destination.Home -> savedScreens.SaveableStateProvider("home") {
                                        HomeScreen(graph, account, me, settings, conversations, projection?.ready == true, connection,
                                            tab, { tab = it }, { newChat = true }, ::openSearch, { chat, title -> open(chat, title) }, isActive)
                                    }
                                }
                            }
                        }
                        MinimizedCall(graph)
                    }
                    if (newChat && !fullStage) NewChatSheet(graph, account, userId, { newChat = false }) { open(it.id, it.title) }
                    FullscreenCalls(graph, account, conversations, reduced)
                }
            }
        }
    }
}

@Composable
private fun MinimizedCall(graph: AppGraph) {
    val flow = remember(graph) { graph.calls.state.map { it.active?.takeIf { call -> call.minimized } }.distinctUntilChanged() }
    val active by flow.collectAsStateWithLifecycle(null)
    active?.let { InCallBar(it, graph.calls) }
}

@Composable
private fun FullscreenCalls(graph: AppGraph, account: String, chats: List<ConversationSummary>, reduced: Boolean) {
    val calls by graph.calls.state.collectAsStateWithLifecycle()
    val active = calls.active?.takeUnless { it.minimized }
    val incoming = calls.incoming?.let { call ->
        val user = chats.firstOrNull { it.id == call.stream }?.participants?.firstOrNull { it.id == calls.incomingCallerId }
        IncomingStage(call, user?.displayName ?: calls.incomingCallerName ?: call.title, user?.avatarUrl)
    }
    BackHandler(active != null || incoming != null) {
        if (active != null) graph.calls.minimize(true)
    }
    AnimatedContent(active, transitionSpec = {
        if (reduced) EnterTransition.None togetherWith ExitTransition.None
        else (slideInVertically(tween(250)) { it / 3 } + fadeIn(tween(180))) togetherWith
            (slideOutVertically(tween(220)) { it / 4 } + fadeOut(tween(170)))
    }, contentKey = { it != null }, label = "Active call") { call ->
        if (call != null) CallScreen(graph.calls, call)
    }
    AnimatedContent(incoming, transitionSpec = {
        if (reduced) EnterTransition.None togetherWith ExitTransition.None
        else (slideInVertically(tween(245)) { it / 3 } + fadeIn(tween(180))) togetherWith
            (slideOutVertically(tween(210)) { it / 4 } + fadeOut(tween(160)))
    }, contentKey = { it?.call?.id }, label = "Incoming call") { ringing ->
        if (ringing != null) IncomingCallOverlay(graph, account, ringing.call, ringing.name, ringing.photo)
    }
    calls.error?.let { problem ->
        val message = when (problem) {
            CallError.Connection -> tr("The call disconnected. Try calling again.", "Звонок прервался. Попробуйте позвонить снова.")
            CallError.Microphone -> tr("Allow microphone access to use it in calls.", "Разрешите доступ к микрофону для звонков.")
            CallError.Camera -> tr("Couldn’t use the camera. Check camera access and try again.", "Камера недоступна. Проверьте разрешение и попробуйте снова.")
            CallError.Service -> tr("Open Снежок and start the call again.", "Откройте Снежок и начните звонок снова.")
            CallError.Decline -> tr("The server didn’t receive your decline.", "Не удалось отправить отклонение звонка.")
            CallError.End -> tr("You left the call. The server didn’t receive the hang-up.", "Вы вышли из звонка. Не удалось уведомить сервер.")
        }
        LilacSheet(tr("Call", "Звонок"), graph.calls::dismissError) {
            Text(message, Modifier.padding(horizontal = 8.dp, vertical = 4.dp))
            SheetAction(R.drawable.lilac_check, tr("OK", "ОК"), click = graph.calls::dismissError)
        }
    }
}

@Composable
private fun SystemBars(darkStage: Boolean = false) {
    val activity = LocalActivity.current as? MainActivity ?: return
    val dark = LocalDark.current || darkStage
    SideEffect {
        WindowCompat.getInsetsController(activity.window, activity.window.decorView).apply {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }
}
