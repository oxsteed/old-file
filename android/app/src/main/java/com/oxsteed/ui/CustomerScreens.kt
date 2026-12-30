package com.oxsteed.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import com.oxsteed.core.CustomerApi
import com.oxsteed.core.DeepLinkRouter
import com.oxsteed.core.DiscoverResult
import com.oxsteed.core.FoodOrder
import com.oxsteed.core.Money
import com.oxsteed.core.NotificationItem
import com.oxsteed.core.isoDate
import kotlinx.coroutines.launch
import java.util.Locale

@Composable
fun DiscoverScreen(
    api: CustomerApi,
    onRoute: (String) -> Unit,
    onBook: (String, String, String) -> Unit = { _, _, _ -> },
) {
    var query by remember { mutableStateOf("") }
    var submitted by remember { mutableStateOf("") }
    val (state, reload) = rememberLoad(submitted) {
        if (submitted.isBlank()) api.discoverPopular() else api.discoverSearch(submitted)
    }
    Column(Modifier.fillMaxSize()) {
        ScreenTitle(R.string.discover)
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 20.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                label = { Text(stringResource(R.string.search_hint)) },
                singleLine = true,
                modifier = Modifier.weight(1f),
            )
            Button(
                onClick = { submitted = query.trim() },
                modifier = Modifier.heightIn(min = 48.dp),
            ) {
                Icon(Icons.Filled.Search, contentDescription = stringResource(R.string.search))
                Text(stringResource(R.string.search))
            }
        }
        if (submitted.isBlank()) {
            Text(
                stringResource(R.string.popular),
                style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.padding(horizontal = 20.dp, vertical = 12.dp),
            )
        }
        when (val current = state) {
            LoadState.Loading -> SkeletonRows()
            is LoadState.Failed -> LoadFailed(current.offline, reload)
            is LoadState.Content -> {
                if (current.data.isEmpty()) {
                    EmptyState(R.string.no_results)
                } else {
                    LazyColumn(
                        Modifier.fillMaxSize().padding(horizontal = 20.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        items(current.data, key = { "${it.type}-${it.id}-${it.title}" }) { result ->
                            DiscoverRow(result, onRoute, onBook)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DiscoverRow(
    result: DiscoverResult,
    onRoute: (String) -> Unit,
    onBook: (String, String, String) -> Unit,
) {
    val route = DeepLinkRouter.routeFor(result.url)
    Card(
        Modifier.fillMaxWidth().then(
            if (route != null) Modifier.clickable { onRoute(route) } else Modifier
        )
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(result.title, style = MaterialTheme.typography.titleMedium)
            result.subtitle?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
            result.meta?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
            result.rating?.let { rating ->
                Text(
                    stringResource(
                        R.string.rating_reviews,
                        String.format(Locale.getDefault(), "%.1f", rating),
                        result.reviewCount,
                    ),
                    style = MaterialTheme.typography.bodySmall,
                )
            }
            result.distanceMiles?.let { miles ->
                Text(
                    stringResource(
                        R.string.distance_miles,
                        String.format(Locale.getDefault(), "%.1f", miles),
                    ),
                    style = MaterialTheme.typography.bodySmall,
                )
            }
            // Booking creation targets a helper or business the server
            // already proved exists; other result types stay read-only.
            val bookableId = result.id?.takeIf {
                result.type == "helper" || result.type == "business"
            }
            if (bookableId != null) {
                Button(
                    onClick = { onBook(result.type, bookableId, result.title) },
                    modifier = Modifier.heightIn(min = 48.dp),
                ) { Text(stringResource(R.string.book_service)) }
            }
        }
    }
}

@Composable
fun OrdersScreen(api: CustomerApi, onOrder: (FoodOrder) -> Unit) {
    val pages = rememberPaged(Unit, { order: FoodOrder -> order.id }) { cursor ->
        val page = api.foodOrders(cursor)
        PageBatch(page.orders, page.nextCursor)
    }
    val ordersState = pages.state
    val reloadOrders = pages.reload
    val (bookingsState, reloadBookings) = rememberLoad(Unit) { api.bookings() }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { ScreenTitle(R.string.orders) }
            IconButton(onClick = { reloadOrders(); reloadBookings() }) {
                Icon(Icons.Filled.Refresh, contentDescription = stringResource(R.string.refresh))
            }
        }
        LazyColumn(
            Modifier.fillMaxSize().padding(horizontal = 20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            when (val current = ordersState) {
                LoadState.Loading -> item { SkeletonRows(3) }
                is LoadState.Failed -> item { LoadFailed(current.offline, reloadOrders) }
                is LoadState.Content -> {
                    if (current.data.isEmpty()) {
                        item { Text(stringResource(R.string.no_orders)) }
                    }
                    items(current.data, key = { "order-${it.id}" }) { order ->
                        Card(Modifier.fillMaxWidth().clickable { onOrder(order) }) {
                            Column(
                                Modifier.padding(16.dp),
                                verticalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                Row(
                                    Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Text(
                                        order.restaurantName ?: stringResource(R.string.orders),
                                        style = MaterialTheme.typography.titleMedium,
                                    )
                                    Text(Money.format(order.totalCents, order.currencyCode))
                                }
                                Text(statusLabel(order.status), style = MaterialTheme.typography.bodyMedium)
                                paymentLabel(order.paymentStatus)?.let {
                                    Text(it, style = MaterialTheme.typography.bodySmall)
                                }
                                isoDate(order.createdAt)?.let {
                                    Text(it, style = MaterialTheme.typography.bodySmall)
                                }
                            }
                        }
                    }
                    if (pages.hasMore) item { MorePageButton(pages.loadingMore, pages.moreFailed, pages.refreshRequired, pages.loadMore) }
                }
            }
            item {
                Text(
                    stringResource(R.string.bookings),
                    style = MaterialTheme.typography.titleLarge,
                    modifier = Modifier.padding(top = 12.dp),
                )
            }
            when (val current = bookingsState) {
                LoadState.Loading -> item { SkeletonRows(2) }
                is LoadState.Failed -> item { LoadFailed(current.offline, reloadBookings) }
                is LoadState.Content -> {
                    if (current.data.isEmpty()) {
                        item { Text(stringResource(R.string.no_bookings)) }
                    }
                    items(current.data, key = { "booking-${it.id}" }) { booking ->
                        Card(Modifier.fillMaxWidth()) {
                            Column(
                                Modifier.padding(16.dp),
                                verticalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                Text(booking.serviceName, style = MaterialTheme.typography.titleMedium)
                                Text(statusLabel(booking.status))
                                val whenText = listOfNotNull(
                                    isoDate(booking.requestedDate),
                                    booking.requestedStartTime?.take(5),
                                ).joinToString(" ")
                                if (whenText.isNotBlank()) Text(whenText)
                                booking.serviceLocation?.let { Text(it) }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun OrderDetailScreen(order: FoodOrder, onBack: () -> Unit) {
    Column(
        Modifier.fillMaxSize().padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack) {
                Icon(
                    Icons.AutoMirrored.Filled.ArrowBack,
                    contentDescription = stringResource(R.string.back),
                )
            }
            Text(
                order.restaurantName ?: stringResource(R.string.orders),
                style = MaterialTheme.typography.headlineSmall,
            )
        }
        Text(statusLabel(order.status), style = MaterialTheme.typography.titleMedium)
        isoDate(order.createdAt)?.let { Text(it) }
        if (order.items.isNotEmpty()) {
            Text(stringResource(R.string.items), style = MaterialTheme.typography.titleMedium)
            order.items.forEach { item ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("${item.quantity} × ${item.name}")
                    Text(Money.format(item.lineTotalCents, order.currencyCode))
                }
            }
        }
        MoneyBreakdownCard(order)
    }
}

@Composable
fun WalletScreen(api: CustomerApi) {
    val (accountState, reloadAccount) = rememberLoad(Unit) { api.creditAccount() }
    val (txState, reloadTx) = rememberLoad(Unit) { api.creditTransactions() }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { ScreenTitle(R.string.wallet) }
            IconButton(onClick = { reloadAccount(); reloadTx() }) {
                Icon(Icons.Filled.Refresh, contentDescription = stringResource(R.string.refresh))
            }
        }
        LazyColumn(
            Modifier.fillMaxSize().padding(horizontal = 20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            when (val current = accountState) {
                LoadState.Loading -> item { SkeletonRows(2) }
                is LoadState.Failed -> item { LoadFailed(current.offline, reloadAccount) }
                is LoadState.Content -> item {
                    val account = current.data
                    if (account == null) {
                        Card(Modifier.fillMaxWidth()) {
                            Text(
                                stringResource(R.string.no_credit_account),
                                Modifier.padding(16.dp),
                            )
                        }
                    } else {
                        Card(Modifier.fillMaxWidth()) {
                            Column(
                                Modifier.padding(16.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Text(
                                    stringResource(R.string.credit_balance),
                                    style = MaterialTheme.typography.titleMedium,
                                )
                                Text(
                                    Money.format(account.balanceCents, account.currencyCode),
                                    style = MaterialTheme.typography.headlineMedium,
                                    fontWeight = FontWeight.Bold,
                                )
                                Row(
                                    Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Text(stringResource(R.string.available))
                                    Text(Money.format(account.availableBalanceCents, account.currencyCode))
                                }
                                if (account.reservedCents > 0) {
                                    Row(
                                        Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                    ) {
                                        Text(stringResource(R.string.reserved))
                                        Text(Money.format(account.reservedCents, account.currencyCode))
                                    }
                                }
                                Text(
                                    stringResource(R.string.account_status, statusLabel(account.status)),
                                    style = MaterialTheme.typography.bodySmall,
                                )
                            }
                        }
                    }
                }
            }
            item {
                Text(
                    stringResource(R.string.recent_activity),
                    style = MaterialTheme.typography.titleLarge,
                    modifier = Modifier.padding(top = 12.dp),
                )
            }
            when (val current = txState) {
                LoadState.Loading -> item { SkeletonRows(3) }
                is LoadState.Failed -> item { LoadFailed(current.offline, reloadTx) }
                is LoadState.Content -> {
                    if (current.data.isEmpty()) {
                        item { Text(stringResource(R.string.no_transactions)) }
                    }
                    items(current.data, key = { "tx-${it.id}" }) { tx ->
                        Card(Modifier.fillMaxWidth()) {
                            Column(
                                Modifier.padding(16.dp),
                                verticalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                Row(
                                    Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Text(tx.description ?: tx.type)
                                    Text(Money.format(tx.amountCents, tx.currencyCode))
                                }
                                tx.status?.let { Text(statusLabel(it)) }
                                isoDate(tx.createdAt)?.let {
                                    Text(it, style = MaterialTheme.typography.bodySmall)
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
fun NotificationsScreen(api: CustomerApi, onRoute: (String) -> Unit, onUnreadChanged: () -> Unit) {
    val scope = rememberCoroutineScope()
    var items by remember { mutableStateOf<List<NotificationItem>?>(null) }
    var failedOffline by remember { mutableStateOf<Boolean?>(null) }
    var tick by remember { mutableStateOf(0) }
    androidx.compose.runtime.LaunchedEffect(tick) {
        try {
            items = api.notifications().items
            failedOffline = null
        } catch (e: com.oxsteed.auth.ApiException) {
            failedOffline = e.status == 0
        } catch (_: Exception) {
            failedOffline = false
        }
    }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { ScreenTitle(R.string.notifications) }
            if (items?.any { !it.isRead } == true) {
                TextButton(onClick = {
                    scope.launch {
                        try {
                            api.markAllNotificationsRead()
                            items = items?.map { it.copy(isRead = true) }
                            onUnreadChanged()
                        } catch (_: Exception) {
                            // Leave read state as the server has it; never fake it.
                        }
                    }
                }) { Text(stringResource(R.string.mark_all_read)) }
            }
            IconButton(onClick = { tick++ }) {
                Icon(Icons.Filled.Refresh, contentDescription = stringResource(R.string.refresh))
            }
        }
        val current = items
        when {
            current == null && failedOffline == null -> SkeletonRows()
            current == null -> LoadFailed(failedOffline == true) { tick++ }
            current.isEmpty() -> EmptyState(R.string.no_notifications)
            else -> LazyColumn(
                Modifier.fillMaxSize().padding(horizontal = 20.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                items(current, key = { "notif-${it.id}" }) { item ->
                    val route = DeepLinkRouter.routeFor(item.actionUrl)
                    Card(
                        Modifier.fillMaxWidth().clickable {
                            scope.launch {
                                if (!item.isRead) {
                                    try {
                                        api.markNotificationRead(item.id)
                                        items = items?.map {
                                            if (it.id == item.id) it.copy(isRead = true) else it
                                        }
                                        onUnreadChanged()
                                    } catch (_: Exception) {
                                        // Read state stays as the server has it.
                                    }
                                }
                                if (route != null) onRoute(route)
                            }
                        }
                    ) {
                        Column(
                            Modifier.padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Row(
                                Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text(
                                    item.title,
                                    style = MaterialTheme.typography.titleMedium,
                                    fontWeight = if (item.isRead) FontWeight.Normal else FontWeight.Bold,
                                    modifier = Modifier.weight(1f),
                                )
                                if (!item.isRead) {
                                    Text(
                                        stringResource(R.string.unread),
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.primary,
                                    )
                                }
                            }
                            item.body?.let { Text(it) }
                            isoDate(item.createdAt)?.let {
                                Text(it, style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
            }
        }
    }
}
