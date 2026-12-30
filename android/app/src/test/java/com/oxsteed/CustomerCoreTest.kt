package com.oxsteed

import com.oxsteed.auth.ApiException
import com.oxsteed.auth.HttpTransport
import com.oxsteed.auth.AccessTokenProvider
import com.oxsteed.core.CustomerApi
import com.oxsteed.core.DeepLinkRouter
import com.oxsteed.core.DiscoverResult
import com.oxsteed.core.FoodOrder
import com.oxsteed.core.Money
import com.oxsteed.core.MoneyLineKind
import com.oxsteed.core.PendingMessage
import com.oxsteed.core.PendingQueue
import com.oxsteed.core.PendingState
import com.oxsteed.core.moneyLines
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.IOException
import java.util.Locale

class CustomerCoreTest {

    @Test
    fun discoverResultParsesServerShapeAndHidesAbsent() {
        val result = DiscoverResult.fromJson(
            JSONObject(
                """{"type":"helper","id":"7","title":"Ana","subtitle":"Plumbing",""" +
                    """"url":"/helpers/7","meta":"Springfield, OH","rating":4.5,"reviewCount":12}"""
            )
        )!!
        assertEquals("Ana", result.title)
        assertEquals(4.5, result.rating!!, 0.001)
        assertNull(result.distanceMiles)
        assertNull(DiscoverResult.fromJson(JSONObject("""{"type":"helper"}""")))
    }

    @Test
    fun foodOrderMoneyLinesOnlyFromStampedFields() {
        val order = FoodOrder.fromJson(
            JSONObject(
                """{"id":9,"restaurant_name":"Casa","status":"preparing","payment_status":"paid",""" +
                    """"currency_code":"USD","subtotal_cents":2000,"discount_cents":200,"tax_cents":150,""" +
                    """"service_fee_cents":0,"delivery_fee_cents":300,"tip_cents":400,"total_cents":2650,""" +
                    """"platform_fee_cents":null,"bonus_paid_minor":100,""" +
                    """"items":[{"itemName":"Soup","quantity":2,"lineTotalCents":2000}]}"""
            )
        )!!
        assertEquals(
            listOf(
                MoneyLineKind.SUBTOTAL, MoneyLineKind.DISCOUNT, MoneyLineKind.TAX,
                MoneyLineKind.DELIVERY_FEE, MoneyLineKind.TIP, MoneyLineKind.TOTAL,
            ),
            order.moneyLines().map { it.kind },
        )
        assertEquals(-200L, order.moneyLines()[1].minorUnits)
        assertNull(order.platformFeeCents)
        assertEquals(100L, order.bonusPaidMinor)
        assertEquals(1, order.items.size)
    }

    @Test
    fun moneyFormatsInOrderCurrency() {
        assertEquals("$26.50", Money.format(2650, "USD", Locale.US))
        assertTrue(Money.format(2650, "HTG", Locale.US).contains("26.50"))
        assertTrue(Money.format(2650, "XXX", Locale.US).contains("XXX"))
    }

    @Test
    fun deepLinksRouteKnownSurfacesOnly() {
        assertEquals("home", DeepLinkRouter.routeFor("https://oxsteed.com/"))
        assertEquals("messages", DeepLinkRouter.routeFor("/messages"))
        assertEquals("conversation/abc-1", DeepLinkRouter.routeFor("oxsteed://messages/abc-1"))
        assertEquals("wallet", DeepLinkRouter.routeFor("https://oxsteed.com/oxsteed-credit"))
        assertEquals("orders", DeepLinkRouter.routeFor("/food/orders"))
        assertEquals("order-detail/31", DeepLinkRouter.routeFor("/food/orders/31"))
        assertEquals("orders", DeepLinkRouter.routeFor("/orders/31"))
        assertEquals("notifications", DeepLinkRouter.routeFor("/notifications?x=1"))
        assertEquals("messages", DeepLinkRouter.routeFor("/messages/a%2Fb"))
        assertEquals("messages", DeepLinkRouter.routeFor("oxsteed://messages/..%2Fadmin"))
        assertNull(DeepLinkRouter.routeFor("/admin/users"))
        assertNull(DeepLinkRouter.routeFor("https://example.com/messages"))
        assertNull(DeepLinkRouter.routeFor(null))
    }

