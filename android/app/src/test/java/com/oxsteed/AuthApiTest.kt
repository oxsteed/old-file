package com.oxsteed

import com.oxsteed.auth.ApiException
import com.oxsteed.auth.AuthApi
import com.oxsteed.auth.AuthUser
import com.oxsteed.auth.HttpTransport
import com.oxsteed.auth.LoginResult
import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** Contract tests pinning the Android client to the existing server shapes. */
class AuthApiTest {
    private class FakeTransport(
        val responses: ArrayDeque<Pair<Int, String>>,
    ) : HttpTransport {
        val calls = mutableListOf<Triple<String, String, String?>>()
        var lastHeaders: Map<String, String> = emptyMap()
        override fun execute(
            method: String, url: String, headers: Map<String, String>, body: String?,
        ): Pair<Int, String> {
            calls += Triple(method, url, body)
            lastHeaders = headers
            return responses.removeFirst()
        }
    }

    private val sessionJson = """
        {"success":true,"user":{"id":7,"first_name":"Ana","last_name":"Lee",
        "email":"ana@example.com","role":"customer","default_mode":"customer",
        "email_verified":true},"accessToken":"a-token","refreshToken":"r-token"}
    """.trimIndent()

    @Test fun uuidAccountsRemainDistinctAndMissingIdFailsClosed() {
        val a = "ca5e0535-6f4f-4ebd-a147-d5c3b0752391"
        val b = "66c26118-51b9-4509-b4e7-08a26fde02f6"
        assertEquals(a, AuthUser.fromJson(JSONObject().put("id", a)).id)
        assertEquals(b, AuthUser.fromJson(JSONObject().put("id", b)).id)
        assertEquals("7", AuthUser.fromJson(JSONObject().put("id", 7)).id)
        for (invalid in listOf(JSONObject(), JSONObject().put("id", JSONObject.NULL), JSONObject().put("id", 0))) {
            try {
                AuthUser.fromJson(invalid)
                fail("Ambiguous account ID accepted")
            } catch (_: ApiException) { }
        }
    }

    @Test fun loginSendsNativeHeaderAndSignature() = runTest {
        val fake = FakeTransport(ArrayDeque(listOf(200 to sessionJson)))
        val api = AuthApi("https://oxsteed.com/api", fake)
        val result = api.login(" Ana@Example.com ", "secret", "Ana Lee", rememberMe = true)
        assertTrue(result is LoginResult.SignedIn)
        assertEquals("android", fake.lastHeaders["X-OxSteed-Client"])
        val (method, url, body) = fake.calls.single()
        assertEquals("POST", method)
        assertEquals("https://oxsteed.com/api/auth/login", url)
        val sent = JSONObject(body!!)
        assertEquals("ana@example.com", sent.getString("email"))
        assertEquals(true, sent.getBoolean("termsAgreed"))
        assertEquals("Ana Lee", sent.getString("agreementName"))
        assertEquals(true, sent.getBoolean("rememberMe"))
    }

    @Test fun loginTwoFactorBranch() = runTest {
        val fake = FakeTransport(
            ArrayDeque(listOf(200 to """{"requiresTwoFactor":true,"mfaToken":"mfa-1"}"""))
        )
        val result = AuthApi("https://x/api", fake).login("a@b.co", "pw", "A B", false)
        assertTrue(result is LoginResult.TwoFactorRequired)
        assertEquals("mfa-1", (result as LoginResult.TwoFactorRequired).mfaToken)
    }

    @Test fun refreshRotatesAndMeParses() = runTest {
        val fake = FakeTransport(
            ArrayDeque(
                listOf(
                    200 to sessionJson,
                    200 to """{"success":true,"user":{"id":7,"email":"ana@example.com","default_mode":"restaurant_runner","business_name":"Taqueria Sol"}}""",
                )
            )
        )
        val api = AuthApi("https://x/api", fake)
        val session = api.refresh("old-refresh")
        assertEquals("r-token", session.refreshToken)
        assertEquals("""{"refreshToken":"old-refresh"}""", fake.calls[0].third)
        val me = api.me(session.accessToken)
        assertEquals("Bearer a-token", fake.lastHeaders["Authorization"])
        assertEquals("Taqueria Sol", me.businessName)
    }

    @Test fun switchModeNoopHasNoTokens() = runTest {
        val fake = FakeTransport(
            ArrayDeque(listOf(200 to """{"success":true,"user":{"id":7,"default_mode":"customer"}}"""))
        )
        val (user, rotated) = AuthApi("https://x/api", fake).switchMode("a", "customer")
        assertEquals("customer", user.defaultMode)
        assertEquals(null, rotated)
    }

    @Test fun otpIsVerificationOnly() = runTest {
        val fake = FakeTransport(
            ArrayDeque(listOf(200 to """{"message":"OTP sent"}""", 200 to """{"message":"Email verified"}"""))
        )
        val api = AuthApi("https://x/api", fake)
        api.requestOtp("ana@example.com")
        api.verifyOtp("ana@example.com", "123456")
        assertEquals("https://x/api/auth/otp/request", fake.calls[0].second)
        assertEquals("https://x/api/auth/otp/verify", fake.calls[1].second)
    }

    @Test fun errorMessageSurfaces() = runTest {
        val fake = FakeTransport(
            ArrayDeque(listOf(401 to """{"error":"Invalid email or password"}"""))
        )
        try {
            AuthApi("https://x/api", fake).login("a@b.co", "pw", "A B", false)
            fail("expected ApiException")
        } catch (e: ApiException) {
            assertEquals(401, e.status)
            assertEquals("Invalid email or password", e.serverMessage)
        }
    }

    @Test fun pushTokenShapeMatchesMobileRoute() = runTest {
        val fake = FakeTransport(ArrayDeque(listOf(200 to """{"success":true}""")))
        AuthApi("https://x/api", fake).registerPushToken("a", "fcm-token", "0.1.0")
        val sent = JSONObject(fake.calls.single().third!!)
        assertEquals("fcm", sent.getString("provider"))
        assertEquals("android", sent.getString("platform"))
        assertEquals("fcm-token", sent.getString("token"))
    }
}
