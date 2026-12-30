package com.oxsteed.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.oxsteed.R
import com.oxsteed.auth.ApiException
import com.oxsteed.core.FoodOrder
import com.oxsteed.core.Money
import com.oxsteed.core.MoneyLineKind
import com.oxsteed.core.moneyLines
import kotlinx.coroutines.launch

/**
 * Honest load state for every customer surface: skeleton while loading,
 * real content, a real empty state, or an error that says offline when the
 * network failed. A failed fetch never renders as empty or as zero.
 */
sealed interface LoadState<out T> {
    data object Loading : LoadState<Nothing>
    data class Content<T>(val data: T) : LoadState<T>
    data class Failed(val offline: Boolean) : LoadState<Nothing>
}

@Composable
fun <T> rememberLoad(key: Any?, loader: suspend () -> T): Pair<LoadState<T>, () -> Unit> {
    var reloadTick by remember { mutableIntStateOf(0) }
    var state by remember(key) { mutableStateOf<LoadState<T>>(LoadState.Loading) }
    LaunchedEffect(key, reloadTick) {
        state = LoadState.Loading
        state = try {
            LoadState.Content(loader())
        } catch (e: ApiException) {
            LoadState.Failed(offline = e.status == 0)
        } catch (_: Exception) {
            LoadState.Failed(offline = false)
        }
    }
    return state to { reloadTick++ }
}

data class PageBatch<T>(val items: List<T>, val nextCursor: String?)
data class PagedResult<T>(
    val state: LoadState<List<T>>, val hasMore: Boolean, val loadingMore: Boolean,
    val moreFailed: Boolean, val reload: () -> Unit, val loadMore: () -> Unit, val refreshRequired: Boolean = false,
)

@Composable
fun <T> rememberPaged(key: Any?, id: (T) -> String, orderMerged: (List<T>) -> List<T> = { it }, loader: suspend (String?) -> PageBatch<T>): PagedResult<T> {
    val scope = rememberCoroutineScope()
    var generation by remember(key) { mutableIntStateOf(0) }
    var state by remember(key) { mutableStateOf<LoadState<List<T>>>(LoadState.Loading) }
    var nextCursor by remember(key) { mutableStateOf<String?>(null) }
    var loadingMore by remember(key) { mutableStateOf(false) }
    var moreFailed by remember(key) { mutableStateOf(false) }
    var refreshRequired by remember(key) { mutableStateOf(false) }
    LaunchedEffect(key, generation) {
        state = LoadState.Loading
        nextCursor = null
        loadingMore = false
        moreFailed = false
        refreshRequired = false
        state = try {
            val page = loader(null)
            nextCursor = page.nextCursor
            LoadState.Content(page.items.distinctBy(id))
        } catch (e: ApiException) {
            LoadState.Failed(offline = e.status == 0)
        } catch (_: Exception) {
            LoadState.Failed(offline = false)
        }
    }
    return PagedResult(state, nextCursor != null, loadingMore, moreFailed, { generation++ }, loadMore@{
        if (refreshRequired) { generation++; return@loadMore }
        val cursor = nextCursor ?: return@loadMore
        if (loadingMore) return@loadMore
        val version = generation
        loadingMore = true
        moreFailed = false
        scope.launch {
            try {
                val page = loader(cursor)
                if (version == generation) {
                    val existing = (state as? LoadState.Content)?.data ?: emptyList()
                    if (page.nextCursor == cursor) throw ApiException(400, null)
                    state = LoadState.Content(orderMerged((existing + page.items).distinctBy(id)))
                    nextCursor = page.nextCursor
                }
            } catch (e: ApiException) {
                if (version == generation) {
                    moreFailed = true
                    refreshRequired = e.status == 400
                }
            } catch (_: Exception) {
                if (version == generation) moreFailed = true
            } finally {
                if (version == generation) loadingMore = false
            }
        }
    }, refreshRequired = refreshRequired)
}

@Composable
fun MorePageButton(loading: Boolean, failed: Boolean, refreshRequired: Boolean = false, onClick: () -> Unit) {
    Button(enabled = !loading, onClick = onClick, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
        Text(stringResource(if (refreshRequired) R.string.refresh else if (failed) R.string.retry else if (loading) R.string.loading else R.string.load_more))
    }
}

@Composable
fun SkeletonRows(rows: Int = 4) {
    Column(
        Modifier.fillMaxWidth().padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        repeat(rows) {
            Box(
                Modifier.fillMaxWidth().height(64.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(MaterialTheme.colorScheme.surfaceVariant)
            )
        }
    }
}

@Composable
fun LoadFailed(offline: Boolean, onRetry: () -> Unit) {
    Column(
        Modifier.fillMaxWidth().padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            stringResource(if (offline) R.string.offline_error else R.string.load_failed),
            style = MaterialTheme.typography.bodyLarge,
        )
        Button(onClick = onRetry, modifier = Modifier.heightIn(min = 48.dp)) {
            Text(stringResource(R.string.retry))
        }
    }
}

