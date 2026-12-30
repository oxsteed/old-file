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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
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
import com.oxsteed.core.AttemptQueue
import com.oxsteed.core.AttemptState
import com.oxsteed.core.BookingDraft
import com.oxsteed.core.Cart
import com.oxsteed.core.CartLine
import com.oxsteed.core.CheckoutApi
import com.oxsteed.core.CheckoutInputs
import com.oxsteed.core.CheckoutPaymentMode
import com.oxsteed.core.CheckoutStore
import com.oxsteed.core.DeliveryAddress
import com.oxsteed.core.MenuItem
import com.oxsteed.core.Money
import com.oxsteed.core.MoneyLineKind
import com.oxsteed.core.OrderQuote
import com.oxsteed.core.PendingAttempt
import com.oxsteed.core.parseTipToMinor
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.Locale
import java.util.UUID

/**
 * Food checkout and booking creation (D-2560..D-2564). The server quote
 * is the only total ever shown; any edit invalidates it and the place
 * button stays disabled until a fresh quote for the exact current
 * inputs exists. Attempts persist before sending and retry with the
 * same idempotency key; offline is labeled waiting, never placed.
 */

@Composable
fun FoodScreen(
    api: CheckoutApi,
    store: CheckoutStore,
    userId: String,
    onRestaurant: (String) -> Unit,
) {
    var query by remember { mutableStateOf("") }
    var submitted by remember { mutableStateOf("") }
    val (state, reload) = rememberLoad(submitted) { api.restaurants(submitted) }
    Column(Modifier.fillMaxSize()) {
        ScreenTitle(R.string.restaurants)
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 20.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                label = { Text(stringResource(R.string.search_restaurants)) },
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
        PendingAttemptsCard(api, store, userId, kind = "food_order")
        when (val current = state) {
            LoadState.Loading -> SkeletonRows()
            is LoadState.Failed -> LoadFailed(current.offline, reload)
            is LoadState.Content -> {
                if (current.data.isEmpty()) {
                    EmptyState(R.string.no_restaurants)
                } else {
                    LazyColumn(
                        Modifier.fillMaxSize().padding(horizontal = 20.dp, vertical = 12.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        items(current.data, key = { "restaurant-${it.id}" }) { restaurant ->
                            Card(
                                Modifier.fillMaxWidth()
                                    .clickable { onRestaurant(restaurant.id) },
                            ) {
                                Column(
                                    Modifier.padding(16.dp),
                                    verticalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    Text(
                                        restaurant.name,
                                        style = MaterialTheme.typography.titleMedium,
                                    )
                                    restaurant.description?.let { Text(it) }
                                    restaurant.city?.let {
                                        Text(it, style = MaterialTheme.typography.bodySmall)
                                    }
                                    restaurant.rating?.takeIf { restaurant.reviewCount > 0 }?.let {
                                        Text(
                                            stringResource(
                                                R.string.rating_reviews,
                                                String.format(Locale.getDefault(), "%.1f", it),
                                                restaurant.reviewCount,
                                            ),
                                            style = MaterialTheme.typography.bodySmall,
                                        )
                                    }
                                    restaurant.prepTimeMin?.let {
                                        Text(
                                            stringResource(R.string.prep_minutes, it),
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
    }
}

/**
 * Waiting/failed attempts of one kind, with same-key retry. Discard
 * only removes the phone record and says so; it never claims the
 * server record is gone.
 */
@Composable
fun PendingAttemptsCard(
    api: CheckoutApi,
    store: CheckoutStore,
    userId: String,
    kind: String,
    targetId: String? = null,
    matches: (PendingAttempt) -> Boolean = { true },
    currentCart: (() -> List<CartLine>)? = null,
    onResolved: (PendingAttempt, String, List<CartLine>?) -> Unit = { _, _, _ -> },
    onChanged: () -> Unit = {},
) {
    val scope = rememberCoroutineScope()
    fun readAttempts() = store.loadAttempts(userId).filter { it.kind == kind && (targetId == null || it.targetId == targetId) && matches(it) }
    var attempts by remember(userId, kind, targetId) {
        mutableStateOf(readAttempts())
    }
    var busyId by remember { mutableStateOf<String?>(null) }
    var receiptId by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(userId, kind, targetId) {
        attempts = readAttempts()
    }
    if (attempts.isEmpty() && receiptId == null) return
    fun persist(transform: (List<PendingAttempt>) -> List<PendingAttempt>) {
        store.saveAttempts(userId, transform(store.loadAttempts(userId)))
        attempts = readAttempts()
        onChanged()
    }
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (attempts.isNotEmpty()) Text(stringResource(R.string.pending_attempts), style = MaterialTheme.typography.titleMedium)
        receiptId?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
        attempts.forEach { attempt ->
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(attempt.targetName, style = MaterialTheme.typography.titleSmall)
                    if (attempt.totalCents != null && attempt.currencyCode != null) {
                        Text(Money.format(attempt.totalCents, attempt.currencyCode))
                    }
                    Text(
                        stringResource(
                            if (attempt.state == AttemptState.WAITING) {
                                R.string.attempt_waiting
                            } else {
                                R.string.attempt_failed
                            },
                        ),
                        style = MaterialTheme.typography.bodySmall,
                    )
                    attempt.failureMessage?.let {
                        Text(it, style = MaterialTheme.typography.bodySmall)
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            onClick = {
                                busyId = attempt.clientId
                                scope.launch {
                                    try {
                                        if (kind == "food_order") {
                                            val placed = api.placeOrder(attempt)
                                            val remaining = store.resolveFoodAttempt(userId, attempt, currentCart?.invoke())
                                            attempts = readAttempts()
                                            receiptId = placed.order.id
                                            onResolved(attempt, placed.order.id, remaining)
                                            onChanged()
                                        } else {
                                            val booking = api.createBooking(attempt)
                                            persist { AttemptQueue.remove(it, attempt.clientId) }
                                            receiptId = booking.id
                                            onResolved(attempt, booking.id, null)
                                        }
                                    } catch (e: ApiException) {
                                        if (AttemptQueue.stateAfter(e.status) == AttemptState.FAILED) {
                                            persist { AttemptQueue.markFailed(it, attempt.clientId, e.serverMessage) }
                                        }
                                    } catch (_: Exception) {
                                        // Unknown outcome: stays waiting, same key.
                                    } finally {
                                        busyId = null
                                    }
                                }
                            },
                            enabled = busyId == null,
                            modifier = Modifier.heightIn(min = 48.dp),
                        ) { Text(stringResource(R.string.retry_same)) }
                        OutlinedButton(
                            onClick = {
                                persist { AttemptQueue.remove(it, attempt.clientId) }
                            },
                            enabled = busyId == null && attempt.state == AttemptState.FAILED,
                            modifier = Modifier.heightIn(min = 48.dp),
                        ) { Text(stringResource(R.string.discard_attempt)) }
                    }
                    Text(
                        stringResource(R.string.discard_warning),
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            }
        }
    }
}

@Composable
fun RestaurantScreen(
    api: CheckoutApi,
    store: CheckoutStore,
    userId: String,
    restaurantId: String,
    online: Boolean,
    onBack: () -> Unit,
    onPlaced: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val (menuState, reloadMenu) = rememberLoad(restaurantId) { api.restaurantMenu(restaurantId) }
    var cart by remember(restaurantId, userId) {
        mutableStateOf(store.loadCart(userId, restaurantId))
    }
    val selections = remember(restaurantId) { mutableStateMapOf<String, Set<String>>() }
    var fulfillment by remember(restaurantId) { mutableStateOf("pickup") }
    var paymentMode by remember(restaurantId) {
        mutableStateOf(CheckoutPaymentMode.PayAtRestaurant)
    }
    var tipText by remember(restaurantId) { mutableStateOf("") }
    var promoCode by remember(restaurantId) { mutableStateOf("") }
    var kitchenNotes by remember(restaurantId) { mutableStateOf("") }
    var address by remember(restaurantId) { mutableStateOf(DeliveryAddress()) }
    var quote by remember(restaurantId) { mutableStateOf<OrderQuote?>(null) }
    var quoteError by remember(restaurantId) { mutableStateOf<String?>(null) }
    var quoting by remember(restaurantId) { mutableStateOf(false) }
    var placing by remember(restaurantId) { mutableStateOf(false) }
    var placedMessage by remember(restaurantId) { mutableStateOf<String?>(null) }
    var attemptTick by remember(restaurantId) { mutableStateOf(0) }

    LaunchedEffect(cart) { store.saveCart(userId, restaurantId, cart) }
    val unresolved = remember(attemptTick, userId, restaurantId) {
        store.loadAttempts(userId).any { it.kind == "food_order" && it.targetId == restaurantId }
    }

    val menu = (menuState as? LoadState.Content)?.data
    val currency = menu?.restaurant?.currencyCode ?: ""
    val tipCents = parseTipToMinor(tipText, currency)
    val inputs = CheckoutInputs(
        restaurantId = restaurantId,
        lines = cart,
        fulfillmentType = fulfillment,
        paymentMode = paymentMode,
        tipCents = tipCents ?: 0L,
        discountCode = promoCode,
        deliveryAddress = if (fulfillment == "delivery") address else null,
        kitchenNotes = kitchenNotes,
    )
    val fingerprint = inputs.fingerprint
    val canQuote = cart.isNotEmpty() && tipCents != null &&
        (fulfillment != "delivery" || address.isComplete)

    // Any priced-input change invalidates the quote immediately; the
    // fresh quote is debounced like the web checkout.
    LaunchedEffect(fingerprint, online, canQuote) {
        quote = null
        quoteError = null
        if (!canQuote || !online) {
            quoting = false
            return@LaunchedEffect
        }
        quoting = true
        delay(450)
        try {
            val fresh = api.quote(inputs)
            // If the chosen mode cannot complete here, switch to one
            // that can; the fingerprint change re-quotes honestly.
            val completable = CheckoutPaymentMode.completable(fresh.supportedModes)
            if (completable.isNotEmpty() && paymentMode !in completable) {
                paymentMode = completable.first()
            } else {
                quote = fresh
            }
        } catch (e: ApiException) {
            quoteError = e.serverMessage
        } catch (_: Exception) {
            quoteError = null
        } finally {
            quoting = false
        }
    }

    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(onClick = onBack) {
                Icon(
                    Icons.AutoMirrored.Filled.ArrowBack,
                    contentDescription = stringResource(R.string.back),
                )
            }
            Text(
                menu?.restaurant?.name ?: stringResource(R.string.restaurants),
                style = MaterialTheme.typography.headlineSmall,
                modifier = Modifier.weight(1f),
            )
            IconButton(onClick = reloadMenu) {
                Icon(Icons.Filled.Refresh, contentDescription = stringResource(R.string.refresh))
            }
        }
        when (val current = menuState) {
            LoadState.Loading -> SkeletonRows()
            is LoadState.Failed -> LoadFailed(current.offline, reloadMenu)
            is LoadState.Content -> {
                val data = current.data
                val offeredModes = data.restaurant.fulfillmentModes
                    .filter { it == "pickup" || it == "delivery" }
                    .ifEmpty { listOf("pickup") }
                LaunchedEffect(offeredModes) {
                    if (fulfillment !in offeredModes) fulfillment = offeredModes.first()
                }
                LazyColumn(
                    Modifier.fillMaxSize().padding(horizontal = 20.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    item {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            data.restaurant.description?.let { Text(it) }
                            data.restaurant.city?.let {
                                Text(it, style = MaterialTheme.typography.bodySmall)
                            }
                            Text(
                                stringResource(R.string.menu),
                                style = MaterialTheme.typography.titleLarge,
                                modifier = Modifier.padding(top = 8.dp),
                            )
                        }
                    }
                    if (data.items.isEmpty()) {
                        item { Text(stringResource(R.string.no_menu_items)) }
                    }
                    items(data.items, key = { "menu-${it.id}" }) { item ->
                        MenuItemRow(
                            item = item,
                            selected = selections[item.id] ?: emptySet(),
                            onToggle = { optionId ->
                                val currentSelection = selections[item.id] ?: emptySet()
                                selections[item.id] = if (optionId in currentSelection) {
                                    currentSelection - optionId
                                } else {
                                    currentSelection + optionId
                                }
                            },
                            onAdd = {
                                val picked = selections[item.id] ?: emptySet()
                                val options = item.modifierGroups
                                    .flatMap { it.options }
                                    .filter { it.id in picked }
                                cart = Cart.add(
                                    cart,
                                    CartLine(
                                        menuItemId = item.id,
                                        name = item.name,
                                        quantity = 1,
                                        modifierIds = options.map { it.id },
                                        modifierNames = options.map { it.name },
                                    ),
                                )
                            },
                        )
                    }
                    item {
                        CheckoutSection(
                            cart = cart,
                            currency = currency,
                            onQuantity = { key, qty -> cart = Cart.setQuantity(cart, key, qty) },
                            offeredModes = offeredModes,
                            fulfillment = fulfillment,
                            onFulfillment = { fulfillment = it },
                            address = address,
                            onAddress = { address = it },
                            tipText = tipText,
                            onTip = { tipText = it },
                            tipInvalid = tipCents == null,
                            promoCode = promoCode,
                            onPromo = { promoCode = it },
                            kitchenNotes = kitchenNotes,
                            onNotes = { kitchenNotes = it },
                            paymentMode = paymentMode,
                            onPaymentMode = { paymentMode = it },
                            quote = quote,
                            quoting = quoting,
                            quoteError = quoteError,
                            online = online,
                            canQuote = canQuote,
                            placing = placing || unresolved,
                            placedMessage = placedMessage,
                            restaurantName = data.restaurant.name,
                            onPlace = {
                                val freshQuote = quote ?: return@CheckoutSection
                                if (freshQuote.inputsFingerprint != fingerprint ||
                                    freshQuote.isExpired() || placing || store.loadAttempts(userId).any { it.kind == "food_order" && it.targetId == restaurantId }
                                ) {
                                    return@CheckoutSection
                                }
                                placing = true
                                val attempt = PendingAttempt(
                                    kind = "food_order",
                                    clientId = UUID.randomUUID().toString(),
                                    targetId = restaurantId,
                                    targetName = data.restaurant.name,
                                    payloadJson = inputs.orderPayload(freshQuote.quoteId).toString(),
                                    totalCents = freshQuote.totalCents,
                                    currencyCode = freshQuote.currencyCode,
                                    createdAtMillis = System.currentTimeMillis(),
                                )
                                // Persist before sending: an unknown
                                // outcome retries with this same key.
                                scope.launch {
                                    try {
                                        store.saveAttempts(userId, AttemptQueue.enqueue(store.loadAttempts(userId), attempt))
                                        val placed = api.placeOrder(attempt)
                                        cart = store.resolveFoodAttempt(userId, attempt, cart)
                                        attemptTick++
                                        quote = null
                                        placedMessage = placed.order.id
                                    } catch (e: ApiException) {
                                        if (AttemptQueue.stateAfter(e.status) ==
                                            AttemptState.FAILED
                                        ) {
                                            store.saveAttempts(
                                                userId,
                                                AttemptQueue.markFailed(
                                                    store.loadAttempts(userId),
                                                    attempt.clientId,
                                                    e.serverMessage,
                                                ),
                                            )
                                        }
                                        attemptTick++
                                    } catch (_: Exception) {
                                        attemptTick++
                                    } finally {
                                        placing = false
                                    }
                                }
                            },
                            onViewOrders = onPlaced,
                        )
                    }
                    item {
                        // Re-read attempts after a place outcome.
                        key(attemptTick) {
                            PendingAttemptsCard(api, store, userId, kind = "food_order", targetId = restaurantId,
                                currentCart = { cart }, onResolved = { _, orderId, remaining ->
                                    cart = remaining ?: cart
                                    quote = null
                                    placedMessage = orderId
                                }, onChanged = { attemptTick++ })
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun key(tick: Int, content: @Composable () -> Unit) {
    androidx.compose.runtime.key(tick) { content() }
}

@Composable
private fun MenuItemRow(
    item: MenuItem,
    selected: Set<String>,
    onToggle: (String) -> Unit,
    onAdd: () -> Unit,
) {
    val valid = Cart.modifiersValid(item, selected)
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(item.name, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                Text(Money.format(item.priceCents, item.currencyCode))
            }
            item.categoryName?.let {
                Text(it, style = MaterialTheme.typography.bodySmall)
            }
            item.description?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
            if (!item.isAvailable) {
                Text(
                    stringResource(R.string.unavailable),
                    color = MaterialTheme.colorScheme.error,
                    style = MaterialTheme.typography.bodySmall,
                )
            }
            item.modifierGroups.forEach { group ->
                Text(
                    group.name + if (group.effectiveMin > 0) {
                        " · " + stringResource(R.string.choose_options)
                    } else {
                        ""
                    },
                    style = MaterialTheme.typography.bodySmall,
                    fontWeight = FontWeight.Bold,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    group.options.filter { it.isAvailable }.forEach { option ->
                        FilterChip(
                            selected = option.id in selected,
                            onClick = { onToggle(option.id) },
                            label = {
                                Text(
                                    if (option.priceDeltaCents > 0) {
                                        option.name + " +" +
                                            Money.format(option.priceDeltaCents, item.currencyCode)
                                    } else {
                                        option.name
                                    },
                                )
                            },
                        )
                    }
                }
            }
            if (item.isAvailable && !valid) {
                Text(
                    stringResource(R.string.required_options),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.error,
                )
            }
            Button(
                onClick = onAdd,
                enabled = item.isAvailable && valid,
                modifier = Modifier.heightIn(min = 48.dp),
            ) { Text(stringResource(R.string.add_to_cart)) }
        }
    }
}

@Composable
private fun CheckoutSection(
    cart: List<CartLine>,
    currency: String,
    onQuantity: (String, Int) -> Unit,
    offeredModes: List<String>,
    fulfillment: String,
    onFulfillment: (String) -> Unit,
    address: DeliveryAddress,
    onAddress: (DeliveryAddress) -> Unit,
    tipText: String,
    onTip: (String) -> Unit,
    tipInvalid: Boolean,
    promoCode: String,
    onPromo: (String) -> Unit,
    kitchenNotes: String,
    onNotes: (String) -> Unit,
    paymentMode: CheckoutPaymentMode,
    onPaymentMode: (CheckoutPaymentMode) -> Unit,
    quote: OrderQuote?,
    quoting: Boolean,
    quoteError: String?,
    online: Boolean,
    canQuote: Boolean,
    placing: Boolean,
    placedMessage: String?,
    restaurantName: String,
    onPlace: () -> Unit,
    onViewOrders: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(stringResource(R.string.your_cart), style = MaterialTheme.typography.titleLarge)
        if (placedMessage != null) {
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        stringResource(R.string.order_placed),
                        style = MaterialTheme.typography.titleMedium,
                    )
                    Text(
                        stringResource(
                            R.string.order_number_status,
                            placedMessage,
                            statusLabel("received"),
                        ),
                    )
                    Button(
                        onClick = onViewOrders,
                        modifier = Modifier.heightIn(min = 48.dp),
                    ) { Text(stringResource(R.string.view_my_orders)) }
                }
            }
        }
        if (cart.isEmpty()) {
            Text(stringResource(R.string.cart_empty))
        } else {
            Text(
                stringResource(R.string.cart_saved_phone),
                style = MaterialTheme.typography.bodySmall,
            )
            cart.forEach { line ->
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(line.name, style = MaterialTheme.typography.titleSmall)
                        if (line.modifierNames.isNotEmpty()) {
                            Text(
                                line.modifierNames.joinToString(", "),
                                style = MaterialTheme.typography.bodySmall,
                            )
                        }
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            OutlinedButton(
                                onClick = { onQuantity(line.key, line.quantity - 1) },
                                modifier = Modifier.heightIn(min = 48.dp),
                            ) { Text(stringResource(R.string.decrease)) }
                            Text(stringResource(R.string.quantity, line.quantity))
                            OutlinedButton(
                                onClick = { onQuantity(line.key, line.quantity + 1) },
                                modifier = Modifier.heightIn(min = 48.dp),
                            ) { Text(stringResource(R.string.increase)) }
                        }
                    }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                offeredModes.forEach { mode ->
                    FilterChip(
                        selected = fulfillment == mode,
                        onClick = { onFulfillment(mode) },
                        label = {
                            Text(
                                stringResource(
                                    if (mode == "delivery") R.string.delivery else R.string.pickup,
                                ),
                            )
                        },
                    )
                }
            }
            if (fulfillment == "delivery") {
                Text(
                    stringResource(R.string.delivery_address),
                    style = MaterialTheme.typography.titleMedium,
                )
                OutlinedTextField(
                    value = address.line1,
                    onValueChange = { onAddress(address.copy(line1 = it)) },
                    label = { Text(stringResource(R.string.address_line1)) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = address.city,
                    onValueChange = { onAddress(address.copy(city = it)) },
                    label = { Text(stringResource(R.string.city)) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = address.state,
                    onValueChange = { onAddress(address.copy(state = it)) },
                    label = { Text(stringResource(R.string.state_region)) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = address.zip,
                    onValueChange = { onAddress(address.copy(zip = it)) },
                    label = { Text(stringResource(R.string.postal_code)) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = address.instructions,
                    onValueChange = { onAddress(address.copy(instructions = it)) },
                    label = { Text(stringResource(R.string.delivery_instructions)) },
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            OutlinedTextField(
                value = tipText,
                onValueChange = onTip,
                label = { Text(stringResource(R.string.tip_optional)) },
                singleLine = true,
                isError = tipInvalid,
                modifier = Modifier.fillMaxWidth(),
            )
            if (tipInvalid) {
                Text(
                    stringResource(R.string.tip_invalid),
                    color = MaterialTheme.colorScheme.error,
                    style = MaterialTheme.typography.bodySmall,
                )
            }
            OutlinedTextField(
                value = promoCode,
                onValueChange = onPromo,
                label = { Text(stringResource(R.string.promo_code)) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = kitchenNotes,
                onValueChange = onNotes,
                label = { Text(stringResource(R.string.kitchen_notes)) },
                modifier = Modifier.fillMaxWidth(),
            )
            Text(
                stringResource(R.string.payment_method),
                style = MaterialTheme.typography.titleMedium,
            )
            val completable = quote?.let {
                CheckoutPaymentMode.completable(it.supportedModes)
            }
            if (quote != null && completable.isNullOrEmpty()) {
                Text(
                    stringResource(R.string.no_completable_payment),
                    color = MaterialTheme.colorScheme.error,
                )
            } else {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    (completable ?: listOf(paymentMode)).forEach { mode ->
                        FilterChip(
                            selected = paymentMode == mode,
                            onClick = { onPaymentMode(mode) },
                            label = {
                                Text(
                                    stringResource(
                                        when (mode) {
                                            CheckoutPaymentMode.PayAtRestaurant ->
                                                R.string.pay_at_restaurant
                                            CheckoutPaymentMode.OxSteedCredit ->
                                                R.string.pay_oxsteed_credit
                                            CheckoutPaymentMode.RestaurantCredit ->
                                                R.string.pay_restaurant_credit
                                        },
                                    ),
                                )
                            },
                        )
                    }
                }
            }
            when {
                !online -> Text(
                    stringResource(R.string.offline_error),
                    color = MaterialTheme.colorScheme.error,
                )
                quoting -> Text(stringResource(R.string.getting_quote))
                quote != null && quote.isExpired() -> Text(
                    stringResource(R.string.quote_expired),
                    color = MaterialTheme.colorScheme.error,
                )
                quote != null -> QuoteBreakdownCard(quote, restaurantName)
                canQuote -> Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        stringResource(R.string.quote_failed),
                        color = MaterialTheme.colorScheme.error,
                    )
                    quoteError?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                }
            }
            val placeEnabled = quote != null && !quote.isExpired() && !placing &&
                completable?.contains(paymentMode) == true
            Button(
                onClick = onPlace,
                enabled = placeEnabled,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
            ) {
                Text(
                    if (placing) {
                        stringResource(R.string.placing_order)
                    } else if (quote != null) {
                        stringResource(
                            R.string.place_order,
                            Money.format(quote.totalCents, quote.currencyCode),
                        )
                    } else {
                        stringResource(R.string.getting_quote)
                    },
                )
            }
            Text(
                stringResource(R.string.powered_by),
                style = MaterialTheme.typography.bodySmall,
            )
        }
    }
}

@Composable
private fun QuoteBreakdownCard(quote: OrderQuote, restaurantName: String) {
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                stringResource(R.string.money_breakdown),
                style = MaterialTheme.typography.titleMedium,
            )
            quote.moneyLines().forEach { line ->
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
                        Money.format(line.minorUnits, quote.currencyCode),
                        fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal,
                    )
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(stringResource(R.string.you_pay))
                Text(Money.format(quote.totalCents, quote.currencyCode))
            }
            Text(
                stringResource(R.string.receives, restaurantName),
                style = MaterialTheme.typography.bodySmall,
            )
            quote.cashbackBonusMinor?.let { bonus ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(stringResource(R.string.cashback_preview))
                    Text(Money.format(bonus, quote.currencyCode))
                }
            }
            quote.estimatedReadyMinutes?.let {
                Text(
                    stringResource(R.string.estimated_ready, it),
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
    }
}

@Composable
fun BookingScreen(
    api: CheckoutApi,
    store: CheckoutStore,
    userId: String,
    providerKind: String,
    providerId: String,
    providerName: String,
    onBack: () -> Unit,
    onSent: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var serviceName by remember(providerId) { mutableStateOf("") }
    var date by remember(providerId) { mutableStateOf("") }
    var start by remember(providerId) { mutableStateOf("") }
    var end by remember(providerId) { mutableStateOf("") }
    var location by remember(providerId) { mutableStateOf("") }
    var details by remember(providerId) { mutableStateOf("") }
    var requestOnly by remember(providerId) { mutableStateOf(false) }
    var sending by remember(providerId) { mutableStateOf(false) }
    var sent by remember(providerId) { mutableStateOf(false) }
    var resolvedBooking by remember(providerId) { mutableStateOf<String?>(null) }
    var showInvalid by remember(providerId) { mutableStateOf(false) }
    var attemptTick by remember(providerKind, providerId) { mutableStateOf(0) }
    fun currentDraft() = BookingDraft(providerKind, providerId, providerName, serviceName, date.trim(), start.trim(), end.trim(), location, details, requestOnly)
    fun sameProvider(attempt: PendingAttempt): Boolean = runCatching {
        val payload = org.json.JSONObject(attempt.payloadJson)
        attempt.targetId == providerId && payload.has(if (providerKind == "business") "businessId" else "helperId")
    }.getOrDefault(false)
    fun sameDraft(attempt: PendingAttempt): Boolean = sameProvider(attempt) && runCatching {
        org.json.JSONObject(attempt.payloadJson).toString() == currentDraft().payload(attempt.clientId).toString()
    }.getOrDefault(false)
    val unresolved = remember(attemptTick, userId, providerKind, providerId) {
        store.loadAttempts(userId).any { it.kind == "booking" && sameProvider(it) }
    }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 12.dp),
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
                stringResource(R.string.book_with, providerName),
                style = MaterialTheme.typography.headlineSmall,
            )
        }
        if (sent) {
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(stringResource(R.string.booking_sent))
                    Button(
                        onClick = onSent,
                        modifier = Modifier.heightIn(min = 48.dp),
                    ) { Text(stringResource(R.string.view_my_orders)) }
                }
            }
        }
        OutlinedTextField(
            value = serviceName,
            onValueChange = { serviceName = it },
            label = { Text(stringResource(R.string.service_needed)) },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = date,
            onValueChange = { date = it },
            label = { Text(stringResource(R.string.booking_date)) },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilterChip(
                selected = !requestOnly,
                onClick = { requestOnly = false },
                label = { Text(stringResource(R.string.start_time)) },
            )
            FilterChip(
                selected = requestOnly,
                onClick = { requestOnly = true },
                label = { Text(stringResource(R.string.request_only)) },
            )
        }
        if (!requestOnly) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = start,
                    onValueChange = { start = it },
                    label = { Text(stringResource(R.string.start_time)) },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                )
                OutlinedTextField(
                    value = end,
                    onValueChange = { end = it },
                    label = { Text(stringResource(R.string.end_time)) },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                )
            }
        }
        OutlinedTextField(
            value = location,
            onValueChange = { location = it },
            label = { Text(stringResource(R.string.service_location)) },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = details,
            onValueChange = { details = it },
            label = { Text(stringResource(R.string.booking_details)) },
            modifier = Modifier.fillMaxWidth(),
        )
        Text(
            stringResource(R.string.booking_no_charge),
            style = MaterialTheme.typography.bodySmall,
        )
        resolvedBooking?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
        if (showInvalid) {
            Text(
                stringResource(R.string.booking_invalid),
                color = MaterialTheme.colorScheme.error,
            )
        }
        Button(
            onClick = {
                if (sending || store.loadAttempts(userId).any { it.kind == "booking" && sameProvider(it) }) return@Button
                val draft = currentDraft()
                if (!BookingDraft.isValid(draft)) {
                    showInvalid = true
                    return@Button
                }
                showInvalid = false
                sending = true
                val clientId = UUID.randomUUID().toString()
                val attempt = PendingAttempt(
                    kind = "booking",
                    clientId = clientId,
                    targetId = providerId,
                    targetName = providerName,
                    payloadJson = draft.payload(clientId).toString(),
                    totalCents = null,
                    currencyCode = null,
                    createdAtMillis = System.currentTimeMillis(),
                )
                scope.launch {
                    try {
                        store.saveAttempts(userId, AttemptQueue.enqueue(store.loadAttempts(userId), attempt))
                        val booking = api.createBooking(attempt)
                        resolvedBooking = booking.id
                        store.saveAttempts(
                            userId,
                            AttemptQueue.remove(store.loadAttempts(userId), clientId),
                        )
                        if (sameDraft(attempt)) sent = true
                        attemptTick++
                    } catch (e: ApiException) {
                        if (AttemptQueue.stateAfter(e.status) == AttemptState.FAILED) {
                            store.saveAttempts(
                                userId,
                                AttemptQueue.markFailed(
                                    store.loadAttempts(userId), clientId, e.serverMessage,
                                ),
                            )
                        }
                        attemptTick++
                    } catch (_: Exception) {
                        attemptTick++
                    } finally {
                        sending = false
                    }
                }
            },
            enabled = !sending && !unresolved,
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
        ) {
            Text(
                stringResource(
                    if (sending) R.string.sending_booking else R.string.send_booking,
                ),
            )
        }
        key(attemptTick) {
            PendingAttemptsCard(api, store, userId, kind = "booking", targetId = providerId, matches = { sameProvider(it) },
                onResolved = { attempt, bookingId, _ -> resolvedBooking = bookingId; if (sameDraft(attempt)) sent = true }, onChanged = { attemptTick++ })
        }
        TextButton(onClick = onBack) { Text(stringResource(R.string.back)) }
    }
}
