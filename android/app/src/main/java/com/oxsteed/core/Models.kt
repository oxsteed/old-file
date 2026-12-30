package com.oxsteed.core

import org.json.JSONArray
import org.json.JSONObject
import java.net.URLDecoder
import java.text.NumberFormat
import java.util.Currency
import java.util.Locale

/**
 * Customer-core models parsed from the existing OxSteed API. No Android-only
 * backend and no invented fields: every property maps to a field the server
 * already returns (discoverController, messageController,
 * notificationController, foodController.listMyOrders,
 * bookingController.getMyBookingRequests, oxsteedCreditController).
 * Unknown or absent values stay null and the UI hides them (page honesty).
 */

data class DiscoverResult(
    val type: String,
    val id: String?,
    val title: String,
    val subtitle: String?,
    val url: String?,
    val meta: String?,
    val rating: Double?,
    val reviewCount: Int,
    val distanceMiles: Double?,
) {
    companion object {
        fun fromJson(o: JSONObject): DiscoverResult? {
            val title = o.optString("title").ifBlank { return null }
            return DiscoverResult(
                type = o.optString("type").ifBlank { "result" },
                id = o.optString("id").ifBlank { null },
                title = title,
                subtitle = o.optString("subtitle").ifBlank { null },
                url = o.optString("url").ifBlank { null },
                meta = o.optString("meta").ifBlank { null },
                rating = if (o.has("rating") && !o.isNull("rating")) o.optDouble("rating") else null,
                reviewCount = o.optInt("reviewCount"),
                distanceMiles = if (o.has("distanceMiles") && !o.isNull("distanceMiles")) {
                    o.optDouble("distanceMiles")
                } else {
                    null
                },
            )
        }
    }
}

data class Conversation(
    val id: String,
    val otherName: String,
    val jobTitle: String?,
    val lastMessage: String?,
    val lastMessageAt: String?,
    val unreadCount: Int,
    val needsReply: Boolean,
    val quoteAmountCents: Long?,
    val quoteCurrency: String?,
) {
    companion object {
        fun fromJson(o: JSONObject): Conversation? {
            val id = o.optString("id").ifBlank { return null }
            return Conversation(
                id = id,
                otherName = o.optString("other_user_name").ifBlank {
                    o.optString("conversation_business_name").ifBlank { "" }
                },
                jobTitle = o.optString("job_title").ifBlank { null },
                lastMessage = o.optString("last_message").ifBlank { null },
                lastMessageAt = o.optString("last_message_at").ifBlank { null },
                unreadCount = o.optInt("unread_count"),
                needsReply = o.optBoolean("needs_reply"),
                quoteAmountCents = if (o.has("quote_amount_cents") && !o.isNull("quote_amount_cents")) {
                    o.optLong("quote_amount_cents")
                } else {
                    null
                },
                quoteCurrency = o.optString("quote_currency").ifBlank { null },
            )
        }
    }
}

data class ChatMessage(
    val id: String,
    val content: String,
    val senderId: String?,
    val senderName: String?,
    val createdAt: String?,
    val isRead: Boolean,
) {
    companion object {
        fun fromJson(o: JSONObject): ChatMessage? {
            val id = o.optString("id").ifBlank { return null }
            return ChatMessage(
                id = id,
                content = o.optString("content"),
                senderId = o.optString("sender_id").ifBlank { null },
                senderName = o.optString("sender_name").ifBlank { null },
                createdAt = o.optString("created_at").ifBlank { null },
                isRead = o.optBoolean("is_read"),
            )
        }
    }
}

data class NotificationItem(
    val id: String,
    val type: String?,
    val title: String,
    val body: String?,
    val actionUrl: String?,
    val isRead: Boolean,
    val createdAt: String?,
) {
    companion object {
        fun fromJson(o: JSONObject): NotificationItem? {
            val id = o.optString("id").ifBlank { return null }
            val title = o.optString("title").ifBlank { return null }
            return NotificationItem(
                id = id,
                type = o.optString("type").ifBlank { null },
                title = title,
                body = o.optString("body").ifBlank { null },
                actionUrl = o.optString("action_url").ifBlank { null },
                isRead = o.optBoolean("is_read"),
                createdAt = o.optString("created_at").ifBlank { null },
            )
        }
    }
}

