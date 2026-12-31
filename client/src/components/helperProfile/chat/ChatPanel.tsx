import { isImeComposing } from '../../../utils/keyboardInput.js';
import React, { useState, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { X, Search, MessageCircle, Building2, LogIn, Trash2, Check, XCircle, Maximize2, Calendar, FileText, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import type {
  ChatSession,
  ChatDestination,
  ChatMessage,
  TimelineEvent,
  TimelineItem,
} from '../../../types/helperProfile';
import ChatDestinationDropdown from './ChatDestinationDropdown';
import StatusBadge from './StatusBadge';
import ChatTimeline from './ChatTimeline';
import MessageComposer from './MessageComposer';
import CreditRefundPanel from './CreditRefundPanel';
import ProviderMessengerToolbar from '../../messaging/ProviderMessengerToolbar';
import QuoteSharePanel from './QuoteSharePanel';
import PopSharePanel from './PopSharePanel';
import AgreementSharePanel from './AgreementSharePanel';
import PaymentRequestSharePanel from './PaymentRequestSharePanel';
import ConversationContactDrawer from '../../messaging/ConversationContactDrawer';
import QuoteHistoryPanel from '../../messaging/QuoteHistoryPanel';

import MessengerAvailabilityPicker from './MessengerAvailabilityPicker.jsx';
import { quoteEventContent } from './messengerQuotes.js';
import {
  buildMessengerBookingPayload,
  buildSlotConfirmationContent,
  buildSlotRequestMessage,
  canShowAvailabilityPicker,
  isProviderChatDestination,
  resolveClientTimezone,
} from './messengerAvailability.js';
import {
  buildProposeBookingPayload,
} from './messengerBookingRequests.js';
import { createBookingRequest } from '../../../api/bookings';
import api from '../../../api/axios';
import { useAuth } from '../../../context/AuthContext';
import useDestructiveConfirm from '../../../admin/hooks/useDestructiveConfirm';
import { useSocket } from '../../../hooks/useSocket';
import { useCapabilities } from '../../../hooks/useCapabilities';
import { useGuestProfileChatSocket } from '../../../hooks/useGuestProfileChatSocket.js';
import {
  readGuestContact,
  readGuestVerifiedSession,
  clearGuestVerifiedSession,
  shouldAppendGuestLiveMessage,
  mergeGuestHistory,
  mergeConversationHistory,
  countPrimaryConversationMessageOffset,
  isPrimaryServerMessageId,
  MESSENGER_MOBILE_BREAKPOINT,
} from './messengerDockState.js';
import { buildSupportEscalationHandoff } from './supportEscalationHandoff.js';
import {
  canVisitorLive,
  resolveAiFailureFromServer,
  resolveAiFailureRouting,
  resolveProviderPresenceTransition,
} from './profileChatRouting.js';
import { resolveDockChatChrome } from '../../messaging/messengerShellState';
import {
  HELPER_CHAT_QUICK_ACTIONS,
  buildDealTools,
  deriveJobContext,
  resolveAiAvailable,
  shouldShowQuickActions,
} from './helperChatV2.js';
import { createMessageRequestId } from '../../../lib/messageRequestId';
import '../../messaging/SharedMessengerShell.css';


interface ChatPanelProps {
  session: ChatSession;
  helperName: string;
  helperId: string;
  /** When set, the chat is scoped to a business (used on /business/:id pages). */
  businessId?: string;
  /** Visitor without an account - collect name/email and POST to guest session endpoint */
  isGuest?: boolean;
  /** When false, disables live chat mode; user can only use AI assistant */
  allowLiveChat?: boolean;
  /** 'sidebar' = embedded on desktop (no close btn). 'modal' = mobile drawer (shows close btn). 'dock' = messenger dock body. */
  variant?: 'sidebar' | 'modal' | 'dock';
  onClose?: () => void;
  className?: string;
  /** Override the chat destination (helper or oxsteed) from parent */
  destination?: ChatDestination;
  /** Callback when destination changes */
  onDestinationChange?: (destination: ChatDestination) => void;
  /** Ref to the message input textarea for external focus/scroll */
  messageInputRef?: React.RefObject<HTMLTextAreaElement>;
  roomy?: boolean;
  onExpand?: () => void;
  /** When false (dock closed), disconnect the guest /chat socket. Defaults true for sidebar. */
  dockOpen?: boolean;
  /** Fired when verified guest token expires so parent can re-show OTP gate */
  onGuestSessionExpired?: () => void;
  /**
   * Item 14 seam: whether the helper assistant is available right now.
   * Slice B owns the real signal; see helperChatV2.resolveAiAvailable.
   * When false, nothing on this surface mentions AI.
   */
  aiAvailable?: boolean;
  /** Pinned job context; derived from the timeline when omitted. */
  jobContext?: {
    title?: string; meta?: string; priceLabel?: string;
    statusLabel?: string; href?: string; bookingId?: string; jobId?: string;
  } | null;
  /** Messages legs (D-2372): reports the open conversation so the dock's
      full-page action can deep-link this thread instead of the list. */
  onConversationIdChange?: (conversationId: string | null) => void;
}

// ── Offline / Message-mode empty state ───────────────────────────────────────
const UnavailableState: React.FC<{ destination: ChatDestination; helperName: string }> = ({
  destination, helperName,
}) => {
  const { t } = useTranslation();
  const name = isProviderChatDestination(destination) ? helperName : t('helperProfile.chat.oxsteedSupportPlain');
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-3 px-6 text-center py-10">
      <div className="w-12 h-12 rounded-full bg-surf-gray-800 flex items-center justify-center">
        <MessageCircle className="w-6 h-6 text-fg-gray-muted" aria-hidden="true" />
      </div>
      <div>
        <p className="text-sm font-medium text-fg-white">{t('messages.isOffline', { name })}</p>
        <p className="text-xs text-fg-gray-muted mt-1 leading-relaxed">
          {t('messages.leaveMessage')}
        </p>
      </div>
    </div>
  );
};

// ── OxSteed context banner ────────────────────────────────────────────────────
const DestinationContextBanner: React.FC<{
  destination: ChatDestination;
  helperName: string;
  helperId: string;
  businessId?: string;
  timeline: TimelineItem[];
}> = ({ destination, helperName, helperId, businessId, timeline }) => {
  const { t } = useTranslation();
  if (isProviderChatDestination(destination)) return null;

  const returnTo = typeof window !== 'undefined'
    ? `${window.location.pathname}${window.location.search}`
    : undefined;
  const handoff = buildSupportEscalationHandoff({
    helperId,
    businessId,
    helperName,
    returnTo,
    timeline,
  });

  return (
    <div
      className="flex items-start gap-2 px-4 py-2.5 bg-violet-500/11 border-b border-violet-800/50"
      aria-label={t('messages.talkingToSupport', { name: helperName, support: t('messages.oxsteedSupport') })}
    >
      <Building2 className="w-3.5 h-3.5 text-fg-violet-muted flex-shrink-0 mt-0.5" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-xs text-fg-violet">
          {t('messages.talkingToSupport', { name: helperName, support: t('messages.oxsteedSupport') })}
        </p>
        <p className="text-[11px] text-fg-violet-muted/90 mt-0.5">
          {t('helperProfile.chat.oxsteedAiOnlyHint')}
        </p>
        <Link
          to={{ pathname: handoff.pathname, search: handoff.search }}
          state={handoff.state}
          className="inline-block mt-1.5 text-xs font-semibold text-fg-violet-strong underline hover:text-fg-white"
        >
          {t('helperProfile.chat.talkToHumanCta')}
        </Link>
      </div>
    </div>
  );
};

// ── Sign-in prompt (shown to unauthenticated users when helper is live) ───────
const SignInPrompt: React.FC<{ helperName: string; aiAvailable?: boolean }> = ({ helperName, aiAvailable = false }) => {
  const { t } = useTranslation();
  return (
    <div className="mx-4 my-3 p-3 bg-orange-500/10 border border-line-orange-500/65 rounded-xl flex items-start gap-2.5">
      <LogIn className="w-4 h-4 text-fg-orange-muted flex-shrink-0 mt-0.5" aria-hidden="true" />
      <div>
        <p className="text-xs text-fg-orange-strong leading-relaxed">
          <span className="font-semibold">{t('messages.helperIsOnline', { name: helperName })}</span>{' '}
          <Link to="/login" className="underline hover:text-fg-orange-strong">{t('auth.signIn') || 'Sign in'}</Link>{' '}
          {aiAvailable ? t('messages.signInForReal') : t('messages.signInForRealPlain', { name: helperName })}
        </p>
      </div>
    </div>
  );
};

// ── Main ChatPanel ────────────────────────────────────────────────────────────
const ChatPanel: React.FC<ChatPanelProps> = ({
  session: initialSession,
  helperName,
  helperId,
  businessId,
  isGuest = false,
  allowLiveChat = true,
  variant = 'sidebar',
  onClose,
  className = '',
  destination: externalDestination,
  onDestinationChange,
  messageInputRef,
  roomy = false,
  onExpand,
  dockOpen = true,
  onGuestSessionExpired,
  aiAvailable: aiAvailableProp,
  jobContext: jobContextProp,
  onConversationIdChange,
}) => {
  const { t } = useTranslation();
  const { user } = useAuth();

  const isProviderActor = Boolean(
    user?.id && (
      String(user.id) === String(helperId) ||
      (businessId && (user.role === 'business' || user.roles?.includes?.('business_owner')))
    )
  );

  const {
    socket,
    connectionState: userConnectionState,
    joinConversation,
    leaveConversation,
    connected: socketConnected,
  } = useSocket();

  const [session,          setSession]          = useState<ChatSession>(initialSession);
  // Dec 1 audit batch (C2, D-1158): clear-chat confirm goes through the
  // shared destructive-confirm dialog instead of window.confirm.
  const { confirmDestructive, dialog: confirmDialog } = useDestructiveConfirm();
  const [sending,          setSending]          = useState(false);
  const sendingRef = useRef(false);
  const [guestName,        setGuestName]        = useState('');
  const [guestEmail,       setGuestEmail]       = useState('');
  /** Guest saved contact locally - send button sends message + this contact */
  const [guestContactSaved, setGuestContactSaved] = useState(() => {
    if (!isGuest) return false;
    return Boolean(readGuestContact(helperId, businessId));
  });
  const [conversationId,   setConversationId]   = useState<string | null>(null);
  useEffect(() => {
    onConversationIdChange?.(conversationId);
  }, [conversationId, onConversationIdChange]);
  // threadId ties this chat session to server-side Redis history (AI mode only).
  // null until the first AI response is received; echoed back on every subsequent send.
  const [threadId,         setThreadId]         = useState<string | null>(null);
  const internalTextareaRef = React.useRef<HTMLTextAreaElement>(null);
  const textareaRef = messageInputRef || internalTextareaRef;

  // Compact, on-demand conversation search.
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<ChatMessage[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchRequestRef = useRef(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Keep readers in place when a new message arrives while they review history.
  const [stickToBottom, setStickToBottom] = useState(true);
  const stickToBottomRef = useRef(true);
  const [unreadCount, setUnreadCount] = useState(0);
  const unreadMessageIdsRef = useRef(new Set<string>());

  // Pagination state (D-3110: offset = durable server rows, order=desc)
  const [hasMoreMessages,  setHasMoreMessages]  = useState(true);
  const [loadingOlder,     setLoadingOlder]     = useState(false);
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const pendingOlderScrollRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
  const loadingOlderRef = useRef(false);

  const updateMessageDeliveryStatus = useCallback((
    messageId: string,
    deliveryStatus: ChatMessage['deliveryStatus'],
  ) => {
    setSession(prev => ({
      ...prev,
      timeline: prev.timeline.map(item =>
        item.itemType === 'message' && item.id === messageId
          ? { ...item, deliveryStatus }
          : item
      ),
    }));
  }, []);

  const clearUnreadMessages = useCallback(() => {
    unreadMessageIdsRef.current.clear();
    setUnreadCount(0);
  }, []);

  const markIncomingMessageUnread = useCallback((messageId: string) => {
    const container = timelineScrollRef.current;
    const nearBottom = !container
      || container.scrollHeight - container.scrollTop - container.clientHeight < 96;
    if (nearBottom) return;

    const normalizedId = String(messageId || '');
    if (!normalizedId || unreadMessageIdsRef.current.has(normalizedId)) return;
    unreadMessageIdsRef.current.add(normalizedId);
    stickToBottomRef.current = false;
    setStickToBottom(false);
    setUnreadCount(unreadMessageIdsRef.current.size);
  }, []);

  // Inline-edit state for ChatPanel messages
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingText,      setEditingText]      = useState('');
  const guestClaimKeyRef = useRef<string | null>(null);
  const [showAvailability, setShowAvailability] = useState(false);
  const [showProviderQuoteShare, setShowProviderQuoteShare] = useState(false);
  const [showGuestQuoteHistory, setShowGuestQuoteHistory] = useState(false);
  const [showProviderPopShare, setShowProviderPopShare] = useState(false);
  const [showProviderAgreementShare, setShowProviderAgreementShare] = useState(false);
  const [showProviderPayReqShare, setShowProviderPayReqShare] = useState(false);
  const [showContactDrawer, setShowContactDrawer] = useState(false);
  const [showCreditRefund, setShowCreditRefund] = useState(false);
  const [refundTarget, setRefundTarget] = useState<any>(null);
  const [schedulingQuote, setSchedulingQuote] = useState<null | { kind: string; id: string; token?: string }>(null);
  const [proposingBookingId, setProposingBookingId] = useState<string | number | null>(null);
  /** AI-failure / presence routing banners (not a dead error bubble alone) */
  const [routingNotice, setRoutingNotice] = useState<null | {
    kind: 'ai_to_helper' | 'verify_for_live' | 'escalate_support' | 'fallback_to_ai' | 'offer_connect_live';
  }>(null);
  const [escalationOpen, setEscalationOpen] = useState(false);
  const prevHelperStatusRef = useRef<string | null>(null);
  const autoRetryLiveRef = useRef(false);
  const pendingProfileMessageIdRef = useRef<string | null>(null);
  const pendingBookingRequestIdsRef = useRef(new Map<string, string>());
  const bookingSubmittingRef = useRef(false);
  const [bookingSubmitting, setBookingSubmitting] = useState(false);

  // ── Live status polling ───────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    // Business profiles do not receive the owner's user id (GV-5), so they
    // poll the business-scoped status endpoint instead of /helpers/null/status.
    const statusPath = helperId
      ? `/helpers/${encodeURIComponent(helperId)}/status`
      : businessId
        ? `/businesses/${encodeURIComponent(businessId)}/status`
        : null;
    if (!statusPath) return undefined;
    const checkStatus = async () => {
      try {
        const { data } = await api.get(statusPath);
        if (cancelled) return;
        const nextStatus = data.helperStatus;
        setSession(prev => {
          const previousStatus = prevHelperStatusRef.current ?? prev.helperStatus;
          const presence = resolveProviderPresenceTransition({
            previousStatus,
            nextStatus,
            destination: prev.destination,
          });
          prevHelperStatusRef.current = nextStatus;

          // Schedule notice updates outside the updater when possible via microtask
          queueMicrotask(() => {
            if (presence.action === 'fallback_to_ai') {
              setRoutingNotice({ kind: 'fallback_to_ai' });
              setConversationId(null);
              setThreadId(null);
            } else if (presence.action === 'offer_connect_live') {
              setRoutingNotice({ kind: 'offer_connect_live' });
            }
          });

          return {
            ...prev,
            helperStatus: nextStatus,
            status: isProviderChatDestination(prev.destination) ? nextStatus : prev.oxsteedStatus,
          };
        });
      } catch { /* silent */ }
    };
    checkStatus();
    const interval = setInterval(checkStatus, 30_000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [helperId, businessId]);

  const guestStorageKey = `oxs:guest-contact:${helperId}:${businessId ?? 'personal'}`;
  const guestTokenKey = `oxs:guest-token:${helperId}:${businessId ?? 'personal'}`;
  // Prefer opaque verified guest session (OTP) over legacy JWT-shaped guest tokens.
  useEffect(() => {
    if (!isGuest) return;
    const verified = readGuestVerifiedSession(helperId, businessId);
    if (!verified) return;
    if (verified.name) setGuestName(verified.name);
    if (verified.email) setGuestEmail(verified.email);
    setGuestContactSaved(true);
  }, [isGuest, helperId, businessId]);


  useEffect(() => {
    if (!isGuest) return;

    // Try to restore from URL guest-token param first (returning visitor)
    const params = new URLSearchParams(window.location.search);
    const urlToken = params.get('guest-token');

    let restored = false;

    if (urlToken) {
      try {
        const decoded = JSON.parse(atob(urlToken.split('.')[1])) as any;
        const now = Math.floor(Date.now() / 1000);
        if (decoded.exp && decoded.exp < now) {
          // Token expired
          localStorage.removeItem(guestTokenKey);
          return;
        }
        if (decoded.guestEmail?.trim()) {
          setGuestEmail(decoded.guestEmail.trim());
          setGuestName(decoded.guestName?.trim() || '');
          if (decoded.guestEmail?.trim() && decoded.guestName?.trim()) {
            setGuestContactSaved(true);
            localStorage.setItem(guestTokenKey, urlToken);
            restored = true;
          }
        }
      } catch {
        // Invalid token, ignore
      }
    }

    // Fall back to localStorage guest token
    if (!restored) {
      try {
        const savedToken = localStorage.getItem(guestTokenKey);
        if (savedToken) {
          const decoded = JSON.parse(atob(savedToken.split('.')[1])) as any;
          const now = Math.floor(Date.now() / 1000);
          if (decoded.exp && decoded.exp < now) {
            localStorage.removeItem(guestTokenKey);
            return;
          }
          if (decoded.guestEmail?.trim()) {
            setGuestEmail(decoded.guestEmail.trim());
            setGuestName(decoded.guestName?.trim() || '');
            if (decoded.guestEmail?.trim() && decoded.guestName?.trim()) {
              setGuestContactSaved(true);
              restored = true;
            }
          }
        }
      } catch {
        localStorage.removeItem(guestTokenKey);
      }
    }

    // Fall back to sessionStorage contact form data
    if (!restored) {
      try {
        const raw = sessionStorage.getItem(guestStorageKey);
        if (!raw) return;
        const parsed = JSON.parse(raw) as { name?: string; email?: string };
        if (parsed?.name?.trim()) setGuestName(parsed.name.trim());
        if (parsed?.email?.trim()) setGuestEmail(parsed.email.trim());
        if (parsed?.name?.trim() && parsed?.email?.trim()) setGuestContactSaved(true);
      } catch {
        /* ignore */
      }
    }
  }, [isGuest, guestStorageKey, guestTokenKey]);

  useEffect(() => {
    if (!isGuest || !isProviderChatDestination(session.destination)) return;
    if (!user?.email || !guestContactSaved) return;

    const guestEmailNormalized = guestEmail.trim().toLowerCase();
    const userEmailNormalized = String(user.email || '').trim().toLowerCase();
    if (!guestEmailNormalized || guestEmailNormalized !== userEmailNormalized) return;

    const claimKey = `${helperId}:${businessId ?? 'personal'}:${guestEmailNormalized}`;
    if (guestClaimKeyRef.current === claimKey) return;

    let cancelled = false;
    guestClaimKeyRef.current = claimKey;

    (async () => {
      try {
        const { data } = await api.post('/chat/sessions/guest/claim');
        if (cancelled) return;

        const claimedConversation = Array.isArray(data?.claimed)
          ? data.claimed.find((item: any) => item?.conversationId)
          : null;
        if (claimedConversation?.conversationId) {
          setConversationId(String(claimedConversation.conversationId));
        }

        if (Number(data?.count || 0) > 0) {
          toast.success(t('messages.guestClaimedToast'));
        }
      } catch {
        if (!cancelled) {
          guestClaimKeyRef.current = null;
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isGuest, session.destination, user?.email, guestContactSaved, guestEmail, helperId, businessId, t]);

  // Reset pagination when conversation changes
  useEffect(() => {
    setHasMoreMessages(true);
  }, [conversationId]);

  // F1 (Dec 30 review): resolve an existing primary thread when a signed-in
  // user opens the profile dock, so history is not empty until the first send.
  const resolveConversationRequest = useRef(0);
  useEffect(() => {
    if (isGuest || !user?.id || !helperId || !dockOpen) return undefined;
    if (!isProviderChatDestination(session.destination)) return undefined;
    const request = ++resolveConversationRequest.current;
    void api.post('/messages/conversations', {
      helperId,
      ...(businessId ? { businessId } : {}),
      ...(jobContextProp?.jobId ? { jobId: jobContextProp.jobId } : {}),
    }).then(({ data }) => {
      if (request !== resolveConversationRequest.current) return;
      if (data?.id) setConversationId(String(data.id));
    }).catch(() => {
      // No thread yet is normal before the first message.
    });
    return () => { resolveConversationRequest.current += 1; };
  }, [
    isGuest,
    user?.id,
    helperId,
    businessId,
    dockOpen,
    session.destination,
    jobContextProp?.jobId,
  ]);

  // Hydrate live threads from the primary messages API (newest page first).
  const conversationHistoryRequest = useRef(0);
  useEffect(() => {
    if (!conversationId || !user?.id) return undefined;
    const request = ++conversationHistoryRequest.current;
    const requestedId = conversationId;
    const controller = new AbortController();
    const tabVisible = typeof document === 'undefined' || document.visibilityState === 'visible';
    void api.get(`/messages/conversations/${conversationId}`, {
      params: {
        limit: 50,
        offset: 0,
        order: 'desc',
        markRead: Boolean(dockOpen && tabVisible),
      },
      signal: controller.signal,
    }).then(({ data }) => {
      if (request !== conversationHistoryRequest.current || requestedId !== conversationId) return;
      const rows = Array.isArray(data) ? data : [];
      setSession((prev) => ({
        ...prev,
        timeline: mergeConversationHistory(prev.timeline, rows, user.id),
      }));
      setHasMoreMessages(rows.length >= 50);
      if (dockOpen && tabVisible) clearUnreadMessages();
    }).catch((err) => {
      if (controller.signal.aborted) return;
      if (request === conversationHistoryRequest.current) {
        console.error('Error loading conversation history:', err);
      }
    });
    return () => controller.abort();
  }, [conversationId, user?.id, dockOpen, clearUnreadMessages]);

  // ── Real-time: listen for helper replies via Socket.IO ───────────────────
  useEffect(() => {
    if (!socket || !conversationId) return;
    if (socketConnected) joinConversation(conversationId);

    const handleNewMessage = (payload: { conversationId: string; message: any }) => {
      if (payload.conversationId !== conversationId) return;
      const msg = payload.message;
      const timelineMsg: ChatMessage = {
        id:         String(msg.id),
        itemType:   'message',
        authorType: 'helper_human',
        content:    msg.content,
        timestamp:  msg.created_at || new Date().toISOString(),
      };
      markIncomingMessageUnread(timelineMsg.id);
      setSession(prev => ({
        ...prev,
        typing:   null,
        timeline: [...prev.timeline, timelineMsg],
      }));
    };

    const handleMessageEdited = (payload: { conversationId: string; message: any }) => {
      if (payload.conversationId !== conversationId) return;
      const msg = payload.message;
      setSession(prev => ({
        ...prev,
        timeline: prev.timeline.map(item =>
          item.itemType === 'message' && item.id === String(msg.id)
            ? { ...item, content: msg.content, timestamp: msg.edited_at || item.timestamp }
            : item
        ),
      }));
    };

    const handleMessageDeleted = (payload: { conversationId: string; messageId: string }) => {
      if (payload.conversationId !== conversationId) return;
      setSession(prev => ({
        ...prev,
        timeline: prev.timeline.filter(item => !(item.itemType === 'message' && item.id === String(payload.messageId))),
      }));
    };

    const handleMessagesRead = (payload: { conversationId: string; readBy: string; readAt: string }) => {
      if (payload.conversationId !== conversationId) return;
      // Mark all messages sent by current user as read
      setSession(prev => ({
        ...prev,
        timeline: prev.timeline.map(item =>
          item.itemType === 'message' && item.authorType === 'user'
            ? { ...item, isRead: true, readAt: payload.readAt }
            : item
        ),
      }));
    };

    const handleBookingChatUpdated = (payload: any) => {
      try {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('oxs:booking-chat-updated', { detail: payload }));
        }
      } catch { /* ignore */ }
    };

    socket.on('message:new', handleNewMessage);
    socket.on('message:edited', handleMessageEdited);
    socket.on('message:deleted', handleMessageDeleted);
    socket.on('messages:read', handleMessagesRead);
    socket.on('booking:chat_updated', handleBookingChatUpdated);
    return () => {
      if (socketConnected) leaveConversation(conversationId);
      socket.off('message:new', handleNewMessage);
      socket.off('message:edited', handleMessageEdited);
      socket.off('message:deleted', handleMessageDeleted);
      socket.off('messages:read', handleMessagesRead);
      socket.off('booking:chat_updated', handleBookingChatUpdated);
    };
  }, [socket, conversationId, markIncomingMessageUnread, socketConnected, joinConversation, leaveConversation]);

  // ── Guest live /chat socket (OTP-verified; separate from JWT useSocket) ───
  const verifiedGuestSession = isGuest ? readGuestVerifiedSession(helperId, businessId) : null;
  const handleGuestLiveMessage = useCallback((incoming: ChatMessage) => {
    if (!shouldAppendGuestLiveMessage(session.timeline, incoming)) return;
    markIncomingMessageUnread(incoming.id);
    setSession((prev) => {
      if (!shouldAppendGuestLiveMessage(prev.timeline, incoming)) return prev;
      return {
        ...prev,
        typing: null,
        timeline: [...prev.timeline, incoming],
      };
    });
  }, [markIncomingMessageUnread, session.timeline]);
  const handleGuestSocketExpired = useCallback(() => {
    clearGuestVerifiedSession(helperId, businessId);
    toast.error(t('helperProfile.messenger.guestSessionExpired'));
    onGuestSessionExpired?.();
  }, [helperId, businessId, onGuestSessionExpired, t]);
  const { connectionState: guestConnectionState } = useGuestProfileChatSocket({
    enabled: Boolean(dockOpen),
    isGuest,
    guestToken: verifiedGuestSession?.guestToken || '',
    guestSessionId: verifiedGuestSession?.sessionId || '',
    expiresAt: verifiedGuestSession?.expiresAt ?? null,
    onMessage: handleGuestLiveMessage,
    onExpired: handleGuestSocketExpired,
  });

  // A verified guest's history is server-owned. The socket is intentionally
  // disconnected while the dock is closed, so fetch on open and reconnect
  // instead of assuming every message was delivered live.
  const [guestHistoryLoading, setGuestHistoryLoading] = useState(false);
  const [guestHistoryFailed, setGuestHistoryFailed] = useState(false);
  const [guestHistoryRetry, setGuestHistoryRetry] = useState(0);
  const guestToken = verifiedGuestSession?.guestToken || '';
  const guestSessionId = verifiedGuestSession?.sessionId || '';
  const guestHistoryScope = JSON.stringify([helperId, businessId, guestSessionId, guestToken]);
  const guestHistoryScopeRef = useRef(guestHistoryScope);
  guestHistoryScopeRef.current = guestHistoryScope;
  const latestTimelineRef = useRef(session.timeline);
  latestTimelineRef.current = session.timeline;
  const guestHistoryEnabled = Boolean(isGuest && dockOpen && guestToken && guestSessionId && isProviderChatDestination(session.destination));
  const guestHistoryConnected = guestConnectionState === 'connected';

  useEffect(() => {
    if (!guestHistoryEnabled) {
      setGuestHistoryLoading(false);
      setGuestHistoryFailed(false);
      return undefined;
    }
    const requestedScope = guestHistoryScope;
    const controller = new AbortController();
    const isCurrent = () => !controller.signal.aborted && guestHistoryScopeRef.current === requestedScope;
    setGuestHistoryLoading(true);
    setGuestHistoryFailed(false);
    void api.get('/chat/sessions/guest/messages', {
      headers: { 'X-Guest-Profile-Token': guestToken, 'X-Guest-Session-Id': guestSessionId },
      signal: controller.signal,
    }).then(({ data }) => {
      if (!isCurrent()) return;
      if (!Array.isArray(data)) throw new Error('guest_history_unconfirmed');
      // When reading older messages, report newly recovered provider rows
      // as unread; never drop a more recent socket arrival or pending send.
      const previous = latestTimelineRef.current;
      const merged = mergeGuestHistory(previous, data) as TimelineItem[];
      if (!stickToBottomRef.current && previous.length) {
        for (const item of merged) {
          if (item.itemType === 'message' && item.authorType !== 'user'
            && !previous.some(old => String(old.id) === String(item.id))) markIncomingMessageUnread(item.id);
        }
      }
      setSession(prev => ({ ...prev, timeline: mergeGuestHistory(prev.timeline, data) as TimelineItem[] }));
    }).catch(err => {
      if (!isCurrent()) return;
      if (err?.response?.status === 401) {
        const current = readGuestVerifiedSession(helperId, businessId);
        if (current?.guestToken === guestToken && current.sessionId === guestSessionId) handleGuestSocketExpired();
        return;
      }
      setGuestHistoryFailed(true);
    }).finally(() => {
      if (isCurrent()) setGuestHistoryLoading(false);
    });
    return () => controller.abort();
  }, [guestHistoryEnabled, guestHistoryConnected, guestHistoryScope, guestToken, guestSessionId,
    helperId, businessId, guestHistoryRetry, handleGuestSocketExpired, markIncomingMessageUnread]);

  // Item 13 (D-2263): AI surfaces exist only while the server has just
  // verified the provider healthy. Otherwise the helper destination is
  // plain message mode for the human and the OxSteed destination is gone.
  const { isAvailable: capabilityAvailable } = useCapabilities();
  const aiAvailable = capabilityAvailable('aiSupport') && resolveAiAvailable({ aiAvailable: aiAvailableProp, session });
  const effectiveHelperStatus = !aiAvailable && session.helperStatus === 'ai_assistant'
    ? 'message_mode' : session.helperStatus;
  const effectiveOxsteedStatus = !aiAvailable && session.oxsteedStatus === 'ai_assistant'
    ? 'offline' : session.oxsteedStatus;
  const currentStatus =
    isProviderChatDestination(session.destination) ? effectiveHelperStatus : effectiveOxsteedStatus;
  const liveProviderChat = isProviderChatDestination(session.destination) && currentStatus === 'live';
  const showConnectionWarning = liveProviderChat && (isGuest ? Boolean(verifiedGuestSession) : Boolean(user));
  const realtimeConnectionState = isGuest ? guestConnectionState : userConnectionState;

  const handleDestinationChange = useCallback((dest: ChatDestination) => {
    // Dropdown exposes provider as `helper`; business-only profiles keep `business`.
    const resolved: ChatDestination =
      dest === 'helper' && businessId ? 'business' : dest;
    setSession(prev => ({
      ...prev,
      destination: resolved,
      status: isProviderChatDestination(resolved) ? prev.helperStatus : prev.oxsteedStatus,
    }));
    if (onDestinationChange) {
      onDestinationChange(resolved);
    }
  }, [onDestinationChange, businessId]);

  useEffect(() => {
    if (!aiAvailable && !isProviderChatDestination(session.destination)) {
      handleDestinationChange(businessId ? 'business' : 'helper');
    }
  }, [aiAvailable, session.destination, businessId, handleDestinationChange]);

  // Sync external destination prop
  useEffect(() => {
    if (externalDestination) {
      setSession(prev => ({
        ...prev,
        destination: externalDestination,
        status: externalDestination === 'helper' ? prev.helperStatus : prev.oxsteedStatus,
      }));
      }
  }, [externalDestination]);

  const applyAiFailureRouting = useCallback(async ({
    data,
    userMsg,
    clientMessageId,
    destinationOverride,
  }: {
    data?: {
      aiFailed?: boolean;
      type?: string;
      providerOnline?: boolean;
      helperOnline?: boolean;
      suggestedAction?: string | null;
      authorType?: string;
      reply?: string | null;
      threadId?: string | null;
    } | null;
    userMsg: ChatMessage;
    clientMessageId?: string;
    destinationOverride?: ChatDestination;
  }) => {
    const providerOnline = Boolean(
      data?.providerOnline ?? data?.helperOnline ?? (session.helperStatus === 'live'),
    );
    const verifiedGuest = isGuest ? readGuestVerifiedSession(helperId, businessId) : null;
    const canLive = canVisitorLive({
      isAuthenticated: Boolean(user),
      guestVerified: Boolean(verifiedGuest),
    });
    const currentDest = destinationOverride || session.destination;
    const decision = data?.suggestedAction || data?.aiFailed || data?.type === 'ai_error'
      ? resolveAiFailureFromServer({
          suggestedAction: data?.suggestedAction ?? null,
          aiFailed: true,
          providerOnline,
          canLive,
          allowLiveChat,
          destination: currentDest,
          canBeProvider: true,
        })
      : resolveAiFailureRouting({
          aiFailed: true,
          destination: currentDest,
          providerOnline,
          canLive,
          allowLiveChat,
          canBeProvider: true,
        });

    // Prefer auto-switch + retry into live when safe (one shot).
    if (decision.autoRetryLive && !autoRetryLiveRef.current) {
      autoRetryLiveRef.current = true;
      const providerDest: ChatDestination = businessId ? 'business' : 'helper';
      if (decision.autoSwitchHelper || !isProviderChatDestination(currentDest)) {
        handleDestinationChange(providerDest);
      }
      setRoutingNotice({ kind: 'ai_to_helper' });
      setEscalationOpen(false);
      const switchBanner: TimelineEvent = {
        id: `evt-${Date.now()}-ai-to-helper`,
        itemType: 'system',
        eventType: 'message_queued',
        content: t('helperProfile.chat.aiUnavailableConnecting', { name: helperName }),
        timestamp: new Date().toISOString(),
      };
      setSession(prev => ({
        ...prev,
        destination: providerDest,
        status: prev.helperStatus,
        typing: { authorType: 'helper_ai', authorLabel: helperName },
        timeline: [...prev.timeline, switchBanner],
      }));

      try {
        const guestHeaders = verifiedGuest
          ? {
              'X-Guest-Profile-Token': verifiedGuest.guestToken,
              'X-Guest-Session-Id': verifiedGuest.sessionId,
            }
          : undefined;
        const retryRes = await api.post('/chat/profile-message', {
          helperId,
          ...(businessId ? { businessId } : {}),
          destination: providerDest,
          ...(isGuest ? {
            guestName: guestName.trim(),
            guestEmail: guestEmail.trim(),
            guestSessionId: verifiedGuest?.sessionId,
          } : {}),
          ...(clientMessageId ? { clientMessageId } : {}),
          language: localStorage.getItem('oxs:language') || 'en',
          messages: (session.timeline.some(
            item => item.itemType === 'message' && item.id === userMsg.id
          ) ? session.timeline : [...session.timeline, userMsg])
            .filter(i => i.itemType === 'message')
            .map(i => {
              const m = i as ChatMessage;
              return {
                role: m.authorType === 'user' ? 'user' : 'assistant',
                content: m.content,
              };
            }),
        }, guestHeaders ? { headers: guestHeaders } : undefined);
        const retryData = retryRes.data;
        if (retryData?.type === 'live') {
          if (retryData.conversationId) setConversationId(retryData.conversationId);
          setThreadId(null);
          const waiting: TimelineEvent = {
            id: `evt-${Date.now()}-live`,
            itemType: 'system',
            eventType: 'message_sent',
            content: t('messages.messageSentWaiting', { name: helperName }),
            timestamp: new Date().toISOString(),
          };
          setSession(prev => ({
            ...prev,
            typing: null,
            timeline: [...prev.timeline, waiting],
          }));
          return true;
        }
      } catch {
        /* fall through to escalation / verify UI */
      } finally {
        autoRetryLiveRef.current = false;
      }
    }

    const errMsg: ChatMessage = {
      id: `msg-${Date.now()}-err`,
      itemType: 'message',
      authorType: (data?.authorType as ChatMessage['authorType']) || (currentDest === 'helper' ? 'helper_ai' : 'oxsteed_ai'),
      content: t('messages.aiError'),
      timestamp: new Date().toISOString(),
    };
    const events: TimelineItem[] = [errMsg];

    if (decision.showVerifyBanner) {
      setRoutingNotice({ kind: 'verify_for_live' });
      events.push({
        id: `evt-${Date.now()}-verify`,
        itemType: 'system',
        eventType: 'message_queued',
        content: t('helperProfile.chat.verifyToReachHuman', { name: helperName }),
        timestamp: new Date().toISOString(),
      } as TimelineEvent);
    } else if (decision.showEscalationPanel || decision.action === 'escalate_support') {
      setRoutingNotice({ kind: 'escalate_support' });
      setEscalationOpen(true);
      events.push({
        id: `evt-${Date.now()}-escalate`,
        itemType: 'system',
        eventType: 'message_queued',
        content: t('helperProfile.chat.aiUnavailableEscalate'),
        timestamp: new Date().toISOString(),
      } as TimelineEvent);
    } else {
      setRoutingNotice(null);
    }

    setSession(prev => ({
      ...prev,
      typing: null,
      timeline: [...prev.timeline, ...events],
    }));
    return false;
  }, [
    allowLiveChat,
    businessId,
    guestEmail,
    guestName,
    handleDestinationChange,
    helperId,
    helperName,
    isGuest,
    session,
    t,
    user,
  ]);

  const handleSend = useCallback(async (text: string, attachment?: { url: string; key: string | null; name: string; size: number; mimeType: string }, retryMessage?: ChatMessage) => {
    if (sendingRef.current || bookingSubmittingRef.current) return;

    if (isGuest && isProviderChatDestination(session.destination)) {
      const name = guestName.trim();
      const email = guestEmail.trim();
      if (!guestContactSaved || !name || !email) {
        toast.error(t('messages.guestSaveContactFirst'));
        return;
      }
    }

    sendingRef.current = true;
    const msgContent = retryMessage
      ? retryMessage.content
      : attachment
        ? `${text ? text + '\n' : ''}[attachment:${attachment.url}|${attachment.name}|${attachment.mimeType}]`
        : text;
    const clientMessageId = retryMessage?.clientMessageId
      || pendingProfileMessageIdRef.current
      || createMessageRequestId();
    pendingProfileMessageIdRef.current = clientMessageId;

    const userMsg: ChatMessage = retryMessage
      ? { ...retryMessage, clientMessageId, deliveryStatus: 'sending' }
      : {
          id: `msg-${Date.now()}`,
          itemType: 'message',
          authorType: 'user',
          content: msgContent,
          timestamp: new Date().toISOString(),
          clientMessageId,
          deliveryStatus: 'sending',
          ...(attachment ? { attachment } : {}),
        };
    setSession(prev => ({
      ...prev,
      typing: { authorType: isProviderChatDestination(session.destination) ? 'helper_ai' : 'oxsteed_ai', authorLabel: aiAvailable ? t('helperProfile.chat.aiAssistant') : helperName },
      timeline: retryMessage
        ? prev.timeline.map(item => item.itemType === 'message' && item.id === retryMessage.id ? userMsg : item)
        : [...prev.timeline, userMsg],
    }));
    stickToBottomRef.current = true;
    setStickToBottom(true);
    clearUnreadMessages();
    setSending(true);
    setEscalationOpen(false);

    try {
      const verifiedGuest = isGuest ? readGuestVerifiedSession(helperId, businessId) : null;
      const guestHeaders = verifiedGuest
        ? {
            'X-Guest-Profile-Token': verifiedGuest.guestToken,
            'X-Guest-Session-Id': verifiedGuest.sessionId,
          }
        : undefined;
      const requestTimeline = session.timeline.some(
        item => item.itemType === 'message' && item.id === userMsg.id
      ) ? session.timeline : [...session.timeline, userMsg];
      const { data } = await api.post('/chat/profile-message', {
        helperId,
        ...(businessId ? { businessId } : {}),
        destination: session.destination,
        ...(isGuest && isProviderChatDestination(session.destination) ? {
          guestName: guestName.trim(),
          guestEmail: guestEmail.trim(),
          guestSessionId: verifiedGuest?.sessionId,
        } : {}),
        clientMessageId,
        ...(threadId ? { threadId } : {}),
        language: localStorage.getItem('oxs:language') || 'en',
        messages: requestTimeline
          .filter(i => i.itemType === 'message')
          .map(i => {
            const m = i as ChatMessage;
            return {
              role:    m.authorType === 'user' ? 'user' : 'assistant',
              content: m.content,
            };
          }),
      }, guestHeaders ? { headers: guestHeaders } : undefined);

      if (isGuest && verifiedGuest && data?.type === 'live' && data?.messageId
        && String(data.guestSessionId) === String(verifiedGuest.sessionId)) {
        setSession(prev => ({ ...prev, timeline: prev.timeline.map(item => item.itemType === 'message'
          && item.id === userMsg.id ? { ...item, id: String(data.messageId), deliveryStatus: 'delivered' } : item) }));
      } else updateMessageDeliveryStatus(userMsg.id, 'delivered');

      if (data?.aiFailed || data?.type === 'ai_error') {
        await applyAiFailureRouting({ data, userMsg, clientMessageId });
        pendingProfileMessageIdRef.current = null;
        return;
      }

      if (data.type === 'live') {
        if (data.conversationId) setConversationId(data.conversationId);
        setThreadId(null);
        setRoutingNotice(null);
        const waiting: TimelineEvent = {
          id:        `evt-${Date.now()}`,
          itemType:  'system',
          eventType: 'message_sent',
          content:   t('messages.messageSentWaiting', { name: helperName }),
          timestamp: new Date().toISOString(),
        };
        setSession(prev => ({
          ...prev,
          typing:   null,
          timeline: [...prev.timeline, waiting],
        }));
      } else {
        if (data.threadId) setThreadId(data.threadId);
        const aiMsg: ChatMessage = {
          id:         `msg-${Date.now()}-reply`,
          itemType:   'message',
          authorType: data.authorType || (isProviderChatDestination(session.destination) ? 'helper_ai' : 'oxsteed_ai'),
          content:    data.reply || t('messages.aiError'),
          timestamp:  new Date().toISOString(),
        };
        const events: TimelineItem[] = [];
        if (data.appointmentCreated) {
          events.push({
            id:        `evt-${Date.now()}-appointment`,
            itemType:  'booking_event',
            eventType: 'booking_requested',
            content:   t('messages.aiBookingRequested'),
            timestamp: new Date().toISOString(),
            metadata:  { appointmentId: data.appointmentCreated.id },
          });
          toast.success(t('messages.aiBookingRequestedToast'));
        } else if (data.bookingError) {
          events.push({
            id:        `evt-${Date.now()}-appointment-error`,
            itemType:  'system',
            eventType: 'booking_request_failed',
            content:   data.bookingError === 'conflict'
              ? t('messages.aiBookingConflict')
              : t('messages.aiBookingFailed'),
            timestamp: new Date().toISOString(),
          });
        }
        if (isProviderChatDestination(session.destination) && isGuest) {
          const verified = readGuestVerifiedSession(helperId, businessId);
          if (data.helperOnline && verified) {
            events.push({
              id:        `evt-${Date.now()}-note`,
              itemType:  'system',
              eventType: 'message_queued',
              content:   t('helperProfile.messenger.guestLiveWaiting', { name: helperName }),
              timestamp: new Date().toISOString(),
            } as TimelineEvent);
          } else if (!data.helperOnline) {
            events.push({
              id:        `evt-${Date.now()}-offline`,
              itemType:  'system',
              eventType: 'message_queued',
              content:   aiAvailable ? t('helperProfile.messenger.guestOfflineAi', { name: helperName }) : t('helperProfile.messenger.guestOfflinePlain', { name: helperName }),
              timestamp: new Date().toISOString(),
            } as TimelineEvent);
          }
        } else if (data.helperOnline && !user && isProviderChatDestination(session.destination)) {
          events.push({
            id:        `evt-${Date.now()}-note`,
            itemType:  'system',
            eventType: 'message_queued',
            content:   t('messages.helperOnlineSignIn', { name: helperName }),
            timestamp: new Date().toISOString(),
          } as TimelineEvent);
        }
        setSession(prev => ({
          ...prev,
          typing:   null,
          timeline: [...prev.timeline, aiMsg, ...events],
        }));
      }
      pendingProfileMessageIdRef.current = null;
    } catch (err: unknown) {
      const axiosData = (err as { response?: { data?: Record<string, unknown> } })?.response?.data;
      const recoveredByLiveChat = await applyAiFailureRouting({
        data: {
          aiFailed: true,
          type: 'ai_error',
          providerOnline: Boolean(axiosData?.providerOnline ?? session.helperStatus === 'live'),
          helperOnline: Boolean(axiosData?.helperOnline ?? session.helperStatus === 'live'),
          suggestedAction: (axiosData?.suggestedAction as string | undefined) ?? null,
          authorType: isProviderChatDestination(session.destination) ? 'helper_ai' : 'oxsteed_ai',
        },
        userMsg,
        clientMessageId,
      });
      updateMessageDeliveryStatus(userMsg.id, recoveredByLiveChat ? 'delivered' : 'failed');
      pendingProfileMessageIdRef.current = null;
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }, [
    helperId, businessId, session, user, helperName, sending, t, isGuest,
    guestName, guestEmail, guestContactSaved, applyAiFailureRouting, allowLiveChat, aiAvailable,
    updateMessageDeliveryStatus, clearUnreadMessages, threadId,
  ]);


  const handleRetryMessage = useCallback((messageId: string) => {
    const failedMessage = session.timeline.find(
      (item): item is ChatMessage =>
        item.itemType === 'message' && item.id === messageId && item.deliveryStatus === 'failed'
    );
    if (!failedMessage) return;
    void handleSend(failedMessage.content, undefined, failedMessage);
  }, [session.timeline, handleSend]);

  const saveGuestContact = useCallback(() => {
    const name = guestName.trim();
    const email = guestEmail.trim();
    if (!name || !email) {
      toast.error(t('messages.guestMissingContact'));
      return;
    }
    const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    if (!emailOk) {
      toast.error(t('messages.guestInvalidEmail'));
      return;
    }
    try {
      sessionStorage.setItem(guestStorageKey, JSON.stringify({ name, email }));
    } catch { /* ignore */ }
    setGuestContactSaved(true);
    toast.success(t('messages.guestContactSavedToast'));
  }, [guestName, guestEmail, guestStorageKey, t]);

  const helperIsLive  = session.helperStatus === 'live';
  const assistantLabel = t('helperProfile.messenger.v2AssistantName', { name: helperName });
  const pinnedJob = deriveJobContext({
    jobContext: jobContextProp,
    timeline: session.timeline,
    conversationId,
  });
  const supportHandoff = React.useMemo(() => {
    const returnTo = typeof window !== 'undefined'
      ? `${window.location.pathname}${window.location.search}`
      : undefined;
    return buildSupportEscalationHandoff({
      helperId,
      businessId,
      helperName,
      returnTo,
      timeline: session.timeline,
    });
  }, [helperId, businessId, helperName, session.timeline]);
  const isOffline     = currentStatus === 'offline';
  /** Guest inquiries are persisted server-side even when the helper is offline */
  const guestWritesAlways = isGuest && isProviderChatDestination(session.destination);
  const availabilityPickerAllowed = canShowAvailabilityPicker({
    destination: session.destination,
    businessId,
    helperId,
  });
  // Propose / schedule / quote-accept may force-open the picker even if the toggle is hidden.
  const mountAvailabilityPicker = availabilityPickerAllowed
    || (showAvailability && Boolean(businessId || helperId));
  // Helper/business destination keeps messaging available when offline:
  // with AI verified it answers, without it the message waits for the
  // human (message mode). OxSteed destination may surface an offline wall.
  const showOfflineWall = isOffline && !guestWritesAlways && !isProviderChatDestination(session.destination);
  const composerStatus = isProviderChatDestination(session.destination) && currentStatus === 'offline'
    ? 'message_mode'
    : currentStatus;

  const displayTimeline = React.useMemo(() => {
    const msgs = session.timeline.filter((item) => {
      if (session.destination === 'oxsteed' && item.itemType === 'booking_event') return false;
      return true;
    });
    const aiAvailableNow = aiAvailable;
    const welcome: ChatMessage = {
      id: 'welcome-msg',
      itemType: 'message',
      authorType: isProviderChatDestination(session.destination)
        ? (aiAvailableNow ? 'helper_ai' : 'helper_human')
        : 'oxsteed_ai',
      content: isProviderChatDestination(session.destination)
        ? t(aiAvailableNow
            ? 'helperProfile.messenger.v2AssistantGreeting'
            : 'helperProfile.messenger.v2HelperGreeting', { name: helperName })
        : t('messages.oxsteedAiWelcome'),
      timestamp: new Date().toISOString(),
    };
    if (msgs.some((item) => item.id === 'welcome-msg')) return msgs;
    return [welcome, ...msgs];
  }, [session, aiAvailable, helperName, t]);

  // Whether to show the close button - always show it when variant is 'modal',
  // even if onClose is undefined (fall back to a no-op so the button is never invisible)
  const isDockMode = variant === 'dock';
  const dockChrome = resolveDockChatChrome({ dockMode: isDockMode });
  const [composerFocused, setComposerFocused] = useState(false);
  const [dockKeyboardOpen, setDockKeyboardOpen] = useState(false);
  const [dockShortChrome, setDockShortChrome] = useState(false);

  useEffect(() => {
    if (!isDockMode) return undefined;
    const viewport = window.visualViewport;
    const sync = () => {
      const inset = viewport
        ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
        : 0;
      document.documentElement.style.setProperty('--dock-keyboard-inset', `${inset}px`);
      const shortViewport = Boolean(viewport && viewport.height < window.innerHeight * 0.72);
      setDockKeyboardOpen(inset > 48 || shortViewport);
      const chromeHeight = viewport?.height || window.innerHeight;
      const sheetDockChrome = window.matchMedia(
        `(max-width: ${MESSENGER_MOBILE_BREAKPOINT - 1}px)`,
      ).matches;
      setDockShortChrome(sheetDockChrome && chromeHeight <= 580);
    };
    sync();
    viewport?.addEventListener('resize', sync);
    viewport?.addEventListener('scroll', sync);
    return () => {
      viewport?.removeEventListener('resize', sync);
      viewport?.removeEventListener('scroll', sync);
      document.documentElement.style.removeProperty('--dock-keyboard-inset');
    };
  }, [isDockMode]);

  useEffect(() => {
    if (!isDockMode) return undefined;
    const syncFocus = () => {
      const active = document.activeElement;
      setComposerFocused(Boolean(active?.closest?.(
        '.chat-panel__composer, .messages-composer-host, .helper-chat-composer, textarea',
      )));
    };
    document.addEventListener('focusin', syncFocus);
    document.addEventListener('focusout', syncFocus);
    return () => {
      document.removeEventListener('focusin', syncFocus);
      document.removeEventListener('focusout', syncFocus);
    };
  }, [isDockMode]);
  const showCloseButton = variant === 'modal';
  const handleClose = onClose ?? (() => {});

  const handleMessageDelete = useCallback(async (messageId: string) => {
    if (conversationId && isPrimaryServerMessageId(messageId)) {
      try {
        await api.delete(`/messages/conversations/${conversationId}/${messageId}`);
        toast.success(t('messages.deleted'));
      } catch (error: unknown) {
        const status = (error as { response?: { status?: number } })?.response?.status;
        toast.error(status === 429 ? t('messages.rateLimitedWait') : t('common.error'));
        return;
      }
    }
    setSession(prev => ({
      ...prev,
      timeline: prev.timeline.filter((item) => !(item.itemType === 'message' && item.id === messageId)),
    }));
  }, [conversationId, t]);

  const handleMessageEdit = useCallback((messageId: string) => {
    const item = session.timeline.find(i => i.id === messageId);
    if (!item || item.itemType !== 'message') return;
    setEditingMessageId(messageId);
    setEditingText((item as ChatMessage).content);
  }, [session.timeline]);

  const handleEditSave = useCallback(async () => {
    if (!editingMessageId || !editingText.trim() || !conversationId) {
      setEditingMessageId(null);
      return;
    }
    const original = session.timeline.find(i => i.id === editingMessageId);
    // Optimistic update
    setSession(prev => ({
      ...prev,
      timeline: prev.timeline.map(item =>
        item.id === editingMessageId && item.itemType === 'message'
          ? { ...item, content: editingText.trim() } as ChatMessage
          : item
      ),
    }));
    setEditingMessageId(null);
    try {
      await api.put(`/messages/conversations/${conversationId}/${editingMessageId}`, {
        content: editingText.trim(),
      });
    } catch {
      // Revert on failure
      toast.error(t('messages.editFailed') || 'Failed to edit message');
      if (original) {
        setSession(prev => ({
          ...prev,
          timeline: prev.timeline.map(item =>
            item.id === editingMessageId ? original : item
          ),
        }));
      }
    }
  }, [editingMessageId, editingText, conversationId, session.timeline, t]);

  const handleEditCancel = useCallback(() => {
    setEditingMessageId(null);
    setEditingText('');
  }, []);

  const handleQuickReply = useCallback((text: string) => {
    handleSend(text);
  }, [handleSend]);

  const performSearch = useCallback(async (query: string) => {
    const normalizedQuery = query.trim();
    const requestId = ++searchRequestRef.current;
    if (!normalizedQuery) {
      setSearchResults([]);
      setSearchLoading(false);
      setSearchError(false);
      return;
    }

    setSearchLoading(true);
    setSearchError(false);
    if (!conversationId) {
      const needle = normalizedQuery.toLocaleLowerCase();
      setSearchResults(session.timeline.filter(
        (item): item is ChatMessage =>
          item.itemType === 'message' && item.content.toLocaleLowerCase().includes(needle)
      ));
      setSearchLoading(false);
      return;
    }

    try {
      const { data } = await api.post(`/messages/conversations/${conversationId}/search`, {
        q: normalizedQuery, sender: 'all', limit: 50, offset: 0,
      });
      if (requestId === searchRequestRef.current) {
        setSearchResults(Array.isArray(data?.results) ? data.results : []);
      }
    } catch {
      if (requestId === searchRequestRef.current) {
        setSearchResults([]);
        setSearchError(true);
      }
    } finally {
      if (requestId === searchRequestRef.current) setSearchLoading(false);
    }
  }, [conversationId, session.timeline]);

  const handleSearchQueryChange = useCallback((query: string) => {
    setSearchQuery(query);
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    searchRequestRef.current += 1;
    setSearchError(false);
    if (!query.trim()) {
      setSearchResults([]);
      setSearchLoading(false);
      return;
    }
    setSearchResults([]);
    setSearchLoading(true);
    searchTimeoutRef.current = setTimeout(() => {
      void performSearch(query);
    }, 300);
  }, [performSearch]);

  const clearSearch = useCallback(() => {
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    searchTimeoutRef.current = null;
    searchRequestRef.current += 1;
    setSearchQuery('');
    setSearchResults([]);
    setSearchLoading(false);
    setSearchError(false);
  }, []);

  const handleSearchToggle = useCallback(() => {
    if (searchOpen) {
      clearSearch();
    } else if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => searchInputRef.current?.focus());
    }
    setSearchOpen(!searchOpen);
  }, [clearSearch, searchOpen]);

  useEffect(() => () => {
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
  }, []);

  // Load earlier messages automatically when the conversation is scrolled to its top.
  const loadOlderMessages = useCallback(async () => {
    if (!conversationId || loadingOlderRef.current || !hasMoreMessages) return;

    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      const offset = countPrimaryConversationMessageOffset(latestTimelineRef.current);
      const { data } = await api.get(`/messages/conversations/${conversationId}`, {
        params: { limit: 50, offset, order: 'desc' },
      });

      if (data && data.length > 0) {
        setSession((prev) => ({
          ...prev,
          timeline: mergeConversationHistory(prev.timeline, data, user?.id),
        }));
        if (data.length < 50) setHasMoreMessages(false);
      } else {
        pendingOlderScrollRef.current = null;
        setHasMoreMessages(false);
      }
    } catch (error) {
      pendingOlderScrollRef.current = null;
      console.error('Error loading older messages:', error);
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }, [conversationId, hasMoreMessages, user?.id]);

  const handleTimelineScroll = useCallback((container: HTMLDivElement) => {
    if (container.scrollTop > 24 || !hasMoreMessages || loadingOlderRef.current) return;
    timelineScrollRef.current = container;
    pendingOlderScrollRef.current = {
      scrollHeight: container.scrollHeight,
      scrollTop: container.scrollTop,
    };
    void loadOlderMessages();
  }, [hasMoreMessages, loadOlderMessages]);

  useLayoutEffect(() => {
    const previousPosition = pendingOlderScrollRef.current;
    const container = timelineScrollRef.current;
    if (!previousPosition || !container) return;

    container.scrollTop = previousPosition.scrollTop + (container.scrollHeight - previousPosition.scrollHeight);
    pendingOlderScrollRef.current = null;
  }, [session.timeline]);

  return (
    <div
      className={`relative flex flex-col overflow-hidden h-full ${isDockMode ? 'chat-panel--dock bg-transparent border-0 rounded-none' : `bg-surf-gray-900 border border-line-gray-800 rounded-2xl ${roomy ? 'shadow-2xl shadow-black/40' : ''}`} ${className}`}
      aria-label={t('helperProfile.chat.chatPanel')}
      role="region"
    >
      {confirmDialog}
      {/* ── Header ─────────────────────────────────────────── */}
      <div className={`chat-panel__header px-4 pt-4 pb-3 border-b border-line-gray-800 space-y-3 flex-shrink-0 ${isDockMode ? 'chat-panel__header--dock bg-transparent pt-2' : ''}`}>
        {/* Title / secondary actions — dock: icon-only secondary (shell language) */}
        <div className={`flex items-center justify-between gap-2 ${dockChrome.compactHeader ? 'chat-panel__title-row--compact' : ''}`}>
          {dockChrome.showPanelTitle ? (
            <div className="flex items-center gap-2 min-w-0">
              <MessageCircle className="w-4 h-4 text-fg-brand-muted" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-fg-white">{t('messages.chat')}</h2>
            </div>
          ) : (
            <div className="flex items-center gap-2 min-w-0" />
          )}
          <div className="messages-thread-actions chat-panel__secondary" role="toolbar" aria-label={t('messages.shell.dockSecondaryAria')}>
            {dockChrome.showPanelTitle ? (
              <StatusBadge status={currentStatus} />
            ) : null}
            {user && conversationId && isProviderChatDestination(session.destination) ? (
              <button
                onClick={() => setShowContactDrawer(true)}
                className="messages-thread-action-icon"
                aria-label={t('msgTrust.panel.title')}
                title={t('msgTrust.panel.title')}
                type="button"
                aria-pressed={showContactDrawer}
                data-track-private
              >
                <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                <span className="visually-hidden">{t('msgTrust.panel.title')}</span>
              </button>
            ) : null}
            {isGuest && isProviderChatDestination(session.destination) && verifiedGuestSession ? (
              <button
                onClick={() => setShowGuestQuoteHistory(true)}
                className="messages-thread-action-icon"
                aria-label={t('messages.quoteHistory.button')}
                title={t('messages.quoteHistory.button')}
                type="button"
                aria-pressed={showGuestQuoteHistory} data-track-private
              >
                <FileText className="w-4 h-4" aria-hidden="true" />
                <span className="visually-hidden">{t('messages.quoteHistory.button')}</span>
              </button>
            ) : null}
            <button
              onClick={handleSearchToggle}
              className="messages-thread-action-icon"
              aria-label={t('helperProfile.chat.searchPlaceholder')}
              title={t('helperProfile.chat.searchPlaceholder')}
              type="button"
              aria-pressed={searchOpen} data-track-private
            >
              <Search className="w-4 h-4" aria-hidden="true" />
              <span className="visually-hidden">{t('helperProfile.chat.searchPlaceholder')}</span>
            </button>
            {onExpand && !roomy && !isDockMode && (
              <button
                onClick={onExpand}
                className="messages-thread-action-icon"
                aria-label={t('helperProfile.chat.expandChat')}
                title={t('helperProfile.chat.expandChat')}
                type="button" data-track-private
              >
                <Maximize2 className="w-4 h-4" aria-hidden="true" />
                <span className="visually-hidden">{t('helperProfile.chat.expandChat')}</span>
              </button>
            )}
            <button
              onClick={async () => {
                // Dec 1 audit batch (C2, D-1158): themed confirmDestructive
                // instead of window.confirm (local-only clear: timeline +
                // AI thread id; no server state is touched).
                if (await confirmDestructive({ description: t('messages.clearChatConfirm') })) {
                  setSession(prev => ({
                    ...prev,
                    timeline: [],
                  }));
                  setThreadId(null);
                }
              }}
              className="messages-thread-action-icon"
              aria-label={t('messages.clearChat') || 'Clear chat'}
              title={t('messages.clearChat')}
              type="button" data-track-private
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
              <span className="visually-hidden">{t('messages.clearChat') || 'Clear chat'}</span>
            </button>
            {showCloseButton && (
              <button
                onClick={handleClose}
                className="messages-thread-action-icon"
                aria-label={t('messages.closeChat')}
                title={t('messages.closeChat')}
                type="button" data-track-private
              >
                <X className="w-4 h-4" aria-hidden="true" />
                <span className="visually-hidden">{t('messages.closeChat')}</span>
              </button>
            )}
          </div>
        </div>

        {/* Destination dropdown: dock carries one identity, no selector (item 14) */}
        {!isDockMode && (
        <ChatDestinationDropdown
          destination={session.destination}
          helperName={helperName}
          helperStatus={effectiveHelperStatus}
          oxsteedStatus={effectiveOxsteedStatus}
          aiAvailable={aiAvailable}
          allowLiveChat={allowLiveChat}
          onChange={handleDestinationChange}
        />
        )}

        {searchOpen && (
          <div className="flex items-center gap-2 rounded-lg border border-line-gray-700 bg-surf-gray-800 px-3 py-2">
            <Search className="h-4 w-4 flex-shrink-0 text-fg-gray-muted" aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={event => handleSearchQueryChange(event.target.value)}
              onKeyDown={event => {
                if (!isImeComposing(event) && event.key === 'Escape') handleSearchToggle();
              }}
              placeholder={t('helperProfile.chat.searchPlaceholder')}
              aria-label={t('helperProfile.chat.searchPlaceholder')}
              className="min-w-0 flex-1 bg-transparent text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none"
              autoFocus
            />
            {searchLoading && <span className="text-xs text-fg-gray-muted">{t('helperProfile.chat.searchLoading')}</span>}
            {searchQuery && (
              <button
                type="button"
                onClick={clearSearch}
                className="p-1 text-fg-gray-muted hover:text-fg-white"
                aria-label={t('helperProfile.chat.clearSearch')} data-track-private
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        {showConnectionWarning && realtimeConnectionState !== 'connected' && (
          <div
            className={`flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg px-3 py-2 text-xs ${realtimeConnectionState === 'offline' ? 'border border-rose-800/50 bg-rose-500/11 text-fg-rose-strong' : 'border border-amber-800/50 bg-amber-500/11 text-fg-amber-strong'}`}
            role="status"
            aria-live="polite"
          >
            <span className={`h-2 w-2 rounded-full ${realtimeConnectionState === 'offline' ? 'bg-rose-400' : 'bg-amber-400 animate-pulse'}`} aria-hidden="true" />
            <span>
              {realtimeConnectionState === 'offline'
                ? t('chatLiveStatus.offline', { ns: 'common' })
                : realtimeConnectionState === 'connecting'
                  ? t('chatLiveStatus.connecting', { ns: 'common' })
                  : t('chatLiveStatus.reconnecting', { ns: 'common' })}
            </span>
            {realtimeConnectionState === 'offline' && (
              <span className="text-fg-gray-muted">{t('chatLiveStatus.offlineHint', { ns: 'common' })}</span>
            )}
          </div>
        )}


      </div>

      {/* ── Context banner (when OxSteed selected) ─────────── */}
      {aiAvailable && (
      <DestinationContextBanner
        destination={session.destination}
        helperName={helperName}
        helperId={helperId}
        businessId={businessId}
        timeline={session.timeline}
      />
      )}

      {pinnedJob && isProviderChatDestination(session.destination) ? (
        pinnedJob.href ? (
          <Link
            to={pinnedJob.href}
            className="helper-chat-job-card"
            aria-label={t('helperProfile.messenger.v2JobCardAria', { title: pinnedJob.title || helperName })}
          >
            <Calendar className="helper-chat-job-card__icon" aria-hidden="true" />
            <span className="helper-chat-job-card__main">
              <strong>{pinnedJob.title}</strong>
              {pinnedJob.meta ? <span>{pinnedJob.meta}</span> : null}
            </span>
            <span className="helper-chat-job-card__side">
              {pinnedJob.priceLabel ? <strong>{pinnedJob.priceLabel}</strong> : null}
              {pinnedJob.statusLabel ? <span className="helper-chat-job-card__pill">{pinnedJob.statusLabel}</span> : null}
            </span>
            <span className="helper-chat-job-card__chev" aria-hidden="true">›</span>
          </Link>
        ) : (
          <div className="helper-chat-job-card">
            <Calendar className="helper-chat-job-card__icon" aria-hidden="true" />
            <span className="helper-chat-job-card__main">
              <strong>{pinnedJob.title}</strong>
              {pinnedJob.meta ? <span>{pinnedJob.meta}</span> : null}
            </span>
            <span className="helper-chat-job-card__side">
              {pinnedJob.priceLabel ? <strong>{pinnedJob.priceLabel}</strong> : null}
              {pinnedJob.statusLabel ? <span className="helper-chat-job-card__pill">{pinnedJob.statusLabel}</span> : null}
            </span>
          </div>
        )
      ) : null}


      {/* ── Bidirectional routing notices (AI ↔ human) ── */}
      {aiAvailable && routingNotice?.kind === 'ai_to_helper' && (
        <div
          className="mx-4 my-2 p-3 rounded-xl border border-amber-600/40 bg-amber-500/14 text-fg-amber-strong text-xs"
          role="status"
        >
          {aiAvailable ? t('helperProfile.chat.aiUnavailableConnecting', { name: helperName }) : t('messages.messageSentWaiting', { name: helperName })}
        </div>
      )}
      {aiAvailable && routingNotice?.kind === 'fallback_to_ai' && isProviderChatDestination(session.destination) && (
        <div
          className="mx-4 my-2 p-3 rounded-xl border border-sky-700/50 bg-sky-500/14 text-fg-sky-strong text-xs flex items-start justify-between gap-2"
          role="status"
        >
          <span>{t('helperProfile.chat.providerOfflineAiFallback', { name: helperName })}</span>
          <button
            type="button"
            className="text-fg-sky underline shrink-0"
            onClick={() => setRoutingNotice(null)} data-track-private
          >
            {t('common.dismiss')}
          </button>
        </div>
      )}
      {routingNotice?.kind === 'offer_connect_live' && isProviderChatDestination(session.destination) && helperIsLive && (
        <div
          className="mx-4 my-2 p-3 rounded-xl border border-emerald-700/50 bg-emerald-500/14 text-fg-emerald-strong text-xs flex flex-wrap items-center justify-between gap-2"
          role="status"
        >
          <span>{t('helperProfile.chat.providerBackOnline', { name: helperName })}</span>
          <button
            type="button"
            className="px-2.5 py-1 rounded-lg bg-solid-emerald hover:bg-solid-emerald-hover text-on-solid font-semibold"
            onClick={() => {
              handleDestinationChange('helper');
              setRoutingNotice(null);
              toast.success(t('helperProfile.chat.connectedLiveToast', { name: helperName }));
            }} data-track-private
          >
            {t('helperProfile.chat.connectLiveCta', { name: helperName })}
          </button>
        </div>
      )}
      {routingNotice?.kind === 'verify_for_live' && (
        <div
          className="mx-4 my-2 p-3 rounded-xl border border-orange-600/40 bg-orange-500/14 text-fg-orange-strong text-xs"
          role="status"
        >
          <p>{t('helperProfile.chat.verifyToReachHuman', { name: helperName })}</p>
          {!user ? (
            <Link to="/login" className="inline-block mt-1.5 font-semibold underline text-fg-orange-strong">
              {t('auth.signIn') || 'Sign in'}
            </Link>
          ) : null}
        </div>
      )}
      {(routingNotice?.kind === 'escalate_support' || escalationOpen) && (
        <div
          className="mx-4 my-2 p-3 rounded-xl border border-violet-600/40 bg-violet-500/15 text-fg-violet-strong text-xs space-y-2"
          role="region"
          aria-label={t('helperProfile.chat.escalationPanelAria')}
        >
          <p className="font-semibold text-fg-violet-strong">{t('helperProfile.chat.aiUnavailableEscalateTitle')}</p>
          <p>{t('helperProfile.chat.aiUnavailableEscalate')}</p>
          <Link
            to={{ pathname: supportHandoff.pathname, search: supportHandoff.search }}
            state={supportHandoff.state}
            className="inline-flex items-center justify-center w-full sm:w-auto px-3 py-2 rounded-lg bg-solid-violet hover:bg-solid-violet-hover text-on-solid text-xs font-semibold"
          >
            {t('helperProfile.chat.talkToHumanCta')}
          </Link>
          <button
            type="button"
            className="block text-fg-violet/80 underline"
            onClick={() => { setEscalationOpen(false); setRoutingNotice(null); }} data-track-private
          >
            {t('helperProfile.chat.dismissHandoff')}
          </button>
        </div>
      )}

      {/* ── Sign-in prompt when helper is live but user isn't auth'd ── */}
      {helperIsLive && !user && isProviderChatDestination(session.destination) && !isGuest && (
        <SignInPrompt helperName={helperName} aiAvailable={aiAvailable} />
      )}

      {isGuest && isProviderChatDestination(session.destination) && !isDockMode && (
        <div className="px-4 py-3 border-b border-line-gray-800 space-y-3 bg-surf-gray-950/40">
          {!guestContactSaved ? (
            <>
              <p className="text-xs text-fg-gray-muted">{t('messages.guestContactIntro')}</p>
              <div className="space-y-2">
                <label className="block">
                  <span className="text-[11px] font-medium text-fg-gray-muted uppercase tracking-wide">{t('messages.guestNameLabel')}</span>
                  <input
                    type="text"
                    value={guestName}
                    onChange={(e) => { setGuestName(e.target.value); setGuestContactSaved(false); }}
                    placeholder={t('messages.guestNamePlaceholder')}
                    className="mt-1 w-full rounded-lg bg-surf-gray-800 border border-line-gray-700 px-3 py-2 text-sm text-fg-white placeholder:text-fg-gray-muted"
                    autoComplete="name"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-medium text-fg-gray-muted uppercase tracking-wide">{t('messages.guestEmailLabel')}</span>
                  <input
                    type="email"
                    value={guestEmail}
                    onChange={(e) => { setGuestEmail(e.target.value); setGuestContactSaved(false); }}
                    placeholder={t('messages.guestEmailPlaceholder')}
                    className="mt-1 w-full rounded-lg bg-surf-gray-800 border border-line-gray-700 px-3 py-2 text-sm text-fg-white placeholder:text-fg-gray-muted"
                    autoComplete="email"
                  />
                </label>
              </div>
              <button
                type="button"
                onClick={saveGuestContact}
                className="w-full py-2.5 rounded-xl bg-solid-brand hover:bg-solid-brand-hover text-on-solid text-sm font-semibold transition-colors" data-track-private
              >
                {t('messages.guestSaveContact')}
              </button>
              <p className="text-[11px] text-fg-gray">{t('messages.guestSaveContactHint')}</p>
            </>
          ) : (
            <div
              className="rounded-xl border border-emerald-800/60 bg-emerald-500/12 px-3 py-2 flex items-center gap-2"
              role="status"
            >
              <span className="text-fg-emerald-muted text-lg leading-none" aria-hidden="true">✓</span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-fg-emerald-strong">{t('messages.guestContactSavedTitle')}</p>
                <p className="text-[11px] text-fg-emerald-strong/80 mt-0.5 truncate">
                  {t('messages.guestContactSavedBody', { name: guestName.trim(), email: guestEmail.trim() })}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setGuestContactSaved(false);
                    try { sessionStorage.removeItem(guestStorageKey); } catch { /* ignore */ }
                  }}
                  className="text-[11px] text-fg-emerald-muted/90 underline mt-1.5 hover:text-fg-emerald" data-track-private
                >
                  {t('messages.guestEditContact')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Timeline / Search Results / Empty state ─────────── */}
      {searchOpen && searchQuery.trim() ? (
        <div className="flex-1 overflow-y-auto overflow-x-hidden px-4 py-4 space-y-2 min-h-0" aria-live="polite">
          {searchLoading && (
            <p className="text-center text-sm text-fg-gray-muted">{t('helperProfile.chat.searchLoading')}</p>
          )}
          {searchError && (
            <p className="text-center text-sm text-fg-rose">{t('chatLiveStatus.searchFailed', { ns: 'common' })}</p>
          )}
          {!searchLoading && !searchError && searchResults.length === 0 && (
            <p className="text-center text-sm text-fg-gray-muted">{t('helperProfile.chat.searchNoResults')}</p>
          )}
          {searchResults.length > 0 && (
            <>
              <p className="text-xs text-fg-gray-muted text-center mb-2">
                {searchResults.length === 1
                  ? t('helperProfile.chat.searchResults', { count: searchResults.length })
                  : t('helperProfile.chat.searchResultsPlural', { count: searchResults.length })}
              </p>
              <div className="space-y-2">
                {searchResults.map(msg => {
                  const timestamp = msg.timestamp || (msg as any).created_at;
                  const sender = msg.sender_name || (msg.authorType === 'user'
                    ? t('helperProfile.chat.youLabel')
                    : helperName);
                  return (
                    <div
                      key={msg.id}
                      className="p-3 bg-surf-gray-800/50 border border-line-gray-700/80 rounded-lg text-sm text-fg-gray"
                    >
                      <p className="text-xs text-fg-gray-muted mb-1">
                        {sender}{timestamp ? ` • ${new Date(timestamp).toLocaleString()}` : ''}
                      </p>
                      <p className="line-clamp-2 text-fg-gray-strong">{msg.content}</p>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      ) : showOfflineWall ? (
        <UnavailableState
          destination={session.destination}
          helperName={helperName}
        />
      ) : (
        <div className="relative flex-1 flex flex-col min-h-0 overflow-hidden">
          <div
            ref={timelineScrollRef}
            onScroll={(event) => {
              const container = event.currentTarget;
              const nearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 96;
              stickToBottomRef.current = nearBottom;
              setStickToBottom(nearBottom);
              if (nearBottom) clearUnreadMessages();
              if (container.scrollTop <= 24) handleTimelineScroll(container);
            }}
            className={`flex-1 overflow-y-auto overflow-x-hidden min-h-0${!stickToBottom && !(isDockMode && composerFocused) ? ' helper-chat-timeline--jump-visible' : ''}${isDockMode && shouldShowQuickActions({ isProvider: isProviderActor, destination: session.destination }) && !composerFocused && !dockKeyboardOpen ? ' helper-chat-timeline--quick-chips' : ''}`}
          >
            {guestHistoryEnabled && guestHistoryLoading && (
              <p className="px-4 pt-2 text-center text-xs text-fg-gray-muted" role="status">{t('messages.loadingMessages')}</p>
            )}
            {guestHistoryEnabled && guestHistoryFailed && (
              <div className="px-4 py-2 text-xs text-fg-rose" role="alert">
                <span>{t('common.sectionLoadFailed')}</span>{' '}
                <button type="button" className="underline" onClick={() => setGuestHistoryRetry(n => n + 1)} data-track-private>{t('common.retry')}</button>
              </div>
            )}
            {loadingOlder && (
              <p
                className="px-4 pt-2 text-center text-xs text-fg-gray-muted"
                role="status"
                aria-label={t('messages.loadOlderMessages')}
              >
                {t('common.loading')}
              </p>
            )}
            {displayTimeline.length === 0 && !sending && !(guestHistoryEnabled && (guestHistoryLoading || guestHistoryFailed)) ? (
              <div className={`messages-thread-empty chat-panel__empty ${isDockMode ? 'chat-panel__empty--dock' : ''} flex flex-col items-center justify-center gap-2 px-6 py-10 text-center h-full min-h-[10rem]`}>
                <MessageCircle className="w-8 h-8 text-fg-gray" aria-hidden="true" />
                <p className="text-sm text-fg-gray font-medium">{t('messages.noMessagesStart')}</p>
                <p className="text-xs text-fg-gray-muted leading-relaxed max-w-xs">
                  {t('helperProfile.messenger.emptyPrompt')}
                </p>
              </div>
            ) : (
              <ChatTimeline
                items={displayTimeline}
                helperName={helperName}
                typing={sending ? session.typing : null}
                currentUserId={user?.id}
                onMessageDelete={handleMessageDelete}
                onMessageRetry={handleRetryMessage}
                onMessageEdit={handleMessageEdit}
                shouldAutoScroll={stickToBottom}
                onQuickReply={handleQuickReply}
                editingMessageId={editingMessageId}
                editingText={editingText}
                onEditTextChange={setEditingText}
                onEditSave={handleEditSave}
                onEditCancel={handleEditCancel}
                isAuthenticated={Boolean(user)}
                guestVerified={Boolean(isGuest && readGuestVerifiedSession(helperId, businessId))}
                guestAuthHeaders={(() => {
                  const v = isGuest ? readGuestVerifiedSession(helperId, businessId) : null;
                  return v
                    ? {
                        'X-Guest-Profile-Token': v.guestToken,
                        'X-Guest-Session-Id': v.sessionId,
                      }
                    : null;
                })()}
                onQuoteAccepted={(data) => {
                  const q = data?.quote || data;
                  const kind = q?.kind;
                  const id = q?.id;
                  if (kind && id) {
                    setSchedulingQuote({ kind, id, token: q?.token });
                  }
                  setProposingBookingId(null);
                  setShowAvailability(true);
                  const evt: TimelineEvent = {
                    id: `evt-${Date.now()}-quote-accepted`,
                    itemType: 'system',
                    eventType: 'quote_accepted',
                    content: quoteEventContent('accepted', q?.title || '', t),
                    timestamp: new Date().toISOString(),
                    metadata: { quoteKind: kind, quoteId: id },
                  };
                  if (!data?.alreadyAccepted) {
                    setSession((prev) => ({ ...prev, timeline: [...prev.timeline, evt] }));
                  }
                }}
                onQuoteDeclined={(data, action) => {
                  const q = data?.quote || data;
                  const evt: TimelineEvent = {
                    id: `evt-${Date.now()}-quote-declined`,
                    itemType: 'system',
                    eventType: 'quote_declined',
                    content: quoteEventContent('declined', q?.title || '', t),
                    timestamp: new Date().toISOString(),
                    metadata: { action },
                  };
                  setSession((prev) => ({ ...prev, timeline: [...prev.timeline, evt] }));
                }}
                onQuoteRequestVerify={() => {
                  onGuestSessionExpired?.();
                }}
                isProviderView={isProviderActor}
                assistantLabel={aiAvailable ? assistantLabel : null}
                onRefundRequest={(target) => { setRefundTarget(target); setShowCreditRefund(true); }}
                conversationId={conversationId}
                onProposeTime={({ booking }) => {
                  setProposingBookingId(booking?.id || null);
                  setSchedulingQuote(null);
                  setShowAvailability(true);
                }}
              />
            )}
          </div>
          {!stickToBottom && !(isDockMode && composerFocused) && (
            <button
              type="button"
              onClick={() => {
                stickToBottomRef.current = true;
                setStickToBottom(true);
                clearUnreadMessages();
                const container = timelineScrollRef.current;
                container?.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
              }}
              className={`absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full border border-line-gray-600 bg-surf-gray-800 px-3.5 py-2 text-xs font-medium text-fg-white shadow-lg hover:bg-surf-gray-700${isDockMode ? ' helper-chat-jump-latest' : ''}`}
              aria-label={`${t('messages.jumpToLatest')}${unreadCount ? ` (${unreadCount})` : ''}`} data-track-private
            >
              <span aria-hidden="true">↓</span>
              {t('messages.jumpToLatest')}
              {unreadCount > 0 && (
                <span className="rounded-full bg-brand-600 px-1.5 py-0.5 text-[10px]">{unreadCount}</span>
              )}
            </button>
          )}
        </div>
      )}

      {/* ── Availability (helper/business live chat) ───────── */}
      {mountAvailabilityPicker ? (
        <>
          {availabilityPickerAllowed && !(isDockMode && (composerFocused || dockKeyboardOpen || dockShortChrome)) ? (
          <button
            type="button"
            className={`messenger-availability-toggle${showAvailability ? ' is-open' : ''}`}
            onClick={() => setShowAvailability((v) => !v)}
            aria-expanded={showAvailability} data-track-private
          >
            <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
            {t('helperProfile.messenger.availabilityToggle')}
          </button>
          ) : null}
          <MessengerAvailabilityPicker
            helperId={helperId}
            businessId={businessId}
            open={showAvailability}
            submitting={bookingSubmitting || sending}
            onClose={() => {
              setShowAvailability(false);
              setProposingBookingId(null);
            }}
            onSelectSlot={async (slot) => {
              if (bookingSubmittingRef.current || sendingRef.current) return;
              bookingSubmittingRef.current = true;
              setBookingSubmitting(true);
              const scopeForConversation = (id: string | null) => JSON.stringify([user?.id, helperId, businessId, id,
                readGuestVerifiedSession(helperId, businessId)?.sessionId, proposingBookingId,
                schedulingQuote?.kind, schedulingQuote?.id, slot.serviceId, slot.date, slot.start, slot.end,
                slot.startIso, slot.endIso, slot.timezone]);
              let requestScope = scopeForConversation(conversationId);
              const bookingRequestId = () => {
                const pending = pendingBookingRequestIdsRef.current;
                const existing = pending.get(requestScope);
                if (existing) return existing;
                const id = createMessageRequestId();
                pending.set(requestScope, id);
                return id;
              };
              const completeRequest = () => pendingBookingRequestIdsRef.current.delete(requestScope);
              try {
              const locale = localStorage.getItem('oxs:language') || 'en';
              const tz = slot.timezone || resolveClientTimezone();

              if (proposingBookingId) {
                const payload = buildProposeBookingPayload({ ...slot, timezone: tz });
                if (!payload) return;
                try {
                  const { data } = await api.post(`/chat/booking-requests/${proposingBookingId}/propose`, payload);
                  if (data?.success !== true || !data?.booking?.id) throw new Error('booking_not_confirmed');
                  try {
                    window.dispatchEvent(new CustomEvent('oxs:booking-chat-updated', {
                      detail: { bookingId: proposingBookingId },
                    }));
                  } catch { /* ignore */ }
                  toast.success(t('helperProfile.messenger.slotBookingToast'));
                  setShowAvailability(false);
                  setProposingBookingId(null);
                  setSchedulingQuote(null);
                } catch (err: any) {
                  const code = err?.response?.data?.code;
                  toast.error(
                    code === 'conflict'
                      ? t('helperProfile.messenger.slotBookingConflict')
                      : t('helperProfile.messenger.slotBookingFailed'),
                  );
                }
                return;
              }

              if (schedulingQuote?.kind && schedulingQuote?.id) {
                const verified = isGuest ? readGuestVerifiedSession(helperId, businessId) : null;
                const clientRequestId = bookingRequestId();
                try {
                  const { data } = await api.post(
                    `/chat/quotes/${schedulingQuote.kind}/${schedulingQuote.id}/schedule`,
                    {
                      token: schedulingQuote.token,
                      helperId,
                      businessId,
                      serviceId: slot.serviceId,
                      serviceName: slot.serviceName || helperName,
                      requestedDate: slot.date,
                      requestedStartTime: slot.start.length === 5 ? `${slot.start}:00` : slot.start,
                      requestedEndTime: slot.end.length === 5 ? `${slot.end}:00` : slot.end,
                      startIso: slot.startIso,
                      endIso: slot.endIso,
                      timezone: tz,
                      clientRequestId,
                    },
                    verified
                      ? {
                          headers: {
                            'X-Guest-Profile-Token': verified.guestToken,
                            'X-Guest-Session-Id': verified.sessionId,
                          },
                        }
                      : undefined,
                  );
                  if (data?.success !== true || !data?.bookingId) throw new Error('booking_not_confirmed');
                  completeRequest();
                  toast.success(t('helperProfile.messenger.slotBookingToast'));
                  const whenBits = `${slot.date} ${slot.start}–${slot.end}`;
                  const confirm: TimelineEvent = {
                    id: `evt-${Date.now()}-quote-scheduled`,
                    itemType: 'booking_event',
                    eventType: 'quote_scheduled',
                    content: `${quoteEventContent('scheduled', data?.quote?.title || '', t)} · ${whenBits}`,
                    timestamp: new Date().toISOString(),
                    metadata: {
                      quoteKind: schedulingQuote.kind,
                      quoteId: schedulingQuote.id,
                      bookingId: data?.bookingId,
                      appointmentId: data?.appointmentId,
                    },
                  };
                  setSession((prev) => ({ ...prev, timeline: [...prev.timeline, confirm] }));
                  setSchedulingQuote(null);
                  setShowAvailability(false);
                  return;
                } catch (err: any) {
                  const code = err?.response?.data?.code;
                  toast.error(
                    code === 'conflict'
                      ? t('helperProfile.messenger.slotBookingConflict')
                      : code === 'BOOKING_DISABLED' || code === 'booking_disabled'
                        ? t('helperProfile.messenger.slotBookingDisabled')
                        : t('helperProfile.messenger.slotBookingFailed'),
                  );
                  return;
                }
              }

              
              // Provider inbox/profile schedule must target a real customer thread.
              if (isProviderActor && !conversationId) {
                toast.error(t('helperProfile.messenger.slotBookingFailed'));
                return;
              }
              if (isProviderActor && conversationId) {
                try {
                  const tz = slot.timezone || resolveClientTimezone();
                  const textMsg = buildSlotRequestMessage({
                    date: slot.date,
                    start: slot.start,
                    end: slot.end,
                    providerName: helperName,
                    locale: localStorage.getItem('oxs:language') || 'en',
                    t,
                    serviceId: slot.serviceId,
                    serviceName: slot.serviceName,
                    timezone: tz,
                  });
                  const clientRequestId = bookingRequestId();
                  const { data } = await api.post('/chat/booking-requests', {
                    conversationId,
                    helperId,
                    businessId,
                    serviceId: slot.serviceId,
                    serviceName: slot.serviceName || helperName || 'Service request',
                    requestedDate: slot.date,
                    requestedStartTime: slot.start.length === 5 ? `${slot.start}:00` : slot.start,
                    requestedEndTime: slot.end.length === 5 ? `${slot.end}:00` : slot.end,
                    startIso: slot.startIso,
                    endIso: slot.endIso,
                    timezone: tz,
                    description: textMsg || undefined,
                    source: 'messenger_provider_schedule',
                    clientRequestId,
                  });
                  if (data?.success !== true || !(data?.booking?.id || data?.bookingId)) throw new Error('booking_not_confirmed');
                  completeRequest();
                  toast.success(t('helperProfile.messenger.slotBookingToast'));
                  try {
                    window.dispatchEvent(new CustomEvent('oxs:booking-chat-updated', {
                      detail: { bookingId: data?.booking?.id || data?.bookingId },
                    }));
                  } catch { /* ignore */ }
                  const whenBits = `${slot.date} ${slot.start}–${slot.end}`;
                  const confirm: TimelineEvent = {
                    id: `evt-${Date.now()}-booking`,
                    itemType: 'booking_event',
                    eventType: 'booking_requested',
                    content: buildSlotConfirmationContent({
                      whenLabel: whenBits,
                      serviceName: slot.serviceName || '',
                      bookingId: data?.booking?.id || data?.bookingId,
                      t,
                    }),
                    timestamp: new Date().toISOString(),
                    metadata: {
                      bookingId: data?.booking?.id || data?.bookingId,
                      serviceId: slot.serviceId,
                      serviceName: slot.serviceName,
                      timezone: tz,
                    },
                  };
                  setSession((prev) => ({
                    ...prev,
                    timeline: [...prev.timeline, confirm],
                  }));
                  setShowAvailability(false);
                  setProposingBookingId(null);
                  setSchedulingQuote(null);
                } catch (err: any) {
                  const code = err?.response?.data?.code;
                  const agreements = err?.response?.data?.agreements;
                  if (code === 'agreement_required') {
                    const title = agreements?.[0]?.title;
                    toast.error(
                      title
                        ? t('helperProfile.messenger.agreementRequiredScheduleNamed', { title })
                        : t('helperProfile.messenger.agreementRequiredSchedule'),
                    );
                  } else {
                    toast.error(
                      code === 'conflict'
                        ? t('helperProfile.messenger.slotBookingConflict')
                        : t('helperProfile.messenger.slotBookingFailed'),
                    );
                  }
                }
                return;
              }

              const textMsg = buildSlotRequestMessage({
                date: slot.date,
                start: slot.start,
                end: slot.end,
                providerName: helperName,
                locale,
                t,
                serviceId: slot.serviceId,
                serviceName: slot.serviceName,
                timezone: tz,
              });
              if (!textMsg) return;
              let clientRequestId = bookingRequestId();

              const payload = buildMessengerBookingPayload({
                helperId,
                businessId,
                serviceId: slot.serviceId,
                serviceName: slot.serviceName || helperName,
                date: slot.date,
                start: slot.start,
                end: slot.end,
                startIso: slot.startIso,
                endIso: slot.endIso,
                timezone: tz,
                guestSessionId: readGuestVerifiedSession(helperId, businessId)?.sessionId,
                clientRequestId,
                description: textMsg,
              });

              let bookingMeta: { bookingId?: string; appointmentId?: string; status?: string; chatMessage?: any } = {};
              try {
                if (!payload) throw new Error('booking_payload_invalid');
                if (user && !isGuest) {
                  // The request needs a real primary thread even when the
                  // provider is offline or the business hides its owner ID.
                  // Opening it uses the normal authenticated ACL/block checks.
                  let bookingConversationId = conversationId;
                  if (!bookingConversationId) {
                    const { data: opened } = await api.post('/messages/conversations', { helperId, businessId });
                    if (typeof opened?.id !== 'string' || !opened.id.trim()) throw new Error('booking_thread_not_confirmed');
                    bookingConversationId = opened.id;
                    const oldScope = requestScope;
                    requestScope = scopeForConversation(bookingConversationId);
                    clientRequestId = pendingBookingRequestIdsRef.current.get(requestScope) || clientRequestId;
                    pendingBookingRequestIdsRef.current.set(requestScope, clientRequestId);
                    if (oldScope !== requestScope) pendingBookingRequestIdsRef.current.delete(oldScope);
                    setConversationId(bookingConversationId);
                  }
                  const row = await createBookingRequest({
                    helperId: payload.helperId,
                    businessId: payload.businessId,
                    serviceName: payload.serviceName,
                    requestedDate: payload.requestedDate,
                    requestedStartTime: payload.requestedStartTime,
                    requestedEndTime: payload.requestedEndTime,
                    description: payload.description,
                    confirmationHours: 24,
                    conversationId: bookingConversationId,
                    clientRequestId,
                    serviceId: payload.serviceId,
                    timezone: payload.timezone,
                    source: 'messenger_picker',
                  });
                  bookingMeta = { bookingId: row?.id || row?.bookingId, status: row?.status, chatMessage: row?.chatMessage };
                  if (!bookingMeta.bookingId || row?.mirrorConfirmed !== true || !row?.chatMessage?.id) throw new Error('booking_not_confirmed');
                } else if (isGuest) {
                  const verified = readGuestVerifiedSession(helperId, businessId);
                  if (!verified) {
                    toast.error(t('helperProfile.messenger.guestSessionExpired'));
                    onGuestSessionExpired?.();
                    return;
                  }
                  const { data } = await api.post(
                    '/chat/sessions/guest/booking-request',
                    payload,
                    {
                      headers: {
                        'X-Guest-Profile-Token': verified.guestToken,
                        'X-Guest-Session-Id': verified.sessionId,
                      },
                    },
                  );
                  bookingMeta = {
                    appointmentId: data?.appointmentId || data?.appointment?.id,
                    bookingId: data?.bookingId,
                    status: data?.booking?.status,
                  };
                  if (data?.success !== true || !bookingMeta.bookingId || !bookingMeta.appointmentId || data?.mirrorConfirmed !== true) throw new Error('booking_not_confirmed');
                } else {
                  throw new Error('booking_actor_missing');
                }
                completeRequest();
                toast.success(t('helperProfile.messenger.slotBookingToast'));
                setShowAvailability(false);
              } catch (err: any) {
                if (isGuest && err?.response?.status === 401) {
                  handleGuestSocketExpired();
                  return;
                }
                const code = err?.response?.data?.code;
                const agreements = err?.response?.data?.agreements;
                if (code === 'agreement_required') {
                  const title = agreements?.[0]?.title;
                  toast.error(
                    title
                      ? t('helperProfile.messenger.agreementRequiredScheduleNamed', { title })
                      : t('helperProfile.messenger.agreementRequiredSchedule'),
                  );
                } else {
                  toast.error(
                    code === 'conflict'
                      ? t('helperProfile.messenger.slotBookingConflict')
                      : t('helperProfile.messenger.slotBookingFailed'),
                  );
                }
                return;
              }

              // Confirmation only after the durable request was verified.
              const whenBits = `${slot.date} ${slot.start}–${slot.end}`;
              const confirm: TimelineEvent = {
                id: `evt-${Date.now()}-booking`,
                itemType: 'booking_event',
                eventType: 'booking_requested',
                content: buildSlotConfirmationContent({
                  whenLabel: whenBits,
                  serviceName: slot.serviceName || '',
                  bookingId: bookingMeta.bookingId,
                  appointmentId: bookingMeta.appointmentId,
                  t,
                }),
                timestamp: new Date().toISOString(),
                metadata: {
                  ...bookingMeta,
                  serviceId: slot.serviceId,
                  serviceName: slot.serviceName,
                  timezone: tz,
                  marker: textMsg,
                },
              };
              setSession((prev) => ({
                ...prev,
                timeline: [...prev.timeline, confirm],
              }));

              // The guest endpoint already mirrors the durable booking to its
              // guest thread with the request ID. Do not send a second copy.
              if (isGuest) {
                setGuestHistoryRetry(n => n + 1);
                return;
              }
              if (bookingMeta.chatMessage?.id) {
                // Existing primary thread has a durable server-authored
                // marker, independent of the provider's realtime presence.
                const m = bookingMeta.chatMessage;
                setSession(prev => prev.timeline.some(i => String(i.id)===String(m.id)) ? prev : ({
                  ...prev,timeline:[...prev.timeline,{id:String(m.id),itemType:'message',authorType:'user',
                    content:String(m.content || ''),timestamp:String(m.created_at || new Date().toISOString()),
                    clientMessageId:m.client_message_id,deliveryStatus:'delivered'} as ChatMessage],
                }));
                return;
              }
              } finally {
                bookingSubmittingRef.current = false;
                setBookingSubmitting(false);
              }
            }}
          />
        </>
      ) : null}

      {/* ── Composer ────────────────────────────────────────── */}
      {shouldShowQuickActions({ isProvider: isProviderActor, destination: session.destination })
        && !(isDockMode && (composerFocused || dockKeyboardOpen || dockShortChrome)) ? (
        <div className="helper-chat-quick" role="group" aria-label={t('helperProfile.messenger.v2MoreActions')}>
          {HELPER_CHAT_QUICK_ACTIONS.filter(
            (action) => !(action === 'check_availability' && availabilityPickerAllowed),
          ).map((action) => (
            <button
              key={action}
              type="button"
              className="helper-chat-quick__chip"
              onClick={() => {
                if (action === 'check_availability') {
                  if (availabilityPickerAllowed) { setShowAvailability(true); return; }
                  void handleSend(t('helperProfile.messenger.v2QuickAvailabilityMessage', { name: helperName }));
                } else if (action === 'ask_pricing') {
                  void handleSend(t('helperProfile.messenger.v2QuickPricingMessage', { name: helperName }));
                } else {
                  void handleSend(t('helperProfile.messenger.v2QuickQuoteMessage', { name: helperName }));
                }
              }} data-track-private
            >
              {t(action === 'check_availability'
                ? 'helperProfile.messenger.v2QuickAvailability'
                : action === 'ask_pricing'
                  ? 'helperProfile.messenger.v2QuickPricing'
                  : 'helperProfile.messenger.v2QuickQuote')}
            </button>
          ))}
        </div>
      ) : null}
      {isProviderActor && refundTarget ? (
        <ProviderMessengerToolbar
          onQuote={() => setShowProviderQuoteShare(true)}
          onPaymentRequest={() => setShowProviderPayReqShare(true)}
          onAgreement={() => setShowProviderAgreementShare(true)}
          onPop={() => setShowProviderPopShare(true)}
          onSchedule={() => {
            setProposingBookingId(null);
            setShowAvailability(true);
          }}
          onContact={() => setShowContactDrawer(true)}
          onRefund={() => setShowCreditRefund(true)}
          showRefund={Boolean(refundTarget)}
        />
      ) : null}
      <div className={isDockMode ? 'chat-panel__composer chat-panel__composer--dock messages-composer-host' : 'chat-panel__composer'}>
      <MessageComposer
        key={JSON.stringify([user?.id || 'guest', helperId, businessId, session.destination])}
        voiceEnabled={!isDockMode || dockOpen}
        status={composerStatus}
        onSend={handleSend}
        compact={!!(isGuest && isProviderChatDestination(session.destination)) && !roomy}
        roomy={roomy}
        hint={
          isGuest && isProviderChatDestination(session.destination) && guestContactSaved ? (
            <span className="text-fg-emerald-muted/90">{t('messages.guestComposerHint')}</span>
          ) : isGuest && isProviderChatDestination(session.destination) ? (
            <span>{t('messages.guestComposerLocked')}</span>
          ) : undefined
        }
        disabled={!!(isGuest && isProviderChatDestination(session.destination) && !guestContactSaved)}
        sendLocked={bookingSubmitting || sending}
        conversationId={conversationId}
        placeholder={
          session.destination === 'oxsteed'
            ? t('messages.typeMessage')
            : isGuest
            ? t('messages.guestMessagePlaceholder')
            : helperIsLive && user
            ? t('messages.chatWith', { name: helperName })
            : undefined
        }
        textareaRef={textareaRef}
        dealTools={buildDealTools({
          hasJob: Boolean(pinnedJob),
          isProvider: isProviderActor,
          canSchedule: availabilityPickerAllowed,
          canQuoteHistory: Boolean(isGuest && verifiedGuestSession),
        }).map((id) => ({
          id,
          label: t(`helperProfile.messenger.v2Tool${id[0].toUpperCase()}${id.slice(1)}`),
          onSelect: () => {
            if (id === 'quote') {
              if (isProviderActor) setShowProviderQuoteShare(true);
              else setShowGuestQuoteHistory(true);
            } else if (id === 'schedule') {
              setProposingBookingId(null);
              setShowAvailability(true);
            } else if (id === 'agreement') setShowProviderAgreementShare(true);
            else if (id === 'payment') setShowProviderPayReqShare(true);
            else if (id === 'proof') setShowProviderPopShare(true);
            else if (id === 'contact') setShowContactDrawer(true);
          },
        }))}
      />
      </div>

      {/* ── Footer ──────────────────────────────────────────── */}
      {!isDockMode && (
      <div className="px-4 py-2 bg-surf-gray-950/40 border-t border-line-gray-800/72 flex-shrink-0">
        <p className="text-xs text-fg-gray text-center">
          {isProviderChatDestination(session.destination)
            ? t(aiAvailable
                ? 'helperProfile.messenger.v2AssistantFooter'
                : 'helperProfile.messenger.v2ProtectionFooter', { name: helperName })
            : t(aiAvailable ? 'messages.aiMonitored' : 'messages.monitoredPlain')}
        </p>
      </div>
      )}

      {isGuest && isProviderChatDestination(session.destination) && verifiedGuestSession ? (
        <QuoteHistoryPanel
          mode="guest"
          open={showGuestQuoteHistory}
          guestSessionId={verifiedGuestSession.sessionId}
          guestAuthHeaders={{
            'X-Guest-Profile-Token': verifiedGuestSession.guestToken,
            'X-Guest-Session-Id': verifiedGuestSession.sessionId,
          }}
          helperId={helperId}
          payeeBusinessId={businessId || null}
          conversationId={conversationId}
          onClose={() => setShowGuestQuoteHistory(false)}
          onAccepted={(data) => {
            const q = data?.quote || data;
            if (q?.kind && q?.id) setSchedulingQuote({ kind: q.kind, id: q.id, token: q.token });
            setProposingBookingId(null);
            setShowGuestQuoteHistory(false);
            setShowAvailability(true);
          }}
        />
      ) : null}
      {isProviderActor && showProviderQuoteShare ? (
        <QuoteSharePanel
          open={showProviderQuoteShare}
          onClose={() => setShowProviderQuoteShare(false)}
          kind={businessId ? 'business' : 'helper'}
          businessId={businessId || null}
          conversationId={conversationId || null}
          onShared={() => setShowProviderQuoteShare(false)}
        />
      ) : null}
      {isProviderActor && showProviderPopShare ? (
        <PopSharePanel
          open={showProviderPopShare}
          onClose={() => setShowProviderPopShare(false)}
          conversationId={conversationId || null}
          businessId={businessId || null}
          onShared={() => setShowProviderPopShare(false)}
        />
      ) : null}
      {isProviderActor && showProviderAgreementShare ? (
        <AgreementSharePanel
          open={showProviderAgreementShare}
          onClose={() => setShowProviderAgreementShare(false)}
          conversationId={conversationId || null}
          businessId={businessId || null}
          onShared={() => setShowProviderAgreementShare(false)}
        />
      ) : null}
      {isProviderActor && showProviderPayReqShare ? (
        <PaymentRequestSharePanel
          open={showProviderPayReqShare}
          onClose={() => setShowProviderPayReqShare(false)}
          conversationId={conversationId || null}
          businessId={businessId || null}
          onShared={() => setShowProviderPayReqShare(false)}
        />
      ) : null}
      {showContactDrawer ? (
        <ConversationContactDrawer
          open={showContactDrawer}
          onClose={() => setShowContactDrawer(false)}
          conversationId={conversationId || null}
          guestSessionId={
            !conversationId && verifiedGuestSession?.sessionId
              ? verifiedGuestSession.sessionId
              : null
          }
        />
      ) : null}

      {showCreditRefund ? (
        <CreditRefundPanel
          open={showCreditRefund}
          onClose={() => { setShowCreditRefund(false); setRefundTarget(null); }}
          conversationId={conversationId}
          paymentRequestId={refundTarget?.paymentRequestId || null}
          popId={refundTarget?.popId || null}
          creditTxnId={refundTarget?.creditTxnId || null}
          maxAmountCents={refundTarget?.amountCents || null}
          currency={refundTarget?.currency || 'USD'}
          onRefunded={() => { setShowCreditRefund(false); setRefundTarget(null); }}
        />
      ) : null}
    </div>
  );
};

export default ChatPanel;
