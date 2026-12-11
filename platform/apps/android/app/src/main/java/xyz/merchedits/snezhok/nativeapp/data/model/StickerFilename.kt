package xyz.merchedits.snezhok.nativeapp.data.model

private val stickerPattern = Regex("""snezhok-sticker-(wave|laugh|love|surprised|sleepy|sad)\.png""")

fun stickerId(filename: String, kind: String, text: String): String? =
    if (kind == "image" && text.isBlank()) stickerPattern.matchEntire(filename)?.groupValues?.get(1) else null

