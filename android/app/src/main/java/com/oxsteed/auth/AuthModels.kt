package com.oxsteed.auth

import org.json.JSONObject

/** Persona shown in the shell; maps 1:1 to a server default_mode. */
enum class Persona(val mode: String) {
    Customer("customer"),
    Helper("helper"),
    Restaurant("restaurant_owner"),
    Runner("restaurant_runner");

    companion object {
        fun fromMode(mode: String?): Persona = when (mode) {
            "helper", "business_owner", "consultant", "tool_owner",
            "business_manager", "business_representative",
            "business_employee", "business_support_agent" -> Helper
            "restaurant_owner", "restaurant_manager", "restaurant_staff" -> Restaurant
            "restaurant_runner" -> Runner
            else -> Customer
        }
    }
}

data class AuthUser(
    val id: Long,
    val firstName: String?,
    val lastName: String?,
    val email: String?,
    val role: String?,
    val defaultMode: String?,
    val businessName: String?,
    val emailVerified: Boolean,
    val preferredLanguage: String?,
) {
    val displayName: String
        get() = listOfNotNull(firstName, lastName).joinToString(" ").trim()
            .ifBlank { email ?: "" }
    val persona: Persona get() = Persona.fromMode(defaultMode)

    companion object {
        fun fromJson(o: JSONObject): AuthUser = AuthUser(
            id = o.optLong("id"),
            firstName = o.optString("first_name").ifBlank { null },
            lastName = o.optString("last_name").ifBlank { null },
            email = o.optString("email").ifBlank { null },
            role = o.optString("role").ifBlank { null },
            defaultMode = o.optString("default_mode").ifBlank { null },
            businessName = o.optString("business_name").ifBlank { null },
            emailVerified = o.optBoolean("email_verified"),
            preferredLanguage = o.optString("preferred_language").ifBlank { null },
        )
    }
}

/** A freshly issued session. Access token lives in memory only. */
data class Session(val user: AuthUser, val accessToken: String, val refreshToken: String)

/** Login either completes or pauses for a second factor (TOTP or passkey). */
sealed interface LoginResult {
    data class SignedIn(val session: Session) : LoginResult
    data class TwoFactorRequired(val mfaToken: String) : LoginResult
}

class ApiException(val status: Int, val serverMessage: String?) :
    Exception(serverMessage ?: "HTTP $status") {
    val isUnauthorized: Boolean get() = status == 401
}
