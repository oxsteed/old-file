import { isImeComposing } from '../../utils/keyboardInput.js';
import { useCallback, useEffect, useMemo, useRef, useState, Fragment } from 'react';
import SkeletonRows from './SkeletonRows';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Archive, ArrowLeft, Bell, Calculator, Check, FileText, CheckCheck, ChevronDown, Files, Globe, Image, Info, MoreHorizontal, Paperclip, Phone, Pin, Receipt, RotateCcw, Search, Settings, ShieldAlert, Star, Volume2, VolumeX, WifiOff } from 'lucide-react';

import { useConversationChat } from '../../hooks/useConversationChat';
import AutoTranslatedMessage from '../AutoTranslatedMessage';
import MessageReactions from '../MessageReactions';
import FinancialAdvisorPanel from '../FinancialAdvisorPanel';
import { useCapabilities } from '../../hooks/useCapabilities';
import { InboxIdentity } from './InboxJobDetails';
import { MessageCallActions } from './MessageCalls';
import ConversationComposer from './ConversationComposer';
import ConversationSearch from './ConversationSearch';
import { parseMessageHash } from './msgSearchUtils';
import './MsgSearch.css';
import LocationMessageCard from './LocationMessageCard';
import MentionText from './MentionText';
import useLiveLocationUpdater from './useLiveLocationUpdater';// Slice J (items 91-100): mobile sheet composer.
import MobileComposerSheet from './MobileComposerSheet';
import './MsgMobile.css';

import { parseInlineAttachments, attachmentLabel, isImageAttachment } from '../../utils/messageAttachments';
import MessageStarView from './MessageStarView';
import ThreadGallery from './ThreadGallery';
import {
  buildThreadBlocks,
  threadDateOptions,
  dayKeyOf,
  receiptForMessage,
  messageDomId,
  quoteSnippet,
  resolveReplyQuote,
  pickPayableQuote,
  resolveVerifiedCounterpart,
} from './msgThreadHelpers';
import { scrollContainerToElement } from './threadScroll.js';
import './MsgThread.css';import MessageAttachments from './MessageAttachments';
import SharedFilesPanel from './SharedFilesPanel';

import QuoteCard from '../helperProfile/chat/QuoteCard';
import PayWithCreditModal from '../helperProfile/chat/PayWithCreditModal.jsx';
import QuoteSharePanel from '../helperProfile/chat/QuoteSharePanel';
import PopSharePanel from '../helperProfile/chat/PopSharePanel';
import AgreementSharePanel from '../helperProfile/chat/AgreementSharePanel';
import ProofOfPaymentCard from '../helperProfile/chat/ProofOfPaymentCard';
import AgreementCard from '../helperProfile/chat/AgreementCard';
import PaymentRequestCard from '../helperProfile/chat/PaymentRequestCard';
import BookingRequestCard from '../helperProfile/chat/BookingRequestCard';
import PaymentRequestSharePanel from '../helperProfile/chat/PaymentRequestSharePanel';
import PartsListPanel from './PartsListPanel';
import ProviderMessengerToolbar from './ProviderMessengerToolbar';
import MessageContextMenu from './MessageContextMenu';
import { stopReadAloud } from './readAloudController';
import MessageSettingsPanel from './MessageSettingsPanel';
import MessageAnnouncer from './MessageAnnouncer';
import SectionLoadError from '../SectionLoadError';
import { altTextForAttachment, resolveThreadRtl, resolveTranslateTarget } from './messageKeyboardNav';
import './MsgRtl.css';import PresenceDot, { LastSeenText } from './PresenceDot';
import NotificationSettingsPanel from './NotificationSettingsPanel';
import { usePresence } from './usePresence';
import { formatReplyDuration } from '../../utils/msgNotify';
import ReportModal from '../ReportModal';
import BookingTimeline from './BookingTimeline';
import ThreadHero from './ThreadHero';
import {
  deriveCustomerHero,
  deriveHelperHero,
  hasJobContext,
  latestQuote,
  resolveComposerJobActions,
  resolveThreadHeroPersona,
} from './msgThreadHero';
import JobChecklistCard from './JobChecklistCard';
import useMoneyContext from './useMoneyContext';
import { formatCents } from '../helperProfile/chat/messengerQuotes.js';
import './MsgMoney.css';
import ScamWarningBanner from './ScamWarningBanner';
import MsgTrustPanel from './MsgTrustPanel';
import ReportMessageModal from './ReportMessageModal';
import { isScamRisk, containsMutedWord } from './msgTrustUtils';
import CreditRefundPanel from '../helperProfile/chat/CreditRefundPanel';
import MessengerAvailabilityPicker from '../helperProfile/chat/MessengerAvailabilityPicker';
import { parseQuoteMarker, stripQuoteMarkers, resolveQuoteStatusEvent } from '../helperProfile/chat/messengerQuotes.js';
import { MSG_THREAD_PANEL_EVENTS } from './messengerShellState';
import { useConversationMenuFit, closeDetailsOnEscape } from './popoverClamp';
import { parsePopMarker, stripPopMarkers } from '../helperProfile/chat/messengerPop.js';
import { parseAgreementMarker, stripAgreementMarkers } from '../helperProfile/chat/messengerAgreements.js';
import { parsePaymentRequestMarker, stripPaymentRequestMarkers } from '../helperProfile/chat/messengerCreditPay.js';
import {
  parseBookingRequestMarker,
  stripBookingRequestMarkers,
  appendBookingRequestMarker,
  buildProposeBookingPayload,
  buildBookingRequestMarker,
  buildInboxScheduleBookingBody,
} from '../helperProfile/chat/messengerBookingRequests.js';
import {
  buildMessengerBookingPayload,
  buildSlotRequestMessage,
  resolveClientTimezone,
} from '../helperProfile/chat/messengerAvailability.js';
import '../helperProfile/chat/MessengerDock.css';
import './SharedMessengerShell.css';
import api from '../../api/axios';
import { createMessageRequestId } from '../../lib/messageRequestId';
import { uploadBusinessMessageAttachment } from '../../api/businessMessaging';
import toast from 'react-hot-toast';
import useDestructiveConfirm from '../../admin/hooks/useDestructiveConfirm';

function formatTime(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}


