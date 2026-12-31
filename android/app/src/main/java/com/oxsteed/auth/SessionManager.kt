package com.oxsteed.auth

import android.content.Context
import com.oxsteed.BuildConfig
import com.oxsteed.core.PendingPushToken
import com.oxsteed.push.PushRegistrar
import com.oxsteed.push.PushRegistrars
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** Seam so customer-core calls share the session refresh-and-retry rule. */
interface AccessTokenProvider {
    suspend fun <T> withAccessToken(block: suspend (String) -> T): T
}

sealed interface SessionState {
    data object Restoring : SessionState
    // Refresh failed for a non-auth reason (offline, 5xx): the stored
    // refresh token is kept and restore can be retried. Only a 401
    // (expired/revoked) destroys the session (audit HIGH3).
    data object RestorePending : SessionState
    data object SignedOut : SessionState
    data class SignedIn(val user: AuthUser) : SessionState
}

/**
 * Owns the session: access token in memory, refresh token in Keystore-backed
 * storage, one refresh-and-retry on 401, logout clears local state even when
 * the server call fails. Persona switches go through /auth/switch-role and
 * only apply on server success (the server may refuse, e.g. access gate);
 * rotated tokens from a switch replace the stored pair.
 */
class SessionManager(
    context: Context,
    private val api: AuthApi = AuthApi(),
    private val tokenStore: TokenStore = TokenStore(context),
    private val push: PushRegistrar = PushRegistrars.create(context),
    private val appContext: Context = context.applicationContext,
) : AccessTokenProvider {
    private val _state = MutableStateFlow<SessionState>(SessionState.Restoring)
    val state: StateFlow<SessionState> = _state

    private var accessToken: String? = null
    private val refreshMutex = Mutex()
    private var generation = 0L
    private fun requireGeneration(expected: Long) {
        if (generation != expected) throw ApiException(409, "Authentication session changed")
    }

    val pushAvailable: Boolean get() = push.available

    suspend fun restore() = refreshMutex.withLock {
        if (_state.value is SessionState.SignedIn) return@withLock
        val expected = generation
        val refresh = tokenStore.loadRefreshToken()
        if (refresh == null) {
            _state.value = SessionState.SignedOut
            return@withLock
        }
        try {
            val renewed = api.refresh(refresh)
            requireGeneration(expected)
            adopt(renewed)
        } catch (e: Exception) {
            if (generation != expected) return@withLock
            if (e is ApiException && e.isUnauthorized) {
                // Expired/revoked: the session is really gone.
                tokenStore.clear()
                accessToken = null
                _state.value = SessionState.SignedOut
            } else {
                // Offline or server error at cold start must not destroy
                // the session: keep the refresh token, offer retry.
                _state.value = SessionState.RestorePending
            }
        }
    }

    suspend fun login(email: String, password: String, agreementName: String, rememberMe: Boolean): LoginResult {
        val expected = ++generation
        val result = api.login(email, password, agreementName, rememberMe)
        requireGeneration(expected)
        if (result is LoginResult.SignedIn) adopt(result.session)
        return result
    }

    suspend fun loginWith2fa(mfaToken: String, code: String, isBackupCode: Boolean) {
        val expected = ++generation
        val result = api.loginWith2fa(mfaToken, code, isBackupCode)
        requireGeneration(expected)
        adopt(result)
    }

    suspend fun passkeyOptions(email: String): Pair<String, String> = api.passkeyOptions(email)

    suspend fun passkeyVerify(token: String, responseJson: String, agreementName: String): LoginResult {
        val expected = ++generation
        val result = api.passkeyVerify(token, responseJson, agreementName)
        requireGeneration(expected)
        if (result is LoginResult.SignedIn) adopt(result.session)
        return result
    }

    suspend fun requestOtp(email: String) = api.requestOtp(email)
    suspend fun verifyOtp(email: String, otp: String) = api.verifyOtp(email, otp)

    /** Switch persona via the server; throws ApiException on refusal. */
    suspend fun switchPersona(persona: Persona) {
        val expected = generation
        val token = accessToken ?: throw ApiException(401, null)
        val (user, rotated) = try {
            api.switchMode(token, persona.mode)
        } catch (e: ApiException) {
            if (!e.isUnauthorized) throw e
            requireGeneration(expected)
            api.switchMode(refreshAccessToken(), persona.mode)
        }
        requireGeneration(expected)
        if (rotated != null) adopt(rotated) else _state.value = SessionState.SignedIn(user)
    }

    suspend fun logout() {
        val access = accessToken
        val refresh = tokenStore.loadRefreshToken()
        generation++
        accessToken = null
        _state.value = SessionState.SignedOut
        try { tokenStore.clear() } catch (_: Exception) { /* stay locally signed out; remote revoke below */ }
        try {
            if (access != null) push.currentToken()?.let { api.unregisterPushToken(access, it) }
        } catch (_: Exception) { /* local logout proceeds regardless */ }
        try {
            api.logout(access, refresh)
        } catch (_: Exception) { /* local logout proceeds regardless */ }
    }

    private fun requireAccount(accountId: String) {
        if ((_state.value as? SessionState.SignedIn)?.user?.id != accountId) {
            throw ApiException(409, "Authentication account changed")
        }
    }

    // A retained screen's coroutine must not use another account's token,
    // even after a 401 refresh or while its Compose scope is being disposed.
    fun forAccount(accountId: String): AccessTokenProvider = object : AccessTokenProvider {
        override suspend fun <T> withAccessToken(block: suspend (String) -> T): T =
            this@SessionManager.withAccountAccessToken(accountId, block)
    }

    private suspend fun <T> withAccountAccessToken(accountId: String, block: suspend (String) -> T): T {
        val expected = generation
        requireAccount(accountId)
        val token = accessToken ?: throw ApiException(401, null)
        val result = try {
            block(token)
        } catch (e: ApiException) {
            if (!e.isUnauthorized) throw e
            requireGeneration(expected)
            requireAccount(accountId)
            val refreshed = refreshAccessToken(accountId)
            requireAccount(accountId)
            block(refreshed)
        }
        requireGeneration(expected)
        requireAccount(accountId)
        return result
    }

    /** Run an authenticated call, refreshing once on 401. */
    override suspend fun <T> withAccessToken(block: suspend (String) -> T): T {
        val expected = generation
        val token = accessToken ?: throw ApiException(401, null)
        val result = try {
            block(token)
        } catch (e: ApiException) {
            if (!e.isUnauthorized) throw e
            requireGeneration(expected)
            block(refreshAccessToken())
        }
        requireGeneration(expected)
        return result
    }

    private suspend fun refreshAccessToken(expectedAccount: String? = null): String = refreshMutex.withLock {
        if (expectedAccount != null) requireAccount(expectedAccount)
        val expected = generation
        val refresh = tokenStore.loadRefreshToken() ?: throw ApiException(401, null)
        try {
            val session = api.refresh(refresh)
            requireGeneration(expected)
            if (expectedAccount != null) {
                requireAccount(expectedAccount)
                if (session.user.id != expectedAccount) throw ApiException(409, "Authentication account changed")
            }
            adopt(session)
            session.accessToken
        } catch (e: Exception) {
            if (generation == expected && e is ApiException && e.isUnauthorized && (expectedAccount == null || (_state.value as? SessionState.SignedIn)?.user?.id == expectedAccount)) {
                tokenStore.clear()
                accessToken = null
                _state.value = SessionState.SignedOut
            }
            // Network/5xx: keep the refresh token for the next attempt.
            throw e
        }
    }

    private suspend fun adopt(session: Session) {
        tokenStore.saveRefreshToken(session.refreshToken)
        accessToken = session.accessToken
        _state.value = SessionState.SignedIn(session.user)
        registerPush(session.accessToken)
    }

    private suspend fun registerPush(access: String) {
        if (!push.available) return
        try {
            // A token rotated while signed out was stored by the messaging
            // service; register it first, then the registrar's current one.
            val pending = PendingPushToken.load(appContext)
            val current = push.currentToken()
            val token = current ?: pending
            if (token != null) {
                api.registerPushToken(access, token, BuildConfig.VERSION_NAME)
                if (pending != null) PendingPushToken.clear(appContext)
            }
        } catch (_: Exception) {
            // Push registration failure never blocks or fakes the session;
            // it retries on next sign-in/restore.
        }
    }
}
