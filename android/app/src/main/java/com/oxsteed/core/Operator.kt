package com.oxsteed.core

import com.oxsteed.auth.ApiException

import org.json.JSONArray
import org.json.JSONObject
import java.math.BigDecimal
import java.util.Currency
import java.util.Locale

/**
 * Operator core (D-2880..D-2887): runner dispatch, employee portal and
 * station flows on the existing API. No Android-only backend, no
 * invented fields. Contract notes verified against the server:
 *
 * Runner (one job contract, server/services/runnerJobContract.js):
 * - GET /runner/workspaces -> {workspaces, selected_restaurant_id};
 *   GET /runner/inbox -> {workspaces, offers, assignments}. Offers are
 *   the pre-claim projection (area, cash, fee, tip, expiry; never a
 *   customer name or address). Assignments carry the assignee job card
 *   and allowed_actions, the only transitions the UI may offer.
 * - POST /restaurants/:id/runner/tasks/:taskId/claim and /decline;
 *   PATCH .../tasks/:taskId/status {status}; POST .../proofs
 *   {method, note, recipient_name?, code?}; POST .../issues {note}.
 * - Manager dispatch: GET /restaurants/:id/runner/dispatch (403 for
 *   non-managers, so the board hides instead of dead-ending),
 *   PATCH .../tasks/:taskId/dispatch {assigned_to} or {release:true}.
 * - GET /restaurants/:id/runner/ledger -> {events, balances, truncated}.
 * - Offline custody: POST .../runner/offline/devices and /offline/sync
 *   with the shared signed queue (SignedOfflineQueue.kt).
 *
 * Employee portal (tenant identity first, "Employed by" the tenant):
 * - GET /food/my/restaurants/:id/portal -> narrow bootstrap (brand,
 *   employee, stores with pin_required / location_required flags).
 * - GET /businesses/:bid/staff/time-entries/mine -> {entries, open_entry};
 *   POST .../staff/clock-in {source, location_id, restaurant_id, staff_pin?},
 *   POST .../staff/clock-out/:entryId, POST .../time-entries/:id/break
 *   {action: start|end}. Offline punches ride the signed queue to
 *   .../staff/offline-punch/devices and /sync; PIN never queued.
 * - GET /restaurants/:id/schedule/mine, POST .../schedule/mine/:shiftId/
 *   acknowledge; GET .../pay/mine (estimate that names its unknowns),
 *   GET .../tips/mine, GET .../pay/mine/stubs.
 *
 * Stations (money fails closed, never queued offline):
 * - GET /credit-cashback/stations/mine; GET .../stations/:id/workspace
 *   (inventory available = balance - reserved, float, open sessions,
 *   history, earnings); PATCH .../stations/:id/availability.
 * - Agent session: POST .../stations/:id/sessions {kind, amountMinor,
 *   currencyCode} -> agentCode, qrPayload, fee/cash/direction, expiry.
 * - Customer confirm: POST .../stations/sessions/preview {token,
 *   sessionId} -> consent facts + consentToken; only then PIN + agent
 *   code to POST .../stations/sessions/confirm. No preview, no PIN.
 */

private fun JSONObject.str(key: String): String? = optString(key).ifBlank { null }
private fun JSONObject.longOrNull(key: String): Long? =
    if (has(key) && !isNull(key)) optLong(key) else null

internal fun <T> JSONArray?.typedObjects(parse: (JSONObject) -> T?): List<T> = mapObjects(parse)

/** Major-unit text the operator typed to minor units, exponent-exact. */
fun parseMajorToMinor(text: String, currencyCode: String): Long? {
    val cleaned = text.trim().replace(",", "")
    if (cleaned.isEmpty()) return null
    val amount = try {
        BigDecimal(cleaned)
    } catch (_: Exception) {
        return null
    }
    if (amount.signum() <= 0) return null
    val digits = try {
        Currency.getInstance(currencyCode.uppercase(Locale.US)).defaultFractionDigits
    } catch (_: Exception) {
        2
    }.coerceIn(0, 3)
    val minor = amount.movePointRight(digits)
    if (minor.stripTrailingZeros().scale() > 0) return null
    return try {
        minor.longValueExact()
    } catch (_: Exception) {
        null
    }
}

// ---------------------------------------------------------------- runner

