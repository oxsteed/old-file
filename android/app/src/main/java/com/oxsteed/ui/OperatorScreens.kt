package com.oxsteed.ui

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.oxsteed.R
import com.oxsteed.auth.ApiException
import com.oxsteed.core.Money
import com.oxsteed.core.OperatorApi
import com.oxsteed.core.OperatorQueueStore
import com.oxsteed.core.PortalBootstrap
import com.oxsteed.core.PunchProjection
import com.oxsteed.core.RunnerAction
import com.oxsteed.core.RunnerOfflineFlow
import com.oxsteed.core.RunnerTask
import com.oxsteed.core.RunnerWorkspace
import com.oxsteed.core.SignedQueue
import com.oxsteed.core.SignedQueueState
import com.oxsteed.core.StationConsent
import com.oxsteed.core.StationSessionCreated
import com.oxsteed.core.StationSummary
import com.oxsteed.core.parseMajorToMinor
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Operator core screens (D-2880..D-2887). Tenant identity first on
 * every operator surface: tenant name, workspace label second, small
 * Powered by OxSteed footer. Only server-proven surfaces render; only
 * allowed_actions the server stamped become buttons. Offline custody
 * and punches are labeled waiting, never confirmed; station money is
 * never queued and confirms only after the consent preview.
 */

@Composable
internal fun runnerStatusLabel(task: RunnerTask): String = when (task.statusKey) {
    "queued" -> stringResource(R.string.op_status_queued)
    "assigned" -> stringResource(R.string.op_status_assigned)
    "ready" -> stringResource(R.string.status_ready)
    "picked_up" -> stringResource(R.string.status_picked_up)
    "en_route" -> stringResource(R.string.op_status_en_route)
    "completed" -> stringResource(R.string.status_completed)
    "issue" -> stringResource(R.string.op_status_issue)
    "cancelled" -> stringResource(R.string.status_cancelled)
    else -> task.status
}

@Composable
internal fun TenantHeader(tenantName: String, workspaceLabelRes: Int) {
    Column(Modifier.padding(horizontal = 20.dp, vertical = 12.dp)) {
        Text(tenantName, style = MaterialTheme.typography.headlineSmall)
        Text(
            stringResource(workspaceLabelRes),
            style = MaterialTheme.typography.titleMedium,
        )
    }
}

@Composable
internal fun PoweredByFooter() {
    Text(
        stringResource(R.string.powered_by),
        style = MaterialTheme.typography.bodySmall,
        modifier = Modifier.padding(horizontal = 20.dp, vertical = 12.dp),
    )
}

internal suspend fun syncRunnerQueue(
    api: OperatorApi,
    store: OperatorQueueStore,
    userId: String,
    restaurantId: Long,
    state: SignedQueueState,
): SignedQueueState {
    if (state.pending.isEmpty()) return state
    val device = api.registerRunnerDevice(
        restaurantId, state.deviceId, store.publicKeyJwk("runner", restaurantId, userId),
    )
    val anchored = SignedQueue.markRegistered(state, device)
    val result = api.syncRunnerQueue(restaurantId, anchored.deviceId, anchored.pending)
    val next = SignedQueue.applySyncResults(
        anchored,
        result.optJSONArray("results") ?: org.json.JSONArray(),
        result.optJSONObject("device"),
    )
    store.save("runner", restaurantId, userId, next)
    return next
}

internal suspend fun syncPunchQueue(
    api: OperatorApi,
    store: OperatorQueueStore,
    userId: String,
    businessId: Long,
    state: SignedQueueState,
): SignedQueueState {
    if (state.pending.isEmpty()) return state
    val device = api.registerPunchDevice(
        businessId, state.deviceId, store.publicKeyJwk("portal", businessId, userId),
    )
    val anchored = SignedQueue.markRegistered(state, device)
    val result = api.syncPunchQueue(businessId, anchored.deviceId, anchored.pending)
    val next = SignedQueue.applySyncResults(
        anchored,
        result.optJSONArray("results") ?: org.json.JSONArray(),
        result.optJSONObject("device"),
    )
    store.save("portal", businessId, userId, next)
    return next
}

@Composable
internal fun QueueStatusCard(
    pendingCount: Int,
    conflictCount: Int,
    syncing: Boolean,
    onSync: () -> Unit,
) {
    if (pendingCount == 0 && conflictCount == 0) return
    Card(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (pendingCount > 0) {
                Text(stringResource(R.string.op_pending_sync, pendingCount))
                Text(
                    stringResource(R.string.op_queued_note),
                    style = MaterialTheme.typography.bodySmall,
                )
                Button(
                    onClick = onSync,
                    enabled = !syncing,
                    modifier = Modifier.heightIn(min = 48.dp),
                ) { Text(stringResource(R.string.op_sync_now)) }
            }
            if (conflictCount > 0) {
                Text(
                    stringResource(R.string.op_conflicts_review, conflictCount),
                    color = MaterialTheme.colorScheme.error,
                )
            }
        }
    }
}

// ------------------------------------------------------------------ runner

