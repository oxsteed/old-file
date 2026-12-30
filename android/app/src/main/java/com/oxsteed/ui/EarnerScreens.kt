package com.oxsteed.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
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
import com.oxsteed.auth.Persona
import com.oxsteed.core.EarnerApi
import com.oxsteed.core.OperatorAccess
import com.oxsteed.core.OperatorApi
import com.oxsteed.core.OperatorQueueStore
import com.oxsteed.core.EarnerJob
import com.oxsteed.core.Money
import com.oxsteed.core.OperatorOrderFlow
import com.oxsteed.core.isoDate
import kotlinx.coroutines.launch

/**
 * Earner core (D-2565..D-2568). Helper: assigned jobs with the server
 * state machine's next action, open jobs with bidding, my bids,
 * incoming booking accept/decline, and earnings in the server's own
 * currency scope. Restaurant: the tenant's live order queue with
 * tenant identity first and status transitions the server allows.
 * Credit and Messages are the shared tabs, linked from Home, never
 * forked here. Every mutation applies only on server success; a
 * failure leaves the surface exactly as the server has it.
 */

private enum class WorkSection { Jobs, Bookings, Earnings, Operator, Runner, Dispatch, Portal, Station }

@Composable
fun WorkScreen(
    api: EarnerApi,
    persona: Persona,
    tenantName: String?,
    onRoute: (String) -> Unit,
    operatorApi: OperatorApi? = null,
    operatorAccess: OperatorAccess? = null,
    queueStore: OperatorQueueStore? = null,
    userId: String = "",
    online: Boolean = true,
) {
    val hasWorkspaces = operatorAccess?.workspaces?.isNotEmpty() == true
    val hasStations = operatorAccess?.stations?.isNotEmpty() == true
    var section by remember(persona, hasWorkspaces, hasStations) {
        mutableStateOf(
            when {
                persona == Persona.Runner && hasWorkspaces -> WorkSection.Runner
                persona == Persona.Restaurant -> WorkSection.Operator
                persona == Persona.Helper -> WorkSection.Jobs
                hasWorkspaces -> WorkSection.Portal
                hasStations -> WorkSection.Station
                else -> WorkSection.Jobs
            }
        )
    }
    Column(Modifier.fillMaxSize()) {
        if (persona == Persona.Restaurant && !tenantName.isNullOrBlank()) {
            Column(Modifier.padding(horizontal = 20.dp, vertical = 16.dp)) {
                Text(tenantName, style = MaterialTheme.typography.headlineMedium)
                Text(
                    stringResource(R.string.restaurant_operations),
                    style = MaterialTheme.typography.titleMedium,
                )
            }
        } else {
            ScreenTitle(R.string.work)
        }
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())
                .padding(horizontal = 20.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (persona == Persona.Restaurant) {
                FilterChip(
                    selected = section == WorkSection.Operator,
                    onClick = { section = WorkSection.Operator },
                    label = { Text(stringResource(R.string.operator_orders)) },
                )
                FilterChip(
                    selected = section == WorkSection.Bookings,
                    onClick = { section = WorkSection.Bookings },
                    label = { Text(stringResource(R.string.incoming_bookings)) },
                )
            } else if (persona == Persona.Helper) {
                FilterChip(
                    selected = section == WorkSection.Jobs,
                    onClick = { section = WorkSection.Jobs },
                    label = { Text(stringResource(R.string.assigned_jobs)) },
                )
                FilterChip(
                    selected = section == WorkSection.Bookings,
                    onClick = { section = WorkSection.Bookings },
                    label = { Text(stringResource(R.string.incoming_bookings)) },
                )
                FilterChip(
                    selected = section == WorkSection.Earnings,
                    onClick = { section = WorkSection.Earnings },
                    label = { Text(stringResource(R.string.earnings)) },
                )
            }
            // Operator sections render only when the server proved the
            // surface for this account (D-2880); unproven stays unseen.
            if (operatorApi != null && hasWorkspaces) {
                FilterChip(
                    selected = section == WorkSection.Runner,
                    onClick = { section = WorkSection.Runner },
                    label = { Text(stringResource(R.string.op_runner)) },
                )
                FilterChip(
                    selected = section == WorkSection.Dispatch,
                    onClick = { section = WorkSection.Dispatch },
                    label = { Text(stringResource(R.string.op_dispatch)) },
                )
                FilterChip(
                    selected = section == WorkSection.Portal,
                    onClick = { section = WorkSection.Portal },
                    label = { Text(stringResource(R.string.employee_portal)) },
                )
            }
            if (operatorApi != null && hasStations) {
                FilterChip(
                    selected = section == WorkSection.Station,
                    onClick = { section = WorkSection.Station },
                    label = { Text(stringResource(R.string.op_station)) },
                )
            }
        }
        when (section) {
            WorkSection.Jobs -> HelperJobsSection(api)
            WorkSection.Bookings -> IncomingBookingsSection(api, onRoute)
            WorkSection.Earnings -> EarningsSection(api, onRoute)
            WorkSection.Operator -> OperatorSection(api)
            WorkSection.Runner -> if (operatorApi != null && queueStore != null) {
                RunnerSection(operatorApi, queueStore, userId, online)
            }
            WorkSection.Dispatch -> if (operatorApi != null && operatorAccess != null) {
                DispatchSection(operatorApi, operatorAccess.workspaces)
            }
            WorkSection.Portal -> if (operatorApi != null && queueStore != null &&
                operatorAccess != null
            ) {
                PortalSection(
                    operatorApi, queueStore, userId, online, operatorAccess.workspaces,
                )
            }
            WorkSection.Station -> if (operatorApi != null && operatorAccess != null) {
                StationSection(operatorApi, operatorAccess.stations, online)
            }
        }
    }
}

