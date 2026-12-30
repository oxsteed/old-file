package com.oxsteed.core

import android.content.Context
import com.oxsteed.auth.ApiException
import org.json.JSONArray
import org.json.JSONObject

/**
 * Local Economy Backbone Android parity (D-2523, remainder
 * D-2900..D-2907): the same invite-only
 * /api/local-economy surface as web, composing the same server primitives.
 * The tab exists only after the server proves this account is invited
 * (a 403/404 probe hides it entirely, invite-only unseen); the directory
 * is the server orderable projection, tenant identity leads every card,
 * and offline intents queue encrypted on the phone and sync through the
 * server offline-submission primitive, never faking success.
 */
data class LeTown(
    val id: String,
    val name: String,
    val countryCode: String,
    val currencyCode: String,
    val status: String,
) {
    companion object {
        fun fromJson(o: JSONObject): LeTown? {
            val id = o.optString("id").ifBlank { return null }
            return LeTown(
                id = id,
                name = o.optString("name"),
                countryCode = o.optString("countryCode"),
                currencyCode = o.optString("currencyCode"),
                status = o.optString("status"),
            )
        }
    }
}

data class LeOffering(
    val offeringId: String,
    val name: String,
    val kind: String,
    val domain: String?,
    val priceMinor: Long?,
    val currencyCode: String?,
    val requiresConsent: Boolean,
    val requiresAppointment: Boolean,
    val facilityId: String,
    val facilityName: String,
    val operatorName: String,
    val townId: String,
    val townName: String,
    val emergencyMode: Boolean,
    val availableQuantity: Long? = null,
) {
    companion object {
        fun fromJson(o: JSONObject): LeOffering? {
            val id = o.optString("offeringId").ifBlank { return null }
            val facility = o.optJSONObject("facility") ?: return null
            val operator = o.optJSONObject("operator") ?: return null
            val town = o.optJSONObject("town") ?: return null
            return LeOffering(
                offeringId = id,
                name = o.optString("name"),
                kind = o.optString("kind"),
                domain = o.optString("domain").ifBlank { null },
                priceMinor = if (o.isNull("priceMinor")) null else o.optLong("priceMinor"),
                currencyCode = o.optString("currencyCode").ifBlank { null },
                requiresConsent = o.optBoolean("requiresConsent"),
                requiresAppointment = o.optBoolean("requiresAppointment"),
                facilityId = facility.optString("id"),
                facilityName = facility.optString("name"),
                operatorName = operator.optString("name"),
                townId = town.optString("id"),
                townName = town.optString("name"),
                emergencyMode = facility.optBoolean("emergencyMode"),
                availableQuantity = if (o.isNull("availableQuantity")) {
                    null
                } else {
                    o.optLong("availableQuantity")
                },
            )
        }
    }
}

data class LeAlert(
    val id: String,
    val townName: String,
    val facilityName: String?,
    val operatorName: String?,
    val kind: String,
    val severity: String,
    val title: String,
) {
    companion object {
        fun fromJson(o: JSONObject): LeAlert? {
            val id = o.optString("id").ifBlank { return null }
            return LeAlert(
                id = id,
                townName = o.optString("townName"),
                facilityName = o.optString("facilityName").ifBlank { null },
                operatorName = o.optString("operatorName").ifBlank { null },
                kind = o.optString("kind"),
                severity = o.optString("severity"),
                title = o.optString("title"),
            )
        }
    }
}

data class LeRecord(
    val id: String,
    val status: String,
    val createdAt: String?,
    val label: String?,
    val amountMinor: Long?,
    val currencyCode: String?,
    val facilityId: String?,
    val title: String? = null,
    val reference: String? = null,
    val facilityName: String? = null,
) {
    companion object {
        fun fromJson(o: JSONObject): LeRecord? {
            val id = o.optString("id").ifBlank { return null }
            return LeRecord(
                id = id,
                status = o.optString("status"),
                createdAt = o.optString("createdAt").ifBlank { null },
                label = o.optString("kind").ifBlank { null },
                amountMinor = when {
                    !o.isNull("dueMinor") -> o.optLong("dueMinor")
                    !o.isNull("savedMinor") -> o.optLong("savedMinor")
                    !o.isNull("amountMinor") -> o.optLong("amountMinor")
                    else -> null
                },
                currencyCode = o.optString("currencyCode").ifBlank { null },
                facilityId = o.optString("facilityId").ifBlank { null },
                title = o.optString("title").ifBlank { null },
                reference = o.optString("reference").ifBlank { null },
                facilityName = o.optString("destinationFacilityName")
                    .ifBlank { o.optString("facilityName") }
                    .ifBlank { null },
            )
        }
    }
}

