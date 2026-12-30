package com.oxsteed.core

import android.content.Context
import com.oxsteed.auth.ApiException
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.util.Currency
import java.util.Locale

/**
 * Checkout and booking creation (D-2560..D-2564) on the existing API.
 *
 * Long-term system: the same persisted server quote the web checkout
 * consumes (`POST /food/restaurants/:id/orders/quote` stores a priced
 * snapshot with expiry and a request fingerprint; order creation
 * consumes it and fails closed on mismatch or unpaid expiry). Android
 * never prices anything itself: menu prices are display only, the
 * quote is the only total, and any edit invalidates the quote before
 * the place button can fire.
 *
 * Money fails closed, offline never fakes success:
 * - A place attempt is persisted encrypted, owner-scoped, BEFORE the
 *   request, with its client idempotency key. An unknown outcome
 *   (offline, timeout, 5xx) stays "waiting" and retries with the same
 *   key and payload, so the server replays instead of double-ordering.
 * - A definitive server refusal (4xx) marks the attempt failed; it is
 *   never auto-retried and never shown as placed.
 * - Card (`pay_now`/`card`) and direct-payment proof modes are not
 *   offered: this build cannot complete them (no Stripe SDK, no proof
 *   upload), and orderable-only means hiding what cannot complete.
 */

data class RestaurantSummary(
    val id: String,
    val name: String,
    val description: String?,
    val city: String?,
    val currencyCode: String,
    val fulfillmentModes: List<String>,
    val acceptsOnlineOrders: Boolean,
    val prepTimeMin: Int?,
    val rating: Double?,
    val reviewCount: Int,
) {
    companion object {
        fun fromJson(o: JSONObject): RestaurantSummary? {
            val id = o.optString("id").ifBlank { return null }
            val name = o.optString("display_name").ifBlank { return null }
            val modes = mutableListOf<String>()
            o.optJSONArray("fulfillment_modes")?.let { arr ->
                for (i in 0 until arr.length()) arr.optString(i).takeIf { it.isNotBlank() }?.let(modes::add)
            }
            return RestaurantSummary(
                id = id,
                name = name,
                description = o.optString("description").ifBlank { null },
                city = listOf(o.optString("address_city"), o.optString("address_state"))
                    .filter { it.isNotBlank() }.joinToString(", ").ifBlank { null },
                currencyCode = o.optString("currency_code").ifBlank { "" },
                fulfillmentModes = modes,
                acceptsOnlineOrders = o.optBoolean("accepts_online_orders", true),
                prepTimeMin = if (o.has("prep_time_min") && !o.isNull("prep_time_min")) {
                    o.optInt("prep_time_min")
                } else {
                    null
                },
                rating = if (o.has("avg_rating") && !o.isNull("avg_rating")) o.optDouble("avg_rating") else null,
                reviewCount = o.optInt("review_count"),
            )
        }
    }
}

data class ModifierOption(val id: String, val name: String, val priceDeltaCents: Long, val isAvailable: Boolean)

data class ModifierGroup(
    val id: String,
    val name: String,
    val minSelect: Int,
    val maxSelect: Int,
    val isRequired: Boolean,
    val options: List<ModifierOption>,
) {
    /** Effective minimum: a required group needs at least one pick. */
    val effectiveMin: Int get() = maxOf(minSelect, if (isRequired) 1 else 0)
}

