package com.oxsteed

import com.oxsteed.auth.AccessTokenProvider
import com.oxsteed.auth.ApiException
import com.oxsteed.auth.HttpTransport
import com.oxsteed.core.CustomerApi
import com.oxsteed.core.LeKinds
import com.oxsteed.core.LeOfflineQueue
import com.oxsteed.core.LeRecord
import com.oxsteed.core.LeRemainder
import com.oxsteed.core.LePendingState
import com.oxsteed.core.LeSnapshot
import com.oxsteed.core.LeSyncResult
import com.oxsteed.core.LocalEconomyApi
import com.oxsteed.core.PendingLeSubmission
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.IOException

class LocalEconomyTest {

    @Test
    fun snapshotParsesTenantIdentityAndHidesAbsent() {
        val snapshot = LeSnapshot.fromJson(
            JSONObject(
                """{"generatedAt":"2026-12-22T20:00:00Z","towns":[{"id":"t1","name":"Town","countryCode":"HT","currencyCode":"HTG","status":"active"}],""" +
                    """"directory":[{"offeringId":"o1","name":"Care","kind":"elder_care_plan","domain":"elder","priceMinor":8000,"currencyCode":"HTG","requiresConsent":true,"requiresAppointment":false,"facility":{"id":"f1","name":"Care Home","emergencyMode":false},"operator":{"name":"Care Operator"},"town":{"id":"t1","name":"Town"}}],""" +
                    """"alerts":[{"id":"a1","townName":"Town","kind":"flood","severity":"critical","title":"Flood"}]}""",
            ),
        )
        assertEquals("Town", snapshot.towns.single().name)
        val offering = snapshot.directory.single()
        assertEquals("Care Operator", offering.operatorName)
        assertEquals("Care Home", offering.facilityName)
        assertEquals(8000L, offering.priceMinor)
        assertEquals("Flood", snapshot.alerts.single().title)
        assertNull(snapshot.alerts.single().facilityName)
    }

    @Test
    fun offlineQueueIsIdempotentAndHonestAboutRejection() {
        val a = PendingLeSubmission("id-a", "ticket", """{"detail":"x"}""", 1L)
        val b = PendingLeSubmission("id-b", "appointment", "{}", 2L)
        var queue = LeOfflineQueue.enqueue(emptyList(), a)
        queue = LeOfflineQueue.enqueue(queue, a)
        queue = LeOfflineQueue.enqueue(queue, b)
        assertEquals(listOf(a, b), queue)
        val applied = LeOfflineQueue.applyResults(
            queue,
            listOf(
                LeSyncResult("id-a", "accepted", null),
                LeSyncResult("id-b", "rejected", "not_orderable"),
            ),
        )
        assertEquals(1, applied.size)
        assertEquals(LePendingState.REJECTED, applied.single().state)
        assertEquals(queue, LeOfflineQueue.deserialize(LeOfflineQueue.serialize(queue)))
        assertEquals(
            emptyList<PendingLeSubmission>(),
            LeOfflineQueue.deserialize("not json"),
        )
        assertEquals(
            emptyList<PendingLeSubmission>(),
            LeOfflineQueue.deserialize(
                """[{"clientSubmissionId":"x","kind":"money","payloadJson":"{}"}]""",
            ),
        )
    }

    @Test
    fun planAndMoneyKindsAreNeverOfflineQueued() {
        assertFalse(LeKinds.isOfflineQueueable("elder_care_plan"))
        assertFalse(LeKinds.isOfflineQueueable("funeral_savings"))
        assertFalse(LeKinds.isOfflineQueueable("construction_project"))
        assertFalse(LeKinds.isOfflineQueueable("utility_account"))
        assertTrue(LeKinds.isOfflineQueueable("accessibility_support"))
        assertTrue(LeKinds.isOfflineQueueable("caregiver_visit"))
        assertTrue(LeKinds.isOfflineQueueable("disaster_relief"))
    }

    private class FakeTransport(
        val responses: MutableMap<String, Pair<Int, String>>,
    ) : HttpTransport {
        var failNetwork = false
        override fun execute(
            method: String,
            url: String,
            headers: Map<String, String>,
            body: String?,
        ): Pair<Int, String> {
            if (failNetwork) throw IOException("offline")
            val path = url.substringAfter("/api")
            return responses[path] ?: (404 to """{"error":"not found"}""")
        }
    }

    @Test
    fun inviteProbeHidesSurfaceAndOfflineThrows() = runBlocking {
        val transport = FakeTransport(mutableMapOf())
        val api = fakeApi(transport)
        // 404 from the invite gate: surface stays unseen.
        assertFalse(api.available())
        transport.responses["/local-economy/towns"] = 403 to """{"error":"invite only"}"""
        assertFalse(api.available())
        transport.responses["/local-economy/towns"] = 200 to """{"items":[]}"""
        assertTrue(api.available())
        transport.failNetwork = true
        try {
            api.available()
            fail("offline probe must throw, never fake an invite answer")
        } catch (e: ApiException) {
            assertEquals(0, e.status)
        }
    }

    @Test
    fun remainderRecordsParseAndValidateOnlineOnlyIntents() {
        val document = LeRecord.fromJson(
            JSONObject(
                """{"id":"d1","kind":"land","status":"active","title":"Plot","reference":"REF-1"}""",
            ),
        )!!
        assertEquals("Plot", document.title)
        assertEquals("REF-1", document.reference)
        val referral = LeRecord.fromJson(
            JSONObject(
                """{"id":"r1","kind":"transport","status":"pending","destinationFacilityName":"Clinic"}""",
            ),
        )!!
        assertEquals("Clinic", referral.facilityName)
        // Vault references are codes, never links or free text.
        assertTrue(LeRemainder.documentReferenceValid("REF-1"))
        assertFalse(LeRemainder.documentReferenceValid("https://example.com/x"))
        assertFalse(LeRemainder.documentReferenceValid("two words"))
        assertFalse(LeRemainder.documentReferenceValid("  "))
        // Withdrawal intents never exceed the saved balance the server sent.
        assertTrue(LeRemainder.withdrawalRequestValid(500, 500))
        assertFalse(LeRemainder.withdrawalRequestValid(501, 500))
        assertFalse(LeRemainder.withdrawalRequestValid(0, 500))
        assertFalse(LeRemainder.withdrawalRequestValid(500, null))
        // Remainder kinds are never offline-queueable submissions.
        assertNull(
            PendingLeSubmission.fromJson(
                JSONObject(
                    """{"clientSubmissionId":"x","kind":"document","payloadJson":"{}","createdAtMillis":1}""",
                ),
            ),
        )
    }

    private fun fakeApi(transport: HttpTransport): LocalEconomyApi {
        val session = object : AccessTokenProvider {
            override suspend fun <T> withAccessToken(block: suspend (String) -> T): T =
                block("test-token")
        }
        return LocalEconomyApi(
            CustomerApi(session, baseUrl = "https://oxsteed.com/api", transport = transport),
        )
    }
}
