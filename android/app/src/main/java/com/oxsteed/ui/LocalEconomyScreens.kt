package com.oxsteed.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.oxsteed.R
import com.oxsteed.auth.ApiException
import com.oxsteed.core.LeKinds
import com.oxsteed.core.LeOffering
import com.oxsteed.core.LeOfflineQueue
import com.oxsteed.core.LePendingState
import com.oxsteed.core.LeRecord
import com.oxsteed.core.LeRemainder
import com.oxsteed.core.LeSlot
import com.oxsteed.core.LeSnapshot
import com.oxsteed.core.LocalEconomyApi
import com.oxsteed.core.LocalEconomyStore
import com.oxsteed.core.Money
import com.oxsteed.core.parseTipToMinor
import com.oxsteed.core.PendingLeSubmission
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.UUID

private data class LeScreenData(
    val snapshot: LeSnapshot,
    val stale: Boolean,
    val appointments: List<LeRecord>,
    val tickets: List<LeRecord>,
    val charges: List<LeRecord>,
    val carePlans: List<LeRecord>,
    val savingsPlans: List<LeRecord>,
    val documents: List<LeRecord>,
    val referrals: List<LeRecord>,
    val withdrawals: List<LeRecord>,
    val settlementLines: List<LeRecord>,
)

/**
 * Local Economy parity screen (D-2523). Only reachable from the tab the
 * shell shows after the server invite probe passes. Tenant identity leads
 * every offering card (operator, then facility, Powered by OxSteed
 * footer); a failed load shows the last saved snapshot labeled stale or
 * an honest error, never an empty town; offline intents queue encrypted
 * and sync through the server submission primitive.
 */