data class MenuItem(
    val id: String,
    val name: String,
    val description: String?,
    val priceCents: Long,
    val currencyCode: String,
    val isAvailable: Boolean,
    val categoryName: String?,
    val modifierGroups: List<ModifierGroup>,
) {
    companion object {
        fun fromJson(o: JSONObject, categoryName: String?): MenuItem? {
            val id = o.optString("id").ifBlank { return null }
            val name = o.optString("name").ifBlank { return null }
            val groups = mutableListOf<ModifierGroup>()
            o.optJSONArray("modifierGroups")?.let { arr ->
                for (i in 0 until arr.length()) {
                    val g = arr.optJSONObject(i) ?: continue
                    val options = mutableListOf<ModifierOption>()
                    g.optJSONArray("options")?.let { opts ->
                        for (j in 0 until opts.length()) {
                            val opt = opts.optJSONObject(j) ?: continue
                            val optId = opt.optString("id")
                            if (optId.isBlank()) continue
                            options += ModifierOption(
                                id = optId,
                                name = opt.optString("name"),
                                priceDeltaCents = opt.optLong("priceDeltaCents"),
                                isAvailable = opt.optBoolean("isAvailable", true),
                            )
                        }
                    }
                    groups += ModifierGroup(
                        id = g.optString("id"),
                        name = g.optString("name"),
                        minSelect = g.optInt("minSelect"),
                        maxSelect = g.optInt("maxSelect"),
                        isRequired = g.optBoolean("isRequired"),
                        options = options,
                    )
                }
            }
            return MenuItem(
                id = id,
                name = name,
                description = o.optString("description").ifBlank { null },
                priceCents = o.optLong("price_cents"),
                currencyCode = o.optString("currency_code").ifBlank { "" },
                isAvailable = o.optBoolean("is_available", true),
                categoryName = categoryName,
                modifierGroups = groups,
            )
        }
    }
}

data class RestaurantMenu(val restaurant: RestaurantSummary, val items: List<MenuItem>)

/** One cart line: an item plus its exact modifier picks. */
data class CartLine(
    val menuItemId: String,
    val name: String,
    val quantity: Int,
    val modifierIds: List<String>,
    val modifierNames: List<String>,
) {
    val key: String get() = menuItemId + "|" + modifierIds.sorted().joinToString(",")
}

/** Pure cart operations, unit-tested without Android. */
object Cart {
    fun add(lines: List<CartLine>, line: CartLine): List<CartLine> {
        val existing = lines.firstOrNull { it.key == line.key }
        return if (existing == null) {
            lines + line
        } else {
            lines.map {
                if (it.key == line.key) it.copy(quantity = minOf(99, it.quantity + line.quantity)) else it
            }
        }
    }

    fun setQuantity(lines: List<CartLine>, key: String, quantity: Int): List<CartLine> =
        if (quantity <= 0) {
            lines.filterNot { it.key == key }
        } else {
            lines.map { if (it.key == key) it.copy(quantity = minOf(99, quantity)) else it }
        }

    // The acknowledged purchase removes exactly its submitted quantities;
    // cart edits made after the original request are not cleared wholesale.
    fun afterPurchase(lines: List<CartLine>, attempt: PendingAttempt): List<CartLine> {
        val payload = JSONObject(attempt.payloadJson)
        val bought = payload.optJSONArray("items") ?: throw IllegalStateException("Missing purchased items")
        var remaining = lines
        for (i in 0 until bought.length()) {
            val item = bought.getJSONObject(i)
            val modifiers = item.optJSONArray("modifierIds") ?: JSONArray()
            val key = item.optString("menuItemId") + "|" +
                (0 until modifiers.length()).map { modifiers.optString(it) }.sorted().joinToString(",")
            val line = remaining.firstOrNull { it.key == key } ?: continue
            remaining = setQuantity(remaining, key, line.quantity - item.getInt("quantity"))
        }
        return remaining
    }

    /** Modifier picks satisfy every group minimum and maximum. */
    fun modifiersValid(item: MenuItem, selectedIds: Set<String>): Boolean =
        item.modifierGroups.all { group ->
            val picked = group.options.count { it.id in selectedIds && it.isAvailable }
            val unavailablePicked = group.options.any { it.id in selectedIds && !it.isAvailable }
            !unavailablePicked && picked >= group.effectiveMin &&
                (group.maxSelect <= 0 || picked <= group.maxSelect)
        }

    fun toJson(lines: List<CartLine>): String =
        JSONArray().apply {
            lines.forEach { line ->
                put(
                    JSONObject()
                        .put("menuItemId", line.menuItemId)
                        .put("name", line.name)
                        .put("quantity", line.quantity)
                        .put("modifierIds", JSONArray(line.modifierIds))
                        .put("modifierNames", JSONArray(line.modifierNames)),
                )
            }
        }.toString()

