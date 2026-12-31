package com.oxsteed.auth

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Refresh-token storage: AES-256-GCM with a non-exportable Android Keystore
 * key; only ciphertext + IV sit in SharedPreferences. The access token is
 * never persisted (memory only, 15-minute JWT). Any decrypt failure clears
 * the stored value and reads as signed out: money-adjacent code fails closed.
 */
object TokenCrypto {
    fun encrypt(key: SecretKey, plaintext: String): Pair<ByteArray, ByteArray> {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key)
        return cipher.iv to cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8))
    }

    fun decrypt(key: SecretKey, iv: ByteArray, ciphertext: ByteArray): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
        return String(cipher.doFinal(ciphertext), Charsets.UTF_8)
    }
}

class TokenStore(context: Context) {
    private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun saveRefreshToken(token: String) {
        val (iv, ciphertext) = TokenCrypto.encrypt(key(), token)
        check(prefs.edit()
            .putString(KEY_IV, Base64.encodeToString(iv, Base64.NO_WRAP))
            .putString(KEY_CT, Base64.encodeToString(ciphertext, Base64.NO_WRAP))
            .commit()) { "Unable to persist refreshed session" }
    }

    fun loadRefreshToken(): String? {
        val iv = prefs.getString(KEY_IV, null) ?: return null
        val ct = prefs.getString(KEY_CT, null) ?: return null
        return try {
            TokenCrypto.decrypt(
                key(),
                Base64.decode(iv, Base64.NO_WRAP),
                Base64.decode(ct, Base64.NO_WRAP),
            ).ifBlank { null }
        } catch (_: Exception) {
            clear()
            null
        }
    }

    fun clear() {
        check(prefs.edit().remove(KEY_IV).remove(KEY_CT).commit()) { "Unable to clear stored session" }
    }

    private fun key(): SecretKey {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keyStore.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(
                ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return generator.generateKey()
    }

    private companion object {
        const val PREFS = "oxsteed_session"
        const val ALIAS = "oxsteed_refresh_token_key"
        const val KEY_IV = "refresh_iv"
        const val KEY_CT = "refresh_ct"
    }
}
