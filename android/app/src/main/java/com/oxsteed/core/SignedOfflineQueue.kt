package com.oxsteed.core

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import org.json.JSONArray
import org.json.JSONObject
import java.math.BigInteger
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.time.Instant
import java.util.UUID

/**
 * The one signed offline queue for operator surfaces (D-2883), the Android
 * leg of the web core in client/src/lib/signedOfflineQueue.js. Runner
 * custody events (D-2337..D-2340) and portal punches (D-2345..D-2348)
 * share this implementation and the server verifies the exact same
 * canonical bytes: sorted-key JSON, payload hash, hash chain, ECDSA
 * P-256 signature in raw r||s base64url.
 *
 * Signed does not mean trusted and queued does not mean confirmed: the
 * server re-checks actor, scope, state and timing on sync, and anything
 * it cannot prove comes back as a named conflict, never applied and
 * never silently dropped. Money, assignment, cancel and settlement are
 * never queued (D-2338); a staff PIN and a customer proof code are
 * never queued either (D-2345, D-2358) and are stripped here as defense
 * in depth before anything is signed or stored.
 *
 * The device private key is generated inside the Android Keystore and
 * never leaves it; the server stores only the public JWK. Queue state
 * is encrypted at rest (SecureStore) and scoped to kind + scope + user,
 * so a shared phone never mixes two people's queues.
 */
object SignedQueueCrypto {
    /** Canonical JSON: sorted keys at every depth, byte-identical to the server. */
    fun canonicalJson(value: Any?): String = when (value) {
        null, JSONObject.NULL -> "null"
        is JSONObject -> {
            val keys = mutableListOf<String>()
            val iterator = value.keys()
            while (iterator.hasNext()) keys += iterator.next()
            keys.sorted().joinToString(",", "{", "}") { key ->
                "${quote(key)}:${canonicalJson(value.opt(key))}"
            }
        }
        is JSONArray -> (0 until value.length()).joinToString(",", "[", "]") { index ->
            canonicalJson(value.opt(index))
        }
        is String -> quote(value)
        is Boolean -> value.toString()
        is Int, is Long -> value.toString()
        is Double -> {
            // Payloads carry integers only; a fractional double would
            // serialize differently across runtimes, so refuse it.
            require(value == Math.floor(value) && !value.isInfinite()) {
                "signed payload numbers must be integers"
            }
            value.toLong().toString()
        }
        else -> quote(value.toString())
    }

    private fun quote(text: String): String {
        val out = StringBuilder("\"")
        for (ch in text) {
            when (ch) {
                '"' -> out.append("\\\"")
                '\\' -> out.append("\\\\")
                '\n' -> out.append("\\n")
                '\r' -> out.append("\\r")
                '\t' -> out.append("\\t")
                '\b' -> out.append("\\b")
                '\u000C' -> out.append("\\f")
                else -> if (ch.code < 0x20) {
                    out.append(String.format("\\u%04x", ch.code))
                } else {
                    out.append(ch)
                }
            }
        }
        return out.append('"').toString()
    }

    fun sha256Hex(text: String): String =
        MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }

    fun payloadHash(payload: JSONObject): String = sha256Hex(canonicalJson(payload))

    /**
     * The exact bytes the device signs: v1 plus the event without its
     * signature. Scope fields (runner restaurant_id + task_id, portal
     * business_id) ride inside the event, exactly as the server builds
     * them in canonicalSigningPayload.
     */
    fun signingPayload(event: JSONObject): String {
        val unsigned = JSONObject()
        val keys = event.keys()
        while (keys.hasNext()) {
            val key = keys.next()
            if (key != "signature") unsigned.put(key, event.opt(key))
        }
        unsigned.put("v", 1)
        return canonicalJson(unsigned)
    }

    fun eventHash(event: JSONObject): String = sha256Hex(signingPayload(event))

    /** ECDSA DER signature to raw r||s (ieee-p1363), 32 bytes each for P-256. */
    fun derToRaw(der: ByteArray, partSize: Int = 32): ByteArray {
        require(der.size >= 8 && der[0] == 0x30.toByte()) { "not a DER signature" }
        var offset = 2
        if (der[1].toInt() and 0x80 != 0) offset += der[1].toInt() and 0x7f
        fun readPart(): ByteArray {
            require(der[offset] == 0x02.toByte()) { "not a DER integer" }
            val length = der[offset + 1].toInt() and 0xff
            val start = offset + 2
            offset = start + length
            val raw = der.copyOfRange(start, start + length)
            val trimmed = raw.dropWhile { it == 0.toByte() }.toByteArray()
            require(trimmed.size <= partSize) { "ECDSA part too large" }
            return ByteArray(partSize - trimmed.size) + trimmed
        }
        return readPart() + readPart()
    }

    fun base64Url(bytes: ByteArray): String =
        java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
}