data class FoodOrderItem(
    val name: String,
    val quantity: Int,
    val lineTotalCents: Long,
)

data class FoodOrder(
    val id: String,
    val restaurantName: String?,
    val status: String,
    val paymentStatus: String?,
    val fulfillmentType: String?,
    val currencyCode: String,
    val subtotalCents: Long,
    val discountCents: Long,
    val taxCents: Long,
    val serviceFeeCents: Long,
    val deliveryFeeCents: Long,
    val tipCents: Long,
    val totalCents: Long,
    /** What OxSteed keeps, only when the server stamped it (nullable column). */
    val platformFeeCents: Long?,
    /** Bonus Credit paid on this order, only when the server stamped it. */
    val bonusPaidMinor: Long?,
    val createdAt: String?,
    val items: List<FoodOrderItem>,
) {
    companion object {
        fun fromJson(o: JSONObject): FoodOrder? {
            val id = o.optString("id").ifBlank { return null }
            val items = mutableListOf<FoodOrderItem>()
            val arr = o.optJSONArray("items")
            if (arr != null) {
                for (i in 0 until arr.length()) {
                    val item = arr.optJSONObject(i) ?: continue
                    val name = item.optString("itemName")
                    if (name.isBlank()) continue
                    items += FoodOrderItem(
                        name = name,
                        quantity = item.optInt("quantity", 1),
                        lineTotalCents = item.optLong("lineTotalCents"),
                    )
                }
            }
            return FoodOrder(
                id = id,
                restaurantName = o.optString("restaurant_name").ifBlank { null },
                status = o.optString("status").ifBlank { "unknown" },
                paymentStatus = o.optString("payment_status").ifBlank { null },
                fulfillmentType = o.optString("fulfillment_type").ifBlank { null },
                currencyCode = o.optString("currency_code").ifBlank { "" },
                subtotalCents = o.optLong("subtotal_cents"),
                discountCents = o.optLong("discount_cents"),
                taxCents = o.optLong("tax_cents"),
                serviceFeeCents = o.optLong("service_fee_cents"),
                deliveryFeeCents = o.optLong("delivery_fee_cents"),
                tipCents = o.optLong("tip_cents"),
                totalCents = o.optLong("total_cents"),
                platformFeeCents = if (o.has("platform_fee_cents") && !o.isNull("platform_fee_cents")) {
                    o.optLong("platform_fee_cents")
                } else {
                    null
                },
                bonusPaidMinor = if (o.has("bonus_paid_minor") && !o.isNull("bonus_paid_minor")) {
                    o.optLong("bonus_paid_minor")
                } else {
                    null
                },
                createdAt = o.optString("created_at").ifBlank { null },
                items = items,
            )
        }
    }
}

data class Booking(
    val id: String,
    val serviceName: String,
    val status: String,
    val requestedDate: String?,
    val requestedStartTime: String?,
    val serviceLocation: String?,
) {
    companion object {
        fun fromJson(o: JSONObject): Booking? {
            val id = o.optString("id").ifBlank { return null }
            // The server transform is camelCase (toCalendarBooking); raw
            // inbox rows are snake_case. Accept both, never drop a real
            // booking over casing (the snake-only parser hid every row).
            fun field(camel: String, snake: String): String? =
                o.optString(camel).ifBlank { o.optString(snake) }.ifBlank { null }
            return Booking(
                id = id,
                serviceName = field("serviceName", "service_name") ?: return null,
                status = o.optString("status").ifBlank { "unknown" },
                requestedDate = field("requestedDate", "requested_date"),
                requestedStartTime = field("requestedStartTime", "requested_start_time"),
                serviceLocation = field("serviceLocation", "service_location"),
            )
        }
    }
}

