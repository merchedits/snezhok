package xyz.merchedits.snezhok.nativeapp.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import android.content.ClipData
import android.content.ClipboardManager
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import java.text.DateFormat
import java.util.Date
import xyz.merchedits.snezhok.nativeapp.AppGraph
import xyz.merchedits.snezhok.nativeapp.R
import xyz.merchedits.snezhok.nativeapp.data.model.*
import xyz.merchedits.snezhok.nativeapp.ui.i18n.tr
import xyz.merchedits.snezhok.nativeapp.ui.theme.*

@Composable
internal fun EditProfileSheet(graph: AppGraph, account: String, user: UserSummary, close: () -> Unit) {
    var display by remember { mutableStateOf(user.displayName) }
    var bio by remember { mutableStateOf(user.bio) }
    var status by remember { mutableStateOf(user.statusText) }
    val actions = rememberActions()
    LilacSheet(tr("Edit profile", "Изменить профиль"), { if (!actions.busy) close() }, dismissEnabled = !actions.busy) {
        Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(display, { display = it.take(48) }, Modifier.fillMaxWidth(), enabled = !actions.busy,
                label = { Text(tr("Display name", "Отображаемое имя")) }, singleLine = true, shape = controlShape)
            OutlinedTextField(status, { status = it.take(128) }, Modifier.fillMaxWidth(), enabled = !actions.busy,
                label = { Text(tr("Status", "Статус")) }, shape = controlShape)
            OutlinedTextField(bio, { bio = it.take(512) }, Modifier.fillMaxWidth(), enabled = !actions.busy,
                label = { Text(tr("Bio", "О себе")) }, shape = controlShape)
            actions.error?.let { ErrorRow(it) }
            if (actions.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            Button({ actions.run { graph.chats.updateProfile(account, display, bio, status); close() } }, Modifier.fillMaxWidth(),
                enabled = display.isNotBlank() && !actions.busy, shape = controlShape) { Text(tr("Save changes", "Сохранить")) }
        }
    }
}

@Composable
internal fun SessionsSheet(graph: AppGraph, account: String, close: () -> Unit) {
    var sessions by remember { mutableStateOf<List<SessionDevice>>(emptyList()) }
    var confirm by remember { mutableStateOf<SessionDevice?>(null) }
    var revokeOthers by remember { mutableStateOf(false) }
    val actions = rememberActions()
    fun load() = actions.run { sessions = graph.auth.sessions(account) }
    LaunchedEffect(account) { load() }
    val device = confirm
    val title = when {
        device != null -> tr("Sign out this device?", "Завершить сеанс?")
        revokeOthers -> tr("Sign out other devices?", "Завершить другие сеансы?")
        else -> tr("Signed-in devices", "Активные сеансы")
    }
    LilacSheet(title, { if (!actions.busy) close() }, dismissEnabled = !actions.busy) {
        actions.error?.let { ErrorRow(it, if (device == null && !revokeOthers) ::load else null) }
        if (actions.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        if (device != null || revokeOthers) {
            if (device != null) Text(device.label, Modifier.padding(8.dp))
            else Text(tr("This device stays signed in.", "Текущий сеанс останется активным."), Modifier.padding(8.dp))
            SheetAction(R.drawable.lilac_forward, tr("Sign out", "Выйти"), !actions.busy, destructive = true) {
                actions.run {
                    if (device == null) graph.auth.revokeOthers(account)
                    else {
                        if (device.current) graph.calls.hangUp()
                        graph.auth.revoke(account, device.id, device.current)
                    }
                    if (device?.current != true) sessions = graph.auth.sessions(account)
                    confirm = null
                    revokeOthers = false
                }
            }
            TextButton({ confirm = null; revokeOthers = false }, enabled = !actions.busy) { Text(tr("Cancel", "Отмена")) }
        } else {
            if (sessions.isEmpty() && !actions.busy && actions.error == null) StatusText(tr("No active sessions.", "Нет активных сеансов."))
            LazyColumn(Modifier.heightIn(max = 310.dp)) {
                items(sessions, key = { it.id }) { item ->
                    val date = remember(item.lastUsedAt) {
                        DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(item.lastUsedAt))
                    }
                    SettingRow(item.label, if (item.current) tr("This device", "Это устройство") else "${item.platform} · $date",
                        !actions.busy) { confirm = item }
                }
            }
            if (sessions.any { !it.current }) SheetAction(R.drawable.lilac_forward,
                tr("Sign out other devices", "Выйти на других устройствах"), !actions.busy) { revokeOthers = true }
        }
    }
}

