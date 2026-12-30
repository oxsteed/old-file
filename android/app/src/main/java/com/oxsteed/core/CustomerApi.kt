package com.oxsteed.core

import com.oxsteed.BuildConfig
import com.oxsteed.auth.ApiException
import com.oxsteed.auth.HttpTransport
import com.oxsteed.auth.AccessTokenProvider
import com.oxsteed.auth.UrlConnectionTransport
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.URLEncoder

/**
 * Customer-core calls against the existing OxSteed API (same origin, same
 * session). Every call goes through [AccessTokenProvider.withAccessToken], so a
 * 401 refreshes once and retries; a network failure surfaces as
 * ApiException(0) and the UI says offline instead of faking success.
 *
 * Contract notes verified against the server:
 * - GET /discover/popular and GET /discover?q= -> {results:[...]}.
 * - GET /messages/conversations -> {conversations:[...], total}.
 * - GET /messages/conversations/:id?mark_read=true -> plain message array.
 * - POST /messages/conversations/:id {content, clientMessageId} with an
 *   Idempotency-Key header; a replay returns the original message (200).
 * - GET /notifications -> {notifications:[...], unread_count};
 *   POST /notifications/mark-read {ids:[...]} or {ids:"all"}.
 * - GET /food/my/orders -> {orders:[...], stats:{active,...}}.
 * - GET /bookings -> {success:true, data:[...]}.
 * - GET /oxsteed-credit/account -> {account:{...}|null, currencyCode};
 *   a read never mints a wallet, so account may honestly be null.
 * - GET /oxsteed-credit/transactions -> {transactions:[...], pagination}.
 */
class CustomerApi(
    private val session: AccessTokenProvider,
    private val baseUrl: String = BuildConfig.API_BASE_URL,
    private val transport: HttpTransport = UrlConnectionTransport(),
) {
    suspend fun discoverPopular(): List<DiscoverResult> =
        get("/discover/popular").optJSONArray("results").mapObjects(DiscoverResult::fromJson)

    suspend fun discoverSearch(query: String): List<DiscoverResult> {
        val q = URLEncoder.encode(query.trim(), "UTF-8")
        return get("/discover?q=$q&limit=20").optJSONArray("results")
            .mapObjects(DiscoverResult::fromJson)
    }

    suspend fun conversations(limit: Int = 100): List<Conversation> =
        get("/messages/conversations?limit=${limit.coerceIn(1, 100)}").optJSONArray("conversations")
            .mapObjects(Conversation::fromJson)

    suspend fun messages(conversationId: String, offset: Int = 0): List<ChatMessage> {
        val safeOffset = offset.coerceAtLeast(0)
        val body = request(
            "GET",
            "/messages/conversations/$conversationId?limit=50&order=desc&offset=$safeOffset&mark_read=true",
            null,
        )
        val array = try {
            JSONArray(body)
        } catch (_: Exception) {
            throw ApiException(502, null)
        }
        // Newest page first from the server; display oldest-to-newest.
        return array.mapObjects(ChatMessage::fromJson).reversed()
    }

    /** Sends with a client idempotency key so an offline retry cannot double-send. */
    suspend fun sendMessage(conversationId: String, content: String, clientMessageId: String): ChatMessage {
        val body = JSONObject().put("content", content).put("clientMessageId", clientMessageId)
        val json = post(
            "/messages/conversations/$conversationId",
            body,
            extraHeaders = mapOf("Idempotency-Key" to clientMessageId),
        )
        return ChatMessage.fromJson(json) ?: throw ApiException(502, null)
    }

    data class NotificationPage(val items: List<NotificationItem>, val unreadCount: Int)

    suspend fun notifications(): NotificationPage {
        val json = get("/notifications?limit=50")
        return NotificationPage(
            items = json.optJSONArray("notifications").mapObjects(NotificationItem::fromJson),
            unreadCount = json.optInt("unread_count"),
        )
    }

    suspend fun markNotificationRead(id: String) {
        post("/notifications/mark-read", JSONObject().put("ids", JSONArray().put(id.toLongOrNull() ?: id)))
    }

    suspend fun markAllNotificationsRead() {
        post("/notifications/mark-read", JSONObject().put("ids", "all"))
    }

    data class OrdersPage(val orders: List<FoodOrder>, val activeCount: Int)

    suspend fun foodOrders(): OrdersPage {
        val json = get("/food/my/orders?limit=30")
        return OrdersPage(
            orders = json.optJSONArray("orders").mapObjects(FoodOrder::fromJson),
            activeCount = json.optJSONObject("stats")?.optInt("active") ?: 0,
        )
    }

    suspend fun bookings(): List<Booking> =
        get("/bookings").optJSONArray("data").mapObjects(Booking::fromJson)

    /** Null when the customer has no Credit wallet yet; the UI says so plainly. */
    suspend fun creditAccount(): CreditAccount? {
        val account = get("/oxsteed-credit/account").optJSONObject("account") ?: return null
        return CreditAccount.fromJson(account)
    }

    suspend fun creditTransactions(): List<CreditTransaction> =
        get("/oxsteed-credit/transactions?limit=20").optJSONArray("transactions")
            .mapObjects(CreditTransaction::fromJson)

    internal suspend fun get(path: String): JSONObject = parseObject(request("GET", path, null))

    internal suspend fun post(
        path: String,
        body: JSONObject,
        extraHeaders: Map<String, String> = emptyMap(),
    ): JSONObject = parseObject(request("POST", path, body, extraHeaders))

    /** Bare-array endpoints (jobs/me, bids/me) share the same session path. */
    internal suspend fun getArray(path: String): JSONArray {
        val body = request("GET", path, null)
        return try {
            JSONArray(body)
        } catch (_: Exception) {
            throw ApiException(502, null)
        }
    }

    internal suspend fun patch(
        path: String,
        body: JSONObject,
        extraHeaders: Map<String, String> = emptyMap(),
    ): JSONObject = parseObject(request("PATCH", path, body, extraHeaders))

    private fun parseObject(text: String): JSONObject = try {
        if (text.isBlank()) JSONObject() else JSONObject(text)
    } catch (_: Exception) {
        throw ApiException(502, null)
    }

    private suspend fun request(
        method: String,
        path: String,
        body: JSONObject?,
        extraHeaders: Map<String, String> = emptyMap(),
    ): String = session.withAccessToken { accessToken ->
        withContext(Dispatchers.IO) {
            val headers = mutableMapOf(
                "Content-Type" to "application/json",
                "Accept" to "application/json",
                "X-OxSteed-Client" to "android",
                "Authorization" to "Bearer $accessToken",
            )
            headers.putAll(extraHeaders)
            val (status, text) = try {
                transport.execute(method, baseUrl.trimEnd('/') + path, headers, body?.toString())
            } catch (e: IOException) {
                throw ApiException(0, null)
            }
            if (status !in 200..299) {
                val message = try {
                    val json = JSONObject(text)
                    json.optString("message").ifBlank { json.optString("error") }.ifBlank { null }
                } catch (_: Exception) {
                    null
                }
                throw ApiException(status, message)
            }
            text
        }
    }
}