data class CreditAccount(
    val currencyCode: String,
    val balanceCents: Long,
    val reservedCents: Long,
    val availableBalanceCents: Long,
    val status: String,
) {
    companion object {
        fun fromJson(o: JSONObject): CreditAccount = CreditAccount(
            currencyCode = o.optString("currencyCode").ifBlank { "" },
            balanceCents = o.optLong("balanceCents"),
            reservedCents = o.optLong("reservedCents"),
            availableBalanceCents = o.optLong("availableBalanceCents"),
            status = o.optString("status").ifBlank { "unknown" },
        )
    }
}

data class CreditTransaction(
    val id: String,
    val type: String,
    val status: String?,
    val amountCents: Long,
    val currencyCode: String,
    val description: String?,
    val createdAt: String?,
) {
    companion object {
        fun fromJson(o: JSONObject): CreditTransaction? {
            val id = o.optString("id").ifBlank { return null }
            return CreditTransaction(
                id = id,
                type = o.optString("transactionType").ifBlank { "transaction" },
                status = o.optString("status").ifBlank { null },
                amountCents = o.optLong("amountCents"),
                currencyCode = o.optString("currencyCode").ifBlank { "" },
                description = o.optString("description").ifBlank { null },
                createdAt = (o.optString("postedAt").ifBlank { o.optString("createdAt") })
                    .ifBlank { null },
            )
        }
    }
}

fun <T> JSONArray?.mapObjects(parse: (JSONObject) -> T?): List<T> {
    if (this == null) return emptyList()
    val out = mutableListOf<T>()
    for (i in 0 until length()) {
        optJSONObject(i)?.let { parse(it)?.let(out::add) }
    }
    return out
}

/** Money in minor units, formatted in the order/account currency. Never a USD literal. */
object Money {
    fun format(minorUnits: Long, currencyCode: String, locale: Locale = Locale.getDefault()): String {
        // Unknown currency: hide the amount rather than inventing USD
        // (global-first, audit HIGH6).
        if (currencyCode.isBlank()) return "\u2014"
        val currency = try {
            Currency.getInstance(currencyCode.uppercase(Locale.US))
        } catch (_: Exception) {
            null
        }
        // XXX (no currency) and friends report -1 fraction digits; treat
        // them like an unknown code so the amount keeps its code and scale.
        if (currency == null || currency.defaultFractionDigits < 0) {
            val major = minorUnits / 100.0
            return String.format(locale, "%.2f %s", major, currencyCode.uppercase(Locale.US))
        }
        val digits = currency.defaultFractionDigits.coerceAtLeast(0)
        var divisor = 1.0
        repeat(digits) { divisor *= 10.0 }
        val format = NumberFormat.getCurrencyInstance(locale)
        format.currency = currency
        return format.format(minorUnits / divisor)
    }
}

enum class MoneyLineKind { SUBTOTAL, DISCOUNT, TAX, SERVICE_FEE, DELIVERY_FEE, TIP, TOTAL }

data class MoneyLine(val kind: MoneyLineKind, val minorUnits: Long)

/**
 * The money breakdown for a food order, built only from fields the server
 * stamped on the order. Zero lines hide except subtotal and total; the
 * discount line is negative. Platform fee and bonus stay separate facts on
 * [FoodOrder] so the UI can name who keeps what without inventing a split.
 */
fun FoodOrder.moneyLines(): List<MoneyLine> {
    val lines = mutableListOf(MoneyLine(MoneyLineKind.SUBTOTAL, subtotalCents))
    if (discountCents > 0) lines += MoneyLine(MoneyLineKind.DISCOUNT, -discountCents)
    if (taxCents > 0) lines += MoneyLine(MoneyLineKind.TAX, taxCents)
    if (serviceFeeCents > 0) lines += MoneyLine(MoneyLineKind.SERVICE_FEE, serviceFeeCents)
    if (deliveryFeeCents > 0) lines += MoneyLine(MoneyLineKind.DELIVERY_FEE, deliveryFeeCents)
    if (tipCents > 0) lines += MoneyLine(MoneyLineKind.TIP, tipCents)
    lines += MoneyLine(MoneyLineKind.TOTAL, totalCents)
    return lines
}

