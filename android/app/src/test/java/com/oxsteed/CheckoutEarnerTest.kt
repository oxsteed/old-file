package com.oxsteed

import com.oxsteed.auth.AccessTokenProvider
import com.oxsteed.auth.ApiException
import com.oxsteed.auth.HttpTransport
import com.oxsteed.core.AttemptQueue
import com.oxsteed.core.AttemptState
import com.oxsteed.core.Booking
import com.oxsteed.core.BookingDraft
import com.oxsteed.core.Cart
import com.oxsteed.core.CartLine
import com.oxsteed.core.CheckoutApi
import com.oxsteed.core.CheckoutInputs
import com.oxsteed.core.CheckoutPaymentMode
import com.oxsteed.core.CustomerApi
import com.oxsteed.core.DeepLinkRouter
import com.oxsteed.core.EarnerApi
import com.oxsteed.core.EarningsSummary
import com.oxsteed.core.MenuItem
import com.oxsteed.core.ModifierGroup
import com.oxsteed.core.ModifierOption
import com.oxsteed.core.MoneyLineKind
import com.oxsteed.core.OperatorOrderFlow
import com.oxsteed.core.OrderQuote
import com.oxsteed.core.PendingAttempt
import com.oxsteed.core.parseTipToMinor
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.IOException
import java.time.Instant

class CheckoutEarnerTest {

    private fun itemWithRequiredGroup(): MenuItem = MenuItem(
        id = "10",
        name = "Soup",
        description = null,
        priceCents = 1000,
        currencyCode = "USD",
        isAvailable = true,
        categoryName = "Mains",
        modifierGroups = listOf(
            ModifierGroup(
                id = "g1",
                name = "Size",
                minSelect = 1,
                maxSelect = 1,
                isRequired = true,
                options = listOf(
                    ModifierOption("m1", "Small", 0, true),
                    ModifierOption("m2", "Large", 300, true),
                    ModifierOption("m3", "Gone", 0, false),
                ),
            ),
        ),
    )

    @Test fun acknowledgedFoodRetryRemovesPurchasedQuantitiesAndPreservesLaterEdits() {
        val attempt = PendingAttempt("food_order", "id", "r", "Restaurant",
            """{"items":[{"menuItemId":10,"quantity":2,"modifierIds":["m2"]}]}""",
            1000, "USD", 1)
        val cart = listOf(CartLine("10", "Soup", 3, listOf("m2"), listOf("Large")),
            CartLine("11", "Bread", 1, emptyList(), emptyList()))
        val remaining = Cart.afterPurchase(cart, attempt)
        assertEquals(2, remaining.size)
        assertEquals(1, remaining.first().quantity)
        assertEquals("11", remaining.last().menuItemId)
    }

    @Test
    fun cartMergesSameModifiersAndRoundTrips() {
        val line = CartLine("10", "Soup", 1, listOf("m2"), listOf("Large"))
        var cart = Cart.add(emptyList(), line)
        cart = Cart.add(cart, line)
        cart = Cart.add(cart, CartLine("10", "Soup", 1, listOf("m1"), listOf("Small")))
        assertEquals(2, cart.size)
        assertEquals(2, cart.first { it.modifierIds == listOf("m2") }.quantity)
        assertEquals(cart, Cart.fromJson(Cart.toJson(cart)))
        assertEquals(1, Cart.setQuantity(cart, line.key, 0).size)
        assertEquals(emptyList<CartLine>(), Cart.fromJson("not json"))
    }

    @Test
    fun requiredModifiersGateAdd() {
        val item = itemWithRequiredGroup()
        assertFalse(Cart.modifiersValid(item, emptySet()))
        assertTrue(Cart.modifiersValid(item, setOf("m1")))
        assertFalse(Cart.modifiersValid(item, setOf("m1", "m2")))
        assertFalse(Cart.modifiersValid(item, setOf("m3")))
    }

    @Test
    fun onlyCompletablePaymentModesShow() {
        assertEquals(
            listOf(
                CheckoutPaymentMode.PayAtRestaurant,
                CheckoutPaymentMode.OxSteedCredit,
                CheckoutPaymentMode.RestaurantCredit,
            ),
            CheckoutPaymentMode.completable(
                listOf(
                    "pay_at_counter", "pay_now", "card", "direct_payment",
                    "oxsteed_credit", "wallet_credit", "pay_at_restaurant",
                ),
            ),
        )
        assertEquals(
            emptyList<CheckoutPaymentMode>(),
            CheckoutPaymentMode.completable(listOf("pay_now", "direct_payment")),
        )
    }

