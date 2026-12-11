package xyz.merchedits.snezhok.nativeapp.ui.screens

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.content.pm.PackageInfoCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive
import xyz.merchedits.snezhok.nativeapp.AppGraph
import xyz.merchedits.snezhok.nativeapp.R
import xyz.merchedits.snezhok.nativeapp.data.model.*
import xyz.merchedits.snezhok.nativeapp.data.remote.AndroidReleaseManifest
import xyz.merchedits.snezhok.nativeapp.data.remote.AppUpdater
import xyz.merchedits.snezhok.nativeapp.data.remote.DEFAULT_ORIGIN
import xyz.merchedits.snezhok.nativeapp.data.repository.SyncStatus
import xyz.merchedits.snezhok.nativeapp.data.repository.parse
import xyz.merchedits.snezhok.nativeapp.ui.i18n.*
import xyz.merchedits.snezhok.nativeapp.ui.theme.*
import kotlin.math.roundToInt

private data class SettingChoice(val key: String, val title: String, val current: String, val values: Map<String, String>)

@Composable
fun SettingsScreen(graph: AppGraph, account: String, me: UserSummary?, settings: AppSettings?, sync: SyncStatus) {
    val actions = rememberActions()
    val photoActions = rememberActions()
    val colors = LocalLilac.current
    var profile by remember { mutableStateOf(false) }
    var devices by remember { mutableStateOf(false) }
    var changePassword by remember { mutableStateOf(false) }
    var recoveryCodes by remember { mutableStateOf(false) }
    var signOut by remember { mutableStateOf(false) }
    var delete by remember { mutableStateOf(false) }
    var licenses by remember { mutableStateOf(false) }
    var updateSheet by remember { mutableStateOf(false) }
    var updateManifest by remember { mutableStateOf<AndroidReleaseManifest?>(null) }
    var updateStatus by remember { mutableStateOf<String?>(null) }
    var updateProgress by remember { mutableFloatStateOf(0f) }
    var updateDownloading by remember { mutableStateOf(false) }
    var choices by remember { mutableStateOf<SettingChoice?>(null) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val capsFlow = remember(account) {
        graph.chats.account(account).map { it?.capabilities }.distinctUntilChanged().map { raw ->
            raw?.let { parse<RuntimeCapabilities>(it) }
        }
    }
    val caps by capsFlow.collectAsStateWithLifecycle(null)
    val online = sync == SyncStatus.Online
    val enabled = online && !actions.busy
    val photo = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null && caps?.uploads != false) photoActions.run {
            graph.chats.uploadProfilePhoto(account, graph.media, uri, caps?.maxUploadBytes)
        }
    }
    fun update(key: String, value: JsonPrimitive) = actions.run { graph.chats.updateSettings(account, key, value) }
    fun choice(key: String, title: String, current: String, values: Map<String, String>) {
        choices = SettingChoice(key, title, current, values)
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)) {
        if (me != null) Surface(shape = cardShape, color = colors.surface) {
            Column(Modifier.fillMaxWidth()) {
                Row(Modifier.fillMaxWidth().padding(14.dp), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    Box(Modifier.size(78.dp)) {
                        Avatar(graph, account, me.displayName, me.avatarUrl, 72, identity = me.id)
                        FilledIconButton({
                            photo.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                        }, Modifier.align(Alignment.BottomEnd).size(38.dp),
                            enabled = online && !photoActions.busy && caps?.uploads != false, shape = CircleShape) {
                            Glyph(R.drawable.lilac_camera, tr("Change profile photo", "Изменить фото профиля"))
                        }
                    }
                    Column(Modifier.weight(1f)) {
                        Text(me.displayName, style = MaterialTheme.typography.titleLarge)
                        Text("@${me.username}", color = colors.muted, style = MaterialTheme.typography.bodyMedium)
                    }
                    GlyphButton(R.drawable.lilac_edit, tr("Edit profile", "Изменить профиль"), enabled) { profile = true }
                }
                photoActions.error?.let { ErrorRow(it) }
                if (photoActions.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            }
        }
        actions.error?.let { ErrorRow(it) }
        if (actions.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        if (settings != null) {
            val themes = mapOf("system" to tr("System", "Как в системе"), "light" to tr("Light", "Светлая"), "dark" to tr("Dark", "Тёмная"))
            val languages = mapOf("ru" to "Русский", "en" to "English")
            val quality = mapOf("data-saver" to tr("Data saver", "Экономия трафика"), "auto" to tr("Auto", "Авто"),
                "high" to tr("High", "Высокое"), "original" to tr("Original", "Оригинал"))
            val noise = mapOf("off" to tr("Off", "Выкл."), "standard" to tr("Standard", "Обычное"), "high" to tr("High", "Сильное"))
            SettingsSection(tr("Appearance", "Оформление")) {
                val theme = tr("Theme", "Тема")
                val language = tr("Language", "Язык")
                SettingRow(theme, themes[settings.theme], enabled) { choice("theme", theme, settings.theme, themes) }
                SettingRow(language, languages[settings.language], enabled) { choice("language", language, settings.language, languages) }
                AppearanceSliders(settings, enabled, { update("fontScale", JsonPrimitive(it)) }, { update("bubbleRadius", JsonPrimitive(it)) })
                ToggleSetting(tr("Reduce motion", "Меньше анимации"), settings.reducedMotion, enabled) { update("reducedMotion", JsonPrimitive(it)) }
            }
            SettingsSection(tr("Notifications", "Уведомления")) {
                ToggleSetting(tr("Messages", "Сообщения"), settings.messageNotifications != false, enabled) { update("messageNotifications", JsonPrimitive(it)) }
                ToggleSetting(tr("Calls", "Звонки"), settings.callNotifications != false, enabled) { update("callNotifications", JsonPrimitive(it)) }
                ToggleSetting(tr("Preview messages", "Показывать текст сообщений"), settings.notificationPreviews != false, enabled) { update("notificationPreviews", JsonPrimitive(it)) }
                ToggleSetting(tr("Notification sound", "Звук уведомлений"), settings.notificationSound != false, enabled) { update("notificationSound", JsonPrimitive(it)) }
            }
            SettingsSection(tr("Privacy", "Конфиденциальность")) {
                ToggleSetting(tr("Send read receipts", "Отметки о прочтении"), settings.readReceipts, enabled) { update("readReceipts", JsonPrimitive(it)) }
                ToggleSetting(tr("Show last seen", "Показывать время последнего визита"), settings.showLastSeen, enabled) { update("showLastSeen", JsonPrimitive(it)) }
                ToggleSetting(tr("Remove location from media", "Удалять геоданные из медиа"), settings.stripMediaLocation, enabled) { update("stripMediaLocation", JsonPrimitive(it)) }
            }
            SettingsSection(tr("Media & calls", "Данные и звук")) {
                val upload = tr("Upload quality", "Качество загрузки")
                val suppression = tr("Noise suppression", "Шумоподавление")
                SettingRow(upload, quality[settings.defaultUploadQuality], enabled) { choice("defaultUploadQuality", upload, settings.defaultUploadQuality, quality) }
                SettingRow(suppression, noise[settings.noiseSuppression], enabled) { choice("noiseSuppression", suppression, settings.noiseSuppression, noise) }
                ToggleSetting(tr("Echo cancellation", "Подавление эха"), settings.echoCancellation, enabled) { update("echoCancellation", JsonPrimitive(it)) }
            }
        }
        SettingsSection(tr("Account", "Аккаунт")) {
            SettingRow(tr("Signed-in devices", "Активные сеансы"), null, enabled) { devices = true }
            SettingRow(tr("Change password", "Изменить пароль"), null, enabled) { changePassword = true }
            SettingRow(tr("Backup recovery codes", "Резервные коды восстановления"), null, enabled) { recoveryCodes = true }
            SettingRow(tr("Check for updates", "Проверить обновления"), null, online && !actions.busy) {
                updateSheet = true
                updateStatus = null
                updateManifest = null
                scope.launch {
                    val origin = graph.tokens.session.value?.origin ?: DEFAULT_ORIGIN
                    runCatching { AppUpdater.checkForUpdate(origin) }
                        .onSuccess { updateManifest = it }
                        .onFailure { updateStatus = "error" }
                }
            }
            SettingRow(tr("Open-source licenses", "Лицензии открытого ПО"), null, true) { licenses = true }
            SettingRow(tr("Sign out", "Выйти"), null, !actions.busy) { signOut = true }
            SettingRow(tr("Delete account", "Удалить аккаунт"), null, enabled, destructive = true) { delete = true }
        }
    }
    choices?.let { selection ->
        LilacSheet(selection.title, { if (!actions.busy) choices = null }, dismissEnabled = !actions.busy) {
            actions.error?.let { ErrorRow(it) }
            if (actions.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            selection.values.forEach { (value, label) ->
                ListItem(headlineContent = { Text(label) },
                    trailingContent = if (value == selection.current) ({ Glyph(R.drawable.lilac_check, tr("Selected", "Выбрано"), tint = colors.action) }) else null,
                    modifier = Modifier.clickable(enabled = enabled) {
                        if (selection.current == value) choices = null
                        else actions.run { graph.chats.updateSettings(account, selection.key, JsonPrimitive(value)); choices = null }
                    })
            }
        }
    }
    if (profile && me != null) EditProfileSheet(graph, account, me) { profile = false }
    if (devices) SessionsSheet(graph, account) { devices = false }
    if (changePassword) ChangePasswordSheet(graph, account) { changePassword = false }
    if (recoveryCodes) RecoveryCodesSheet(graph, account) { recoveryCodes = false }
    if (signOut) LilacSheet(tr("Sign out of Снежок?", "Выйти из Снежка?"), { if (!actions.busy) signOut = false }, dismissEnabled = !actions.busy) {
        Text(if (online) tr("This device will be signed out.", "Сеанс на этом устройстве завершится.")
            else tr("This device is offline. You can revoke its server session from another device.",
                "Устройство не в сети. Завершить сеанс на сервере можно с другого устройства."), Modifier.padding(8.dp))
        actions.error?.let { ErrorRow(it) }
        SheetAction(R.drawable.lilac_forward, tr("Sign out", "Выйти"), !actions.busy, destructive = true) {
            actions.run { graph.calls.hangUp(); graph.auth.logout(account, localOnly = !online); signOut = false }
        }
    }
    if (delete) DeleteAccountSheet(graph, account) { delete = false }
    if (licenses) LilacSheet(tr("Open-source licenses", "Лицензии открытого ПО"), { licenses = false }) {
        val texts = remember {
            listOf(
                "Onest Font" to R.raw.onest_license,
                "Unbounded Font" to R.raw.unbounded_license,
                "Phosphor Icons" to R.raw.phosphor_license,
            ).map { (name, resId) ->
                name to runCatching { context.resources.openRawResource(resId).bufferedReader().use { it.readText() } }.getOrDefault("")
            }
        }
        Column(Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            texts.forEach { (name, body) ->
                Text(name, style = MaterialTheme.typography.titleSmall)
                Text(body, style = MaterialTheme.typography.bodySmall, color = colors.muted)
            }
        }
    }
    if (updateSheet) LilacSheet(tr("App updates", "Обновления приложения"), { if (!updateDownloading) updateSheet = false }, dismissEnabled = !updateDownloading) {
        val manifest = updateManifest
        val currentVersionCode = remember(context) {
            runCatching {
                PackageInfoCompat.getLongVersionCode(context.packageManager.getPackageInfo(context.packageName, 0))
            }.getOrDefault(0L)
        }
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            when {
                updateStatus == "error" -> Text(tr("Couldn’t check for updates right now.", "Не удалось проверить обновления."), color = colors.dangerInk)
                manifest == null -> LinearProgressIndicator(Modifier.fillMaxWidth())
                manifest.versionCode.toLong() <= currentVersionCode -> {
                    Text(tr("You’re up to date", "У вас установлена последняя версия"), style = MaterialTheme.typography.titleMedium)
                    Text("Снежок ${manifest.version}", style = MaterialTheme.typography.bodyMedium, color = colors.muted)
                }
                else -> {
                    Text("Снежок ${manifest.version}", style = MaterialTheme.typography.titleMedium)
                    manifest.releaseNotes.forEach { note -> Text("• $note", style = MaterialTheme.typography.bodyMedium) }
                    if (updateDownloading || (updateProgress > 0f && updateProgress < 1f)) {
                        LinearProgressIndicator(progress = { updateProgress }, modifier = Modifier.fillMaxWidth())
                    }
                    Button(
                        onClick = {
                            if (updateDownloading) return@Button
                            updateDownloading = true
                            updateStatus = null
                            updateProgress = 0f
                            scope.launch {
                                val origin = graph.tokens.session.value?.origin ?: DEFAULT_ORIGIN
                                runCatching {
                                    val apk = AppUpdater.downloadAndVerify(context, origin, manifest) { updateProgress = it }
                                    AppUpdater.installApk(context, apk)
                                }.onFailure { updateStatus = "error" }
                                updateDownloading = false
                            }
                        },
                        enabled = !updateDownloading,
                        modifier = Modifier.fillMaxWidth(),
                    ) { Text(if (updateDownloading) tr("Downloading…", "Загрузка…") else tr("Download & install", "Скачать и установить")) }
                }
            }
        }
    }
}

@Composable
private fun SettingsSection(title: String, content: @Composable ColumnScope.() -> Unit) {
    val colors = LocalLilac.current
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(title, Modifier.padding(start = 6.dp), color = colors.muted, style = MaterialTheme.typography.titleSmall)
        Surface(shape = cardShape, color = colors.surface) { Column(Modifier.fillMaxWidth().padding(vertical = 4.dp), content = content) }
    }
}