/**
 * Maps an incoming deep link (https://oxsteed.com/..., oxsteed://..., a push
 * payload deep_link, or a notification action_url path) to an in-app route.
 * Unknown destinations return null: the app stays where it is instead of
 * opening a surface it cannot prove exists (orderable-only honesty).
 */
object DeepLinkRouter {
    fun routeFor(link: String?): String? {
        if (link.isNullOrBlank()) return null
        val path = pathOf(link.trim()) ?: return null
        val segments = path.split('/').filter { it.isNotBlank() }
            .map { URLDecoder.decode(it, "UTF-8") }
        if (segments.isEmpty()) return "home"
        return when (segments[0].lowercase(Locale.US)) {
            "home" -> "home"
            "discover", "search" -> "discover"
            "messages" -> {
                // Only a plain id may become a route argument; an encoded
                // slash or other punctuation would build an unknown
                // destination and crash navigation, so fall back to the list.
                val id = segments.getOrNull(1)
                if (id != null && id.all { it.isLetterOrDigit() || it == '-' || it == '_' }) {
                    "conversation/$id"
                } else {
                    "messages"
                }
            }
            "wallet", "credit" -> "wallet"
            "oxsteed-credit" -> {
                // Station QR: /oxsteed-credit/station-confirm?t=<token>&s=<id>
                // opens the consent preview; the token is a plain
                // base64url segment or the link stays unopened.
                if (segments.getOrNull(1) == "station-confirm") {
                    val query = link.substringAfter('?', "").substringBefore('#')
                    val params = query.split('&').mapNotNull { pair ->
                        val parts = pair.split('=', limit = 2)
                        if (parts.size == 2) {
                            parts[0] to URLDecoder.decode(parts[1], "UTF-8")
                        } else {
                            null
                        }
                    }.toMap()
                    val token = params["t"]
                    val sessionId = params["s"]?.toLongOrNull() ?: 0L
                    if (!token.isNullOrBlank() &&
                        token.all { it.isLetterOrDigit() || it == '-' || it == '_' }
                    ) {
                        "station-confirm/$token/$sessionId"
                    } else {
                        null
                    }
                } else {
                    "wallet"
                }
            }
            "work", "jobs", "helper", "earnings", "runner", "dispatch",
            "portal", "station", "stations" -> "work"
            "food" -> when {
                // /food/orders is the order history surface, not the
                // restaurant list; keep its established destination.
                segments.getOrNull(1) == "orders" && segments.getOrNull(2)?.matches(Regex("[1-9][0-9]*")) == true -> "order-detail/${segments[2]}"
                segments.getOrNull(1) == "orders" -> "orders"
                segments.getOrNull(1) == "restaurants" &&
                    segments.getOrNull(2)?.all { it.isDigit() } == true ->
                    "restaurant/${segments[2]}"
                else -> "food"
            }
            "orders" -> segments.getOrNull(1)?.takeIf { it.matches(Regex("[1-9][0-9]*")) }?.let { "order-detail/$it" } ?: "orders"
            "bookings" -> "orders"
            "notifications" -> "notifications"
            "profile", "account" -> "profile"
            else -> null
        }
    }

    private fun pathOf(link: String): String? {
        val withoutQuery = link.substringBefore('?').substringBefore('#')
        return when {
            withoutQuery.startsWith("/") -> withoutQuery
            withoutQuery == "https://oxsteed.com" || withoutQuery.startsWith("https://oxsteed.com/") ->
                withoutQuery.removePrefix("https://oxsteed.com").ifBlank { "/" }
            withoutQuery == "http://oxsteed.com" || withoutQuery.startsWith("http://oxsteed.com/") ->
                withoutQuery.removePrefix("http://oxsteed.com").ifBlank { "/" }
            withoutQuery.startsWith("oxsteed://") ->
                "/" + withoutQuery.removePrefix("oxsteed://")
            else -> null
        }
    }
}

/** Date part of an ISO timestamp, shown as-is so no timezone is invented. */
fun isoDate(value: String?): String? = value?.takeIf { it.length >= 10 }?.take(10)