@Composable
fun RunnerSection(
    api: OperatorApi,
    queueStore: OperatorQueueStore,
    userId: String,
    online: Boolean,
) {
    val scope = rememberCoroutineScope()
    var tick by remember { mutableIntStateOf(0) }
    val (inboxState, reload) = rememberLoad(tick) { api.inbox() }
    var selectedRestaurant by remember { mutableStateOf<Long?>(null) }
    var queueStates by remember { mutableStateOf<Map<Long, SignedQueueState>>(emptyMap()) }
    var message by remember { mutableStateOf<String?>(null) }
    var syncing by remember { mutableStateOf(false) }
    val actionFailed = stringResource(R.string.op_action_failed)
    val queuedNote = stringResource(R.string.op_queued_note)

    val inbox = (inboxState as? LoadState.Content)?.data
    LaunchedEffect(inbox?.workspaces) {
        val workspaces = inbox?.workspaces ?: return@LaunchedEffect
        if (selectedRestaurant == null) {
            selectedRestaurant = workspaces.firstOrNull { it.isSelected }?.restaurantId
                ?: workspaces.firstOrNull()?.restaurantId
        }
        queueStates = workspaces.associate { workspace ->
            workspace.restaurantId to queueStore.load("runner", workspace.restaurantId, userId)
        }
    }
    // Reconnect sync: queued custody replays in chain order, server decides.
    LaunchedEffect(online, queueStates.values.sumOf { it.pending.size }) {
        if (!online || syncing) return@LaunchedEffect
        val dirty = queueStates.filterValues { it.pending.isNotEmpty() }
        if (dirty.isEmpty()) return@LaunchedEffect
        syncing = true
        try {
            val updated = queueStates.toMutableMap()
            for ((restaurantId, state) in dirty) {
                runCatching {
                    updated[restaurantId] =
                        syncRunnerQueue(api, queueStore, userId, restaurantId, state)
                }
            }
            queueStates = updated
            tick++
        } finally {
            syncing = false
        }
    }

    fun queueCustody(task: RunnerTask, action: String, payload: JSONObject) {
        val current = queueStates[task.restaurantId]
            ?: queueStore.load("runner", task.restaurantId, userId)
        val (next, _) = SignedQueue.queueEvent(
            current,
            JSONObject()
                .put("restaurant_id", task.restaurantId)
                .put("task_id", task.id),
            action,
            payload,
            queueStore.signer("runner", task.restaurantId, userId),
        )
        queueStore.save("runner", task.restaurantId, userId, next)
        queueStates = queueStates + (task.restaurantId to next)
        message = queuedNote
    }

    Column(Modifier.fillMaxSize()) {
        when (val state = inboxState) {
            LoadState.Loading -> SkeletonRows()
            is LoadState.Failed -> LoadFailed(state.offline, reload)
            is LoadState.Content -> {
                val data = state.data
                if (data.workspaces.isEmpty()) {
                    EmptyState(R.string.op_no_runner_workspace)
                    return@Column
                }
                val selected = data.workspaces.firstOrNull {
                    it.restaurantId == selectedRestaurant
                } ?: data.workspaces.first()
                TenantHeader(selected.restaurantName, R.string.op_runner_workspace)
                if (data.workspaces.size > 1) {
                    Row(
                        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())
                            .padding(horizontal = 20.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        data.workspaces.forEach { workspace ->
                            FilterChip(
                                selected = workspace.restaurantId == selected.restaurantId,
                                onClick = { selectedRestaurant = workspace.restaurantId },
                                label = { Text(workspace.restaurantName) },
                            )
                        }
                    }
                }
                PresenceRow(api, selected.restaurantId, online)
                val queue = queueStates[selected.restaurantId]
                QueueStatusCard(
                    pendingCount = queue?.pending?.size ?: 0,
                    conflictCount = queue?.conflicts?.size ?: 0,
                    syncing = syncing,
                    onSync = {
                        val current = queue ?: return@QueueStatusCard
                        scope.launch {
                            syncing = true
                            try {
                                val next = syncRunnerQueue(
                                    api, queueStore, userId, selected.restaurantId, current,
                                )
                                queueStates = queueStates + (selected.restaurantId to next)
                                tick++
                            } catch (_: Exception) {
                                message = actionFailed
                            } finally {
                                syncing = false
                            }
                        }
                    },
                )
                message?.let {
                    Text(
                        it,
                        modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                val offers = data.offers.filter { it.restaurantId == selected.restaurantId }
                val assignments = data.assignments
                    .filter { it.restaurantId == selected.restaurantId }
                LazyColumn(Modifier.fillMaxSize()) {
                    item {
                        Text(
                            stringResource(R.string.op_offers),
                            style = MaterialTheme.typography.titleLarge,
                            modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
                        )
                    }
                    if (offers.isEmpty()) {
                        item { EmptyState(R.string.op_no_offers) }
                    }
                    items(offers, key = { "offer-${it.id}" }) { task ->
                        OfferCard(task, online) { claim, reason ->
                            scope.launch {
                                try {
                                    if (claim) api.claim(task) else api.decline(task, reason)
                                    message = null
                                    tick++
                                } catch (_: Exception) {
                                    message = actionFailed
                                }
                            }
                        }
                    }
                    item {
                        Text(
                            stringResource(R.string.op_my_deliveries),
                            style = MaterialTheme.typography.titleLarge,
                            modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
                        )
                    }
                    if (assignments.isEmpty()) {
                        item { EmptyState(R.string.op_no_deliveries) }
                    }
                    items(assignments, key = { "task-${it.id}" }) { task ->
                        AssignmentCard(
                            task = task,
                            pendingStatus = queue?.let {
                                RunnerOfflineFlow.pendingStatusFor(it.pending, task.id)
                            },
                            online = online,
                            onStatus = { toStatus ->
                                if (!online && RunnerOfflineFlow.canQueueStatus(toStatus)) {
                                    queueCustody(
                                        task, "status",
                                        JSONObject().put("to_status", toStatus),
                                    )
                                } else {
                                    scope.launch {
                                        try {
                                            api.setStatus(task, toStatus)
                                            message = null
                                            tick++
                                        } catch (e: ApiException) {
                                            if (e.status == 0 &&
                                                RunnerOfflineFlow.canQueueStatus(toStatus)
                                            ) {
                                                queueCustody(
                                                    task, "status",
                                                    JSONObject().put("to_status", toStatus),
                                                )
                                            } else {
                                                message = e.serverMessage ?: actionFailed
                                            }
                                        } catch (_: Exception) {
                                            message = actionFailed
                                        }
                                    }
                                }
                            },
                            onProof = { method, note, recipient, code ->
                                if (!online && RunnerOfflineFlow.canQueueProof(method)) {
                                    queueCustody(
                                        task, "proof",
                                        JSONObject().put("method", method).put("note", note)
                                            .apply {
                                                if (recipient.isNotBlank()) {
                                                    put("recipient_name", recipient)
                                                }
                                            },
                                    )
                                    true
                                } else {
                                    scope.launch {
                                        try {
                                            api.logProof(task, method, note, recipient, code)
                                            message = null
                                            tick++
                                        } catch (e: ApiException) {
                                            if (e.status == 0 &&
                                                RunnerOfflineFlow.canQueueProof(method)
                                            ) {
                                                queueCustody(
                                                    task, "proof",
                                                    JSONObject().put("method", method)
                                                        .put("note", note)
                                                        .apply {
                                                            if (recipient.isNotBlank()) {
                                                                put("recipient_name", recipient)
                                                            }
                                                        },
                                                )
                                            } else {
                                                message = e.serverMessage ?: actionFailed
                                            }
                                        } catch (_: Exception) {
                                            message = actionFailed
                                        }
                                    }
                                    true
                                }
                            },
                            onIssue = { note ->
                                if (!online) {
                                    queueCustody(
                                        task, "issue",
                                        JSONObject().put("note", note),
                                    )
                                } else {
                                    scope.launch {
                                        try {
                                            api.reportIssue(task, note)
                                            message = null
                                            tick++
                                        } catch (e: ApiException) {
                                            if (e.status == 0) {
                                                queueCustody(
                                                    task, "issue",
                                                    JSONObject().put("note", note),
                                                )
                                            } else {
                                                message = e.serverMessage ?: actionFailed
                                            }
                                        } catch (_: Exception) {
                                            message = actionFailed
                                        }
                                    }
                                }
                            },
                        )
                    }
                    item { LedgerCard(api, selected.restaurantId, tick) }
                    item { PoweredByFooter() }
                }
            }
        }
    }
}

@Composable
private fun PresenceRow(api: OperatorApi, restaurantId: Long, online: Boolean) {
    val scope = rememberCoroutineScope()
    var isOnline by remember(restaurantId) { mutableStateOf<Boolean?>(null) }
    var failed by remember(restaurantId) { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            stringResource(
                when (isOnline) {
                    true -> R.string.op_presence_online
                    false -> R.string.op_presence_offline
                    null -> R.string.op_presence_unknown
                }
            ),
            modifier = Modifier.weight(1f),
        )
        Switch(
            checked = isOnline == true,
            enabled = online,
            onCheckedChange = { wanted ->
                scope.launch {
                    try {
                        api.setPresence(restaurantId, wanted)
                        isOnline = wanted
                        failed = false
                    } catch (_: Exception) {
                        failed = true
                    }
                }
            },
        )
    }
    if (failed) {
        Text(
            stringResource(R.string.op_action_failed),
            color = MaterialTheme.colorScheme.error,
            modifier = Modifier.padding(horizontal = 20.dp),
            style = MaterialTheme.typography.bodySmall,
        )
    }
}

@Composable
private fun TaskMoneyLines(task: RunnerTask) {
    val payout = task.payoutCents ?: (task.deliveryFeeCents + task.tipCents)
    if (payout > 0) {
        Text(
            stringResource(
                R.string.op_payout_line,
                Money.format(payout, task.currencyCode),
                Money.format(task.deliveryFeeCents, task.currencyCode),
                Money.format(task.tipCents, task.currencyCode),
            ),
            style = MaterialTheme.typography.bodySmall,
        )
    }
    if (task.cashCollectionRequired) {
        Text(
            stringResource(
                R.string.op_cash_to_collect,
                Money.format(task.cashDueCents, task.currencyCode),
            ),
            fontWeight = FontWeight.Bold,
        )
    }
    task.itemCount?.let { count ->
        Text(
            stringResource(R.string.op_items_count, count),
            style = MaterialTheme.typography.bodySmall,
        )
    }
}

@Composable
private fun OfferCard(task: RunnerTask, online: Boolean, onDecide: (Boolean, String) -> Unit) {
    var reason by remember(task.id) { mutableStateOf("") }
    var showDecline by remember(task.id) { mutableStateOf(false) }
    Card(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                task.deliveryArea ?: task.storeName ?: runnerStatusLabel(task),
                style = MaterialTheme.typography.titleMedium,
            )
            Text(runnerStatusLabel(task), style = MaterialTheme.typography.bodySmall)
            TaskMoneyLines(task)
            task.offerExpiresAt?.let {
                Text(
                    stringResource(R.string.op_offer_expires, it.take(16).replace('T', ' ')),
                    style = MaterialTheme.typography.bodySmall,
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = { onDecide(true, "") },
                    enabled = online,
                    modifier = Modifier.heightIn(min = 48.dp),
                ) { Text(stringResource(R.string.op_claim)) }
                OutlinedButton(
                    onClick = { showDecline = !showDecline },
                    enabled = online,
                    modifier = Modifier.heightIn(min = 48.dp),
                ) { Text(stringResource(R.string.op_decline)) }
            }
            if (!online) {
                Text(
                    stringResource(R.string.offline_banner),
                    style = MaterialTheme.typography.bodySmall,
                )
            }
            if (showDecline) {
                OutlinedTextField(
                    value = reason,
                    onValueChange = { reason = it },
                    label = { Text(stringResource(R.string.decline_reason)) },
                    modifier = Modifier.fillMaxWidth(),
                )
                Button(
                    onClick = { onDecide(false, reason) },
                    enabled = online,
                    modifier = Modifier.heightIn(min = 48.dp),
                ) { Text(stringResource(R.string.op_decline)) }
            }
        }
    }
}