/** Signs canonical text, returning base64url raw r||s. */
fun interface QueueSigner {
    fun sign(text: String): String
}

data class SignedQueueState(
    val deviceId: String,
    val sequence: Long = 0,
    val lastHash: String? = null,
    val pending: List<JSONObject> = emptyList(),
    val conflicts: List<JSONObject> = emptyList(),
) {
    fun toJson(): JSONObject = JSONObject()
        .put("device_id", deviceId)
        .put("sequence", sequence)
        .put("last_hash", lastHash ?: JSONObject.NULL)
        .put("pending", JSONArray().apply { pending.forEach { put(it) } })
        .put("conflicts", JSONArray().apply { conflicts.forEach { put(it) } })

    companion object {
        fun fromJson(o: JSONObject): SignedQueueState? {
            val deviceId = o.optString("device_id").ifBlank { return null }
            fun objects(key: String): List<JSONObject> {
                val array = o.optJSONArray(key) ?: return emptyList()
                return (0 until array.length()).mapNotNull { array.optJSONObject(it) }
            }
            return SignedQueueState(
                deviceId = deviceId,
                sequence = o.optLong("sequence"),
                lastHash = o.optString("last_hash").ifBlank { null },
                pending = objects("pending"),
                conflicts = objects("conflicts"),
            )
        }
    }
}

/** Pure queue operations, unit-tested without Android. */
object SignedQueue {
    private val SECRET_FIELDS = listOf("staff_pin", "pin", "code", "proof_code", "agent_code")

    fun cleanPayload(payload: JSONObject): JSONObject {
        val clean = JSONObject()
        val keys = payload.keys()
        while (keys.hasNext()) {
            val key = keys.next()
            if (key !in SECRET_FIELDS) clean.put(key, payload.opt(key))
        }
        return clean
    }

    fun queueEvent(
        state: SignedQueueState,
        scopeFields: JSONObject,
        action: String,
        payload: JSONObject,
        signer: QueueSigner,
        clientTs: String = Instant.now().toString(),
        eventId: String = UUID.randomUUID().toString(),
    ): Pair<SignedQueueState, JSONObject> {
        val clean = cleanPayload(payload)
        val sequence = state.sequence + 1
        val event = JSONObject()
            .put("event_id", eventId)
            .put("device_id", state.deviceId)
        val scopeKeys = scopeFields.keys()
        while (scopeKeys.hasNext()) {
            val key = scopeKeys.next()
            event.put(key, scopeFields.opt(key))
        }
        event.put("action", action)
            .put("payload", clean)
            .put("payload_hash", SignedQueueCrypto.payloadHash(clean))
            .put("prev_hash", state.lastHash ?: JSONObject.NULL)
            .put("sequence", sequence)
            .put("client_ts", clientTs)
        event.put("signature", signer.sign(SignedQueueCrypto.signingPayload(event)))
        val next = state.copy(
            sequence = sequence,
            lastHash = SignedQueueCrypto.eventHash(event),
            pending = state.pending + event,
        )
        return next to event
    }

    /**
     * Re-anchor to the server chain head only when nothing is pending
     * locally; pending events already chain from the local head (D-2340).
     */
    fun markRegistered(state: SignedQueueState, serverDevice: JSONObject?): SignedQueueState {
        if (state.pending.isNotEmpty() || serverDevice == null) return state
        return state.copy(
            sequence = serverDevice.optLong("last_sequence", state.sequence),
            lastHash = serverDevice.optString("last_event_hash").ifBlank { null },
        )
    }