data class LePartnerGrant(
    val id: String,
    val townId: String,
    val townName: String,
    val operatorName: String?,
    val scope: String,
) {
    companion object {
        fun fromJson(o: JSONObject): LePartnerGrant? {
            val id = o.optString("id").ifBlank { return null }
            return LePartnerGrant(
                id = id,
                townId = o.optString("townId"),
                townName = o.optString("townName"),
                operatorName = o.optString("operatorName").ifBlank { null },
                scope = o.optString("scope"),
            )
        }
    }
}

data class LeSnapshot(
    val generatedAt: String?,
    val towns: List<LeTown>,
    val directory: List<LeOffering>,
    val alerts: List<LeAlert>,
) {
    companion object {
        fun fromJson(o: JSONObject): LeSnapshot = LeSnapshot(
            generatedAt = o.optString("generatedAt").ifBlank { null },
            towns = o.optJSONArray("towns").mapObjects(LeTown::fromJson),
            directory = o.optJSONArray("directory").mapObjects(LeOffering::fromJson),
            alerts = o.optJSONArray("alerts").mapObjects(LeAlert::fromJson),
        )
    }
}

data class LeSlot(val id: String, val startsAt: String, val remaining: Int) {
    companion object {
        fun fromJson(o: JSONObject): LeSlot? {
            val id = o.optString("id").ifBlank { return null }
            return LeSlot(id, o.optString("startsAt"), o.optInt("remaining"))
        }
    }
}

/** Offering kinds that open a ticket or a plan instead of a booking. */
object LeKinds {
    val ticket = setOf(
        "utility_ticket", "housing_maintenance", "incident_report",
        "accessibility_support",
    )
    val plan = setOf("elder_care_plan", "funeral_savings")
    val milestone = setOf("construction_project", "produce_contract")
    val stock = setOf(
        "pharmacy_order", "materials_order", "farm_input", "group_buy",
        "cemetery_plot",
    )
    fun isOfflineQueueable(kind: String): Boolean =
        kind !in plan && kind !in milestone && kind != "utility_account"
}

/**
 * Remainder resident actions (D-2902..D-2906) are online-only: document
 * references, referrals and money intents never enter the offline queue,
 * so the phone can never fake a share, referral or payout. They fail
 * honestly offline and succeed only on a server response.
 */
object LeRemainder {
    val documentKinds = listOf(
        "identity", "health", "education", "permit", "housing",
        "agriculture", "elder_care", "funeral", "other",
    )

    /** Mirrors the server vault rule: a reference, never a link. */
    fun documentReferenceValid(reference: String): Boolean {
        val value = reference.trim()
        return value.isNotEmpty() && !value.contains("://") &&
            value.none { it.isWhitespace() }
    }

    fun withdrawalRequestValid(amountMinor: Long, savedMinor: Long?): Boolean =
        amountMinor > 0 && savedMinor != null && amountMinor <= savedMinor
}

class LocalEconomyApi(private val api: CustomerApi) {
    /** True only when the server proves the invite; offline throws. */
    suspend fun available(): Boolean = try {
        api.get("/local-economy/towns")
        true
    } catch (e: ApiException) {
        if (e.status == 403 || e.status == 404) false else throw e
    }

    suspend fun snapshot(): LeSnapshot = LeSnapshot.fromJson(snapshotRaw())

    /** Raw snapshot JSON so the phone can cache exactly what the server sent. */
    suspend fun snapshotRaw(): JSONObject = api.get("/local-economy/offline/snapshot")

    suspend fun slots(offeringId: String): List<LeSlot> =
        api.get("/local-economy/offerings/$offeringId/slots")
            .optJSONArray("items").mapObjects(LeSlot::fromJson)

    suspend fun myRecords(path: String): List<LeRecord> =
        api.get(path).optJSONArray("items").mapObjects(LeRecord::fromJson)

    suspend fun partnerGrants(): List<LePartnerGrant> =
        api.get("/local-economy/partner/grants")
            .optJSONArray("items").mapObjects(LePartnerGrant::fromJson)

    suspend fun partnerOverview(townId: String): JSONObject =
        api.get("/local-economy/partner/towns/$townId/overview")

    suspend fun post(path: String, body: JSONObject): JSONObject = api.post(path, body)

    suspend fun syncOffline(items: List<PendingLeSubmission>): List<LeSyncResult> {
        val payload = JSONObject().put(
            "items",
            JSONArray().apply {
                items.forEach { item ->
                    put(
                        JSONObject()
                            .put("clientSubmissionId", item.clientSubmissionId)
                            .put("kind", item.kind)
                            .put("payload", JSONObject(item.payloadJson)),
                    )
                }
            },
        )
        return api.post("/local-economy/offline/sync", payload)
            .optJSONArray("results").mapObjects(LeSyncResult::fromJson)
    }
}

