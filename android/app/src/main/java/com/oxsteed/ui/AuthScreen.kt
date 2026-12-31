package com.oxsteed.ui

import android.app.Activity
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import com.oxsteed.R
import com.oxsteed.auth.ApiException
import com.oxsteed.auth.LoginResult
import com.oxsteed.auth.SessionManager
import kotlinx.coroutines.launch

/**
 * Sign-in shell against the existing API: password (+ typed-name signature
 * the server requires), TOTP/backup-code second factor, passkey via
 * Credential Manager, and email OTP verification (which the server treats
 * as email verification only, never a session; the copy says so).
 *
 * Passkey note: the server verifies WebAuthn with expectedOrigin
 * https://oxsteed.com. Android assertions carry an android:apk-key-hash
 * origin, so verification stays fail-closed until the server allowlists the
 * Android origin and assetlinks.json carries the signing fingerprint
 * (Emile-domain signing custody). The client leg is complete; errors surface
 * honestly instead of faking success.
 */
@Composable
fun AuthScreen(session: SessionManager, onSignedIn: () -> Unit) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var signature by remember { mutableStateOf("") }
    var terms by remember { mutableStateOf(false) }
    var rememberMe by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    var mfaToken by remember { mutableStateOf<String?>(null) }
    var code by remember { mutableStateOf("") }
    var backupCode by remember { mutableStateOf(false) }
    var otpSent by remember { mutableStateOf(false) }
    var otpEmail by remember { mutableStateOf("") }
    var otp by remember { mutableStateOf("") }

    val genericError = stringResource(R.string.auth_error_generic)
    val offlineError = stringResource(R.string.auth_error_offline)
    val otpVerified = stringResource(R.string.otp_verified)

    fun fail(e: Exception) {
        error = when {
            e is ApiException && e.status == 0 -> offlineError
            e is ApiException && !e.serverMessage.isNullOrBlank() -> e.serverMessage
            else -> genericError
        }
    }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(stringResource(R.string.welcome), style = MaterialTheme.typography.headlineMedium)
        Text(stringResource(R.string.tagline), style = MaterialTheme.typography.bodyLarge)
        error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        notice?.let { Text(it, color = MaterialTheme.colorScheme.primary) }

        if (mfaToken != null) {
            Text(stringResource(R.string.two_factor_title), style = MaterialTheme.typography.titleMedium)
            Text(stringResource(R.string.two_factor_hint))
            OutlinedTextField(
                value = code, onValueChange = { code = it },
                label = { Text(stringResource(R.string.two_factor_title)) },
                keyboardOptions = KeyboardOptions(keyboardType = if (backupCode) KeyboardType.Text else KeyboardType.Number),
                modifier = Modifier.fillMaxWidth(), singleLine = true,
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(backupCode, { backupCode = it })
                Text(stringResource(R.string.backup_code))
            }
            Button(
                enabled = !busy && code.isNotBlank(),
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                onClick = {
                    busy = true; error = null
                    scope.launch {
                        try {
                            session.loginWith2fa(mfaToken!!, code, backupCode)
                            onSignedIn()
                        } catch (e: Exception) { fail(e) } finally { busy = false }
                    }
                },
            ) { Text(if (busy) stringResource(R.string.signing_in) else stringResource(R.string.verify)) }
            TextButton(enabled = !busy, onClick = { mfaToken = null; code = ""; backupCode = false; error = null }) { Text(stringResource(R.string.sign_in)) }
        } else {
            OutlinedTextField(
                value = email, onValueChange = { email = it; otpSent = false; otp = ""; otpEmail = "" }, enabled = !busy,
                label = { Text(stringResource(R.string.email)) },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                modifier = Modifier.fillMaxWidth(), singleLine = true,
            )
            OutlinedTextField(
                value = password, onValueChange = { password = it },
                label = { Text(stringResource(R.string.password)) },
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                modifier = Modifier.fillMaxWidth(), singleLine = true,
            )
            OutlinedTextField(
                value = signature, onValueChange = { signature = it },
                label = { Text(stringResource(R.string.full_name_signature)) },
                supportingText = { Text(stringResource(R.string.signature_hint)) },
                modifier = Modifier.fillMaxWidth(), singleLine = true,
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(terms, { terms = it })
                Text(stringResource(R.string.terms_agree))
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(rememberMe, { rememberMe = it })
                Text(stringResource(R.string.remember_me))
            }
            Button(
                enabled = !busy && email.isNotBlank() && password.isNotEmpty() &&
                    signature.trim().split(Regex("\\s+")).size >= 2 && terms,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                onClick = {
                    busy = true; error = null; notice = null
                    scope.launch {
                        try {
                            when (val result = session.login(email, password, signature, rememberMe)) {
                                is LoginResult.SignedIn -> onSignedIn()
                                is LoginResult.TwoFactorRequired -> mfaToken = result.mfaToken
                            }
                        } catch (e: Exception) { fail(e) } finally { busy = false }
                    }
                },
            ) { Text(if (busy) stringResource(R.string.signing_in) else stringResource(R.string.sign_in)) }

            OutlinedButton(
                enabled = !busy && email.isNotBlank() && terms &&
                    signature.trim().split(Regex("\\s+")).size >= 2,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                onClick = {
                    busy = true; error = null; notice = null
                    scope.launch {
                        try {
                            val (optionsJson, token) = session.passkeyOptions(email)
                            val credentialManager = CredentialManager.create(context)
                            val request = GetCredentialRequest(
                                listOf(GetPublicKeyCredentialOption(optionsJson))
                            )
                            val result = credentialManager.getCredential(
                                context as Activity, request,
                            )
                            val credential = result.credential as? PublicKeyCredential
                                ?: throw ApiException(0, null)
                            when (val login = session.passkeyVerify(
                                token, credential.authenticationResponseJson, signature,
                            )) {
                                is LoginResult.SignedIn -> onSignedIn()
                                is LoginResult.TwoFactorRequired -> mfaToken = login.mfaToken
                            }
                        } catch (e: Exception) { fail(e) } finally { busy = false }
                    }
                },
            ) { Text(stringResource(R.string.passkey_sign_in)) }
            Text(stringResource(R.string.passkey_hint), style = MaterialTheme.typography.bodySmall)

            Text(stringResource(R.string.otp_title), style = MaterialTheme.typography.titleMedium)
            Text(stringResource(R.string.otp_hint), style = MaterialTheme.typography.bodySmall)
            if (!otpSent) {
                TextButton(
                    enabled = !busy && email.isNotBlank(),
                    onClick = {
                        busy = true; error = null
                        scope.launch {
                            try {
                                val requested = email.trim()
                                session.requestOtp(requested)
                                otpEmail = requested
                                otpSent = true
                            } catch (e: Exception) { fail(e) } finally { busy = false }
                        }
                    },
                ) { Text(stringResource(R.string.otp_send)) }
            } else {
                OutlinedTextField(
                    value = otp, onValueChange = { otp = it },
                    label = { Text(stringResource(R.string.otp_code)) },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.fillMaxWidth(), singleLine = true,
                )
                OutlinedButton(
                    enabled = !busy && otp.isNotBlank(),
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                    onClick = {
                        busy = true; error = null
                        scope.launch {
                            try {
                                session.verifyOtp(otpEmail, otp)
                                notice = otpVerified
                                otpSent = false; otp = ""
                            } catch (e: Exception) { fail(e) } finally { busy = false }
                        }
                    },
                ) { Text(stringResource(R.string.verify)) }
                TextButton(enabled = !busy, onClick = { otpSent = false; otp = ""; otpEmail = ""; error = null }) { Text(stringResource(R.string.otp_send)) }
            }
        }
    }
}