@Composable
private fun AssignmentCard(
    task: RunnerTask,
    pendingStatus: String?,
    online: Boolean,
    onStatus: (String) -> Unit,
    onProof: (String, String, String, String) -> Boolean,
    onIssue: (String) -> Unit,
) {
    var showProof by remember(task.id) { mutableStateOf(false) }
    var showIssue by remember(task.id) { mutableStateOf(false) }
    Card(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                task.customerName ?: task.orderReference ?: runnerStatusLabel(task),
                style = MaterialTheme.typography.titleMedium,
            )
            Text(
                stringResource(R.string.op_server_status, runnerStatusLabel(task)),
                style = MaterialTheme.typography.bodySmall,
            )
            pendingStatus?.let { pending ->
                Text(
                    stringResource(R.string.op_waiting_status, pending),
                    color = MaterialTheme.colorScheme.primary,
                    style = MaterialTheme.typography.bodySmall,
                )
            }
            task.deliveryAddress?.let { Text(it) }
            task.deliveryInstructions?.let {
                Text(it, style = MaterialTheme.typography.bodySmall)
            }
            task.itemsSummary?.let {
                Text(it, style = MaterialTheme.typography.bodySmall)
            }
            TaskMoneyLines(task)
            task.paymentStatus?.let { paymentLabel(it)?.let { label -> Text(label) } }
            if (task.requiresProof) {
                Text(
                    stringResource(R.string.op_proof_required),
                    style = MaterialTheme.typography.bodySmall,
                )
            }
            // Only the transitions the server stamped for this actor.
            task.allowedActions.forEach { action ->
                when (action.action) {
                    "mark_ready", "mark_picked_up", "start_delivery",
                    "mark_delivered", "recover" -> {
                        val toStatus = action.toStatus ?: return@forEach
                        Button(
                            onClick = { onStatus(toStatus) },
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                        ) { Text(actionLabel(action)) }
                    }
                    "log_proof" -> OutlinedButton(
                        onClick = { showProof = !showProof },
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                    ) { Text(stringResource(R.string.op_log_proof)) }
                    "report_issue" -> OutlinedButton(
                        onClick = { showIssue = !showIssue },
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                    ) { Text(stringResource(R.string.op_report_issue)) }
                    else -> Unit // manager, money and location actions live elsewhere
                }
            }
            if (task.status == "En route" && !showProof) {
                OutlinedButton(
                    onClick = { showProof = true },
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                ) { Text(stringResource(R.string.op_log_proof)) }
            }
            if (showProof) {
                ProofForm(online) { method, note, recipient, code ->
                    if (onProof(method, note, recipient, code)) showProof = false
                }
            }
            if (showIssue) {
                IssueForm { note ->
                    onIssue(note)
                    showIssue = false
                }
            }
        }
    }
}

@Composable
private fun actionLabel(action: RunnerAction): String = when (action.action) {
    "mark_ready" -> stringResource(R.string.mark_ready)
    "mark_picked_up" -> stringResource(R.string.op_mark_picked_up)
    "start_delivery" -> stringResource(R.string.op_start_delivery)
    "mark_delivered" -> stringResource(R.string.op_mark_delivered)
    "recover" -> stringResource(R.string.op_recover_to, action.toStatus ?: "")
    else -> action.action
}

@Composable
private fun ProofForm(
    online: Boolean,
    onSubmit: (String, String, String, String) -> Unit,
) {
    var method by remember { mutableStateOf("customer_name") }
    var note by remember { mutableStateOf("") }
    var recipient by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    val methods = if (online) {
        listOf("customer_code") + RunnerOfflineFlow.PROOF_METHODS
    } else {
        RunnerOfflineFlow.PROOF_METHODS
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(stringResource(R.string.op_proof_method), style = MaterialTheme.typography.titleSmall)
        Row(
            Modifier.horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            methods.forEach { candidate ->
                FilterChip(
                    selected = method == candidate,
                    onClick = { method = candidate },
                    label = { Text(proofMethodLabel(candidate)) },
                )
            }
        }
        if (method == "customer_code") {
            OutlinedTextField(
                value = code,
                onValueChange = { code = it },
                label = { Text(stringResource(R.string.op_customer_code)) },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = Modifier.fillMaxWidth(),
            )
        }
        OutlinedTextField(
            value = recipient,
            onValueChange = { recipient = it },
            label = { Text(stringResource(R.string.op_recipient_name)) },
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = note,
            onValueChange = { note = it },
            label = { Text(stringResource(R.string.op_proof_note)) },
            modifier = Modifier.fillMaxWidth(),
        )
        Button(
            onClick = { onSubmit(method, note, recipient, code) },
            enabled = note.isNotBlank() && (method != "customer_code" || code.isNotBlank()),
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
        ) { Text(stringResource(R.string.op_send_proof)) }
    }
}

@Composable
private fun proofMethodLabel(method: String): String = when (method) {
    "customer_code" -> stringResource(R.string.op_proof_customer_code)
    "customer_name" -> stringResource(R.string.op_proof_customer_name)
    "photo" -> stringResource(R.string.op_proof_photo)
    "signature" -> stringResource(R.string.op_proof_signature)
    "delivery" -> stringResource(R.string.op_proof_delivery)
    else -> stringResource(R.string.op_proof_note_method)
}