data class LeSyncResult(
    val clientSubmissionId: String,
    val status: String,
    val errorCode: String?,
) {
    companion object {
        fun fromJson(o: JSONObject): LeSyncResult? {
            val id = o.optString("clientSubmissionId").ifBlank { return null }
            return LeSyncResult(
                clientSubmissionId = id,
                status = o.optString("status"),
                errorCode = o.optString("errorCode").ifBlank { null },
            )
        }
    }
}

enum class LePendingState { WAITING, REJECTED }

data class PendingLeSubmission(
    val clientSubmissionId: String,
    val kind: String,
    val payloadJson: String,
    val createdAtMillis: Long,
    val state: LePendingState = LePendingState.WAITING,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("clientSubmissionId", clientSubmissionId)
        .put("kind", kind)
        .put("payloadJson", payloadJson)
        .put("createdAtMillis", createdAtMillis)
        .put("state", state.name)

    companion object {
        fun fromJson(o: JSONObject): PendingLeSubmission? {
            val id = o.optString("clientSubmissionId").ifBlank { return null }
            val kind = o.optString("kind").ifBlank { return null }
            if (kind !in setOf("ticket", "appointment", "alert_ack")) return null
            val payload = o.optString("payloadJson").ifBlank { return null }
            return PendingLeSubmission(
                clientSubmissionId = id,
                kind = kind,
                payloadJson = payload,
                createdAtMillis = o.optLong("createdAtMillis"),
                state = if (o.optString("state") == LePendingState.REJECTED.name) {
                    LePendingState.REJECTED
                } else {
                    LePendingState.WAITING
                },
            )
        }
    }
}

/** Pure offline queue operations, unit-tested without Android. */
object LeOfflineQueue {
    fun enqueue(
        queue: List<PendingLeSubmission>,
        item: PendingLeSubmission,
    ): List<PendingLeSubmission> =
        if (queue.any { it.clientSubmissionId == item.clientSubmissionId }) {
            queue
        } else {
            queue + item
        }

    fun applyResults(
        queue: List<PendingLeSubmission>,
        results: List<LeSyncResult>,
    ): List<PendingLeSubmission> {
        val byId = results.associateBy { it.clientSubmissionId }
        return queue.mapNotNull { entry ->
            val result = byId[entry.clientSubmissionId] ?: return@mapNotNull entry
            if (result.status == "accepted") {
                null
            } else {
                entry.copy(state = LePendingState.REJECTED)
            }
        }
    }

    fun dismiss(
        queue: List<PendingLeSubmission>,
        clientSubmissionId: String,
    ): List<PendingLeSubmission> =
        queue.filterNot { it.clientSubmissionId == clientSubmissionId }

    fun serialize(queue: List<PendingLeSubmission>): String =
        JSONArray().apply { queue.forEach { put(it.toJson()) } }.toString()

    fun deserialize(text: String?): List<PendingLeSubmission> {
        if (text.isNullOrBlank()) return emptyList()
        return try {
            JSONArray(text).mapObjects(PendingLeSubmission::fromJson)
        } catch (_: Exception) {
            emptyList()
        }
    }
}

/**
 * Encrypted per-user store for the offline queue and the last snapshot.
 * Scoped to the signed-in user and cleared on sign-out, like pending
 * messages: another account never sees or syncs this account's intents.
 */
class LocalEconomyStore(context: Context) {
    private val store = SecureStore(context, PREFS, ALIAS)

    fun loadQueue(userId: String): List<PendingLeSubmission> =
        LeOfflineQueue.deserialize(store.get("queue_$userId"))

    fun saveQueue(userId: String, queue: List<PendingLeSubmission>) {
        if (queue.isEmpty()) store.remove("queue_$userId")
        else store.put("queue_$userId", LeOfflineQueue.serialize(queue))
    }

    fun saveSnapshot(userId: String, snapshotJson: String) =
        store.put("snapshot_$userId", snapshotJson)

    fun loadSnapshot(userId: String): LeSnapshot? =
        store.get("snapshot_$userId")?.let { text ->
            try {
                LeSnapshot.fromJson(JSONObject(text))
            } catch (_: Exception) {
                null
            }
        }

    fun clear(userId: String) {
        store.remove("queue_$userId")
        store.remove("snapshot_$userId")
    }

    private companion object {
        const val PREFS = "oxsteed_local_economy"
        const val ALIAS = "oxsteed_local_economy_key"
    }
}
