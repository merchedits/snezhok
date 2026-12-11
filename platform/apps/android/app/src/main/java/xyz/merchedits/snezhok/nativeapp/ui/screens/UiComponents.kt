package xyz.merchedits.snezhok.nativeapp.ui.screens

import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import xyz.merchedits.snezhok.nativeapp.ui.theme.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import coil3.network.NetworkHeaders
import coil3.network.httpHeaders
import coil3.request.ImageRequest
import coil3.request.crossfade
import kotlinx.coroutines.launch
import xyz.merchedits.snezhok.nativeapp.AppGraph
import xyz.merchedits.snezhok.nativeapp.R
import xyz.merchedits.snezhok.nativeapp.data.remote.MEDIA_SESSION_HEADER
import xyz.merchedits.snezhok.nativeapp.ui.i18n.*

@Composable
fun Glyph(@DrawableRes id: Int, description: String? = null, modifier: Modifier = Modifier, tint: Color = LocalContentColor.current) {
    Icon(painterResource(id), description, modifier.size(24.dp), tint)
}

@Composable
fun GlyphButton(@DrawableRes id: Int, label: String, enabled: Boolean = true, click: () -> Unit) {
    IconButton(onClick = click, enabled = enabled) { Glyph(id, label) }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PageBar(
    title: String, back: (() -> Unit)? = null, subtitle: String? = null, display: Boolean = false,
    actions: @Composable RowScope.() -> Unit = {},
) {
    TopAppBar(
        title = {
            Column {
                Text(title, style = if (display) MaterialTheme.typography.headlineSmall else MaterialTheme.typography.titleLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                subtitle?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1) }
            }
        },
        navigationIcon = { if (back != null) GlyphButton(R.drawable.p_arrow_left, tr("Back", "Назад"), click = back) },
        actions = actions,
        colors = TopAppBarDefaults.topAppBarColors(containerColor = LocalLilac.current.surface),
    )
}

@Composable
fun StatusText(text: String, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
        Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
fun ErrorRow(error: Throwable, retry: (() -> Unit)? = null) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(failureText(error), color = MaterialTheme.colorScheme.error, modifier = Modifier.weight(1f))
        if (retry != null) TextButton(retry) { Text(tr("Retry", "Повторить")) }
    }
}

@Composable
fun mediaModel(graph: AppGraph, account: String, path: String?): ImageRequest? {
    val context = LocalContext.current
    return remember(account, path) {
        val url = path?.let { graph.api.mediaUrl(account, it) } ?: return@remember null
        ImageRequest.Builder(context).data(url)
            .httpHeaders(NetworkHeaders.Builder().set(MEDIA_SESSION_HEADER, account).build())
            .diskCacheKey("$account/$url").memoryCacheKey("$account/$url")
            .crossfade(false).build()
    }
}

@Composable
fun Avatar(
    graph: AppGraph, account: String, title: String, url: String?, size: Int = 48,
    online: Boolean = false, saved: Boolean = false, identity: String = title,
) {
    val colors = LocalLilac.current
    Box(Modifier.size(size.dp)) {
        val pastel = when (Math.floorMod(identity.hashCode(), 3)) {
            0 -> colors.avatarPeach
            1 -> colors.avatarMint
            else -> colors.avatarBlue
        }
        Box(Modifier.fillMaxSize().clip(CircleShape).background(if (saved) colors.selected else pastel),
            contentAlignment = Alignment.Center) {
            if (saved) Glyph(R.drawable.lilac_bookmark, tint = colors.action)
            else {
                Text(initials(title), color = colors.avatarInk, style = MaterialTheme.typography.titleSmall)
                val model = mediaModel(graph, account, url)
                if (model != null) AsyncImage(model, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            }
        }
        if (online) {
            val description = tr("Online", "В сети")
            Box(Modifier.align(Alignment.BottomEnd).size(12.dp).clip(CircleShape)
                .background(colors.onlineInk).border(2.dp, colors.surface, CircleShape)
                .semantics { contentDescription = description })
        }
    }
}

fun initials(title: String) = title.trim().splitToSequence(Regex("\\s+")).take(2)
    .map { it.take(1) }.joinToString("").uppercase().ifEmpty { "?" }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LilacSheet(
    title: String, dismiss: () -> Unit, dismissEnabled: Boolean = true, content: @Composable ColumnScope.() -> Unit,
) {
    val colors = LocalLilac.current
    val canDismiss by rememberUpdatedState(dismissEnabled)
    ModalBottomSheet(
        onDismissRequest = dismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true,
            confirmValueChange = { it != SheetValue.Hidden || canDismiss }),
        sheetGesturesEnabled = dismissEnabled,
        properties = ModalBottomSheetProperties(shouldDismissOnBackPress = dismissEnabled),
        shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
        containerColor = colors.surface, contentColor = colors.ink,
    ) {
        Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 12.dp)) {
            Text(title, Modifier.padding(start = 8.dp, bottom = 10.dp), style = MaterialTheme.typography.titleLarge)
            content()
        }
    }
}