@Composable
private fun IssueForm(onSubmit: (String) -> Unit) {
    var note by remember { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(
            value = note,
            onValueChange = { note = it },
            label = { Text(stringResource(R.string.op_issue_note)) },
            modifier = Modifier.fillMaxWidth(),
        )
        Button(
            onClick = { onSubmit(note) },
            enabled = note.isNotBlank(),
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
        ) { Text(stringResource(R.string.op_send_issue)) }
    }
}

@Composable
private fun LedgerCard(api: OperatorApi, restaurantId: Long, tick: Int) {
    val (state, _) = rememberLoad(restaurantId to tick) { api.ledger(restaurantId) }
    val balances = (state as? LoadState.Content)?.data ?: return
    if (balances.isEmpty()) return
    Card(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(stringResource(R.string.op_ledger), style = MaterialTheme.typography.titleMedium)
            balances.forEach { balance ->
                Text(
                    stringResource(
                        R.string.op_ledger_line,
                        Money.format(balance.cashOwedCents, balance.currencyCode),
                        Money.format(balance.pendingEarningsCents, balance.currencyCode),
                        Money.format(balance.paidCents, balance.currencyCode),
                    ),
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
    }
}

// ---------------------------------------------------------------- dispatch

@Composable
fun DispatchSection(api: OperatorApi, workspaces: List<RunnerWorkspace>) {
    if (workspaces.isEmpty()) {
        EmptyState(R.string.op_no_runner_workspace)
        return
    }
    var selectedId by remember(workspaces) {
        mutableStateOf(
            workspaces.firstOrNull { it.isSelected }?.restaurantId
                ?: workspaces.first().restaurantId
        )
    }
    val selected = workspaces.firstOrNull { it.restaurantId == selectedId } ?: workspaces.first()
    var tick by remember { mutableIntStateOf(0) }
    val (boardState, reload) = rememberLoad(selected.restaurantId to tick) {
        api.dispatchBoard(selected.restaurantId)
    }
    val scope = rememberCoroutineScope()
    var message by remember { mutableStateOf<String?>(null) }
    val actionFailed = stringResource(R.string.op_action_failed)

    Column(Modifier.fillMaxSize()) {
        TenantHeader(selected.restaurantName, R.string.op_dispatch_board)
        if (workspaces.size > 1) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())
                    .padding(horizontal = 20.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                workspaces.forEach { workspace ->
                    FilterChip(
                        selected = workspace.restaurantId == selected.restaurantId,
                        onClick = { selectedId = workspace.restaurantId },
                        label = { Text(workspace.restaurantName) },
                    )
                }
            }
        }
        message?.let {
            Text(it, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp))
        }
        when (val state = boardState) {
            LoadState.Loading -> SkeletonRows()
            is LoadState.Failed -> LoadFailed(state.offline, reload)
            is LoadState.Content -> {
                val board = state.data
                if (board == null) {
                    // Server proved this account does not manage dispatch:
                    // the board stays unseen, no dead controls.
                    EmptyState(R.string.op_no_dispatch)
                    return@Column
                }
                LazyColumn(Modifier.fillMaxSize()) {
                    if (board.exceptionCount > 0) {
                        item {
                            Text(
                                stringResource(R.string.op_exceptions, board.exceptionCount),
                                color = MaterialTheme.colorScheme.error,
                                modifier = Modifier.padding(horizontal = 20.dp, vertical = 6.dp),
                            )
                        }
                    }
                    item {
                        Text(
                            stringResource(R.string.op_roster),
                            style = MaterialTheme.typography.titleLarge,
                            modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
                        )
                    }
                    items(board.roster, key = { "roster-${it.userId}" }) { entry ->
                        Card(
                            Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 4.dp)
                        ) {
                            Column(
                                Modifier.padding(14.dp),
                                verticalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                Text(
                                    entry.displayName ?: entry.userId,
                                    style = MaterialTheme.typography.titleSmall,
                                )
                                Text(
                                    stringResource(
                                        if (entry.canTakeWork) {
                                            R.string.op_can_take_work
                                        } else {
                                            R.string.op_cannot_take_work
                                        }
                                    ),
                                    style = MaterialTheme.typography.bodySmall,
                                )
                                Text(
                                    stringResource(
                                        R.string.op_roster_line,
                                        entry.activeCustody,
                                    ),
                                    style = MaterialTheme.typography.bodySmall,
                                )
                            }
                        }
                    }
                    item {
                        Text(
                            stringResource(R.string.op_dispatch_tasks),
                            style = MaterialTheme.typography.titleLarge,
                            modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
                        )
                    }
                    if (board.tasks.isEmpty()) {
                        item { EmptyState(R.string.op_no_dispatch_tasks) }
                    }
                    items(board.tasks, key = { "dispatch-${it.id}" }) { task ->
                        DispatchTaskCard(
                            task = task,
                            roster = board.roster,
                            onAssign = { userId ->
                                scope.launch {
                                    try {
                                        api.assign(selected.restaurantId, task.id, userId)
                                        message = null
                                        tick++
                                    } catch (e: ApiException) {
                                        message = e.serverMessage ?: actionFailed
                                    } catch (_: Exception) {
                                        message = actionFailed
                                    }
                                }
                            },
                            onCancel = {
                                scope.launch {
                                    try {
                                        api.setStatus(task, "Cancelled")
                                        message = null
                                        tick++
                                    } catch (e: ApiException) {
                                        message = e.serverMessage ?: actionFailed
                                    } catch (_: Exception) {
                                        message = actionFailed
                                    }
                                }
                            },
                        )
                    }
                    item { PoweredByFooter() }
                }
            }
        }
    }
}

@Composable
private fun DispatchTaskCard(
    task: RunnerTask,
    roster: List<com.oxsteed.core.DispatchRosterEntry>,
    onAssign: (String?) -> Unit,
    onCancel: () -> Unit,
) {
    var showAssign by remember(task.id) { mutableStateOf(false) }
    val actions = task.allowedActions.map { it.action }.toSet()
    Card(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                task.customerName ?: task.orderReference ?: runnerStatusLabel(task),
                style = MaterialTheme.typography.titleMedium,
            )
            Text(runnerStatusLabel(task), style = MaterialTheme.typography.bodySmall)
            task.deliveryArea?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
            TaskMoneyLines(task)
            Text(
                if (task.assignedTo == null) {
                    stringResource(R.string.op_unassigned)
                } else {
                    stringResource(
                        R.string.op_assigned_to,
                        roster.firstOrNull { it.userId == task.assignedTo }?.displayName
                            ?: task.assignedTo,
                    )
                },
                style = MaterialTheme.typography.bodySmall,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if ("assign" in actions || "reassign" in actions) {
                    Button(
                        onClick = { showAssign = !showAssign },
                        modifier = Modifier.heightIn(min = 48.dp),
                    ) {
                        Text(
                            stringResource(
                                if ("assign" in actions) R.string.op_assign
                                else R.string.op_reassign
                            )
                        )
                    }
                }
                if ("unassign" in actions) {
                    OutlinedButton(
                        onClick = { onAssign(null) },
                        modifier = Modifier.heightIn(min = 48.dp),
                    ) { Text(stringResource(R.string.op_unassign)) }
                }
                if ("cancel" in actions) {
                    OutlinedButton(
                        onClick = onCancel,
                        modifier = Modifier.heightIn(min = 48.dp),
                    ) { Text(stringResource(R.string.mark_cancelled)) }
                }
            }
            if (showAssign) {
                // Only people the server proved can take runner work.
                roster.filter { it.canTakeWork && it.userId != task.assignedTo }
                    .forEach { entry ->
                        OutlinedButton(
                            onClick = {
                                showAssign = false
                                onAssign(entry.userId)
                            },
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                        ) {
                            Text(
                                stringResource(
                                    R.string.op_assign_to,
                                    entry.displayName ?: entry.userId,
                                )
                            )
                        }
                    }
            }
        }
    }
}