@Composable
fun LocalEconomyScreen(
    api: LocalEconomyApi,
    store: LocalEconomyStore,
    userId: String,
) {
    val scope = rememberCoroutineScope()
    var tick by remember { mutableIntStateOf(0) }
    var notice by remember { mutableStateOf<String?>(null) }
    var queue by remember(userId) { mutableStateOf(store.loadQueue(userId)) }
    var selected by remember { mutableStateOf<LeOffering?>(null) }
    val successText = stringResource(R.string.le_success)
    val savedOfflineText = stringResource(R.string.le_saved_offline)
    val syncedText = stringResource(R.string.le_synced)
    val rejectedText = stringResource(R.string.le_rejected)
    var syncing by remember(userId) { mutableStateOf(false) }
    val loadFailedText = stringResource(R.string.load_failed)

    val (state, reload) = rememberLoad(tick) {
        val snapshot = try {
            val raw = api.snapshotRaw()
            store.saveSnapshot(userId, raw.toString())
            LeSnapshot.fromJson(raw) to false
        } catch (e: ApiException) {
            val cached = if (e.status == 0) store.loadSnapshot(userId) else null
            if (cached != null) cached to true else throw e
        }
        // Stale snapshot: records are not fetched offline and their
        // sections hide under the stale label instead of faking empty.
        LeScreenData(
            snapshot = snapshot.first,
            stale = snapshot.second,
            appointments = if (snapshot.second) emptyList()
                else api.myRecords("/local-economy/me/appointments"),
            tickets = if (snapshot.second) emptyList()
                else api.myRecords("/local-economy/me/tickets"),
            charges = if (snapshot.second) emptyList()
                else api.myRecords("/local-economy/me/charges"),
            carePlans = if (snapshot.second) emptyList()
                else api.myRecords("/local-economy/me/care-plans"),
            savingsPlans = if (snapshot.second) emptyList()
                else api.myRecords("/local-economy/me/savings-plans"),
            documents = if (snapshot.second) emptyList()
                else api.myRecords("/local-economy/me/documents"),
            referrals = if (snapshot.second) emptyList()
                else api.myRecords("/local-economy/me/referrals"),
            withdrawals = if (snapshot.second) emptyList()
                else api.myRecords("/local-economy/me/savings-withdrawals"),
            settlementLines = if (snapshot.second) emptyList()
                else api.myRecords("/local-economy/me/settlement-lines"),
        )
    }

    fun persistQueue(next: List<PendingLeSubmission>) {
        queue = next
        store.saveQueue(userId, next)
    }

    fun syncQueue() {
        val waiting = queue.filter { it.state == LePendingState.WAITING }
        if (waiting.isEmpty() || syncing) return
        syncing = true
        scope.launch {
            try {
                var rejected = false
                for (batch in waiting.chunked(20)) {
                    val results = api.syncOffline(batch)
                    rejected = rejected || results.any { it.status == "rejected" }
                    persistQueue(LeOfflineQueue.applyResults(queue, results))
                }
                notice = if (rejected) rejectedText else syncedText
                tick++
            } catch (e: ApiException) {
                notice = if (e.status == 0) savedOfflineText else loadFailedText
            } finally {
                syncing = false
            }
        }
    }

    LaunchedEffect(userId) { syncQueue() }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text(stringResource(R.string.le_title), style = MaterialTheme.typography.headlineMedium)
        Text(stringResource(R.string.le_subtitle), style = MaterialTheme.typography.bodyLarge)
        notice?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }

        when (val current = state) {
            LoadState.Loading -> SkeletonRows()
            is LoadState.Failed -> LoadFailed(current.offline) { reload() }
            is LoadState.Content -> {
                val data = current.data
                if (data.stale) {
                    Text(
                        stringResource(
                            R.string.le_stale_snapshot,
                            data.snapshot.generatedAt ?: "",
                        ),
                        color = MaterialTheme.colorScheme.error,
                    )
                }
                if (data.snapshot.alerts.isNotEmpty()) {
                    Text(
                        stringResource(R.string.le_alerts),
                        style = MaterialTheme.typography.titleLarge,
                    )
                    data.snapshot.alerts.forEach { alert ->
                        Card(Modifier.fillMaxWidth()) {
                            Column(
                                Modifier.padding(16.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Text(alert.title, fontWeight = FontWeight.Bold)
                                Text(
                                    listOfNotNull(
                                        alert.townName, alert.facilityName,
                                        alert.operatorName,
                                    ).joinToString(" · "),
                                    style = MaterialTheme.typography.bodySmall,
                                )
                                Button(
                                    onClick = {
                                        scope.launch {
                                            try {
                                                api.post(
                                                    "/local-economy/alerts/${alert.id}/ack",
                                                    JSONObject(),
                                                )
                                                notice = successText
                                            } catch (_: ApiException) {
                                                notice = loadFailedText
                                            }
                                        }
                                    },
                                    modifier = Modifier.heightIn(min = 48.dp),
                                ) { Text(stringResource(R.string.le_acknowledge)) }
                            }
                        }
                    }
                }

                Text(
                    stringResource(R.string.le_services),
                    style = MaterialTheme.typography.titleLarge,
                )
                if (data.snapshot.directory.isEmpty()) {
                    EmptyState(R.string.le_empty)
                }
                data.snapshot.directory.forEach { offering ->
                    Card(Modifier.fillMaxWidth()) {
                        Column(
                            Modifier.padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            // Tenant identity: operator leads, facility second.
                            Text(
                                offering.operatorName,
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold,
                            )
                            Text(
                                offering.facilityName,
                                style = MaterialTheme.typography.titleSmall,
                            )
                            Text("${offering.name} · ${offering.townName}")
                            if (offering.emergencyMode) {
                                Text(stringResource(R.string.le_emergency_mode))
                            }
                            if (offering.priceMinor != null && offering.currencyCode != null) {
                                if (offering.availableQuantity != null) {
                                    Text(
                                        "${stringResource(R.string.le_available)}: " +
                                            offering.availableQuantity,
                                    )
                                }
                                Text(
                                    "${stringResource(R.string.le_price)}: " +
                                        Money.format(offering.priceMinor, offering.currencyCode),
                                )
                            }
                            Button(
                                onClick = { selected = offering },
                                modifier = Modifier.heightIn(min = 48.dp),
                            ) {
                                Text(
                                    stringResource(
                                        when (offering.kind) {
                                            "elder_care_plan" -> R.string.le_request_care_plan
                                            "funeral_savings" -> R.string.le_open_savings
                                            in LeKinds.ticket -> R.string.le_open_ticket
                                            else -> R.string.le_book
                                        },
                                    ),
                                )
                            }
                        }
                    }
                }

                selected?.let { offering ->
                    LeOfferingForm(
                        api = api,
                        offering = offering,
                        savingsPlans = data.savingsPlans,
                        onDone = { message ->
                            notice = message
                            selected = null
                            tick++
                        },
                        onQueued = { submission ->
                            persistQueue(LeOfflineQueue.enqueue(queue, submission))
                            notice = savedOfflineText
                            selected = null
                        },
                        onError = { notice = loadFailedText },
                        onCancel = { selected = null },
                    )
                }

                if (data.snapshot.towns.isNotEmpty()) {
                    Text(
                        stringResource(R.string.le_checkin),
                        style = MaterialTheme.typography.titleLarge,
                    )
                    data.snapshot.towns.forEach { town ->
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(town.name, modifier = Modifier.weight(1f))
                            Button(
                                onClick = {
                                    scope.launch {
                                        try {
                                            api.post(
                                                "/local-economy/safety-checkins",
                                                JSONObject()
                                                    .put("townId", town.id)
                                                    .put("status", "safe")
                                                    .put(
                                                        "idempotencyKey",
                                                        "checkin:${UUID.randomUUID()}",
                                                    ),
                                            )
                                            notice = successText
                                        } catch (_: ApiException) {
                                            notice = loadFailedText
                                        }
                                    }
                                },
                                modifier = Modifier.heightIn(min = 48.dp),
                            ) { Text(stringResource(R.string.le_checkin_safe)) }
                            TextButton(
                                onClick = {
                                    scope.launch {
                                        try {
                                            api.post(
                                                "/local-economy/safety-checkins",
                                                JSONObject()
                                                    .put("townId", town.id)
                                                    .put("status", "needs_help")
                                                    .put(
                                                        "idempotencyKey",
                                                        "checkin:${UUID.randomUUID()}",
                                                    ),
                                            )
                                            notice = successText
                                        } catch (_: ApiException) {
                                            notice = loadFailedText
                                        }
                                    }
                                },
                                modifier = Modifier.heightIn(min = 48.dp),
                            ) { Text(stringResource(R.string.le_checkin_needs_help)) }
                        }
                    }
                }

                Text(
                    stringResource(R.string.le_my_records),
                    style = MaterialTheme.typography.titleLarge,
                )
                LeRecordSection(R.string.le_appointments, data.appointments)
                LeRecordSection(R.string.le_tickets, data.tickets)
                LeRecordSection(R.string.le_charges, data.charges)
                LeRecordSection(R.string.le_care_plans, data.carePlans)
                LeSavingsSection(
                    api = api,
                    plans = data.savingsPlans,
                    onDone = {
                        notice = successText
                        tick++
                    },
                    onError = { notice = loadFailedText },
                )
                Text(
                    stringResource(R.string.le_online_only_note),
                    style = MaterialTheme.typography.bodyMedium,
                )
                LeDocumentsSection(
                    api = api,
                    documents = data.documents,
                    onDone = {
                        notice = successText
                        tick++
                    },
                    onError = { notice = loadFailedText },
                )
                LeReferralsSection(
                    api = api,
                    directory = data.snapshot.directory,
                    referrals = data.referrals,
                    onDone = {
                        notice = successText
                        tick++
                    },
                    onError = { notice = loadFailedText },
                )
                LeWithdrawalsSection(
                    api = api,
                    plans = data.savingsPlans,
                    withdrawals = data.withdrawals,
                    onDone = {
                        notice = successText
                        tick++
                    },
                    onError = { notice = loadFailedText },
                )
                LeRecordSection(R.string.le_my_payouts, data.settlementLines)
                LePartnerSection(
                    api = api,
                    onDone = { notice = successText },
                    onError = { notice = loadFailedText },
                )
            }
        }

        if (queue.isNotEmpty()) {
            Text(
                stringResource(R.string.le_offline_queue),
                style = MaterialTheme.typography.titleLarge,
            )
            queue.forEach { entry ->
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        stringResource(
                            if (entry.state == LePendingState.REJECTED) {
                                R.string.le_rejected
                            } else {
                                R.string.le_waiting
                            },
                        ),
                        modifier = Modifier.weight(1f),
                    )
                    TextButton(
                        onClick = {
                            persistQueue(
                                LeOfflineQueue.dismiss(queue, entry.clientSubmissionId),
                            )
                        },
                        modifier = Modifier.heightIn(min = 48.dp),
                    ) { Text(stringResource(R.string.le_cancel)) }
                }
            }
            if (queue.any { it.state == LePendingState.WAITING }) {
                Button(
                    onClick = { syncQueue() },
                    modifier = Modifier.heightIn(min = 48.dp),
                ) { Text(stringResource(R.string.le_sync_now)) }
            }
        }

        Text(stringResource(R.string.powered_by), style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
private fun LeRecordSection(titleRes: Int, records: List<LeRecord>) {
    if (records.isEmpty()) return
    Text(stringResource(titleRes), style = MaterialTheme.typography.titleMedium)
    records.forEach { record ->
        Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                listOfNotNull(record.label, statusLabel(record.status))
                    .joinToString(" · "),
                modifier = Modifier.weight(1f),
            )
            if (record.amountMinor != null && record.currencyCode != null) {
                Text(Money.format(record.amountMinor, record.currencyCode))
            }
        }
    }
}

