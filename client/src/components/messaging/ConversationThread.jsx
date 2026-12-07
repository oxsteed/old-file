import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Archive, ArrowLeft, Calculator, ChevronDown, Globe, Images, Paperclip, Receipt, RotateCcw, Star } from 'lucide-react';
import { useConversationChat } from '../../hooks/useConversationChat';
import AutoTranslatedMessage from '../AutoTranslatedMessage';
import MessageReactions from '../MessageReactions';
import FinancialAdvisorPanel from '../FinancialAdvisorPanel';
import ConversationComposer from './ConversationComposer';
import { parseInlineAttachments, attachmentLabel, isImageAttachment } from '../../utils/messageAttachments';
import MessageStarView from './MessageStarView';
import ThreadGallery from './ThreadGallery';
import {
  buildThreadBlocks,
  threadDateOptions,
  dayKeyOf,
  receiptForMessage,
  parseMessageHash,
  messageDomId,
  quoteSnippet,
  resolveReplyQuote,
} from './msgThreadHelpers';
import './MsgThread.css';
import QuoteCard from '../helperProfile/chat/QuoteCard';
import QuoteSharePanel from '../helperProfile/chat/QuoteSharePanel';
import PopSharePanel from '../helperProfile/chat/PopSharePanel';
import AgreementSharePanel from '../helperProfile/chat/AgreementSharePanel';
import ProofOfPaymentCard from '../helperProfile/chat/ProofOfPaymentCard';
import AgreementCard from '../helperProfile/chat/AgreementCard';
import PaymentRequestCard from '../helperProfile/chat/PaymentRequestCard';
import BookingRequestCard from '../helperProfile/chat/BookingRequestCard';
import PaymentRequestSharePanel from '../helperProfile/chat/PaymentRequestSharePanel';
import PartsListPanel from './PartsListPanel';
import SharedCartCard from './SharedCartCard.jsx';
import ProviderMessengerToolbar from './ProviderMessengerToolbar';
import MessageBubbleActions from './MessageBubbleActions';
import ReportModal from '../ReportModal';
import ConversationContactDrawer from './ConversationContactDrawer';
import CreditRefundPanel from '../helperProfile/chat/CreditRefundPanel';
import MessengerAvailabilityPicker from '../helperProfile/chat/MessengerAvailabilityPicker';
import { parseQuoteMarker, stripQuoteMarkers } from '../helperProfile/chat/messengerQuotes.js';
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

function MessageAttachments({ attachments }) {
  if (!attachments?.length) return null;
  return (
    <div className="messages-bubble-files">
      {attachments.map((att) => (
        att?.type === 'shared_cart' ? (
          <SharedCartCard key={att.share_token || att.url || 'shared-cart'} att={att} />
        ) : isImageAttachment(att) ? (
          <a key={att.url} href={att.url} target="_blank" rel="noopener noreferrer" data-track="ui.5e3226263f.1">
            <img src={att.url} alt={attachmentLabel(att)} />
          </a>
        ) : (
          <a key={att.url} href={att.url} target="_blank" rel="noopener noreferrer" data-track="ui.5e3226263f.2">
            <Paperclip size={14} aria-hidden />
            {attachmentLabel(att)}
          </a>
        )
      ))}
    </div>
  );
}

