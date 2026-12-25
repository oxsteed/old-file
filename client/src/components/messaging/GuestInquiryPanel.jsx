import { useMemo, useState, useEffect, useCallback, useRef, Fragment } from 'react';
import SkeletonRows from './SkeletonRows';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Mail, ArrowLeft, Send, Loader2, FileText, Pin, Receipt, ScrollText, ClipboardList, Star } from 'lucide-react';
import QuoteCard from '../helperProfile/chat/QuoteCard';
import QuoteSharePanel from '../helperProfile/chat/QuoteSharePanel';
import PopSharePanel from '../helperProfile/chat/PopSharePanel';
import AgreementSharePanel from '../helperProfile/chat/AgreementSharePanel';
import ProofOfPaymentCard from '../helperProfile/chat/ProofOfPaymentCard';
import PaymentRequestCard from '../helperProfile/chat/PaymentRequestCard';
import AgreementCard from '../helperProfile/chat/AgreementCard';
import ClientIntakeCard from '../helperProfile/chat/ClientIntakeCard.jsx';
import ClientIntakeSharePanel from '../helperProfile/chat/ClientIntakeSharePanel.jsx';
import { parseQuoteMarker, stripQuoteMarkers, resolveQuoteStatusEvent } from '../helperProfile/chat/messengerQuotes.js';
import { parsePopMarker, stripPopMarkers } from '../helperProfile/chat/messengerPop.js';
import { parsePaymentRequestMarker, stripPaymentRequestMarkers } from '../helperProfile/chat/messengerCreditPay.js';
import { parseAgreementMarker, stripAgreementMarkers } from '../helperProfile/chat/messengerAgreements.js';
import { parseBookingRequestMarker, stripBookingRequestMarkers } from '../helperProfile/chat/messengerBookingRequests.js';
import BookingRequestCard from '../helperProfile/chat/BookingRequestCard.jsx';
import {
  appendGuestMessage,
  deriveGuestAsk,
  deriveLatestQuote,
  formatGuestQuoteAmount,
  groupGuestMessagesByDay,
  guestBubbleSide,
  isDisplayableQuote,
  resolveGuestQuoteStatusLabel,
} from './guestThreadHelpers.js';
import { scrollContainerToBottom } from './threadScroll.js';
import './MsgThread.css';
import { parseClientIntakeMarker, parseClientIntakeResponseMarker, stripClientIntakeMarkers } from '../helperProfile/chat/messengerIntakes.js';
import '../helperProfile/chat/MessengerDock.css';
import api from '../../api/axios';
import { createMessageRequestId } from '../../lib/messageRequestId';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../hooks/useSocket';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function notifyMessagesRead(conversationId) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('oxsteed:messages-read', { detail: { conversationId } }));
}