@Composable
private fun LeSavingsSection(
    api: LocalEconomyApi,
    plans: List<LeRecord>,
    onDone: () -> Unit,
    onError: () -> Unit,
) {
    if (plans.isEmpty()) return
    val scope = rememberCoroutineScope()
    var amounts by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    // HIGH4: major-unit entry, explicit confirm with the formatted
    // amount, busy guard, and one idempotency key per attempt reused
    // across double-taps/retries until it succeeds.
    var confirming by remember { mutableStateOf<Map<String, Long>>(emptyMap()) }
    var busy by remember { mutableStateOf<Set<String>>(emptySet()) }
    val attemptKeys = remember { mutableMapOf<String, String>() }
    Text(stringResource(R.string.le_savings_plans), style = MaterialTheme.typography.titleMedium)
    plans.forEach { plan ->
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                "${stringResource(R.string.le_saved_amount)}: " +
                    if (plan.amountMinor != null && plan.currencyCode != null) {
                        Money.format(plan.amountMinor, plan.currencyCode)
                    } else {
                        ""
                    } + " · ${statusLabel(plan.status)}",
            )
            if (plan.status == "active") {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OutlinedTextField(
                        value = amounts[plan.id] ?: "",
                        onValueChange = { amounts = amounts + (plan.id to it) },
                        label = { Text(stringResource(R.string.le_amount)) },
                        singleLine = true,
                        modifier = Modifier.weight(1f),
                    )
                    val currency = plan.currencyCode?.takeIf { it.isNotBlank() }
                    val parsed = currency?.let {
                        parseTipToMinor(amounts[plan.id] ?: "", it)?.takeIf { v -> v > 0 }
                    }
                    if (confirming[plan.id] != null && confirming[plan.id] == parsed && currency != null) {
                        Button(
                            onClick = {
                                if (plan.id in busy) return@Button
                                val amount = parsed ?: return@Button
                                busy = busy + plan.id
                                val key = attemptKeys.getOrPut("${plan.id}:$amount") {
                                    "${plan.id}:${UUID.randomUUID()}"
                                }
                                scope.launch {
                                    try {
                                        api.post(
                                            "/local-economy/savings-plans/${plan.id}/contribute",
                                            JSONObject()
                                                .put("amountMinor", amount)
                                                .put("idempotencyKey", key),
                                        )
                                        attemptKeys.remove("${plan.id}:$amount")
                                        confirming = confirming - plan.id
                                        onDone()
                                    } catch (_: ApiException) {
                                        onError()
                                    } finally {
                                        busy = busy - plan.id
                                    }
                                }
                            },
                            enabled = plan.id !in busy,
                            modifier = Modifier.heightIn(min = 48.dp),
                        ) {
                            Text(
                                stringResource(
                                    R.string.le_confirm_amount,
                                    Money.format(parsed ?: 0, currency),
                                ),
                            )
                        }
                    } else {
                        Button(
                            onClick = {
                                if (parsed == null) onError()
                                else confirming = confirming + (plan.id to parsed)
                            },
                            enabled = plan.id !in busy,
                            modifier = Modifier.heightIn(min = 48.dp),
                        ) { Text(stringResource(R.string.le_contribute)) }
                    }
                }
            }
        }
    }
}