export default function ConversationThread({
  conversationId,
  role = 'customer',
  providerMode = role === 'helper',
  onBack,
  onArchive,
  onRestore,
  businessId: workspaceBusinessId = null,
}) {
  const { t, i18n } = useTranslation();
  const isBusinessConversation = Boolean(workspaceBusinessId);
  const [editingId, setEditingId] = useState(null);
  const [editText, setEditText] = useState('');
  const [showAdvisor, setShowAdvisor] = useState(false);
  const [showQuoteShare, setShowQuoteShare] = useState(false);
  const [showPartsList, setShowPartsList] = useState(false);
  const [showPopShare, setShowPopShare] = useState(false);
  const [showAgreementShare, setShowAgreementShare] = useState(false);
  const [showPaymentRequestShare, setShowPaymentRequestShare] = useState(false);
  const [showCreditRefund, setShowCreditRefund] = useState(false);
  const [refundTarget, setRefundTarget] = useState(null);
  const [showContactDrawer, setShowContactDrawer] = useState(false);
  const [showQuoteSchedule, setShowQuoteSchedule] = useState(false);
  const [schedulingQuote, setSchedulingQuote] = useState(null);
  const [proposingBookingId, setProposingBookingId] = useState(null);
  const pendingBookingRequestIdRef = useRef(null);
  const [reportUserOpen, setReportUserOpen] = useState(false);
  const [translateEnabled, setTranslateEnabled] = useState(() => {
    try { return localStorage.getItem('oxs:msg-translate') !== 'off'; } catch { return true; }
  });

  const toggleTranslate = () => {
    setTranslateEnabled((value) => {
      const next = !value;
      try { localStorage.setItem('oxs:msg-translate', next ? 'on' : 'off'); } catch {}
      return next;
    });
  };

  const chat = useConversationChat(conversationId, {
    listenProfileChat: providerMode,
    businessId: workspaceBusinessId,
  });

  const {
    messages, fetchMessages, loadMoreMessages, hasMoreMessages, olderLoading,
    otherName, helperBusiness, jobTitle, otherUserId, jobId, helperId, businessId,
    legacyConversationId, businessConversationType,
    newMessage, loading, loadError, sending, notFound, sendBlocked, counterpartInactive,
    conversationBlocked, resetSendBlocked,
    otherTyping, lastReadAt,
    stickToBottom, messagesEndRef, threadRef, inputRef, isArchived,
    handleInputChange, handleBlur, sendMessage, retryMessage,
    handleThreadScroll, scrollToLatest, user,
  } = chat;

  const artifactConversationId = isBusinessConversation ? legacyConversationId : conversationId;
  const isBusinessCustomerConversation = !isBusinessConversation || businessConversationType === 'customer';
  const canUseProviderTools = providerMode
    && !isArchived
    && isBusinessCustomerConversation
    && Boolean(artifactConversationId);
  const archiveAction = isArchived ? onRestore : onArchive;

  // Dec 1 audit batch (C2, D-1158): block/delete confirms go through the
  // shared destructive-confirm dialog instead of window.confirm.
  const { confirmDestructive, dialog: confirmDialog } = useDestructiveConfirm();

  const handleDeleteMessage = async (messageId) => {
    if (isBusinessConversation) return;
    if (!(await confirmDestructive({ description: t('messages.deleteConfirm') }))) return;
    try {
      await api.delete(`/messages/conversations/${conversationId}/${messageId}`);
    } catch (error) {
      console.error('Failed to delete message:', error);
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
      await api.put(`/messages/conversations/${conversationId}/${messageId}`, {
        content: editText,
      });
      setEditingId(null);
      setEditText('');
    } catch (error) {
      console.error('Failed to edit message:', error);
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

  // Render blocks: date separators, the unread divider, sender groups.
  const threadBlocks = useMemo(
    () => buildThreadBlocks(messages, { viewerId: user?.id, now: new Date() }),
    [messages, user?.id],
  );
  const firstUnreadId = useMemo(
    () => messages.find((item) => item?.is_first_unread)?.id || null,
    [messages],
  );
  const dateOptions = useMemo(() => threadDateOptions(messages), [messages]);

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
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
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
      console.error('Failed to toggle star:', error);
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
      console.error('Failed to load edit history:', error);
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
        if (!cancelled) setBlockedByMe((data?.blockedUsers || []).some((u) => String(u.id) === String(otherUserId)));
      })
      .catch(() => { /* non-fatal: the menu keeps offering Block */ });
    return () => { cancelled = true; };
  }, [otherUserId, isBusinessConversation]);

  const handleBlockUser = async () => {
    if (!otherUserId) return;
    if (!(await confirmDestructive({ description: t('messages.blockConfirm') }))) return;
    try {
      await api.post(`/messages/users/${otherUserId}/block`);
      toast.success(t('messages.userBlocked'));
      setBlockedByMe(true);
    } catch (error) {
      toast.error(error.response?.data?.error || t('messages.blockFailed'));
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
      toast.error(error.response?.data?.error || t('messages.unblockFailed'));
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

  // Context-aware quick replies: booking-related threads get booking actions,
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
        <div className="messages-spinner" />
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

  const composerDisabled = sendBlocked || counterpartInactive || conversationBlocked;

  return (
    <section className="messages-thread" aria-label={t('messages.chatWith', { name: otherName || '...' })}>
      {confirmDialog}
      <header className="messages-thread-head">
        <button type="button" className="messages-back mobile-only" onClick={onBack} data-track="ui.5e3226263f.4">
          <ArrowLeft size={16} aria-hidden />
          {t('common.back')}
        </button>
        <div className="messages-thread-person">
          <div className={`messages-avatar${role === 'helper' ? ' helper' : ''}`}>
            {(otherName || '?').charAt(0).toUpperCase()}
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
            {helperBusiness && (
              <p className="messages-business">
                {role === 'helper' ? t('messages.via', { name: helperBusiness }) : helperBusiness}
              </p>
            )}
            {jobTitle && jobId && (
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
          {archiveAction ? (
            <button
              type="button"
              className="messages-thread-action-icon"
              onClick={archiveAction}
              aria-label={isArchived ? t('messages.restore') : t('messages.archive')}
              title={isArchived ? t('messages.restore') : t('messages.archive')} data-track="ui.5e3226263f.5"
            >
              {isArchived ? <RotateCcw size={16} aria-hidden /> : <Archive size={16} aria-hidden />}
              <span className="messages-thread-action-label">
                {isArchived ? t('messages.restore') : t('messages.archive')}
              </span>
            </button>
          ) : null}
          {/* Provider deal chips live only in ProviderMessengerToolbar (no header duplicate). */}
          {!isBusinessConversation && !canUseProviderTools && !isArchived ? (
            <button
              type="button"
              className="messages-thread-action-icon"
              onClick={() => setShowPopShare(true)}
              aria-label={t('messages.popShare.title')}
              title={t('messages.popShare.title')} data-track="ui.5e3226263f.6"
            >
              <Receipt size={16} aria-hidden />
              <span className="messages-thread-action-label">{t('messages.popShare.button')}</span>
            </button>
          ) : null}
          <button
            type="button"
            className={`messages-thread-action-icon${translateEnabled ? ' on' : ''}`}
            onClick={toggleTranslate}
            aria-pressed={translateEnabled}
            aria-label={translateEnabled ? t('messages.translateOff') : t('messages.translateOn')}
            title={translateEnabled ? t('messages.translateOff') : t('messages.translateOn')} data-track="ui.5e3226263f.7"
          >
            <Globe size={16} aria-hidden />
            <span className="messages-thread-action-label">
              {translateEnabled ? t('messages.translateOff') : t('messages.translateOn')}
            </span>
          </button>
          <button
            type="button"
            className={`messages-thread-action-icon${showAdvisor ? ' on' : ''}`}
            onClick={() => setShowAdvisor((value) => !value)}
            aria-label={t('messages.shell.aiAdvisorAria')}
            title={t('messages.shell.aiAdvisorAria')}
            aria-pressed={showAdvisor} data-track="ui.5e3226263f.8"
          >
            <Calculator size={16} aria-hidden />
            <span className="messages-thread-action-label">{t('messages.shell.aiAdvisorAria')}</span>
          </button>
        </div>
      </header>

      {/* Slice B thread tools: jump-to-date, first-unread, starred, gallery. */}
      <div className="msg-thread-tools">
        <label className="msg-jump-date">
          {t('msgThread.jumpToDate')}
          <select
            value={jumpDate}
            onChange={(event) => handleJumpToDate(event.target.value)}
            aria-label={t('msgThread.jumpToDate')}
          >
            <option value="">{t('msgThread.jumpToDatePlaceholder')}</option>
            {dateOptions.map((option) => (
              <option key={option.dayKey} value={option.dayKey}>{dayLabel(option)}</option>
            ))}
          </select>
        </label>
        {firstUnreadId && (
          <button type="button" className="msg-tool-btn unread" onClick={() => handleJumpToMessage(firstUnreadId)}>
            {t('msgThread.scrollToFirstUnread')}
          </button>
        )}
        {!isBusinessConversation && (
          <>
            <button
              type="button"
              className={`msg-tool-btn${showStarred ? ' on' : ''}`}
              onClick={() => { setShowStarred((value) => !value); setShowGallery(false); }}
              aria-pressed={showStarred}
            >
              <Star size={14} aria-hidden />
              {t('msgThread.starred')}
            </button>
            <button
              type="button"
              className={`msg-tool-btn${showGallery ? ' on' : ''}`}
              onClick={() => { setShowGallery((value) => !value); setShowStarred(false); }}
              aria-pressed={showGallery}
            >
              <Images size={14} aria-hidden />
              {t('msgThread.gallery')}
            </button>
          </>
        )}
      </div>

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
      )}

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

      {canUseProviderTools ? (
        <ProviderMessengerToolbar
          onQuote={() => setShowQuoteShare(true)}
          onPartsList={() => setShowPartsList(true)}
          onPaymentRequest={() => setShowPaymentRequestShare(true)}
          onAgreement={() => setShowAgreementShare(true)}
          onPop={() => setShowPopShare(true)}
          onSchedule={() => { setProposingBookingId(null); setSchedulingQuote(schedulingQuote || { kind: businessId ? 'business' : 'helper', id: null }); setShowQuoteSchedule(true); }}
          onRefund={() => setShowCreditRefund(true)}
          onContact={() => setShowContactDrawer(true)}
          showRefund={Boolean(refundTarget)}
        />
      ) : null}


      <div
        ref={threadRef}
        className="messages-thread-scroll"
        onScroll={handleThreadScroll}
      >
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
            const isLastInGroup = index === block.messages.length - 1;
            return (
              <div
                key={msg.id}
                id={messageDomId(msg.id)}
                className={`messages-bubble-wrap ${isMe ? 'mine' : 'theirs'}${index === 0 ? ' msg-group-first' : ' msg-group-next'}${highlightId === msg.id ? ' msg-highlight' : ''}`}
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
                      return (
                        <>
                          {quote && (
                            <button
                              type="button"
                              className="msg-reply-quote"
                              onClick={() => handleJumpToMessage(quote.id)}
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
                          {displayText ? (
                            <AutoTranslatedMessage
                              text={displayText}
                              messageId={msg.id}
                              enabled={translateEnabled}
                              incomingOnly
                              isOwnMessage={isMe}
                            />
                          ) : null}
                          {quoteParsed ? (
                            <QuoteCard
                              markerText={msg.content}
                              isProvider={canUseProviderTools}
                              readOnly={isArchived}
                              isAuthenticated
                              guestVerified={false}
                              conversationId={artifactConversationId}
                              payeeBusinessId={businessId}
                              payeeHelperId={helperId}
                              onAccepted={(data) => {
                                const q = data?.quote || data;
                                if (q?.kind && q?.id) {
                                  setSchedulingQuote({ kind: q.kind, id: q.id, token: q.token });
                                  setShowQuoteSchedule(true);
                                }
                              }}
                            />
                          ) : null}
                          {popParsed ? (
                            <ProofOfPaymentCard
                              markerText={msg.content}
                              isProvider={canUseProviderTools}
                              readOnly={isArchived}
                              onRefundRequest={(target) => {
                                setRefundTarget(target);
                                setShowCreditRefund(true);
                              }}
                            />
                          ) : null}
                          {payReqParsed ? (
                            <PaymentRequestCard
                              markerText={msg.content}
                              conversationId={artifactConversationId}
                              isProvider={canUseProviderTools}
                              readOnly={isArchived}
                              isAuthenticated
                              payeeBusinessId={businessId}
                              payeeHelperId={helperId}
                            />
                          ) : null}
                          {agreementParsed ? (
                            <AgreementCard
                              markerText={msg.content}
                              isProvider={canUseProviderTools}
                              readOnly={isArchived}
                              isAuthenticated
                            />
                          ) : null}
                          {bookingReqParsed ? (
                            <BookingRequestCard
                              markerText={msg.content}
                              isProvider={canUseProviderTools}
                              readOnly={isArchived}
                              isAuthenticated
                              conversationId={artifactConversationId}
                              onProposeTime={({ booking }) => {
                                setProposingBookingId(booking?.id || null);
                                setSchedulingQuote(null);
                                setShowQuoteSchedule(true);
                              }}
                            />
                          ) : null}
                        </>
                      );
                    })()}
                    <MessageAttachments attachments={attachments} />
                    {msg.edited_at && (
                      <button type="button" className="messages-edited" onClick={() => handleViewHistory(msg.id)}>
                        {t('messages.edited')}
                      </button>
                    )}
                  </div>
                  {!isBusinessConversation && !msg._pending && !msg._failed && (
                    <MessageReactions
                    conversationId={artifactConversationId}
                      messageId={msg.id}
                      reactions={msg.reactions || []}
                    />
                  )}
                  <div className="messages-bubble-meta">
                    {msg._pending && <span>{t('messages.sending')}</span>}
                    {msg._failed && (
                      <span className="failed">
                        {t('messages.failed')}
                        {!composerDisabled && (
                          <button type="button" onClick={() => retryMessage(msg.id)} data-track="ui.5e3226263f.13">
                            {t('messages.retry')}
                          </button>
                        )}
                      </span>
                    )}
                    {!msg._pending && !msg._failed && isLastInGroup && <span>{formatTime(msg.created_at)}</span>}
                    {isMe && !msg._pending && !msg._failed && receipt && (
                      <span className={`msg-receipt${receipt.status === 'seen' ? ' seen' : ''}`}>
                        {receipt.status === 'seen' && receipt.time
                          ? t('msgThread.seenAt', { time: formatTime(receipt.time) })
                          : receipt.status === 'seen'
                            ? t('msgThread.seen')
                            : receipt.status === 'delivered'
                              ? t('msgThread.deliveredAt', { time: formatTime(receipt.time) })
                              : receipt.status === 'sending'
                                ? t('msgThread.sending')
                                : t('msgThread.sent')}
                      </span>
                    )}
                    <MessageBubbleActions
                      onCopy={() => navigator.clipboard.writeText(parsed.text || msg.content || '')}
                      onEdit={() => handleEditMessage(msg.id)}
                      onDelete={() => handleDeleteMessage(msg.id)}
                      onReport={() => setReportUserOpen(true)}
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
                    />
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

      {reportUserOpen && otherUserId && (
        <ReportModal
          userId={otherUserId}
          userName={otherName || t('messages.user', { defaultValue: 'this user' })}
          conversationId={conversationId}
          onClose={() => setReportUserOpen(false)}
          onSuccess={() => setReportUserOpen(false)}
        />
      )}

      {!stickToBottom && (
        <button type="button" className="messages-jump-latest" onClick={() => scrollToLatest('smooth')} data-track="ui.5e3226263f.14">
          <ChevronDown size={16} aria-hidden />
          {t('messages.jumpToLatest')}
        </button>
      )}

      
      {showQuoteSchedule && (schedulingQuote || proposingBookingId) && (
        <div className="messages-quote-schedule-wrap" style={{ padding: '0.5rem 0.75rem' }}>
          <MessengerAvailabilityPicker
            helperId={helperId}
            businessId={businessId}
            open={showQuoteSchedule}
            onClose={() => { setShowQuoteSchedule(false); setSchedulingQuote(null); setProposingBookingId(null); }}
            onSelectSlot={async (slot) => {
              try {
                if (proposingBookingId) {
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
                  await api.post(`/chat/quotes/${schedulingQuote.kind}/${schedulingQuote.id}/schedule`, {
                    token: schedulingQuote.token,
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
              } catch (err) {
                console.error('schedule/propose failed', err);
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
          onShared={(data) => {
            // Optimistic append if socket lags
            if (data?.message) {
              /* useConversationChat will pick up via socket */
            }
            setShowQuoteShare(false);
          }}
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
          onShared={() => setShowPopShare(false)}
        />
      )}
      {showAgreementShare && (
        <AgreementSharePanel
          open={showAgreementShare}
          onClose={() => setShowAgreementShare(false)}
          conversationId={artifactConversationId}
          businessId={businessId}
          onShared={() => setShowAgreementShare(false)}
        />
      )}
      {showContactDrawer && !isBusinessConversation && (
        <ConversationContactDrawer
          open={showContactDrawer}
          onClose={() => setShowContactDrawer(false)}
          conversationId={artifactConversationId}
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
          onRefunded={() => { setShowCreditRefund(false); setRefundTarget(null); }}
        />
      )}
      {showPaymentRequestShare && (
        <PaymentRequestSharePanel
          open={showPaymentRequestShare}
          onClose={() => setShowPaymentRequestShare(false)}
          conversationId={artifactConversationId}
          businessId={businessId}
          onShared={() => setShowPaymentRequestShare(false)}
        />
      )}
      {composerDisabled && (
        <div className="messages-inline-alert" role="alert">
          <p>
            {sendBlocked
              ? t('messages.blockedSendText')
              : conversationBlocked
                ? t('messages.conversationBlockedText')
                : t('messages.recipientInactiveText')}
          </p>
        </div>
      )}
      {isArchived ? (
        <div className="messages-archived-notice" role="status">
          <p>{t('messages.archivedReadOnly', { defaultValue: 'This conversation is archived. Restore it to continue messaging.' })}</p>
          {onRestore ? (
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
              <button type="button" onClick={() => setReplyTo(null)}>
                {t('common.cancel')}
              </button>
            </div>
          )}
          <ConversationComposer
            conversationId={conversationId}
            value={newMessage}
            onChange={handleInputChange}
            onBlur={handleBlur}
            onSend={handleComposerSend}
            sending={sending}
            inputRef={inputRef}
            starters={starters}
            showStarters={messages.length === 0}
            quickReplies={quickReplies}
            placeholder={role === 'helper' ? t('messages.typeReply') : t('messages.typeAMessage')}
            disabled={composerDisabled}
            uploadAttachment={isBusinessConversation
              ? (id, file) => uploadBusinessMessageAttachment(workspaceBusinessId, id, file)
              : undefined}
          />
        </>
      )}

      <FinancialAdvisorPanel isOpen={showAdvisor} onClose={() => setShowAdvisor(false)} />
    </section>
  );
}