data class RunnerWorkspace(
    val restaurantId: Long,
    val businessId: Long?,
    val restaurantName: String,
    val role: String?,
    val tier: String,
    val isSelected: Boolean,
) {
    companion object {
        fun fromJson(o: JSONObject): RunnerWorkspace? {
            val id = o.longOrNull("restaurant_id") ?: return null
            val name = o.str("restaurant_name") ?: o.str("business_name") ?: return null
            return RunnerWorkspace(
                restaurantId = id,
                businessId = o.longOrNull("business_id"),
                restaurantName = name,
                role = o.str("role"),
                tier = o.str("tier") ?: "employee",
                isSelected = o.optBoolean("is_selected"),
            )
        }
    }
}

data class RunnerAction(val action: String, val toStatus: String?)

data class RunnerTask(
    val id: Long,
    val restaurantId: Long,
    val restaurantName: String?,
    val storeName: String?,
    val status: String,
    val statusKey: String,
    val orderReference: String?,
    val customerName: String?,
    val deliveryAddress: String?,
    val deliveryArea: String?,
    val deliveryInstructions: String?,
    val itemsSummary: String?,
    val itemCount: Int?,
    val cashCollectionRequired: Boolean,
    val cashDueCents: Long,
    val deliveryFeeCents: Long,
    val tipCents: Long,
    val payoutCents: Long?,
    val totalCents: Long?,
    val currencyCode: String,
    val paymentStatus: String?,
    val requiresProof: Boolean,
    val assignedTo: String?,
    val offerExpiresAt: String?,
    val deliveryEtaAt: String?,
    val allowedActions: List<RunnerAction>,
) {
    val isOffer: Boolean get() = allowedActions.any { it.action == "claim" }
    val isTerminal: Boolean get() = status == "Completed" || status == "Cancelled"

    companion object {
        fun fromJson(o: JSONObject): RunnerTask? {
            val id = o.longOrNull("id") ?: return null
            val restaurantId = o.longOrNull("restaurant_id") ?: return null
            val actions = o.optJSONArray("allowed_actions").typedObjects { action ->
                action.str("action")?.let { RunnerAction(it, action.str("to_status")) }
            }
            return RunnerTask(
                id = id,
                restaurantId = restaurantId,
                restaurantName = o.str("restaurant_name"),
                storeName = o.str("store_name"),
                status = o.str("status") ?: "unknown",
                statusKey = o.str("status_key") ?: "queued",
                orderReference = o.str("order_reference"),
                customerName = o.str("customer_name"),
                deliveryAddress = o.str("delivery_address"),
                deliveryArea = o.str("delivery_area"),
                deliveryInstructions = o.str("delivery_instructions"),
                itemsSummary = o.str("items_summary"),
                itemCount = if (o.has("item_count") && !o.isNull("item_count")) {
                    o.optInt("item_count")
                } else {
                    null
                },
                cashCollectionRequired = o.optBoolean("cash_collection_required"),
                cashDueCents = o.optLong("cash_due_cents"),
                deliveryFeeCents = o.optLong("delivery_fee_cents"),
                tipCents = o.optLong("tip_cents"),
                payoutCents = o.longOrNull("payout_cents"),
                totalCents = o.longOrNull("total_cents"),
                currencyCode = o.str("currency_code") ?: "",
                paymentStatus = o.str("payment_status"),
                requiresProof = o.optBoolean("requires_proof"),
                assignedTo = if (o.has("assigned_to") && !o.isNull("assigned_to")) {
                    o.opt("assigned_to").toString()
                } else {
                    null
                },
                offerExpiresAt = o.str("offer_expires_at"),
                deliveryEtaAt = o.str("delivery_eta_at"),
                allowedActions = actions,
            )
        }
    }
}

/** Custody transitions a runner may queue offline (D-2338). */
object RunnerOfflineFlow {
    val QUEUEABLE_STATUS_TARGETS = setOf("Ready", "Picked up", "En route", "Assigned")
    val PROOF_METHODS = listOf("customer_name", "note", "delivery", "signature", "photo")

    fun canQueueStatus(toStatus: String?): Boolean = toStatus in QUEUEABLE_STATUS_TARGETS

    /** Customer codes are online-only (D-2358); never a queued payload. */
    fun canQueueProof(method: String): Boolean = method in PROOF_METHODS