    /**
     * Fold sync results back: applied and duplicate leave the queue,
     * conflicts and rejections stay visible with their reason, events
     * the server did not answer for stay pending. Then re-anchor.
     */
    fun applySyncResults(
        state: SignedQueueState,
        results: JSONArray,
        serverDevice: JSONObject?,
    ): SignedQueueState {
        val byId = mutableMapOf<String, JSONObject>()
        for (i in 0 until results.length()) {
            val result = results.optJSONObject(i) ?: continue
            byId[result.optString("event_id")] = result
        }
        val pending = mutableListOf<JSONObject>()
        val conflicts = state.conflicts.toMutableList()
        for (event in state.pending) {
            val result = byId[event.optString("event_id")]
            when {
                result == null -> pending += event
                result.optString("result") == "applied" ||
                    result.optString("result") == "duplicate" -> Unit
                else -> conflicts += JSONObject(event.toString())
                    .put("sync_result", result.optString("result"))
                    .put("reason", result.optString("reason").ifBlank { JSONObject.NULL })
            }
        }
        val next = state.copy(pending = pending, conflicts = conflicts.takeLast(50))
        return if (pending.isEmpty()) markRegistered(next, serverDevice) else next
    }
}

/**
 * Keystore-backed device key plus encrypted queue state for one
 * kind + scope + user. The private key never leaves the Keystore.
 */
class OperatorQueueStore(context: Context) {
    private val store = SecureStore(context, PREFS, ALIAS)

    fun load(kind: String, scopeId: Long, userId: String): SignedQueueState {
        val saved = store.get(key(kind, scopeId, userId))
            ?.let { runCatching { JSONObject(it) }.getOrNull() }
            ?.let { SignedQueueState.fromJson(it) }
        if (saved != null) return saved
        val fresh = SignedQueueState(deviceId = UUID.randomUUID().toString())
        save(kind, scopeId, userId, fresh)
        return fresh
    }

    fun save(kind: String, scopeId: Long, userId: String, state: SignedQueueState) {
        store.put(key(kind, scopeId, userId), state.toJson().toString())
    }

    fun signer(kind: String, scopeId: Long, userId: String): QueueSigner {
        val privateKey = keyPair(kind, scopeId, userId).first
        return QueueSigner { text ->
            val signature = Signature.getInstance("SHA256withECDSA")
            signature.initSign(privateKey)
            signature.update(text.toByteArray(Charsets.UTF_8))
            SignedQueueCrypto.base64Url(SignedQueueCrypto.derToRaw(signature.sign()))
        }
    }

    /** Public JWK the server registers; x/y are 32-byte big-endian, base64url. */
    fun publicKeyJwk(kind: String, scopeId: Long, userId: String): JSONObject {
        val publicKey = keyPair(kind, scopeId, userId).second
        fun coordinate(value: BigInteger): String {
            val raw = value.toByteArray().dropWhile { it == 0.toByte() }.toByteArray()
            return SignedQueueCrypto.base64Url(ByteArray(32 - raw.size) + raw)
        }
        return JSONObject()
            .put("kty", "EC")
            .put("crv", "P-256")
            .put("x", coordinate(publicKey.w.affineX))
            .put("y", coordinate(publicKey.w.affineY))
    }

    private fun keyPair(kind: String, scopeId: Long, userId: String): Pair<PrivateKey, ECPublicKey> {
        val alias = "oxsteed_op_${kind}_${scopeId}_$userId"
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keyStore.getEntry(alias, null) as? KeyStore.PrivateKeyEntry)?.let { entry ->
            return entry.privateKey to entry.certificate.publicKey as ECPublicKey
        }
        val generator = KeyPairGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore",
        )
        generator.initialize(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .build()
        )
        val pair = generator.generateKeyPair()
        return pair.private to pair.public as ECPublicKey
    }

    private fun key(kind: String, scopeId: Long, userId: String) = "q_${kind}_${scopeId}_$userId"

    private companion object {
        const val PREFS = "oxsteed_operator_queues"
        const val ALIAS = "oxsteed_operator_queues_key"
    }
}