// ------------------------------------------------------------------ portal

@Composable
fun PortalSection(
    api: OperatorApi,
    queueStore: OperatorQueueStore,
    userId: String,
    online: Boolean,
    workspaces: List<RunnerWorkspace>,
) {
    if (workspaces.isEmpty()) {
        EmptyState(R.string.op_no_portal)
        return
    }
    var selectedId by remember(workspaces) {
        mutableStateOf(
            workspaces.firstOrNull { it.isSelected }?.restaurantId
                ?: workspaces.first().restaurantId
        )
    }
    val (bootstrapState, reloadBootstrap) = rememberLoad(selectedId) {
        api.portalBootstrap(selectedId)
    }
    Column(Modifier.fillMaxSize()) {
        if (workspaces.size > 1) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())
                    .padding(horizontal = 20.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                workspaces.forEach { workspace ->
                    FilterChip(
                        selected = workspace.restaurantId == selectedId,
                        onClick = { selectedId = workspace.restaurantId },
                        label = { Text(workspace.restaurantName) },
                    )
                }
            }
        }
        when (val state = bootstrapState) {
            LoadState.Loading -> SkeletonRows()
            is LoadState.Failed -> LoadFailed(state.offline, reloadBootstrap)
            is LoadState.Content -> PortalBody(
                api, queueStore, userId, online, state.data,
            )
        }
    }
}

