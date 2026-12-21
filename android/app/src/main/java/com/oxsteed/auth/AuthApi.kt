package com.oxsteed.auth

import com.oxsteed.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/**
 * Client for the existing OxSteed auth API (server/routes/auth.js,
 * server/routes/userPasskeys.js, server/routes/mobile.js). No Android-only
 * backend. Native callers send X-OxSteed-Client: android so the server
 * returns body tokens (server/utils/authCookies.js bodyTokens); web keeps
 * httpOnly cookies only.
 *
 * Contract notes verified against the server:
 * - POST /auth/login {email,password,termsAgreed,agreementName,rememberMe}
 *   -> {user,accessToken,refreshToken} or {requiresTwoFactor,mfaToken}.
 *   Non-admins must type their full registered name as the signature.
 * - POST /auth/login/2fa {mfaToken,token,isBackupCode} -> session.
 * - POST /passkeys/authentication/options {email} -> {options,token};
 *   POST /passkeys/authentication/verify {token,response,termsAgreed,
 *   agreementName} -> session or {requiresTwoFactor,mfaToken}.
 * - POST /auth/otp/request {email} and /auth/otp/verify {email,otp} verify
 *   the email address only. They do NOT mint a session; the UI says so.
 * - POST /auth/refresh {refreshToken} rotates both tokens.
 * - POST /auth/logout {refreshToken} + Bearer access token.
 * - GET /auth/me (Bearer) -> {user}.
 * - POST /auth/switch-role {mode} -> {user,accessToken,refreshToken}
 *   (tokens omitted on a no-op switch; the calling session is revoked and
 *   replaced, so rotated tokens must be stored).
 * - POST/DELETE /mobile/push-token {token,provider:"fcm",platform:"android"}.
 */
interface HttpTransport {
    /** Returns status to body. Throws IOException on network failure. */
    fun execute(method: String, url: String, headers: Map<String, String>, body: String?): Pair<Int, String>
}

class UrlConnectionTransport : HttpTransport {
    override fun execute(method: String, url: String, headers: Map<String, String>, body: String?): Pair<Int, String> {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = method
            conn.connectTimeout = 15_000
            conn.readTimeout = 20_000
            headers.forEach { (k, v) -> conn.setRequestProperty(k, v) }
            if (body != null) {
                conn.doOutput = true
                conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            }
            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
            return status to text
        } finally {
            conn.disconnect()
        }
    }
}