export default function GuestInquiryPanel({ inquiryId, embedded = false, onBack, isPinned = false, onTogglePin = null, isStarred = false, onToggleStar = null }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const params = useParams();
  const { user } = useAuth();
  const { socket } = useSocket();
  const rawId = inquiryId || params.inquiryId;
  const [fetchError, setFetchError] = useState(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [messages, setMessages] = useState([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const pendingMessageIdRef = useRef(null);
  const [sendError, setSendError] = useState('');
  const [showQuoteShare, setShowQuoteShare] = useState(false);
  const [showPopShare, setShowPopShare] = useState(false);
  const [showAgreementShare, setShowAgreementShare] = useState(false);
  const [showIntakeShare, setShowIntakeShare] = useState(false);
  const [followUpIntakeId, setFollowUpIntakeId] = useState(null);
  const bottomRef = useRef(null);
  const composerRef = useRef(null);

  const inquiryUuid = useMemo(() => {
    const raw = String(rawId || '').trim();
    const stripped = raw.replace(/^guest-/i, '');
    return UUID_RE.test(stripped) ? stripped : null;
  }, [rawId]);

  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(Boolean(inquiryUuid));

  useEffect(() => {
    setPayload(null);
    setFetchError(null);
    setLoading(Boolean(inquiryUuid));
    // Wrong-person leak guard: a draft (and every share panel / send error)
    // composed for one guest must never carry into another guest's thread.
    setDraft('');
    setSendError('');
    setMessages([]);
    setShowQuoteShare(false);
    setShowPopShare(false);
    setShowAgreementShare(false);
    setShowIntakeShare(false);
    setFollowUpIntakeId(null);
    pendingMessageIdRef.current = null;
  }, [inquiryUuid]);

  useEffect(() => {
    if (!inquiryUuid) {
      setLoading(false);
      return undefined;
    }
    if (!user) {
      setLoading(false);
      return undefined;
    }
    let cancelled = false;
    (async () => {
      try {
        const { data } = await api.get(`/messages/guest-inquiries/${inquiryUuid}`);
        if (cancelled) return;
        const next = {
          guestName: data.other_user_name,
          guestEmail: data.guest_email,
          message: data.guest_message_full || data.last_message,
          createdAt: data.last_message_at || data.created_at,
        };
        setPayload(next);
        setFetchError(null);
      } catch (e) {
        if (!cancelled) setFetchError(e?.response?.status === 403 ? 'forbidden' : 'error');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [inquiryUuid, user, retryNonce]);

  const loadMessages = useCallback(async () => {
    if (!inquiryUuid || !user) return;
    setLoadingMessages(true);
    try {
      const { data } = await api.get(`/messages/guest-inquiries/${inquiryUuid}/messages`);
      setMessages(Array.isArray(data) ? data : []);
      notifyMessagesRead(`guest-${inquiryUuid}`);
    } catch {
      setMessages([]);
    } finally {
      setLoadingMessages(false);
    }
  }, [inquiryUuid, user]);

  useEffect(() => {
    loadMessages();
  }, [loadMessages]);

  useEffect(() => {
    // Container-scoped: scrollIntoView here dragged the whole page down on
    // every send and uncovered the site footer (live check 2026-12-24).
    scrollContainerToBottom(bottomRef.current, 'smooth');
  }, [messages.length]);

  // Live updates when guest sends (provider socket)
  useEffect(() => {
    if (!socket || !inquiryUuid) return undefined;
    const onPayload = (incoming) => {
      const sid =
        incoming?.guestSessionId ||
        incoming?.guestInquiryId ||
        incoming?.sessionId;
      if (sid != null && String(sid) !== String(inquiryUuid)) return;
      if (!incoming?.guestInquiry && !incoming?.message && !incoming?.messageId) return;
      const content = String(
        incoming?.message?.content ||
          incoming?.message?.message ||
          incoming?.message ||
          incoming?.content ||
          '',
      ).trim();
      if (!content) return;
      const senderType = String(
        incoming?.message?.sender_type ||
          incoming?.senderType ||
          incoming?.sender_type ||
          'guest',
      ).toLowerCase();
      const id = String(
        incoming?.message?.id ||
          incoming?.messageId ||
          `live-${Date.now()}`,
      );
      setMessages((prev) => appendGuestMessage(prev, {
            id,
            sender_type: senderType,
            sender_name: incoming?.senderName || incoming?.message?.sender_name || '',
            message: content,
            content,
            // D-1633: keep the live quote-event meta so the bubble
            // renderer can show a system event line for the label-only
            // socket echo (emitQuoteStatusToThread has no marker).
            quoteStatus: (typeof incoming?.message === 'object' && incoming.message?.quoteStatus)
              || incoming?.quoteStatus
              || undefined,
            quoteKind: (typeof incoming?.message === 'object' && incoming.message?.quoteKind)
              || incoming?.quoteKind
              || undefined,
            quoteId: (typeof incoming?.message === 'object' && incoming.message?.quoteId)
              || incoming?.quoteId
              || undefined,
            created_at: incoming?.message?.created_at || new Date().toISOString(),
      }));
      if (senderType === 'guest' && document.visibilityState === 'visible' && document.hasFocus()) {
        api.post(`/messages/guest-inquiries/${inquiryUuid}/mark-read`)
          .then(() => notifyMessagesRead(`guest-${inquiryUuid}`))
          .catch(() => {});
      }
    };
    socket.on('profile_chat:new_message', onPayload);
    socket.on('guest_chat:message', onPayload);
    return () => {
      socket.off('profile_chat:new_message', onPayload);
      socket.off('guest_chat:message', onPayload);
    };
  }, [socket, inquiryUuid]);

  const guestName = payload?.guestName || '';
  const guestEmail = payload?.guestEmail || '';
  const message = payload?.message || '';
  const createdAt = payload?.createdAt || '';

  const mailto =
    guestEmail && guestName
      ? `mailto:${guestEmail}?subject=${encodeURIComponent(
          `${t('messages.guestInquiryReplySubject')} - OxSteed`
        )}&body=${encodeURIComponent(
          `${t('messages.guestInquiryReplyBody', { name: guestName })}\n\n`
        )}`
      : guestEmail
        ? `mailto:${guestEmail}`
        : '';

  const goBack = () => {
    if (onBack) onBack();
    else navigate('/helper/messages');
  };

  const sendReply = async (event) => {
    event?.preventDefault?.();
    const text = draft.trim();
    if (!text || !inquiryUuid || sending) return;
    const clientMessageId = pendingMessageIdRef.current || createMessageRequestId();
    pendingMessageIdRef.current = clientMessageId;
    setSending(true);
    setSendError('');
    try {
      const { data } = await api.post(`/messages/guest-inquiries/${inquiryUuid}/messages`, {
        message: text,
        clientMessageId,
      });
      setMessages((prev) => appendGuestMessage(prev, data));
      setDraft('');
      pendingMessageIdRef.current = null;
    } catch (err) {
      setSendError(
        t('messages.guestInquirySendError'),
      );
    } finally {
      setSending(false);
    }
  };

  // D-1653: composer quick actions insert text only; nothing sends until
  // the helper presses Send reply. The price-list action inserts a starter
  // line the helper completes: no price-list source is loaded in this panel.
  const insertComposerText = (text) => {
    setDraft((prev) => (prev.trim() ? `${prev.replace(/\s+$/, '')}\n${text}` : text));
    composerRef.current?.focus();
  };

  if (!user) {
    return <p className="messages-thread-note">{t('messages.guestInquirySignIn')}</p>;
  }

  if (loading) {
    return (
      <div className="messages-thread-loading">
        <SkeletonRows count={6} />
      </div>
    );
  }

  const threadMessages =
    messages.length > 0
      ? messages
      : message
        ? [
            {
              id: 'seed',
              sender_type: 'guest',
              sender_name: guestName,
              message,
              created_at: createdAt,
            },
          ]
        : [];

  // D-1650/D-1651: the hero is derived from the thread itself: the latest
  // sent quote (from its marker, never invented) and what the guest asked
  // (first guest message, falling back to the inquiry payload text). A
  // zero-total quote collapses the hero to the plain ask state: no $0.00 row.
  const latestQuote = deriveLatestQuote(threadMessages);
  const displayQuote = isDisplayableQuote(latestQuote) ? latestQuote : null;
  const guestAsk = deriveGuestAsk(threadMessages, message);
  const heroName = guestName || t('messages.guestInquiryBadge');
  const heroTitle = guestAsk.topic
    ? t('messages.guestHeroAskedAbout', { name: heroName, topic: guestAsk.topic })
    : t('messages.guestHeroAsked', { name: heroName });
  const heroQuoteParts = displayQuote
    ? [
        displayQuote.title || t('messages.quoteShare.button'),
        formatGuestQuoteAmount(displayQuote, i18n.language),
        resolveGuestQuoteStatusLabel(displayQuote.status, t),
      ].filter(Boolean)
    : [];

  const formatGuestTime = (value) => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  const formatGuestDay = (dayKey) => {
    const date = new Date(`${dayKey}T12:00:00`);
    if (Number.isNaN(date.getTime())) return dayKey;
    return date.toLocaleDateString(i18n.language, { year: 'numeric', month: 'short', day: 'numeric' });
  };

  return (
    <div className={`messages-guest-panel${embedded ? ' embedded' : ''}`}>
      {!embedded && (
        <button type="button" className="messages-back" onClick={goBack} data-track="ui.ad1a37c5b3.1">
          <ArrowLeft size={16} aria-hidden />
          {t('messages.backToInbox')}
        </button>
      )}

      {!inquiryUuid ? (
        <p className="messages-thread-note">{t('messages.guestInquiryInvalid')}</p>
      ) : fetchError === 'forbidden' ? (
        <p className="messages-thread-note">{t('messages.guestInquiryForbidden')}</p>
      ) : !payload ? (
        <div className="messages-guest-card">
          <h1>{t('messages.guestInquiryUnavailable')}</h1>
          <p>{fetchError === 'error' ? t('messages.loadFailed') : t('messages.guestInquiryUnavailableHint')}</p>
          {fetchError === 'error' && (
            <button type="button" onClick={() => setRetryNonce((value) => value + 1)} data-track="ui.ad1a37c5b3.2">
              {t('messages.retry')}
            </button>
          )}
        </div>
      ) : (
        <div className="messages-guest-card messages-guest-card--live" style={{ position: 'relative' }}>
          <div className="messages-guest-card-head">
            {embedded && onBack && (
              <button type="button" className="messages-back msg-guest-back" onClick={onBack} data-track-private>
                <ArrowLeft size={16} aria-hidden />
                {t('common.back')}
              </button>
            )}
            <div>
              <p className="messages-kicker">{t('messages.guestInquiryBadge')}</p>
              <h1>{guestName}</h1>
              <p>{guestEmail}</p>
              {createdAt && (
                <p className="messages-guest-time">{new Date(createdAt).toLocaleString()}</p>
              )}
              <p className="messages-guest-live-hint">{t('messages.guestInquiryLiveHint')}</p>
            </div>
            <div className="messages-guest-head-actions">
              {/* Same header home as the regular thread (live check
                  2026-12-24): guest threads had no pin/star at all. */}
              {onTogglePin && (
                <button
                  type="button"
                  className={`messages-thread-action-icon${isPinned ? ' on' : ''}`}
                  aria-pressed={isPinned}
                  aria-label={isPinned ? t('msgList.unpin') : t('msgList.pin')}
                  title={isPinned ? t('msgList.unpin') : t('msgList.pin')}
                  onClick={() => onTogglePin()}
                  data-track-private
                >
                  <Pin size={16} aria-hidden fill={isPinned ? 'currentColor' : 'none'} />
                </button>
              )}
              {onToggleStar && (
                <button
                  type="button"
                  className={`messages-thread-action-icon${isStarred ? ' on' : ''}`}
                  aria-pressed={isStarred}
                  aria-label={isStarred ? t('msgShell.unstarConversation') : t('msgShell.starConversation')}
                  title={isStarred ? t('msgShell.unstarConversation') : t('msgShell.starConversation')}
                  onClick={() => onToggleStar()}
                  data-track-private
                >
                  <Star size={16} aria-hidden fill={isStarred ? 'currentColor' : 'none'} />
                </button>
              )}
              {mailto && (
                <a href={mailto} className="messages-guest-mail" data-track="ui.ad1a37c5b3.3">
                  <Mail size={16} aria-hidden />
                  {t('messages.replyByEmail')}
                </a>
              )}
            </div>
          </div>

          <section className="messages-guest-hero" aria-label={heroTitle}>
            <p className="messages-kicker">{t('messages.guestHeroKicker')}</p>
            <h2>{heroTitle}</h2>
            {guestAsk.text ? (
              <p className="messages-guest-hero-ask">&ldquo;{guestAsk.text}&rdquo;</p>
            ) : null}
            {heroQuoteParts.length > 0 ? (
              <p className="messages-guest-hero-quote">{heroQuoteParts.join(' · ')}</p>
            ) : null}
          </section>

          <section className="msg-guest-invite-banner" aria-label={t('msgShell.guestInviteTitle')}>
            <div>
              <strong>{t('msgShell.guestInviteTitle')}</strong>
              <p>{t('msgShell.guestInviteBody', { name: guestName || t('messages.guestInquiryBadge') })}</p>
            </div>
            <button
              type="button"
              onClick={() => insertComposerText(t('msgShell.guestInviteText', {
                url: `${window.location.origin}/join`,
              }))}
              data-track-private
            >
              {t('msgShell.guestInviteAction')}
            </button>
          </section>

          <div className="messages-guest-thread" role="log" aria-live="polite">
            {loadingMessages && threadMessages.length === 0 ? (
              <div className="messages-guest-thread-status">
                <Loader2 size={16} className="animate-spin" aria-hidden />
                {t('messages.guestInquiryLoadingThread')}
              </div>
            ) : null}
            {groupGuestMessagesByDay(threadMessages).map((group) => (
              <Fragment key={group.dayKey || 'undated'}>
                {group.dayKey ? (
                  <div className="msg-date-separator">
                    <span>{formatGuestDay(group.dayKey)}</span>
                  </div>
                ) : null}
                {group.messages.map((m) => {
              const fromGuest = guestBubbleSide(m.sender_type) === 'them';
              const raw = m.message || m.content || '';
              // D-1633: a quote-status message is a system event, never a
              // user bubble. The stored row carries the [quote_status:...]
              // marker; a live echo carries quoteStatus in the meta instead.
              const statusEvent = resolveQuoteStatusEvent(raw, t, m);
              const statusBookingParsed = parseBookingRequestMarker(raw);
              if (statusEvent && !statusEvent.followUp && !statusBookingParsed) {
                return (
                  <div key={m.id} className="msg-system-event" role="status">
                    <span>{statusEvent.eventText}</span>
                  </div>
                );
              }
              // D-1649: the shared bubble markup the signed-in thread uses
              // (.messages-bubble-wrap mine/theirs + .messages-bubble +
              // .messages-bubble-meta). A guest message is "them", a helper
              // reply is "me". The sender name stays visible on guest
              // bubbles: the mockup shows "10:33 AM · home check" under
              // them. There is no read-receipt source for guest threads,
              // so helper bubbles show the time only, never an invented Seen.
              const bubbleTime = formatGuestTime(m.created_at);
              const bubbleMeta = fromGuest
                ? bubbleTime
                  ? `${bubbleTime} · ${guestName || t('messages.guestInquiryBadge')}`
                  : guestName || t('messages.guestInquiryBadge')
                : bubbleTime;
              const bubble = (
                <div
                  key={m.id}
                  className={`messages-bubble-wrap ${fromGuest ? 'theirs' : 'mine'}`}
                >
                  <div className={`messages-bubble ${fromGuest ? 'theirs' : 'mine'}`}>
                  {(() => {
                    const quoteParsed = parseQuoteMarker(raw);
                    const popParsed = parsePopMarker(raw);
                    const agreementParsed = parseAgreementMarker(raw);
                    const intakeParsed = parseClientIntakeMarker(raw);
                    const intakeResponseParsed = parseClientIntakeResponseMarker(raw);
                    const payReqParsed = parsePaymentRequestMarker(raw);
                    let body = raw;
                    if (quoteParsed) body = stripQuoteMarkers(body);
                    if (popParsed) body = stripPopMarkers(body);
                    if (agreementParsed) body = stripAgreementMarkers(body);
                    if (intakeParsed || intakeResponseParsed) body = stripClientIntakeMarkers(body);
                    if (payReqParsed) body = stripPaymentRequestMarkers(body);
                    if (statusBookingParsed) body = stripBookingRequestMarkers(body);
                    if (statusEvent) body = statusEvent.followUp || '';
                    return (
                      <>
                        {body ? <p className="messages-guest-bubble-body">{body}</p> : null}
                        {quoteParsed ? (
                          <QuoteCard markerText={raw} isProvider isAuthenticated guestVerified={false} />
                        ) : null}
                        {popParsed ? (
                          <ProofOfPaymentCard markerText={raw} isProvider />
                        ) : null}
                        {payReqParsed ? (
                          <PaymentRequestCard markerText={raw} isProvider isAuthenticated={false} />
                        ) : null}
                        {agreementParsed ? (
                          <AgreementCard markerText={raw} isProvider isAuthenticated />
                        ) : null}
                        {statusBookingParsed ? (
                          <BookingRequestCard markerText={raw} isProvider isAuthenticated={false} />
                        ) : null}
                        {intakeParsed ? (
                          <>
                            <ClientIntakeCard intake={intakeParsed} isProvider />
                            {intakeParsed.id ? (
                              <button
                                type="button"
                                className="messages-quote-share-btn"
                                onClick={() => { setFollowUpIntakeId(intakeParsed.id); setShowIntakeShare(true); }} data-track="ui.ad1a37c5b3.4"
                              >
                                {t('messages.clientIntake.followUpButton')}
                              </button>
                            ) : null}
                          </>
                        ) : null}
                        {intakeResponseParsed ? (
                          <>
                            <ClientIntakeCard intake={{ ...intakeResponseParsed, status: 'completed' }} isProvider />
                            {intakeResponseParsed.id ? (
                              <button
                                type="button"
                                className="messages-quote-share-btn"
                                onClick={() => { setFollowUpIntakeId(intakeResponseParsed.id); setShowIntakeShare(true); }} data-track="ui.ad1a37c5b3.5"
                              >
                                {t('messages.clientIntake.followUpButton')}
                              </button>
                            ) : null}
                          </>
                        ) : null}
                      </>
                    );
                  })()}
                  </div>
                  {bubbleMeta ? (
                    <div className="messages-bubble-meta">
                      <span>{bubbleMeta}</span>
                    </div>
                  ) : null}
                </div>
              );
              // D-1633: a status message with a follow-up or a booking card
              // keeps its bubble (follow-up text / card only); the event
              // line renders above it.
              if (!statusEvent) return bubble;
              return (
                <Fragment key={m.id}>
                  <div className="msg-system-event" role="status">
                    <span>{statusEvent.eventText}</span>
                  </div>
                  {bubble}
                </Fragment>
              );
                })}
              </Fragment>
            ))}
            <div ref={bottomRef} />
          </div>

          <div className="messages-guest-composer-tools" style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.5rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="messages-quote-share-btn"
              onClick={() => setShowQuoteShare(true)} data-track="ui.ad1a37c5b3.6"
            >
              <FileText size={14} aria-hidden />
              {t('messages.quoteShare.button')}
            </button>
            <button
              type="button"
              className="messages-quote-share-btn"
              onClick={() => setShowPopShare(true)} data-track="ui.ad1a37c5b3.7"
            >
              <Receipt size={14} aria-hidden />
              {t('messages.popShare.button')}
            </button>
            <button
              type="button"
              className="messages-quote-share-btn"
              onClick={() => setShowAgreementShare(true)} data-track="ui.ad1a37c5b3.8"
            >
              <ScrollText size={14} aria-hidden />
              {t('messages.agreementShare.button')}
            </button>
            <button
              type="button"
              className="messages-quote-share-btn"
              onClick={() => setShowIntakeShare(true)} data-track="ui.ad1a37c5b3.9"
            >
              <ClipboardList size={14} aria-hidden />
              {t('messages.clientIntake.button')}
            </button>
          </div>
          {showQuoteShare && (
            <QuoteSharePanel
              open={showQuoteShare}
              onClose={() => setShowQuoteShare(false)}
              kind="helper"
              guestSessionId={inquiryUuid}
              clientName={guestName}
              clientEmail={guestEmail}
              onShared={(data) => {
                if (data?.message) {
                  setMessages((prev) => [...prev, {
                    id: data.message.id || `share-${Date.now()}`,
                    sender_type: 'helper',
                    sender_name: data.message.sender_name || '',
                    message: data.content || data.message.message || data.message.content,
                    content: data.content || data.message.message || data.message.content,
                    created_at: data.message.created_at || new Date().toISOString(),
                  }]);
                }
                setShowQuoteShare(false);
              }}
            />
          )}
          {showPopShare && (
            <PopSharePanel
              open={showPopShare}
              onClose={() => setShowPopShare(false)}
              guestSessionId={inquiryUuid}
              onShared={(data) => {
                if (data?.message) {
                  setMessages((prev) => [...prev, {
                    id: data.message.id || `pop-${Date.now()}`,
                    sender_type: 'helper',
                    sender_name: '',
                    message: data.message.message || data.message.content,
                    content: data.message.message || data.message.content,
                    created_at: data.message.created_at || new Date().toISOString(),
                  }]);
                }
                setShowPopShare(false);
              }}
            />
          )}
          {showAgreementShare && (
            <AgreementSharePanel
              open={showAgreementShare}
              onClose={() => setShowAgreementShare(false)}
              guestSessionId={inquiryUuid}
              onShared={(data) => {
                if (data?.message) {
                  setMessages((prev) => [...prev, {
                    id: data.message.id || `agr-${Date.now()}`,
                    sender_type: 'helper',
                    sender_name: '',
                    message: data.message.message || data.message.content,
                    content: data.message.message || data.message.content,
                    created_at: data.message.created_at || new Date().toISOString(),
                  }]);
                }
                setShowAgreementShare(false);
              }}
            />
          )}
          {showIntakeShare && (
            <ClientIntakeSharePanel
              open={showIntakeShare}
              onClose={() => { setFollowUpIntakeId(null); setShowIntakeShare(false); }}
              guestSessionId={inquiryUuid}
              followUpFor={followUpIntakeId}
              onShared={(data) => {
                if (data?.intake) {
                  const markerPayload = {
                    id: data.intake.id,
                    title: data.intake.title,
                    description: data.intake.description,
                    fields: data.intake.fields,
                    status: data.intake.status,
                  };
                  if (followUpIntakeId) {
                    markerPayload.responses = data.intake.responses || {};
                    markerPayload.followUp = true;
                  }
                  const marker = `[[OXS_CLIENT_INTAKE]]${JSON.stringify(markerPayload)}`;
                  setMessages((prev) => [...prev, {
                    id: data.messageId || `intake-${Date.now()}`,
                    sender_type: 'helper',
                    sender_name: '',
                    message: marker,
                    content: marker,
                    created_at: new Date().toISOString(),
                  }]);
                }
                setFollowUpIntakeId(null);
                setShowIntakeShare(false);
              }}
            />
          )}
          <form className="messages-guest-composer" onSubmit={sendReply} data-track="ui.ad1a37c5b3.10">
            {sendError ? (
              <p className="messages-guest-send-error" role="alert">{sendError}</p>
            ) : null}
            <div className="messages-guest-quick-actions">
              <button
                type="button"
                className="messages-quote-share-btn"
                onClick={() => insertComposerText(t('messages.guestQuickPriceListText'))}
                disabled={sending} data-track="ui.ad1a37c5b3.12"
              >
                {t('messages.guestQuickPriceList')}
              </button>
              <button
                type="button"
                className="messages-quote-share-btn"
                onClick={() => insertComposerText(t('messages.guestQuickAskNeedsText'))}
                disabled={sending} data-track="ui.ad1a37c5b3.13"
              >
                {t('messages.guestQuickAskNeeds')}
              </button>
              <button
                type="button"
                className="messages-quote-share-btn"
                onClick={() => setShowIntakeShare(true)}
                disabled={sending} data-track="ui.ad1a37c5b3.14"
              >
                {t('messages.guestQuickIntakeForm')}
              </button>
            </div>
            <textarea
              ref={composerRef}
              className="messages-guest-composer-input"
              rows={3}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={t('messages.guestInquiryReplyPlaceholder')}
              maxLength={4000}
              disabled={sending}
            />
            <button
              type="submit"
              className="messages-guest-composer-send"
              disabled={sending || !draft.trim()} data-track="ui.ad1a37c5b3.11"
            >
              {sending ? (
                <Loader2 size={16} className="animate-spin" aria-hidden />
              ) : (
                <Send size={16} aria-hidden />
              )}
              {t('messages.guestInquirySendReply')}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
