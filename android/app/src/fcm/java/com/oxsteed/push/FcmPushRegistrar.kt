package com.oxsteed.push

import android.content.Context
import com.google.firebase.messaging.FirebaseMessaging
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

/**
 * Compiled only when app/google-services.json is present. Instantiated via
 * reflection from PushRegistrars so the no-Firebase build never references it.
 */
class FcmPushRegistrar(@Suppress("UNUSED_PARAMETER") context: Context) : PushRegistrar {
    override val available: Boolean = true

    override suspend fun currentToken(): String? = suspendCancellableCoroutine { cont ->
        FirebaseMessaging.getInstance().token
            .addOnSuccessListener { token -> if (cont.isActive) cont.resume(token) }
            .addOnFailureListener { if (cont.isActive) cont.resume(null) }
    }
}