@Composable
private fun LeDocumentsSection(
    api: LocalEconomyApi,
    documents: List<LeRecord>,
    onDone: () -> Unit,
    onError: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var kind by remember { mutableStateOf(LeRemainder.documentKinds.first()) }
    var title by remember { mutableStateOf("") }
    var reference by remember { mutableStateOf("") }
    Text(stringResource(R.string.le_documents), style = MaterialTheme.typography.titleMedium)
    documents.forEach { document ->
        Text(
            listOfNotNull(
                document.label, document.title, document.reference,
                statusLabel(document.status),
            ).joinToString(" · "),
        )
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        LeRemainder.documentKinds.forEach { value ->
            FilterChip(
                selected = kind == value,
                onClick = { kind = value },
                label = { Text(value) },
                modifier = Modifier.heightIn(min = 48.dp),
            )
        }
    }
    OutlinedTextField(
        value = title,
        onValueChange = { title = it },
        label = { Text(stringResource(R.string.le_document_title)) },
        singleLine = true,
        modifier = Modifier.fillMaxWidth(),
    )
    OutlinedTextField(
        value = reference,
        onValueChange = { reference = it },
        label = { Text(stringResource(R.string.le_document_reference)) },
        singleLine = true,
        modifier = Modifier.fillMaxWidth(),
    )
    Button(
        onClick = {
            scope.launch {
                try {
                    api.post(
                        "/local-economy/documents",
                        JSONObject()
                            .put("kind", kind)
                            .put("title", title.trim())
                            .put("reference", reference.trim())
                            .put("idempotencyKey", "doc:${UUID.randomUUID()}"),
                    )
                    onDone()
                } catch (_: ApiException) {
                    onError()
                }
            }
        },
        enabled = title.isNotBlank() &&
            LeRemainder.documentReferenceValid(reference),
        modifier = Modifier.heightIn(min = 48.dp),
    ) { Text(stringResource(R.string.le_add_document)) }
}