    /** Local projection so custody can keep moving through a dead zone. */
    fun pendingStatusFor(pending: List<JSONObject>, taskId: Long): String? {
        var status: String? = null
        for (event in pending) {
            if (event.optLong("task_id") != taskId) continue
            when (event.optString("action")) {
                "status" -> status = event.optJSONObject("payload")?.str("to_status")
                "proof" -> status = "Completed"
                "issue" -> status = "Issue"
            }
        }
        return status
    }
}

data class RunnerInbox(
    val workspaces: List<RunnerWorkspace>,
    val offers: List<RunnerTask>,
    val assignments: List<RunnerTask>,
)

data class DispatchRosterEntry(
    val userId: String,
    val displayName: String?,
    val role: String?,
    val tier: String,
    val canTakeWork: Boolean,
    val isOnline: Boolean?,
    val activeCustody: Int,
    val cashOutstandingCents: Long,
) {
    companion object {
        fun fromJson(o: JSONObject): DispatchRosterEntry? {
            val userId = if (o.has("user_id") && !o.isNull("user_id")) {
                o.opt("user_id").toString()
            } else {
                return null
            }
            val presence = o.optJSONObject("presence")
            return DispatchRosterEntry(
                userId = userId,
                displayName = o.str("display_name"),
                role = o.str("role"),
                tier = o.str("tier") ?: "employee",
                canTakeWork = o.optBoolean("can_take_runner_work"),
                isOnline = presence?.let {
                    if (it.has("is_online") && !it.isNull("is_online")) {
                        it.optBoolean("is_online")
                    } else {
                        null
                    }
                },
                activeCustody = o.optInt("active_custody"),
                cashOutstandingCents = o.optLong("cash_outstanding_cents"),
            )
        }
    }
}

data class DispatchBoard(
    val tasks: List<RunnerTask>,
    val roster: List<DispatchRosterEntry>,
    val exceptionCount: Int,
)

data class LedgerBalance(
    val currencyCode: String,
    val cashOwedCents: Long,
    val earningsCents: Long,
    val pendingEarningsCents: Long,
    val paidCents: Long,
) {
    companion object {
        fun fromJson(o: JSONObject): LedgerBalance = LedgerBalance(
            currencyCode = o.str("currency_code") ?: "",
            cashOwedCents = o.optLong("cash_owed_cents"),
            earningsCents = o.optLong("earnings_cents"),
            pendingEarningsCents = o.optLong("pending_earnings_cents"),
            paidCents = o.optLong("paid_cents"),
        )
    }
}

// ---------------------------------------------------------------- portal

data class PortalLocation(
    val id: Long,
    val name: String,
    val isPrimary: Boolean,
    val pinRequired: Boolean,
    val locationRequired: Boolean,
) {
    companion object {
        fun fromJson(o: JSONObject): PortalLocation? {
            val id = o.longOrNull("id") ?: return null
            return PortalLocation(
                id = id,
                name = o.str("name") ?: return null,
                isPrimary = o.optBoolean("is_primary"),
                pinRequired = o.optBoolean("pin_required"),
                locationRequired = o.optBoolean("location_required"),
            )
        }
    }
}

data class PortalBootstrap(
    val restaurantId: Long,
    val businessId: Long,
    val tenantName: String,
    val currencyCode: String?,
    val employeeName: String?,
    val employeeRole: String?,
    val locations: List<PortalLocation>,
    val myRestaurants: List<Pair<Long, String>>,
) {
    companion object {
        fun fromJson(o: JSONObject): PortalBootstrap? {
            val restaurant = o.optJSONObject("restaurant") ?: return null
            val restaurantId = restaurant.longOrNull("id") ?: return null
            val businessId = restaurant.longOrNull("business_id") ?: return null
            val tenantName = restaurant.str("display_name") ?: return null
            val employee = o.optJSONObject("employee")
            return PortalBootstrap(
                restaurantId = restaurantId,
                businessId = businessId,
                tenantName = tenantName,
                currencyCode = restaurant.str("currency_code"),
                employeeName = employee?.str("name"),
                employeeRole = employee?.str("role"),
                locations = o.optJSONArray("locations").typedObjects(PortalLocation::fromJson),
                myRestaurants = o.optJSONArray("my_restaurants").typedObjects { row ->
                    val id = row.longOrNull("id") ?: return@typedObjects null
                    val name = row.str("display_name") ?: return@typedObjects null
                    id to name
                },
            )
        }
    }
}

