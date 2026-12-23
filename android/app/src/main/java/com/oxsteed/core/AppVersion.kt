package com.oxsteed.core

import com.oxsteed.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Force-upgrade gate (audit HIGH7): the server names the minimum
 * supported Android version at /api/app-version/android. Below it, the
 * app shows an update screen instead of running a money client that can
 * never be retired. Any failure to check (offline, 5xx, bad payload)
 * fails OPEN: an unreachable version endpoint must never hard-block
 * every user, which is exactly the failure the old 0.1.0-vs-1.0.0
 * mismatch would have caused if wired naively.
 */
data class AppVersionGate(val updateRequired: Boolean, val updateUrl: String?)

fun compareVersions(a: String, b: String): Int {
    val pa = a.split('.').map { it.toIntOrNull() ?: 0 }
    val pb = b.split('.').map { it.toIntOrNull() ?: 0 }
    for (i in 0 until maxOf(pa.size, pb.size)) {
        val d = (pa.getOrElse(i) { 0 }) - (pb.getOrElse(i) { 0 })
        if (d != 0) return d
    }
    return 0
}

suspend fun checkAppVersion(
    currentVersion: String = BuildConfig.VERSION_NAME,
    baseUrl: String = BuildConfig.API_BASE_URL,
): AppVersionGate = withContext(Dispatchers.IO) {
    try {
        val conn = URL("$baseUrl/app-version/android").openConnection() as HttpURLConnection
        conn.connectTimeout = 5000
        conn.readTimeout = 5000
        if (conn.responseCode != 200) return@withContext AppVersionGate(false, null)
        val json = JSONObject(conn.inputStream.bufferedReader().readText())
        val min = json.optString("min_version")
        if (min.isBlank()) return@withContext AppVersionGate(false, null)
        AppVersionGate(
            updateRequired = compareVersions(currentVersion, min) < 0,
            updateUrl = json.optString("update_url").ifBlank { null },
        )
    } catch (_: Exception) {
        AppVersionGate(false, null)
    }
}