    fun fromJson(text: String?): List<CartLine> {
        if (text.isNullOrBlank()) return emptyList()
        return try {
            val arr = JSONArray(text)
            val out = mutableListOf<CartLine>()
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val id = o.optString("menuItemId")
                if (id.isBlank()) continue
                fun strings(key: String): List<String> {
                    val a = o.optJSONArray(key) ?: return emptyList()
                    return (0 until a.length()).mapNotNull { a.optString(it).ifBlank { null } }
                }
                out += CartLine(
                    menuItemId = id,
                    name = o.optString("name"),
                    quantity = o.optInt("quantity", 1).coerceIn(1, 99),
                    modifierIds = strings("modifierIds"),
                    modifierNames = strings("modifierNames"),
                )
            }
            out
        } catch (_: Exception) {
            emptyList()
        }
    }
}

/** Payment modes this build can actually complete end to end. */
enum class CheckoutPaymentMode(val apiValue: String) {
    PayAtRestaurant("pay_at_restaurant"),
    OxSteedCredit("oxsteed_credit"),
    RestaurantCredit("restaurant_credit"),
    ;

    companion object {
        /**
         * Maps the server's supported modes to completable ones.
         * `pay_now`/`card` need the Stripe SDK and `direct_payment`
         * needs proof upload; neither exists in this build, so they
         * hide instead of dead-ending at the last step.
         */
        fun completable(supportedModes: List<String>): List<CheckoutPaymentMode> {
            val out = mutableListOf<CheckoutPaymentMode>()
            for (mode in supportedModes) {
                val mapped = when (mode) {
                    "pay_at_counter", "pay_at_restaurant" -> PayAtRestaurant
                    "oxsteed_credit" -> OxSteedCredit
                    "restaurant_credit", "wallet_credit" -> RestaurantCredit
                    else -> null
                }
                if (mapped != null && mapped !in out) out += mapped
            }
            return out
        }
    }
}

data class DeliveryAddress(
    val line1: String = "",
    val city: String = "",
    val state: String = "",
    val zip: String = "",
    val instructions: String = "",
) {
    val isComplete: Boolean get() = line1.isNotBlank() && city.isNotBlank()
    fun toJson(): JSONObject = JSONObject()
        .put("line1", line1.trim())
        .put("city", city.trim())
        .put("state", state.trim())
        .put("zip", zip.trim())
        .put("instructions", instructions.trim())
}

/** Everything that changes the price; any change invalidates the quote. */
data class CheckoutInputs(
    val restaurantId: String,
    val lines: List<CartLine>,
    val fulfillmentType: String,
    val paymentMode: CheckoutPaymentMode,
    val tipCents: Long,
    val discountCode: String,
    val deliveryAddress: DeliveryAddress?,
    val kitchenNotes: String,
) {
    /** Local identity of the priced cart; the server fingerprint is authoritative. */
    val fingerprint: String
        get() = listOf(
            restaurantId,
            fulfillmentType,
            paymentMode.apiValue,
            tipCents.toString(),
            discountCode.trim().lowercase(Locale.US),
            deliveryAddress?.toJson()?.toString() ?: "",
            lines.sortedBy { it.key }
                .joinToString(";") { "${it.key}x${it.quantity}" },
        ).joinToString("|")

    fun itemsJson(): JSONArray = JSONArray().apply {
        lines.forEach { line ->
            put(
                JSONObject()
                    .put("menuItemId", line.menuItemId.toLongOrNull() ?: line.menuItemId)
                    .put("quantity", line.quantity)
                    .put(
                        "modifierIds",
                        JSONArray().apply {
                            line.modifierIds.forEach { put(it.toLongOrNull() ?: it) }
                        },
                    ),
            )
        }
    }

    fun quotePayload(): JSONObject {
        val body = JSONObject()
            .put("orderSource", "mobile")
            .put("fulfillmentType", fulfillmentType)
            .put("paymentMode", paymentMode.apiValue)
            .put("tipCents", tipCents)
            .put("items", itemsJson())
        if (discountCode.isNotBlank()) body.put("discountCode", discountCode.trim())
        if (fulfillmentType == "delivery" && deliveryAddress != null) {
            body.put("deliveryAddress", deliveryAddress.toJson())
        }
        return body
    }

    fun orderPayload(quoteId: String): JSONObject {
        val body = quotePayload().put("quoteId", quoteId)
        if (kitchenNotes.isNotBlank()) body.put("kitchenNotes", kitchenNotes.trim())
        return body
    }
}

