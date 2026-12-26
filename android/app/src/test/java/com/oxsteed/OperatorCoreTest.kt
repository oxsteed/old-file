package com.oxsteed

import com.oxsteed.auth.AccessTokenProvider
import com.oxsteed.auth.HttpTransport
import com.oxsteed.core.CustomerApi
import com.oxsteed.core.DeepLinkRouter
import com.oxsteed.core.OperatorApi
import com.oxsteed.core.PortalBootstrap
import com.oxsteed.core.PunchProjection
import com.oxsteed.core.QueueSigner
import com.oxsteed.core.RunnerOfflineFlow
import com.oxsteed.core.RunnerTask
import com.oxsteed.core.SignedQueue
import com.oxsteed.core.SignedQueueCrypto
import com.oxsteed.core.SignedQueueState
import com.oxsteed.core.StationConsent
import com.oxsteed.core.parseMajorToMinor
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.util.Base64

class OperatorCoreTest {

    private fun ecSigner(): Pair<QueueSigner, ECPublicKey> {
        val generator = KeyPairGenerator.getInstance("EC")
        generator.initialize(ECGenParameterSpec("secp256r1"))
        val pair = generator.generateKeyPair()
        val signer = QueueSigner { text ->
            val signature = Signature.getInstance("SHA256withECDSA")
            signature.initSign(pair.private)
            signature.update(text.toByteArray(Charsets.UTF_8))
            SignedQueueCrypto.base64Url(SignedQueueCrypto.derToRaw(signature.sign()))
        }
        return signer to pair.public as ECPublicKey
    }

    /** Server verification shape: ieee-p1363 raw signature over canonical bytes. */
    private fun verifyRaw(publicKey: ECPublicKey, text: String, base64Url: String): Boolean {
        val raw = Base64.getUrlDecoder().decode(base64Url)
        assertEquals(64, raw.size)
        fun derPart(part: ByteArray): ByteArray {
            var trimmed = part.dropWhile { it == 0.toByte() }.toByteArray()
            if (trimmed.isEmpty()) trimmed = byteArrayOf(0)
            if (trimmed[0].toInt() and 0x80 != 0) trimmed = byteArrayOf(0) + trimmed
            return byteArrayOf(0x02, trimmed.size.toByte()) + trimmed
        }
        val body = derPart(raw.copyOfRange(0, 32)) + derPart(raw.copyOfRange(32, 64))
        val der = byteArrayOf(0x30, body.size.toByte()) + body
        val signature = Signature.getInstance("SHA256withECDSA")
        signature.initVerify(publicKey)
        signature.update(text.toByteArray(Charsets.UTF_8))
        return signature.verify(der)
    }

    @Test
    fun canonicalJsonSortsKeysAtEveryDepth() {
        val value = JSONObject()
            .put("b", 1)
            .put("a", JSONObject().put("z", true).put("y", JSONObject.NULL))
        assertEquals(
            """{"a":{"y":null,"z":true},"b":1}""",
            SignedQueueCrypto.canonicalJson(value),
        )
    }

    @Test
    fun queuedRunnerEventSignsServerBytesAndChains() {
        val (signer, publicKey) = ecSigner()
        val state = SignedQueueState(deviceId = "11111111-1111-4111-8111-111111111111")
        val (next, event) = SignedQueue.queueEvent(
            state,
            JSONObject().put("restaurant_id", 7L).put("task_id", 42L),
            "status",
            JSONObject().put("to_status", "Picked up"),
            signer,
            clientTs = "2026-12-22T22:00:00.000Z",
            eventId = "22222222-2222-4222-8222-222222222222",
        )
        assertEquals(1L, next.sequence)
        assertEquals(SignedQueueCrypto.eventHash(event), next.lastHash)
        assertEquals(
            SignedQueueCrypto.payloadHash(JSONObject().put("to_status", "Picked up")),
            event.getString("payload_hash"),
        )
        assertTrue(
            verifyRaw(
                publicKey,
                SignedQueueCrypto.signingPayload(event),
                event.getString("signature"),
            )
        )
        // The signed bytes carry the version and scope the server rebuilds.
        val signed = SignedQueueCrypto.signingPayload(event)
        assertTrue(signed.contains(""""v":1"""))
        assertTrue(signed.contains(""""restaurant_id":7"""))
        assertTrue(signed.contains(""""task_id":42"""))
        assertFalse(signed.contains("signature"))
    }

    @Test
    fun secretsNeverRideTheQueue() {
        val (signer, _) = ecSigner()
        val (_, event) = SignedQueue.queueEvent(
            SignedQueueState(deviceId = "device"),
            JSONObject().put("business_id", 3L),
            "clock_in",
            JSONObject()
                .put("location_id", 9L)
                .put("staff_pin", "1234")
                .put("pin", "1234")
                .put("code", "654321"),
            signer,
        )
        val payload = event.getJSONObject("payload")
        assertEquals(9L, payload.getLong("location_id"))
        assertFalse(payload.has("staff_pin"))
        assertFalse(payload.has("pin"))
        assertFalse(payload.has("code"))
    }

