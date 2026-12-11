package xyz.merchedits.snezhok.nativeapp.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import xyz.merchedits.snezhok.nativeapp.ui.i18n.tr
import xyz.merchedits.snezhok.nativeapp.ui.theme.*

private val emojis = ("😀 😃 😄 😁 😆 😅 😂 🤣 😊 🙂 🙃 😉 😍 🥰 😘 😋 " +
    "😜 🤪 🤔 🤨 😎 🤩 😏 😒 😬 🥺 😢 😭 😤 😡 😳 😮 " +
    "😴 🤯 😱 🤗 🤭 🤫 🫡 🙄 😇 🥳 😌 🤍 ❤️ 💜 💕 💔 " +
    "👍 👎 👏 🙌 🤝 🙏 👋 💪 ✌️ 👀 🔥 ✨ 🎉 💯 🐱 ❄️").split(" ")

@Composable
fun StickerPanel(canSend: Boolean, onSticker: (Sticker) -> Unit, onEmoji: (String) -> Unit) {
    var stickers by rememberSaveable { mutableStateOf(true) }
    Column(Modifier.fillMaxWidth().height(280.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) {
            FilterChip(stickers, { stickers = true }, { Text(tr("Stickers", "Стикеры")) })
            Spacer(Modifier.width(8.dp))
            FilterChip(!stickers, { stickers = false }, { Text(tr("Emoji", "Эмодзи")) })
        }
        if (stickers) {
            LazyVerticalGrid(GridCells.Fixed(3), contentPadding = PaddingValues(vertical = 3.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)) {
                items(Sticker.entries, key = { it.id }) { sticker ->
                    Column(Modifier.fillMaxWidth().clip(controlShape).clickable(enabled = canSend) { onSticker(sticker) }.padding(3.dp),
                        horizontalAlignment = Alignment.CenterHorizontally) {
                        Image(painterResource(sticker.art), null, Modifier.size(72.dp))
                        Text(tr(sticker.english, sticker.russian), style = MaterialTheme.typography.labelSmall)
                    }
                }
            }
        } else {
            LazyVerticalGrid(GridCells.Adaptive(44.dp), contentPadding = PaddingValues(vertical = 4.dp)) {
                items(emojis, key = { it }) { emoji ->
                    Box(Modifier.height(44.dp).clip(controlShape).clickable { onEmoji(emoji) }, contentAlignment = Alignment.Center) {
                        Text(emoji, style = MaterialTheme.typography.titleLarge)
                    }
                }
            }
        }
    }
}