@Composable
private fun SectionHeader(titleRes: Int, onRefresh: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            stringResource(titleRes),
            style = MaterialTheme.typography.titleLarge,
            modifier = Modifier.weight(1f),
        )
        IconButton(onClick = onRefresh) {
            Icon(Icons.Filled.Refresh, contentDescription = stringResource(R.string.refresh))
        }
    }
}

@Composable
private fun HelperJobsSection(api: EarnerApi) {
    val scope = rememberCoroutineScope()
    val (assignedState, reloadAssigned) = rememberLoad(Unit) { api.assignedJobs() }
    val (openState, reloadOpen) = rememberLoad(Unit) { api.openJobs() }
    val (bidsState, reloadBids) = rememberLoad(Unit) { api.myBids() }
    var actionError by remember { mutableStateOf<String?>(null) }
    var bidMessage by remember { mutableStateOf<String?>(null) }
    val jobFailed = stringResource(R.string.job_action_failed)
    val bidFailed = stringResource(R.string.bid_failed)
    val bidPlaced = stringResource(R.string.bid_placed)
    var busyId by remember { mutableStateOf<String?>(null) }

    LazyColumn(
        Modifier.fillMaxSize().padding(horizontal = 20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            SectionHeader(R.string.assigned_jobs) {
                reloadAssigned(); reloadOpen(); reloadBids()
            }
        }
        actionError?.let { message ->
            item { Text(message, color = MaterialTheme.colorScheme.error) }
        }
        bidMessage?.let { message -> item { Text(message) } }
        when (val current = assignedState) {
            LoadState.Loading -> item { SkeletonRows(2) }
            is LoadState.Failed -> item { LoadFailed(current.offline, reloadAssigned) }
            is LoadState.Content -> {
                if (current.data.isEmpty()) {
                    item { Text(stringResource(R.string.no_assigned_jobs)) }
                }
                items(current.data, key = { "assigned-${it.id}" }) { job ->
                    JobCard(job) {
                        val action = job.nextAction
                        if (action != null) {
                            Button(
                                onClick = {
                                    busyId = job.id
                                    actionError = null
                                    scope.launch {
                                        try {
                                            api.jobAction(job.id, action)
                                            reloadAssigned()
                                        } catch (_: Exception) {
                                            actionError = jobFailed
                                        } finally {
                                            busyId = null
                                        }
                                    }
                                },
                                enabled = busyId == null,
                                modifier = Modifier.heightIn(min = 48.dp),
                            ) {
                                Text(
                                    stringResource(
                                        if (action == "start") {
                                            R.string.start_job
                                        } else {
                                            R.string.complete_job
                                        },
                                    ),
                                )
                            }
                        }
                    }
                }
            }
        }
        item { SectionHeader(R.string.open_jobs, reloadOpen) }
        when (val current = openState) {
            LoadState.Loading -> item { SkeletonRows(2) }
            is LoadState.Failed -> item { LoadFailed(current.offline, reloadOpen) }
            is LoadState.Content -> {
                if (current.data.isEmpty()) {
                    item { Text(stringResource(R.string.no_open_jobs)) }
                }
                items(current.data, key = { "open-${it.id}" }) { job ->
                    var amount by remember(job.id) { mutableStateOf("") }
                    var message by remember(job.id) { mutableStateOf("") }
                    JobCard(job) {
                        OutlinedTextField(
                            value = amount,
                            onValueChange = { amount = it },
                            label = { Text(stringResource(R.string.bid_amount)) },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = message,
                            onValueChange = { message = it },
                            label = { Text(stringResource(R.string.bid_message)) },
                            modifier = Modifier.fillMaxWidth(),
                        )
                        Button(
                            onClick = {
                                busyId = "bid-${job.id}"
                                bidMessage = null
                                scope.launch {
                                    try {
                                        api.placeBid(job.id, amount.trim(), message)
                                        bidMessage = bidPlaced
                                        reloadBids()
                                        reloadOpen()
                                    } catch (_: Exception) {
                                        bidMessage = bidFailed
                                    } finally {
                                        busyId = null
                                    }
                                }
                            },
                            enabled = busyId == null && amount.isNotBlank(),
                            modifier = Modifier.heightIn(min = 48.dp),
                        ) { Text(stringResource(R.string.place_bid)) }
                    }
                }
            }
        }
        item { SectionHeader(R.string.my_bids, reloadBids) }
        when (val current = bidsState) {
            LoadState.Loading -> item { SkeletonRows(2) }
            is LoadState.Failed -> item { LoadFailed(current.offline, reloadBids) }
            is LoadState.Content -> {
                if (current.data.isEmpty()) {
                    item { Text(stringResource(R.string.no_bids)) }
                }
                items(current.data, key = { "bid-${it.id}" }) { bid ->
                    Card(Modifier.fillMaxWidth()) {
                        Column(
                            Modifier.padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Text(
                                bid.jobTitle ?: stringResource(R.string.my_bids),
                                style = MaterialTheme.typography.titleMedium,
                            )
                            Text(statusLabel(bid.status))
                            if (bid.amountCents != null && bid.currencyCode != null) {
                                Text(Money.format(bid.amountCents, bid.currencyCode))
                            }
                            bid.message?.let { Text(it) }
                            if (bid.status == "pending") {
                                OutlinedButton(
                                    onClick = {
                                        busyId = "withdraw-${bid.id}"
                                        scope.launch {
                                            try {
                                                api.withdrawBid(bid.id)
                                                reloadBids()
                                            } catch (_: Exception) {
                                                actionError = jobFailed
                                            } finally {
                                                busyId = null
                                            }
                                        }
                                    },
                                    enabled = busyId == null,
                                    modifier = Modifier.heightIn(min = 48.dp),
                                ) { Text(stringResource(R.string.withdraw_bid)) }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun JobCard(job: EarnerJob, actions: @Composable () -> Unit) {
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(job.title, style = MaterialTheme.typography.titleMedium)
            Text(statusLabel(job.status))
            job.categoryName?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
            val place = listOfNotNull(job.city, job.state).joinToString(", ")
            if (place.isNotBlank()) Text(place, style = MaterialTheme.typography.bodySmall)
            if (job.budgetMinCents != null && job.budgetMaxCents != null &&
                job.currencyCode != null
            ) {
                Text(
                    stringResource(
                        R.string.budget_range,
                        Money.format(job.budgetMinCents, job.currencyCode),
                        Money.format(job.budgetMaxCents, job.currencyCode),
                    ),
                )
            }
            if (job.bidCount > 0) {
                Text(
                    stringResource(R.string.bids_count, job.bidCount),
                    style = MaterialTheme.typography.bodySmall,
                )
            }
            isoDate(job.scheduledDate)?.let {
                Text(it, style = MaterialTheme.typography.bodySmall)
            }
            actions()
        }
    }
}

@Composable
private fun IncomingBookingsSection(api: EarnerApi, onRoute: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    val (state, reload) = rememberLoad(Unit) { api.incomingBookings() }
    var actionError by remember { mutableStateOf<String?>(null) }
    var busyId by remember { mutableStateOf<String?>(null) }
    val failed = stringResource(R.string.booking_action_failed)
    Column(Modifier.fillMaxSize()) {
        SectionHeader(R.string.incoming_bookings, reload)
        actionError?.let {
            Text(
                it,
                color = MaterialTheme.colorScheme.error,
                modifier = Modifier.padding(horizontal = 20.dp),
            )
        }
        when (val current = state) {
            LoadState.Loading -> SkeletonRows()
            is LoadState.Failed -> LoadFailed(current.offline, reload)
            is LoadState.Content -> {
                if (current.data.isEmpty()) {
                    EmptyState(R.string.no_incoming_bookings)
                } else {
                    LazyColumn(
                        Modifier.fillMaxSize().padding(horizontal = 20.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        items(current.data, key = { "incoming-${it.id}" }) { booking ->
                            var reason by remember(booking.id) { mutableStateOf("") }
                            Card(Modifier.fillMaxWidth()) {
                                Column(
                                    Modifier.padding(16.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    Text(
                                        booking.serviceName,
                                        style = MaterialTheme.typography.titleMedium,
                                    )
                                    Text(statusLabel(booking.status))
                                    booking.customerName?.let { Text(it) }
                                    val whenText = listOfNotNull(
                                        isoDate(booking.requestedDate),
                                        booking.requestedStartTime?.take(5),
                                        booking.requestedEndTime?.take(5)?.let { "- $it" },
                                    ).joinToString(" ")
                                    if (whenText.isNotBlank()) Text(whenText)
                                    booking.serviceLocation?.let { Text(it) }
                                    booking.description?.let { Text(it) }
                                    if (booking.isPending) {
                                        OutlinedTextField(
                                            value = reason,
                                            onValueChange = { reason = it },
                                            label = {
                                                Text(stringResource(R.string.decline_reason))
                                            },
                                            singleLine = true,
                                            modifier = Modifier.fillMaxWidth(),
                                        )
                                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            Button(
                                                onClick = {
                                                    busyId = booking.id
                                                    actionError = null
                                                    scope.launch {
                                                        try {
                                                            api.acceptBooking(booking.id)
                                                            reload()
                                                        } catch (_: Exception) {
                                                            actionError = failed
                                                        } finally {
                                                            busyId = null
                                                        }
                                                    }
                                                },
                                                enabled = busyId == null,
                                                modifier = Modifier.heightIn(min = 48.dp),
                                            ) { Text(stringResource(R.string.accept_booking)) }
                                            OutlinedButton(
                                                onClick = {
                                                    busyId = booking.id
                                                    actionError = null
                                                    scope.launch {
                                                        try {
                                                            api.declineBooking(booking.id, reason)
                                                            reload()
                                                        } catch (_: Exception) {
                                                            actionError = failed
                                                        } finally {
                                                            busyId = null
                                                        }
                                                    }
                                                },
                                                enabled = busyId == null,
                                                modifier = Modifier.heightIn(min = 48.dp),
                                            ) { Text(stringResource(R.string.decline_booking)) }
                                        }
                                    }
                                    booking.conversationId?.let { conversationId ->
                                        OutlinedButton(
                                            onClick = { onRoute("conversation/$conversationId") },
                                            modifier = Modifier.heightIn(min = 48.dp),
                                        ) { Text(stringResource(R.string.messages)) }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun EarningsSection(api: EarnerApi, onRoute: (String) -> Unit) {
    val (state, reload) = rememberLoad(Unit) { api.earnings() }
    Column(Modifier.fillMaxSize()) {
        SectionHeader(R.string.earnings, reload)
        when (val current = state) {
            LoadState.Loading -> SkeletonRows()
            is LoadState.Failed -> LoadFailed(current.offline, reload)
            is LoadState.Content -> {
                val earnings = current.data
                LazyColumn(
                    Modifier.fillMaxSize().padding(horizontal = 20.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    if (earnings.completedJobs == 0) {
                        item { Text(stringResource(R.string.no_earnings)) }
                    } else {
                        item {
                            Card(Modifier.fillMaxWidth()) {
                                Column(
                                    Modifier.padding(16.dp),
                                    verticalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Text(
                                        stringResource(
                                            R.string.completed_jobs_count,
                                            earnings.completedJobs,
                                        ),
                                        style = MaterialTheme.typography.bodySmall,
                                    )
                                    val currency = earnings.currencyCode
                                    if (currency != null) {
                                        EarningsRow(
                                            R.string.earnings_available,
                                            earnings.availableCents, currency, bold = true,
                                        )
                                        EarningsRow(
                                            R.string.earnings_pending,
                                            earnings.pendingCents, currency,
                                        )
                                        EarningsRow(
                                            R.string.earnings_paid,
                                            earnings.paidCents, currency,
                                        )
                                        EarningsRow(
                                            R.string.earnings_week,
                                            earnings.weekCents, currency,
                                        )
                                        EarningsRow(
                                            R.string.earnings_month,
                                            earnings.monthCents, currency,
                                        )
                                        EarningsRow(
                                            R.string.earnings_lifetime,
                                            earnings.lifetimeCents, currency,
                                        )
                                    }
                                }
                            }
                        }
                        items(earnings.jobs, key = { "earning-${it.id}" }) { job ->
                            Card(Modifier.fillMaxWidth()) {
                                Column(
                                    Modifier.padding(16.dp),
                                    verticalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    Row(
                                        Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                    ) {
                                        Text(
                                            job.title,
                                            style = MaterialTheme.typography.titleSmall,
                                            modifier = Modifier.weight(1f),
                                        )
                                        if (job.amountCents != null && job.currencyCode != null) {
                                            Text(
                                                Money.format(job.amountCents, job.currencyCode),
                                            )
                                        }
                                    }
                                    job.payoutStatus?.let { Text(statusLabel(it)) }
                                    isoDate(job.completedAt)?.let {
                                        Text(it, style = MaterialTheme.typography.bodySmall)
                                    }
                                }
                            }
                        }
                    }
                    item {
                        OutlinedButton(
                            onClick = { onRoute("wallet") },
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                        ) { Text(stringResource(R.string.view_wallet)) }
                    }
                }
            }
        }
    }
}

@Composable
private fun EarningsRow(labelRes: Int, cents: Long, currency: String, bold: Boolean = false) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(
            stringResource(labelRes),
            fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal,
        )
        Text(
            Money.format(cents, currency),
            fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal,
        )
    }
}

@Composable
private fun OperatorSection(api: EarnerApi) {
    val scope = rememberCoroutineScope()
    val (restaurantsState, reloadRestaurants) = rememberLoad(Unit) { api.myRestaurants() }
    var selectedId by remember { mutableStateOf<String?>(null) }
    val restaurants = (restaurantsState as? LoadState.Content)?.data ?: emptyList()
    val selected = restaurants.firstOrNull { it.id == selectedId } ?: restaurants.firstOrNull()
    val (ordersState, reloadOrders) = rememberLoad(selected?.id) {
        val restaurant = selected ?: return@rememberLoad emptyList()
        api.operatorOrders(restaurant.id)
    }
    var actionError by remember { mutableStateOf<String?>(null) }
    var busyId by remember { mutableStateOf<String?>(null) }
    val failed = stringResource(R.string.order_action_failed)

    Column(Modifier.fillMaxSize()) {
        SectionHeader(R.string.operator_orders) {
            reloadRestaurants(); reloadOrders()
        }
        actionError?.let {
            Text(
                it,
                color = MaterialTheme.colorScheme.error,
                modifier = Modifier.padding(horizontal = 20.dp),
            )
        }
        when (val current = restaurantsState) {
            LoadState.Loading -> SkeletonRows()
            is LoadState.Failed -> LoadFailed(current.offline, reloadRestaurants)
            is LoadState.Content -> {
                if (current.data.isEmpty()) {
                    EmptyState(R.string.no_my_restaurants)
                } else {
                    if (current.data.size > 1) {
                        Row(
                            Modifier.fillMaxWidth().padding(horizontal = 20.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            current.data.forEach { restaurant ->
                                FilterChip(
                                    selected = selected?.id == restaurant.id,
                                    onClick = { selectedId = restaurant.id },
                                    label = { Text(restaurant.name) },
                                )
                            }
                        }
                    }
                    selected?.let { restaurant ->
                        Text(
                            restaurant.name,
                            style = MaterialTheme.typography.titleMedium,
                            modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
                        )
                    }
                    when (val orders = ordersState) {
                        LoadState.Loading -> SkeletonRows()
                        is LoadState.Failed -> LoadFailed(orders.offline, reloadOrders)
                        is LoadState.Content -> {
                            if (orders.data.isEmpty()) {
                                EmptyState(R.string.no_operator_orders)
                            } else {
                                LazyColumn(
                                    Modifier.fillMaxSize().padding(horizontal = 20.dp),
                                    verticalArrangement = Arrangement.spacedBy(12.dp),
                                ) {
                                    items(orders.data, key = { "op-order-${it.id}" }) { order ->
                                        Card(Modifier.fillMaxWidth()) {
                                            Column(
                                                Modifier.padding(16.dp),
                                                verticalArrangement = Arrangement.spacedBy(6.dp),
                                            ) {
                                                Row(
                                                    Modifier.fillMaxWidth(),
                                                    horizontalArrangement =
                                                        Arrangement.SpaceBetween,
                                                ) {
                                                    Text(
                                                        stringResource(
                                                            R.string.order_number_status,
                                                            order.id,
                                                            statusLabel(order.status),
                                                        ),
                                                        style = MaterialTheme.typography.titleSmall,
                                                    )
                                                    Text(
                                                        Money.format(
                                                            order.totalCents, order.currencyCode,
                                                        ),
                                                    )
                                                }
                                                paymentLabel(order.paymentStatus)?.let { Text(it) }
                                                order.fulfillmentType?.let {
                                                    Text(
                                                        stringResource(
                                                            if (it == "delivery") {
                                                                R.string.delivery
                                                            } else {
                                                                R.string.pickup
                                                            },
                                                        ),
                                                        style = MaterialTheme.typography.bodySmall,
                                                    )
                                                }
                                                order.items.forEach { item ->
                                                    Text("${item.quantity} × ${item.name}")
                                                }
                                                val restaurantId = selected?.id
                                                if (restaurantId != null) {
                                                    Row(
                                                        horizontalArrangement =
                                                            Arrangement.spacedBy(8.dp),
                                                    ) {
                                                        OperatorOrderFlow
                                                            .nextStatuses(order.status)
                                                            .forEach { next ->
                                                                val labelRes = when (next) {
                                                                    "accepted" -> R.string.mark_accepted
                                                                    "preparing" ->
                                                                        R.string.mark_preparing
                                                                    "ready" -> R.string.mark_ready
                                                                    "completed" ->
                                                                        R.string.mark_completed
                                                                    else -> R.string.mark_cancelled
                                                                }
                                                                if (next == "cancelled") {
                                                                    OutlinedButton(
                                                                        onClick = {
                                                                            busyId = order.id
                                                                            scope.launch {
                                                                                try {
                                                                                    api.operatorOrderStatus(
                                                                                        restaurantId,
                                                                                        order.id,
                                                                                        next,
                                                                                        "android-op-${order.id}-$next",
                                                                                    )
                                                                                    reloadOrders()
                                                                                } catch (_: Exception) {
                                                                                    actionError = failed
                                                                                } finally {
                                                                                    busyId = null
                                                                                }
                                                                            }
                                                                        },
                                                                        enabled = busyId == null,
                                                                        modifier = Modifier
                                                                            .heightIn(min = 48.dp),
                                                                    ) {
                                                                        Text(
                                                                            stringResource(labelRes),
                                                                        )
                                                                    }
                                                                } else {
                                                                    Button(
                                                                        onClick = {
                                                                            busyId = order.id
                                                                            scope.launch {
                                                                                try {
                                                                                    api.operatorOrderStatus(
                                                                                        restaurantId,
                                                                                        order.id,
                                                                                        next,
                                                                                        "android-op-${order.id}-$next",
                                                                                    )
                                                                                    reloadOrders()
                                                                                } catch (_: Exception) {
                                                                                    actionError = failed
                                                                                } finally {
                                                                                    busyId = null
                                                                                }
                                                                            }
                                                                        },
                                                                        enabled = busyId == null,
                                                                        modifier = Modifier
                                                                            .heightIn(min = 48.dp),
                                                                    ) {
                                                                        Text(
                                                                            stringResource(labelRes),
                                                                        )
                                                                    }
                                                                }
                                                            }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    Text(
                        stringResource(R.string.powered_by),
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(20.dp),
                    )
                }
            }
        }
    }
}
