package com.oxsteed.push

import android.Manifest
import android.app.NotificationManager
import android.content.pm.PackageManager
import android.os.Build
import android.app.PendingIntent
import android.content.Intent
import androidx.core.app.NotificationCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.oxsteed.MainActivity
import com.oxsteed.R
import com.oxsteed.core.PendingPushToken

/**
 * Compiled only when app/google-services.json is present. Declared in the
 * main manifest (inert without Firebase: nothing delivers MESSAGING_EVENT).
 * Deep-links into the app; the server payload names the channel class.
 * Token rotation: onNewToken cannot call the API without a session, so it
 * stores the token encrypted and SessionManager registers it on the next
 * session adopt. It never fakes a registration.
 */
class OxSteedMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        PendingPushToken.save(applicationContext, token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val title = message.notification?.title ?: message.data["title"] ?: return
        val body = message.notification?.body ?: message.data["body"]
        val channel = when (message.data["channel"]) {
            PushRegistrars.CHANNEL_ORDERS -> PushRegistrars.CHANNEL_ORDERS
            PushRegistrars.CHANNEL_MESSAGES -> PushRegistrars.CHANNEL_MESSAGES
            PushRegistrars.CHANNEL_JOBS -> PushRegistrars.CHANNEL_JOBS
            PushRegistrars.CHANNEL_MONEY -> PushRegistrars.CHANNEL_MONEY
            else -> PushRegistrars.CHANNEL_SYSTEM
        }
        PushRegistrars.ensureChannels(this)
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            (message.data["deep_link"] ?: message.data["url"])?.let { putExtra(EXTRA_DEEP_LINK, it) }
        }
        val pending = PendingIntent.getActivity(
            this, message.messageId.hashCode(), intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = NotificationCompat.Builder(this, channel)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(body)
            .setAutoCancel(true)
            .setContentIntent(pending)
            .build()
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) return
        getSystemService(NotificationManager::class.java)
            ?.notify(message.messageId.hashCode(), notification)
    }

    companion object { const val EXTRA_DEEP_LINK = "deep_link" }
}