    @Test
    fun quoteParsesServerSnapshotAndExpires() {
        val quote = OrderQuote.fromJson(
            JSONObject(
                """{"quoteId":"q1","expiresAt":"2026-12-22T16:00:00Z","currencyCode":"HTG",""" +
                    """"subtotalCents":2000,"discountCents":200,"taxCents":150,""" +
                    """"serviceFeeCents":0,"deliveryFeeCents":300,"tipCents":400,""" +
                    """"totalCents":2650,"estimatedReadyMinutes":25,""" +
                    """"cashback_preview":{"bonus_minor":100,"currency_code":"HTG"}}""",
            ),
            supportedModes = listOf("pay_at_counter", "oxsteed_credit"),
            fingerprint = "fp",
        )!!
        assertEquals(2650L, quote.totalCents)
        assertEquals(100L, quote.cashbackBonusMinor)
        assertEquals(
            listOf(
                MoneyLineKind.SUBTOTAL, MoneyLineKind.DISCOUNT, MoneyLineKind.TAX,
                MoneyLineKind.DELIVERY_FEE, MoneyLineKind.TIP, MoneyLineKind.TOTAL,
            ),
            quote.moneyLines().map { it.kind },
        )
        assertFalse(quote.isExpired(Instant.parse("2026-12-22T15:59:00Z")))
        assertTrue(quote.isExpired(Instant.parse("2026-12-22T16:00:00Z")))
        assertNull(OrderQuote.fromJson(JSONObject("""{"totalCents":1}"""), emptyList(), "fp"))
    }

    @Test
    fun anyPricedEditChangesFingerprint() {
        val base = CheckoutInputs(
            restaurantId = "7",
            lines = listOf(CartLine("10", "Soup", 1, emptyList(), emptyList())),
            fulfillmentType = "pickup",
            paymentMode = CheckoutPaymentMode.PayAtRestaurant,
            tipCents = 0,
            discountCode = "",
            deliveryAddress = null,
            kitchenNotes = "first note",
        )
        // Kitchen notes do not change the price, so they keep the quote.
        assertEquals(base.fingerprint, base.copy(kitchenNotes = "other").fingerprint)
        assertTrue(base.fingerprint != base.copy(tipCents = 100).fingerprint)
        assertTrue(
            base.fingerprint !=
                base.copy(paymentMode = CheckoutPaymentMode.OxSteedCredit).fingerprint,
        )
        assertTrue(
            base.fingerprint != base.copy(
                lines = listOf(CartLine("10", "Soup", 2, emptyList(), emptyList())),
            ).fingerprint,
        )
        val payload = base.orderPayload("q1")
        assertEquals("mobile", payload.getString("orderSource"))
        assertEquals("q1", payload.getString("quoteId"))
    }

    @Test
    fun tipParsingUsesCurrencyDigitsAndRefusesGarbage() {
        assertEquals(0L, parseTipToMinor("", "USD"))
        assertEquals(550L, parseTipToMinor("5.50", "USD"))
        assertEquals(505L, parseTipToMinor("5,05", "HTG"))
        assertEquals(500L, parseTipToMinor("500", "JPY"))
        assertNull(parseTipToMinor("5.505", "USD"))
        assertNull(parseTipToMinor("abc", "USD"))
        assertNull(parseTipToMinor("-5", "USD"))
    }

    @Test
    fun attemptQueueClassifiesOutcomesAndRoundTrips() {
        val attempt = PendingAttempt(
            kind = "food_order",
            clientId = "key-1",
            targetId = "7",
            targetName = "Casa",
            payloadJson = "{}",
            totalCents = 2650,
            currencyCode = "USD",
            createdAtMillis = 1L,
        )
        var queue = AttemptQueue.enqueue(emptyList(), attempt)
        queue = AttemptQueue.enqueue(queue, attempt)
        assertEquals(1, queue.size)
        assertEquals(queue, AttemptQueue.deserialize(AttemptQueue.serialize(queue)))
        assertEquals(AttemptState.WAITING, AttemptQueue.stateAfter(0))
        assertEquals(AttemptState.WAITING, AttemptQueue.stateAfter(503))
        assertEquals(AttemptState.WAITING, AttemptQueue.stateAfter(429))
        assertEquals(AttemptState.FAILED, AttemptQueue.stateAfter(409))
        assertEquals(AttemptState.FAILED, AttemptQueue.stateAfter(400))
        val failed = AttemptQueue.markFailed(queue, "key-1", "refused")
        assertEquals(AttemptState.FAILED, failed.single().state)
        assertEquals(emptyList<PendingAttempt>(), AttemptQueue.remove(queue, "key-1"))
    }

