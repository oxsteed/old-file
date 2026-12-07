import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Archive, ArrowLeft, Calculator, ChevronDown, Globe, Paperclip, Receipt, RotateCcw, Search, Settings } from 'lucide-react';
import { useConversationChat } from '../../hooks/useConversationChat';
import AutoTranslatedMessage from '../AutoTranslatedMessage';
import MessageReactions from '../MessageReactions';
import FinancialAdvisorPanel from '../FinancialAdvisorPanel';
import ConversationComposer from './ConversationComposer';
import ConversationSearch from './ConversationSearch';
import { parseMessageHash } from './msgSearchUtils';
import './MsgSearch.css';
import { parseInlineAttachments, attachmentLabel, isImageAttachment } from '../../utils/messageAttachments';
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
import MessageSettingsPanel from './MessageSettingsPanel';
import MessageAnnouncer from './MessageAnnouncer';
import ReadAloudButton from './ReadAloudButton';
import { altTextForAttachment, resolveThreadRtl, resolveTranslateTarget } from './messageKeyboardNav';
import './MsgRtl.css';
import ReportModal from '../ReportModal';
import BookingTimeline from './BookingTimeline';
import JobChecklistCard from './JobChecklistCard';
import useMoneyContext from './useMoneyContext';
import { formatCents } from '../helperProfile/chat/messengerQuotes.js';
import './MsgMoney.css';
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
            <img src={att.url} alt={altTextForAttachment(att)} />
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
  // Slice I (items 83, 88): display prefs owned by the workspace.
  displayPrefs = null,
  onDisplayPrefsChange,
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
  const [showQuoteSchedule, setShowQuoteSchedule] = useState(false);
  const [schedulingQuote, setSchedulingQuote] = useState(null);
  // Slice E (item 49): booking being rescheduled via the prefilled picker.
  const [reschedulingBooking, setReschedulingBooking] = useState(null);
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
        if (!cancelled && data?.prefs) setTranslatePrefs(data.prefs);
      })
      .catch(() => { /* non-fatal: auto target, per-message translate */ });
    return () => { cancelled = true; };
  }, [conversationId]);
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
    messages, fetchMessages, loadMoreMessages, hasMoreMessages, olderLoading,
    otherName, helperBusiness, jobTitle, otherUserId, jobId, helperId, businessId,
    legacyConversationId, businessConversationType,
    newMessage, loading, loadError, sending, notFound, sendBlocked, counterpartInactive,
    conversationBlocked, resetSendBlocked,
    otherTyping, showSeen, lastSentByMe,
    stickToBottom, messagesEndRef, threadRef, inputRef, isArchived,
    handleInputChange, handleBlur, sendMessage, retryMessage,
    handleThreadScroll, scrollToLatest, user,
  } = chat;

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
    element.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return true;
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
      setShowThreadSearch(true);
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
  const money = useMoneyContext(artifactConversationId);
  const scrollToUnpaidPayment = () => {
    const id = money.data?.unpaidPaymentRequest?.id;
    if (!id) return;
    document.getElementById(`msg-payreq-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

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
    <section className="messages-thread" dir={threadDir} aria-label={t('messages.chatWith', { name: otherName || '...' })}>
      <MessageAnnouncer messages={messages} otherTyping={otherTyping} otherName={otherName} userId={user?.id} />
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
          {/* Slice E (item 43): Pay shortcut for customers with an unpaid
              payment request; jumps to the pending card. */}
          {role !== 'helper' && money.data?.unpaidPaymentRequest ? (
            <button
              type="button"
              className="msg-money-pay-shortcut"
              onClick={scrollToUnpaidPayment}
            >
              {t('msgMoney.pay.shortcut', {
                amount: formatCents(money.data.unpaidPaymentRequest.amountCents, i18n.language || 'en'),
              })}
            </button>
          ) : null}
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
            className={`messages-thread-action-icon${showThreadSearch ? ' on' : ''}`}
            onClick={() => {
              setShowThreadSearch((value) => {
                if (!value) setTimeout(() => threadSearchInputRef.current?.focus(), 0);
                return !value;
              });
            }}
            aria-label={t('msgSearch.inThreadSearch')}
            title={t('msgSearch.inThreadSearch')}
            aria-pressed={showThreadSearch} data-track="ui.5e3226263f.17"
          >
            <Search size={16} aria-hidden />
            <span className="messages-thread-action-label">{t('msgSearch.search')}</span>
          </button>
          <button
            type="button"
            className={`messages-thread-action-icon${showSettings ? ' on' : ''}`}
            onClick={() => setShowSettings((value) => !value)}
            aria-pressed={showSettings}
            aria-label={t('msgA11y.settingsButton')}
            title={t('msgA11y.settingsButton')} data-track="ui.5e3226263f.16"
          >
            <Settings size={16} aria-hidden />
            <span className="messages-thread-action-label">
              {t('msgA11y.settingsButton')}
            </span>
          </button>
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

      {showSettings && (
        <MessageSettingsPanel
          open={showSettings}
          onClose={() => setShowSettings(false)}
          conversationId={conversationId}
          displayPrefs={displayPrefs}
          onDisplayPrefsChange={onDisplayPrefsChange}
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
      {/* Slice E (item 42): booking timeline strip under the thread header. */}
      {money.data?.bookingStage?.stage ? (
        <div className="msg-money-thread-timeline">
          <BookingTimeline stage={money.data.bookingStage.stage} />
        </div>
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

      {canUseProviderTools ? (
        <ProviderMessengerToolbar
          onQuote={() => setShowQuoteShare(true)}
          onPartsList={() => setShowPartsList(true)}
          onPaymentRequest={() => setShowPaymentRequestShare(true)}
          onAgreement={() => setShowAgreementShare(true)}
          onPop={() => setShowPopShare(true)}
          onSchedule={() => { setProposingBookingId(null); setSchedulingQuote(schedulingQuote || { kind: businessId ? 'business' : 'helper', id: null }); setShowQuoteSchedule(true); }}
          onRefund={() => setShowCreditRefund(true)}
          showRefund={Boolean(refundTarget)}
        />
      ) : null}


      <div
        ref={threadRef}
        className="messages-thread-scroll"
        onScroll={handleThreadScroll}
      >
        {/* Slice E (item 47): shared job checklist card, visible to both sides. */}
        {jobId ? (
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
        {messages.map((msg) => {
          const isMe = msg.sender_id === user?.id;
          const isLastFromMe = showSeen && msg.id === lastSentByMe?.id;
          const isEditing = editingId === msg.id;
          const parsed = parseInlineAttachments(msg.content);
          const attachments = [
            ...(Array.isArray(msg.attachments) ? msg.attachments : []),
            ...parsed.attachments,
          ];
          return (
            <div key={msg.id} className={`messages-bubble-wrap ${isMe ? 'mine' : 'theirs'}${msg.id === threadSearchActiveId ? ' msg-search-active' : ''}`}>
              {!isMe && msg.sender_name && (
                <span className="messages-bubble-author">{msg.sender_name}</span>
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
                          {displayText ? (
                            <AutoTranslatedMessage
                              text={displayText}
                              messageId={msg.id}
                              enabled={effectiveTranslateEnabled}
                              incomingOnly={!translatePrefs.translateAll}
                              isOwnMessage={isMe}
                              targetLanguage={translateTarget}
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
                              onReschedule={({ booking }) => {
                                setReschedulingBooking(booking || null);
                                setSchedulingQuote(null);
                                setProposingBookingId(null);
                                setShowQuoteSchedule(true);
                              }}
                            />
                          ) : null}
                        </>
                      );
                    })()}
                    <MessageAttachments attachments={attachments} />
                    {msg.updated_at && msg.updated_at > msg.created_at && (
                      <span className="messages-edited">{t('messages.edited')}</span>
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
                    {!msg._pending && !msg._failed && <span>{formatTime(msg.created_at)}</span>}
                    {isLastFromMe && !msg._pending && !msg._failed && (
                      <span className="seen">{t('messages.seen')}</span>
                    )}
                    <MessageBubbleActions
                      onCopy={() => navigator.clipboard.writeText(parsed.text || msg.content || '')}
                      onEdit={() => handleEditMessage(msg.id)}
                      onDelete={() => handleDeleteMessage(msg.id)}
                      onReport={() => setReportUserOpen(true)}
                      onBlock={handleBlockUser}
                      onUnblock={handleUnblockUser}
                      isBlockedByMe={blockedByMe}
                      canEdit={isMe && !isBusinessConversation}
                      canDelete={isMe && !isBusinessConversation}
                      canModerate={!isBusinessConversation && !isMe && Boolean(otherUserId)}
                    />
                    <ReadAloudButton text={parsed.text || msg.content || ''} lang={translateTarget} />
                  </div>
                </>
              )}
            </div>
          );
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
                setReschedulingBooking(null);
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
        <ConversationComposer
          conversationId={conversationId}
          value={newMessage}
          onChange={handleInputChange}
          onBlur={handleBlur}
          onSend={sendMessage}
          sending={sending}
          inputRef={inputRef}
          starters={starters}
          showStarters={messages.length === 0}
          quickReplies={quickReplies}
          placeholder={role === 'helper' ? t('messages.typeReply') : t('messages.typeAMessage')}
          disabled={composerDisabled}
          dir={threadDir}
          reducedMotion={reducedMotion}
          uploadAttachment={isBusinessConversation
            ? (id, file) => uploadBusinessMessageAttachment(workspaceBusinessId, id, file)
            : undefined}
        />
      )}

      <FinancialAdvisorPanel isOpen={showAdvisor} onClose={() => setShowAdvisor(false)} />
    </section>
  );
}