data class TimeEntry(
    val id: Long,
    val entryDate: String?,
    val clockInAt: String?,
    val clockOutAt: String?,
    val hours: Double?,
    val breakMinutes: Int?,
    val systemClosed: Boolean,
    val onBreak: Boolean,
) {
    val isOpen: Boolean get() = clockInAt != null && clockOutAt == null

    companion object {
        fun fromJson(o: JSONObject): TimeEntry? {
            val id = o.longOrNull("id") ?: return null
            val breaks = o.optJSONArray("breaks")
            var onBreak = false
            if (breaks != null && breaks.length() > 0) {
                val last = breaks.optJSONObject(breaks.length() - 1)
                onBreak = last != null &&
                    (last.str("started_at") != null || last.str("start") != null) &&
                    last.str("ended_at") == null && last.str("end") == null
            }
            return TimeEntry(
                id = id,
                entryDate = o.str("entry_date")?.take(10),
                clockInAt = o.str("clock_in_at"),
                clockOutAt = o.str("clock_out_at"),
                hours = if (o.has("hours") && !o.isNull("hours")) o.optDouble("hours") else null,
                breakMinutes = if (o.has("break_minutes") && !o.isNull("break_minutes")) {
                    o.optInt("break_minutes")
                } else {
                    null
                },
                systemClosed = o.optBoolean("system_closed"),
                onBreak = onBreak,
            )
        }
    }
}

/** Local projection of queued punches; server state stays labeled apart. */
object PunchProjection {
    data class Projection(val clockedIn: Boolean, val onBreak: Boolean, val since: String?)

    fun fromPending(pending: List<JSONObject>): Projection {
        var clockedIn = false
        var onBreak = false
        var since: String? = null
        for (event in pending) {
            when (event.optString("action")) {
                "clock_in" -> {
                    clockedIn = true
                    onBreak = false
                    since = event.str("client_ts")
                }
                "clock_out" -> {
                    clockedIn = false
                    onBreak = false
                    since = null
                }
                "break_start" -> onBreak = true
                "break_end" -> onBreak = false
            }
        }
        return Projection(clockedIn, onBreak, since)
    }
}

data class PortalShift(
    val id: Long,
    val shiftDate: String?,
    val startTime: String?,
    val endTime: String?,
    val roleLabel: String?,
    val locationName: String?,
    val acknowledgementState: String,
    val changedAfterPublish: Boolean,
    val hourlyWageCents: Long?,
    val currencyCode: String?,
) {
    val needsAcknowledgement: Boolean
        get() = acknowledgementState != "acknowledged"

    companion object {
        fun fromJson(o: JSONObject): PortalShift? {
            val id = o.longOrNull("id") ?: return null
            return PortalShift(
                id = id,
                shiftDate = o.str("shift_date"),
                startTime = o.str("start_time"),
                endTime = o.str("end_time"),
                roleLabel = o.str("role_label"),
                locationName = o.str("location_name"),
                acknowledgementState = o.str("acknowledgement_state")
                    ?: "needs_acknowledgement",
                changedAfterPublish = o.optBoolean("changed_after_publish"),
                hourlyWageCents = o.longOrNull("hourly_wage_cents"),
                currencyCode = o.str("currency_code"),
            )
        }
    }
}

data class PayEstimate(
    val fromDate: String?,
    val toDate: String?,
    val currencyCode: String?,
    val totalPayCents: Long?,
    val regularHours: Double?,
    val overtimeHours: Double?,
    val netTipsCents: Long?,
    val unknowns: List<String>,
) {
    companion object {
        fun fromJson(o: JSONObject): PayEstimate {
            val employee = o.optJSONObject("employee")
            val transparency = o.optJSONObject("transparency")
            val unknowns = mutableListOf<String>()
            transparency?.optJSONArray("unknowns")?.let { array ->
                for (i in 0 until array.length()) {
                    array.optString(i).ifBlank { null }?.let { unknowns += it }
                }
            }
            fun hours(key: String): Double? =
                if (employee?.has(key) == true && !employee.isNull(key)) {
                    employee.optDouble(key)
                } else {
                    null
                }
            return PayEstimate(
                fromDate = o.str("from_date"),
                toDate = o.str("to_date"),
                currencyCode = o.str("currency"),
                totalPayCents = employee?.longOrNull("total_pay_cents"),
                regularHours = hours("regular_hours") ?: hours("hours"),
                overtimeHours = hours("overtime_hours"),
                netTipsCents = employee?.longOrNull("net_tips_cents"),
                unknowns = unknowns,
            )
        }
    }
}