    @Test
    fun bookingDraftValidationAndPayload() {
        val tomorrow = java.time.LocalDate.now().plusDays(1).toString()
        val draft = BookingDraft(
            providerKind = "helper",
            providerId = "helper-1",
            providerName = "Ana",
            serviceName = "Plumbing",
            requestedDate = tomorrow,
            requestedStartTime = "10:00",
            requestedEndTime = "11:00",
            serviceLocation = "",
            description = "",
            requestOnly = false,
        )
        assertTrue(BookingDraft.isValid(draft))
        assertFalse(BookingDraft.isValid(draft.copy(requestedEndTime = "09:00")))
        assertFalse(BookingDraft.isValid(draft.copy(requestedDate = "2020-01-01")))
        assertTrue(
            BookingDraft.isValid(
                draft.copy(requestOnly = true, requestedStartTime = "", requestedEndTime = ""),
            ),
        )
        val payload = draft.payload("11111111-1111-4111-8111-111111111111")
        assertEquals("helper-1", payload.getString("helperId"))
        assertEquals(
            "11111111-1111-4111-8111-111111111111",
            payload.getString("clientRequestId"),
        )
        val business = draft.copy(providerKind = "business", providerId = "42")
            .payload("11111111-1111-4111-8111-111111111111")
        assertEquals(42, business.getInt("businessId"))
    }

    @Test
    fun bookingParserAcceptsCamelAndSnake() {
        val camel = Booking.fromJson(
            JSONObject(
                """{"id":"b1","serviceName":"Plumbing","status":"pending",""" +
                    """"requestedDate":"2026-12-23","requestedStartTime":"10:00:00"}""",
            ),
        )!!
        assertEquals("Plumbing", camel.serviceName)
        assertEquals("2026-12-23", camel.requestedDate)
        val snake = Booking.fromJson(
            JSONObject(
                """{"id":"b2","service_name":"Cleaning","status":"accepted",""" +
                    """"requested_date":"2026-12-24"}""",
            ),
        )!!
        assertEquals("Cleaning", snake.serviceName)
    }

    @Test
    fun earningsParseServerScopeAndNullCurrency() {
        val earnings = EarningsSummary.fromJson(
            JSONObject(
                """{"summary":{"currencyCode":"HTG","completedJobs":2,"lifetimeCents":9000,""" +
                    """"weekCents":1000,"monthCents":3000,"availableCents":4000,""" +
                    """"pendingCents":500,"paidCents":4500},""" +
                    """"jobs":[{"id":"j1","title":"Fix sink","amountCents":5000,""" +
                    """"currencyCode":"HTG","payoutStatus":"pending"}]}""",
            ),
        )
        assertEquals("HTG", earnings.currencyCode)
        assertEquals(4000L, earnings.availableCents)
        assertEquals(1, earnings.jobs.size)
        val empty = EarningsSummary.fromJson(JSONObject("""{"summary":{},"jobs":[]}"""))
        assertNull(empty.currencyCode)
        assertEquals(0, empty.completedJobs)
    }

    @Test
    fun operatorTransitionsMatchServer() {
        assertEquals(
            listOf("accepted", "preparing", "cancelled"),
            OperatorOrderFlow.nextStatuses("received"),
        )
        assertEquals(listOf("completed", "cancelled"), OperatorOrderFlow.nextStatuses("ready"))
        assertEquals(emptyList<String>(), OperatorOrderFlow.nextStatuses("completed"))
    }

    @Test
    fun deepLinksReachNewSurfacesOnly() {
        assertEquals("food", DeepLinkRouter.routeFor("/food"))
        assertEquals("restaurant/12", DeepLinkRouter.routeFor("/food/restaurants/12"))
        assertEquals("food", DeepLinkRouter.routeFor("/food/restaurants/abc"))
        assertEquals("work", DeepLinkRouter.routeFor("/earnings"))
        assertEquals("orders", DeepLinkRouter.routeFor("/orders"))
        assertEquals("orders", DeepLinkRouter.routeFor("/food/orders"))
    }

    private class FakeTransport(
        val responses: MutableMap<String, Pair<Int, String>>,
    ) : HttpTransport {
        val calls = mutableListOf<Triple<String, String, Map<String, String>>>()
        val bodies = mutableListOf<String?>()
        var failNetwork = false
        override fun execute(
            method: String,
            url: String,
            headers: Map<String, String>,
            body: String?,
        ): Pair<Int, String> {
            calls += Triple(method, url, headers)
            bodies += body
            if (failNetwork) throw IOException("offline")
            val path = url.substringAfter("/api")
            return responses[path] ?: (404 to """{"error":"not found"}""")
        }
    }