export default function ConversationThread({
  sharedMoney = null,
  conversationId,
  role = 'customer',
  providerMode = role === 'helper',
  onBack,
  onArchive,
  onRestore,
  businessId: workspaceBusinessId = null,
  // Slice I (items 83, 88): display prefs owned by the workspace.
  displayPrefs = null,
  onDisplayPrefsChange,
  displayPrefsError = false,
  onRetryDisplayPrefs = null,
  onOpenDetails = null,
  detailsExceptionCount = 0,
  checklistInDetails = false,
  inbox = false,
  jobActionRef = null,
  isMuted = false,
  onToggleMute = null,
  conversationPinned = false,
  onTogglePin = null,
  conversationStarred = false,
  onToggleStar = null,
}) {
  const fitConversationMenu = useConversationMenuFit(conversationId);
  const { t, i18n } = useTranslation();
  const isBusinessConversation = Boolean(workspaceBusinessId);
  const [editingId, setEditingId] = useState(null);
  const [editText, setEditText] = useState('');
  const [showAdvisor, setShowAdvisor] = useState(false);
  // Item 13: the AI finance calculator exists only while AI is verified available.
  const { isAvailable: capabilityAvailable } = useCapabilities();
  const aiAvailable = capabilityAvailable('aiSupport');
  const [showQuoteShare, setShowQuoteShare] = useState(false);
  const [showPartsList, setShowPartsList] = useState(false);
  const [showPopShare, setShowPopShare] = useState(false);
  const [showAgreementShare, setShowAgreementShare] = useState(false);
  const [showPaymentRequestShare, setShowPaymentRequestShare] = useState(false);
  const [showCreditRefund, setShowCreditRefund] = useState(false);
  const [refundTarget, setRefundTarget] = useState(null);
  const [showSharedFiles, setShowSharedFiles] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  // Slice D (item 35): drag depth counter so the drop highlight only clears
  // when the pointer truly leaves the thread, not when crossing children.
  const dragDepthRef = useRef(0);
  const composerRef = useRef(null);  // Slice H (items 71-73): presence, reply-time line, per-conversation
  // notification settings.
  const [showNotifyPanel, setShowNotifyPanel] = useState(false);
  const [replyStats, setReplyStats] = useState(null);
  const [showQuoteSchedule, setShowQuoteSchedule] = useState(false);
  const [schedulingQuote, setSchedulingQuote] = useState(null);
  // Slice E (item 49): booking being rescheduled via the prefilled picker.
  const [reschedulingBooking, setReschedulingBooking] = useState(null);
  const [proposingBookingId, setProposingBookingId] = useState(null);
  const pendingBookingRequestIdRef = useRef(null);
  // Slice F (items 51-60): trust status, panel, per-message report, scam
  // banner dismissal, and mute-word hiding.
  const [trust, setTrust] = useState(null);
  // D-3142: secondary thread reads fail named per section.
  const [sectionErrors, setSectionErrors] = useState({});
  const [sectionRetry, setSectionRetry] = useState(0);
  const markSectionError = (section) => setSectionErrors((prev) => ({ ...prev, [section]: true }));
  const clearSectionError = (section) => setSectionErrors((prev) => (prev[section] ? { ...prev, [section]: false } : prev));
  const [showTrustPanel, setShowTrustPanel] = useState(false);
  const [reportMessage, setReportMessage] = useState(null);
  // Per-message actions live in one context menu (long-press, right-click,
  // or the bubble overflow button); ctxMenu holds the open message + anchor.
  const [ctxMenu, setCtxMenu] = useState(null);
  const [touchReactionArmId, setTouchReactionArmId] = useState(null);
  const longPressRef = useRef(null);
  const touchMenuOpenTimerRef = useRef(null);
  const touchMenuPendingIdRef = useRef(null);
  const clearTouchMenuOpenTimer = useCallback(() => {
    if (touchMenuOpenTimerRef.current) {
      window.clearTimeout(touchMenuOpenTimerRef.current);
      touchMenuOpenTimerRef.current = null;
    }
    touchMenuPendingIdRef.current = null;
  }, []);
  useEffect(() => () => {
    if (longPressRef.current) window.clearTimeout(longPressRef.current.timer);
    clearTouchMenuOpenTimer();
    stopReadAloud();
  }, [clearTouchMenuOpenTimer]);
  useEffect(() => {
    clearTouchMenuOpenTimer();
    setCtxMenu(null);
  }, [conversationId, clearTouchMenuOpenTimer]);
  useEffect(() => {
    const cancelPendingTouchMenu = (event) => {
      if (!touchMenuOpenTimerRef.current) return;
      if (event.target?.closest?.('.messages-bubble-stack')) return;
      clearTouchMenuOpenTimer();
    };
    document.addEventListener('pointerdown', cancelPendingTouchMenu, true);
    return () => document.removeEventListener('pointerdown', cancelPendingTouchMenu, true);
  }, [clearTouchMenuOpenTimer]);
  const openMessageMenu = useCallback((id, x, y, opts = {}) => {
    clearTouchMenuOpenTimer();
    setCtxMenu({ id, x, y, touch: Boolean(opts.touch) });
    if (!isBusinessConversation) setTouchReactionArmId(id);
  }, [clearTouchMenuOpenTimer, isBusinessConversation]);
  const cancelLongPress = useCallback(() => {
    if (longPressRef.current?.timer) {
      window.clearTimeout(longPressRef.current.timer);
    }
    longPressRef.current = null;
  }, []);
  const startLongPress = useCallback((id, x, y) => {
    if (touchMenuPendingIdRef.current && touchMenuPendingIdRef.current !== id) {
      clearTouchMenuOpenTimer();
    }
    cancelLongPress();
    const timer = window.setTimeout(() => {
      if (!longPressRef.current || longPressRef.current.id !== id) return;
      longPressRef.current.ready = true;
      try { navigator.vibrate?.(10); } catch { /* ignore */ }
    }, 500);
    longPressRef.current = { timer, x, y, id, ready: false };
  }, [cancelLongPress, clearTouchMenuOpenTimer]);
  const finishLongPress = useCallback((id, x, y) => {
    const ref = longPressRef.current;
    cancelLongPress();
    if (!ref || ref.id !== id || !ref.ready) return;
    clearTouchMenuOpenTimer();
    touchMenuPendingIdRef.current = id;
    touchMenuOpenTimerRef.current = window.setTimeout(() => {
      touchMenuOpenTimerRef.current = null;
      touchMenuPendingIdRef.current = null;
      openMessageMenu(id, x, y, { touch: true });
    }, 300);
  }, [cancelLongPress, clearTouchMenuOpenTimer, openMessageMenu]);
  const [scamDismissed, setScamDismissed] = useState(false);
  const [showHidden, setShowHidden] = useState(false);

  const refreshTrust = async () => {
    if (!conversationId || isBusinessConversation) return;
    try {
      const { data } = await api.get(`/messages/conversations/${conversationId}/trust`);
      setTrust(data);
      clearSectionError('trust');
    } catch {
      markSectionError('trust');
    }
  };

  useEffect(() => {
    setScamDismissed(false);
    setShowHidden(false);
    setTrust(null);
    refreshTrust();
  }, [conversationId, sectionRetry]);
  const [translateEnabled, setTranslateEnabled] = useState(() => {
    try { return localStorage.getItem('oxs:msg-translate') !== 'off'; } catch { return true; }
  });

  // D-2416: one overlay manager for thread panels. Every opener (menu,
  // context-panel events, composer toolbar, hero) routes through
  // openThreadOverlay so panels can never stack; Escape closes them all.
  const closeThreadOverlays = (keepPayloadFor = null) => {
    setShowAdvisor(false); setShowSettings(false); setShowTrustPanel(false);
    setShowQuoteShare(false); setShowAgreementShare(false); setShowPopShare(false);
    setShowPartsList(false); setShowPaymentRequestShare(false);
    setShowSharedFiles(false); setShowNotifyPanel(false);
    setShowGallery(false); setShowStarred(false);
    // D-2467: search, schedule, pay, refund, report, and history are
    // thread overlays too. Leaving them outside the manager let them
    // stack over panels and survive Escape.
    setShowThreadSearch(false); setShowQuoteSchedule(false);
    if (keepPayloadFor !== 'schedule') {
      setSchedulingQuote(null); setProposingBookingId(null); setReschedulingBooking(null);
    }
    setShowHeaderPay(false); setShowCreditRefund(false);
    if (keepPayloadFor !== 'refund') setRefundTarget(null);
    setReportMessage(null); setHistoryFor(null);
  };
  const openThreadOverlay = (name, next = true) => {
    closeThreadOverlays(next ? name : null);
    const setters = {
      advisor: setShowAdvisor, settings: setShowSettings, trust: setShowTrustPanel,
      quote: setShowQuoteShare, agreement: setShowAgreementShare, pop: setShowPopShare,
      parts: setShowPartsList, payment: setShowPaymentRequestShare,
      files: setShowSharedFiles, notify: setShowNotifyPanel,
      gallery: setShowGallery, starred: setShowStarred,
      search: setShowThreadSearch, schedule: setShowQuoteSchedule,
      pay: setShowHeaderPay, refund: setShowCreditRefund,
    };
    setters[name]?.(next);
  };
  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      closeThreadOverlays();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const toggleTranslate = () => {
    setTranslateEnabled((value) => {
      const next = !value;
      try { localStorage.setItem('oxs:msg-translate', next ? 'on' : 'off'); } catch {}
      return next;
    });
  };

  // Slice I (items 84, 85, 86): per-conversation translate prefs, loaded
  // from the server. translateAll translates the whole thread view at once,
  // including the viewer's own messages; the target language drives RTL.
  const [showSettings, setShowSettings] = useState(false);
  const [translatePrefs, setTranslatePrefs] = useState({ targetLanguage: 'auto', translateAll: false });
  useEffect(() => {
    if (!conversationId) return undefined;
    let cancelled = false;
    api.get(`/messages/conversations/${conversationId}/translate-prefs`)
      .then(({ data }) => {
        if (!cancelled && data?.prefs) { setTranslatePrefs(data.prefs); clearSectionError('translatePrefs'); }
      })
      .catch(() => { if (!cancelled) markSectionError('translatePrefs'); });
    return () => { cancelled = true; };
  }, [conversationId, sectionRetry]);
  const translateTarget = resolveTranslateTarget({
    prefLanguage: translatePrefs.targetLanguage,
    uiLanguage: i18n.language,
  });
  const threadRtl = resolveThreadRtl({
    prefLanguage: translatePrefs.targetLanguage,
    uiLanguage: i18n.language,
  });
  const threadDir = threadRtl ? 'rtl' : 'ltr';
  // Translate-all overrides the global toggle for this thread and covers
  // own messages too; otherwise the global toggle and incoming-only apply.
  const effectiveTranslateEnabled = translatePrefs.translateAll || translateEnabled;
  const reducedMotion = Boolean(displayPrefs?.reducedMotion);

  const chat = useConversationChat(conversationId, {
    listenProfileChat: providerMode,
    businessId: workspaceBusinessId,
  });

  const {
    messages, applyMessageUpdate, applyReactions, removeMessage, fetchMessages, loadMoreMessages, hasMoreMessages, olderLoading,
    otherName, otherVerified, helperBusiness, jobTitle, otherUserId, jobId, helperId, businessId,
    legacyConversationId, businessConversationType, businessMeta,
    newMessage, loading, loadError, sending, notFound, sendBlocked, counterpartInactive,
    conversationBlocked, resetSendBlocked,
    otherTyping, lastReadAt,
    stickToBottom, messagesEndRef, threadRef, inputRef, isArchived,
    handleInputChange, handleBlur, sendMessage, retryMessage,
    handleThreadScroll, scrollToLatest, user,
    // Slice J, item 93: offline outbox state for the waiting banner.
    outboxPending, outboxBlocked, resolveOutboxBlocked, retryOutbox, isOnline,
  } = chat;

  // Reference behavior (Emile, 2026-12-25): tapping the composer, or the
  // on-screen keyboard opening over it, settles the thread on the latest
  // message instead of leaving the reader mid-history.
  useEffect(() => {
    const onFocusIn = (event) => {
      if (event.target?.closest?.('.messages-composer, .msg-mobile-sheet')) {
        scrollToLatest(reducedMotion ? 'auto' : 'smooth');
      }
    };
    document.addEventListener('focusin', onFocusIn);
    const viewport = window.visualViewport;
    let wasKeyboardOpen = false;
    let settleTimer = null;
    let lastViewportHeight = viewport?.height ?? window.innerHeight;
    const onViewportResize = () => {
      const inset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      const keyboardOpen = inset > 150;
      const viewportHeight = viewport?.height ?? window.innerHeight;
      const heightShrunk = viewportHeight < lastViewportHeight - 40;
      const composerFocused = document.activeElement?.closest?.('.messages-composer, .msg-mobile-sheet');
      if (composerFocused && ((keyboardOpen && !wasKeyboardOpen) || heightShrunk)) {
        settleTimer = window.setTimeout(() => scrollToLatest('auto'), heightShrunk ? 80 : 250);
      }
      wasKeyboardOpen = keyboardOpen;
      lastViewportHeight = viewportHeight;
    };
    viewport?.addEventListener('resize', onViewportResize);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      viewport?.removeEventListener('resize', onViewportResize);
      if (settleTimer) window.clearTimeout(settleTimer);
    };
  }, [scrollToLatest, reducedMotion]);

  // Slice H (item 71): presence for the counterpart, refreshed on the
  // shared socket. Slice H (item 72): median first-reply latency for the
  // provider side, shown only to the customer side of the thread.
  const threadPresence = usePresence(otherUserId ? [otherUserId] : []);
  useEffect(() => {
    if (!conversationId || isBusinessConversation || role === 'helper' || !otherUserId) {
      setReplyStats(null);
      return undefined;
    }
    let cancelled = false;
    api.get(`/messages/notify/conversations/${conversationId}/reply-stats`)
      .then(({ data }) => { if (!cancelled) { setReplyStats(data || null); clearSectionError('replyStats'); } })
      .catch(() => { if (!cancelled) markSectionError('replyStats'); });
    return () => { cancelled = true; };
  }, [conversationId, isBusinessConversation, role, otherUserId, sectionRetry]);

  const replyDuration = replyStats?.medianMinutes != null
    ? formatReplyDuration(replyStats.medianMinutes)
    : null;

  const artifactConversationId = isBusinessConversation ? legacyConversationId : conversationId;
  const isBusinessCustomerConversation = !isBusinessConversation || businessConversationType === 'customer';
  // Slice G (items 61, 64, 70): in-thread search and deep-link jump.
  // The bubble element id msg-<messageId> is slice B's thread side (D-1520);
  // this side only navigates with the #msg-<id> hash and scrolls to the
  // element when it exists. D-1523: a match that is not loaded yet pages
  // older messages in (bounded) until the bubble appears.
  const [showThreadSearch, setShowThreadSearch] = useState(false);
  const [threadSearchActiveId, setThreadSearchActiveId] = useState(null);
  const threadSearchInputRef = useRef(null);
  const pendingJumpRef = useRef(null);
  const jumpAttemptsRef = useRef(0);
  const deepLinkAttemptedRef = useRef(false);

  const scrollToThreadMessage = (messageId) => {
    const element = document.getElementById(`msg-${messageId}`);
    if (!element) return false;
    return scrollContainerToElement(element, 'smooth');
  };

  const jumpToThreadMessage = (messageId) => {
    if (!messageId) return;
    setThreadSearchActiveId(messageId);
    try { window.history.replaceState(null, '', `#msg-${messageId}`); } catch { /* hash is best-effort */ }
    pendingJumpRef.current = messageId;
    jumpAttemptsRef.current = 0;
    if (scrollToThreadMessage(messageId)) {
      pendingJumpRef.current = null;
      return;
    }
    if (hasMoreMessages) loadMoreMessages();
  };

  // Resolve a pending jump once older pages land; give up after 10 pages
  // and leave the hash set so the deep link can resolve it.
  useEffect(() => {
    const target = pendingJumpRef.current;
    if (!target) return;
    if (scrollToThreadMessage(target)) {
      pendingJumpRef.current = null;
      jumpAttemptsRef.current = 0;
      return;
    }
    if (hasMoreMessages && jumpAttemptsRef.current < 10) {
      jumpAttemptsRef.current += 1;
      loadMoreMessages();
    } else {
      pendingJumpRef.current = null;
      jumpAttemptsRef.current = 0;
    }
  }, [messages, hasMoreMessages, loadMoreMessages]);

  // Open the thread search from the Ctrl/Cmd+F shortcut (the workspace
  // owns the useMessageShortcuts hook and dispatches this event).
  useEffect(() => {
    const open = () => {
      openThreadOverlay('search');
      setTimeout(() => threadSearchInputRef.current?.focus(), 0);
    };
    window.addEventListener('oxs:msg-open-thread-search', open);
    return () => window.removeEventListener('oxs:msg-open-thread-search', open);
  }, []);

  // Deep-link entry: a #msg-<id> hash on the thread URL scrolls to the
  // bubble once the first page of messages has loaded.
  useEffect(() => {
    if (deepLinkAttemptedRef.current || loading) return;
    const messageId = parseMessageHash(window.location.hash);
    if (!messageId) return;
    deepLinkAttemptedRef.current = true;
    jumpToThreadMessage(messageId);
  }, [loading, conversationId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Slice E (items 41-43, 50): money-and-booking context for the timeline,
  // the Pay shortcut, and the context panel data.
  const localMoney = useMoneyContext(sharedMoney ? null : artifactConversationId, user?.id);
  const money = sharedMoney ?? localMoney;
  // D-1635: header Pay for an accepted quote with an unpaid balance. Null
  // whenever the unpaid-payment-request shortcut owns the Pay slot.
  const headerPay = pickPayableQuote({
    quotes: money.data?.quotes,
    isCustomer: money.data?.isCustomer,
    unpaidPaymentRequest: money.data?.unpaidPaymentRequest,
  });
  const [showHeaderPay, setShowHeaderPay] = useState(false);
  const scrollToUnpaidPayment = () => {
    const id = money.data?.unpaidPaymentRequest?.id;
    if (!id) return;
    const el = document.getElementById(`msg-payreq-${id}`);
    if (el) scrollContainerToElement(el, 'smooth');
  };

  // Slice C (msg 25): keep the viewer's own live location shares updating
  // while the thread is open, and let the sender stop one from its bubble.
  const refreshAfterLocation = useCallback(
    () => fetchMessages({ markRead: false }),
    [fetchMessages],
  );
  useLiveLocationUpdater({
    conversationId,
    messages,
    userId: user?.id,
    onUpdated: refreshAfterLocation,
  });

  const handleStopLocation = async (messageId) => {
    try {
      await api.patch(`/messages/conversations/${conversationId}/${messageId}/location`, { stop: true });
      fetchMessages({ markRead: false });
    } catch {
      toast.error(t('msgComposer.locationStopFailed'));
    }
  };

  const businessReadOnly = isBusinessConversation && businessMeta?.canReply !== true;
  useEffect(() => {
    if (businessReadOnly) closeThreadOverlays();
  }, [businessReadOnly]); // eslint-disable-line react-hooks/exhaustive-deps -- close only on access change
  const canUseProviderTools = !businessReadOnly && (providerMode || (helperId && String(helperId) === String(user?.id)))
    && !isArchived
    && isBusinessCustomerConversation
    && Boolean(artifactConversationId);
  const archiveAction = businessReadOnly ? null : (isArchived ? onRestore : onArchive);

  // v2 slice 4: persona thread hero. The thread's `role` prop IS
  // conversationSide (MessagingWorkspace.jsx:900), so the persona here
  // equals resolveThreadPersona's result for every thread this component
  // renders (guest threads render in GuestInquiryPanel, never here).
  const threadPersona = resolveThreadHeroPersona({ role, isBusinessConversation });
  const heroHasJob = hasJobContext(money.data);
  const customerHero = threadPersona === 'customer'
    ? deriveCustomerHero({ money: money.data, headerPay })
    : null;
  const helperHero = threadPersona === 'helper'
    ? deriveHelperHero({ money: money.data })
    : null;
  // D-1675: the hero carries the single Pay action (D-1635) whenever a
  // customer job hero exists, so the header Pay below is suppressed on
  // those threads; exactly one Pay entry either way. The unpaid
  // payment-request shortcut above is untouched: pickPayableQuote is
  // already null while it owns the Pay slot.
  const heroCarriesPay = threadPersona === 'customer' && heroHasJob && Boolean(headerPay);
  const heroHasTimeline = (threadPersona === 'customer' || threadPersona === 'helper') && heroHasJob;

  const insertComposerText = (text) => {
    const current = newMessage || '';
    const next = current.trim() ? `${current.trimEnd()} ${text}` : text;
    handleInputChange({ target: { value: next } });
    const desktopInput = inputRef.current;
    const mobileInput = desktopInput?.closest('.messages-thread')?.querySelector('.msg-mobile-sheet textarea');
    (desktopInput?.getClientRects().length ? desktopInput : mobileInput)?.focus();
  };

  // v2 slice 4: the helper hero's "Propose a time" picks the existing
  // flow for the thread's state: reschedule on an accepted booking,
  // propose on a pending one, schedule from the quote, inbox schedule
  // with neither. Mirrors resolveQuoteScheduleAction (D-1637).
  const openSchedulePickerForHero = () => {
    if (!canUseProviderTools) return;
    const booking = money.data?.booking || null;
    const quote = latestQuote(money.data);
    if (booking && ['accepted', 'confirmed'].includes(String(booking.status || '').toLowerCase())) {
      setReschedulingBooking({
        id: booking.id,
        requested_date: booking.date,
        requested_start_time: booking.start,
        requested_end_time: booking.end,
      });
      setSchedulingQuote(null);
      setProposingBookingId(null);
    } else if (booking) {
      setProposingBookingId(booking.id);
      setSchedulingQuote(null);
      setReschedulingBooking(null);
    } else if (quote) {
      setSchedulingQuote({ kind: quote.kind, id: quote.id });
      setProposingBookingId(null);
      setReschedulingBooking(null);
    } else {
      setProposingBookingId(null);
      setSchedulingQuote({ kind: businessId ? 'business' : 'helper', id: null });
      setReschedulingBooking(null);
    }
    openThreadOverlay('schedule');
  };

  // v2 slice 4: composer job actions. Insert-text actions only fill the
  // draft (nothing sends until Send is pressed); the rest open the
  // existing flows (reschedule picker, Pay modal, quote panel, schedule
  // picker, image picker).
  const handleJobAction = (id) => {
    if (id === 'askUpdate') insertComposerText(t('msgMoney.hero.askUpdateText'));
    else if (id === 'changeTime') {
      if (customerHero?.rescheduleBooking) {
        setReschedulingBooking(customerHero.rescheduleBooking);
        setSchedulingQuote(null);
        setProposingBookingId(null);
        openThreadOverlay('schedule');
      }
    }
    else if (id === 'sendPhoto') composerRef.current?.openImagePicker?.();
    else if (id === 'pay') openThreadOverlay('pay');
    else if (id === 'sendQuote') { if (canUseProviderTools) openThreadOverlay('quote'); }
    else if (id === 'proposeTime') openSchedulePickerForHero();
    else if (id === 'onMyWay') insertComposerText(t('messages.quickReplies.onMyWay'));
  };

  useEffect(() => {
    if (!jobActionRef) return undefined;
    jobActionRef.current = (action) => {
      if (isArchived || !money.data?.isCustomer) return;
      if (action === 'pay' && money.data.unpaidPaymentRequest) scrollToUnpaidPayment();
      else if (action === 'pay' && headerPay) handleJobAction('pay');
      else if (action === 'changeTime' && customerHero?.canReschedule) handleJobAction('changeTime');
    };
    return () => { jobActionRef.current = null; };
  });

  const jobActionIds = resolveComposerJobActions({
    persona: threadPersona,
    hasJob: heroHasJob,
    hasPay: Boolean(headerPay),
    canReschedule: Boolean(customerHero?.canReschedule),
    canQuote: canUseProviderTools,
    canProposeTime: Boolean(helperHero?.canProposeTime),
  });
  const jobActionLabel = (id) => {
    if (id === 'askUpdate') return t('msgMoney.hero.askUpdate');
    if (id === 'changeTime') return t('msgMoney.hero.changeTime');
    if (id === 'sendPhoto') return t('msgMoney.hero.sendPhoto');
    if (id === 'pay') return t('msgMoney.pay.shortcut', { amount: formatCents(headerPay.amountCents, i18n.language || 'en',headerPay.quote.currency) });
    if (id === 'sendQuote') return t('msgMoney.hero.sendQuote');
    if (id === 'proposeTime') return t('msgMoney.hero.proposeTime');
    if (id === 'onMyWay') return t('messages.quickReplies.onMyWay');
    return id;
  };
  const jobActions = jobActionIds.filter(id => !canUseProviderTools || !['sendQuote', 'proposeTime'].includes(id)).map((id) => ({ id, label: jobActionLabel(id) }));

  // A menu item inside the header overflow <details> closes its own menu.
  const closeThreadMenu = (event) => {
    const details = event.currentTarget.closest('details');
    details?.removeAttribute('open');
    details?.querySelector('summary')?.focus();
  };

  // v2 slice 3 (D-1673): the right-hand context panel is a sibling of this
  // thread, so its links open this thread's existing surfaces by event.
  // Each opener mirrors the guard the thread's own button uses: the
  // provider-only surfaces (quote, schedule) need canUseProviderTools, the
  // share panels stay closed on archived threads.
  useEffect(() => {
    const openers = [
      [MSG_THREAD_PANEL_EVENTS.trust, () => { if (!isBusinessConversation) openThreadOverlay('trust'); }],
      [MSG_THREAD_PANEL_EVENTS.notify, () => { if (!isBusinessConversation) openThreadOverlay('notify'); }],
      [MSG_THREAD_PANEL_EVENTS.files, () => openThreadOverlay('files')],
      [MSG_THREAD_PANEL_EVENTS.gallery, () => { if (!isBusinessConversation) openThreadOverlay('gallery'); }],
      [MSG_THREAD_PANEL_EVENTS.advisor, () => openThreadOverlay('advisor')],
      [MSG_THREAD_PANEL_EVENTS.pop, () => { if (!isBusinessConversation && !isArchived) openThreadOverlay('pop'); }],
      [MSG_THREAD_PANEL_EVENTS.agreement, () => { if (canUseProviderTools) openThreadOverlay('agreement'); }],
      [MSG_THREAD_PANEL_EVENTS.quote, () => { if (canUseProviderTools) openThreadOverlay('quote'); }],
      [MSG_THREAD_PANEL_EVENTS.schedule, () => {
        if (!canUseProviderTools) return;
        setProposingBookingId(null);
        setSchedulingQuote((current) => current || { kind: businessId ? 'business' : 'helper', id: null });
        openThreadOverlay('schedule');
      }],
    ];
    for (const [type, handler] of openers) window.addEventListener(type, handler);
    return () => {
      for (const [type, handler] of openers) window.removeEventListener(type, handler);
    };
  }, [isBusinessConversation, isArchived, canUseProviderTools, businessId]);

  // Dec 1 audit batch (C2, D-1158): block/delete confirms go through the
  // shared destructive-confirm dialog instead of window.confirm.
  const { confirmDestructive, dialog: confirmDialog } = useDestructiveConfirm();

  const handleDeleteMessage = async (messageId) => {
    if (isBusinessConversation) return;
    if (!(await confirmDestructive({ description: t('messages.deleteConfirm') }))) return;
    try {
      await api.delete(`/messages/conversations/${conversationId}/${messageId}`);
      removeMessage(messageId);
      toast.success(t('messages.deleted'));
    } catch (error) {
      toast.error(error.response?.status === 429 ? t('messages.rateLimitedWait') : t('common.error'));
    }
  };

  const handleEditMessage = (messageId) => {
    if (isBusinessConversation) return;
    const msg = messages.find((item) => item.id === messageId);
    if (msg) {
      setEditingId(messageId);
      setEditText(parseInlineAttachments(msg.content).text || msg.content);
    }
  };

  const handleSaveEdit = async (messageId) => {
    if (!editText.trim()) {
      setEditingId(null);
      return;
    }
    try {
      const { data } = await api.put(`/messages/conversations/${conversationId}/${messageId}`, {
        content: editText,
      });
      applyMessageUpdate(data?.id ? data : { id: messageId, content: editText, edited_at: new Date().toISOString() });
      setEditingId(null);
      setEditText('');
      toast.success(t('messages.edited'));
    } catch (error) {
      // Keep the editor and draft open: failure is visible, never silent.
      toast.error(error.response?.status === 429 ? t('messages.rateLimitedWait') : t('messages.editFailed'));
    }
  };

  // ── Slice B thread reading (items 11-20) ──────────────────────────────
  const [replyTo, setReplyTo] = useState(null);
  const [showStarred, setShowStarred] = useState(false);
  const [showGallery, setShowGallery] = useState(false);
  const [starOverrides, setStarOverrides] = useState(() => new Map());
  const [historyFor, setHistoryFor] = useState(null);
  const [historyData, setHistoryData] = useState(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [highlightId, setHighlightId] = useState(null);
  const [jumpDate, setJumpDate] = useState('');
  const highlightTimerRef = useRef(null);
  const deepLinkPendingRef = useRef(false);
  const deepLinkTriedRef = useRef(new Set());
  const prevConversationIdRef = useRef(conversationId);

  const isStarred = useCallback((message) => {
    if (starOverrides.has(message.id)) return starOverrides.get(message.id);
    return Boolean(message.starred_by_me);
  }, [starOverrides]);

  // Slice F (item 55): mute words come from the trust state (declared line 141),
  // so this must sit above the memos that read it (TDZ: dependency arrays
  // evaluate during render).
  const muteWords = trust?.muteWords?.enabled ? (trust.muteWords.words || []) : [];
  const hiddenMessages = useMemo(
    () => (messages || []).filter((msg) => containsMutedWord(msg.content || '', muteWords)),
    [messages, muteWords]
  );
  const visibleMessages = useMemo(() => {
    if (showHidden || muteWords.length === 0) return messages;
    const hiddenIds = new Set(hiddenMessages.map((msg) => msg.id));
    return (messages || []).filter((msg) => !hiddenIds.has(msg.id));
  }, [messages, hiddenMessages, showHidden, muteWords]);
  // Render blocks: date separators, the unread divider, sender groups.
  const threadBlocks = useMemo(
    () => buildThreadBlocks(visibleMessages, { viewerId: user?.id, now: new Date() }),
    [visibleMessages, user?.id],
  );
  const firstUnreadId = useMemo(
    () => visibleMessages.find((item) => item?.is_first_unread)?.id || null,
    [visibleMessages],
  );
  const dateOptions = useMemo(() => threadDateOptions(visibleMessages), [visibleMessages]);

  const dayLabel = useCallback((block) => {
    const shortDate = block.date.toLocaleDateString(i18n.language, { month: 'short', day: 'numeric' });
    if (block.isToday) return `${t('msgThread.today')}, ${shortDate}`;
    if (block.isYesterday) return `${t('msgThread.yesterday')}, ${shortDate}`;
    return block.date.toLocaleDateString(i18n.language, {
      weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
    });
  }, [i18n.language, t]);

  const scrollToMessageId = useCallback((messageId) => {
    if (!messageId || typeof document === 'undefined') return false;
    const el = document.getElementById(messageDomId(messageId));
    if (!el) return false;
    if (!scrollContainerToElement(el, 'smooth')) return false;
    setHighlightId(messageId);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => setHighlightId(null), 2600);
    return true;
  }, []);

  const handleJumpToMessage = useCallback((messageId) => {
    if (!messageId) return;
    setShowStarred(false);
    setShowGallery(false);
    if (scrollToMessageId(messageId)) return;
    // Not loaded yet: point the hash at it and let the deep-link resolver
    // load older pages until it appears (D-1471).
    try {
      window.location.hash = messageDomId(messageId);
    } catch { /* ignore */ }
    deepLinkPendingRef.current = true;
    deepLinkTriedRef.current = new Set();
  }, [scrollToMessageId]);

  const handleReplyTo = useCallback((message) => {
    setReplyTo(message);
    inputRef.current?.focus();
  }, [inputRef]);

  const handleToggleStar = useCallback(async (message) => {
    const starred = isStarred(message);
    setStarOverrides((prev) => new Map(prev).set(message.id, !starred));
    try {
      if (starred) {
        await api.delete(`/messages/conversations/${conversationId}/${message.id}/star`);
      } else {
        await api.post(`/messages/conversations/${conversationId}/${message.id}/star`);
      }
    } catch (error) {
      console.error('Failed to toggle star:', error?.response?.status);
      setStarOverrides((prev) => new Map(prev).set(message.id, starred));
      toast.error(t('msgThread.starFailed'));
    }
  }, [conversationId, isStarred, t]);

  const handleViewHistory = useCallback(async (messageId) => {
    if (historyFor === messageId) {
      setHistoryFor(null);
      setHistoryData(null);
      return;
    }
    setHistoryFor(messageId);
    setHistoryData(null);
    setHistoryLoading(true);
    setHistoryError(false);
    try {
      const { data } = await api.get(`/messages/conversations/${conversationId}/${messageId}/edit-history`);
      setHistoryData(data);
    } catch (error) {
      console.error('Failed to load edit history:', error?.response?.status);
      setHistoryError(true);
    } finally {
      setHistoryLoading(false);
    }
  }, [conversationId, historyFor]);

  // The composer is owned by another slice: the reply target rides along
  // as extra send fields instead (D-1473).
  const handleComposerSend = useCallback((payload) => {
    const result = sendMessage({
      ...payload,
      replyToMessageId: replyTo?.id || null,
      replyTo: replyTo ? {
        id: replyTo.id,
        content: replyTo.content,
        sender_id: replyTo.sender_id,
        sender_name: replyTo.sender_name,
        created_at: replyTo.created_at,
      } : null,
    });
    setReplyTo(null);
    return result;
  }, [replyTo, sendMessage]);

  const handleJumpToDate = useCallback((dayKey) => {
    setJumpDate('');
    if (!dayKey) return;
    const first = messages.find((item) => dayKeyOf(item.created_at) === dayKey);
    if (first) scrollToMessageId(first.id);
  }, [messages, scrollToMessageId]);

  // Reset slice-B state when the thread changes. A #msg- hash belongs to
  // the previous thread, so it is dropped on switch; on first load it arms
  // the deep-link resolver below.
  useEffect(() => {
    setReplyTo(null);
    setShowStarred(false);
    setShowGallery(false);
    setHistoryFor(null);
    setHistoryData(null);
    setHighlightId(null);
    setJumpDate('');
    if (prevConversationIdRef.current && prevConversationIdRef.current !== conversationId) {
      try {
        if (window.location.hash.startsWith('#msg-')) {
          window.history.replaceState(null, '', window.location.pathname + window.location.search);
        }
      } catch { /* ignore */ }
      deepLinkPendingRef.current = false;
    } else if (parseMessageHash(window.location.hash || '')) {
      deepLinkPendingRef.current = true;
    }
    prevConversationIdRef.current = conversationId;
    deepLinkTriedRef.current = new Set();
  }, [conversationId]);

  useEffect(() => {
    const onHashChange = () => {
      if (parseMessageHash(window.location.hash || '')) {
        deepLinkPendingRef.current = true;
        deepLinkTriedRef.current = new Set();
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Deep-link resolver (D-1471): scroll to the hashed message once it is
  // loaded, loading older pages until it appears or history is exhausted.
  useEffect(() => {
    if (!deepLinkPendingRef.current || loading) return;
    const targetId = parseMessageHash(window.location.hash || '');
    if (!targetId) {
      deepLinkPendingRef.current = false;
      return;
    }
    if (messages.some((item) => String(item.id) === String(targetId))) {
      deepLinkPendingRef.current = false;
      scrollToMessageId(targetId);
      return;
    }
    if (hasMoreMessages && !olderLoading && !deepLinkTriedRef.current.has(messages.length)) {
      deepLinkTriedRef.current.add(messages.length);
      loadMoreMessages();
    } else if (!hasMoreMessages) {
      deepLinkPendingRef.current = false;
      toast.error(t('msgThread.messageNotFound'));
    }
  }, [messages, loading, hasMoreMessages, olderLoading, loadMoreMessages, scrollToMessageId, t]);

  // Dec 1 audit batch (C2, D-1158): the thread offers Unblock when the
  // viewer already blocked the other party (loaded from the blocked list
  // once per thread; a block refuses the blocker's own sends too, so
  // unblocking re-enables the composer via resetSendBlocked).
  const [blockedByMe, setBlockedByMe] = useState(false);
  useEffect(() => {
    if (!otherUserId || isBusinessConversation) { setBlockedByMe(false); return undefined; }
    let cancelled = false;
    api.get('/messages/users/blocked')
      .then(({ data }) => {
        if (!cancelled) {
          setBlockedByMe((data?.blockedUsers || []).some((u) => String(u.id) === String(otherUserId)));
          clearSectionError('blocked');
        }
      })
      .catch(() => { if (!cancelled) markSectionError('blocked'); });
    return () => { cancelled = true; };
  }, [otherUserId, isBusinessConversation, sectionRetry]);

  const handleBlockUser = async () => {
    if (!otherUserId) return;
    if (!(await confirmDestructive({ description: t('messages.blockConfirm') }))) return;
    try {
      await api.post(`/messages/users/${otherUserId}/block`);
      toast.success(t('messages.userBlocked'));
      setBlockedByMe(true);
    } catch (error) {
      toast.error(t('messages.blockFailed'));
    }
  };

  const handleUnblockUser = async () => {
    if (!otherUserId) return;
    if (!(await confirmDestructive({ description: t('messages.unblockConfirm') }))) return;
    try {
      await api.delete(`/messages/users/${otherUserId}/block`);
      toast.success(t('messages.userUnblocked'));
      setBlockedByMe(false);
      resetSendBlocked();
    } catch (error) {
      toast.error(t('messages.unblockFailed'));
    }
  };

  const starters = role === 'helper'
    ? [
        t('messages.starters.helper.thanks'),
        t('messages.starters.helper.when'),
        t('messages.starters.helper.details'),
      ]
    : [
        t('messages.starters.customer.available'),
        t('messages.starters.customer.quote'),
        t('messages.starters.customer.photos'),
      ];

  // Slice F (item 53): first inbound risky message from an unverified
  // counterpart drives the scam banner. (item 55): mute-word filtering.
  // D-1636: header Verified badge condition, now in a tested helper.
  const verifiedCounterpart = resolveVerifiedCounterpart(trust, otherVerified);
  const firstRiskyMessage = useMemo(() => {
    if (verifiedCounterpart) return null;
    return (messages || []).find((msg) => msg.sender_id !== user?.id && isScamRisk(msg.content || '', false)) || null;
  }, [messages, verifiedCounterpart, user?.id]);
  const paused = Boolean(trust?.pause);

  const handleResumePause = async () => {
    try {
      await api.post(`/messages/conversations/${conversationId}/resume`);
      toast.success(t('msgTrust.pause.resumed'));
      refreshTrust();
      fetchMessages?.();
    } catch (error) {
      toast.error(t('msgTrust.pause.failed'));
    }
  };
  // everything else gets generic courtesies. Booking context = the thread is
  // tied to a job, or any message carries a booking-request marker.
  const hasBookingContext = useMemo(() => {
    if (jobId) return true;
    return (messages || []).some((msg) => {
      try {
        return Boolean(parseBookingRequestMarker(msg?.content || ''));
      } catch {
        return false;
      }
    });
  }, [jobId, messages]);

  const quickReplies = useMemo(() => (
    hasBookingContext
      ? [
          t('messages.quickReplies.confirmBooking'),
          t('messages.quickReplies.reschedule'),
          t('messages.quickReplies.runningLate'),
        ]
      : [
          t('messages.quickReplies.thanks'),
          t('messages.quickReplies.onMyWay'),
          t('messages.quickReplies.talkTomorrow'),
        ]
  ), [hasBookingContext, t, i18n.language]);

  const profileHref = otherUserId && (role === 'customer' || String(helperId) === String(otherUserId))
    ? `/helpers/${otherUserId}`
    : null;

  if (loading) {
    return (
      <div className="messages-thread-loading">
        <SkeletonRows count={6} />
      </div>
    );
  }

  if (notFound || (counterpartInactive && messages.length === 0)) {
    return (
      <div className="messages-thread-empty">
        <p>
          {counterpartInactive
            ? t('messages.recipientInactiveText')
            : t('messages.conversationNotFound')}
        </p>
        <button type="button" onClick={onBack} data-track="ui.5e3226263f.3">
          {t('messages.backToMessages')}
        </button>
      </div>
    );
  }

  const reconcileShare = (data) => {
    if (!isBusinessConversation && data.message?.content) chat.appendMessageIfNew(data.message);
    else fetchMessages({ markRead: false });
    money.refresh?.();
    scrollToLatest('auto');
  };
  const composerDisabled = sendBlocked || counterpartInactive || conversationBlocked || paused;

  const searchLabel = t('msgSearch.inThreadSearch');
  const detailsLabel = detailsExceptionCount > 0
    ? t('msgShell.detailsExceptions', { count: detailsExceptionCount })
    : t('msgShell.details');
  const threadTools = (
    <>
      <button
        type="button"
        role={inbox ? 'menuitem' : undefined}
        className={inbox ? undefined : `messages-thread-action-icon${showThreadSearch ? ' on' : ''}`}
        onClick={(event) => {
          if (inbox) closeThreadMenu(event);
          if (!showThreadSearch) setTimeout(() => threadSearchInputRef.current?.focus(), 0);
          openThreadOverlay('search', !showThreadSearch);
        }}
        aria-label={searchLabel}
        title={searchLabel}
        aria-pressed={showThreadSearch}
        data-track="ui.5e3226263f.17"
      >
        <Search size={16} aria-hidden />{inbox && searchLabel}
      </button>
      {onOpenDetails && (
        <button
          type="button"
          role={inbox ? 'menuitem' : undefined}
          className={inbox ? undefined : 'messages-thread-action-icon'}
          onClick={(event) => {
            if (inbox) closeThreadMenu(event);
            onOpenDetails();
          }}
          aria-label={detailsLabel}
          title={detailsLabel}
          data-track-private
        >
          <Info size={16} aria-hidden />{inbox && detailsLabel}
          {!inbox && detailsExceptionCount > 0 && (
            <span className="msg-details-exception-badge" aria-hidden>{detailsExceptionCount}</span>
          )}
        </button>
      )}
    </>
  );
  return (
    <section className="messages-thread" dir={threadDir} aria-label={t('messages.chatWith', { name: otherName || '...' })}>
      <MessageAnnouncer messages={messages} otherTyping={otherTyping} otherName={otherName} userId={user?.id} />
      {confirmDialog}
      <header className="messages-thread-head">
        <button type="button" className="messages-back mobile-only" onClick={onBack} data-track="ui.5e3226263f.4">
          <ArrowLeft size={16} aria-hidden />
          <span className="msg-a11y-sr-only">{t('common.back')}</span>
        </button>
        <div className="messages-thread-person">
          <div className="msg-notify-avatar-wrap">
            <div className={`messages-avatar${role === 'helper' ? ' helper' : ''}`}>
              {(otherName || '?').charAt(0).toUpperCase()}
            </div>
            {otherUserId ? (
              <PresenceDot presence={threadPresence[String(otherUserId)]} />
            ) : null}
          </div>
          <div className="min-w-0">
            {profileHref ? (
              <Link to={profileHref} className="messages-thread-name">
                {otherName || (role === 'helper' ? t('messages.customer') : t('common.helper'))}
              </Link>
            ) : (
              <h1 className="messages-thread-name">
                {otherName || (role === 'helper' ? t('messages.customer') : t('common.helper'))}
              </h1>
            )}
            {inbox && threadPresence[String(otherUserId)]?.online && (
              <span className="inbox-online">{t('msgNotify.online')}</span>
            )}
            {inbox && <InboxIdentity
              helperId={role === 'customer' && !isBusinessConversation && !businessId ? otherUserId : null}
              verified={verifiedCounterpart}
              business={helperBusiness}
            />}
            {!inbox && verifiedCounterpart ? (
              <span className="msg-trust-verified-badge">{t('msgTrust.verifiedBadge')}</span>
            ) : null}
            {/* v2 slice 3 (D-1665): context badge from the picture ("Typically
                replies in about 1 min · Hiring"). It mirrors the list-row
                badge (messages.youAreHelper / youAreCustomer): the viewer is
                the customer hiring, or the helper working a lead.
                Business-workspace threads carry no badge: the counterpart is
                a business customer, neither hiring nor a lead. */}
            {inbox && !isBusinessConversation && !helperBusiness && (
              <span className="msg-thread-context-badge">
                {role === 'helper' ? t('messages.youAreHelper') : t('messages.youAreCustomer')}
              </span>
            )}
            {otherUserId ? (
              <LastSeenText presence={threadPresence[String(otherUserId)]} />
            ) : null}
            {!inbox && replyDuration ? (
              <p className="msg-notify-reply-time">
                {replyDuration.unit === 'minutes' && t('msgNotify.typicallyRepliesMinutes', { count: replyDuration.value })}
                {replyDuration.unit === 'hours' && t('msgNotify.typicallyRepliesHours', { count: replyDuration.value })}
                {replyDuration.unit === 'days' && t('msgNotify.typicallyRepliesDays', { count: replyDuration.value })}
              </p>
            ) : null}
            {!inbox && helperBusiness && (
              <p className="messages-business">
                {role === 'helper' ? t('messages.via', { name: helperBusiness }) : helperBusiness}
              </p>
            )}
            {jobTitle && jobId && !(inbox && heroHasJob) && (
              <Link to={`/jobs/${jobId}`} className="messages-job">
                {t('messages.re', { title: jobTitle })}
              </Link>
            )}
            {jobTitle && !jobId && (
              <p className="messages-job">{t('messages.re', { title: jobTitle })}</p>
            )}
          </div>
        </div>
        <div className="messages-thread-actions">
          {inbox && !isBusinessConversation && !businessId && !composerDisabled && !isArchived && otherUserId && (
            <MessageCallActions conversationId={conversationId} name={otherName} />
          )}
          {/* D-1634: Call is a tel: link only when money-context returns a
              callable phone the viewer is already entitled to see unmasked
              (a publicly-listed business phone). Hidden otherwise: the
              orderable-only rule never presents a call that cannot complete,
              and no personal phone is ever exposed to enable it. v2 slice 3
              (D-1662): icon-only in the picture header, same href. */}
          {money.data?.contact?.callablePhone ? (
            <a
              className="messages-thread-action-icon"
              href={`tel:${String(money.data.contact.callablePhone).replace(/[^+\d]/g, '')}`}
              aria-label={t('msgMoney.call')}
              title={t('msgMoney.call')}
              data-track-private
            >
              <Phone size={16} aria-hidden />
            </a>
          ) : null}
          {/* Slice E (item 43): Pay shortcut for customers with an unpaid
              payment request; jumps to the pending card. */}
          {role !== 'helper' && money.data?.unpaidPaymentRequest ? (
            <button
              type="button"
              className="msg-money-pay-shortcut"
              onClick={scrollToUnpaidPayment} data-track="ui.5e3226263f.22"
            >
              {t('msgMoney.pay.shortcut', {
                amount: formatCents(money.data.unpaidPaymentRequest.amountCents, i18n.language || 'en'),
              })}
            </button>
          ) : null}
          {/* D-1635: header Pay for an accepted quote with an unpaid balance
              (no payment request). Opens the same PayWithCreditModal the
              QuoteCard uses; no new money movement, no payment request is
              created. Precedence is enforced in pickPayableQuote: when the
              shortcut above exists, headerPay is null, so the header never
              shows two Pay actions. v2 slice 4 (D-1675): the customer job
              hero carries this Pay action instead, so the header button is
              suppressed while a hero exists; it remains for threads with no
              hero (none today: headerPay implies a quote, which implies a
              job hero). */}
          {headerPay && !heroCarriesPay ? (
            <button
              type="button"
              className="msg-money-pay-shortcut"
              onClick={() => openThreadOverlay('pay')}
              data-track-private
            >
              {t('msgMoney.pay.shortcut', {
                amount: formatCents(headerPay.amountCents, i18n.language || 'en',headerPay.quote.currency),
              })}
            </button>
          ) : null}
          {/* Conversation pin/star live in the header (live check
              2026-12-24): pin previously existed only inside the list
              row's menu and the conversation star toggle existed nowhere
              in the thread, so both were effectively hidden. */}
          {onTogglePin && (
            <button
              type="button"
              className={`messages-thread-action-icon${conversationPinned ? ' on' : ''}`}
              aria-pressed={conversationPinned}
              aria-label={conversationPinned ? t('msgList.unpin') : t('msgList.pin')}
              title={conversationPinned ? t('msgList.unpin') : t('msgList.pin')}
              onClick={() => onTogglePin()}
              data-track-private
            >
              <Pin size={16} aria-hidden fill={conversationPinned ? 'currentColor' : 'none'} />
            </button>
          )}
          {onToggleStar && (
            <button
              type="button"
              className={`messages-thread-action-icon${conversationStarred ? ' on' : ''}`}
              aria-pressed={conversationStarred}
              aria-label={conversationStarred ? t('msgShell.unstarConversation') : t('msgShell.starConversation')}
              title={conversationStarred ? t('msgShell.unstarConversation') : t('msgShell.starConversation')}
              onClick={() => onToggleStar()}
              data-track-private
            >
              <Star size={16} aria-hidden fill={conversationStarred ? 'currentColor' : 'none'} />
            </button>
          )}
          {!inbox && threadTools}
          <details key={conversationId} className="messages-thread-overflow" onToggle={fitConversationMenu} onKeyDown={closeDetailsOnEscape}>
            <summary aria-label={t('messages.shell.moreActions')} title={t('messages.shell.moreActions')}>
              <MoreHorizontal size={16} aria-hidden />
            </summary>
            <div className="messages-thread-overflow-menu" role="menu">
              {(canUseProviderTools || (!isBusinessConversation && !isArchived)) && (
                <div className="messages-work-tools" role="group" aria-label={t('msgShell.workTools')}>
                  <h3>{t('msgShell.workTools')}</h3>
                  {canUseProviderTools ? (
                    <>
                      <button type="button" role="menuitem" onClick={(event) => { closeThreadMenu(event); insertComposerText(t('messages.guestQuickPriceListText')); }} data-track-private>
                        <FileText size={15} aria-hidden />
                        {t('messages.draftPriceList')}
                      </button>
                      <ProviderMessengerToolbar
                        menu
                        onMenuAction={closeThreadMenu}
                        onQuote={() => openThreadOverlay('quote')}
                        onPartsList={() => openThreadOverlay('parts')}
                        onPaymentRequest={() => openThreadOverlay('payment')}
                        onAgreement={() => openThreadOverlay('agreement')}
                        onPop={() => openThreadOverlay('pop')}
                        onSchedule={() => { setProposingBookingId(null); setSchedulingQuote(schedulingQuote || { kind: businessId ? 'business' : 'helper', id: null }); openThreadOverlay('schedule'); }}
                        onRefund={() => openThreadOverlay('refund')}
                        showRefund={Boolean(refundTarget)}
                      />
                    </>
                  ) : null}
                  {!isBusinessConversation && !canUseProviderTools && !isArchived ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={(event) => { closeThreadMenu(event); openThreadOverlay('pop'); }} data-track="ui.5e3226263f.6"
                    >
                      <Receipt size={15} aria-hidden />
                      {t('messages.popShare.title')}
                    </button>
                  ) : null}
                </div>
              )}
              {inbox && threadTools}
              {!isBusinessConversation && (
                <button
                  type="button"
                  role="menuitem"
                  aria-pressed={showStarred}
                  onClick={(event) => { openThreadOverlay('starred', !showStarred); closeThreadMenu(event); }} data-track="ui.5e3226263f.31"
                >
                  <Star size={15} aria-hidden />
                  {t('msgThread.starred')}
                </button>
              )}
              {onToggleMute && (
                <button
                  type="button"
                  role="menuitem"
                  aria-pressed={isMuted}
                  onClick={(event) => { onToggleMute(); closeThreadMenu(event); }} data-track-private
                >
                  {isMuted ? <Volume2 size={15} aria-hidden /> : <VolumeX size={15} aria-hidden />}
                  {isMuted ? t('msgShell.unmuteConversation') : t('msgShell.muteConversation')}
                </button>
              )}
              {archiveAction ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={(event) => { archiveAction(); closeThreadMenu(event); }} data-track="ui.5e3226263f.5"
                >
                  {isArchived ? <RotateCcw size={15} aria-hidden /> : <Archive size={15} aria-hidden />}
                  {isArchived ? t('messages.restore') : t('messages.archive')}
                </button>
              ) : null}
              {!isBusinessConversation && otherUserId ? (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={(event) => {
                      const latestInbound = [...messages].reverse().find((msg) => String(msg.sender_id) !== String(user?.id));
                      if (latestInbound) { closeThreadOverlays(); setReportMessage({ id: latestInbound.id, preview: latestInbound.content || '' }); }
                      closeThreadMenu(event);
                    }} data-track-private
                  >
                    <ShieldAlert size={15} aria-hidden />
                    {t('msgShell.reportConversation')}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={Boolean(sectionErrors.blocked)}
                    onClick={(event) => {
                      if (blockedByMe) handleUnblockUser();
                      else handleBlockUser();
                      closeThreadMenu(event);
                    }} data-track-private
                  >
                    <ShieldAlert size={15} aria-hidden />
                    {blockedByMe ? t('messages.unblockUser') : t('messages.blockUser')}
                  </button>
                </>
              ) : null}
              {!isBusinessConversation && !isArchived ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={(event) => { openThreadOverlay('trust', !showTrustPanel); closeThreadMenu(event); }} data-track="ui.5e3226263f.18"
                >
                  <ShieldAlert size={15} aria-hidden />
                  {t('msgTrust.panel.title')}
                </button>
              ) : null}
              {!isBusinessConversation ? (
                <button
                  type="button"
                  role="menuitem"
                  aria-pressed={showNotifyPanel}
                  onClick={(event) => { openThreadOverlay('notify', !showNotifyPanel); closeThreadMenu(event); }} data-track="ui.5e3226263f.5a"
                >
                  <Bell size={15} aria-hidden />
                  {t('msgNotify.conversationNotifications')}
                </button>
              ) : null}
              <button
                type="button"
                role="menuitem"
                aria-pressed={showSharedFiles}
                onClick={(event) => { openThreadOverlay('files', !showSharedFiles); closeThreadMenu(event); }} data-track="ui.5e3226263f.20"
              >
                <Files size={15} aria-hidden />
                {t('msgMedia.sharedFiles.title')}
              </button>
              {!isBusinessConversation ? (
                <button
                  type="button"
                  role="menuitem"
                  aria-pressed={showGallery}
                  onClick={(event) => { openThreadOverlay('gallery', !showGallery); closeThreadMenu(event); }} data-track="ui.5e3226263f.25"
                >
                  <Image size={15} aria-hidden />
                  {t('msgThread.gallery')}
                </button>
              ) : null}
              <button
                type="button"
                role="menuitem"
                aria-pressed={translateEnabled}
                onClick={(event) => { toggleTranslate(); closeThreadMenu(event); }} data-track="ui.5e3226263f.7"
              >
                <Globe size={15} aria-hidden />
                {translateEnabled ? t('messages.translateOff') : t('messages.translateOn')}
              </button>
              {aiAvailable && (
              <button
                type="button"
                role="menuitem"
                aria-pressed={showAdvisor}
                onClick={(event) => { openThreadOverlay('advisor', !showAdvisor); closeThreadMenu(event); }} data-track="ui.5e3226263f.8"
              >
                <Calculator size={15} aria-hidden />
                {t('messages.shell.aiAdvisorAria')}
              </button>
              )}
              <button
                type="button"
                role="menuitem"
                aria-pressed={showSettings}
                onClick={(event) => { openThreadOverlay('settings', !showSettings); closeThreadMenu(event); }} data-track="ui.5e3226263f.16"
              >
                <Settings size={15} aria-hidden />
                {t('msgA11y.settingsButton')}
              </button>
              <label className="messages-thread-overflow-jump">
                {t('msgThread.jumpToDate')}
                <select
                  value={jumpDate}
                  onChange={(event) => { handleJumpToDate(event.target.value); event.currentTarget.closest('details')?.removeAttribute('open'); }}
                  aria-label={t('msgThread.jumpToDate')}
                >
                  <option value="">{t('msgThread.jumpToDatePlaceholder')}</option>
                  {dateOptions.map((option) => (
                    <option key={option.dayKey} value={option.dayKey}>{dayLabel(option)}</option>
                  ))}
                </select>
              </label>
              {firstUnreadId && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={(event) => { handleJumpToMessage(firstUnreadId); closeThreadMenu(event); }} data-track="ui.5e3226263f.23"
                >
                  {t('msgThread.scrollToFirstUnread')}
                </button>
              )}
            </div>
          </details>
        </div>
      </header>

      {showSettings && (
        <MessageSettingsPanel
          open={showSettings}
          onClose={() => setShowSettings(false)}
          conversationId={conversationId}
          displayPrefs={displayPrefs}
          onDisplayPrefsChange={onDisplayPrefsChange}
          displayPrefsError={displayPrefsError}
          onRetryDisplayPrefs={onRetryDisplayPrefs}
          translatePrefs={translatePrefs}
          onTranslatePrefsChange={setTranslatePrefs}
        />
      )}
      {showThreadSearch && (
        <ConversationSearch
          conversationId={conversationId}
          inputRef={threadSearchInputRef}
          activeMatchId={threadSearchActiveId}
          onJump={jumpToThreadMessage}
          onClose={() => setShowThreadSearch(false)}
        />
      )}
      {/* v2 slice 4: persona thread hero above the messages. The hero
          carries the timeline for customer/helper threads with a job, so
          the standalone strip below only renders where no hero shows it. */}
      <ThreadHero
        inbox={inbox}
        persona={threadPersona}
        money={money.data}
        headerPay={headerPay}
        businessMeta={businessMeta}
        otherName={otherName}
        jobTitle={jobTitle}
        onPay={() => openThreadOverlay('pay')}
        onReschedule={(booking) => {
          setReschedulingBooking(booking);
          setSchedulingQuote(null);
          setProposingBookingId(null);
          openThreadOverlay('schedule');
        }}
        onProposeTime={canUseProviderTools ? openSchedulePickerForHero : null}
        onSendQuote={canUseProviderTools ? () => openThreadOverlay('quote') : null}
      />
      {/* Slice E (item 42): booking timeline strip under the thread header,
          kept only where the hero does not already show the timeline. */}
      {money.data?.bookingStage?.stage && !heroHasTimeline ? (
        <div className="msg-money-thread-timeline">
          <BookingTimeline stage={money.data.bookingStage.stage} />
        </div>
      ) : null}
      {showStarred && !isBusinessConversation && (
        <MessageStarView
          conversationId={conversationId}
          onClose={() => setShowStarred(false)}
          onJumpToMessage={handleJumpToMessage}
        />
      )}
      {showGallery && !isBusinessConversation && (
        <ThreadGallery
          conversationId={conversationId}
          onClose={() => setShowGallery(false)}
          onJumpToMessage={handleJumpToMessage}
        />
      )}      {showNotifyPanel && !isBusinessConversation ? (
        <NotificationSettingsPanel
          mode="conversation"
          conversationId={conversationId}
          onClose={() => setShowNotifyPanel(false)}
        />
      ) : null}

      {loadError && (
        <div className="messages-inline-alert" role="alert">
          <p>{t('messages.loadFailed')}</p>
          <div className="messages-inline-alert-actions">
            <button type="button" onClick={fetchMessages} disabled={loading} data-track="ui.5e3226263f.9">
              {t('messages.retry')}
            </button>
            <Link to="/support/escalation">{t('messages.contactSupport')}</Link>
          </div>
        </div>
      )}




      {['trust', 'translatePrefs', 'replyStats', 'blocked'].map((section) => (
        sectionErrors[section] ? <SectionLoadError key={section} compact onRetry={() => setSectionRetry((n) => n + 1)} /> : null
      ))}
      {firstRiskyMessage && !scamDismissed ? (
        <ScamWarningBanner
          onReport={() => { closeThreadOverlays(); setReportMessage({ id: firstRiskyMessage.id, preview: firstRiskyMessage.content || '' }); }}
          onDismiss={() => setScamDismissed(true)}
        />
      ) : null}

      {hiddenMessages.length > 0 && !showHidden ? (
        <div className="msg-trust-hidden-notice" role="status">
          <span>{t('msgTrust.mute.hiddenCount', { count: hiddenMessages.length })}</span>
          <button type="button" className="msg-trust-btn" onClick={() => setShowHidden(true)} data-track="ui.5e3226263f.26">
            {t('msgTrust.mute.showHidden')}
          </button>
        </div>
      ) : null}
      {hiddenMessages.length > 0 && showHidden ? (
        <div className="msg-trust-hidden-notice" role="status">
          <span>{t('msgTrust.mute.showingHidden')}</span>
          <button type="button" className="msg-trust-btn" onClick={() => setShowHidden(false)} data-track="ui.5e3226263f.27">
            {t('msgTrust.mute.hideAgain')}
          </button>
        </div>
      ) : null}

      <div
        ref={threadRef}
        className={`messages-thread-scroll${isDragging ? ' msg-media-drop-active' : ''}`}
        onScroll={handleThreadScroll}
        onDragEnter={(event) => {
          event.preventDefault();
          if (!event.dataTransfer?.types?.includes('Files')) return;
          dragDepthRef.current += 1;
          setIsDragging(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
        }}
        onDragLeave={() => {
          dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
          if (dragDepthRef.current === 0) setIsDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          dragDepthRef.current = 0;
          setIsDragging(false);
          composerRef.current?.attachFiles?.(event.dataTransfer?.files);
        }}
      >
        {/* Slice E (item 47): shared job checklist card, visible to both sides. */}
        {jobId && !checklistInDetails ? (
          <JobChecklistCard conversationId={artifactConversationId} jobId={jobId} />
        ) : null}
        {hasMoreMessages && messages.length > 0 && (
          <button
            type="button"
            className="messages-archive-more"
            onClick={loadMoreMessages}
            disabled={olderLoading} data-track="ui.5e3226263f.10"
          >
            {olderLoading ? t('messages.loadingMessages') : t('messages.loadMoreMessages')}
          </button>
        )}
        {messages.length === 0 && (
          <p className="messages-thread-note">
            {role === 'helper' ? t('messages.noMessagesReply') : t('messages.noMessagesStart')}
          </p>
        )}
        {threadBlocks.map((block) => {
          if (block.kind === 'date') {
            return (
              <div key={block.dayKey} className="msg-date-separator">
                <span>{dayLabel(block)}</span>
              </div>
            );
          }
          if (block.kind === 'unread') {
            return (
              <div key="msg-unread-divider" className="msg-unread-divider">
                <span>{t('msgThread.newMessages', { count: block.count })}</span>
              </div>
            );
          }
          return block.messages.map((msg, index) => {
            const isMe = msg.sender_id === user?.id;
            const isEditing = editingId === msg.id;
            const parsed = parseInlineAttachments(msg.content);
            const attachments = [
              ...(Array.isArray(msg.attachments) ? msg.attachments : []),
              ...parsed.attachments,
            ];
            const quote = resolveReplyQuote(msg, messages);
            const receipt = isMe
              ? receiptForMessage(msg, { viewerId: user?.id, lastReadAt })
              : null;
            // D-1633: a quote-status message is a system event, never a user
            // bubble. The marker (or a live echo carrying quoteStatus meta)
            // resolves to a localized event line; any follow-up text after
            // the label (request-changes note) still renders as a bubble,
            // and a scheduled status keeps its booking card.
            const statusEvent = resolveQuoteStatusEvent(msg.content, t, msg);
            const statusBookingParsed = parseBookingRequestMarker(msg.content);
            const statusCopyText = statusEvent ? (statusEvent.followUp || statusEvent.eventText) : '';
            const isLastInGroup = index === block.messages.length - 1;
            if (statusEvent && !statusEvent.followUp && !statusBookingParsed) {
              return (
                <div
                  key={msg.id}
                  id={messageDomId(msg.id)}
                  className="msg-system-event"
                  role="status"
                >
                  <span>{statusEvent.eventText}</span>
                </div>
              );
            }
            const bubble = (
              <div
                key={msg.id}
                id={messageDomId(msg.id)}
                className={`messages-bubble-wrap ${isMe ? 'mine' : 'theirs'}${index === 0 ? ' msg-group-first' : ' msg-group-next'}${highlightId === msg.id ? ' msg-highlight' : ''}`}
                onContextMenu={(event) => {
                  if (msg._pending || msg._failed) return;
                  event.preventDefault();
                  openMessageMenu(msg.id, event.clientX, event.clientY);
                }}
                onTouchStart={(event) => {
                  if (msg._pending || msg._failed) return;
                  const touch = event.touches[0];
                  if (touch) startLongPress(msg.id, touch.clientX, touch.clientY);
                }}
                onTouchMove={(event) => {
                  const start = longPressRef.current;
                  if (!start) return;
                  const touch = event.touches[0];
                  if (touch && (Math.abs(touch.clientX - start.x) > 10 || Math.abs(touch.clientY - start.y) > 10)) cancelLongPress();
                }}
                onTouchEnd={(event) => {
                  const touch = event.changedTouches[0];
                  finishLongPress(msg.id, touch?.clientX ?? 0, touch?.clientY ?? 0);
                }}
                onTouchCancel={cancelLongPress}
              >
                {!isMe && index === 0 && msg.sender_name && (
                  <span className="msg-group-author">
                    <span className="msg-bubble-avatar" aria-hidden>
                      {(msg.sender_name || '?').charAt(0).toUpperCase()}
                    </span>
                    <span className="messages-bubble-author">{msg.sender_name}</span>
                  </span>
                )}
              {isEditing ? (
                <div className="messages-edit-box">
                  <textarea
                    value={editText}
                    onChange={(event) => setEditText(event.target.value)}
                    onKeyDown={(event) => {
                      if (isImeComposing(event)) return;
                      if (event.key === 'Enter' && !event.shiftKey) {
                        event.preventDefault();
                        handleSaveEdit(msg.id);
                      }
                      if (event.key === 'Escape') setEditingId(null);
                    }}
                    rows={2}
                    autoFocus
                  />
                  <div>
                    <button type="button" onClick={() => handleSaveEdit(msg.id)} data-track="ui.5e3226263f.11">{t('common.save')}</button>
                    <button type="button" onClick={() => setEditingId(null)} data-track="ui.5e3226263f.12">{t('common.cancel')}</button>
                  </div>
                </div>
              ) : (
                <>
                  <div
                    className={`messages-bubble-stack${touchReactionArmId === msg.id ? ' messages-bubble-stack--touch-armed' : ''}${(msg.reactions || []).length > 0 ? ' messages-bubble-stack--has-reactions' : ''}`}
                  >
                  <div className={`messages-bubble ${isMe ? 'mine' : 'theirs'}${msg._failed ? ' failed' : ''}${msg._pending ? ' pending' : ''}`}>
                    {(() => {
                      const quoteParsed = parseQuoteMarker(msg.content);
                      const popParsed = parsePopMarker(msg.content);
                      const agreementParsed = parseAgreementMarker(msg.content);
                      const payReqParsed = parsePaymentRequestMarker(msg.content);
                      const bookingReqParsed = parseBookingRequestMarker(msg.content);
                      let displayText = parsed.text || msg.content || '';
                      if (quoteParsed) displayText = stripQuoteMarkers(displayText);
                      if (popParsed) displayText = stripPopMarkers(displayText);
                      if (agreementParsed) displayText = stripAgreementMarkers(displayText);
                      if (payReqParsed) displayText = stripPaymentRequestMarkers(displayText);
                      if (bookingReqParsed) displayText = stripBookingRequestMarkers(displayText);
                      if (statusEvent) displayText = statusEvent.followUp || '';
                      return (
                        <>
                          {quote && (
                            <button
                              type="button"
                              className="msg-reply-quote"
                              onClick={() => handleJumpToMessage(quote.id)} data-track="ui.5e3226263f.28"
                            >
                              <span className="msg-reply-quote-name">
                                {quote.senderName || t('msgThread.unknownSender')}
                              </span>
                              {quote.deleted ? (
                                <span className="msg-reply-quote-deleted">{t('msgThread.originalDeleted')}</span>
                              ) : (
                                <span className="msg-reply-quote-text">
                                  {quoteSnippet(parseInlineAttachments(quote.content).text || quote.content || '')}
                                </span>
                              )}
                            </button>
                          )}
                          {msg.metadata?.kind === 'location' ? (
                            <LocationMessageCard
                              metadata={msg.metadata}
                              isOwn={isMe}
                              onStop={() => handleStopLocation(msg.id)}
                            />
                          ) : displayText ? (
                            msg.metadata?.mentions?.length && (!effectiveTranslateEnabled || isMe) ? (
                              <MentionText text={displayText} mentions={msg.metadata.mentions} />
                            ) : (
                              <AutoTranslatedMessage
                                text={displayText}
                                messageId={msg.id}
                                enabled={effectiveTranslateEnabled}
                                incomingOnly={!translatePrefs.translateAll}
                                isOwnMessage={isMe}
                                targetLanguage={translateTarget}
                              />
                            )
                          ) : null}
                          {quoteParsed ? (
                            <QuoteCard
                              markerText={msg.content}
                              isProvider={canUseProviderTools}
                              readOnly={isArchived || businessReadOnly}
                              isAuthenticated
                              guestVerified={false}
                              conversationId={artifactConversationId}
                              payeeBusinessId={businessId}
                              payeeHelperId={helperId}
                              onAccepted={(data) => {
                                const q = data?.quote || data;
                                if (q?.kind && q?.id) {
                                  setSchedulingQuote({ kind: q.kind, id: q.id }); // D-2822: authenticated, no token
                                  openThreadOverlay('schedule');
                                }
                              }}
                              onReschedule={({ booking }) => {
                                setReschedulingBooking(booking || null);
                                setSchedulingQuote(null);
                                setProposingBookingId(null);
                                openThreadOverlay('schedule');
                              }}
                            />
                          ) : null}
                          {popParsed ? (
                            <ProofOfPaymentCard
                              conversationId={artifactConversationId}
                              markerText={msg.content}
                              isProvider={canUseProviderTools}
                              readOnly={isArchived || businessReadOnly}
                              onRefundRequest={(target) => {
                                setRefundTarget(target);
                                openThreadOverlay('refund');
                              }}
                            />
                          ) : null}
                          {payReqParsed ? (
                            <PaymentRequestCard
                              markerText={msg.content}
                              conversationId={artifactConversationId}
                              isProvider={canUseProviderTools}
                              readOnly={isArchived || businessReadOnly}
                              isAuthenticated
                              payeeBusinessId={businessId}
                              payeeHelperId={helperId}
                            />
                          ) : null}
                          {agreementParsed ? (
                            <AgreementCard
                              markerText={msg.content}
                              isProvider={canUseProviderTools}
                              readOnly={isArchived || businessReadOnly}
                              isAuthenticated
                            />
                          ) : null}
                          {bookingReqParsed ? (
                            <BookingRequestCard
                              markerText={msg.content}
                              isProvider={canUseProviderTools}
                              readOnly={isArchived || businessReadOnly}
                              isAuthenticated
                              conversationId={artifactConversationId}
                              onProposeTime={({ booking }) => {
                                setProposingBookingId(booking?.id || null);
                                setSchedulingQuote(null);
                                openThreadOverlay('schedule');
                              }}
                              onReschedule={({ booking }) => {
                                setReschedulingBooking(booking || null);
                                setSchedulingQuote(null);
                                setProposingBookingId(null);
                                openThreadOverlay('schedule');
                              }}
                            />
                          ) : null}
                        </>
                      );
                    })()}
                    <MessageAttachments attachments={attachments} metadata={msg.metadata} />
                    {msg.edited_at && (
                      <button type="button" className="messages-edited" onClick={() => handleViewHistory(msg.id)} data-track="ui.5e3226263f.29">
                        {t('messages.edited')}
                      </button>
                    )}
                  </div>
                  {!isBusinessConversation && !msg._pending && !msg._failed && (
                    <MessageReactions
                    conversationId={artifactConversationId}
                      messageId={msg.id}
                      reactions={msg.reactions || []}
                      onReactionsUpdate={(reactions) => applyReactions(msg.id, reactions)}
                    />
                  )}
                  </div>
                  <div className="messages-bubble-meta">
                    {msg._pending && <span>{t('messages.sending')}</span>}
                    {msg._failed && (
                      <span className="failed">
                        {t('messages.failed')}
                        {!composerDisabled && !msg._queued && (
                          <button type="button" onClick={() => retryMessage(msg.id)} data-track="ui.5e3226263f.13">
                            {t('messages.retry')}
                          </button>
                        )}
                      </span>
                    )}
                    {!msg._pending && !msg._failed && isLastInGroup && (
                      <time dateTime={msg.created_at}>{formatTime(msg.created_at)}</time>
                    )}
                    {isMe && !msg._pending && !msg._failed && receipt && (
                      receipt.status === 'seen' ? (
                        <span className="msg-receipt seen">
                          <CheckCheck size={13} aria-hidden />
                          {receipt.time
                            ? t('msgThread.seenAt', { time: formatTime(receipt.time) })
                            : t('msgThread.seen')}
                        </span>
                      ) : receipt.status === 'delivered' ? (
                        <span className="msg-receipt" role="img" aria-label={t('msgThread.deliveredAt', { time: formatTime(receipt.time) })}>
                          <CheckCheck size={13} aria-hidden />
                        </span>
                      ) : receipt.status === 'sending' ? (
                        <span className="msg-receipt">{t('msgThread.sending')}</span>
                      ) : (
                        <span className="msg-receipt" role="img" aria-label={t('msgThread.sent')}>
                          <Check size={13} aria-hidden />
                        </span>
                      )
                    )}
                    {!msg._pending && !msg._failed && (
                      <button
                        type="button"
                        className="messages-bubble-menu-btn"
                        aria-label={t('messages.shell.messageActionsAria')}
                        aria-haspopup="menu"
                        aria-expanded={ctxMenu?.id === msg.id}
                        onClick={(event) => {
                          const rect = event.currentTarget.getBoundingClientRect();
                          openMessageMenu(msg.id, rect.left, rect.bottom);
                        }}
                        data-track-private
                      >
                        <MoreHorizontal size={15} aria-hidden />
                      </button>
                    )}
                    {ctxMenu?.id === msg.id && (
                      <MessageContextMenu
                        anchor={{ x: ctxMenu.x, y: ctxMenu.y }}
                        touchOpened={Boolean(ctxMenu.touch)}
                        onClose={() => setCtxMenu(null)}
                        onCopy={async () => {
                          try {
                            await navigator.clipboard.writeText(statusCopyText || parsed.text || msg.content || '');
                            toast.success(t('messages.copied'));
                          } catch {
                            toast.error(t('messages.copyFailed'));
                          }
                        }}
                        onEdit={() => handleEditMessage(msg.id)}
                        onDelete={() => handleDeleteMessage(msg.id)}
                        onReport={() => { closeThreadOverlays(); setReportMessage({ id: msg.id, preview: statusCopyText || parsed.text || msg.content || '' }); }}
                        onBlock={handleBlockUser}
                        onUnblock={handleUnblockUser}
                        onReply={() => handleReplyTo(msg)}
                        onToggleStar={() => handleToggleStar(msg)}
                        onViewHistory={() => handleViewHistory(msg.id)}
                        isBlockedByMe={blockedByMe}
                        isStarred={isStarred(msg)}
                        canEdit={isMe && !isBusinessConversation}
                        canDelete={isMe && !isBusinessConversation}
                        canModerate={!isBusinessConversation && !isMe && Boolean(otherUserId)}
                        canReply={!isBusinessConversation && !msg._pending && !msg._failed}
                        canStar={!isBusinessConversation && !msg._pending && !msg._failed}
                        showHistory={Boolean(msg.edited_at) && !isBusinessConversation}
                        readAloudId={msg.id}
                        readAloudText={statusCopyText || parsed.text || msg.content || ''}
                        readAloudLang={translateTarget}
                      />
                    )}
                  </div>
                </>
              )}
              {historyFor === msg.id && (
                <div className="msg-edit-history" role="region" aria-label={t('msgThread.editHistoryTitle')}>
                  <h3>{t('msgThread.editHistoryTitle')}</h3>
                  {historyLoading ? (
                    <p>{t('msgThread.loading')}</p>
                  ) : historyError ? (
                    <p className="msg-inline-alert" role="alert">{t('msgThread.failedToLoadHistory')}</p>
                  ) : historyData?.history?.length ? (
                    <ul>
                      {historyData.history.map((entry, entryIndex) => (
                        <li key={entryIndex}>
                          <span>{entry.previous_content}</span>
                          <span className="msg-edit-history-time">{formatTime(entry.edited_at)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>{t('msgThread.editHistoryEmpty')}</p>
                  )}
                </div>
              )}
              </div>
            );
            // D-1633: a status message with a follow-up or a booking card
            // keeps its bubble (follow-up text / card only); the event line
            // renders above it.
            if (!statusEvent) return bubble;
            return (
              <Fragment key={msg.id}>
                <div id={messageDomId(msg.id)} className="msg-system-event" role="status">
                  <span>{statusEvent.eventText}</span>
                </div>
                {bubble}
              </Fragment>
            );
          });
        })}
        {otherTyping && (
          <div className="messages-bubble-wrap theirs" aria-live="polite">
            <div className="messages-typing" aria-label={t('messages.typing')}>
              <span /><span /><span />
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {reportMessage ? (
        <ReportMessageModal
          conversationId={conversationId}
          messageId={reportMessage.id}
          messagePreview={reportMessage.preview}
          onClose={() => setReportMessage(null)}
          onSuccess={() => setReportMessage(null)}
        />
      ) : null}

      {showTrustPanel && !isBusinessConversation ? (
        <MsgTrustPanel
          open={showTrustPanel}
          onClose={() => setShowTrustPanel(false)}
          conversationId={conversationId}
          trust={trust}
          onTrustChange={() => { refreshTrust(); fetchMessages?.(); }}
        />
      ) : null}

      {!stickToBottom && (
        <button type="button" className="messages-jump-latest" onClick={() => scrollToLatest(reducedMotion ? 'auto' : 'smooth')} data-track="ui.5e3226263f.14">
          <ChevronDown size={16} aria-hidden />
          {t('messages.jumpToLatest')}
        </button>
      )}

      
      {showQuoteSchedule && (schedulingQuote || proposingBookingId || reschedulingBooking) && (
        <div className="messages-quote-schedule-wrap" style={{ padding: '0.5rem 0.75rem' }}>
          <MessengerAvailabilityPicker
            helperId={helperId}
            businessId={businessId}
            open={showQuoteSchedule}
            onClose={() => { setShowQuoteSchedule(false); setSchedulingQuote(null); setProposingBookingId(null); setReschedulingBooking(null); }}
            prefillDate={reschedulingBooking?.requested_date || null}
            prefillStart={reschedulingBooking?.requested_start_time || null}
            prefillEnd={reschedulingBooking?.requested_end_time || null}
            onSelectSlot={async (slot) => {
              try {
                // Slice E (item 49): reschedule proposes the new slot through
                // the existing booking reschedule endpoint.
                if (reschedulingBooking) {
                  await api.post(`/bookings/${reschedulingBooking.id}/reschedule`, {
                    proposed_date: slot.date,
                    proposed_start_time: slot.start.length === 5 ? `${slot.start}:00` : slot.start,
                    proposed_end_time: slot.end.length === 5 ? `${slot.end}:00` : slot.end,
                  });
                  toast.success(t('msgMoney.booking.rescheduleProposed'));
                  fetchMessages?.();
                } else if (proposingBookingId) {
                  const payload = buildProposeBookingPayload(slot);
                  await api.post(`/chat/booking-requests/${proposingBookingId}/propose`, payload || {
                    requestedDate: slot.date,
                    requestedStartTime: slot.start.length === 5 ? `${slot.start}:00` : slot.start,
                    requestedEndTime: slot.end.length === 5 ? `${slot.end}:00` : slot.end,
                    startIso: slot.startIso,
                    endIso: slot.endIso,
                    timezone: slot.timezone,
                  });
                  try {
                    window.dispatchEvent(new CustomEvent('oxs:booking-chat-updated', {
                      detail: { bookingId: proposingBookingId },
                    }));
                  } catch { /* ignore */ }
                  toast.success(t('helperProfile.messenger.slotBookingToast'));
                  fetchMessages?.();
                } else if (schedulingQuote?.kind && schedulingQuote?.id) {
                  const clientRequestId = pendingBookingRequestIdRef.current || createMessageRequestId();
                  pendingBookingRequestIdRef.current = clientRequestId;
                  const { data } = await api.post(`/chat/quotes/${schedulingQuote.kind}/${schedulingQuote.id}/schedule`, {
                    helperId,
                    businessId,
                    serviceId: slot.serviceId,
                    serviceName: slot.serviceName,
                    requestedDate: slot.date,
                    requestedStartTime: slot.start.length === 5 ? `${slot.start}:00` : slot.start,
                    requestedEndTime: slot.end.length === 5 ? `${slot.end}:00` : slot.end,
                    startIso: slot.startIso,
                    endIso: slot.endIso,
                    timezone: slot.timezone,
                    clientRequestId,
                  });
                  pendingBookingRequestIdRef.current = null;
                  toast.success(t('helperProfile.messenger.slotBookingToast'));
                  // D-1637: tell the mounted QuoteCard a booking now exists
                  // for this quote (thread messages are keyed by id, so the
                  // card does not remount on fetchMessages). It reloads the
                  // quote, picks up booking_request_id, and flips Schedule
                  // to Reschedule.
                  try {
                    window.dispatchEvent(new CustomEvent('oxs:booking-chat-updated', {
                      detail: {
                        bookingId: data?.booking?.id || data?.bookingId || null,
                        quoteId: schedulingQuote.id,
                        quoteKind: schedulingQuote.kind,
                        booking: data?.booking || null,
                      },
                    }));
                  } catch { /* ignore */ }
                  fetchMessages?.();
                } else {
                  // Inbox Schedule with no quote: create durable booking_request + card marker
                  const tz = slot.timezone || resolveClientTimezone();
                  const textMsg = buildSlotRequestMessage({
                    date: slot.date,
                    start: slot.start,
                    end: slot.end,
                    providerName: otherName || '',
                    locale: localStorage.getItem('oxs:language') || 'en',
                    t,
                    serviceId: slot.serviceId,
                    serviceName: slot.serviceName,
                    timezone: tz,
                  });
                  const body = buildInboxScheduleBookingBody({
                    conversationId: artifactConversationId,
                    helperId,
                    businessId,
                    serviceId: slot.serviceId,
                    serviceName: slot.serviceName || otherName || 'Service request',
                    date: slot.date,
                    start: slot.start,
                    end: slot.end,
                    startIso: slot.startIso,
                    endIso: slot.endIso,
                    timezone: tz,
                    description: textMsg || null,
                    source: 'messenger_inbox_schedule',
                  });
                  if (!body) {
                    toast.error(t('helperProfile.messenger.slotBookingFailed'));
                    return;
                  }
                  const clientRequestId = pendingBookingRequestIdRef.current || createMessageRequestId();
                  pendingBookingRequestIdRef.current = clientRequestId;
                  body.clientRequestId = clientRequestId;
                  const { data } = await api.post('/chat/booking-requests', body);
                  pendingBookingRequestIdRef.current = null;
                  toast.success(t('helperProfile.messenger.slotBookingToast'));
                  try {
                    window.dispatchEvent(new CustomEvent('oxs:booking-chat-updated', {
                      detail: { bookingId: data?.booking?.id || data?.bookingId },
                    }));
                  } catch { /* ignore */ }
                  fetchMessages?.();
                }
                setShowQuoteSchedule(false);
                setSchedulingQuote(null);
                setProposingBookingId(null);
                setReschedulingBooking(null);
              } catch (err) {
                console.error('schedule/propose failed', err?.response?.status);
                const code = err?.response?.data?.code;
                const agreements = err?.response?.data?.agreements;
                if (code === 'agreement_required') {
                  const title = agreements?.[0]?.title;
                  toast.error(
                    title
                      ? t('helperProfile.messenger.agreementRequiredScheduleNamed', {
                          title,
                          defaultValue: `Accept "{{title}}" before scheduling.`,
                        })
                      : t('helperProfile.messenger.agreementRequiredSchedule', {
                          defaultValue: 'Accept the required agreement before scheduling.',
                        }),
                  );
                } else if (code === 'conflict') {
                  toast.error(t('helperProfile.messenger.slotBookingConflict'));
                } else if (code === 'BOOKING_DISABLED' || code === 'booking_disabled') {
                  toast.error(t('helperProfile.messenger.slotBookingDisabled'));
                } else {
                  toast.error(t('helperProfile.messenger.slotBookingFailed'));
                }
              }
            }}
          />
        </div>
      )}
      {showQuoteShare && (
        <QuoteSharePanel
          open={showQuoteShare}
          onClose={() => setShowQuoteShare(false)}
          kind={businessId ? 'business' : 'helper'}
          businessId={businessId}
          conversationId={artifactConversationId}
          onShared={reconcileShare}
        />
      )}
      {showPartsList && (
        <PartsListPanel
          open={showPartsList}
          onClose={() => setShowPartsList(false)}
          conversationId={artifactConversationId}
          jobId={jobId}
          onShared={() => setShowPartsList(false)}
        />
      )}
      {showPopShare && (
        <PopSharePanel
          open={showPopShare}
          onClose={() => setShowPopShare(false)}
          conversationId={artifactConversationId}
          businessId={businessId}
          onShared={reconcileShare}
        />
      )}
      {showAgreementShare && (
        <AgreementSharePanel
          open={showAgreementShare}
          onClose={() => setShowAgreementShare(false)}
          conversationId={artifactConversationId}
          businessId={businessId}
          onShared={reconcileShare}
        />
      )}
      {showCreditRefund && (
        <CreditRefundPanel
          open={showCreditRefund}
          onClose={() => { setShowCreditRefund(false); setRefundTarget(null); }}
          conversationId={artifactConversationId}
          paymentRequestId={refundTarget?.paymentRequestId || null}
          popId={refundTarget?.popId || null}
          creditTxnId={refundTarget?.creditTxnId || null}
          maxAmountCents={refundTarget?.amountCents || null}
          currency={refundTarget?.currency || 'USD'}
          onRefunded={() => {
            refundTarget?.reload?.();
            fetchMessages({ markRead: false });
            money.refresh?.();
            setShowCreditRefund(false);
            setRefundTarget(null);
          }}
        />
      )}
      {showPaymentRequestShare && (
        <PaymentRequestSharePanel
          open={showPaymentRequestShare}
          onClose={() => setShowPaymentRequestShare(false)}
          conversationId={artifactConversationId}
          businessId={businessId}
          onShared={reconcileShare}
        />
      )}
      {/* D-1635: header Pay modal. Same PayWithCreditModal and server pay
          path the QuoteCard uses; onPaid refreshes money-context so the
          header Pay disappears once the balance is settled. */}
      {headerPay && showHeaderPay ? (
        <PayWithCreditModal
          open={showHeaderPay}
          onClose={() => setShowHeaderPay(false)}
          conversationId={artifactConversationId}
          amountCents={headerPay.amountCents}
          currency={headerPay.quote.currency}
          quoteKind={headerPay.quote.kind}
          quoteId={headerPay.quote.id}
          payeeBusinessId={businessId}
          payeeHelperId={helperId}
          isAuthenticated
          onPaid={() => { setShowHeaderPay(false); money.refresh?.(); }}
        />
      ) : null}
      {outboxBlocked && (
        <div className="messages-inline-alert" role="alert" data-track-private>
          <p>{t('messages.sendFailedRetry')}</p>
          <p>{outboxBlocked.content || t('messages.failed')}</p>
          {!composerDisabled && (
            <button type="button" onClick={() => resolveOutboxBlocked(false)}>{t('common.retry')}</button>
          )}
          <button type="button" onClick={() => resolveOutboxBlocked(true)}>{t('common.delete')}</button>
        </div>
      )}
      {composerDisabled && (
        <div className="messages-inline-alert" role="alert">
          <p>
            {sendBlocked
              ? t('messages.blockedSendText')
              : conversationBlocked
                ? t('messages.conversationBlockedText')
                : paused
                  ? t('msgTrust.pause.pausedNotice')
                  : t('messages.recipientInactiveText')}
          </p>
          {paused ? (
            <button type="button" onClick={handleResumePause} data-track="ui.5e3226263f.19">
              {t('msgTrust.pause.resume')}
            </button>
          ) : null}
        </div>
      )}
      {isArchived || businessReadOnly ? (
        <div className="messages-archived-notice" role="status">
          <p>{businessReadOnly ? t('messages.businessReadOnly') : t('messages.archivedReadOnly')}</p>
          {!businessReadOnly && onRestore ? (
            <button type="button" onClick={onRestore} data-track="ui.5e3226263f.15">
              <RotateCcw size={15} aria-hidden />
              {t('messages.restore')}
            </button>
          ) : null}
        </div>
      ) : (
        <>
          {replyTo && (
            <div className="msg-reply-banner">
              <span className="msg-reply-banner-text">
                {t('msgThread.replyingTo', {
                  name: replyTo.sender_name || t('msgThread.unknownSender'),
                  text: quoteSnippet(parseInlineAttachments(replyTo.content).text || replyTo.content || '', 80),
                })}
              </span>
              <button type="button" onClick={() => setReplyTo(null)} data-track="ui.5e3226263f.30">
                {t('common.cancel')}
              </button>
            </div>
          )}
          {/* Slice J, item 93: visible "Waiting for connection" state. */}
          {(outboxPending > 0 || !isOnline) && (
            <div className="msg-offline-banner" role="status">
              <WifiOff size={16} aria-hidden />
              <span>{t('msgMobile.waitingForConnection')}</span>
              {outboxPending > 0 && (
                <span>
                  {t('msgMobile.queuedMessages', { count: outboxPending })}
                </span>
              )}
              {outboxPending > 0 && isOnline && !outboxBlocked && !composerDisabled && (
                <button type="button" onClick={() => retryOutbox().catch(() => toast.error(t('messages.sendFailedRetry')))} data-track-private>{t('common.retry')}</button>
              )}
            </div>
          )}
          <div className="msg-desktop-composer">
        <ConversationComposer
          inbox={inbox}
          hasBooking={Boolean(customerHero?.booking)}
          ref={composerRef}
          conversationId={conversationId}
          scheduledConversationId={artifactConversationId}
          value={newMessage}
          onChange={handleInputChange}
          onBlur={handleBlur}
          onSend={handleComposerSend}
          sending={sending}
          inputRef={inputRef}
          starters={starters}
          showStarters={messages.length === 0}
          jobActions={jobActions}
          onJobAction={handleJobAction}
          quickReplies={quickReplies}
          placeholder={inbox && otherName ? t('msgShell.inbox.compose', { name: otherName }) : role === 'helper' ? t('messages.typeReply') : t('messages.typeAMessage')}
          disabled={composerDisabled}
          dir={threadDir}
          reducedMotion={reducedMotion}
          enableTemplates={role === 'helper' || Boolean(workspaceBusinessId)}
          uploadAttachment={isBusinessConversation
            ? (id, file, options) => uploadBusinessMessageAttachment(workspaceBusinessId, id, file, options)
            : undefined}
        />
          </div>
          {/* Slice J, item 91: bottom-sheet composer on mobile (CSS picks
              one composer; both bind the same draft). */}
          <MobileComposerSheet
            conversationId={conversationId}
            value={newMessage}
            onChange={handleInputChange}
            onBlur={handleBlur}
            onSend={handleComposerSend}
            sending={sending}
            starters={starters}
            showStarters={messages.length === 0}
            jobActions={jobActions}
            onJobAction={handleJobAction}
            quickReplies={quickReplies}
            placeholder={inbox && otherName ? t('msgShell.inbox.compose', { name: otherName }) : role === 'helper' ? t('messages.typeReply') : t('messages.typeAMessage')}
            disabled={composerDisabled}
            uploadAttachment={isBusinessConversation
              ? (id, file, options) => uploadBusinessMessageAttachment(workspaceBusinessId, id, file, options)
              : undefined}
          />
        </>
      )}

      {aiAvailable && <FinancialAdvisorPanel isOpen={showAdvisor} onClose={() => setShowAdvisor(false)} />}
    </section>
  );
}
