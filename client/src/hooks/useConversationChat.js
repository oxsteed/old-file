import { isImeComposing } from '../utils/keyboardInput.js';
import { useState, useEffect, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import { subscribeSocketReconnect, useSocket } from './useSocket';
import { draftStorageKey, loadMessageDraft, saveMessageDraft, clearMessageDraft } from '../utils/messageDrafts';
import { toStoredAttachment } from '../utils/messageAttachments';
import { createMessageRequestId } from '../lib/messageRequestId';
import { sendBusinessMessage } from '../api/businessMessaging';
import { resolveSendErrorState } from '../components/messaging/messengerShellState';
import {
  getBrowserOutboxQueue,
  isOnline as isBrowserOnline,
  subscribeConnection,
} from '../components/messaging/OutboxQueue';
import { triggerHaptic } from '../components/messaging/mobileHaptics';
import { isOlderPage } from '../components/messaging/msgMobileUtils';
import { sortMessagesChronologically, reactionsForViewer, olderLoadedMessageIds } from '../components/messaging/msgThreadHelpers';

const TYPING_EMIT_COOLDOWN = 2000;
const TYPING_AUTO_CLEAR_MS = 5000; // clear indicator if no stop event received (e.g. disconnect)
const NEAR_BOTTOM_PX = 96;
const MESSAGE_PAGE_SIZE = 50;

// Normalize business message attachments to the shape the thread renders.
const mapBusinessMessages = (list) => (Array.isArray(list) ? list : []).map((message) => ({
  ...message,
  attachments: (Array.isArray(message.attachments) ? message.attachments : []).map((attachment) => ({
    url: attachment.url || attachment.file_url,
    filename: attachment.filename || attachment.file_name,
    type: attachment.type || attachment.file_type,
    size: attachment.size || attachment.file_size_bytes,
  })),
}));

/**
 * Shared logic for ConversationPage and HelperConversationPage.
 *
 * @param {string|undefined} conversationId
 * @param {{ extraSocketEvents?: Array<[string, Function]>, listenProfileChat?: boolean, businessId?: string|number }} options
 *   extraSocketEvents: additional [event, handler] pairs
 *   listenProfileChat: when true, handle profile_chat:new_message (job-less profile threads; no message:new from server)
 */
export function useConversationChat(
  conversationId,
  { extraSocketEvents = [], listenProfileChat = false, businessId: workspaceBusinessId = null } = {},
) {
  const [messages, setMessages] = useState([]);
  const [otherName, setOtherName] = useState('');
  const [helperBusiness, setHelperBusiness] = useState('');
  const [businessId, setBusinessId] = useState(null);
  const [jobTitle, setJobTitle] = useState('');
  const [otherUserId, setOtherUserId] = useState(null);
  const [otherVerified, setOtherVerified] = useState(false);
  const [jobId, setJobId] = useState(null);
  const [helperId, setHelperId] = useState(null);
  const [legacyConversationId, setLegacyConversationId] = useState(null);
  const [businessConversationType, setBusinessConversationType] = useState(null);
  // v2 slice 4: business ticket fields for the thread hero (D-1643). The
  // business get-conversation endpoint returns the full conversation row,
  // so status/customer/subject/type come from the same fetch as the
  // messages; assigned_to_user_id is an id with no name in the payload,
  // so the hero omits an assigned line rather than inventing a name.
  const [businessMeta, setBusinessMeta] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [sending, setSending] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [otherTyping, setOtherTyping] = useState(false);
  const [lastReadAt, setLastReadAt] = useState(null);
  const [isArchived, setIsArchived] = useState(false);
  const businessSendDisabled = Boolean(workspaceBusinessId) && (businessMeta?.canReply !== true || isArchived);
  const [stickToBottom, setStickToBottom] = useState(true);
  // Terminal send states: the composer stays disabled until the thread changes.
  const [sendBlocked, setSendBlocked] = useState(false);
  const [counterpartInactive, setCounterpartInactive] = useState(false);
  // Dec 1 audit batch (C2, D-1158): an admin-blocked conversation refuses
  // writes with 409 conversation_blocked.
  const [conversationBlocked, setConversationBlocked] = useState(false);
  // Reset by the thread after the viewer unblocks the other party: a block
  // refuses the blocker's own sends too, so unblocking must re-enable the
  // composer without a reload.
  const resetSendBlocked = useCallback(() => setSendBlocked(false), []);
  // Message history pagination (server limit/offset).
  const [olderLoading, setOlderLoading] = useState(false);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  // Slice J, item 93: offline outbox state (D-1544).
  const [outboxState, setOutboxState] = useState({ scope: null, pending: 0, blocked: null });
  const [online, setOnline] = useState(() => isBrowserOnline());

  const messagesEndRef = useRef(null);
  const threadRef = useRef(null);
  const inputRef = useRef(null);
  const typingTimerRef = useRef(null);
  const typingAutoClearRef = useRef(null);
  const isTypingRef = useRef(false);
  const messageIdsRef = useRef(new Set());
  const stickToBottomRef = useRef(true);
  // Only a matching client message ID can acknowledge an optimistic row.
  const pendingClientMessageRef = useRef(new Map());

  const { user } = useAuth();
  const latestMessagesRef = useRef(messages);
  latestMessagesRef.current = messages;
  const scope = JSON.stringify([user?.id, conversationId, workspaceBusinessId]);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const outboxPending = outboxState.scope === scope ? outboxState.pending : 0;
  const outboxBlocked = outboxState.scope === scope ? outboxState.blocked : null;
  const olderRequestRef = useRef(null);
  const deletedMessageIdsRef = useRef(new Set());
  const draftKey = draftStorageKey(user?.id, conversationId, workspaceBusinessId);
  const [draft, setDraft] = useState(() => ({ key: draftKey, text: loadMessageDraft(draftKey) }));
  // Reset before rendering the composer with a different account or thread.
  if (draft.key !== draftKey) {
    setDraft({ key: draftKey, text: loadMessageDraft(draftKey) });
  }
  const newMessage = draft.key === draftKey ? draft.text : '';
  const { socket, connected, joinConversation, leaveConversation } = useSocket();
  const { t } = useTranslation();

  useEffect(() => {
    olderRequestRef.current?.abort();
    olderRequestRef.current = null;
    deletedMessageIdsRef.current = new Set();
    setLoading(true);
    setLoadError(false);
    setNotFound(false);
    setMessages([]);
    setOtherName('');
    setHelperBusiness('');
    setBusinessId(null);
    setJobTitle('');
    setOtherUserId(null);
    setJobId(null);
    setHelperId(null);
    setLegacyConversationId(null);
    setBusinessConversationType(null);
    setBusinessMeta(null);
    setLastReadAt(null);
    setIsArchived(false);
    setOtherTyping(false);
    setStickToBottom(true);
    stickToBottomRef.current = true;
    messageIdsRef.current = new Set();
    pendingClientMessageRef.current = new Map();
    setSendBlocked(false);
    setCounterpartInactive(false);
    setOlderLoading(false);
    setHasMoreMessages(false);
  }, [conversationId, workspaceBusinessId, user?.id]);

  const historyRequest = useRef(0);
  // ── Initial load ─────────────────────────────────────────────
  // options.markRead: pass true only when the thread is open AND the tab is
  // visible. Background refetches (socket events) must not mark messages read.
  const fetchMessages = useCallback(async (options = {}) => {
    if (!conversationId) {
      setLoading(false);
      return;
    }
    if (scopeRef.current !== scope) return;
    const request = ++historyRequest.current;
    const requestedScope = scope;
    const isCurrent = () => request === historyRequest.current && scopeRef.current === requestedScope;
    const initialIds = new Set(messageIdsRef.current);
    try {
      setLoadError(false);
      const tabVisible = typeof document === 'undefined' || document.visibilityState === 'visible';
      // Slice J, item 97 (D-1546): newest page first so "Load earlier
      // messages" loads genuinely earlier pages.
      // On reconnect, revalidate the already loaded history with contiguous
      // pages, rather than retaining bodies that could have been edited or
      // deleted while offline. Bound to ten pages; older history remains
      // available via the ordinary older-message action.
      if (options.revalidateHistory) {
        olderRequestRef.current?.abort();
        olderRequestRef.current = null;
        setOlderLoading(false);
      }
      const loadedCount = [...initialIds].filter(id => !String(id).startsWith('temp_')).length;
      const wanted = options.revalidateHistory
        ? Math.min(500, Math.max(MESSAGE_PAGE_SIZE, loadedCount + MESSAGE_PAGE_SIZE))
        : MESSAGE_PAGE_SIZE;
      const readPage = async (offset, limit) => {
        const params = { limit, offset, order:'desc', markRead:Boolean(options.markRead ?? tabVisible) };
        return workspaceBusinessId
          ? (await api.get(`/businesses/${workspaceBusinessId}/messages/${conversationId}`, { params })).data
          : (await api.get(`/messages/conversations/${conversationId}`, { params })).data;
      };
      let offset = 0;
      let res = null;
      let lastPageFull = true;
      const byId = new Map();
      while (offset < wanted && lastPageFull) {
        const limit = Math.min(MESSAGE_PAGE_SIZE, wanted-offset);
        const result = await readPage(offset,limit);
        if (!isCurrent()) return;
        if (res === null) res=result;
        const rows = workspaceBusinessId ? mapBusinessMessages(result?.messages)
          : (Array.isArray(result) ? result : []);
        rows.forEach(message => byId.set(message.id,message));
        lastPageFull=rows.length>=limit;
        offset+=rows.length;
      }
      const data=[...byId.values()];
      // The response is a snapshot. A send, echo or deletion may already
      // have arrived since it was requested. Preserve local retries too.
      const current = messageIdsRef.current;
      const page = data.filter(m => !deletedMessageIdsRef.current.has(String(m.id)) && (!initialIds.has(m.id) || current.has(m.id)));
      const pageIds = new Set(page.map(m => m.id));
      // A full latest page is not an authoritative deletion of older
      // pages. Preserve messages outside that window, plus local sends and
      // events arriving since the request. Rows missing within the window
      // are removed rather than kept as stale content.
      // If we missed an entire page there is an unknown middle gap.
      // Start a contiguous newest window so offset pagination can recover
      // that gap; retaining a disconnected old page would skip messages.
      const overlaps = data.some(message => initialIds.has(message.id));
      const olderIds = overlaps && !options.revalidateHistory
        ? olderLoadedMessageIds(latestMessagesRef.current, data, MESSAGE_PAGE_SIZE) : new Set();
      const keep = id => !pageIds.has(id) && (olderIds.has(id) || !initialIds.has(id) || String(id).startsWith('temp_'));
      messageIdsRef.current = new Set([...pageIds, ...[...current].filter(keep)]);
      setHasMoreMessages(prev => lastPageFull && (olderIds.size ? prev : true));
      setMessages(prev => sortMessagesChronologically([...page, ...prev.filter(m => keep(m.id))]));
      const other = data.find(m => m.sender_id !== user?.id);
      if (other?.sender_name) setOtherName(other.sender_name);
      if (workspaceBusinessId) {
        setBusinessId(workspaceBusinessId);
        setIsArchived(res?.status === 'archived');
        setLegacyConversationId(res?.legacy_conversation_id || null);
        setBusinessConversationType(res?.conversation_type || null);
        setBusinessMeta({
          canReply: res?.permissions?.canReply === true,
          teamMessageActions:res?.teamMessageActions===true,
          status: res?.status || null,
          customerName: res?.customer_name || null,
          subject: res?.subject || null,
          assignedToUserId: res?.assigned_to_user_id || null,
          assignedName: res?.assigned_name || null,
          orderRail: res?.order_rail || null,
          conversationType: res?.conversation_type || null,
        });
        setOtherName(res?.customer_name || res?.subject || 'Business conversation');
        setOtherUserId(res?.customer_id || null);
        setJobTitle(res?.subject || '');
      }
    } catch (err) {
      if (!isCurrent()) return;
      if (resolveSendErrorState(err) === 'recipient_inactive') {
        setCounterpartInactive(true);
      } else if (err.response?.status === 403 || err.response?.status === 404 || err.response?.status === 410) {
        if (workspaceBusinessId) setBusinessMeta(null);
        setNotFound(true);
      } else {
        setLoadError(true);
      }
      console.error('[useConversationChat] fetch error:', err?.response?.status);
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [conversationId, user?.id, workspaceBusinessId, scope]);

  useEffect(() => {
    void fetchMessages();
    const unsubscribe = subscribeSocketReconnect(() => {
      const visible = typeof document === 'undefined' || document.visibilityState === 'visible';
      void fetchMessages({markRead:visible,background:true,revalidateHistory:true});
    });
    return () => {
      historyRequest.current += 1;
      olderRequestRef.current?.abort();
      olderRequestRef.current = null;
      unsubscribe();
    };
  }, [fetchMessages]);

  // ── History pagination: next page via the server's limit/offset params ──
  // Pages after the first hold older messages whichever way the endpoint
  // orders rows; the merged list is always chronological. Scroll position
  // is preserved when older history is prepended above the viewport
  // (D-1547: content-based, so business threads whose controller reverses
  // DESC rows to ASC are covered too).
  const loadMoreMessages = useCallback(async () => {
    if (!conversationId || olderLoading || !hasMoreMessages || olderRequestRef.current || scopeRef.current !== scope) return;
    const requestedScope = scope;
    const controller = new AbortController();
    olderRequestRef.current = controller;
    const isCurrent = () => !controller.signal.aborted && scopeRef.current === requestedScope && olderRequestRef.current === controller;
    const el = threadRef.current;
    const prevHeight = el ? el.scrollHeight : 0;
    const prevTop = el ? el.scrollTop : 0;
    setOlderLoading(true);
    try {
      const offset = messages.filter((m) => !String(m.id).startsWith('temp_')).length;
      // Newest-first paging (D-1546); the business endpoint ignores `order`
      // and always returns its newest page first.
      const params = { limit: MESSAGE_PAGE_SIZE, offset, order: 'desc' };
      // User-initiated and therefore foreground: read receipts follow the
      // same visibility rule as the initial load.
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        params.markRead = true;
      } else if (workspaceBusinessId) params.markRead = false;
      const res = workspaceBusinessId
        ? (await api.get(`/businesses/${workspaceBusinessId}/messages/${conversationId}`, { params, signal: controller.signal })).data
        : await api.get(`/messages/conversations/${conversationId}`, { params, signal: controller.signal }).then((response) => response.data);
      if (!isCurrent()) return;
      const incoming = workspaceBusinessId
        ? mapBusinessMessages(res?.messages)
        : (Array.isArray(res) ? res : []);
      const fresh = incoming.filter((m) => m && !deletedMessageIdsRef.current.has(String(m.id)) && !messageIdsRef.current.has(m.id));
      fresh.forEach((m) => messageIdsRef.current.add(m.id));
      if (fresh.length > 0) {
        const prepend = isOlderPage(fresh, messages);
        setMessages((prev) => sortMessagesChronologically([...prev, ...fresh]));
        if (prepend && el) {
          // Double rAF: the first frame lets React commit the prepended
          // rows, the second measures the settled scroll height. With
          // virtualization the restored position is approximate until the
          // new batch is measured (D-1548).
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              el.scrollTop = el.scrollHeight - prevHeight + prevTop;
            });
          });
        }
      }
      if (incoming.length < MESSAGE_PAGE_SIZE) setHasMoreMessages(false);
    } catch (err) {
      if (isCurrent()) console.error('[useConversationChat] load more error:', err?.response?.status);
    } finally {
      if (isCurrent()) { olderRequestRef.current = null; setOlderLoading(false); }
    }
  }, [conversationId, workspaceBusinessId, olderLoading, hasMoreMessages, messages, scope]);

  // Load conversation metadata for the header
  useEffect(() => {
    if (!conversationId || workspaceBusinessId) return undefined;
    api.get(`/messages/conversations/${conversationId}/meta`)
      .then(res => {
        if (res.data.other_user_name) setOtherName(res.data.other_user_name);
        setHelperBusiness(res.data.business_id != null ? (res.data.conversation_business_name || '') : '');
        if (res.data.job_title) setJobTitle(res.data.job_title);
        if (res.data.other_user_id) setOtherUserId(res.data.other_user_id);
        // Slice F (item 54): Didit fresh-verified flag for the counterpart.
        setOtherVerified(Boolean(res.data.other_verified));
        if (res.data.job_id) setJobId(res.data.job_id);
        if (res.data.helper_id) setHelperId(res.data.helper_id);
        if (res.data.business_id != null) setBusinessId(res.data.business_id);
        setIsArchived(res.data.status === 'archived' || Boolean(res.data.archived_at));
        // F7 (Dec 30 review): disable the composer before send when admin-blocked.
        if (res.data.status === 'blocked') {
          setConversationBlocked(true);
          setSendBlocked(true);
        }
      })
      .catch(() => {});
  }, [conversationId, workspaceBusinessId]);

  // ── Join / leave socket room ──────────────────────────────────
  useEffect(() => {
    if (!socket || !connected || !conversationId || workspaceBusinessId) {
      return;
    }
    joinConversation(conversationId);
    return () => {
      leaveConversation(conversationId);
    };
  }, [socket, connected, conversationId, workspaceBusinessId]); // eslint-disable-line react-hooks/exhaustive-deps

  const scrollThreadToEnd = useCallback((behavior = 'smooth') => {
    const el = threadRef.current;
    if (!el) return;
    const top = Math.max(0, el.scrollHeight - el.clientHeight);
    try {
      el.scrollTo({ top, behavior });
    } catch {
      el.scrollTop = top;
    }
  }, []);

  const scrollToLatest = useCallback((behavior = 'smooth') => {
    stickToBottomRef.current = true;
    setStickToBottom(true);
    scrollThreadToEnd(behavior);
  }, [scrollThreadToEnd]);

  const handleThreadScroll = useCallback(() => {
    const el = threadRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    stickToBottomRef.current = nearBottom;
    setStickToBottom(nearBottom);
  }, []);

  // ── Auto-scroll only when the reader is already at the latest messages
  useEffect(() => {
    if (!stickToBottomRef.current) return;
    scrollThreadToEnd(loading ? 'auto' : 'smooth');
  }, [messages, otherTyping, loading, scrollThreadToEnd]);

  // Helper: clear typing indicator + auto-clear timer
  const clearOtherTyping = useCallback(() => {
    clearTimeout(typingAutoClearRef.current);
    setOtherTyping(false);
  }, []);

  // Read receipts fire only when the thread is open AND the tab is visible.
  // Background callers (socket events, hidden tabs) must not mark read.
  const markConversationRead = useCallback(async () => {
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    try {
      const params = { markRead: true, limit: 1 };
      if (workspaceBusinessId) {
        await api.get(`/businesses/${workspaceBusinessId}/messages/${conversationId}`, { params });
      } else {
        await api.get(`/messages/conversations/${conversationId}`, { params });
      }
    } catch (_err) {
      // Best effort: read state will be synced on next successful fetch.
    }
  }, [conversationId, workspaceBusinessId]);

  const appendMessageIfNew = useCallback((incomingMessage) => {
    if (!incomingMessage || messageIdsRef.current.has(incomingMessage.id)) {
      return false;
    }
    messageIdsRef.current.add(incomingMessage.id);
    setMessages((prev) => sortMessagesChronologically([...prev, incomingMessage]));
    return true;
  }, []);

  // Replace a temp (optimistic) message with the real server-confirmed one.
  // Also removes the tempId from the dedup set so the real message can be added.
  const replaceTempMessage = useCallback((tempId, realMessage) => {
    for (const [clientMessageId, pendingTempId] of pendingClientMessageRef.current.entries()) {
      if (pendingTempId === tempId) pendingClientMessageRef.current.delete(clientMessageId);
    }
    messageIdsRef.current.delete(tempId);
    if (realMessage && !messageIdsRef.current.has(realMessage.id)) {
      messageIdsRef.current.add(realMessage.id);
    }
    if (!realMessage?.id) return;
    setMessages(prev => {
      const remaining = prev.filter(m => m.id !== tempId);
      if (remaining.some(m => String(m.id) === String(realMessage.id))) return remaining;
      return sortMessagesChronologically([...remaining, realMessage]);
    });
  }, []);

  // ── Real-time events ─────────────────────────────────────────
  const removeMessage = useCallback((messageId) => {
    deletedMessageIdsRef.current.add(String(messageId));
    for (const id of messageIdsRef.current) {
      if (String(id) === String(messageId)) messageIdsRef.current.delete(id);
    }
    setMessages(prev => prev.filter(item => String(item.id) !== String(messageId)));
  }, []);

  useEffect(() => {
    if (!socket) {
      return;
    }

    const onMessageNew = ({ conversationId: cid, message }) => {
      if (workspaceBusinessId || !message?.id || String(cid) !== String(conversationId)) return;

      // If this is our own message echoed back from the server (via socket broadcast),
      // and we already have a pending optimistic bubble for it, swap it out cleanly.
      if (message.sender_id === user?.id) {
        const clientMessageId = message.client_message_id || message.clientMessageId;
        const mappedTempId = clientMessageId
          ? pendingClientMessageRef.current.get(clientMessageId)
          : null;
        // Another device (or a quote) can echo while this tab has a
        // pending send. Only an exact durable key may replace its bubble.
        if (mappedTempId) {
          replaceTempMessage(mappedTempId, message);
          return;
        }
      }

      const appended = appendMessageIfNew(message);
      if (!appended) return;
      // Only clear "other typing" when the message is from the other party.
      // Our own message echoes would incorrectly hide their typing indicator.
      if (message.sender_id !== user?.id) {
        clearOtherTyping();
        markConversationRead();
        // Slice J, item 98: haptic on new-message arrival.
        triggerHaptic('receive');
      }
      if (message.sender_id !== user?.id && message.sender_name) {
        setOtherName((prev) => prev || message.sender_name);
      }
    };

    const onProfileChatNew = ({ conversationId: cid, message, senderName }) => {
      if (message?.id == null) return;
      onMessageNew({ conversationId: cid, message: senderName && !message.sender_name
        ? { ...message, sender_name: senderName } : message });
    };

    const onTyping = ({ conversationId: cid, userId }) => {
      if (String(cid) !== String(conversationId)) return;
      if (String(userId) === String(user?.id)) return;
      setOtherTyping(true);
      // Auto-clear safety net: if typing:stop never arrives (e.g. user
      // disconnects mid-typing), clear the indicator after TYPING_AUTO_CLEAR_MS.
      clearTimeout(typingAutoClearRef.current);
      typingAutoClearRef.current = setTimeout(() => {
        setOtherTyping(false);
      }, TYPING_AUTO_CLEAR_MS);
    };

    const onStoppedTyping = ({ conversationId: cid, userId }) => {
      if (String(cid) !== String(conversationId)) return;
      if (String(userId) === String(user?.id)) return;
      clearOtherTyping();
    };

    const onMessagesRead = ({ conversationId: cid, readBy, readAt, messageIds }) => {
      if (String(cid) !== String(conversationId)) return;
      if (String(readBy) === String(user?.id)) return;
      if (!Array.isArray(messageIds)) { fetchMessages({markRead:false}); return; }
      const seen = new Set(messageIds.map(String));
      setMessages(previous => previous.map(msg => seen.has(String(msg.id)) && String(msg.sender_id)===String(user?.id)
        ? {...msg,is_read:true,read_at:readAt} : msg));
    };

    const onMessageDeleted = ({ conversationId: cid, messageId }) => {
      if (String(cid) !== String(conversationId)) return;
      removeMessage(messageId);
    };

    const onMessageUpdated = ({ conversationId: cid, message }) => {
      if (String(cid) !== String(conversationId)) return;
      setMessages((prev) =>
        prev.map((m) => (String(m.id) === String(message.id) ? { ...m, ...message } : m))
      );
    };


    const onMessageReaction = ({ conversationId: cid, messageId, allReactions }) => {
      if (workspaceBusinessId || String(cid) !== String(conversationId) || !Array.isArray(allReactions)) return;
      const reactions = reactionsForViewer(allReactions, user?.id);
      setMessages(prev => prev.map(message => String(message.id) === String(messageId)
        ? { ...message, reactions } : message));
    };

    const onBookingChatUpdated = (payload) => {
      try {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('oxs:booking-chat-updated', { detail: payload }));
        }
      } catch { /* ignore */ }
      // User rooms receive booking changes for many threads. Only refresh
      // the open primary conversation (or this business thread's legacy ID).
      const related = payload?.conversationId || payload?.conversation_id;
      const currentThread = workspaceBusinessId ? legacyConversationId : conversationId;
      if (!related || !currentThread || String(related) !== String(currentThread)) return;
      fetchMessages({ markRead: false, background: true });
    };

    socket.on('message:new', onMessageNew);
    let refreshTimer;
    const refreshBusinessThread = () => {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => fetchMessages({ markRead: false, background: true }), 80);
    };
    const onBusinessInboxMessage = ({ business_id: bid, conversation_id: cid } = {}) => {
      if (String(bid) === String(workspaceBusinessId)
          && (String(cid) === String(conversationId) || (legacyConversationId && String(cid) === String(legacyConversationId)))) {
        refreshBusinessThread();
      }
    };
    const onOrderChanged = (event) => {
      const bid = event?.business_id ?? event?.businessId ?? event?.order?.business_id;
      if (businessConversationType !== 'customer' || (bid != null && String(bid) !== String(workspaceBusinessId))) return;
      // Order events may carry only IDs. Read the authorized rail from the server.
      refreshBusinessThread();
    };
    const onBusinessTyping = ({ businessId: bid, conversationId: cid, userId }) => {
      if (!workspaceBusinessId || String(bid) !== String(workspaceBusinessId) || String(cid) !== String(conversationId)) return;
      if (String(userId) === String(user?.id)) return;
      setOtherTyping(true);
      clearTimeout(typingAutoClearRef.current);
      typingAutoClearRef.current = setTimeout(() => setOtherTyping(false), TYPING_AUTO_CLEAR_MS);
    };
    const onBusinessStoppedTyping = ({ businessId: bid, conversationId: cid, userId }) => {
      if (!workspaceBusinessId || String(bid) !== String(workspaceBusinessId) || String(cid) !== String(conversationId)) return;
      if (String(userId) === String(user?.id)) return;
      clearOtherTyping();
    };
    if (workspaceBusinessId) socket.on('business_inbox:message', onBusinessInboxMessage);
    if (workspaceBusinessId) {
      socket.on('business_inbox:conversation', onBusinessInboxMessage);
      socket.on('food:order:created', onOrderChanged);
      socket.on('food:order:updated', onOrderChanged);
      socket.on('business:user:typing', onBusinessTyping);
      socket.on('business:user:stopped_typing', onBusinessStoppedTyping);
    }
    socket.on('booking:chat_updated', onBookingChatUpdated);
    socket.on('user:typing', onTyping);
    socket.on('user:stopped_typing', onStoppedTyping);
    socket.on('messages:read', onMessagesRead);
    socket.on('message:deleted', onMessageDeleted);
    socket.on('message:updated', onMessageUpdated);
    socket.on('message:reaction', onMessageReaction);
    socket.on('message:reaction_removed', onMessageReaction);
    if (listenProfileChat) {
      socket.on('profile_chat:new_message', onProfileChatNew);
    }

    for (const [event, handler] of extraSocketEvents) {
      socket.on(event, handler);
    }

    return () => {
      socket.off('message:new', onMessageNew);
      if (workspaceBusinessId) socket.off('business_inbox:message', onBusinessInboxMessage);
      if (workspaceBusinessId) {
        clearTimeout(refreshTimer);
        socket.off('business_inbox:conversation', onBusinessInboxMessage);
        socket.off('food:order:created', onOrderChanged);
        socket.off('food:order:updated', onOrderChanged);
        socket.off('business:user:typing', onBusinessTyping);
        socket.off('business:user:stopped_typing', onBusinessStoppedTyping);
      }
      socket.off('booking:chat_updated', onBookingChatUpdated);
      socket.off('user:typing', onTyping);
      socket.off('user:stopped_typing', onStoppedTyping);
      socket.off('messages:read', onMessagesRead);
      socket.off('message:deleted', onMessageDeleted);
      socket.off('message:updated', onMessageUpdated);
      socket.off('message:reaction', onMessageReaction);
      socket.off('message:reaction_removed', onMessageReaction);
      if (listenProfileChat) {
        socket.off('profile_chat:new_message', onProfileChatNew);
      }
      for (const [event, handler] of extraSocketEvents) {
        socket.off(event, handler);
      }
    };
  }, [socket, conversationId, user?.id, clearOtherTyping, markConversationRead, appendMessageIfNew, listenProfileChat, workspaceBusinessId, businessConversationType, legacyConversationId, fetchMessages, removeMessage]); // eslint-disable-line react-hooks/exhaustive-deps -- extraSocketEvents intentionally omitted (often new [] per render)

  // ── Typing indicator emit ─────────────────────────────────────
  const handleInputChange = (e) => {
    const text = e.target.value;
    setDraft({ key: draftKey, text });
    saveMessageDraft(draftKey, text);
    if (!socket?.connected) return;
    if (!isTypingRef.current) {
      socket.emit(
        workspaceBusinessId ? 'business:typing:start' : 'typing:start',
        workspaceBusinessId ? { businessId: workspaceBusinessId, conversationId } : conversationId,
      );
      isTypingRef.current = true;
    }
    clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => {
      socket.emit(
        workspaceBusinessId ? 'business:typing:stop' : 'typing:stop',
        workspaceBusinessId ? { businessId: workspaceBusinessId, conversationId } : conversationId,
      );
      isTypingRef.current = false;
    }, TYPING_EMIT_COOLDOWN);
  };

  const stopTypingEmit = useCallback(() => {
    if (isTypingRef.current && socket) {
      clearTimeout(typingTimerRef.current);
      socket.emit(
        workspaceBusinessId ? 'business:typing:stop' : 'typing:stop',
        workspaceBusinessId ? { businessId: workspaceBusinessId, conversationId } : conversationId,
      );
      isTypingRef.current = false;
    }
  }, [socket, conversationId, workspaceBusinessId]);

  useEffect(() => () => {
    clearTimeout(typingTimerRef.current);
    clearTimeout(typingAutoClearRef.current);
    if (socket?.connected) stopTypingEmit();
  }, [socket, stopTypingEmit]);
  const handleBlur = () => stopTypingEmit();

  // ── Send ──────────────────────────────────────────────────────
  // Slice J, item 93: queued count for this thread only.
  const refreshOutboxCount = useCallback(async () => {
    const queue = getBrowserOutboxQueue(user?.id, workspaceBusinessId);
    if (!queue || !conversationId) {
      setOutboxState({ scope, pending: 0, blocked: null });
      return;
    }
    try {
      const pending = await queue.listFor(conversationId);
      if (scopeRef.current === scope) setOutboxState({ scope, pending: pending.length, blocked: pending[0]?.blocked ? pending[0] : null });
    } catch {
      // Outbox state is best effort; a failed count must not break sends.
    }
  }, [conversationId, user?.id, workspaceBusinessId, scope]);

  // Returns true when the server accepted the message, false otherwise.
  // `fromOutbox` skips re-enqueueing: a flushed entry is already queued
  // and stays there until a flush attempt succeeds.
  const sendContent = useCallback(async (content, tempId, attachments = [], clientMessageId, metadata = null, reply = null, fromOutbox = false) => {
    if (scopeRef.current !== scope || !user?.id) {
      if (fromOutbox) throw new Error('Workspace changed');
      return false;
    }
    try {
      const businessAttachments = attachments.map((attachment) => ({
        file_key: attachment.key,
        file_name: attachment.filename || attachment.name || 'Attachment',
        file_size_bytes: attachment.size || attachment.file_size_bytes || null,
        file_type: attachment.type || attachment.mimeType || attachment.file_type || null,
      }));
      const res = workspaceBusinessId
        ? await sendBusinessMessage(workspaceBusinessId, conversationId, {
          content,
          attachments: businessAttachments,
          clientMessageId,
          expectedSenderId: user.id,
        })
        : await api.post(`/messages/conversations/${conversationId}`, {
          content,
          attachments,
          clientMessageId,
          expectedSenderId: user.id,
          // Slice C: voice/location/GIF/mention metadata rides with the send.
          ...(metadata && Object.keys(metadata).length ? { metadata } : {}),
          // Slice B (D-1473): reply target rides with the send; the
          // business inbox endpoint has no reply field, so it stays
          // non-business only.
          ...(reply?.replyToMessageId ? { replyToMessageId: reply.replyToMessageId } : {}),
        }).then((response) => response.data);
      if (!res?.id) throw new Error('Missing message confirmation');
      if (scopeRef.current !== scope) return true;
      replaceTempMessage(tempId, workspaceBusinessId
        ? { ...res, attachments }
        : res);
      // Contact deterrence: calm, non-accusatory notice to the sender.
      const warnings = res?.warnings;
      if (Array.isArray(warnings) && warnings.includes('off_platform_contact')) {
        toast(t('messages.offPlatformWarning'), { icon: 'i', duration: 6000 });
      } else if (Array.isArray(warnings) && warnings.includes('contact_masked_before_hire')) {
        toast(t('paymentRail.chat.maskedBeforeHire'), { icon: 'i', duration: 6000 });
      } else if (Array.isArray(warnings) && warnings.includes('off_platform_reminder')) {
        toast(t('paymentRail.chat.offPlatformReminder'), { icon: 'i', duration: 6000 });
      }
      return true;
    } catch (err) {
      if (scopeRef.current !== scope) {
        if (fromOutbox) throw new Error('Workspace changed');
        return false;
      }
      const terminalState = resolveSendErrorState(err);
      const rejectOutbox = () => {
        if (!fromOutbox) return false;
        const status = err?.response?.status;
        const failure = new Error('Outbox send rejected');
        failure.permanent = err?.response?.data?.code !== 'outbox_sender_changed'
          && (Boolean(terminalState) || [400, 403, 404, 409, 410, 413, 415, 422].includes(status));
        throw failure;
      };
      if (terminalState === 'blocked_by_user') {
        // The viewer was blocked: terminal state, composer stays disabled,
        // and no retry loop is offered.
        setSendBlocked(true);
        setMessages((prev) =>
          prev.map((m) => (m.id === tempId ? { ...m, _pending: false, _failed: true } : m))
        );
        toast.error(t('messages.blockedSendText'));
        return rejectOutbox();
      }
      if (terminalState === 'recipient_inactive') {
        setCounterpartInactive(true);
        setMessages((prev) =>
          prev.map((m) => (m.id === tempId ? { ...m, _pending: false, _failed: true } : m))
        );
        toast.error(t('messages.recipientInactiveText'));
        return rejectOutbox();
      }
      if (terminalState === 'conversation_blocked') {
        // Dec 1 audit batch (C2, D-1158): the conversation was blocked by
        // an admin — terminal state with a customer-facing explanation.
        setConversationBlocked(true);
        setMessages((prev) =>
          prev.map((m) => (m.id === tempId ? { ...m, _pending: false, _failed: true } : m))
        );
        toast.error(t('messages.conversationBlockedText'));
        return rejectOutbox();
      }
      // Slice J, item 93: a send that fails while offline is queued, not
      // failed. The bubble shows "Waiting for connection" until the flush.
      if (!fromOutbox && !isBrowserOnline()) {
        const queue = getBrowserOutboxQueue(user?.id, workspaceBusinessId);
        if (queue) {
          try {
            await queue.enqueue({ conversationId, content, attachments, clientMessageId, tempId, metadata, replyToMessageId: reply?.replyToMessageId || null, replyTo: reply?.replyTo || null });
            setMessages((prev) =>
              prev.map((m) => (m.id === tempId ? { ...m, _pending: true, _failed: false, _queued: true } : m))
            );
            await refreshOutboxCount();
            return false;
          } catch {
            // Fall through to the failed state below.
          }
        }
      }
      console.error('[useConversationChat] send error:', err?.response?.status);
      if (!fromOutbox) {
        toast.error(err?.response?.status === 429
          ? t('messages.rateLimitedWait')
          : t('messages.sendFailedRetry'));
      }
      setMessages((prev) =>
        prev.map((m) => (m.id === tempId ? { ...m, _pending: false, _failed: true } : m))
      );
      return rejectOutbox();
    }
  }, [conversationId, user?.id, replaceTempMessage, workspaceBusinessId, t, refreshOutboxCount, scope]);

  // Slice J, item 93: flush this thread's queued messages in FIFO order
  // when the connection returns (or when the thread opens while online).
  const flushOutbox = useCallback(async (isCurrent) => {
    if (businessSendDisabled) return;
    const queue = getBrowserOutboxQueue(user?.id, workspaceBusinessId);
    if (!queue || !conversationId) return;
    await queue.flushFor(conversationId, async (entry) => {
      if (!isCurrent() || scopeRef.current !== scope) throw new Error('Workspace changed');
      // D-2466: flush replays the queued payload exactly, with
      // fromOutbox in its own slot. Passing true as metadata lost the
      // reply/metadata and re-enqueued failures as duplicates.
      const ok = await sendContent(
        entry.content,
        entry.tempId || `temp_${entry.id}`,
        entry.attachments || [],
        entry.clientMessageId,
        entry.metadata || null,
        { replyToMessageId: entry.replyToMessageId || null, replyTo: entry.replyTo || null },
        true,
      );
      if (!ok) throw new Error('Outbox send failed');
    });
    await refreshOutboxCount();
  }, [conversationId, user?.id, workspaceBusinessId, businessSendDisabled, sendContent, refreshOutboxCount, scope]);

  const sendMessage = useCallback(async ({ content, attachments, metadata, replyToMessageId = null, replyTo = null } = {}) => {
    // Terminal states: the composer is disabled, so never attempt a send.
    if (businessSendDisabled || sendBlocked || counterpartInactive || conversationBlocked) return;
    const storedAttachments = (attachments || []).map(toStoredAttachment).filter(Boolean);
    const text = (content ?? newMessage).trim();
    if ((!text && storedAttachments.length === 0) || sending || !conversationId) return;

    stopTypingEmit();
    setSending(true);
    setDraft({ key: draftKey, text: '' });
    clearMessageDraft(draftKey, newMessage);
    stickToBottomRef.current = true;
    setStickToBottom(true);

    const tempId = `temp_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const clientMessageId = createMessageRequestId();
    const optimisticMsg = {
      id: tempId,
      content: text,
      attachments: storedAttachments,
      metadata: metadata || null,
      sender_id: user?.id,
      sender_name: `${user?.first_name || ''} ${user?.last_name || ''}`.trim() || user?.name || '',
      created_at: new Date().toISOString(),
      _pending: true,
      _failed: false,
      _clientMessageId: clientMessageId,
      // Slice B (D-1473): the quote renders immediately; the server echo
      // replaces it with the stored reply target.
      reply_to_message_id: !workspaceBusinessId && replyToMessageId ? replyToMessageId : null,
      reply_to: !workspaceBusinessId && replyTo ? {
        id: replyTo.id,
        content: replyTo.content,
        sender_id: replyTo.sender_id,
        sender_name: replyTo.sender_name,
        created_at: replyTo.created_at,
      } : null,
    };
    messageIdsRef.current.add(tempId);
    pendingClientMessageRef.current.set(clientMessageId, tempId);
    setMessages((prev) => sortMessagesChronologically([...prev, optimisticMsg]));
    setSending(false);
    inputRef.current?.focus();
    // Slice J, item 98: haptic on send.
    triggerHaptic('send');
    // Slice J, item 96: optimistic list re-sort. The workspace listens for
    // this event and moves the conversation to the top immediately.
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('oxs:conversation-sent', {
        detail: {
          conversationId, workspaceBusinessId,
          message: { content: text, created_at: optimisticMsg.created_at },
        },
      }));
    }

    // Slice J, item 93: offline sends queue in the outbox (D-1544) and
    // flush when the connection returns; the bubble shows the waiting state.
    const queue = getBrowserOutboxQueue(user?.id, workspaceBusinessId);
    let queuedBeforeSend = false;
    try { queuedBeforeSend = Boolean(queue && await queue.countFor(conversationId)); } catch { /* best effort */ }
    if (scopeRef.current !== scope) return;
    if (!isBrowserOnline() || queuedBeforeSend) {
      if (queue) {
        setMessages((prev) =>
          prev.map((m) => (m.id === tempId ? { ...m, _queued: true } : m))
        );
        try {
          await queue.enqueue({
            conversationId,
            content: text,
            attachments: storedAttachments,
            clientMessageId,
            tempId,
            metadata: metadata || null,
            replyToMessageId: replyToMessageId || null,
            replyTo: replyTo || null,
          });
          await refreshOutboxCount();
          if (isBrowserOnline()) await flushOutbox(() => scopeRef.current === scope);
        } catch {
          setMessages((prev) =>
            prev.map((m) => (m.id === tempId ? { ...m, _pending: false, _failed: true } : m))
          );
        }
        return;
      }
    }

    await sendContent(text, tempId, storedAttachments, clientMessageId, metadata || null, { replyToMessageId, replyTo });
  }, [newMessage, draftKey, sending, stopTypingEmit, conversationId, user, sendContent, sendBlocked, counterpartInactive, conversationBlocked, businessSendDisabled, workspaceBusinessId, refreshOutboxCount, flushOutbox, scope]);
  const resolveOutboxBlocked = useCallback(async (discard) => {
    const queue = getBrowserOutboxQueue(user?.id, workspaceBusinessId);
    if (!queue || !outboxBlocked || scopeRef.current !== scope) return;
    try {
      if (!(await queue.resolveBlocked(conversationId, outboxBlocked.id, discard))) return;
      if (scopeRef.current !== scope) return;
      if (discard && outboxBlocked.tempId) removeMessage(outboxBlocked.tempId);
      await refreshOutboxCount();
      if (isBrowserOnline()) await flushOutbox(() => scopeRef.current === scope);
    } catch {
      toast.error(t('messages.sendFailedRetry'));
    }
  }, [user?.id, workspaceBusinessId, outboxBlocked, conversationId, scope, removeMessage, refreshOutboxCount, flushOutbox, t]);

  useEffect(() => {
    let current = true;
    const flush = () => flushOutbox(() => current).catch(() => {
      if (current) toast.error(t('messages.sendFailedRetry'));
    });
    void refreshOutboxCount();
    if (isBrowserOnline()) void flush();
    const unsubscribe = subscribeConnection((isNowOnline) => {
      setOnline(isNowOnline);
      if (isNowOnline) void flush();
    });
    return () => { current = false; unsubscribe(); };
  }, [refreshOutboxCount, flushOutbox, t]);

  const handleSend = useCallback(async (e) => {
    e?.preventDefault?.();
    await sendMessage();
  }, [sendMessage]);

  const retryMessage = useCallback(async (tempId) => {
    if (businessSendDisabled || sendBlocked || counterpartInactive || conversationBlocked) return;
    setMessages((prev) =>
      prev.map((m) => (m.id === tempId ? { ...m, _pending: true, _failed: false } : m))
    );
    const msg = await new Promise((resolve) => {
      setMessages((prev) => {
        const found = prev.find((m) => m.id === tempId);
        resolve(found);
        return prev;
      });
    });
    if (msg?._queued) {
      await refreshOutboxCount();
      return;
    }
    if (msg?.content || (msg?.attachments || []).length) {
      const clientMessageId = msg._clientMessageId || createMessageRequestId();
      if (!msg._clientMessageId) {
        setMessages((prev) => prev.map((item) => item.id === tempId
          ? { ...item, _clientMessageId: clientMessageId }
          : item));
      }
      pendingClientMessageRef.current.set(clientMessageId, tempId);
      await sendContent(msg.content || '', tempId, msg.attachments || [], clientMessageId, msg.metadata || null, {
        replyToMessageId: msg.reply_to_message_id || null,
        replyTo: msg.reply_to || null,
      });
    }
  }, [sendContent, sendBlocked, counterpartInactive, conversationBlocked, businessSendDisabled, refreshOutboxCount]);

  const handleKeyDown = (e) => {
    if (isImeComposing(e)) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  // ── Derived: "Seen" indicator ─────────────────────────────────
  const lastSentByMe = [...messages].reverse().find(m => m.sender_id === user?.id && !m._pending && !m._failed);
  const showSeen = lastReadAt && lastSentByMe &&
    new Date(lastReadAt) >= new Date(lastSentByMe.created_at);

  // D-2415: one message state store. Edit and reaction responses apply
  // immediately from the mutation response; socket echo is reconciliation,
  // not the only path, so a dropped socket cannot leave stale text.
  const applyMessageUpdate = useCallback((message) => {
    if (!message?.id) return;
    setMessages((prev) => sortMessagesChronologically(
      prev.map((item) => (String(item.id) === String(message.id) ? { ...item, ...message } : item)),
    ));
  }, []);
  const applyReactions = useCallback((messageId, reactions) => {
    setMessages((prev) => prev.map((item) => (
      String(item.id) === String(messageId) ? { ...item, reactions: reactions || [] } : item
    )));
  }, []);


  return {
    messages,
    appendMessageIfNew,
    applyMessageUpdate,
    applyReactions,
    removeMessage,
    fetchMessages,
    loadMoreMessages,
    hasMoreMessages,
    olderLoading,
    otherName,
    otherVerified,
    helperBusiness,
    jobTitle,
    otherUserId,
    jobId,
    helperId,
    legacyConversationId,
    businessConversationType,
    businessMeta,
    businessId,
    newMessage,
    loading,
    loadError,
    sending,
    notFound,
    sendBlocked,
    counterpartInactive,
    conversationBlocked,
    resetSendBlocked,
    otherTyping,
    showSeen,
    lastSentByMe,
    lastReadAt,
    stickToBottom,
    isArchived,
    isBusinessConversation: Boolean(workspaceBusinessId),
    // Slice J, item 93: offline outbox state for the waiting banner.
    outboxPending,
    outboxBlocked,
    retryOutbox: () => flushOutbox(() => scopeRef.current === scope),
    resolveOutboxBlocked,
    isOnline: online,
    messagesEndRef,
    threadRef,
    inputRef,
    handleInputChange,
    handleBlur,
    handleSend,
    handleKeyDown,
    sendMessage,
    retryMessage,
    handleThreadScroll,
    scrollToLatest,
    user,
  };
}