    @Test
    fun syncResultsFoldAppliedConflictAndUnanswered() {
        val (signer, _) = ecSigner()
        var state = SignedQueueState(deviceId = "device")
        val ids = listOf(
            "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
            "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        )
        for (id in ids) {
            val (next, _) = SignedQueue.queueEvent(
                state,
                JSONObject().put("business_id", 3L),
                "clock_in",
                JSONObject(),
                signer,
                eventId = id,
            )
            state = next
        }
        val results = JSONArray()
            .put(JSONObject().put("event_id", ids[0]).put("result", "applied"))
            .put(
                JSONObject().put("event_id", ids[1]).put("result", "conflict")
                    .put("reason", "pin_required")
            )
        val folded = SignedQueue.applySyncResults(state, results, null)
        assertEquals(1, folded.pending.size)
        assertEquals(ids[2], folded.pending.first().getString("event_id"))
        assertEquals(1, folded.conflicts.size)
        assertEquals("pin_required", folded.conflicts.first().getString("reason"))
        // Re-anchor only once nothing is pending (D-2340).
        val anchored = SignedQueue.markRegistered(
            folded.copy(pending = emptyList()),
            JSONObject().put("last_sequence", 9L).put("last_event_hash", "abc"),
        )
        assertEquals(9L, anchored.sequence)
        assertEquals("abc", anchored.lastHash)
        val notAnchored = SignedQueue.markRegistered(
            folded,
            JSONObject().put("last_sequence", 9L),
        )
        assertEquals(folded.sequence, notAnchored.sequence)
    }

    @Test
    fun offlineCustodyRulesFailClosed() {
        assertTrue(RunnerOfflineFlow.canQueueStatus("Picked up"))
        assertTrue(RunnerOfflineFlow.canQueueStatus("En route"))
        assertFalse(RunnerOfflineFlow.canQueueStatus("Completed"))
        assertFalse(RunnerOfflineFlow.canQueueStatus("Cancelled"))
        assertFalse(RunnerOfflineFlow.canQueueProof("customer_code"))
        assertTrue(RunnerOfflineFlow.canQueueProof("customer_name"))
    }

    @Test
    fun pendingProjectionsKeepMovingWithoutClaimingServerTruth() {
        val pending = listOf(
            JSONObject().put("task_id", 5L).put("action", "status")
                .put("payload", JSONObject().put("to_status", "Picked up")),
            JSONObject().put("task_id", 5L).put("action", "proof")
                .put("payload", JSONObject()),
            JSONObject().put("task_id", 6L).put("action", "issue")
                .put("payload", JSONObject()),
        )
        assertEquals("Completed", RunnerOfflineFlow.pendingStatusFor(pending, 5L))
        assertEquals("Issue", RunnerOfflineFlow.pendingStatusFor(pending, 6L))
        assertNull(RunnerOfflineFlow.pendingStatusFor(pending, 7L))

        val punches = listOf(
            JSONObject().put("action", "clock_in")
                .put("client_ts", "2026-12-22T13:00:00.000Z"),
            JSONObject().put("action", "break_start"),
        )
        val projection = PunchProjection.fromPending(punches)
        assertTrue(projection.clockedIn)
        assertTrue(projection.onBreak)
    }

    @Test
    fun offerProjectionCarriesNoCustomerIdentity() {
        val offer = RunnerTask.fromJson(
            JSONObject()
                .put("id", 1L).put("restaurant_id", 2L)
                .put("status", "Ready").put("status_key", "ready")
                .put("customer_name", JSONObject.NULL)
                .put("delivery_address", JSONObject.NULL)
                .put("delivery_area", "Springfield, OH")
                .put("cash_collection_required", true)
                .put("cash_due_cents", 4200L)
                .put("delivery_fee_cents", 300L)
                .put("tip_cents", 500L)
                .put("payout_cents", 800L)
                .put("currency_code", "USD")
                .put(
                    "allowed_actions",
                    JSONArray()
                        .put(JSONObject().put("action", "claim"))
                        .put(JSONObject().put("action", "decline")),
                )
        )
        assertNotNull(offer)
        assertTrue(offer!!.isOffer)
        assertNull(offer.customerName)
        assertNull(offer.deliveryAddress)
        assertEquals(800L, offer.payoutCents)
    }

    @Test
    fun portalBootstrapKeepsTenantIdentityAndPinFlags() {
        val bootstrap = PortalBootstrap.fromJson(
            JSONObject()
                .put(
                    "restaurant",
                    JSONObject().put("id", 4L).put("business_id", 8L)
                        .put("display_name", "Tenant Kitchen")
                        .put("currency_code", "HTG"),
                )
                .put(
                    "employee",
                    JSONObject().put("name", "Emile").put("role", "staff"),
                )
                .put(
                    "locations",
                    JSONArray().put(
                        JSONObject().put("id", 1L).put("name", "Main")
                            .put("is_primary", true)
                            .put("pin_required", true)
                            .put("location_required", false),
                    ),
                )
                .put("my_restaurants", JSONArray())
        )
        assertNotNull(bootstrap)
        assertEquals("Tenant Kitchen", bootstrap!!.tenantName)
        assertEquals(8L, bootstrap.businessId)
        assertTrue(bootstrap.locations.first().pinRequired)
    }

    @Test
    fun stationConsentNeedsFactsAndToken() {
        val consent = StationConsent.fromJson(
            JSONObject()
                .put(
                    "consent",
                    JSONObject().put("sessionId", 11L)
                        .put("stationName", "Station A")
                        .put("kind", "cash_out")
                        .put("direction", "give_credit_receive_cash")
                        .put("amountMinor", 10000L)
                        .put("currencyCode", "HTG")
                        .put("feeMinor", 100L)
                        .put("cashMinor", 9900L),
                )
                .put("consentToken", "v1.123.sig")
        )
        assertNotNull(consent)
        assertEquals(9900L, consent!!.cashMinor)
        assertNull(StationConsent.fromJson(JSONObject().put("consent", JSONObject())))
    }

    @Test
    fun majorToMinorIsExponentExact() {
        assertEquals(1250L, parseMajorToMinor("12.50", "USD"))
        assertEquals(500L, parseMajorToMinor("500", "JPY"))
        assertNull(parseMajorToMinor("12.505", "USD"))
        assertNull(parseMajorToMinor("0", "USD"))
        assertNull(parseMajorToMinor("-3", "USD"))
        assertNull(parseMajorToMinor("abc", "USD"))
        assertEquals(1234L, parseMajorToMinor("1.234", "KWD"))
    }

    @Test
    fun stationConfirmDeepLinkRoutesOnlyPlainTokens() {
        assertEquals(
            "station-confirm/abc-DEF_123/9",
            DeepLinkRouter.routeFor(
                "https://oxsteed.com/oxsteed-credit/station-confirm?t=abc-DEF_123&s=9"
            ),
        )
        assertNull(
            DeepLinkRouter.routeFor(
                "https://oxsteed.com/oxsteed-credit/station-confirm?t=bad%2Ftoken&s=9"
            )
        )
        assertEquals("wallet", DeepLinkRouter.routeFor("https://oxsteed.com/oxsteed-credit"))
        assertEquals("work", DeepLinkRouter.routeFor("/runner"))
    }

    private class FakeTransport(
        private val responses: Map<String, Pair<Int, String>>,
    ) : HttpTransport {
        val requests = mutableListOf<Triple<String, String, String?>>()
        override fun execute(
            method: String,
            url: String,
            headers: Map<String, String>,
            body: String?,
        ): Pair<Int, String> {
            requests += Triple(method, url, body)
            val path = url.substringAfter("/api")
            return responses[path] ?: (404 to """{"error":"not found"}""")
        }
    }

    private fun operatorApi(transport: FakeTransport): OperatorApi {
        val session = object : AccessTokenProvider {
            override suspend fun <T> withAccessToken(block: suspend (String) -> T): T =
                block("token")
        }
        return OperatorApi(
            CustomerApi(session, baseUrl = "https://example.test/api", transport = transport)
        )
    }

    @Test
    fun dispatchBoardHidesWhenServerSaysNotManager() = runBlocking {
        val transport = FakeTransport(
            mapOf("/restaurants/7/runner/dispatch" to (403 to """{"error":"forbidden"}"""))
        )
        assertNull(operatorApi(transport).dispatchBoard(7L))
    }

    @Test
    fun accessProbeFailsClosedToUnseen() = runBlocking {
        val transport = FakeTransport(emptyMap())
        val access = operatorApi(transport).access()
        assertFalse(access.hasOperatorSurface)
    }

    @Test
    fun stationSessionSendsMinorUnitsOnly() = runBlocking {
        val transport = FakeTransport(
            mapOf(
                "/credit-cashback/stations/3/sessions" to (201 to """
                    {"sessionId":9,"agentCode":"123456","kind":"cash_in",
                     "amountMinor":5000,"currencyCode":"HTG","feeMinor":0,
                     "cashMinor":5000,"direction":"give_cash_receive_credit"}
                """.trimIndent())
            )
        )
        val created = operatorApi(transport).createStationSession(3L, "cash_in", 5000L, "HTG")
        assertEquals("123456", created.agentCode)
        val body = JSONObject(transport.requests.single().third!!)
        assertEquals(5000L, body.getLong("amountMinor"))
        assertFalse(body.has("amount"))
    }
}