@Composable
fun SheetAction(icon: Int, label: String, enabled: Boolean = true, destructive: Boolean = false, click: () -> Unit) {
    val colors = LocalLilac.current
    val ink = (if (destructive) colors.dangerInk else colors.ink).let { if (enabled) it else it.copy(alpha = .45f) }
    Row(Modifier.fillMaxWidth().clip(controlShape).clickable(enabled = enabled, onClick = click)
        .heightIn(min = 48.dp).padding(horizontal = 10.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        Glyph(icon, tint = ink)
        Text(label, color = ink, style = MaterialTheme.typography.bodyLarge)
    }
}

@Composable
fun SearchPill(value: String, change: (String) -> Unit, label: String, modifier: Modifier = Modifier) {
    val colors = LocalLilac.current
    var focused by remember { mutableStateOf(false) }
    Row(modifier.fillMaxWidth().heightIn(min = 44.dp).clip(controlShape).background(colors.hover)
        .border(1.dp, if (focused) colors.action else colors.fieldBorder, controlShape),
        verticalAlignment = Alignment.CenterVertically) {
        Icon(painterResource(R.drawable.p_magnifying_glass), null, Modifier.padding(horizontal = 12.dp).size(20.dp), colors.muted)
        BasicTextField(value, change, Modifier.weight(1f).onFocusChanged { focused = it.isFocused }
            .semantics { contentDescription = label }, singleLine = true,
            textStyle = MaterialTheme.typography.bodyMedium.copy(color = colors.ink), cursorBrush = SolidColor(colors.action),
            decorationBox = { field ->
                Box(Modifier.padding(vertical = 10.dp)) {
                    if (value.isEmpty()) Text(label, style = MaterialTheme.typography.bodyMedium, color = colors.muted)
                    field()
                }
            })
        if (value.isNotEmpty()) GlyphButton(R.drawable.p_x, tr("Clear search", "Очистить поиск")) { change("") }
        else Spacer(Modifier.width(12.dp))
    }
}

@Composable
fun KittenEmpty(title: String, detail: String, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth().padding(20.dp), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp)) {
        androidx.compose.foundation.Image(painterResource(R.drawable.sticker_wave), null, Modifier.size(108.dp))
        Text(title, style = MaterialTheme.typography.headlineSmall, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
        Text(detail, color = LocalLilac.current.muted, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
    }
}

@Stable
class ScreenActions(private val scope: kotlinx.coroutines.CoroutineScope) {
    var busy by mutableStateOf(false)
        private set
    var error by mutableStateOf<Throwable?>(null)
        private set

    fun run(action: suspend () -> Unit) {
        if (busy) return
        busy = true
        error = null
        scope.launch {
            try {
                action()
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                error = failure
            } finally {
                busy = false
            }
        }
    }
}

@Composable
fun rememberActions() = rememberCoroutineScope().let { scope -> remember(scope) { ScreenActions(scope) } }