@Composable
private fun LeReferralsSection(
    api: LocalEconomyApi,
    directory: List<LeOffering>,
    referrals: List<LeRecord>,
    onDone: () -> Unit,
    onError: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var destination by remember { mutableStateOf<LeOffering?>(null) }
    var reason by remember { mutableStateOf("") }
    var transport by remember { mutableStateOf(false) }
    var consent by remember { mutableStateOf(false) }
    Text(stringResource(R.string.le_referrals), style = MaterialTheme.typography.titleMedium)
    referrals.forEach { referral ->
        Text(
            listOfNotNull(
                referral.label, referral.facilityName,
                statusLabel(referral.status),
            ).joinToString(" · "),
        )
    }
    directory.forEach { offering ->
        FilterChip(
            selected = destination?.offeringId == offering.offeringId,
            onClick = { destination = offering },
            label = { Text("${offering.facilityName} · ${offering.kind}") },
            modifier = Modifier.heightIn(min = 48.dp),
        )
    }
    OutlinedTextField(
        value = reason,
        onValueChange = { reason = it },
        label = { Text(stringResource(R.string.le_reason)) },
        singleLine = true,
        modifier = Modifier.fillMaxWidth(),
    )
    Row(verticalAlignment = Alignment.CenterVertically) {
        Checkbox(checked = transport, onCheckedChange = { transport = it })
        Text(stringResource(R.string.le_transport_needed))
    }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Checkbox(checked = consent, onCheckedChange = { consent = it })
        Text(stringResource(R.string.le_consent))
    }
    Button(
        onClick = {
            val target = destination ?: return@Button
            scope.launch {
                try {
                    api.post(
                        "/local-economy/referrals",
                        JSONObject()
                            .put("destinationOfferingId", target.offeringId)
                            .put("kind", if (transport) "transport" else "referral")
                            .put("reason", reason.trim())
                            .put("transportNeeded", transport)
                            .put("consent", true)
                            .put("idempotencyKey", "ref:${UUID.randomUUID()}"),
                    )
                    onDone()
                } catch (_: ApiException) {
                    onError()
                }
            }
        },
        enabled = destination != null && consent,
        modifier = Modifier.heightIn(min = 48.dp),
    ) { Text(stringResource(R.string.le_request_referral)) }
}