data class TipBucket(
    val currencyCode: String,
    val grossCents: Long,
    val tipOutCents: Long,
    val tipInCents: Long,
    val netCents: Long,
) {
    companion object {
        fun fromJson(o: JSONObject): TipBucket? {
            val currency = o.str("currency") ?: return null
            return TipBucket(
                currencyCode = currency,
                grossCents = o.optLong("gross_tips_cents"),
                tipOutCents = o.optLong("tip_out_cents"),
                tipInCents = o.optLong("tip_in_cents"),
                netCents = o.optLong("net_tips_cents"),
            )
        }
    }
}

data class PayStub(
    val payRunId: Long,
    val periodFrom: String?,
    val periodTo: String?,
    val status: String,
    val totalPayCents: Long,
) {
    companion object {
        fun fromJson(o: JSONObject): PayStub? {
            val id = o.longOrNull("pay_run_id") ?: return null
            return PayStub(
                payRunId = id,
                periodFrom = o.str("period_from"),
                periodTo = o.str("period_to"),
                status = o.str("status") ?: "unknown",
                totalPayCents = o.optLong("total_pay_cents"),
            )
        }
    }
}

// ---------------------------------------------------------------- station

data class StationSummary(
    val id: Long,
    val name: String,
    val status: String,
    val tier: String?,
    val countryCode: String?,
    val cashInAvailable: Boolean,
    val cashOutAvailable: Boolean,
) {
    val isActive: Boolean get() = status == "active"

    companion object {
        fun fromJson(o: JSONObject): StationSummary? {
            val id = o.longOrNull("id") ?: return null
            return StationSummary(
                id = id,
                name = o.str("name") ?: return null,
                status = o.str("status") ?: "unknown",
                tier = o.str("tier"),
                countryCode = o.str("country_code"),
                cashInAvailable = o.optBoolean("cash_in_available"),
                cashOutAvailable = o.optBoolean("cash_out_available"),
            )
        }
    }
}

data class StationInventoryLine(
    val currencyCode: String,
    val balanceMinor: Long,
    val reservedMinor: Long,
    val availableMinor: Long,
) {
    companion object {
        fun fromJson(o: JSONObject): StationInventoryLine? {
            val currency = o.str("currencyCode") ?: return null
            return StationInventoryLine(
                currencyCode = currency,
                balanceMinor = o.optLong("balanceMinor"),
                reservedMinor = o.optLong("reservedMinor"),
                availableMinor = o.optLong("availableMinor"),
            )
        }
    }
}

data class StationTransaction(
    val id: Long,
    val kind: String,
    val amountMinor: Long,
    val feeMinor: Long,
    val currencyCode: String,
    val status: String,
    val createdAt: String?,
) {
    companion object {
        fun fromJson(o: JSONObject): StationTransaction? {
            val id = o.longOrNull("id") ?: return null
            return StationTransaction(
                id = id,
                kind = o.str("kind") ?: "unknown",
                amountMinor = o.optLong("amount_minor"),
                feeMinor = o.optLong("fee_minor"),
                currencyCode = o.str("currency_code") ?: "",
                status = o.str("status") ?: "unknown",
                createdAt = o.str("created_at"),
            )
        }
    }
}

data class StationWorkspace(
    val station: StationSummary,
    val inventory: List<StationInventoryLine>,
    val openSessionCount: Int,
    val transactions: List<StationTransaction>,
    val earnings: List<Pair<String, Long>>,
) {
    companion object {
        fun fromJson(o: JSONObject): StationWorkspace? {
            val station = o.optJSONObject("station")?.let(StationSummary::fromJson)
                ?: return null
            return StationWorkspace(
                station = station,
                inventory = o.optJSONArray("inventory")
                    .typedObjects(StationInventoryLine::fromJson),
                openSessionCount = o.optJSONArray("openSessions")?.length() ?: 0,
                transactions = o.optJSONArray("transactions")
                    .typedObjects(StationTransaction::fromJson),
                earnings = o.optJSONArray("earnings").typedObjects { row ->
                    val currency = row.str("currency_code") ?: return@typedObjects null
                    currency to row.optLong("spread_and_discount")
                },
            )
        }
    }
}

