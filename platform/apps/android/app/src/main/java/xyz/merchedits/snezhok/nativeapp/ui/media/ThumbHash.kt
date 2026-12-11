package xyz.merchedits.snezhok.nativeapp.ui.media

import android.graphics.Bitmap
import android.util.Base64
import android.util.LruCache
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Compact Evan Wallace ThumbHash decoder for instant 0ms blurred image placeholders.
 */
object ThumbHashDecoder {
    private val cache = LruCache<String, ImageBitmap>(256)

    fun decode(base64: String?): ImageBitmap? {
        if (base64.isNullOrBlank()) return null
        cache.get(base64)?.let { return it }
        return runCatching {
            val hash = Base64.decode(base64, Base64.DEFAULT)
            val (w, h, rgba) = toRgba(hash)
            val pixels = IntArray(w * h)
            var p = 0
            for (i in pixels.indices) {
                val r = rgba[p++].toInt() and 0xFF
                val g = rgba[p++].toInt() and 0xFF
                val b = rgba[p++].toInt() and 0xFF
                val a = rgba[p++].toInt() and 0xFF
                pixels[i] = (a shl 24) or (r shl 16) or (g shl 8) or b
            }
            Bitmap.createBitmap(pixels, w, h, Bitmap.Config.ARGB_8888).asImageBitmap().also {
                cache.put(base64, it)
            }
        }.getOrNull()
    }

    internal fun toRgba(hash: ByteArray): Triple<Int, Int, ByteArray> {
        val header24 = (hash[0].toInt() and 0xFF) or ((hash[1].toInt() and 0xFF) shl 8) or ((hash[2].toInt() and 0xFF) shl 16)
        val header16 = (hash[3].toInt() and 0xFF) or ((hash[4].toInt() and 0xFF) shl 8)
        val lDc = (header24 and 63) / 63f
        val pDc = ((header24 shr 6) and 63) / 31.5f - 1f
        val qDc = ((header24 shr 12) and 63) / 31.5f - 1f
        val lScale = ((header24 shr 18) and 31) / 31f
        val hasAlpha = (header24 shr 23) != 0
        val pScale = ((header16 shr 3) and 63) / 63f
        val qScale = ((header16 shr 9) and 63) / 63f
        val isLandscape = (header16 shr 15) != 0
        val lx = max(3, if (isLandscape) (if (hasAlpha) 5 else 7) else (header16 and 7))
        val ly = max(3, if (isLandscape) (header16 and 7) else (if (hasAlpha) 5 else 7))
        val aDc = if (hasAlpha) (hash[5].toInt() and 15) / 15f else 1f
        val aScale = if (hasAlpha) ((hash[5].toInt() and 0xFF) shr 4) / 15f else 0f

        val acStart = if (hasAlpha) 6 else 5
        var acIndex = 0
        fun decodeChannel(nx: Int, ny: Int, scale: Float): FloatArray {
            val out = ArrayList<Float>(nx * ny)
            for (cy in 0 until ny) {
                var cx = if (cy > 0) 0 else 1
                while (cx * ny < nx * (ny - cy)) {
                    val b = hash[acStart + (acIndex shr 1)].toInt() and 0xFF
                    val nibble = (b shr ((acIndex and 1) * 4)) and 15
                    out.add((nibble / 7.5f - 1f) * scale)
                    acIndex++
                    cx++
                }
            }
            return out.toFloatArray()
        }

        val lAc = decodeChannel(lx, ly, lScale)
        val pAc = decodeChannel(3, 3, pScale * 1.25f)
        val qAc = decodeChannel(3, 3, qScale * 1.25f)
        val aAc = if (hasAlpha) decodeChannel(5, 5, aScale) else FloatArray(0)

        val ratio = lx.toFloat() / ly.toFloat()
        val w = (if (ratio > 1f) 32f else 32f * ratio).roundToInt().coerceAtLeast(1)
        val h = (if (ratio > 1f) 32f / ratio else 32f).roundToInt().coerceAtLeast(1)
        val rgba = ByteArray(w * h * 4)
        val fx = FloatArray(7)
        val fy = FloatArray(7)

        var idx = 0
        for (y in 0 until h) {
            for (x in 0 until w) {
                var l = lDc; var p = pDc; var q = qDc; var a = aDc
                for (cx in 0 until max(lx, if (hasAlpha) 5 else 3)) fx[cx] = cos(PI / w * (x + 0.5) * cx).toFloat()
                for (cy in 0 until max(ly, if (hasAlpha) 5 else 3)) fy[cy] = cos(PI / h * (y + 0.5) * cy).toFloat()
                var j = 0
                for (cy in 0 until ly) {
                    val fy2 = fy[cy] * 2f
                    var cx = if (cy > 0) 0 else 1
                    while (cx * ly < lx * (ly - cy)) {
                        l += lAc[j++] * fx[cx] * fy2
                        cx++
                    }
                }
                var jp = 0; var jq = 0
                for (cy in 0 until 3) {
                    val fy2 = fy[cy] * 2f
                    var cx = if (cy > 0) 0 else 1
                    while (cx < 3 - cy) {
                        val f = fx[cx] * fy2
                        p += pAc[jp++] * f
                        q += qAc[jq++] * f
                        cx++
                    }
                }
                if (hasAlpha) {
                    var ja = 0
                    for (cy in 0 until 5) {
                        val fy2 = fy[cy] * 2f
                        var cx = if (cy > 0) 0 else 1
                        while (cx < 5 - cy) {
                            a += aAc[ja++] * fx[cx] * fy2
                            cx++
                        }
                    }
                }
                val b = l - 2f / 3f * p
                val r = (3f * l - b + q) / 2f
                val g = r - q
                rgba[idx++] = (max(0f, min(1f, r)) * 255f).roundToInt().toByte()
                rgba[idx++] = (max(0f, min(1f, g)) * 255f).roundToInt().toByte()
                rgba[idx++] = (max(0f, min(1f, b)) * 255f).roundToInt().toByte()
                rgba[idx++] = (max(0f, min(1f, a)) * 255f).roundToInt().toByte()
            }
        }
        return Triple(w, h, rgba)
    }
}