@Composable
private fun PortalBody(
    api: OperatorApi,
    queueStore: OperatorQueueStore,
    userId: String,
    online: Boolean,
    bootstrap: PortalBootstrap,
) {
    val scope = rememberCoroutineScope()
    var tick by remember(bootstrap.restaurantId) { mutableIntStateOf(0) }
    var locationId by remember(bootstrap.restaurantId) {
        mutableStateOf(
            bootstrap.locations.firstOrNull { it.isPrimary }?.id
                ?: bootstrap.locations.firstOrNull()?.id
        )
    }
    val location = bootstrap.locations.firstOrNull { it.id == locationId }
    var staffPin by remember(bootstrap.restaurantId) { mutableStateOf("") }
    var message by remember(bootstrap.restaurantId) { mutableStateOf<String?>(null) }
    var syncing by remember(bootstrap.restaurantId) { mutableStateOf(false) }
    var queueState by remember(bootstrap.businessId, userId) {
        mutableStateOf(queueStore.load("portal", bootstrap.businessId, userId))
    }
    val actionFailed = stringResource(R.string.op_action_failed)
    val queuedNote = stringResource(R.string.op_queued_note)

    val (entriesState, _) = rememberLoad(bootstrap.businessId to tick) {
        api.timeEntries(bootstrap.businessId)
    }
    val open = (entriesState as? LoadState.Content)?.data?.open
    val projection = PunchProjection.fromPending(queueState.pending)
    val clockedIn = open != null || projection.clockedIn
    val onBreak = (open?.onBreak == true) || projection.onBreak

    LaunchedEffect(online, queueState.pending.size) {
        if (!online || syncing || queueState.pending.isEmpty()) return@LaunchedEffect
        syncing = true
        try {
            queueState = syncPunchQueue(
                api, queueStore, userId, bootstrap.businessId, queueState,
            )
            tick++
        } catch (_: Exception) {
            // Queue stays intact for the next reconnect; never dropped.
        } finally {
            syncing = false
        }
    }

    fun queuePunch(action: String, payload: JSONObject) {
        val (next, _) = SignedQueue.queueEvent(
            queueState,
            JSONObject().put("business_id", bootstrap.businessId),
            action,
            payload,
            queueStore.signer("portal", bootstrap.businessId, userId),
        )
        queueStore.save("portal", bootstrap.businessId, userId, next)
        queueState = next
        staffPin = ""
        message = queuedNote
    }

    fun punch(action: String, onlineCall: suspend () -> Unit, payload: JSONObject) {
        if (!online) {
            queuePunch(action, payload)
            return
        }
        scope.launch {
            try {
                onlineCall()
                staffPin = ""
                message = null
                tick++
            } catch (e: ApiException) {
                if (e.status == 0) {
                    queuePunch(action, payload)
                } else {
                    message = e.serverMessage ?: actionFailed
                }
            } catch (_: Exception) {
                message = actionFailed
            }
        }
    }

    LazyColumn(Modifier.fillMaxSize()) {
        item {
            TenantHeader(bootstrap.tenantName, R.string.employee_portal)
            Text(
                stringResource(R.string.op_employed_by, bootstrap.tenantName),
                modifier = Modifier.padding(horizontal = 20.dp),
                style = MaterialTheme.typography.bodyMedium,
            )
            bootstrap.employeeName?.let { name ->
                Text(
                    name,
                    modifier = Modifier.padding(horizontal = 20.dp),
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
        item {
            QueueStatusCard(
                pendingCount = queueState.pending.size,
                conflictCount = queueState.conflicts.size,
                syncing = syncing,
                onSync = {
                    scope.launch {
                        syncing = true
                        try {
                            queueState = syncPunchQueue(
                                api, queueStore, userId, bootstrap.businessId, queueState,
                            )
                            tick++
                        } catch (_: Exception) {
                            message = actionFailed
                        } finally {
                            syncing = false
                        }
                    }
                },
            )
        }
        item {
            Card(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp)) {
                Column(
                    Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        stringResource(R.string.op_time_clock),
                        style = MaterialTheme.typography.titleMedium,
                    )
                    when (val state = entriesState) {
                        LoadState.Loading -> Text(stringResource(R.string.op_checking_clock))
                        is LoadState.Failed -> Text(
                            stringResource(
                                if (state.offline) R.string.offline_error
                                else R.string.op_clock_load_failed
                            ),
                            color = MaterialTheme.colorScheme.error,
                        )
                        is LoadState.Content -> Text(
                            when {
                                onBreak -> stringResource(R.string.op_on_break)
                                open != null -> stringResource(
                                    R.string.op_clocked_in_since,
                                    (open.clockInAt ?: "").take(16).replace('T', ' '),
                                )
                                projection.clockedIn -> stringResource(
                                    R.string.op_clocked_in_queued,
                                    (projection.since ?: "").take(16).replace('T', ' '),
                                )
                                else -> stringResource(R.string.op_clocked_out)
                            }
                        )
                    }
                    if (bootstrap.locations.size > 1) {
                        Text(
                            stringResource(R.string.op_choose_store),
                            style = MaterialTheme.typography.bodySmall,
                        )
                        Row(
                            Modifier.horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            bootstrap.locations.forEach { candidate ->
                                FilterChip(
                                    selected = candidate.id == locationId,
                                    onClick = { locationId = candidate.id },
                                    label = { Text(candidate.name) },
                                )
                            }
                        }
                    } else {
                        location?.let {
                            Text(
                                stringResource(R.string.op_store_line, it.name),
                                style = MaterialTheme.typography.bodySmall,
                            )
                        }
                    }
                    if (!clockedIn && location?.pinRequired == true) {
                        Text(
                            stringResource(R.string.op_pin_required_note),
                            style = MaterialTheme.typography.bodySmall,
                        )
                        OutlinedTextField(
                            value = staffPin,
                            onValueChange = { staffPin = it },
                            label = { Text(stringResource(R.string.op_staff_pin)) },
                            visualTransformation = PasswordVisualTransformation(),
                            keyboardOptions = KeyboardOptions(
                                keyboardType = KeyboardType.NumberPassword,
                            ),
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                    if (!clockedIn && location?.locationRequired == true) {
                        Text(
                            stringResource(R.string.op_location_required_note),
                            style = MaterialTheme.typography.bodySmall,
                        )
                    }
                    message?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                    if (!clockedIn) {
                        Button(
                            onClick = {
                                punch(
                                    "clock_in",
                                    {
                                        api.clockIn(
                                            bootstrap.businessId,
                                            bootstrap.restaurantId,
                                            locationId,
                                            staffPin,
                                        )
                                    },
                                    JSONObject().apply {
                                        if (locationId != null) put("location_id", locationId)
                                    },
                                )
                            },
                            enabled = !online || location?.pinRequired != true ||
                                staffPin.isNotBlank(),
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                        ) { Text(stringResource(R.string.op_clock_in)) }
                    } else {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(
                                onClick = {
                                    val entryId = open?.id
                                    val action =
                                        if (onBreak) "break_end" else "break_start"
                                    if (entryId == null) {
                                        // No server punch yet: queue behind
                                        // the queued clock-in so chain order
                                        // stays the apply order.
                                        queuePunch(action, JSONObject())
                                    } else {
                                        punch(
                                            action,
                                            {
                                                api.punchBreak(
                                                    bootstrap.businessId, entryId, !onBreak,
                                                )
                                            },
                                            JSONObject().put("entry_id", entryId),
                                        )
                                    }
                                },
                                modifier = Modifier.heightIn(min = 48.dp),
                            ) {
                                Text(
                                    stringResource(
                                        if (onBreak) R.string.op_end_break
                                        else R.string.op_start_break
                                    )
                                )
                            }
                            Button(
                                onClick = {
                                    val entryId = open?.id
                                    if (entryId == null) {
                                        queuePunch("clock_out", JSONObject())
                                    } else {
                                        punch(
                                            "clock_out",
                                            { api.clockOut(bootstrap.businessId, entryId) },
                                            JSONObject().put("entry_id", entryId),
                                        )
                                    }
                                },
                                modifier = Modifier.heightIn(min = 48.dp),
                            ) { Text(stringResource(R.string.op_clock_out)) }
                        }
                    }
                }
            }
        }
        item { ScheduleCard(api, bootstrap.restaurantId, tick) { tick++ } }
        item { PayCard(api, bootstrap.restaurantId, bootstrap.currencyCode, tick) }
        item { RecentTimeCard(entriesState) }
        item { PoweredByFooter() }
    }
}

@Composable
private fun ScheduleCard(
    api: OperatorApi,
    restaurantId: Long,
    tick: Int,
    onChanged: () -> Unit,
) {
    val (state, reload) = rememberLoad(restaurantId to tick) { api.schedule(restaurantId) }
    val scope = rememberCoroutineScope()
    Card(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                stringResource(R.string.op_my_schedule),
                style = MaterialTheme.typography.titleMedium,
            )
            when (val current = state) {
                LoadState.Loading -> Text(stringResource(R.string.op_checking_clock))
                is LoadState.Failed -> LoadFailed(current.offline, reload)
                is LoadState.Content -> {
                    if (current.data.isEmpty()) {
                        Text(stringResource(R.string.op_no_shifts))
                    }
                    current.data.take(14).forEach { shift ->
                        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(
                                listOfNotNull(
                                    shift.shiftDate,
                                    listOfNotNull(shift.startTime, shift.endTime)
                                        .joinToString(" - ").ifBlank { null },
                                    shift.roleLabel,
                                    shift.locationName,
                                ).joinToString(" · "),
                                style = MaterialTheme.typography.bodyMedium,
                            )
                            if (shift.changedAfterPublish) {
                                Text(
                                    stringResource(R.string.op_changed_shift),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.primary,
                                )
                            }
                            if (shift.needsAcknowledgement) {
                                OutlinedButton(
                                    onClick = {
                                        scope.launch {
                                            runCatching {
                                                api.acknowledgeShift(restaurantId, shift.id)
                                            }.onSuccess { onChanged() }
                                        }
                                    },
                                    modifier = Modifier.heightIn(min = 48.dp),
                                ) { Text(stringResource(R.string.op_acknowledge)) }
                            } else {
                                Text(
                                    stringResource(R.string.op_acknowledged),
                                    style = MaterialTheme.typography.bodySmall,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun PayCard(
    api: OperatorApi,
    restaurantId: Long,
    fallbackCurrency: String?,
    tick: Int,
) {
    val (payState, _) = rememberLoad(restaurantId to tick) { api.payEstimate(restaurantId) }
    val (tipsState, _) = rememberLoad(restaurantId to tick) { api.tips(restaurantId) }
    val (stubsState, _) = rememberLoad(restaurantId to tick) { api.payStubs(restaurantId) }
    Card(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(stringResource(R.string.op_my_pay), style = MaterialTheme.typography.titleMedium)
            when (val current = payState) {
                LoadState.Loading -> Text(stringResource(R.string.op_checking_clock))
                is LoadState.Failed -> Text(
                    stringResource(R.string.load_failed),
                    color = MaterialTheme.colorScheme.error,
                )
                is LoadState.Content -> {
                    val pay = current.data
                    val currency = pay.currencyCode ?: fallbackCurrency
                    if (pay.totalPayCents == null || currency == null) {
                        Text(stringResource(R.string.op_no_pay_yet))
                    } else {
                        Text(
                            stringResource(
                                R.string.op_total_pay,
                                Money.format(pay.totalPayCents, currency),
                            ),
                            style = MaterialTheme.typography.titleLarge,
                        )
                        pay.regularHours?.let {
                            Text(
                                stringResource(R.string.op_regular_hours, it),
                                style = MaterialTheme.typography.bodySmall,
                            )
                        }
                        pay.overtimeHours?.takeIf { it > 0 }?.let {
                            Text(
                                stringResource(R.string.op_overtime_hours, it),
                                style = MaterialTheme.typography.bodySmall,
                            )
                        }
                        Text(
                            stringResource(R.string.op_pay_estimate_note),
                            style = MaterialTheme.typography.bodySmall,
                        )
                        if (pay.unknowns.isNotEmpty()) {
                            Text(
                                stringResource(
                                    R.string.op_pay_unknowns,
                                    pay.unknowns.joinToString(", "),
                                ),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.error,
                            )
                        }
                    }
                }
            }
            (tipsState as? LoadState.Content)?.data?.forEach { bucket ->
                Text(
                    stringResource(
                        R.string.op_tips_line,
                        Money.format(bucket.netCents, bucket.currencyCode),
                        Money.format(bucket.grossCents, bucket.currencyCode),
                        Money.format(bucket.tipOutCents, bucket.currencyCode),
                        Money.format(bucket.tipInCents, bucket.currencyCode),
                    ),
                    style = MaterialTheme.typography.bodySmall,
                )
            }
            Text(
                stringResource(R.string.op_pay_stubs),
                style = MaterialTheme.typography.titleSmall,
            )
            when (val current = stubsState) {
                LoadState.Loading -> Unit
                is LoadState.Failed -> Text(
                    stringResource(R.string.load_failed),
                    style = MaterialTheme.typography.bodySmall,
                )
                is LoadState.Content -> {
                    if (current.data.isEmpty()) {
                        Text(
                            stringResource(R.string.op_no_pay_stubs),
                            style = MaterialTheme.typography.bodySmall,
                        )
                    }
                    current.data.take(6).forEach { stub ->
                        Text(
                            listOfNotNull(stub.periodFrom, stub.periodTo)
                                .joinToString(" - ") + " · " + stub.status,
                            style = MaterialTheme.typography.bodySmall,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun RecentTimeCard(
    entriesState: LoadState<OperatorApi.TimeEntries>,
) {
    val entries = (entriesState as? LoadState.Content)?.data?.entries ?: return
    if (entries.isEmpty()) return
    Card(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                stringResource(R.string.op_recent_time),
                style = MaterialTheme.typography.titleMedium,
            )
            entries.take(7).forEach { entry ->
                Text(
                    buildString {
                        append(entry.entryDate ?: "")
                        entry.hours?.let { append(" · ").append("%.2f".format(it)).append("h") }
                        if (entry.systemClosed) append(" · system")
                    },
                    style = MaterialTheme.typography.bodySmall,
                )
                if (entry.systemClosed) {
                    Text(
                        stringResource(R.string.op_system_closed),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                    )
                }
            }
        }
    }
}

// ----------------------------------------------------------------- station

@Composable
fun StationSection(api: OperatorApi, stations: List<StationSummary>, online: Boolean) {
    if (stations.isEmpty()) {
        EmptyState(R.string.op_no_stations)
        return
    }
    var selectedId by remember(stations) { mutableStateOf(stations.first().id) }
    val selected = stations.firstOrNull { it.id == selectedId } ?: stations.first()
    var tick by remember { mutableIntStateOf(0) }
    val (workspaceState, reload) = rememberLoad(selected.id to tick) {
        api.stationWorkspace(selected.id)
    }
    val scope = rememberCoroutineScope()
    var message by remember { mutableStateOf<String?>(null) }
    val actionFailed = stringResource(R.string.op_action_failed)

    Column(Modifier.fillMaxSize()) {
        TenantHeader(selected.name, R.string.op_station_workspace)
        if (stations.size > 1) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())
                    .padding(horizontal = 20.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                stations.forEach { station ->
                    FilterChip(
                        selected = station.id == selected.id,
                        onClick = { selectedId = station.id },
                        label = { Text(station.name) },
                    )
                }
            }
        }
        message?.let {
            Text(it, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp))
        }
        when (val state = workspaceState) {
            LoadState.Loading -> SkeletonRows()
            is LoadState.Failed -> LoadFailed(state.offline, reload)
            is LoadState.Content -> {
                val workspace = state.data
                LazyColumn(Modifier.fillMaxSize()) {
                    item {
                        Card(
                            Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp)
                        ) {
                            Column(
                                Modifier.padding(16.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Text(
                                    stringResource(
                                        if (workspace.station.isActive) {
                                            R.string.status_active
                                        } else {
                                            R.string.op_station_inactive
                                        }
                                    ),
                                    style = MaterialTheme.typography.titleMedium,
                                )
                                AvailabilityRow(
                                    labelRes = R.string.op_cash_in_available,
                                    checked = workspace.station.cashInAvailable,
                                    enabled = online && workspace.station.isActive,
                                ) { wanted ->
                                    scope.launch {
                                        try {
                                            api.setStationAvailability(
                                                selected.id, wanted, null,
                                            )
                                            message = null
                                            tick++
                                        } catch (e: ApiException) {
                                            message = e.serverMessage ?: actionFailed
                                        } catch (_: Exception) {
                                            message = actionFailed
                                        }
                                    }
                                }
                                AvailabilityRow(
                                    labelRes = R.string.op_cash_out_available,
                                    checked = workspace.station.cashOutAvailable,
                                    enabled = online && workspace.station.isActive,
                                ) { wanted ->
                                    scope.launch {
                                        try {
                                            api.setStationAvailability(
                                                selected.id, null, wanted,
                                            )
                                            message = null
                                            tick++
                                        } catch (e: ApiException) {
                                            message = e.serverMessage ?: actionFailed
                                        } catch (_: Exception) {
                                            message = actionFailed
                                        }
                                    }
                                }
                                Text(
                                    stringResource(
                                        R.string.op_open_sessions,
                                        workspace.openSessionCount,
                                    ),
                                    style = MaterialTheme.typography.bodySmall,
                                )
                            }
                        }
                    }
                    item {
                        Card(
                            Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp)
                        ) {
                            Column(
                                Modifier.padding(16.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Text(
                                    stringResource(R.string.op_inventory),
                                    style = MaterialTheme.typography.titleMedium,
                                )
                                if (workspace.inventory.isEmpty()) {
                                    Text(stringResource(R.string.op_no_inventory))
                                }
                                workspace.inventory.forEach { line ->
                                    Text(
                                        stringResource(
                                            R.string.op_inventory_line,
                                            Money.format(
                                                line.availableMinor, line.currencyCode,
                                            ),
                                            Money.format(line.balanceMinor, line.currencyCode),
                                            Money.format(
                                                line.reservedMinor, line.currencyCode,
                                            ),
                                        ),
                                        style = MaterialTheme.typography.bodySmall,
                                    )
                                }
                                workspace.earnings.forEach { (currency, minor) ->
                                    Text(
                                        stringResource(
                                            R.string.op_station_earnings,
                                            Money.format(minor, currency),
                                        ),
                                        style = MaterialTheme.typography.bodySmall,
                                    )
                                }
                            }
                        }
                    }
                    item {
                        StationSessionCard(api, selected, workspace, online) { tick++ }
                    }
                    item {
                        Card(
                            Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp)
                        ) {
                            Column(
                                Modifier.padding(16.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Text(
                                    stringResource(R.string.recent_activity),
                                    style = MaterialTheme.typography.titleMedium,
                                )
                                if (workspace.transactions.isEmpty()) {
                                    Text(stringResource(R.string.no_transactions))
                                }
                                workspace.transactions.take(10).forEach { transaction ->
                                    Text(
                                        stringResource(
                                            R.string.op_transaction_line,
                                            transaction.kind,
                                            Money.format(
                                                transaction.amountMinor,
                                                transaction.currencyCode,
                                            ),
                                            transaction.status,
                                        ),
                                        style = MaterialTheme.typography.bodySmall,
                                    )
                                }
                            }
                        }
                    }
                    item { PoweredByFooter() }
                }
            }
        }
    }
}

@Composable
private fun AvailabilityRow(
    labelRes: Int,
    checked: Boolean,
    enabled: Boolean,
    onChange: (Boolean) -> Unit,
) {
    Row(
        Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(stringResource(labelRes), modifier = Modifier.weight(1f))
        Switch(checked = checked, enabled = enabled, onCheckedChange = onChange)
    }
}

@Composable
private fun StationSessionCard(
    api: OperatorApi,
    station: StationSummary,
    workspace: com.oxsteed.core.StationWorkspace,
    online: Boolean,
    onChanged: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var kind by remember(station.id) { mutableStateOf("cash_in") }
    var amount by remember(station.id) { mutableStateOf("") }
    var currency by remember(station.id) {
        mutableStateOf(workspace.inventory.firstOrNull()?.currencyCode ?: "")
    }
    var created by remember(station.id) { mutableStateOf<StationSessionCreated?>(null) }
    var error by remember(station.id) { mutableStateOf<String?>(null) }
    val invalidAmount = stringResource(R.string.op_invalid_amount)
    val actionFailed = stringResource(R.string.op_action_failed)
    // Only kinds this station can complete right now (orderable-only).
    val kinds = buildList {
        if (station.cashInAvailable) add("cash_in")
        if (station.cashOutAvailable) add("cash_out")
    }
    Card(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                stringResource(R.string.op_new_session),
                style = MaterialTheme.typography.titleMedium,
            )
            if (!station.isActive || kinds.isEmpty()) {
                Text(stringResource(R.string.op_station_unavailable))
                return@Column
            }
            val effectiveKind = if (kind in kinds) kind else kinds.first()
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                kinds.forEach { candidate ->
                    FilterChip(
                        selected = effectiveKind == candidate,
                        onClick = { kind = candidate },
                        label = {
                            Text(
                                stringResource(
                                    if (candidate == "cash_in") R.string.op_cash_in
                                    else R.string.op_cash_out
                                )
                            )
                        },
                    )
                }
            }
            OutlinedTextField(
                value = amount,
                onValueChange = { amount = it },
                label = { Text(stringResource(R.string.op_amount)) },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = currency,
                onValueChange = { currency = it.uppercase().take(3) },
                label = { Text(stringResource(R.string.op_currency)) },
                modifier = Modifier.fillMaxWidth(),
            )
            error?.let {
                Text(it, color = MaterialTheme.colorScheme.error)
            }
            Button(
                onClick = {
                    val minor = parseMajorToMinor(amount, currency)
                    if (minor == null) {
                        error = invalidAmount
                        return@Button
                    }
                    scope.launch {
                        try {
                            created = api.createStationSession(
                                station.id, effectiveKind, minor, currency,
                            )
                            error = null
                            onChanged()
                        } catch (e: ApiException) {
                            error = if (e.status == 0) {
                                actionFailed
                            } else {
                                e.serverMessage ?: actionFailed
                            }
                        } catch (_: Exception) {
                            error = actionFailed
                        }
                    }
                },
                enabled = online,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
            ) { Text(stringResource(R.string.op_create_session)) }
            if (!online) {
                Text(
                    stringResource(R.string.op_station_offline_note),
                    style = MaterialTheme.typography.bodySmall,
                )
            }
            created?.let { session ->
                Text(
                    stringResource(R.string.op_agent_code, session.agentCode),
                    style = MaterialTheme.typography.headlineSmall,
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    stringResource(
                        if (session.direction == "give_credit_receive_cash") {
                            R.string.op_direction_cash_out
                        } else {
                            R.string.op_direction_cash_in
                        },
                        Money.format(session.cashMinor, session.currencyCode),
                        Money.format(session.amountMinor, session.currencyCode),
                        Money.format(session.feeMinor, session.currencyCode),
                    ),
                )
                session.expiresAt?.let {
                    Text(
                        stringResource(
                            R.string.op_session_expires,
                            it.take(16).replace('T', ' '),
                        ),
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                session.qrPayload?.let {
                    Text(
                        stringResource(R.string.op_qr_link, it),
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                Text(
                    stringResource(R.string.op_session_created_note),
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
    }
}

/**
 * Customer side of a station session, reached from the QR deep link.
 * Consent facts first, PIN only after: no preview, no PIN field.
 */
@Composable
fun StationConfirmScreen(
    api: OperatorApi,
    token: String,
    sessionId: Long?,
    onBack: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var consent by remember(token, sessionId) { mutableStateOf<StationConsent?>(null) }
    var loadFailed by remember(token, sessionId) { mutableStateOf(false) }
    var agentCode by remember { mutableStateOf("") }
    var pin by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var done by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val actionFailed = stringResource(R.string.op_station_confirm_failed)

    LaunchedEffect(token, sessionId) {
        try {
            consent = api.previewStationSession(token, sessionId)
        } catch (_: Exception) {
            loadFailed = true
        }
    }

    LazyColumn(Modifier.fillMaxSize()) {
        item {
            ScreenTitle(R.string.op_confirm_station)
            Column(
                Modifier.padding(horizontal = 20.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                when {
                    done -> {
                        Text(
                            stringResource(R.string.op_station_confirmed),
                            style = MaterialTheme.typography.titleLarge,
                        )
                        Button(
                            onClick = onBack,
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                        ) { Text(stringResource(R.string.back)) }
                    }
                    loadFailed -> {
                        Text(
                            stringResource(R.string.op_station_preview_failed),
                            color = MaterialTheme.colorScheme.error,
                        )
                        Button(
                            onClick = onBack,
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                        ) { Text(stringResource(R.string.back)) }
                    }
                    consent == null -> Text(stringResource(R.string.op_checking_clock))
                    else -> {
                        val facts = consent!!
                        facts.stationName?.let {
                            Text(it, style = MaterialTheme.typography.titleLarge)
                        }
                        Text(
                            stringResource(
                                if (facts.direction == "give_credit_receive_cash") {
                                    R.string.op_direction_cash_out
                                } else {
                                    R.string.op_direction_cash_in
                                },
                                Money.format(facts.cashMinor, facts.currencyCode),
                                Money.format(facts.amountMinor, facts.currencyCode),
                                Money.format(facts.feeMinor, facts.currencyCode),
                            ),
                            style = MaterialTheme.typography.bodyLarge,
                        )
                        facts.expiresAt?.let {
                            Text(
                                stringResource(
                                    R.string.op_session_expires,
                                    it.take(16).replace('T', ' '),
                                ),
                                style = MaterialTheme.typography.bodySmall,
                            )
                        }
                        Text(
                            stringResource(R.string.op_review_before_pin),
                            style = MaterialTheme.typography.bodySmall,
                        )
                        OutlinedTextField(
                            value = agentCode,
                            onValueChange = { agentCode = it },
                            label = { Text(stringResource(R.string.op_agent_code_label)) },
                            keyboardOptions = KeyboardOptions(
                                keyboardType = KeyboardType.Number,
                            ),
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = pin,
                            onValueChange = { pin = it },
                            label = { Text(stringResource(R.string.op_station_pin)) },
                            visualTransformation = PasswordVisualTransformation(),
                            keyboardOptions = KeyboardOptions(
                                keyboardType = KeyboardType.NumberPassword,
                            ),
                            modifier = Modifier.fillMaxWidth(),
                        )
                        error?.let {
                            Text(it, color = MaterialTheme.colorScheme.error)
                        }
                        Button(
                            onClick = {
                                busy = true
                                scope.launch {
                                    try {
                                        api.confirmStationSession(
                                            token, sessionId, facts.consentToken,
                                            agentCode, pin,
                                        )
                                        pin = ""
                                        done = true
                                    } catch (e: ApiException) {
                                        // Unknown outcome is never shown as success.
                                        error = e.serverMessage ?: actionFailed
                                    } catch (_: Exception) {
                                        error = actionFailed
                                    } finally {
                                        busy = false
                                    }
                                }
                            },
                            enabled = !busy && agentCode.isNotBlank() && pin.isNotBlank(),
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                        ) { Text(stringResource(R.string.op_confirm_button)) }
                        OutlinedButton(
                            onClick = onBack,
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                        ) { Text(stringResource(R.string.back)) }
                    }
                }
            }
            PoweredByFooter()
        }
    }
}