/** The persisted server quote: the only total the UI may show or charge. */
data class OrderQuote(
    val quoteId: String,
    val expiresAt: String?,
    val currencyCode: String,
    val subtotalCents: Long,
    val discountCents: Long,
    val taxCents: Long,
    val serviceFeeCents: Long,
    val deliveryFeeCents: Long,
    val tipCents: Long,
    val totalCents: Long,
    val estimatedReadyMinutes: Int?,
    val supportedModes: List<String>,
    val cashbackBonusMinor: Long?,
    val inputsFingerprint: String,
) {
    fun isExpired(now: Instant = Instant.now()): Boolean {
        val expiry = expiresAt?.let {
            try {
                Instant.parse(it)
            } catch (_: Exception) {
                try {
                    java.time.OffsetDateTime.parse(it).toInstant()
                } catch (_: Exception) {
                    null
                }
            }
        } ?: return true // missing/unparseable expiry: requote, never place on faith
        return !expiry.isAfter(now)
    }

    /** Quote money lines, same honesty rules as a placed order. */
    fun moneyLines(): List<MoneyLine> {
        val lines = mutableListOf(MoneyLine(MoneyLineKind.SUBTOTAL, subtotalCents))
        if (discountCents > 0) lines += MoneyLine(MoneyLineKind.DISCOUNT, -discountCents)
        if (taxCents > 0) lines += MoneyLine(MoneyLineKind.TAX, taxCents)
        if (serviceFeeCents > 0) lines += MoneyLine(MoneyLineKind.SERVICE_FEE, serviceFeeCents)
        if (deliveryFeeCents > 0) lines += MoneyLine(MoneyLineKind.DELIVERY_FEE, deliveryFeeCents)
        if (tipCents > 0) lines += MoneyLine(MoneyLineKind.TIP, tipCents)
        lines += MoneyLine(MoneyLineKind.TOTAL, totalCents)
        return lines
    }

    companion object {
        fun fromJson(quote: JSONObject, supportedModes: List<String>, fingerprint: String): OrderQuote? {
            val quoteId = quote.optString("quoteId").ifBlank { quote.optString("quote_id") }
                .ifBlank { return null }
            if (!quote.has("totalCents") && !quote.has("total_cents")) return null
            fun cents(camel: String, snake: String): Long =
                if (quote.has(camel)) quote.optLong(camel) else quote.optLong(snake)
            val cashback = quote.optJSONObject("cashback_preview")
                ?.optLong("bonus_minor")?.takeIf { it > 0 }
            return OrderQuote(
                quoteId = quoteId,
                expiresAt = quote.optString("expiresAt").ifBlank { quote.optString("expires_at") }
                    .ifBlank { null },
                currencyCode = quote.optString("currencyCode")
                    .ifBlank { quote.optString("currency_code") }.ifBlank { "" },
                subtotalCents = cents("subtotalCents", "subtotal_cents"),
                discountCents = cents("discountCents", "discount_cents"),
                taxCents = cents("taxCents", "tax_cents"),
                serviceFeeCents = cents("serviceFeeCents", "service_fee_cents"),
                deliveryFeeCents = cents("deliveryFeeCents", "delivery_fee_cents"),
                tipCents = cents("tipCents", "tip_cents"),
                totalCents = cents("totalCents", "total_cents"),
                estimatedReadyMinutes = if (quote.has("estimatedReadyMinutes")) {
                    quote.optInt("estimatedReadyMinutes")
                } else {
                    null
                },
                supportedModes = supportedModes,
                cashbackBonusMinor = cashback,
                inputsFingerprint = fingerprint,
            )
        }
    }
}

/**
 * Parses a customer-typed tip in major units into minor units using the
 * currency's own fraction digits. Blank is zero; garbage is null so the
 * UI can refuse instead of guessing an amount.
 */
