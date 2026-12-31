package com.oxsteed

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AccountBalanceWallet
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Place
import androidx.compose.material.icons.filled.ReceiptLong
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Work
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.oxsteed.auth.AuthUser
import com.oxsteed.auth.Persona
import com.oxsteed.auth.SessionManager
import com.oxsteed.auth.SessionState
import com.oxsteed.core.CheckoutApi
import com.oxsteed.core.CheckoutStore
import com.oxsteed.core.CustomerApi
import com.oxsteed.core.EarnerApi
import com.oxsteed.core.LocalEconomyApi
import com.oxsteed.core.OperatorApi
import com.oxsteed.core.OperatorQueueStore
import com.oxsteed.core.LocalEconomyStore
import com.oxsteed.core.DeepLinkRouter
import com.oxsteed.core.FoodOrder
import com.oxsteed.core.Money
import com.oxsteed.core.PendingMessageStore
import com.oxsteed.core.connectivityFlow
import com.oxsteed.push.PushRegistrars
import com.oxsteed.ui.AuthScreen
import com.oxsteed.ui.BookingScreen
import com.oxsteed.ui.FoodScreen
import com.oxsteed.ui.PendingAttemptsCard
import com.oxsteed.ui.RestaurantScreen
import com.oxsteed.ui.StationConfirmScreen
import com.oxsteed.ui.WorkScreen
import com.oxsteed.ui.ConversationScreen
import com.oxsteed.ui.ConversationsScreen
import com.oxsteed.ui.DiscoverScreen
import com.oxsteed.ui.LoadState
import com.oxsteed.ui.LocalEconomyScreen
import com.oxsteed.ui.NotificationsScreen
import com.oxsteed.ui.OrderDetailScreen
import com.oxsteed.ui.OrdersScreen
import com.oxsteed.core.AppVersionGate
import com.oxsteed.core.checkAppVersion
import com.oxsteed.ui.WalletScreen
import com.oxsteed.ui.rememberLoad
import com.oxsteed.ui.theme.OxSteedTheme
import androidx.compose.runtime.key
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay

class MainActivity : ComponentActivity() {
    private data class LinkEvent(val url: String, val sequence: Long)
    private var linkSequence = 0L
    private val deepLinkState = mutableStateOf<LinkEvent?>(null)
    private fun acceptLink(intent: Intent?) { deepLinkState.value = linkFrom(intent)?.let { LinkEvent(it, ++linkSequence) } }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        PushRegistrars.ensureChannels(this)
        val session = SessionManager(applicationContext)
        acceptLink(intent)
        setContent {
            OxSteedTheme {
                val deepLink by deepLinkState
                OxSteedApp(session, deepLink?.url, deepLink?.sequence ?: 0L) { sequence ->
                    if (deepLinkState.value?.sequence == sequence) deepLinkState.value = null
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        acceptLink(intent)
    }

    private fun linkFrom(intent: Intent?): String? =
        intent?.getStringExtra(EXTRA_DEEP_LINK) ?: intent?.data?.toString()

    companion object {
        const val EXTRA_DEEP_LINK = "deep_link"
    }
}

data class Tab(val route: String, val labelRes: Int, val icon: ImageVector)

@Composable
fun OxSteedApp(session: SessionManager, deepLink: String? = null, linkSequence: Long = 0L, onLinkConsumed: (Long) -> Unit = {}) {
    val state by session.state.collectAsState()
    val scope = rememberCoroutineScope()
    var versionGate by remember { mutableStateOf(AppVersionGate(false, null)) }
    val context = LocalContext.current
    LaunchedEffect(Unit) {
        versionGate = checkAppVersion()
        session.restore()
    }
    if (versionGate.updateRequired) {
        Column(
            Modifier.fillMaxSize().padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Text(stringResource(R.string.update_required))
            val url = versionGate.updateUrl?.takeIf { android.net.Uri.parse(it).scheme == "https" }
                ?: "https://play.google.com/store/apps/details?id=" + context.packageName
            Button(onClick = {
                try { context.startActivity(Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url))) } catch (_: Exception) { /* Retry remains available. */ }
            }) { Text(stringResource(R.string.update_now)) }
            Button(onClick = { scope.launch { val checked = checkAppVersion(); if (checked.updateRequired) versionGate = checked } }) { Text(stringResource(R.string.retry)) }
        }
        return
    }