@Composable
internal fun DeleteAccountSheet(graph: AppGraph, account: String, close: () -> Unit) {
    var password by remember { mutableStateOf("") }
    var reveal by remember { mutableStateOf(false) }
    val actions = rememberActions()
    val colors = LocalLilac.current
    LilacSheet(tr("Delete account?", "Удалить аккаунт?"), { if (!actions.busy) close() }, dismissEnabled = !actions.busy) {
        Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(tr("Your account and profile will be permanently deleted. Enter your password to confirm.",
                "Аккаунт и профиль будут удалены без возможности восстановления. Введите пароль для подтверждения."))
            OutlinedTextField(password, { password = it.take(256) }, Modifier.fillMaxWidth(), shape = controlShape,
                label = { Text(tr("Password", "Пароль")) }, singleLine = true, enabled = !actions.busy,
                visualTransformation = if (reveal) VisualTransformation.None else PasswordVisualTransformation(),
                trailingIcon = {
                    GlyphButton(
                        if (reveal) R.drawable.lilac_eye_off else R.drawable.lilac_eye,
                        if (reveal) tr("Hide password", "Скрыть пароль") else tr("Show password", "Показать пароль"),
                    ) { reveal = !reveal }
                },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
            actions.error?.let {
                if ((it as? xyz.merchedits.snezhok.nativeapp.data.remote.ApiFailure)?.status in setOf(401, 403))
                    Text(tr("Check your password and try again.", "Проверьте пароль и попробуйте ещё раз."), color = colors.dangerInk)
                else ErrorRow(it)
            }
            if (actions.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            Button({ actions.run { graph.auth.deleteAccount(account, password); close() } },
                Modifier.fillMaxWidth(), enabled = password.isNotBlank() && !actions.busy, shape = controlShape,
                colors = ButtonDefaults.buttonColors(containerColor = colors.dangerFill, contentColor = colors.dangerInk)) {
                Text(tr("Delete account", "Удалить аккаунт"))
            }
        }
    }
}

@Composable
internal fun ChangePasswordSheet(graph: AppGraph, account: String, close: () -> Unit) {
    var current by remember { mutableStateOf("") }
    var next by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf("") }
    var reveal by remember { mutableStateOf(false) }
    var saved by remember { mutableStateOf(false) }
    val actions = rememberActions()
    val colors = LocalLilac.current
    val mismatch = confirm.isNotEmpty() && next != confirm
    val valid = current.isNotBlank() && next.length in 8..256 && next == confirm
    val transform = if (reveal) VisualTransformation.None else PasswordVisualTransformation()
    LilacSheet(tr("Change password", "Изменить пароль"), { if (!actions.busy) close() }, dismissEnabled = !actions.busy) {
        Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (saved) {
                Text(tr("Password updated. Other devices were signed out.", "Пароль обновлён. Остальные устройства отключены."), color = colors.onlineInk)
                Button(close, Modifier.fillMaxWidth(), shape = controlShape) { Text(tr("Done", "Готово")) }
            } else {
                OutlinedTextField(current, { current = it.take(256) }, Modifier.fillMaxWidth(), shape = controlShape,
                    label = { Text(tr("Current password", "Текущий пароль")) }, singleLine = true, enabled = !actions.busy,
                    visualTransformation = transform,
                    trailingIcon = {
                        GlyphButton(
                            if (reveal) R.drawable.lilac_eye_off else R.drawable.lilac_eye,
                            if (reveal) tr("Hide password", "Скрыть пароль") else tr("Show password", "Показать пароль"),
                        ) { reveal = !reveal }
                    },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
                OutlinedTextField(next, { next = it.take(256) }, Modifier.fillMaxWidth(), shape = controlShape,
                    label = { Text(tr("New password", "Новый пароль")) }, singleLine = true, enabled = !actions.busy,
                    supportingText = { Text(tr("At least 8 characters", "Не менее 8 символов")) },
                    visualTransformation = transform, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
                OutlinedTextField(confirm, { confirm = it.take(256) }, Modifier.fillMaxWidth(), shape = controlShape,
                    isError = mismatch, label = { Text(tr("Confirm new password", "Подтвердите новый пароль")) }, singleLine = true, enabled = !actions.busy,
                    supportingText = if (mismatch) { { Text(tr("Passwords do not match.", "Пароли не совпадают.")) } } else null,
                    visualTransformation = transform, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
                actions.error?.let {
                    if ((it as? xyz.merchedits.snezhok.nativeapp.data.remote.ApiFailure)?.status in setOf(401, 403))
                        Text(tr("Current password is incorrect.", "Текущий пароль указан неверно."), color = colors.dangerInk)
                    else ErrorRow(it)
                }
                if (actions.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
                Button({ actions.run { graph.auth.changePassword(account, current, next); saved = true } },
                    Modifier.fillMaxWidth(), enabled = valid && !actions.busy, shape = controlShape) {
                    Text(tr("Update password", "Обновить пароль"))
                }
            }
        }
    }
}

@Composable
internal fun RecoveryCodesSheet(graph: AppGraph, account: String, close: () -> Unit) {
    var password by remember { mutableStateOf("") }
    var reveal by remember { mutableStateOf(false) }
    var codes by remember { mutableStateOf<List<String>?>(null) }
    var copied by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val actions = rememberActions()
    val colors = LocalLilac.current
    LilacSheet(tr("Backup recovery codes", "Резервные коды восстановления"), { if (!actions.busy) close() }, dismissEnabled = !actions.busy) {
        Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            val list = codes
            if (list != null) {
                Text(tr("Save these one-time codes in a safe place. Each code can reset your password once.",
                    "Сохраните эти одноразовые коды в надёжном месте. Каждый код можно использовать для сброса пароля один раз."), color = colors.muted)
                list.chunked(2).forEach { pair ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        pair.forEach { code ->
                            Surface(Modifier.weight(1f), shape = controlShape, color = colors.surface) {
                                Text(code, Modifier.padding(10.dp), fontFamily = FontFamily.Monospace)
                            }
                        }
                    }
                }
                Button({
                    val cm = context.getSystemService(ClipboardManager::class.java)
                    cm?.setPrimaryClip(ClipData.newPlainText("Snezhok recovery codes", list.joinToString("\n")))
                    copied = true
                }, Modifier.fillMaxWidth(), shape = controlShape) {
                    Text(if (copied) tr("Copied", "Скопировано") else tr("Copy all codes", "Скопировать все коды"))
                }
            } else {
                Text(tr("Generate 8 one-time recovery codes in case you forget your password.",
                    "Создайте 8 одноразовых резервных кодов на случай, если забудете пароль."), color = colors.muted)
                OutlinedTextField(password, { password = it.take(256) }, Modifier.fillMaxWidth(), shape = controlShape,
                    label = { Text(tr("Password to generate codes", "Пароль для создания кодов")) }, singleLine = true, enabled = !actions.busy,
                    visualTransformation = if (reveal) VisualTransformation.None else PasswordVisualTransformation(),
                    trailingIcon = {
                        GlyphButton(
                            if (reveal) R.drawable.lilac_eye_off else R.drawable.lilac_eye,
                            if (reveal) tr("Hide password", "Скрыть пароль") else tr("Show password", "Показать пароль"),
                        ) { reveal = !reveal }
                    },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
                actions.error?.let {
                    if ((it as? xyz.merchedits.snezhok.nativeapp.data.remote.ApiFailure)?.status in setOf(401, 403))
                        Text(tr("Check your password and try again.", "Проверьте пароль и попробуйте ещё раз."), color = colors.dangerInk)
                    else ErrorRow(it)
                }
                if (actions.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
                Button({ actions.run { codes = graph.auth.regenerateRecoveryCodes(account, password); password = "" } },
                    Modifier.fillMaxWidth(), enabled = password.isNotBlank() && !actions.busy, shape = controlShape) {
                    Text(tr("Generate recovery codes", "Создать резервные коды"))
                }
            }
        }
    }
}

