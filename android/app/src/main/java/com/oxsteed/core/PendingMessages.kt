package com.oxsteed.core

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.oxsteed.auth.TokenCrypto
import org.json.JSONArray
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * Offline honesty for Messages: a message that could not reach the server is
 * kept on the phone, labeled waiting, and retried with the same client
 * idempotency key (the server replays instead of double-sending). It is
 * never shown as sent. The queue is encrypted at rest with a Keystore key,
 * scoped to the signed-in user so a different account never sees or replays
 * another person's unsent messages, and cleared on sign-out.
 */
enum class PendingState { WAITING, FAILED }

data class PendingMessage(
    val clientId: String,
    val conversationId: String,
    val content: String,
    val createdAtMillis: Long,
    val state: PendingState = PendingState.WAITING,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("clientId", clientId)
        .put("conversationId", conversationId)
        .put("content", content)
        .put("createdAtMillis", createdAtMillis)
        .put("state", state.name)

    companion object {
        fun fromJson(o: JSONObject): PendingMessage? {
            val clientId = o.optString("clientId").ifBlank { return null }
            val conversationId = o.optString("conversationId").ifBlank { return null }
            val content = o.optString("content").ifBlank { return null }
            return PendingMessage(
                clientId = clientId,
                conversationId = conversationId,
                content = content,
                createdAtMillis = o.optLong("createdAtMillis"),
                state = if (o.optString("state") == PendingState.FAILED.name) {
                    PendingState.FAILED
                } else {
                    PendingState.WAITING
                },
            )
        }
    }
}

/** Pure queue operations, unit-tested without Android. */
object PendingQueue {
    fun enqueue(queue: List<PendingMessage>, message: PendingMessage): List<PendingMessage> =
        if (queue.any { it.clientId == message.clientId }) queue else queue + message

    fun remove(queue: List<PendingMessage>, clientId: String): List<PendingMessage> =
        queue.filterNot { it.clientId == clientId }

    fun markFailed(queue: List<PendingMessage>, clientId: String): List<PendingMessage> =
        queue.map { if (it.clientId == clientId) it.copy(state = PendingState.FAILED) else it }

    fun forConversation(queue: List<PendingMessage>, conversationId: String): List<PendingMessage> =
        queue.filter { it.conversationId == conversationId }
            .sortedBy { it.createdAtMillis }

    fun serialize(queue: List<PendingMessage>): String =
        JSONArray().apply { queue.forEach { put(it.toJson()) } }.toString()

    fun deserialize(text: String?): List<PendingMessage> {
        if (text.isNullOrBlank()) return emptyList()
        return try {
            JSONArray(text).mapObjects(PendingMessage::fromJson)
        } catch (_: Exception) {
            emptyList()
        }
    }
}

/** AES-256-GCM Keystore-backed string storage, same discipline as TokenStore. */
class SecureStore(context: Context, private val prefsName: String, private val alias: String) {
    private val prefs = context.getSharedPreferences(prefsName, Context.MODE_PRIVATE)

    fun put(key: String, value: String) {
        val (iv, ciphertext) = TokenCrypto.encrypt(secretKey(), value)
        prefs.edit()
            .putString("${key}_iv", Base64.encodeToString(iv, Base64.NO_WRAP))
            .putString("${key}_ct", Base64.encodeToString(ciphertext, Base64.NO_WRAP))
            .apply()
    }

    // Persist cart acknowledgement and removal of its money attempt in one
    // SharedPreferences transaction so a crash cannot apply only one half.
    fun putBatch(values: Map<String, String?>) {
        val editor = prefs.edit()
        for ((key, value) in values) {
            if (value == null) {
                editor.remove("${key}_iv").remove("${key}_ct")
            } else {
                val (iv, ciphertext) = TokenCrypto.encrypt(secretKey(), value)
                editor.putString("${key}_iv", Base64.encodeToString(iv, Base64.NO_WRAP))
                    .putString("${key}_ct", Base64.encodeToString(ciphertext, Base64.NO_WRAP))
            }
        }
        check(editor.commit()) { "Unable to persist checkout reconciliation" }
    }

    fun get(key: String): String? {
        val iv = prefs.getString("${key}_iv", null) ?: return null
        val ct = prefs.getString("${key}_ct", null) ?: return null
        return try {
            TokenCrypto.decrypt(
                secretKey(),
                Base64.decode(iv, Base64.NO_WRAP),
                Base64.decode(ct, Base64.NO_WRAP),
            ).ifBlank { null }
        } catch (_: Exception) {
            remove(key)
            null
        }
    }

    fun remove(key: String) {
        prefs.edit().remove("${key}_iv").remove("${key}_ct").apply()
    }

    private fun secretKey(): SecretKey {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keyStore.getEntry(alias, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(
                alias,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return generator.generateKey()
    }
}

class PendingMessageStore(context: Context) {
    private val store = SecureStore(context, PREFS, ALIAS)

    fun load(userId: String): List<PendingMessage> =
        PendingQueue.deserialize(store.get(key(userId)))

    fun save(userId: String, queue: List<PendingMessage>) {
        if (queue.isEmpty()) store.remove(key(userId))
        else store.put(key(userId), PendingQueue.serialize(queue))
    }

    fun clear(userId: String) = store.remove(key(userId))

    private fun key(userId: String) = "pending_$userId"

    private companion object {
        const val PREFS = "oxsteed_pending_messages"
        const val ALIAS = "oxsteed_pending_messages_key"
    }
}

/**
 * FCM token rotated while signed out (or before registration could run).
 * Stored encrypted and registered on the next session adopt; cleared after
 * a successful registration. Without google-services.json nothing writes
 * here and push stays honestly unavailable.
 */
object PendingPushToken {
    private const val KEY = "pending_push_token"

    fun save(context: Context, token: String) =
        SecureStore(context, PREFS, ALIAS).put(KEY, token)

    fun load(context: Context): String? =
        SecureStore(context, PREFS, ALIAS).get(KEY)

    fun clear(context: Context) =
        SecureStore(context, PREFS, ALIAS).remove(KEY)

    private const val PREFS = "oxsteed_push"
    private const val ALIAS = "oxsteed_push_key"
}
