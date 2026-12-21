package com.oxsteed

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AccountBalanceWallet
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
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
import com.oxsteed.push.PushRegistrars
import com.oxsteed.ui.AuthScreen
import com.oxsteed.ui.theme.OxSteedTheme
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        PushRegistrars.ensureChannels(this)
        val session = SessionManager(applicationContext)
        val deepLink = intent?.data?.toString()
        setContent { OxSteedTheme { OxSteedApp(session, deepLink) } }
    }
}

data class Tab(val route: String, val labelRes: Int, val icon: ImageVector)

@Composable
fun OxSteedApp(session: SessionManager, deepLink: String? = null) {
    val state by session.state.collectAsState()
    val scope = rememberCoroutineScope()
    LaunchedEffect(Unit) { session.restore() }

    when (val current = state) {
        SessionState.Restoring -> Column(
            Modifier.fillMaxSize().padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            CircularProgressIndicator()
            Text(stringResource(R.string.restoring_session))
        }
        SessionState.SignedOut -> AuthScreen(session) { /* state flow drives UI */ }
        is SessionState.SignedIn -> SignedInShell(session, current.user, deepLink) {
            scope.launch { session.logout() }
        }
    }
}

@Composable
private fun SignedInShell(
    session: SessionManager,
    user: AuthUser,
    deepLink: String?,
    onSignOut: () -> Unit,
) {
    val nav = rememberNavController()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var personaError by remember { mutableStateOf<String?>(null) }
    val personaFailed = stringResource(R.string.persona_switch_failed)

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

    val tabs = listOf(
        Tab("home", R.string.home, Icons.Filled.Home),
        Tab("discover", R.string.discover, Icons.Filled.Search),
        Tab("messages", R.string.messages, Icons.Filled.Email),
        Tab("wallet", R.string.wallet, Icons.Filled.AccountBalanceWallet),
        Tab("profile", R.string.profile, Icons.Filled.Person),
    )
    Scaffold(bottomBar = {
        NavigationBar {
            val current = nav.currentBackStackEntryAsState().value?.destination?.route
            tabs.forEach { tab ->
                NavigationBarItem(
                    selected = current == tab.route,
                    onClick = { nav.navigate(tab.route) { launchSingleTop = true } },
                    icon = { Icon(tab.icon, contentDescription = stringResource(tab.labelRes)) },
                    label = { Text(stringResource(tab.labelRes)) },
                )
            }
        }
    }) { padding ->
        NavHost(nav, startDestination = "home", modifier = Modifier.padding(padding)) {
            composable("home") {
                HomeScreen(
                    user = user,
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
                )
            }
            composable("discover") { PlaceholderScreen(R.string.discover) }
            composable("messages") { PlaceholderScreen(R.string.messages) }
            composable("wallet") { PlaceholderScreen(R.string.wallet) }
            composable("profile") {
                Column(
                    Modifier.fillMaxSize().padding(20.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Text(stringResource(R.string.profile), style = MaterialTheme.typography.headlineMedium)
                    Text(stringResource(R.string.signed_in_as, user.displayName))
                    Button(
                        onClick = onSignOut,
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
 */
@Composable
fun HomeScreen(
    user: AuthUser,
    personaError: String?,
    pushAvailable: Boolean,
    onPersona: (Persona) -> Unit,
) {
    val persona = user.persona
    val tenantName = user.businessName?.takeIf { it.isNotBlank() }
    val isTenantWorkspace = persona == Persona.Restaurant || persona == Persona.Runner
    Column(
        Modifier.fillMaxSize().padding(20.dp),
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
        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(personaLabel(persona), style = MaterialTheme.typography.titleMedium)
                Text(stringResource(R.string.coming_next))
                Text(stringResource(R.string.offline_saved), style = MaterialTheme.typography.bodySmall)
                Text(
                    stringResource(
                        if (pushAvailable) R.string.push_available else R.string.push_unavailable
                    ),
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
        Spacer(Modifier.weight(1f))
        Text(stringResource(R.string.powered_by), style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
fun PlaceholderScreen(titleRes: Int) {
    Column(
        Modifier.fillMaxSize().padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(stringResource(titleRes), style = MaterialTheme.typography.headlineMedium)
        Text(stringResource(R.string.coming_next))
    }
}
