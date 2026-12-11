package xyz.merchedits.snezhok.nativeapp.ui.screens

import android.os.Build
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.res.painterResource
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.input.*
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import xyz.merchedits.snezhok.nativeapp.AppGraph
import xyz.merchedits.snezhok.nativeapp.R
import xyz.merchedits.snezhok.nativeapp.data.remote.DEFAULT_ORIGIN
import xyz.merchedits.snezhok.nativeapp.ui.i18n.*
import xyz.merchedits.snezhok.nativeapp.ui.theme.*

@Composable
fun AuthScreen(graph: AppGraph) {
    var english by rememberSaveable { mutableStateOf(false) }
    CompositionLocalProvider(LocalEnglish provides english) { AuthForm(graph) { english = !english } }
}

@Composable
private fun AuthForm(graph: AppGraph, language: () -> Unit) {
    var mode by rememberSaveable { mutableStateOf("login") }
    var username by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var confirmPassword by remember { mutableStateOf("") }
    var resetCode by remember { mutableStateOf("") }
    var resetStep by rememberSaveable { mutableStateOf("request") }
    var reveal by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<Throwable?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val mismatch = (mode == "register" || (mode == "reset" && resetStep == "confirm")) &&
        confirmPassword.isNotEmpty() && password != confirmPassword
    val valid = when (mode) {
        "login" -> username.trim().matches(Regex("[a-zA-Z0-9_.-]{3,32}")) && password.length in 8..256
        "register" -> username.trim().matches(Regex("[a-zA-Z0-9_.-]{3,32}")) && password.length in 8..256 &&
            email.trim().contains('@') && password == confirmPassword
        "reset" -> if (resetStep == "request") username.trim().length >= 3
            else resetCode.trim().length >= 6 && password.length in 8..256 && password == confirmPassword
        else -> false
    }

    fun submit() {
        if (!valid || busy) return
        focus.clearFocus()
        busy = true
        failure = null
        notice = null
        scope.launch {
            try {
                when (mode) {
                    "login" -> graph.auth.login(DEFAULT_ORIGIN, username, password, Build.MODEL.ifBlank { "Android" }, null)
                    "register" -> graph.auth.login(DEFAULT_ORIGIN, username, password, Build.MODEL.ifBlank { "Android" }, email)
                    "reset" -> if (resetStep == "request") {
                        graph.api.requestPasswordReset(DEFAULT_ORIGIN, username.trim())
                        resetStep = "confirm"
                    } else {
                        graph.api.confirmPasswordReset(DEFAULT_ORIGIN, username.trim(), resetCode.trim(), password)
                        mode = "login"
                        resetStep = "request"
                        password = ""
                        confirmPassword = ""
                        resetCode = ""
                        notice = "reset_ok"
                    }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                failure = error
            } finally {
                busy = false
            }
        }
    }

    Box(Modifier.fillMaxSize().safeDrawingPadding().imePadding(), contentAlignment = Alignment.TopCenter) {
        Column(Modifier.widthIn(max = 460.dp).fillMaxWidth().verticalScroll(rememberScrollState())
            .padding(horizontal = 24.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            FilledTonalButton(language, Modifier.align(Alignment.End), shape = RoundedCornerShape(50)) {
                Text(tr("Русский", "English"))
            }
            Surface(shape = RoundedCornerShape(24.dp), color = LocalLilac.current.hero) {
                Row(Modifier.fillMaxWidth().padding(start = 16.dp, top = 18.dp, end = 10.dp, bottom = 18.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Image(painterResource(R.drawable.ic_snezhok), null, Modifier.size(44.dp))
                        Text("Снежок", style = MaterialTheme.typography.displayMedium)
                        Text(tr("A private messenger for friends.", "Личный мессенджер для друзей."), color = LocalLilac.current.muted)
                    }
                    Image(painterResource(R.drawable.sticker_wave), null, Modifier.size(100.dp))
                }
            }
            Text(
                when (mode) {
                    "register" -> tr("Create your account", "Создайте аккаунт")
                    "reset" -> tr("Reset your password", "Восстановление пароля")
                    else -> tr("Sign in", "Войдите в аккаунт")
                },
                style = MaterialTheme.typography.headlineSmall,
            )
            if (notice == "reset_ok") {
                Text(tr("Password updated. Sign in with your new password.", "Пароль обновлён. Войдите с новым паролем."),
                    color = LocalLilac.current.onlineInk)
            }
            OutlinedTextField(username, { username = it; failure = null }, Modifier.fillMaxWidth(), enabled = !busy,
                label = { Text(if (mode == "reset") tr("Username or email", "Имя пользователя или почта") else tr("Username", "Имя пользователя")) },
                singleLine = true, shape = controlShape,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Ascii, imeAction = ImeAction.Next))
            if (mode == "register") {
                OutlinedTextField(email, { email = it; failure = null }, Modifier.fillMaxWidth(), enabled = !busy,
                    label = { Text(tr("Email", "Эл. почта")) }, singleLine = true, shape = controlShape,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next))
            }
            if (mode == "reset" && resetStep == "request") {
                Text(
                    tr("Enter your username or email to reset your password using an email code or backup recovery code.",
                        "Введите имя пользователя или почту, чтобы сбросить пароль по коду из письма или резервному коду."),
                    color = LocalLilac.current.muted,
                    style = MaterialTheme.typography.bodySmall,
                )
            }
            if (mode == "reset" && resetStep == "confirm") {
                Text(
                    tr("Enter one of your backup recovery codes or a 6-digit reset code.",
                        "Введите один из резервных кодов восстановления или 6-значный код сброса."),
                    color = LocalLilac.current.muted,
                    style = MaterialTheme.typography.bodySmall,
                )
                OutlinedTextField(resetCode, { resetCode = it; failure = null }, Modifier.fillMaxWidth(), enabled = !busy,
                    label = { Text(tr("Reset or recovery code", "Код сброса или резервный код")) }, singleLine = true, shape = controlShape,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Ascii, imeAction = ImeAction.Next))
            }
            if (mode != "reset" || resetStep == "confirm") {
                OutlinedTextField(password, { password = it; failure = null }, Modifier.fillMaxWidth(), enabled = !busy,
                    label = { Text(if (mode == "reset") tr("New password", "Новый пароль") else tr("Password", "Пароль")) },
                    singleLine = true, shape = controlShape,
                    visualTransformation = if (reveal) VisualTransformation.None else PasswordVisualTransformation(),
                    trailingIcon = { GlyphButton(if (reveal) R.drawable.lilac_eye_off else R.drawable.lilac_eye,
                        if (reveal) tr("Hide password", "Скрыть пароль") else tr("Show password", "Показать пароль")) { reveal = !reveal } },
                    supportingText = if (mode != "login") { { Text(tr("At least 8 characters", "Не менее 8 символов")) } } else null,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = if (mode == "login") ImeAction.Done else ImeAction.Next),
                    keyboardActions = androidx.compose.foundation.text.KeyboardActions(onDone = { if (mode == "login") submit() }))
            }
            if (mode == "register" || (mode == "reset" && resetStep == "confirm")) {
                OutlinedTextField(confirmPassword, { confirmPassword = it; failure = null }, Modifier.fillMaxWidth(), enabled = !busy,
                    isError = mismatch,
                    label = { Text(tr("Confirm password", "Подтвердите пароль")) }, singleLine = true, shape = controlShape,
                    visualTransformation = if (reveal) VisualTransformation.None else PasswordVisualTransformation(),
                    supportingText = if (mismatch) { { Text(tr("Passwords do not match.", "Пароли не совпадают.")) } } else null,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
                    keyboardActions = androidx.compose.foundation.text.KeyboardActions(onDone = { submit() }))
            }
            if (mode == "login") {
                TextButton({ mode = "reset"; resetStep = "request"; failure = null; notice = null }, Modifier.align(Alignment.End), enabled = !busy) {
                    Text(tr("Forgot password?", "Забыли пароль?"))
                }
            }
            failure?.let { Text(failureText(it), color = MaterialTheme.colorScheme.error) }
            Button(::submit, Modifier.fillMaxWidth().heightIn(min = 52.dp), enabled = valid && !busy, shape = controlShape, colors = primaryColors) {
                Text(when {
                    busy -> tr("Connecting…", "Подключение…")
                    mode == "register" -> tr("Create account", "Создать аккаунт")
                    mode == "reset" -> if (resetStep == "request") tr("Continue", "Продолжить") else tr("Reset password", "Сбросить пароль")
                    else -> tr("Sign in", "Войти")
                })
            }
            if (mode == "reset" && resetStep == "confirm") {
                TextButton({ resetStep = "request"; failure = null; notice = null; resetCode = ""; confirmPassword = "" },
                    Modifier.align(Alignment.CenterHorizontally), enabled = !busy) {
                    Text(tr("Change username or email", "Изменить имя или почту"))
                }
            }
            TextButton({
                mode = if (mode == "login") "register" else "login"
                resetStep = "request"; failure = null; notice = null; confirmPassword = ""; reveal = false
            }, Modifier.align(Alignment.CenterHorizontally), enabled = !busy) {
                Text(if (mode == "login") tr("Create an account", "Создать аккаунт") else tr("Back to sign in", "Вернуться ко входу"))
            }
        }
    }
}
