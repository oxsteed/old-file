package com.oxsteed.ui.theme
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
// Design tokens: generated-shape mirror of web semantic tones (navy/orange brand).
val OxNavy = Color(0xFF0B1F3A); val OxOrange = Color(0xFFF97316)
private val Light = lightColorScheme(primary = OxOrange, onPrimary = Color.White, background = Color(0xFFF8FAFC), onBackground = OxNavy, surface = Color.White, onSurface = OxNavy)
private val Dark = darkColorScheme(primary = OxOrange, onPrimary = Color.White, background = OxNavy, onBackground = Color(0xFFF1F5F9), surface = Color(0xFF12294D), onSurface = Color(0xFFF1F5F9))
@Composable fun OxSteedTheme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = if (dark) Dark else Light, typography = Typography(), content = content)
}
