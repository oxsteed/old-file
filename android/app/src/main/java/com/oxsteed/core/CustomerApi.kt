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

    data class ConversationPage(val items: List<Conversation>, val nextCursor: String?)
    private fun historyCursor(path: String, cursor: String?): String =
        "$path&pagination=stable" + (cursor?.let { "&cursor=" + URLEncoder.encode(it, "UTF-8") } ?: "")
    private fun nextHistoryCursor(json: JSONObject): String? {
        // Older servers must not silently truncate these lists; require its
        // stable continuation contract rather than falling back to offsets.
        if (!json.has("nextCursor")) throw ApiException(502, null)
        if (json.isNull("nextCursor")) return null
        return (json.opt("nextCursor") as? String)?.takeIf { it.isNotBlank() } ?: throw ApiException(502, null)
    }
    suspend fun conversationPage(cursor: String? = null): ConversationPage {
        val json = get(historyCursor("/messages/conversations?limit=50", cursor))
        val items = json.optJSONArray("conversations").mapObjects(Conversation::fromJson)
        val next = nextHistoryCursor(json)
        if (json.optBoolean("hasMore") && next == null) throw ApiException(502, null)
        return ConversationPage(items, next)
    }
    suspend fun conversations(): List<Conversation> = conversationPage().items

    suspend fun messages(conversationId: String, beforeMessageId: String? = null): List<ChatMessage> {
        val cursor = beforeMessageId?.let { "&beforeMessageId=" + URLEncoder.encode(it, "UTF-8") } ?: ""
        val body = request("GET", "/messages/conversations/$conversationId?limit=50&order=desc&mark_read=true$cursor", null)
        val array = try {
            JSONArray(body)
        } catch (_: Exception) {
            throw ApiException(502, null)
        }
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

    data class OrdersPage(val orders: List<FoodOrder>, val activeCount: Int, val nextCursor: String? = null)

    suspend fun foodOrders(cursor: String? = null): OrdersPage {
        val json = get(historyCursor("/food/my/orders?limit=30", cursor))
        return OrdersPage(
            orders = json.optJSONArray("orders").mapObjects(FoodOrder::fromJson),
            activeCount = json.optJSONObject("stats")?.optInt("active") ?: 0,
            nextCursor = nextHistoryCursor(json),
        )
    }

    suspend fun foodOrder(orderId: String): FoodOrder {
        if (!orderId.matches(Regex("[1-9][0-9]*"))) throw ApiException(404, null)
        val json = get("/food/orders/$orderId")
        return json.optJSONObject("order")?.let(FoodOrder::fromJson) ?: throw ApiException(502, null)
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
