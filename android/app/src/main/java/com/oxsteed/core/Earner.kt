package com.oxsteed.core

import org.json.JSONObject

/**
 * Earner core (D-2565..D-2568): helper jobs, bids, incoming bookings,
 * earnings, and the restaurant operator order queue, all on existing
 * endpoints. No Android-only backend, no invented fields. Credit and
 * Messages stay the shared wallet/conversation surfaces from customer
 * core; the Work tab links into them instead of forking them.
 *
 * Contract notes verified against the server:
 * - GET /jobs/me/list?role=helper -> bare array of assigned jobs.
 * - GET /jobs?status=published -> {jobs:[...]} public serializer.
 * - POST /jobs/:id/start (accepted -> in_progress),
 *   POST /jobs/:id/complete (in_progress; escrow jobs become a
 *   completion request the customer confirms).
 * - GET /bids/me -> bare array; POST /bids {job_id, amount, message}
 *   amount in major units of the job currency, server converts;
 *   POST /bids/:id/withdraw.
 * - GET /bookings/incoming -> {success, data:[calendar bookings]};
 *   POST /bookings/:id/accept, POST /bookings/:id/decline {reason}.
 * - GET /main-app/earnings -> {summary, jobs, accounts} one currency
 *   scope, amounts in minor units, currency may honestly be null.
 * - GET /food/my/restaurants -> {restaurants:[...]};
 *   GET /food/restaurants/:id/orders?scope=active -> {orders:[...]};
 *   PATCH /food/restaurants/:id/orders/:orderId/status {status}
 *   with an Idempotency-Key the server honors.
 */

data class EarnerJob(
    val id: String,
    val title: String,
    val status: String,
    val categoryName: String?,
    val city: String?,
    val state: String?,
    val budgetMinCents: Long?,
    val budgetMaxCents: Long?,
    val currencyCode: String?,
    val bidCount: Int,
    val scheduledDate: String?,
    val createdAt: String?,
) {
    /** Next helper action the server state machine allows, if any. */
    val nextAction: String?
        get() = when (status) {
            "accepted" -> "start"
            "in_progress" -> "complete"
            else -> null
        }

    companion object {
        fun fromJson(o: JSONObject): EarnerJob? {
            val id = o.optString("id").ifBlank { return null }
            val title = o.optString("title").ifBlank { return null }
            fun cents(key: String): Long? =
                if (o.has(key) && !o.isNull(key)) o.optLong(key) else null
            return EarnerJob(
                id = id,
                title = title,
                status = o.optString("status").ifBlank { "unknown" },
                categoryName = o.optString("category_name").ifBlank { null },
                city = o.optString("location_city").ifBlank { null },
                state = o.optString("location_state").ifBlank { null },
                budgetMinCents = cents("budget_min_cents"),
                budgetMaxCents = cents("budget_max_cents"),
                currencyCode = o.optString("currency_code").ifBlank { null },
                bidCount = o.optInt("bid_count"),
                scheduledDate = o.optString("scheduled_date").ifBlank { null },
                createdAt = o.optString("created_at").ifBlank { null },
            )
        }
    }
}

data class EarnerBid(
    val id: String,
    val jobId: String,
    val jobTitle: String?,
    val status: String,
    val amountCents: Long?,
    val currencyCode: String?,
    val message: String?,
    val createdAt: String?,
) {
    companion object {
        fun fromJson(o: JSONObject): EarnerBid? {
            val id = o.optString("id").ifBlank { return null }
            return EarnerBid(
                id = id,
                jobId = o.optString("job_id"),
                jobTitle = o.optString("job_title").ifBlank { null },
                status = o.optString("status").ifBlank { "unknown" },
                amountCents = if (o.has("amount_cents") && !o.isNull("amount_cents")) {
                    o.optLong("amount_cents")
                } else {
                    null
                },
                currencyCode = o.optString("currency_code").ifBlank { null },
                message = o.optString("message").ifBlank { null },
                createdAt = o.optString("created_at").ifBlank { null },
            )
        }
    }
}

data class IncomingBooking(
    val id: String,
    val serviceName: String,
    val status: String,
    val requestedDate: String?,
    val requestedStartTime: String?,
    val requestedEndTime: String?,
    val serviceLocation: String?,
    val description: String?,
    val customerName: String?,
    val conversationId: String?,
    val expiresAt: String?,
) {
    val isPending: Boolean get() = status == "pending"

    companion object {
        fun fromJson(o: JSONObject): IncomingBooking? {
            val id = o.optString("id").ifBlank { return null }
            fun field(camel: String, snake: String): String? =
                o.optString(camel).ifBlank { o.optString(snake) }.ifBlank { null }
            return IncomingBooking(
                id = id,
                serviceName = field("serviceName", "service_name") ?: return null,
                status = o.optString("status").ifBlank { "unknown" },
                requestedDate = field("requestedDate", "requested_date"),
                requestedStartTime = field("requestedStartTime", "requested_start_time"),
                requestedEndTime = field("requestedEndTime", "requested_end_time"),
                serviceLocation = field("serviceLocation", "service_location"),
                description = o.optString("description").ifBlank { null },
                customerName = field("customerName", "customer_name"),
                conversationId = field("conversationId", "conversation_id"),
                expiresAt = field("expiresAt", "expires_at"),
            )
        }
    }
}

