package com.oxsteed.push

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import com.oxsteed.BuildConfig
import com.oxsteed.R

/**
 * Push registration seam. The FCM implementation lives in src/fcm and is
 * compiled only when app/google-services.json exists (see app/build.gradle.kts).
 * Without it, [create] returns the no-op registrar and the UI reports push as
 * unavailable instead of pretending. Token delivery to the server goes
 * through the existing POST /api/mobile/push-token leg.
 */
interface PushRegistrar {
    val available: Boolean
    /** Fetch the current device token, or null when unavailable. */
    suspend fun currentToken(): String?
}

object NoOpPushRegistrar : PushRegistrar {
    override val available: Boolean = false
    override suspend fun currentToken(): String? = null
}

object PushRegistrars {
    fun create(context: Context): PushRegistrar {
        if (!BuildConfig.FCM_ENABLED) return NoOpPushRegistrar
        return try {
            val cls = Class.forName("com.oxsteed.push.FcmPushRegistrar")
            cls.getConstructor(Context::class.java).newInstance(context.applicationContext)
                as PushRegistrar
        } catch (_: Exception) {
            NoOpPushRegistrar
        }
    }

    /** Channels per notification class (spec section 3); safe without FCM. */
    fun ensureChannels(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        val channels = listOf(
            Triple(CHANNEL_ORDERS, R.string.channel_orders, NotificationManager.IMPORTANCE_HIGH),
            Triple(CHANNEL_MESSAGES, R.string.channel_messages, NotificationManager.IMPORTANCE_HIGH),
            Triple(CHANNEL_JOBS, R.string.channel_jobs, NotificationManager.IMPORTANCE_DEFAULT),
            Triple(CHANNEL_MONEY, R.string.channel_money, NotificationManager.IMPORTANCE_HIGH),
            Triple(CHANNEL_SYSTEM, R.string.channel_system, NotificationManager.IMPORTANCE_LOW),
        )
        channels.forEach { (id, nameRes, importance) ->
            manager.createNotificationChannel(
                NotificationChannel(id, context.getString(nameRes), importance)
            )
        }
    }

    const val CHANNEL_ORDERS = "orders"
    const val CHANNEL_MESSAGES = "messages"
    const val CHANNEL_JOBS = "jobs"
    const val CHANNEL_MONEY = "money"
    const val CHANNEL_SYSTEM = "system"
}