@Composable
private fun LeWithdrawalsSection(
    api: LocalEconomyApi,
    plans: List<LeRecord>,
    withdrawals: List<LeRecord>,
    onDone: () -> Unit,
    onError: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var amounts by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var confirming by remember { mutableStateOf<Map<String, Long>>(emptyMap()) }
    var busy by remember { mutableStateOf<Set<String>>(emptySet()) }
    val attemptKeys = remember { mutableMapOf<String, String>() }
    Text(stringResource(R.string.le_withdrawals), style = MaterialTheme.typography.titleMedium)
    plans.filter { (it.amountMinor ?: 0) > 0 }.forEach { plan ->
        Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OutlinedTextField(
                value = amounts[plan.id] ?: "",
                onValueChange = { amounts = amounts + (plan.id to it) },
                label = { Text(stringResource(R.string.le_amount)) },
                singleLine = true,
                modifier = Modifier.weight(1f),
            )
            val currency = plan.currencyCode?.takeIf { it.isNotBlank() }
            val parsed = currency?.let {
                parseTipToMinor(amounts[plan.id] ?: "", it)?.takeIf { v -> v > 0 }
            }
            if (confirming[plan.id] != null && confirming[plan.id] == parsed && currency != null) {
                Button(
                    onClick = {
                        if (plan.id in busy) return@Button
                        val amount = parsed ?: return@Button
                        busy = busy + plan.id
                        val key = attemptKeys.getOrPut("wd:${plan.id}:$amount") {
                            "wd:${plan.id}:${UUID.randomUUID()}"
                        }
                        scope.launch {
                            try {
                                api.post(
                                    "/local-economy/savings-plans/${plan.id}/withdrawals",
                                    JSONObject()
                                        .put("amountMinor", amount)
                                        .put("idempotencyKey", key),
                                )
                                attemptKeys.remove("wd:${plan.id}:$amount")
                                confirming = confirming - plan.id
                                onDone()
                            } catch (_: ApiException) {
                                onError()
                            } finally {
                                busy = busy - plan.id
                            }
                        }
                    },
                    enabled = plan.id !in busy,
                    modifier = Modifier.heightIn(min = 48.dp),
                ) {
                    Text(
                        stringResource(
                            R.string.le_confirm_amount,
                            Money.format(parsed ?: 0, currency),
                        ),
                    )
                }
            } else {
                Button(
                    onClick = {
                        if (parsed == null ||
                            !LeRemainder.withdrawalRequestValid(parsed, plan.amountMinor)
                        ) {
                            onError()
                        } else {
                            confirming = confirming + (plan.id to parsed)
                        }
                    },
                    enabled = plan.id !in busy,
                    modifier = Modifier.heightIn(min = 48.dp),
                ) { Text(stringResource(R.string.le_request_withdrawal)) }
            }
        }
    }
    withdrawals.forEach { withdrawal ->
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                listOfNotNull(
                    if (withdrawal.amountMinor != null &&
                        withdrawal.currencyCode != null
                    ) {
                        Money.format(withdrawal.amountMinor, withdrawal.currencyCode)
                    } else {
                        null
                    },
                    statusLabel(withdrawal.status),
                ).joinToString(" · "),
            )
            if (withdrawal.status == "paid_pending_confirm") {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = {
                            scope.launch {
                                try {
                                    api.post(
                                        "/local-economy/savings-withdrawals/" +
                                            "${withdrawal.id}/confirm",
                                        JSONObject(),
                                    )
                                    onDone()
                                } catch (_: ApiException) {
                                    onError()
                                }
                            }
                        },
                        modifier = Modifier.heightIn(min = 48.dp),
                    ) { Text(stringResource(R.string.le_confirm_receipt)) }
                    TextButton(
                        onClick = {
                            scope.launch {
                                try {
                                    api.post(
                                        "/local-economy/savings-withdrawals/" +
                                            "${withdrawal.id}/dispute",
                                        JSONObject().put("detail", ""),
                                    )
                                    onDone()
                                } catch (_: ApiException) {
                                    onError()
                                }
                            }
                        },
                        modifier = Modifier.heightIn(min = 48.dp),
                    ) { Text(stringResource(R.string.le_dispute)) }
                }
            }
        }
    }
}