@Composable
private fun AppearanceSliders(settings: AppSettings, enabled: Boolean, saveScale: (Double) -> Unit, saveRadius: (Int) -> Unit) {
    var scale by remember(settings.fontScale, enabled) { mutableFloatStateOf(settings.fontScale.toFloat().coerceIn(.85f, 1.3f)) }
    var radius by remember(settings.bubbleRadius, enabled) { mutableFloatStateOf(settings.bubbleRadius.toFloat().coerceIn(6f, 20f)) }
    val colors = LocalLilac.current
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(tr("Text size", "Размер текста"))
            Text("${(scale * 100).roundToInt()}%", color = colors.muted, style = tabularStyle)
        }
        Slider(scale, { scale = it }, valueRange = .85f..1.3f, enabled = enabled,
            onValueChangeFinished = { saveScale((scale * 100).roundToInt() / 100.0) })
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(tr("Bubble radius", "Скругление сообщений"))
            Text(radius.roundToInt().toString(), color = colors.muted, style = tabularStyle)
        }
        Slider(radius, { radius = it }, valueRange = 6f..20f, enabled = enabled,
            onValueChangeFinished = { saveRadius(radius.roundToInt()) })
        Surface(Modifier.align(Alignment.End), shape = RoundedCornerShape(radius.dp, radius.dp, 5.dp, radius.dp),
            color = colors.outgoing, contentColor = colors.ink) {
            val base = MaterialTheme.typography.bodyLarge
            val rescale = scale / settings.fontScale.toFloat().coerceIn(.85f, 1.3f)
            Text(tr("See you soon!", "До скорого!"), Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                style = base.copy(fontSize = base.fontSize * rescale, lineHeight = base.lineHeight * rescale))
        }
    }
}

@Composable
internal fun SettingRow(title: String, value: String?, enabled: Boolean, destructive: Boolean = false, click: () -> Unit) {
    val colors = LocalLilac.current
    ListItem(headlineContent = { Text(title, color = if (destructive) colors.dangerInk else colors.ink) },
        supportingContent = value?.let { { Text(it, color = colors.muted) } },
        trailingContent = { Glyph(R.drawable.lilac_chevron_right, tint = colors.muted) },
        modifier = Modifier.clickable(enabled = enabled, onClick = click))
}

@Composable
private fun ToggleSetting(title: String, checked: Boolean, enabled: Boolean, change: (Boolean) -> Unit) {
    ListItem(headlineContent = { Text(title) }, trailingContent = { Switch(checked, change, enabled = enabled) })
}