data class EarningsJob(
    val id: String,
    val title: String,
    val completedAt: String?,
    val amountCents: Long?,
    val currencyCode: String?,
    val payoutStatus: String?,
    val paidCents: Long?,
    val pendingCents: Long?,
)

data class EarningsSummary(
    val currencyCode: String?,
    val completedJobs: Int,
    val lifetimeCents: Long,
    val weekCents: Long,
    val monthCents: Long,
    val availableCents: Long,
    val pendingCents: Long,
    val paidCents: Long,
    val jobs: List<EarningsJob>,
) {
    companion object {
        fun fromJson(o: JSONObject): EarningsSummary {
            val summary = o.optJSONObject("summary") ?: JSONObject()
            val jobs = mutableListOf<EarningsJob>()
            o.optJSONArray("jobs")?.let { arr ->
                for (i in 0 until arr.length()) {
                    val job = arr.optJSONObject(i) ?: continue
                    fun cents(key: String): Long? =
                        if (job.has(key) && !job.isNull(key)) job.optLong(key) else null
                    jobs += EarningsJob(
                        id = job.optString("id"),
                        title = job.optString("title"),
                        completedAt = job.optString("completedAt").ifBlank { null },
                        amountCents = cents("amountCents"),
                        currencyCode = job.optString("currencyCode").ifBlank { null },
                        payoutStatus = job.optString("payoutStatus").ifBlank { null },
                        paidCents = cents("paidCents"),
                        pendingCents = cents("pendingCents"),
                    )
                }
            }
            return EarningsSummary(
                currencyCode = summary.optString("currencyCode").ifBlank { null },
                completedJobs = summary.optInt("completedJobs"),
                lifetimeCents = summary.optLong("lifetimeCents"),
                weekCents = summary.optLong("weekCents"),
                monthCents = summary.optLong("monthCents"),
                availableCents = summary.optLong("availableCents"),
                pendingCents = summary.optLong("pendingCents"),
                paidCents = summary.optLong("paidCents"),
                jobs = jobs,
            )
        }
    }
}

/** Operator order transitions the server allows from each status. */
object OperatorOrderFlow {
    private val NEXT = mapOf(
        "received" to listOf("accepted", "preparing", "cancelled"),
        "accepted" to listOf("preparing", "cancelled"),
        "preparing" to listOf("ready", "cancelled"),
        "ready" to listOf("completed", "cancelled"),
    )

    fun nextStatuses(status: String): List<String> = NEXT[status] ?: emptyList()
}

class EarnerApi(private val api: CustomerApi) {
    suspend fun assignedJobs(): List<EarnerJob> =
        api.getArray("/jobs/me/list?role=helper&limit=50").mapObjects(EarnerJob::fromJson)

    suspend fun openJobs(): List<EarnerJob> =
        api.get("/jobs?status=published&limit=30").optJSONArray("jobs")
            .mapObjects(EarnerJob::fromJson)

    suspend fun jobAction(jobId: String, action: String) {
        require(action == "start" || action == "complete") { "unsupported job action" }
        api.post("/jobs/$jobId/$action", JSONObject())
    }

    suspend fun myBids(): List<EarnerBid> =
        api.getArray("/bids/me?limit=50").mapObjects(EarnerBid::fromJson)

    /**
     * Places a bid. The amount travels in major units exactly as the
     * helper typed it; the server converts to the job currency's minor
     * units and rejects a mismatched currency, so no client rounding
     * can invent a price.
     */
    suspend fun placeBid(jobId: String, amountMajor: String, message: String): EarnerBid {
        val body = JSONObject()
            .put("job_id", jobId)
            .put("amount", amountMajor)
        if (message.isNotBlank()) body.put("message", message.trim())
        val json = api.post("/bids", body)
        return EarnerBid.fromJson(json) ?: throw com.oxsteed.auth.ApiException(502, null)
    }

    suspend fun withdrawBid(bidId: String) {
        api.post("/bids/$bidId/withdraw", JSONObject())
    }

    suspend fun incomingBookings(): List<IncomingBooking> =
        api.get("/bookings/incoming?statuses=pending,accepted,counter_proposed")
            .optJSONArray("data").mapObjects(IncomingBooking::fromJson)

    suspend fun acceptBooking(bookingId: String) {
        api.post("/bookings/$bookingId/accept", JSONObject())
    }

    suspend fun declineBooking(bookingId: String, reason: String) {
        val body = JSONObject()
        if (reason.isNotBlank()) body.put("reason", reason.trim())
        api.post("/bookings/$bookingId/decline", body)
    }

    suspend fun earnings(): EarningsSummary =
        EarningsSummary.fromJson(api.get("/main-app/earnings?limit=20"))

    suspend fun myRestaurants(): List<RestaurantSummary> =
        api.get("/food/my/restaurants").optJSONArray("restaurants")
            .mapObjects(RestaurantSummary::fromJson)

    suspend fun operatorOrders(restaurantId: String): List<FoodOrder> =
        api.get("/food/restaurants/$restaurantId/orders?scope=active&limit=50")
            .optJSONArray("orders").mapObjects(FoodOrder::fromJson)

    suspend fun operatorOrderStatus(
        restaurantId: String,
        orderId: String,
        status: String,
        idempotencyKey: String,
    ) {
        api.patch(
            "/food/restaurants/$restaurantId/orders/$orderId/status",
            JSONObject().put("status", status),
            extraHeaders = mapOf("Idempotency-Key" to idempotencyKey),
        )
    }
}