@Composable
private fun LePartnerSection(
    api: LocalEconomyApi,
    onDone: () -> Unit,
    onError: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var tick by remember { mutableIntStateOf(0) }
    val (grantsState, _) = rememberLoad(tick) { api.partnerGrants() }
    var overview by remember { mutableStateOf<JSONObject?>(null) }
    val grants = (grantsState as? LoadState.Content)?.data ?: return
    if (grants.isEmpty()) return
    Text(stringResource(R.string.le_partner_portal), style = MaterialTheme.typography.titleLarge)
    grants.forEach { grant ->
        Card(Modifier.fillMaxWidth()) {
            Column(
                Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                // Tenant identity: partner organization leads, town second.
                Text(
                    grant.operatorName ?: grant.townName,
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                )
                Text(grant.townName, style = MaterialTheme.typography.titleSmall)
                Text(grant.scope, style = MaterialTheme.typography.bodySmall)
                Button(
                    onClick = {
                        scope.launch {
                            try {
                                overview = api.partnerOverview(grant.townId)
                            } catch (_: ApiException) {
                                onError()
                            }
                        }
                    },
                    modifier = Modifier.heightIn(min = 48.dp),
                ) { Text(stringResource(R.string.le_partner_totals)) }
            }
        }
    }
    overview?.let { data ->
        val aggregates = data.optJSONObject("aggregates")
        if (aggregates != null) {
            Text(
                "${stringResource(R.string.le_partner_totals)}: " +
                    aggregates.optInt("alertAcks").toString(),
            )
        }
        val permits = data.optJSONArray("permits")
        if (permits != null && permits.length() > 0) {
            Text(stringResource(R.string.le_permits), style = MaterialTheme.typography.titleMedium)
            for (i in 0 until permits.length()) {
                val permit = permits.optJSONObject(i) ?: continue
                val permitId = permit.optString("id")
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        listOf(
                            permit.optString("offeringName"),
                            permit.optString("facilityName"),
                        ).joinToString(" · "),
                        modifier = Modifier.weight(1f),
                    )
                    Button(
                        onClick = {
                            scope.launch {
                                try {
                                    api.post(
                                        "/local-economy/partner/permits/$permitId/review",
                                        JSONObject().put("decision", "approved"),
                                    )
                                    overview = null
                                    tick++
                                    onDone()
                                } catch (_: ApiException) {
                                    onError()
                                }
                            }
                        },
                        modifier = Modifier.heightIn(min = 48.dp),
                    ) { Text(stringResource(R.string.le_approve)) }
                    TextButton(
                        onClick = {
                            scope.launch {
                                try {
                                    api.post(
                                        "/local-economy/partner/permits/$permitId/review",
                                        JSONObject().put("decision", "rejected"),
                                    )
                                    overview = null
                                    tick++
                                    onDone()
                                } catch (_: ApiException) {
                                    onError()
                                }
                            }
                        },
                        modifier = Modifier.heightIn(min = 48.dp),
                    ) { Text(stringResource(R.string.le_reject)) }
                }
            }
        }
    }
}