fun parseTipToMinor(text: String, currencyCode: String): Long? {
    val trimmed = text.trim()
    if (trimmed.isEmpty()) return 0L
    val digits = try {
        Currency.getInstance(currencyCode.uppercase(Locale.US)).defaultFractionDigits
    } catch (_: Exception) {
        2
    }.coerceIn(0, 3)
    val match = Regex("""^(\d+)(?:[.,](\d+))?$""").matchEntire(trimmed) ?: return null
    val whole = match.groupValues[1].toLongOrNull() ?: return null
    if (whole > 1_000_000L) return null
    var scale = 1L
    repeat(digits) { scale *= 10L }
    val fractionText = match.groupValues[2]
    if (fractionText.length > digits) return null
    val fraction = if (fractionText.isEmpty()) {
        0L
    } else {
        fractionText.padEnd(digits, '0').toLongOrNull() ?: return null
    }
    return whole * scale + fraction
}

enum class AttemptState { WAITING, FAILED }

/**
 * A place/booking attempt persisted before sending. Retries reuse the
 * same idempotency key and payload; the server replays the original
 * record instead of creating a second one.
 */
data class PendingAttempt(
    val kind: String, // "food_order" or "booking"
    val clientId: String,
    val targetId: String, // restaurant id or provider id
    val targetName: String,
    val payloadJson: String,
    val totalCents: Long?,
    val currencyCode: String?,
    val createdAtMillis: Long,
    val state: AttemptState = AttemptState.WAITING,
    val failureMessage: String? = null,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("kind", kind)
        .put("clientId", clientId)
        .put("targetId", targetId)
        .put("targetName", targetName)
        .put("payloadJson", payloadJson)
        .put("totalCents", totalCents ?: JSONObject.NULL)
        .put("currencyCode", currencyCode ?: JSONObject.NULL)
        .put("createdAtMillis", createdAtMillis)
        .put("state", state.name)
        .put("failureMessage", failureMessage ?: JSONObject.NULL)

    companion object {
        fun fromJson(o: JSONObject): PendingAttempt? {
            val kind = o.optString("kind").ifBlank { return null }
            val clientId = o.optString("clientId").ifBlank { return null }
            return PendingAttempt(
                kind = kind,
                clientId = clientId,
                targetId = o.optString("targetId"),
                targetName = o.optString("targetName"),
                payloadJson = o.optString("payloadJson"),
                totalCents = if (o.has("totalCents") && !o.isNull("totalCents")) {
                    o.optLong("totalCents")
                } else {
                    null
                },
                currencyCode = o.optString("currencyCode").ifBlank { null },
                createdAtMillis = o.optLong("createdAtMillis"),
                state = if (o.optString("state") == AttemptState.FAILED.name) {
                    AttemptState.FAILED
                } else {
                    AttemptState.WAITING
                },
                failureMessage = o.optString("failureMessage").ifBlank { null },
            )
        }
    }
}

/** Pure attempt-queue operations, unit-tested without Android. */
object AttemptQueue {
    fun enqueue(queue: List<PendingAttempt>, attempt: PendingAttempt): List<PendingAttempt> =
        if (queue.any { it.clientId == attempt.clientId }) queue else queue + attempt

    fun remove(queue: List<PendingAttempt>, clientId: String): List<PendingAttempt> =
        queue.filterNot { it.clientId == clientId }

    fun markFailed(
        queue: List<PendingAttempt>,
        clientId: String,
        message: String?,
    ): List<PendingAttempt> = queue.map {
        if (it.clientId == clientId) {
            it.copy(state = AttemptState.FAILED, failureMessage = message)
        } else {
            it
        }
    }

    /**
     * Outcome classification: offline/5xx/429 mean the server may or
     * may not have the record, so the attempt stays waiting and the
     * same key retries. A definitive 4xx refusal fails it closed.
     */
    fun stateAfter(status: Int): AttemptState =
        if (status == 0 || status == 429 || status >= 500) AttemptState.WAITING else AttemptState.FAILED

    fun serialize(queue: List<PendingAttempt>): String =
        JSONArray().apply { queue.forEach { put(it.toJson()) } }.toString()