data class StationSessionCreated(
    val sessionId: Long,
    val agentCode: String,
    val qrPayload: String?,
    val expiresAt: String?,
    val kind: String,
    val amountMinor: Long,
    val currencyCode: String,
    val feeMinor: Long,
    val cashMinor: Long,
    val direction: String?,
) {
    companion object {
        fun fromJson(o: JSONObject): StationSessionCreated? {
            val sessionId = o.longOrNull("sessionId") ?: return null
            val agentCode = o.str("agentCode") ?: return null
            return StationSessionCreated(
                sessionId = sessionId,
                agentCode = agentCode,
                qrPayload = o.str("qrPayload"),
                expiresAt = o.str("expiresAt"),
                kind = o.str("kind") ?: "unknown",
                amountMinor = o.optLong("amountMinor"),
                currencyCode = o.str("currencyCode") ?: "",
                feeMinor = o.optLong("feeMinor"),
                cashMinor = o.optLong("cashMinor"),
                direction = o.str("direction"),
            )
        }
    }
}

data class StationConsent(
    val sessionId: Long,
    val stationName: String?,
    val kind: String,
    val direction: String?,
    val amountMinor: Long,
    val currencyCode: String,
    val feeMinor: Long,
    val cashMinor: Long,
    val expiresAt: String?,
    val consentToken: String,
) {
    companion object {
        fun fromJson(o: JSONObject): StationConsent? {
            val facts = o.optJSONObject("consent") ?: return null
            val token = o.str("consentToken") ?: return null
            val sessionId = facts.longOrNull("sessionId") ?: return null
            return StationConsent(
                sessionId = sessionId,
                stationName = facts.str("stationName"),
                kind = facts.str("kind") ?: "unknown",
                direction = facts.str("direction"),
                amountMinor = facts.optLong("amountMinor"),
                currencyCode = facts.str("currencyCode") ?: "",
                feeMinor = facts.optLong("feeMinor"),
                cashMinor = facts.optLong("cashMinor"),
                expiresAt = facts.str("expiresAt"),
                consentToken = token,
            )
        }
    }
}

/** What the signed-in account may operate, proven by the server. */
data class OperatorAccess(
    val workspaces: List<RunnerWorkspace>,
    val stations: List<StationSummary>,
) {
    val hasOperatorSurface: Boolean get() = workspaces.isNotEmpty() || stations.isNotEmpty()
}

class OperatorApi(private val api: CustomerApi) {

    // Only a definitive denied/nonexistent role is empty. Transient errors
    // propagate to an unverified state so the shell can retry without
    // advertising any private work surface.
    private suspend fun <T> accessible(block: suspend () -> List<T>): List<T> =
        try { block() } catch (e: ApiException) {
            if (e.status == 403 || e.status == 404) emptyList() else throw e
        }
    suspend fun access(): OperatorAccess = OperatorAccess(
        accessible { workspaces() }, accessible { myStations() },
    )

    suspend fun workspaces(): List<RunnerWorkspace> =
        api.get("/runner/workspaces").optJSONArray("workspaces")
            .typedObjects(RunnerWorkspace::fromJson)

    suspend fun inbox(): RunnerInbox {
        val json = api.get("/runner/inbox")
        return RunnerInbox(
            workspaces = json.optJSONArray("workspaces")
                .typedObjects(RunnerWorkspace::fromJson),
            offers = json.optJSONArray("offers").typedObjects(RunnerTask::fromJson),
            assignments = json.optJSONArray("assignments")
                .typedObjects(RunnerTask::fromJson),
        )
    }

    suspend fun claim(task: RunnerTask) {
        api.post("/restaurants/${task.restaurantId}/runner/tasks/${task.id}/claim", JSONObject())
    }

    suspend fun decline(task: RunnerTask, reason: String) {
        val body = JSONObject()
        if (reason.isNotBlank()) body.put("reason", reason.trim())
        api.post("/restaurants/${task.restaurantId}/runner/tasks/${task.id}/decline", body)
    }

    suspend fun setStatus(task: RunnerTask, toStatus: String) {
        api.patch(
            "/restaurants/${task.restaurantId}/runner/tasks/${task.id}/status",
            JSONObject().put("status", toStatus),
        )
    }

