package com.oxsteed
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.navigation.compose.*
import com.oxsteed.ui.theme.OxSteedTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val deepLink = intent?.data?.toString()
        setContent { OxSteedTheme { OxSteedApp(deepLink) } }
    }
}

enum class Persona { Customer, Helper, Restaurant, Runner }
data class Tab(val route: String, val labelRes: Int, val icon: androidx.compose.ui.graphics.vector.ImageVector)

@Composable fun OxSteedApp(deepLink: String? = null) {
    val nav = rememberNavController()
    var persona by remember { mutableStateOf(Persona.Customer) }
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
                NavigationBarItem(selected = current == tab.route, onClick = { nav.navigate(tab.route) { launchSingleTop = true } },
                    icon = { Icon(tab.icon, contentDescription = stringResource(tab.labelRes)) },
                    label = { Text(stringResource(tab.labelRes)) })
            }
        }
    }) { padding ->
        NavHost(nav, startDestination = "home", modifier = Modifier.padding(padding)) {
            composable("home") { HomeScreen(persona) { persona = it } }
            composable("discover") { PlaceholderScreen(R.string.discover) }
            composable("messages") { PlaceholderScreen(R.string.messages) }
            composable("wallet") { PlaceholderScreen(R.string.wallet) }
            composable("profile") { PlaceholderScreen(R.string.profile) }
        }
    }
}

@Composable fun HomeScreen(persona: Persona, onPersona: (Persona) -> Unit) {
    Column(Modifier.fillMaxSize().padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text(stringResource(R.string.welcome), style = MaterialTheme.typography.headlineMedium)
        Text(stringResource(R.string.tagline), style = MaterialTheme.typography.bodyLarge)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Persona.entries.forEach { p ->
                FilterChip(selected = persona == p, onClick = { onPersona(p) }, label = { Text(p.name) })
            }
        }
        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(persona.name, style = MaterialTheme.typography.titleMedium)
                Text(stringResource(R.string.coming_next))
                Text(stringResource(R.string.offline_saved), style = MaterialTheme.typography.bodySmall)
            }
        }
        Button(onClick = {}, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(stringResource(R.string.sign_in)) }
        Spacer(Modifier.weight(1f))
        Text(stringResource(R.string.powered_by), style = MaterialTheme.typography.bodySmall)
    }
}

@Composable fun PlaceholderScreen(titleRes: Int) {
    Column(Modifier.fillMaxSize().padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(stringResource(titleRes), style = MaterialTheme.typography.headlineMedium)
        Text(stringResource(R.string.coming_next))
    }
}