    fun deserialize(text: String?): List<PendingAttempt> {
        if (text.isNullOrBlank()) return emptyList()
        return try {
            JSONArray(text).mapObjects(PendingAttempt::fromJson)
        } catch (_: Exception) {
            emptyList()
        }
    }
}

/**
 * Encrypted, owner-scoped store for pending attempts and cart drafts.
 * Owner-scoped records survive sign-out for same-account reconciliation.
 * Ambiguous legacy zero-key records are left isolated, never auto-replayed.
 */
class CheckoutStore(context: Context) {
    private val store = SecureStore(context, PREFS, ALIAS)

    fun loadAttempts(userId: String): List<PendingAttempt> =
        AttemptQueue.deserialize(store.get("attempts_$userId"))

    fun saveAttempts(userId: String, queue: List<PendingAttempt>) {
        store.putBatch(mapOf("attempts_$userId" to queue.takeIf { it.isNotEmpty() }?.let(AttemptQueue::serialize)))
    }

    fun loadCart(userId: String, restaurantId: String): List<CartLine> =
        Cart.fromJson(store.get("cart_${userId}_$restaurantId"))

    fun saveCart(userId: String, restaurantId: String, lines: List<CartLine>) {
        if (lines.isEmpty()) store.remove("cart_${userId}_$restaurantId")
        else store.put("cart_${userId}_$restaurantId", Cart.toJson(lines))
    }

    // Acknowledgement may be reached from the checkout or the history
    // recovery card. Reconcile only an extant attempt (exactly once).
    @Synchronized
    fun resolveFoodAttempt(userId: String, attempt: PendingAttempt, currentCart: List<CartLine>? = null): List<CartLine> {
        val queue = loadAttempts(userId)
        val cart = currentCart ?: loadCart(userId, attempt.targetId)
        if (queue.none { it.clientId == attempt.clientId }) return cart
        val remaining = Cart.afterPurchase(cart, attempt)
        val pending = AttemptQueue.remove(queue, attempt.clientId)
        store.putBatch(mapOf(
            "attempts_$userId" to pending.takeIf { it.isNotEmpty() }?.let(AttemptQueue::serialize),
            "cart_${userId}_${attempt.targetId}" to remaining.takeIf { it.isNotEmpty() }?.let(Cart::toJson),
        ))
        return remaining
    }

    fun clear(userId: String) {
        store.remove("attempts_$userId")
        // Cart keys are per-restaurant; the attempt queue is the money
        // record and always clears. Carts clear when their restaurant
        // screen next saves an empty cart or the order completes.
    }

    private companion object {
        const val PREFS = "oxsteed_checkout"
        const val ALIAS = "oxsteed_checkout_key"
    }
}

data class PlacedOrder(val order: FoodOrder, val replayed: Boolean, val paymentStatus: String?)

data class BookingDraft(
    val providerKind: String, // "helper" or "business"
    val providerId: String,
    val providerName: String,
    val serviceName: String,
    val requestedDate: String,
    val requestedStartTime: String,
    val requestedEndTime: String,
    val serviceLocation: String,
    val description: String,
    val requestOnly: Boolean,
) {
    fun payload(clientRequestId: String): JSONObject {
        val body = JSONObject()
            .put("serviceName", serviceName.trim())
            .put("requestedDate", requestedDate)
            .put("availabilityMode", if (requestOnly) "request_only" else "scheduled")
            .put("clientRequestId", clientRequestId)
            .put("source", "android")
        if (providerKind == "business") {
            body.put("businessId", providerId.toLongOrNull() ?: providerId)
        } else {
            body.put("helperId", providerId)
        }
        if (!requestOnly) {
            body.put("requestedStartTime", requestedStartTime)
            body.put("requestedEndTime", requestedEndTime)
        }
        if (serviceLocation.isNotBlank()) body.put("serviceLocation", serviceLocation.trim())
        if (description.isNotBlank()) body.put("description", description.trim())
        return body
    }

    companion object {
        private val DATE = Regex("""^\d{4}-\d{2}-\d{2}$""")
        private val TIME = Regex("""^([01]\d|2[0-3]):[0-5]\d$""")

        /** Client-side shape check only; the server validates availability. */
        fun isValid(draft: BookingDraft): Boolean {
            if (draft.serviceName.isBlank() || !DATE.matches(draft.requestedDate)) return false
            val date = try {
                java.time.LocalDate.parse(draft.requestedDate)
            } catch (_: Exception) {
                return false
            }
            if (date.isBefore(java.time.LocalDate.now())) return false
            if (draft.requestOnly) return true
            return TIME.matches(draft.requestedStartTime) &&
                TIME.matches(draft.requestedEndTime) &&
                draft.requestedStartTime < draft.requestedEndTime
        }
    }
}