@Composable
fun EmptyState(textRes: Int) {
    Box(Modifier.fillMaxWidth().padding(20.dp)) {
        Text(stringResource(textRes), style = MaterialTheme.typography.bodyLarge)
    }
}

@Composable
fun ScreenTitle(titleRes: Int) {
    Text(
        stringResource(titleRes),
        style = MaterialTheme.typography.headlineMedium,
        modifier = Modifier.padding(horizontal = 20.dp, vertical = 16.dp),
    )
}

/** Localized label for a server status value; unknown values show as-is (server truth). */
@Composable
fun statusLabel(status: String): String = when (status) {
    "received" -> stringResource(R.string.status_received)
    "accepted" -> stringResource(R.string.status_accepted)
    "preparing" -> stringResource(R.string.status_preparing)
    "ready" -> stringResource(R.string.status_ready)
    "completed" -> stringResource(R.string.status_completed)
    "cancelled" -> stringResource(R.string.status_cancelled)
    "refunded" -> stringResource(R.string.status_refunded)
    "delivered" -> stringResource(R.string.status_delivered)
    "picked_up" -> stringResource(R.string.status_picked_up)
    "rejected" -> stringResource(R.string.status_rejected)
    "pending" -> stringResource(R.string.status_pending)
    "declined" -> stringResource(R.string.status_declined)
    "expired" -> stringResource(R.string.status_expired)
    "active" -> stringResource(R.string.status_active)
    "in_progress" -> stringResource(R.string.status_in_progress)
    "published" -> stringResource(R.string.status_published)
    "matched" -> stringResource(R.string.status_matched)
    "negotiating" -> stringResource(R.string.status_negotiating)
    "withdrawn" -> stringResource(R.string.status_withdrawn)
    "counter_proposed" -> stringResource(R.string.status_counter_proposed)
    "closed" -> stringResource(R.string.status_closed)
    else -> status
}

@Composable
fun paymentLabel(paymentStatus: String?): String? = when (paymentStatus) {
    "paid" -> stringResource(R.string.pay_paid)
    "unpaid" -> stringResource(R.string.pay_unpaid)
    "requires_payment" -> stringResource(R.string.pay_requires_payment)
    "failed" -> stringResource(R.string.pay_failed)
    "refunded" -> stringResource(R.string.pay_refunded)
    null -> null
    else -> paymentStatus
}

/**
 * Money breakdown before anyone confirms anything: who pays, who receives,
 * what OxSteed keeps and Bonus Credit earned only when the server stamped
 * them, and the payment state as timing truth. Lines the server did not
 * stamp hide instead of showing invented zeros.
 */
@Composable
fun MoneyBreakdownCard(order: FoodOrder) {
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(stringResource(R.string.money_breakdown), style = MaterialTheme.typography.titleMedium)
            order.moneyLines().forEach { line ->
                val label = when (line.kind) {
                    MoneyLineKind.SUBTOTAL -> stringResource(R.string.subtotal)
                    MoneyLineKind.DISCOUNT -> stringResource(R.string.discount)
                    MoneyLineKind.TAX -> stringResource(R.string.tax)
                    MoneyLineKind.SERVICE_FEE -> stringResource(R.string.service_fee)
                    MoneyLineKind.DELIVERY_FEE -> stringResource(R.string.delivery_fee)
                    MoneyLineKind.TIP -> stringResource(R.string.tip)
                    MoneyLineKind.TOTAL -> stringResource(R.string.total)
                }
                val bold = line.kind == MoneyLineKind.TOTAL
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(label, fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal)
                    Text(
                        Money.format(line.minorUnits, order.currencyCode),
                        fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal,
                    )
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(stringResource(R.string.you_pay))
                Text(Money.format(order.totalCents, order.currencyCode))
            }
            order.restaurantName?.let { name ->
                Text(stringResource(R.string.receives, name), style = MaterialTheme.typography.bodySmall)
            }
            order.platformFeeCents?.takeIf { it > 0 }?.let { fee ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(stringResource(R.string.oxsteed_keeps))
                    Text(Money.format(fee, order.currencyCode))
                }
            }
            order.bonusPaidMinor?.takeIf { it > 0 }?.let { bonus ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(stringResource(R.string.bonus_credit_earned))
                    Text(Money.format(bonus, order.currencyCode))
                }
            }
            paymentLabel(order.paymentStatus)?.let { label ->
                Text(label, style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}
