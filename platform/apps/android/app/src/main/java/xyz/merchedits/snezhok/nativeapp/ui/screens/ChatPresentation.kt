package xyz.merchedits.snezhok.nativeapp.ui.screens

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import xyz.merchedits.snezhok.nativeapp.R
import xyz.merchedits.snezhok.nativeapp.data.model.Message
import xyz.merchedits.snezhok.nativeapp.data.model.stickerId

enum class Sticker(val id: String, val art: Int, val english: String, val russian: String) {
    Wave("wave", R.drawable.sticker_wave, "Hi", "Привет"),
    Laugh("laugh", R.drawable.sticker_laugh, "Laughing", "Смешно"),
    Love("love", R.drawable.sticker_love, "Hug", "Обнимаю"),
    Surprised("surprised", R.drawable.sticker_surprised, "Surprise", "Вот это да"),
    Sleepy("sleepy", R.drawable.sticker_sleepy, "Goodnight", "Спокойной ночи"),
    Sad("sad", R.drawable.sticker_sad, "Sad", "Грустно");

    val filename get() = "snezhok-sticker-$id.png"

    companion object {
        fun match(filename: String, kind: String, text: String) =
            stickerId(filename, kind, text)?.let { id -> entries.firstOrNull { it.id == id } }
    }
}

data class TranscriptRow(val message: Message, val joinsNewer: Boolean, val joinsOlder: Boolean, val day: LocalDate?)

fun transcriptRows(messages: List<Message>, hasHistory: Boolean, zone: ZoneId = ZoneId.systemDefault()): List<TranscriptRow> {
    val days = messages.map { dayAt(it.createdAt, zone) }
    fun grouped(a: Int, b: Int): Boolean {
        val first = messages.getOrNull(a) ?: return false
        val second = messages.getOrNull(b) ?: return false
        return first.kind != "system" && second.kind != "system" &&
            first.sender.id == second.sender.id && days[a] == days[b] &&
            kotlin.math.abs(first.createdAt - second.createdAt) <= 300_000L
    }
    return messages.mapIndexed { i, message ->
        val boundary = if (i == messages.lastIndex) !hasHistory else days[i] != days[i + 1]
        TranscriptRow(message, grouped(i, i - 1), grouped(i, i + 1), days[i].takeIf { boundary })
    }
}

private fun dayAt(time: Long, zone: ZoneId) = Instant.ofEpochMilli(time).atZone(zone).toLocalDate()
private val russianMonths = listOf("янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек")
private val clockFormat = DateTimeFormatter.ofPattern("HH:mm", Locale.ROOT)
fun formatMessageTime(time: Long, zone: ZoneId = ZoneId.systemDefault()) = clockFormat.format(Instant.ofEpochMilli(time).atZone(zone))

fun formatChatTime(time: Long, english: Boolean, zone: ZoneId = ZoneId.systemDefault(), today: LocalDate = LocalDate.now(zone)): String {
    if (dayAt(time, zone) == today) return formatMessageTime(time, zone)
    return formatChatDay(dayAt(time, zone), english, today, compact = true)
}

fun formatChatDay(day: LocalDate, english: Boolean, today: LocalDate = LocalDate.now(), compact: Boolean = false): String {
    if (day == today) return if (english) "Today" else "Сегодня"
    if (day == today.minusDays(1)) return if (english) "Yesterday" else "Вчера"
    if (compact && !english) {
        val year = if (day.year == today.year) "" else " ${day.year}"
        return "${day.dayOfMonth} ${russianMonths[day.monthValue - 1]}$year"
    }
    val locale = if (english) Locale.ENGLISH else Locale.forLanguageTag("ru")
    val pattern = if (compact) "d MMM" else "d MMMM"
    return day.format(DateTimeFormatter.ofPattern(if (day.year == today.year) pattern else "$pattern yyyy", locale)).trimEnd('.')
}

fun durationLabel(milliseconds: Long, padded: Boolean = false): String {
    val seconds = milliseconds.coerceAtLeast(0) / 1000
    val minutes = (seconds / 60).toString()
    return "${if (padded) minutes.padStart(2, '0') else minutes}:${(seconds % 60).toString().padStart(2, '0')}"
}

fun fileSizeLabel(bytes: Long): String {
    val (divisor, suffix) = when {
        bytes >= 1_073_741_824 -> 1_073_741_824.0 to "GB"
        bytes >= 1_048_576 -> 1_048_576.0 to "MB"
        bytes >= 1024 -> 1024.0 to "KB"
        else -> return "$bytes B"
    }
    return String.format(Locale.ROOT, "%.1f %s", bytes / divisor, suffix)
}