    suspend fun logProof(
        task: RunnerTask,
        method: String,
        note: String,
        recipientName: String,
        code: String,
    ) {
        val body = JSONObject().put("method", method).put("note", note.trim())
        if (recipientName.isNotBlank()) body.put("recipient_name", recipientName.trim())
        if (method == "customer_code" && code.isNotBlank()) body.put("code", code.trim())
        api.post("/restaurants/${task.restaurantId}/runner/tasks/${task.id}/proofs", body)
    }

    suspend fun reportIssue(task: RunnerTask, note: String) {
        api.post(
            "/restaurants/${task.restaurantId}/runner/tasks/${task.id}/issues",
            JSONObject().put("note", note.trim()),
        )
    }

    suspend fun setPresence(restaurantId: Long, online: Boolean) {
        api.patch(
            "/restaurants/$restaurantId/runner/presence",
            JSONObject().put("online", online),
        )
    }

    /** Null when the server says this account does not manage dispatch. */
    suspend fun dispatchBoard(restaurantId: Long): DispatchBoard? {
        val json = try {
            api.get("/restaurants/$restaurantId/runner/dispatch")
        } catch (e: com.oxsteed.auth.ApiException) {
            if (e.status == 403 || e.status == 404) return null
            throw e
        }
        return DispatchBoard(
            tasks = json.optJSONArray("tasks").typedObjects(RunnerTask::fromJson)
                .map { it.copy(restaurantId = restaurantId) },
            roster = json.optJSONArray("roster")
                .typedObjects(DispatchRosterEntry::fromJson),
            exceptionCount = json.optJSONArray("exceptions")?.length() ?: 0,
        )
    }

    suspend fun assign(restaurantId: Long, taskId: Long, userId: String?) {
        val body = if (userId == null) {
            JSONObject().put("release", true)
        } else {
            JSONObject().put(
                "assigned_to",
                userId.toLongOrNull() ?: userId,
            )
        }
        api.patch("/restaurants/$restaurantId/runner/tasks/$taskId/dispatch", body)
    }

    suspend fun ledger(restaurantId: Long): List<LedgerBalance> =
        api.get("/restaurants/$restaurantId/runner/ledger")
            .optJSONArray("balances").typedObjects(LedgerBalance::fromJson)

    suspend fun registerRunnerDevice(
        restaurantId: Long,
        deviceId: String,
        publicKeyJwk: JSONObject,
    ): JSONObject = api.post(
        "/restaurants/$restaurantId/runner/offline/devices",
        JSONObject().put("deviceId", deviceId).put("publicKeyJwk", publicKeyJwk),
    ).optJSONObject("device") ?: JSONObject()

    suspend fun syncRunnerQueue(
        restaurantId: Long,
        deviceId: String,
        events: List<JSONObject>,
    ): JSONObject = api.post(
        "/restaurants/$restaurantId/runner/offline/sync",
        JSONObject().put("deviceId", deviceId)
            .put("events", JSONArray().apply { events.forEach { put(it) } }),
    )

    // ------------------------------------------------------------ portal

    suspend fun portalBootstrap(restaurantId: Long): PortalBootstrap {
        val json = api.get("/food/my/restaurants/$restaurantId/portal")
        return PortalBootstrap.fromJson(json)
            ?: throw com.oxsteed.auth.ApiException(502, null)
    }

    data class TimeEntries(val entries: List<TimeEntry>, val open: TimeEntry?)

    suspend fun timeEntries(businessId: Long): TimeEntries {
        val json = api.get("/businesses/$businessId/staff/time-entries/mine")
        return TimeEntries(
            entries = json.optJSONArray("entries").typedObjects(TimeEntry::fromJson),
            open = json.optJSONObject("open_entry")?.let(TimeEntry::fromJson),
        )
    }

    suspend fun clockIn(
        businessId: Long,
        restaurantId: Long,
        locationId: Long?,
        staffPin: String,
    ) {
        val body = JSONObject()
            .put("source", "android")
            .put("restaurant_id", restaurantId)
        if (locationId != null) body.put("location_id", locationId)
        if (staffPin.isNotBlank()) body.put("staff_pin", staffPin.trim())
        api.post("/businesses/$businessId/staff/clock-in", body)
    }

    suspend fun clockOut(businessId: Long, entryId: Long) {
        api.post("/businesses/$businessId/staff/clock-out/$entryId", JSONObject())
    }