    @Test
    fun pendingQueueIsAppendOnlyIdempotentAndRoundTrips() {
        val a = PendingMessage("id-a", "conv-1", "hello", 1L)
        val b = PendingMessage("id-b", "conv-1", "again", 2L)
        var queue = PendingQueue.enqueue(emptyList(), a)
        queue = PendingQueue.enqueue(queue, a)
        queue = PendingQueue.enqueue(queue, b)
        assertEquals(listOf(a, b), queue)
        queue = PendingQueue.markFailed(queue, "id-b")
        assertEquals(PendingState.FAILED, queue[1].state)
        val restored = PendingQueue.deserialize(PendingQueue.serialize(queue))
        assertEquals(queue, restored)
        assertEquals(listOf(a), PendingQueue.forConversation(
            PendingQueue.remove(queue, "id-b"), "conv-1",
        ))
        assertEquals(emptyList<PendingMessage>(), PendingQueue.deserialize("not json"))
    }

    private class FakeTransport(
        val responses: MutableMap<String, Pair<Int, String>>,
    ) : HttpTransport {
        val calls = mutableListOf<Triple<String, String, Map<String, String>>>()
        var failNetwork = false
        override fun execute(
            method: String,
            url: String,
            headers: Map<String, String>,
            body: String?,
        ): Pair<Int, String> {
            calls += Triple(method, url, headers)
            if (failNetwork) throw IOException("offline")
            val path = url.substringAfter("/api")
            return responses[path] ?: (404 to """{"error":"not found"}""")
        }
    }

    @Test fun continuationPagesAndDirectOrderUseAuthorizedApi() = runBlocking {
        val anchor = "3c4981a0-2084-4da3-ad4b-370c1d705121"
        val transport = FakeTransport(mutableMapOf(
            "/food/my/orders?limit=30&pagination=stable" to (200 to """{"orders":[],"total":31,"stats":{"active":1},"nextCursor":"order-cursor"}"""),
            "/food/my/orders?limit=30&pagination=stable&cursor=order-cursor" to (200 to """{"orders":[{"id":31}],"total":1,"nextCursor":null}"""),
            "/food/orders/31" to (200 to """{"order":{"id":31}}"""),
            "/messages/conversations?limit=50&pagination=stable" to (200 to """{"conversations":[],"hasMore":true,"nextCursor":"thread-cursor"}"""),
            "/messages/conversations?limit=50&pagination=stable&cursor=thread-cursor" to (200 to """{"conversations":[{"id":"old"}],"hasMore":false,"nextCursor":null}"""),
            "/messages/conversations/c1?limit=50&order=desc&mark_read=true&beforeMessageId=$anchor" to
                (200 to """[{"id":"older","content":"example"}]"""),
        ))
        val api = fakeSessionApi(transport)
        assertEquals("order-cursor", api.foodOrders().nextCursor)
        assertEquals("31", api.foodOrders("order-cursor").orders.single().id)
        assertEquals("31", api.foodOrder("31").id)
        assertEquals("thread-cursor", api.conversationPage().nextCursor)
        assertEquals("old", api.conversationPage("thread-cursor").items.single().id)
        assertEquals("older", api.messages("c1", anchor).single().id)
    }

    @Test
    fun customerApiShapesRequestsAndFailsClosedOffline() = runBlocking {
        val transport = FakeTransport(
            mutableMapOf(
                "/discover/popular" to (200 to """{"results":[{"type":"business","id":"3","title":"Shop"}]}"""),
                "/messages/conversations/c1" to (201 to
                    """{"id":"m1","content":"hi","sender_id":"5","created_at":"2026-12-22T00:00:00Z"}"""),
                "/oxsteed-credit/account" to (200 to """{"account":null,"currencyCode":"HTG"}"""),
            )
        )
        val api = fakeSessionApi(transport)
        assertEquals("Shop", api.discoverPopular().single().title)
        val sent = api.sendMessage("c1", "hi", "client-uuid-1")
        assertEquals("m1", sent.id)
        val sendCall = transport.calls.last()
        assertEquals("client-uuid-1", sendCall.third["Idempotency-Key"])
        assertEquals("Bearer test-token", sendCall.third["Authorization"])
        assertNull(api.creditAccount())

        transport.failNetwork = true
        try {
            api.discoverPopular()
            fail("offline must throw, never fake empty success")
        } catch (e: ApiException) {
            assertEquals(0, e.status)
        }
    }

    private fun fakeSessionApi(transport: HttpTransport): CustomerApi {
        val session = object : AccessTokenProvider {
            override suspend fun <T> withAccessToken(block: suspend (String) -> T): T =
                block("test-token")
        }
        return CustomerApi(session, baseUrl = "https://oxsteed.com/api", transport = transport)
    }
}