@Composable
private fun LeOfferingForm(
    api: LocalEconomyApi,
    offering: LeOffering,
    savingsPlans: List<LeRecord>,
    onDone: (String) -> Unit,
    onQueued: (PendingLeSubmission) -> Unit,
    onError: () -> Unit,
    onCancel: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var detail by remember(offering.offeringId) { mutableStateOf("") }
    var consent by remember(offering.offeringId) { mutableStateOf(false) }
    var applySavings by remember(offering.offeringId) { mutableStateOf(false) }
    var target by remember(offering.offeringId) { mutableStateOf("") }
    var slotId by remember(offering.offeringId) { mutableStateOf<String?>(null) }
    val submissionId = remember(offering.offeringId) { "v2:${UUID.randomUUID()}" }
    var submitting by remember(offering.offeringId) { mutableStateOf(false) }
    val successText = stringResource(R.string.le_success)
    val (slotsState, _) = rememberLoad(offering.offeringId) {
        if (offering.requiresAppointment) api.slots(offering.offeringId)
        else emptyList<LeSlot>()
    }
    val slots = (slotsState as? LoadState.Content)?.data ?: emptyList()
    val savingsPlan = savingsPlans.firstOrNull {
        it.facilityId == offering.facilityId && it.status == "active"
            && (it.amountMinor ?: 0) > 0
    }

    Card(Modifier.fillMaxWidth()) {
        Column(
            Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(offering.operatorName, fontWeight = FontWeight.Bold)
            Text(offering.facilityName, style = MaterialTheme.typography.titleSmall)
            Text(offering.name)
            when (offering.kind) {
                "elder_care_plan" -> {
                    OutlinedTextField(
                        value = detail,
                        onValueChange = { detail = it },
                        label = { Text(stringResource(R.string.le_care_needs)) },
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                "funeral_savings" -> {
                    OutlinedTextField(
                        value = target,
                        onValueChange = { target = it },
                        label = { Text(stringResource(R.string.le_savings_target)) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                in LeKinds.ticket -> {
                    OutlinedTextField(
                        value = detail,
                        onValueChange = { detail = it },
                        label = { Text(stringResource(R.string.le_detail)) },
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                else -> {
                    if (offering.requiresAppointment) {
                        Text(stringResource(R.string.le_choose_slot))
                        if (slots.isEmpty()) {
                            Text(stringResource(R.string.le_no_slots))
                        }
                        slots.forEach { slot ->
                            FilterChip(
                                selected = slotId == slot.id,
                                onClick = { slotId = slot.id },
                                label = { Text(slot.startsAt) },
                            )
                        }
                    }
                    OutlinedTextField(
                        value = detail,
                        onValueChange = { detail = it },
                        label = { Text(stringResource(R.string.le_reason)) },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    if (offering.kind in setOf("funeral_service", "cemetery_plot")
                        && savingsPlan != null
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Checkbox(applySavings, { applySavings = it })
                            Text(stringResource(R.string.le_apply_savings))
                        }
                    }
                }
            }
            if (offering.requiresConsent || offering.kind == "elder_care_plan") {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(consent, { consent = it })
                    Text(stringResource(R.string.le_consent))
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    enabled = !submitting,
                    onClick = {
                        submitting = true
                        scope.launch {
                            val key = "offline:$submissionId"
                            try {
                                when (offering.kind) {
                                    "elder_care_plan" -> api.post(
                                        "/local-economy/care-plans",
                                        JSONObject()
                                            .put("offeringId", offering.offeringId)
                                            .put("consent", consent)
                                            .put("needs", detail)
                                            .put("idempotencyKey", key),
                                    )
                                    "funeral_savings" -> api.post(
                                        "/local-economy/savings-plans",
                                        JSONObject()
                                            .put("offeringId", offering.offeringId)
                                            .put(
                                                "targetMinor",
                                                // Major-unit entry in the
                                                // offering currency (HIGH4);
                                                // unknown currency or bad
                                                // input refuses, never 0/100x.
                                                offering.currencyCode
                                                    ?.takeIf { it.isNotBlank() }
                                                    ?.let { parseTipToMinor(target, it) }
                                                    ?.takeIf { it > 0 }
                                                    ?: throw ApiException(400, null),
                                            )
                                            .put("idempotencyKey", key),
                                    )
                                    in LeKinds.ticket -> api.post(
                                        "/local-economy/tickets",
                                        JSONObject()
                                            .put("facilityId", offering.facilityId)
                                            .put("offeringId", offering.offeringId)
                                            .put("kind", "other")
                                            .put("detail", detail)
                                            .put("idempotencyKey", key),
                                    )
                                    else -> api.post(
                                        "/local-economy/appointments",
                                        JSONObject()
                                            .put("offeringId", offering.offeringId)
                                            .put("slotId", slotId ?: JSONObject.NULL)
                                            .put("consent", consent)
                                            .put("reason", detail)
                                            .put(
                                                "savingsPlanId",
                                                if (applySavings) {
                                                    savingsPlan?.id ?: JSONObject.NULL
                                                } else {
                                                    JSONObject.NULL
                                                },
                                            )
                                            .put("idempotencyKey", key),
                                    )
                                }
                                onDone(successText)
                            } catch (e: ApiException) {
                                // Offline: queue ticket/appointment intents
                                // only; plan and money intents stay honest
                                // errors instead of queued promises.
                                if (e.status == 0 && LeKinds.isOfflineQueueable(offering.kind) && !applySavings) {
                                    val isTicket = offering.kind in LeKinds.ticket
                                    val payload = if (isTicket) {
                                        JSONObject()
                                            .put("facilityId", offering.facilityId)
                                            .put("offeringId", offering.offeringId)
                                            .put("kind", "other")
                                            .put("detail", detail)
                                    } else {
                                        JSONObject()
                                            .put("offeringId", offering.offeringId)
                                            .put("slotId", slotId ?: JSONObject.NULL)
                                            .put("consent", consent)
                                            .put("reason", detail)
                                    }
                                    onQueued(
                                        PendingLeSubmission(
                                            clientSubmissionId = submissionId,
                                            kind = if (isTicket) "ticket" else "appointment",
                                            payloadJson = payload.toString(),
                                            createdAtMillis = System.currentTimeMillis(),
                                        ),
                                    )
                                } else {
                                    onError()
                                }
                            } finally {
                                submitting = false
                            }
                        }
                    },
                    modifier = Modifier.heightIn(min = 48.dp),
                ) { Text(stringResource(R.string.le_submit)) }
                TextButton(
                    onClick = onCancel,
                    modifier = Modifier.heightIn(min = 48.dp),
                ) { Text(stringResource(R.string.le_cancel)) }
            }
        }
    }
}
