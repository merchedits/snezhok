package xyz.merchedits.snezhok.nativeapp.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.*
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import xyz.merchedits.snezhok.nativeapp.R

@Immutable
data class LilacColors(
    val page: Color, val paper: Color, val surface: Color, val ink: Color, val muted: Color,
    val line: Color, val fieldBorder: Color, val hover: Color, val selected: Color,
    val incoming: Color, val outgoing: Color, val hero: Color, val action: Color,
    val actionHover: Color, val onAction: Color, val onlineInk: Color, val onlineFill: Color,
    val warningInk: Color, val warningFill: Color, val dangerInk: Color, val dangerFill: Color,
    val avatarPeach: Color = Color(0xFFF9DBCD), val avatarMint: Color = Color(0xFFDFF4E8),
    val avatarBlue: Color = Color(0xFFDFECFA), val avatarInk: Color = Color(0xFF251D30),
)

private val light = LilacColors(
    page = Color(0xFFF9F6FF), paper = Color(0xFFFFFCF6), surface = Color.White,
    ink = Color(0xFF251D30), muted = Color(0xFF675A73), line = Color(0xFFE3D9ED),
    fieldBorder = Color(0xFF8E7F9C), hover = Color(0xFFF2EBFA), selected = Color(0xFFEDE2FC),
    incoming = Color.White, outgoing = Color(0xFFE6D9FC), hero = Color(0xFFE4D4FF),
    action = Color(0xFF623AA3), actionHover = Color(0xFF4D2A85), onAction = Color.White,
    onlineInk = Color(0xFF255642), onlineFill = Color(0xFFDFF4E8), warningInk = Color(0xFF674510),
    warningFill = Color(0xFFFFF0CA), dangerInk = Color(0xFF97274D), dangerFill = Color(0xFFFDE5EB),
)
private val dark = LilacColors(
    page = Color(0xFF171220), paper = Color(0xFF20192B), surface = Color(0xFF2A2136),
    ink = Color(0xFFF8F2FC), muted = Color(0xFFC4B6CF), line = Color(0xFF41364D),
    fieldBorder = Color(0xFF9582A8), hover = Color(0xFF382C48), selected = Color(0xFF423056),
    incoming = Color(0xFF2A2136), outgoing = Color(0xFF432D62), hero = Color(0xFF35234A),
    action = Color(0xFFD7B9FF), actionHover = Color(0xFFE6D0FF), onAction = Color(0xFF251536),
    onlineInk = Color(0xFFAAE2C7), onlineFill = Color(0xFF243F37), warningInk = Color(0xFFFFE1A0),
    warningFill = Color(0xFF48381F), dangerInk = Color(0xFFFFB7CC), dangerFill = Color(0xFF4D2839),
)

val LocalLilac = staticCompositionLocalOf { light }
val LocalDark = staticCompositionLocalOf { false }
val LocalBubbleRadius = staticCompositionLocalOf { 16 }
val LocalReducedMotion = staticCompositionLocalOf { false }
val controlShape = RoundedCornerShape(14.dp)
val cardShape = RoundedCornerShape(18.dp)
val primaryColors @Composable get() = ButtonDefaults.buttonColors()

private fun variableFont(resource: Int, vararg weights: Int) = FontFamily(weights.map { weight ->
    Font(resource, FontWeight(weight), variationSettings = FontVariation.Settings(FontVariation.weight(weight)))
})
private val onest = variableFont(R.font.onest, 400, 500, 600, 700, 800)
private val unbounded = variableFont(R.font.unbounded, 700, 800, 900)

private fun typography(scale: Float): Typography {
    fun style(size: Int, height: Int, weight: Int, display: Boolean = false) = TextStyle(
        fontFamily = if (display) unbounded else onest, fontWeight = FontWeight(weight),
        fontSize = (size * scale).sp, lineHeight = (height * scale).sp,
        letterSpacing = if (display) (-.035).em else 0.em,
    )
    return Typography(
        displayLarge = style(32, 38, 900, true), displayMedium = style(26, 34, 800, true),
        headlineLarge = style(25, 32, 800, true), headlineSmall = style(20, 27, 800, true),
        titleLarge = style(22, 28, 700), titleMedium = style(18, 24, 700), titleSmall = style(15, 20, 700),
        bodyLarge = style(16, 23, 400), bodyMedium = style(14, 20, 500), bodySmall = style(12, 16, 500),
        labelLarge = style(14, 20, 600), labelMedium = style(13, 17, 600), labelSmall = style(11, 15, 600),
    )
}

val tabularStyle: TextStyle @Composable get() = MaterialTheme.typography.bodySmall.copy(fontFeatureSettings = "tnum")

@Composable
fun SnezhokTheme(
    theme: String?, fontScale: Double?, bubbleRadius: Int?, reducedMotion: Boolean = false,
    content: @Composable () -> Unit,
) {
    val night = when (theme) { "light" -> false; "dark" -> true; else -> isSystemInDarkTheme() }
    val colors = if (night) dark else light
    val scheme = remember(colors) {
        (if (night) darkColorScheme() else lightColorScheme()).copy(
            primary = colors.action, onPrimary = colors.onAction,
            primaryContainer = colors.selected, onPrimaryContainer = colors.ink,
            secondary = colors.action, onSecondary = colors.onAction,
            secondaryContainer = colors.selected, onSecondaryContainer = colors.ink,
            tertiary = colors.onlineInk, onTertiary = colors.onlineFill,
            tertiaryContainer = colors.onlineFill, onTertiaryContainer = colors.onlineInk,
            background = colors.page, onBackground = colors.ink, surface = colors.surface, onSurface = colors.ink,
            surfaceVariant = colors.hover, onSurfaceVariant = colors.muted, outline = colors.fieldBorder,
            outlineVariant = colors.line, error = colors.dangerInk, onError = colors.dangerFill,
            errorContainer = colors.dangerFill, onErrorContainer = colors.dangerInk,
            surfaceTint = colors.action, surfaceContainer = colors.surface, surfaceContainerLow = colors.page,
            surfaceContainerLowest = colors.paper, surfaceContainerHigh = colors.hover, surfaceContainerHighest = colors.selected,
            inverseSurface = if (night) light.ink else dark.paper,
            inverseOnSurface = Color(0xFFF8F2FC), inversePrimary = dark.action,
        )
    }
    val type = remember(fontScale) { typography(fontScale?.toFloat()?.coerceIn(.85f, 1.3f) ?: 1f) }
    CompositionLocalProvider(
        LocalLilac provides colors, LocalDark provides night, LocalReducedMotion provides reducedMotion,
        LocalBubbleRadius provides (bubbleRadius ?: 16).coerceIn(6, 20),
    ) { MaterialTheme(colorScheme = scheme, typography = type, content = content) }
}

