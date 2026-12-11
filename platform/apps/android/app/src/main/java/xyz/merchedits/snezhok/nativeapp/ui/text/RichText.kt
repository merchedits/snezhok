package xyz.merchedits.snezhok.nativeapp.ui.text

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration

private val TOKEN_REGEX = Regex(
    "(`[^`\\n]+`|\\*\\*[^*\\n]+\\*\\*|~~[^~\\n]+~~|\\*[^*\\n]+\\*|https?://[^\\s<>\"'`]+|@[a-zA-Z0-9_.-]{3,32})",
)

/**
 * Formats Snezhok chat text into a safe Compose AnnotatedString with clickable
 * HTTPS links, @mentions, bold, italic, strikethrough, inline code, and quotes.
 */
fun formatRichText(
    text: String,
    accent: Color,
    codeBg: Color,
    muted: Color,
): AnnotatedString = buildAnnotatedString {
    val lines = text.split('\n')
    lines.forEachIndexed { lineIdx, rawLine ->
        val isQuote = rawLine.startsWith("> ")
        val line = if (isQuote) "▎ " + rawLine.removePrefix("> ") else rawLine
        val lineStart = length
        var cursor = 0
        for (match in TOKEN_REGEX.findAll(line)) {
            if (match.range.first > cursor) append(line.substring(cursor, match.range.first))
            val token = match.value
            when {
                token.startsWith("`") && token.endsWith("`") && token.length > 2 -> {
                    val s = length
                    append(token.substring(1, token.length - 1))
                    addStyle(SpanStyle(fontFamily = FontFamily.Monospace, background = codeBg), s, length)
                }
                token.startsWith("**") && token.endsWith("**") && token.length > 4 -> {
                    val s = length
                    append(token.substring(2, token.length - 2))
                    addStyle(SpanStyle(fontWeight = FontWeight.Bold), s, length)
                }
                token.startsWith("~~") && token.endsWith("~~") && token.length > 4 -> {
                    val s = length
                    append(token.substring(2, token.length - 2))
                    addStyle(SpanStyle(textDecoration = TextDecoration.LineThrough), s, length)
                }
                token.startsWith("*") && token.endsWith("*") && token.length > 2 -> {
                    val s = length
                    append(token.substring(1, token.length - 1))
                    addStyle(SpanStyle(fontStyle = FontStyle.Italic), s, length)
                }
                token.startsWith("http://") || token.startsWith("https://") -> {
                    val cleaned = token.trimEnd('.', ',', '!', '?', ';', ':', ')', ']')
                    val trailing = token.substring(cleaned.length)
                    val s = length
                    append(cleaned)
                    addLink(
                        LinkAnnotation.Url(
                            url = cleaned,
                            styles = TextLinkStyles(SpanStyle(color = accent, textDecoration = TextDecoration.Underline)),
                        ),
                        s,
                        length,
                    )
                    if (trailing.isNotEmpty()) append(trailing)
                }
                token.startsWith("@") -> {
                    val s = length
                    append(token)
                    addStyle(SpanStyle(color = accent, fontWeight = FontWeight.SemiBold), s, length)
                }
                else -> append(token)
            }
            cursor = match.range.last + 1
        }
        if (cursor < line.length) append(line.substring(cursor))
        if (isQuote) {
            addStyle(SpanStyle(color = muted, fontStyle = FontStyle.Italic), lineStart, length)
        }
        if (lineIdx < lines.lastIndex) append('\n')
    }
}
