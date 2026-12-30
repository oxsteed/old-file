package com.oxsteed.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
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
import com.oxsteed.auth.ApiException
import com.oxsteed.core.ChatMessage
import com.oxsteed.core.CustomerApi
import com.oxsteed.core.Money
import com.oxsteed.core.PendingMessage
import com.oxsteed.core.PendingMessageStore
import com.oxsteed.core.PendingQueue
import com.oxsteed.core.PendingState
import com.oxsteed.core.isoDate
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.util.UUID

@Composable
fun ConversationsScreen(api: CustomerApi, onConversation: (String, String) -> Unit) {
    val (state, reload) = rememberLoad(Unit) { api.conversations() }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { ScreenTitle(R.string.messages) }
            IconButton(onClick = reload) {
                Icon(Icons.Filled.Refresh, contentDescription = stringResource(R.string.refresh))
            }
        }
        when (val current = state) {
            LoadState.Loading -> SkeletonRows()
            is LoadState.Failed -> LoadFailed(current.offline, reload)
            is LoadState.Content -> {
                if (current.data.isEmpty()) {
                    EmptyState(R.string.empty_conversations)
                } else {
                    LazyColumn(
                        Modifier.fillMaxSize().padding(horizontal = 20.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        items(current.data, key = { "conv-${it.id}" }) { conversation ->
                            Card(
                                Modifier.fillMaxWidth()
                                    .clickable { onConversation(conversation.id, conversation.otherName) }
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
                                            conversation.otherName.ifBlank {
                                                stringResource(R.string.messages)
                                            },
                                            style = MaterialTheme.typography.titleMedium,
                                            fontWeight = if (conversation.unreadCount > 0) {
                                                FontWeight.Bold
                                            } else {
                                                FontWeight.Normal
                                            },
                                            modifier = Modifier.weight(1f),
                                        )
                                        if (conversation.unreadCount > 0) {
                                            Text(
                                                conversation.unreadCount.toString(),
                                                color = MaterialTheme.colorScheme.primary,
                                                fontWeight = FontWeight.Bold,
                                            )
                                        }
                                    }
                                    conversation.jobTitle?.let { Text(it) }
                                    conversation.lastMessage?.let {
                                        Text(it, style = MaterialTheme.typography.bodyMedium, maxLines = 2)
                                    }
                                    if (conversation.needsReply) {
                                        Text(
                                            stringResource(R.string.needs_reply),
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.primary,
                                        )
                                    }
                                    conversation.quoteAmountCents?.let { cents ->
                                        Text(
                                            Money.format(
                                                cents,
                                                conversation.quoteCurrency ?: "",
                                            ),
                                            style = MaterialTheme.typography.bodySmall,
                                        )
                                    }
                                    isoDate(conversation.lastMessageAt)?.let {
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
}

/**
 * Thread with offline honesty: a send that cannot reach the server is saved
 * on the phone, labeled waiting, and retried with the same idempotency key
 * when the thread opens or the person taps retry. A server refusal marks it
 * failed with a delete option. Nothing is ever shown as sent before the
 * server confirms it.
 */
@Composable
fun ConversationScreen(
    api: CustomerApi,
    pendingStore: PendingMessageStore,
    userId: Long,
    conversationId: String,
    title: String,
    onBack: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var messages by remember { mutableStateOf<List<ChatMessage>?>(null) }
    var failedOffline by remember { mutableStateOf<Boolean?>(null) }
    var pending by remember {
        mutableStateOf(PendingQueue.forConversation(pendingStore.load(userId), conversationId))
    }
    var draft by remember { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    var hasMore by remember { mutableStateOf(true) }
    var olderLoading by remember { mutableStateOf(false) }
    val listState = rememberLazyListState()

    fun mergeMessages(prev: List<ChatMessage>?, fresh: List<ChatMessage>): List<ChatMessage> {
        val byId = linkedMapOf<String, ChatMessage>()
        for (message in fresh) byId[message.id] = message
        for (message in prev.orEmpty()) if (!byId.containsKey(message.id)) byId[message.id] = message
        return byId.values.sortedBy { it.createdAt.orEmpty() }
    }

    suspend fun refreshMessages() {
        val fresh = api.messages(conversationId)
        messages = mergeMessages(messages, fresh)
        hasMore = fresh.size >= 50
        failedOffline = null
    }

    suspend fun loadOlder() {
        if (olderLoading || !hasMore) return
        olderLoading = true
        try {
            val offset = messages?.size ?: 0
            val page = api.messages(conversationId, offset)
            if (page.size < 50) hasMore = false
            val prev = messages.orEmpty()
            val prepend = page.filter { older -> prev.none { it.id == older.id } }
            messages = (prepend + prev).sortedBy { it.createdAt.orEmpty() }
        } finally {
            olderLoading = false
        }
    }

    fun persist(next: List<PendingMessage>) {
        val all = pendingStore.load(userId).filterNot { it.conversationId == conversationId } + next
        pendingStore.save(userId, all)
        pending = next
    }

    suspend fun attempt(message: PendingMessage): Boolean {
        return try {
            val sent = api.sendMessage(conversationId, message.content, message.clientId)
            messages = (messages ?: emptyList()).filterNot { it.id == sent.id } + sent
            persist(PendingQueue.remove(pending, message.clientId))
            true
        } catch (e: ApiException) {
            if (e.status == 0) {
                persist(
                    PendingQueue.enqueue(
                        PendingQueue.remove(pending, message.clientId),
                        message.copy(state = PendingState.WAITING),
                    )
                )
            } else {
                persist(
                    PendingQueue.enqueue(
                        PendingQueue.remove(pending, message.clientId),
                        message.copy(state = PendingState.FAILED),
                    )
                )
            }
            false
        } catch (_: Exception) {
            persist(
                PendingQueue.enqueue(
                    PendingQueue.remove(pending, message.clientId),
                    message.copy(state = PendingState.WAITING),
                )
            )
            false
        }
    }

    LaunchedEffect(conversationId) {
        try {
            refreshMessages()
        } catch (e: ApiException) {
            failedOffline = e.status == 0
        } catch (_: Exception) {
            failedOffline = false
        }
        // Replay waiting messages in order; stop at the first network failure
        // so order is preserved and nothing is marked sent early.
        for (message in pending.filter { it.state == PendingState.WAITING }) {
            if (!attempt(message)) break
        }
        while (isActive) {
            delay(15_000)
            try {
                refreshMessages()
            } catch (_: Exception) {
                // Best-effort polling while the thread is open.
            }
        }
    }

    LaunchedEffect(messages?.size, pending.size) {
        val count = (messages?.size ?: 0) + pending.size
        if (count > 0) listState.animateScrollToItem(count - 1)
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
                title.ifBlank { stringResource(R.string.messages) },
                style = MaterialTheme.typography.titleLarge,
                modifier = Modifier.weight(1f),
            )
            IconButton(onClick = {
                scope.launch {
                    try {
                        refreshMessages()
                    } catch (e: ApiException) {
                        failedOffline = e.status == 0
                    } catch (_: Exception) {
                        failedOffline = false
                    }
                }
            }) {
                Icon(Icons.Filled.Refresh, contentDescription = stringResource(R.string.refresh))
            }
        }
        val current = messages
        Box(Modifier.weight(1f).fillMaxWidth()) {
        when {
            current == null && failedOffline == null -> SkeletonRows()
            current == null && pending.isEmpty() -> LoadFailed(failedOffline == true) {
                scope.launch {
                    try {
                        refreshMessages()
                    } catch (e: ApiException) {
                        failedOffline = e.status == 0
                    } catch (_: Exception) {
                        failedOffline = false
                    }
                }
            }
            else -> {
                val shown = current ?: emptyList()
                if (shown.isEmpty() && pending.isEmpty()) {
                    EmptyState(R.string.empty_messages)
                } else {
                    LazyColumn(
                        state = listState,
                        modifier = Modifier.fillMaxSize().padding(horizontal = 20.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        if (hasMore) {
                            item(key = "load-older") {
                                TextButton(
                                    enabled = !olderLoading,
                                    onClick = { scope.launch { loadOlder() } },
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Text(
                                        if (olderLoading) {
                                            stringResource(R.string.loading_messages)
                                        } else {
                                            stringResource(R.string.load_older_messages)
                                        },
                                    )
                                }
                            }
                        }
                        items(shown, key = { "msg-${it.id}" }) { message ->
                            val mine = message.senderId != null &&
                                message.senderId == userId.toString()
                            Card(Modifier.fillMaxWidth()) {
                                Column(
                                    Modifier.padding(12.dp),
                                    verticalArrangement = Arrangement.spacedBy(2.dp),
                                ) {
                                    Text(
                                        if (mine) stringResource(R.string.you)
                                        else message.senderName ?: title,
                                        style = MaterialTheme.typography.bodySmall,
                                        fontWeight = FontWeight.Bold,
                                    )
                                    Text(message.content)
                                    isoDate(message.createdAt)?.let {
                                        Text(it, style = MaterialTheme.typography.bodySmall)
                                    }
                                }
                            }
                        }
                        items(pending, key = { "pending-${it.clientId}" }) { message ->
                            Card(Modifier.fillMaxWidth()) {
                                Column(
                                    Modifier.padding(12.dp),
                                    verticalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    Text(
                                        stringResource(R.string.you),
                                        style = MaterialTheme.typography.bodySmall,
                                        fontWeight = FontWeight.Bold,
                                    )
                                    Text(message.content)
                                    Text(
                                        stringResource(
                                            if (message.state == PendingState.WAITING) {
                                                R.string.waiting_to_send
                                            } else {
                                                R.string.failed_to_send
                                            }
                                        ),
                                        style = MaterialTheme.typography.bodySmall,
                                        color = if (message.state == PendingState.FAILED) {
                                            MaterialTheme.colorScheme.error
                                        } else {
                                            MaterialTheme.colorScheme.onSurfaceVariant
                                        },
                                    )
                                    Row {
                                        TextButton(onClick = {
                                            scope.launch { attempt(message) }
                                        }) { Text(stringResource(R.string.retry)) }
                                        TextButton(onClick = {
                                            persist(PendingQueue.remove(pending, message.clientId))
                                        }) { Text(stringResource(R.string.delete)) }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        }
        Row(
            Modifier.fillMaxWidth().padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            OutlinedTextField(
                value = draft,
                onValueChange = { draft = it },
                label = { Text(stringResource(R.string.message_hint)) },
                modifier = Modifier.weight(1f),
                maxLines = 4,
            )
            Button(
                enabled = draft.isNotBlank() && !sending,
                onClick = {
                    val content = draft.trim()
                    if (content.isBlank()) return@Button
                    draft = ""
                    sending = true
                    scope.launch {
                        attempt(
                            PendingMessage(
                                clientId = UUID.randomUUID().toString(),
                                conversationId = conversationId,
                                content = content,
                                createdAtMillis = System.currentTimeMillis(),
                            )
                        )
                        sending = false
                    }
                },
                modifier = Modifier.heightIn(min = 48.dp),
            ) {
                Icon(
                    Icons.AutoMirrored.Filled.Send,
                    contentDescription = stringResource(R.string.send),
                )
                Text(stringResource(R.string.send))
            }
        }
    }
}