    when (val current = state) {
        SessionState.Restoring -> Column(
            Modifier.fillMaxSize().padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            CircularProgressIndicator()
            Text(stringResource(R.string.restoring_session))
        }
        SessionState.RestorePending -> Column(
            Modifier.fillMaxSize().padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Text(stringResource(R.string.session_restore_offline))
            Button(onClick = { scope.launch { session.restore() } }) {
                Text(stringResource(R.string.retry))
            }
        }
        SessionState.SignedOut -> AuthScreen(session) { /* state flow drives UI */ }
        is SessionState.SignedIn -> key(current.user.id) {
            SignedInShell(session, current.user, deepLink, linkSequence, onLinkConsumed) {
                onLinkConsumed(linkSequence)
                scope.launch { session.logout() }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SignedInShell(
    session: SessionManager,
    user: AuthUser,
    deepLink: String?,
    linkSequence: Long,
    onLinkConsumed: (Long) -> Unit,
    onSignOut: () -> Unit,
) {
    val nav = rememberNavController()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val api = remember(session, user.id) { CustomerApi(session.forAccount(user.id)) }
    val checkoutApi = remember(api) { CheckoutApi(api) }
    val earnerApi = remember(api) { EarnerApi(api) }
    val operatorApi = remember(api) { OperatorApi(api) }
    val operatorQueueStore = remember(context) {
        OperatorQueueStore(context.applicationContext)
    }
    val checkoutStore = remember(context) { CheckoutStore(context.applicationContext) }
    val localEconomyApi = remember(api) { LocalEconomyApi(api) }
    val localEconomyStore = remember(context) {
        LocalEconomyStore(context.applicationContext)
    }
    // Invite-only unseen (D-2523): the local services tab exists only
    // after the server proves this account is invited. Offline or
    // uninvited, there is no tab, teaser or deep link.
    val onlineForProbe by remember(context) {
        connectivityFlow(context.applicationContext)
    }.collectAsState(initial = true)
    val (localEconomyState, _) = rememberLoad(onlineForProbe) {
        localEconomyApi.available()
    }
    val localEconomyAvailable =
        (localEconomyState as? LoadState.Content)?.data == true
    // Operator surfaces are server-proven only (D-2880): the Work tab
    // and its runner/dispatch/portal/station sections exist only after
    // workspaces or stations prove this account operates them. Offline
    // or unproven, nothing of the surface shows.
    val (operatorState, reloadOperator) = rememberLoad(onlineForProbe) { operatorApi.access() }
    var probeFailures by remember(user.id) { mutableIntStateOf(0) }
    LaunchedEffect(operatorState, onlineForProbe) {
        if (!onlineForProbe) return@LaunchedEffect
        if (operatorState is LoadState.Failed) {
            probeFailures++
            delay(minOf(60_000L, 1000L * (1L shl minOf(probeFailures, 6))))
            reloadOperator()
        } else if (operatorState is LoadState.Content) {
            probeFailures = 0
        }
    }
    val operatorAccess = (operatorState as? LoadState.Content)?.data
    val hasOperatorSurface = operatorAccess?.hasOperatorSurface == true
    val pendingStore = remember(context) { PendingMessageStore(context.applicationContext) }
    var personaError by remember { mutableStateOf<String?>(null) }
    val personaFailed = stringResource(R.string.persona_switch_failed)
    var selectedOrder by remember { mutableStateOf<FoodOrder?>(null) }
    var conversationTitle by remember { mutableStateOf("") }
    var bookingTarget by remember { mutableStateOf<Triple<String, String, String>?>(null) }
    var unreadTick by remember { mutableIntStateOf(0) }
    val (unreadState, _) = rememberLoad(unreadTick) { api.notifications().unreadCount }
    val unreadCount = (unreadState as? LoadState.Content)?.data ?: 0
    val online by remember(context) { connectivityFlow(context.applicationContext) }
        .collectAsState(initial = true)

    // Ask for notification permission in context (after sign-in), API 33+.
    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { }
    LaunchedEffect(Unit) {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            permissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    // Deep links and push payloads land on the exact surface; an unknown
    // destination stays put instead of opening an unproven screen.
    LaunchedEffect(deepLink, linkSequence) {
        if (deepLink == null) return@LaunchedEffect
        val route = DeepLinkRouter.routeFor(deepLink)
        onLinkConsumed(linkSequence)
        if (route != null) nav.navigate(route) { launchSingleTop = true }
    }

    // Persona-adaptive tabs: earners and server-proven operators get
    // Work instead of Discover; customers keep Discover (food checkout
    // lives behind it and Home). The runner persona no longer lands on
    // Discover (D-2881).
    val tabs = buildList {
        add(Tab("home", R.string.home, Icons.Filled.Home))
        if (user.persona != Persona.Customer || hasOperatorSurface) {
            add(Tab("work", R.string.work, Icons.Filled.Work))
        } else {
            add(Tab("discover", R.string.discover, Icons.Filled.Search))
        }
        if (localEconomyAvailable) {
            add(Tab("local-economy", R.string.le_title, Icons.Filled.Place))
        }
        add(Tab("orders", R.string.orders, Icons.Filled.ReceiptLong))
        add(Tab("messages", R.string.messages, Icons.Filled.Email))
        add(Tab("wallet", R.string.wallet, Icons.Filled.AccountBalanceWallet))
    }
    Scaffold(
        topBar = {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    stringResource(R.string.app_name),
                    style = MaterialTheme.typography.titleLarge,
                    modifier = Modifier.weight(1f),
                )
                IconButton(onClick = { nav.navigate("notifications") { launchSingleTop = true } }) {
                    BadgedBox(badge = {
                        if (unreadCount > 0) Badge { Text(unreadCount.toString()) }
                    }) {
                        Icon(
                            Icons.Filled.Notifications,
                            contentDescription = stringResource(R.string.notifications),
                        )
                    }
                }
                IconButton(onClick = { nav.navigate("profile") { launchSingleTop = true } }) {
                    Icon(
                        Icons.Filled.Person,
                        contentDescription = stringResource(R.string.profile),
                    )
                }
            }
        },
        bottomBar = {
            Column {
                if (!online) {
                    Text(
                        stringResource(R.string.offline_banner),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                        modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
                    )
                }
                NavigationBar {
                    val current = nav.currentBackStackEntryAsState().value?.destination?.route
                    tabs.forEach { tab ->
                        NavigationBarItem(
                            selected = current == tab.route,
                            onClick = {
                                nav.navigate(tab.route) {
                                    launchSingleTop = true
                                    popUpTo("home") { saveState = true }
                                    restoreState = true
                                }
                            },
                            icon = { Icon(tab.icon, contentDescription = stringResource(tab.labelRes)) },
                            label = { Text(stringResource(tab.labelRes)) },
                        )
                    }
                }
            }
        },
    ) { padding ->
        NavHost(nav, startDestination = "home", modifier = Modifier.padding(padding)) {
            composable("home") {
                HomeScreen(
                    user = user,
                    api = api,
                    earnerApi = earnerApi,
                    personaError = personaError,
                    pushAvailable = session.pushAvailable,
                    onPersona = { persona ->
                        personaError = null
                        scope.launch {
                            try {
                                session.switchPersona(persona)
                            } catch (_: Exception) {
                                personaError = personaFailed
                            }
                        }
                    },
                    onRoute = { route -> nav.navigate(route) { launchSingleTop = true } },
                    hasOperatorSurface = hasOperatorSurface,
                )
            }
            composable("discover") {
                DiscoverScreen(
                    api = api,
                    onRoute = { route -> nav.navigate(route) { launchSingleTop = true } },
                    onBook = { kind, id, title ->
                        bookingTarget = Triple(kind, id, title)
                        nav.navigate("booking")
                    },
                )
            }
            composable("food") {
                FoodScreen(checkoutApi, checkoutStore, user.id) { restaurantId ->
                    nav.navigate("restaurant/$restaurantId")
                }
            }
            composable("restaurant/{id}") { entry ->
                val restaurantId = entry.arguments?.getString("id") ?: ""
                RestaurantScreen(
                    api = checkoutApi,
                    store = checkoutStore,
                    userId = user.id,
                    restaurantId = restaurantId,
                    online = online,
                    onBack = { nav.popBackStack() },
                    onPlaced = { nav.navigate("orders") { launchSingleTop = true } },
                )
            }
            composable("booking") {
                val target = bookingTarget
                if (target == null) {
                    DiscoverScreen(
                        api = api,
                        onRoute = { route -> nav.navigate(route) { launchSingleTop = true } },
                        onBook = { kind, id, title ->
                            bookingTarget = Triple(kind, id, title)
                        },
                    )
                } else {
                    BookingScreen(
                        api = checkoutApi,
                        store = checkoutStore,
                        userId = user.id,
                        providerKind = target.first,
                        providerId = target.second,
                        providerName = target.third,
                        onBack = { nav.popBackStack() },
                        onSent = { nav.navigate("orders") { launchSingleTop = true } },
                    )
                }
            }
            composable("work") {
                WorkScreen(
                    api = earnerApi,
                    persona = user.persona,
                    tenantName = user.businessName,
                    onRoute = { route -> nav.navigate(route) { launchSingleTop = true } },
                    operatorApi = operatorApi,
                    operatorAccess = operatorAccess,
                    queueStore = operatorQueueStore,
                    userId = user.id,
                    online = online,
                )
            }
            composable("orders") {
                Column(Modifier.fillMaxSize()) {
                    PendingAttemptsCard(checkoutApi, checkoutStore, user.id, kind = "food_order",
                        onResolved = { _, orderId, _ -> nav.navigate("order-detail/$orderId") })
                    PendingAttemptsCard(checkoutApi, checkoutStore, user.id, kind = "booking")
                    OrdersScreen(api) { order ->
                        selectedOrder = order
                        nav.navigate("order-detail")
                    }
                }
            }
            composable("order-detail/{id}") { entry ->
                val id = entry.arguments?.getString("id").orEmpty()
                val (state, reload) = rememberLoad(id) { api.foodOrder(id) }
                when (val order = state) {
                    LoadState.Loading -> com.oxsteed.ui.SkeletonRows()
                    is LoadState.Failed -> com.oxsteed.ui.LoadFailed(order.offline, reload)
                    is LoadState.Content -> OrderDetailScreen(order.data) { nav.popBackStack() }
                }
            }
            composable("order-detail") {
                val order = selectedOrder
                if (order == null) {
                    OrdersScreen(api) { selected ->
                        selectedOrder = selected
                        nav.navigate("order-detail")
                    }
                } else {
                    OrderDetailScreen(order) { nav.popBackStack() }
                }
            }
            composable("messages") {
                ConversationsScreen(api) { id, title ->
                    conversationTitle = title
                    nav.navigate("conversation/$id")
                }
            }
            composable("conversation/{id}") { entry ->
                val id = entry.arguments?.getString("id") ?: ""
                ConversationScreen(
                    api = api,
                    pendingStore = pendingStore,
                    userId = user.id,
                    conversationId = id,
                    title = conversationTitle,
                    onBack = { nav.popBackStack() },
                )
            }
            composable("wallet") { WalletScreen(api) }
            composable("station-confirm/{token}/{sessionId}") { entry ->
                StationConfirmScreen(
                    api = operatorApi,
                    token = entry.arguments?.getString("token") ?: "",
                    sessionId = entry.arguments?.getString("sessionId")
                        ?.toLongOrNull()?.takeIf { it > 0 },
                    onBack = { nav.popBackStack() },
                )
            }
            composable("local-economy") {
                if (localEconomyAvailable) {
                    LocalEconomyScreen(localEconomyApi, localEconomyStore, user.id)
                } else {
                    // Invite revoked or probe failed after navigation:
                    // show nothing of the surface, go home.
                    LaunchedEffect(Unit) {
                        nav.navigate("home") { launchSingleTop = true }
                    }
                }
            }
            composable("notifications") {
                NotificationsScreen(
                    api = api,
                    onRoute = { route -> nav.navigate(route) { launchSingleTop = true } },
                    onUnreadChanged = { unreadTick++ },
                )
            }
            composable("profile") {
                Column(
                    Modifier.fillMaxSize().padding(20.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Text(stringResource(R.string.profile), style = MaterialTheme.typography.headlineMedium)
                    Text(stringResource(R.string.signed_in_as, user.displayName))
                    Text(personaLabel(user.persona))
                    Text(
                        stringResource(
                            if (session.pushAvailable) R.string.push_available
                            else R.string.push_unavailable
                        ),
                        style = MaterialTheme.typography.bodySmall,
                    )
                    Button(
                        onClick = {
                            // Unsent messages belong to this account only;
                            // signing out discards them rather than leaking
                            // them to the next person on this phone.
                            pendingStore.clear(user.id)
                            // Encrypted owner-scoped money attempts remain for reconciliation on next sign-in.
                            localEconomyStore.clear(user.id)
                            // Signed operator queues stay: they are
                            // encrypted, scoped to this user, and hold
                            // punch/custody evidence another account
                            // cannot see or replay (D-2883).
                            onSignOut()
                        },
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                    ) { Text(stringResource(R.string.sign_out)) }
                    Spacer(Modifier.weight(1f))
                    Text(stringResource(R.string.powered_by), style = MaterialTheme.typography.bodySmall)
                }
            }
        }
    }
}

@Composable
fun personaLabel(persona: Persona): String = stringResource(
    when (persona) {
        Persona.Customer -> R.string.persona_customer
        Persona.Helper -> R.string.persona_helper
        Persona.Restaurant -> R.string.persona_restaurant
        Persona.Runner -> R.string.persona_runner
    }
)

/**
 * Persona home with the tenant identity contract: for a tenant workspace the
 * tenant name leads, the workspace label is second, and Powered by OxSteed
 * is a small footer only. Never "OxSteed operator" for an independent tenant.
 * Summary cards show server truth only; a failed fetch says so instead of
 * rendering a fake zero.
 */
@Composable
fun HomeScreen(
    user: AuthUser,
    api: CustomerApi,
    earnerApi: EarnerApi,
    personaError: String?,
    pushAvailable: Boolean,
    onPersona: (Persona) -> Unit,
    onRoute: (String) -> Unit,
    hasOperatorSurface: Boolean = false,
) {
    val persona = user.persona
    val tenantName = user.businessName?.takeIf { it.isNotBlank() }
    val isTenantWorkspace = persona == Persona.Restaurant || persona == Persona.Runner
    val (unreadState, _) = rememberLoad(Unit) { api.notifications().unreadCount }
    val (ordersState, _) = rememberLoad(Unit) { api.foodOrders().activeCount }
    val (creditState, _) = rememberLoad(persona) {
        if (persona == Persona.Customer) api.creditAccount() else null
    }
    val (earningsState, _) = rememberLoad(persona) {
        if (persona == Persona.Helper) earnerApi.earnings() else null
    }
    val (incomingState, _) = rememberLoad(persona) {
        if (persona == Persona.Helper || persona == Persona.Restaurant) {
            earnerApi.incomingBookings().count { it.isPending }
        } else {
            null
        }
    }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        if (isTenantWorkspace && tenantName != null) {
            Text(tenantName, style = MaterialTheme.typography.headlineMedium)
            Text(
                stringResource(
                    if (persona == Persona.Restaurant) R.string.restaurant_operations
                    else R.string.workspace_label
                ),
                style = MaterialTheme.typography.titleMedium,
            )
        } else {
            Text(stringResource(R.string.welcome), style = MaterialTheme.typography.headlineMedium)
            Text(stringResource(R.string.tagline), style = MaterialTheme.typography.bodyLarge)
        }
        Text(stringResource(R.string.signed_in_as, user.displayName))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Persona.entries.forEach { p ->
                FilterChip(
                    selected = persona == p,
                    onClick = { onPersona(p) },
                    label = { Text(personaLabel(p)) },
                )
            }
        }
        personaError?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        SummaryCard(
            titleRes = R.string.notifications,
            value = when (val s = unreadState) {
                is LoadState.Content -> s.data.toString()
                is LoadState.Failed -> stringResource(R.string.load_failed)
                LoadState.Loading -> "…"
            },
            actionRes = R.string.view_notifications,
            onClick = { onRoute("notifications") },
        )
        SummaryCard(
            titleRes = R.string.active_orders,
            value = when (val s = ordersState) {
                is LoadState.Content -> s.data.toString()
                is LoadState.Failed -> stringResource(R.string.load_failed)
                LoadState.Loading -> "…"
            },
            actionRes = R.string.view_orders,
            onClick = { onRoute("orders") },
        )
        if (persona == Persona.Customer) {
            SummaryCard(
                titleRes = R.string.credit_balance,
                value = when (val s = creditState) {
                    is LoadState.Content -> s.data?.let {
                        Money.format(it.availableBalanceCents, it.currencyCode)
                    } ?: stringResource(R.string.no_credit_account)
                    is LoadState.Failed -> stringResource(R.string.load_failed)
                    LoadState.Loading -> "…"
                },
                actionRes = R.string.view_wallet,
                onClick = { onRoute("wallet") },
            )
        }
        if (persona == Persona.Customer) {
            SummaryCard(
                titleRes = R.string.restaurants,
                value = stringResource(R.string.food),
                actionRes = R.string.restaurants,
                onClick = { onRoute("food") },
            )
        }
        if (persona == Persona.Helper) {
            SummaryCard(
                titleRes = R.string.earnings_available,
                value = when (val s = earningsState) {
                    is LoadState.Content -> s.data?.let { earnings ->
                        earnings.currencyCode?.let { currency ->
                            Money.format(earnings.availableCents, currency)
                        } ?: stringResource(R.string.no_earnings)
                    } ?: stringResource(R.string.no_earnings)
                    is LoadState.Failed -> stringResource(R.string.load_failed)
                    LoadState.Loading -> "…"
                },
                actionRes = R.string.work,
                onClick = { onRoute("work") },
            )
        }
        if (hasOperatorSurface) {
            SummaryCard(
                titleRes = R.string.work,
                value = stringResource(R.string.op_home_card),
                actionRes = R.string.work,
                onClick = { onRoute("work") },
            )
        }
        if (persona == Persona.Helper || persona == Persona.Restaurant) {
            SummaryCard(
                titleRes = R.string.incoming_bookings,
                value = when (val s = incomingState) {
                    is LoadState.Content -> (s.data ?: 0).toString()
                    is LoadState.Failed -> stringResource(R.string.load_failed)
                    LoadState.Loading -> "…"
                },
                actionRes = R.string.work,
                onClick = { onRoute("work") },
            )
        }
        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(personaLabel(persona), style = MaterialTheme.typography.titleMedium)
                Text(
                    stringResource(
                        if (pushAvailable) R.string.push_available else R.string.push_unavailable
                    ),
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
        Spacer(Modifier.heightIn(min = 8.dp))
        Text(stringResource(R.string.powered_by), style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
private fun SummaryCard(titleRes: Int, value: String, actionRes: Int, onClick: () -> Unit) {
    Card(Modifier.fillMaxWidth().clickable(onClick = onClick)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(stringResource(titleRes), style = MaterialTheme.typography.titleMedium)
            Text(value, style = MaterialTheme.typography.headlineSmall)
            Text(
                stringResource(actionRes),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.primary,
            )
        }
    }
}