    private fun fakeApi(transport: HttpTransport): CustomerApi {
        val session = object : AccessTokenProvider {
            override suspend fun <T> withAccessToken(block: suspend (String) -> T): T =
                block("test-token")
        }
        return CustomerApi(session, baseUrl = "https://oxsteed.com/api", transport = transport)
    }

    @Test
    fun checkoutApiQuotesAndPlacesWithIdempotencyKey() = runBlocking {
        val transport = FakeTransport(
            mutableMapOf(
                "/food/restaurants/7/orders/quote" to (200 to
                    """{"quote":{"quoteId":"q1","currencyCode":"USD","subtotalCents":1000,""" +
                    """"totalCents":1100},"supportedPaymentModes":["pay_at_counter","pay_now"]}"""),
                "/food/restaurants/7/orders" to (201 to
                    """{"order":{"id":9,"status":"received","payment_status":"unpaid",""" +
                    """"currency_code":"USD","total_cents":1100},"replayed":false}"""),
                "/bookings" to (201 to
                    """{"success":true,"idempotent":false,"data":{"id":"b1",""" +
                    """"serviceName":"Plumbing","status":"pending"}}"""),
            ),
        )
        val api = CheckoutApi(fakeApi(transport))
        val inputs = CheckoutInputs(
            restaurantId = "7",
            lines = listOf(CartLine("10", "Soup", 1, emptyList(), emptyList())),
            fulfillmentType = "pickup",
            paymentMode = CheckoutPaymentMode.PayAtRestaurant,
            tipCents = 0,
            discountCode = "",
            deliveryAddress = null,
            kitchenNotes = "",
        )
        val quote = api.quote(inputs)
        assertEquals("q1", quote.quoteId)
        assertEquals(listOf("pay_at_counter", "pay_now"), quote.supportedModes)

        val attempt = PendingAttempt(
            kind = "food_order",
            clientId = "order-key-1",
            targetId = "7",
            targetName = "Casa",
            payloadJson = inputs.orderPayload(quote.quoteId).toString(),
            totalCents = quote.totalCents,
            currencyCode = quote.currencyCode,
            createdAtMillis = 1L,
        )
        val placed = api.placeOrder(attempt)
        assertEquals("9", placed.order.id)
        assertEquals("order-key-1", transport.calls.last().third["Idempotency-Key"])

        val bookingAttempt = attempt.copy(
            kind = "booking",
            clientId = "11111111-1111-4111-8111-111111111111",
            payloadJson = """{"helperId":"h1","serviceName":"Plumbing"}""",
        )
        assertEquals("b1", api.createBooking(bookingAttempt).id)
        assertEquals(
            "11111111-1111-4111-8111-111111111111",
            transport.calls.last().third["Idempotency-Key"],
        )

        transport.failNetwork = true
        try {
            api.quote(inputs)
            fail("offline quote must throw, never fake a total")
        } catch (e: ApiException) {
            assertEquals(0, e.status)
        }
    }

    @Test
    fun earnerApiShapesJobsBidsBookingsEarnings() = runBlocking {
        val transport = FakeTransport(
            mutableMapOf(
                "/jobs/me/list?role=helper&limit=50" to (200 to
                    """[{"id":"j1","title":"Fix sink","status":"accepted",""" +
                    """"budget_min_cents":5000,"budget_max_cents":8000,"currency_code":"USD"}]"""),
                "/bids/me?limit=50" to (200 to
                    """[{"id":"bid1","job_id":"j2","job_title":"Paint","status":"pending",""" +
                    """"amount_cents":12000,"currency_code":"USD"}]"""),
                "/bookings/incoming?statuses=pending,accepted,counter_proposed" to (200 to
                    """{"success":true,"data":[{"id":"b1","serviceName":"Plumbing",""" +
                    """"status":"pending","customerName":"Sam"}]}"""),
                "/main-app/earnings?limit=20" to (200 to
                    """{"summary":{"currencyCode":"USD","completedJobs":1,""" +
                    """"availableCents":4000},"jobs":[]}"""),
            ),
        )
        val api = EarnerApi(fakeApi(transport))
        val jobs = api.assignedJobs()
        assertEquals("start", jobs.single().nextAction)
        assertEquals(12000L, api.myBids().single().amountCents)
        val incoming = api.incomingBookings().single()
        assertTrue(incoming.isPending)
        assertEquals("Sam", incoming.customerName)
        assertEquals(4000L, api.earnings().availableCents)
    }
}