class AuthApi(
    private val baseUrl: String = BuildConfig.API_BASE_URL,
    private val transport: HttpTransport = UrlConnectionTransport(),
) {
    suspend fun login(email: String, password: String, agreementName: String, rememberMe: Boolean): LoginResult {
        val body = JSONObject()
            .put("email", email.trim().lowercase())
            .put("password", password)
            .put("termsAgreed", true)
            .put("agreementName", agreementName.trim())
            .put("rememberMe", rememberMe)
        return parseLoginResult(post("/auth/login", body))
    }

    suspend fun loginWith2fa(mfaToken: String, code: String, isBackupCode: Boolean): Session {
        val body = JSONObject()
            .put("mfaToken", mfaToken)
            .put("token", code.trim())
            .put("isBackupCode", isBackupCode)
        return parseSession(post("/auth/login/2fa", body))
    }

    /** Returns (WebAuthn options JSON string for Credential Manager, passkey token). */
    suspend fun passkeyOptions(email: String): Pair<String, String> {
        val res = post("/passkeys/authentication/options", JSONObject().put("email", email.trim().lowercase()))
        val options = res.optJSONObject("options") ?: throw ApiException(502, "Missing passkey options")
        val token = res.optString("token").ifBlank { throw ApiException(502, "Missing passkey token") }
        return options.toString() to token
    }

    suspend fun passkeyVerify(token: String, responseJson: String, agreementName: String): LoginResult {
        val body = JSONObject()
            .put("token", token)
            .put("response", JSONObject(responseJson))
            .put("termsAgreed", true)
            .put("agreementName", agreementName.trim())
        return parseLoginResult(post("/passkeys/authentication/verify", body))
    }

    /** Email-verification code only; never a sign-in. Server reply is uniform. */
    suspend fun requestOtp(email: String) {
        post("/auth/otp/request", JSONObject().put("email", email.trim().lowercase()))
    }

    suspend fun verifyOtp(email: String, otp: String) {
        post("/auth/otp/verify", JSONObject().put("email", email.trim().lowercase()).put("otp", otp.trim()))
    }

    suspend fun refresh(refreshToken: String): Session =
        parseSession(post("/auth/refresh", JSONObject().put("refreshToken", refreshToken)))

    suspend fun logout(accessToken: String?, refreshToken: String?) {
        val body = JSONObject()
        if (refreshToken != null) body.put("refreshToken", refreshToken)
        post("/auth/logout", body, accessToken)
    }

    suspend fun me(accessToken: String): AuthUser {
        val res = request("GET", "/auth/me", null, accessToken)
        return AuthUser.fromJson(res.optJSONObject("user") ?: throw ApiException(502, "Missing user"))
    }

    /** Rotated session, or null tokens on a server no-op (same mode). */
    suspend fun switchMode(accessToken: String, mode: String): Pair<AuthUser, Session?> {
        val res = post("/auth/switch-role", JSONObject().put("mode", mode), accessToken)
        val user = AuthUser.fromJson(res.optJSONObject("user") ?: throw ApiException(502, "Missing user"))
        val access = res.optString("accessToken")
        val refresh = res.optString("refreshToken")
        val session = if (access.isNotBlank() && refresh.isNotBlank()) Session(user, access, refresh) else null
        return user to session
    }

    suspend fun registerPushToken(accessToken: String, token: String, appVersion: String) {
        post(
            "/mobile/push-token",
            JSONObject()
                .put("token", token)
                .put("provider", "fcm")
                .put("platform", "android")
                .put("app_version", appVersion),
            accessToken,
        )
    }

    suspend fun unregisterPushToken(accessToken: String, token: String) {
        request("DELETE", "/mobile/push-token", JSONObject().put("token", token), accessToken)
    }

    private fun parseLoginResult(res: JSONObject): LoginResult {
        if (res.optBoolean("requiresTwoFactor")) {
            val mfa = res.optString("mfaToken").ifBlank { throw ApiException(502, "Missing MFA token") }
            return LoginResult.TwoFactorRequired(mfa)
        }
        return LoginResult.SignedIn(parseSession(res))
    }

    private fun parseSession(res: JSONObject): Session {
        val user = res.optJSONObject("user") ?: throw ApiException(502, "Missing user")
        val access = res.optString("accessToken").ifBlank { throw ApiException(502, "Missing access token") }
        val refresh = res.optString("refreshToken").ifBlank { throw ApiException(502, "Missing refresh token") }
        return Session(AuthUser.fromJson(user), access, refresh)
    }

    private suspend fun post(path: String, body: JSONObject, accessToken: String? = null): JSONObject =
        request("POST", path, body, accessToken)

    private suspend fun request(method: String, path: String, body: JSONObject?, accessToken: String?): JSONObject =
        withContext(Dispatchers.IO) {
            val headers = mutableMapOf(
                "Content-Type" to "application/json",
                "Accept" to "application/json",
                "X-OxSteed-Client" to "android",
            )
            if (accessToken != null) headers["Authorization"] = "Bearer $accessToken"
            val (status, text) = try {
                transport.execute(method, baseUrl.trimEnd('/') + path, headers, body?.toString())
            } catch (e: IOException) {
                throw ApiException(0, null)
            }
            val json = try {
                if (text.isBlank()) JSONObject() else JSONObject(text)
            } catch (_: Exception) {
                JSONObject()
            }
            if (status !in 200..299) {
                val message = json.optString("message").ifBlank { json.optString("error") }
                    .ifBlank { null }
                throw ApiException(status, message)
            }
            json
        }
}