/** Checkout/booking calls layered on the shared customer session. */
class CheckoutApi(private val api: CustomerApi) {
    suspend fun restaurants(query: String = ""): List<RestaurantSummary> {
        val path = if (query.isBlank()) {
            "/food/restaurants?limit=30"
        } else {
            "/food/restaurants?limit=30&q=" +
                java.net.URLEncoder.encode(query.trim(), "UTF-8")
        }
        return api.get(path).optJSONArray("restaurants")
            .mapObjects(RestaurantSummary::fromJson)
            .filter { it.acceptsOnlineOrders }
    }

    suspend fun restaurantMenu(restaurantId: String): RestaurantMenu {
        val json = api.get("/food/restaurants/$restaurantId")
        val restaurant = json.optJSONObject("restaurant")?.let(RestaurantSummary::fromJson)
            ?: throw ApiException(502, null)
        val items = mutableListOf<MenuItem>()
        json.optJSONArray("menu")?.let { categories ->
            for (i in 0 until categories.length()) {
                val category = categories.optJSONObject(i) ?: continue
                val categoryName = category.optString("name").ifBlank { null }
                items += category.optJSONArray("items")
                    .mapObjects { MenuItem.fromJson(it, categoryName) }
            }
        }
        items += json.optJSONArray("uncategorizedItems")
            .mapObjects { MenuItem.fromJson(it, null) }
        return RestaurantMenu(restaurant, items)
    }

    suspend fun quote(inputs: CheckoutInputs): OrderQuote {
        val json = api.post(
            "/food/restaurants/${inputs.restaurantId}/orders/quote",
            inputs.quotePayload(),
        )
        val quoteJson = json.optJSONObject("quote") ?: throw ApiException(502, null)
        val modes = mutableListOf<String>()
        json.optJSONArray("supportedPaymentModes")?.let { arr ->
            for (i in 0 until arr.length()) arr.optString(i).takeIf { it.isNotBlank() }?.let(modes::add)
        }
        if (modes.isEmpty()) {
            quoteJson.optJSONObject("paymentContract")?.optJSONArray("supportedModes")?.let { arr ->
                for (i in 0 until arr.length()) {
                    arr.optString(i).takeIf { it.isNotBlank() }?.let(modes::add)
                }
            }
        }
        return OrderQuote.fromJson(quoteJson, modes, inputs.fingerprint)
            ?: throw ApiException(502, null)
    }

    suspend fun placeOrder(attempt: PendingAttempt): PlacedOrder {
        val payload = JSONObject(attempt.payloadJson)
        val json = api.post(
            "/food/restaurants/${attempt.targetId}/orders",
            payload,
            extraHeaders = mapOf("Idempotency-Key" to attempt.clientId),
        )
        val orderJson = json.optJSONObject("order") ?: throw ApiException(502, null)
        val order = FoodOrder.fromJson(orderJson) ?: throw ApiException(502, null)
        return PlacedOrder(
            order = order,
            replayed = json.optBoolean("replayed"),
            paymentStatus = json.optJSONObject("payment")?.optString("status")?.ifBlank { null }
                ?: order.paymentStatus,
        )
    }

    suspend fun createBooking(attempt: PendingAttempt): Booking {
        val payload = JSONObject(attempt.payloadJson)
        val json = api.post(
            "/bookings",
            payload,
            extraHeaders = mapOf("Idempotency-Key" to attempt.clientId),
        )
        val data = json.optJSONObject("data") ?: throw ApiException(502, null)
        return Booking.fromJson(data) ?: throw ApiException(502, null)
    }
}