    suspend fun punchBreak(businessId: Long, entryId: Long, start: Boolean) {
        api.post(
            "/businesses/$businessId/staff/time-entries/$entryId/break",
            JSONObject().put("action", if (start) "start" else "end"),
        )
    }

    suspend fun schedule(restaurantId: Long): List<PortalShift> =
        api.get("/restaurants/$restaurantId/schedule/mine")
            .optJSONArray("shifts").typedObjects(PortalShift::fromJson)

    suspend fun acknowledgeShift(restaurantId: Long, shiftId: Long) {
        api.post("/restaurants/$restaurantId/schedule/mine/$shiftId/acknowledge", JSONObject())
    }

    suspend fun payEstimate(restaurantId: Long): PayEstimate =
        PayEstimate.fromJson(api.get("/restaurants/$restaurantId/pay/mine"))

    suspend fun tips(restaurantId: Long): List<TipBucket> =
        api.get("/restaurants/$restaurantId/tips/mine")
            .optJSONArray("currencies").typedObjects(TipBucket::fromJson)

    suspend fun payStubs(restaurantId: Long): List<PayStub> =
        api.get("/restaurants/$restaurantId/pay/mine/stubs")
            .optJSONArray("stubs").typedObjects(PayStub::fromJson)

    suspend fun registerPunchDevice(
        businessId: Long,
        deviceId: String,
        publicKeyJwk: JSONObject,
    ): JSONObject = api.post(
        "/businesses/$businessId/staff/offline-punch/devices",
        JSONObject().put("deviceId", deviceId).put("publicKeyJwk", publicKeyJwk),
    ).optJSONObject("device") ?: JSONObject()

    suspend fun syncPunchQueue(
        businessId: Long,
        deviceId: String,
        events: List<JSONObject>,
    ): JSONObject = api.post(
        "/businesses/$businessId/staff/offline-punch/sync",
        JSONObject().put("deviceId", deviceId)
            .put("events", JSONArray().apply { events.forEach { put(it) } }),
    )

    // ------------------------------------------------------------ station

    suspend fun myStations(): List<StationSummary> =
        api.get("/credit-cashback/stations/mine").optJSONArray("stations")
            .typedObjects(StationSummary::fromJson)

    suspend fun stationWorkspace(stationId: Long): StationWorkspace {
        val json = api.get("/credit-cashback/stations/$stationId/workspace")
        return StationWorkspace.fromJson(json)
            ?: throw com.oxsteed.auth.ApiException(502, null)
    }

    suspend fun setStationAvailability(
        stationId: Long,
        cashInAvailable: Boolean?,
        cashOutAvailable: Boolean?,
    ) {
        val body = JSONObject()
        if (cashInAvailable != null) body.put("cashInAvailable", cashInAvailable)
        if (cashOutAvailable != null) body.put("cashOutAvailable", cashOutAvailable)
        api.patch("/credit-cashback/stations/$stationId/availability", body)
    }

    suspend fun createStationSession(
        stationId: Long,
        kind: String,
        amountMinor: Long,
        currencyCode: String,
    ): StationSessionCreated {
        require(kind == "cash_in" || kind == "cash_out") { "unsupported station kind" }
        val json = api.post(
            "/credit-cashback/stations/$stationId/sessions",
            JSONObject()
                .put("kind", kind)
                .put("amountMinor", amountMinor)
                .put("currencyCode", currencyCode),
        )
        return StationSessionCreated.fromJson(json)
            ?: throw com.oxsteed.auth.ApiException(502, null)
    }

    suspend fun previewStationSession(token: String, sessionId: Long?): StationConsent {
        val body = JSONObject().put("token", token)
        if (sessionId != null) body.put("sessionId", sessionId)
        val json = api.post("/credit-cashback/stations/sessions/preview", body)
        return StationConsent.fromJson(json)
            ?: throw com.oxsteed.auth.ApiException(502, null)
    }

    /** Moves money on server success only; unknown outcome stays unknown. */
    suspend fun confirmStationSession(
        token: String,
        sessionId: Long?,
        consentToken: String,
        agentCode: String,
        pin: String,
    ): JSONObject {
        val body = JSONObject()
            .put("token", token)
            .put("consentToken", consentToken)
            .put("agentCode", agentCode.trim())
            .put("pin", pin.trim())
        if (sessionId != null) body.put("sessionId", sessionId)
        return api.post("/credit-cashback/stations/sessions/confirm", body)
    }
}
