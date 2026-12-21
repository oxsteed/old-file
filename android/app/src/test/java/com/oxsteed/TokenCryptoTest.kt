package com.oxsteed

import com.oxsteed.auth.TokenCrypto
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import javax.crypto.KeyGenerator

class TokenCryptoTest {
    @Test fun aesGcmRoundTripAndTamperFails() {
        val key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        val (iv, ciphertext) = TokenCrypto.encrypt(key, "refresh-token-value")
        assertFalse(String(ciphertext, Charsets.UTF_8).contains("refresh-token-value"))
        assertEquals("refresh-token-value", TokenCrypto.decrypt(key, iv, ciphertext))
        val tampered = ciphertext.copyOf().also { it[0] = (it[0] + 1).toByte() }
        var threw = false
        try {
            TokenCrypto.decrypt(key, iv, tampered)
        } catch (_: Exception) {
            threw = true
        }
        assertEquals(true, threw)
    }
}
