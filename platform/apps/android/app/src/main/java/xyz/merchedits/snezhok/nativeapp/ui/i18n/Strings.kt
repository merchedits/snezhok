package xyz.merchedits.snezhok.nativeapp.ui.i18n

import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import xyz.merchedits.snezhok.nativeapp.data.remote.ApiFailure

val LocalEnglish = staticCompositionLocalOf { false }

@Composable
fun tr(en: String, ru: String): String = if (LocalEnglish.current) en else ru

@Composable
fun failureText(error: Throwable?): String {
    val apiError = error as? ApiFailure
    when (apiError?.code) {
        "USERNAME_TAKEN", "EMAIL_TAKEN", "ACCOUNT_EXISTS" ->
            return tr("This username or email is already in use.", "Это имя пользователя или почта уже используются.")
        "INVALID_PASSWORD" ->
            return tr("Current password is incorrect.", "Текущий пароль указан неверно.")
        "INVALID_RESET_CODE" ->
            return tr("That reset or recovery code is invalid or expired.", "Код сброса или резервный код недействителен или устарел.")
    }
    return when (apiError?.status) {
        0 -> tr("Check your connection and try again.", "Проверьте подключение и попробуйте ещё раз.")
        400 -> tr("Check the entered details or reset code and try again.", "Проверьте введённые данные или код и попробуйте ещё раз.")
        401 -> tr("Incorrect username or password.", "Неверное имя пользователя или пароль.")
        403 -> tr("You don’t have permission for this action.", "У вас нет доступа к этому действию.")
        404 -> tr("This item is no longer available.", "Этот объект больше недоступен.")
        409 -> tr("This action conflicts with a recent change. Refresh and try again.", "Данные изменились. Обновите экран и попробуйте ещё раз.")
        413 -> tr("This file exceeds the size limit.", "Файл превышает допустимый размер.")
        429 -> tr("Too many attempts. Try again shortly.", "Слишком много попыток. Повторите чуть позже.")
        else -> tr("Couldn’t complete the action. Try again.", "Не удалось выполнить действие. Попробуйте ещё раз.")
    }
}
