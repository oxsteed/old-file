import { isImeComposing } from '../../utils/keyboardInput.js';
import { useMemo, useState, useEffect, useLayoutEffect, useCallback, useRef, Fragment } from 'react';
import SkeletonRows from './SkeletonRows';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Mail, ArrowLeft, Send, Loader2, FileText, Pin, Receipt, ScrollText, ClipboardList, Star, ChevronDown, ChevronUp, MoreHorizontal, Plus, Smile, HelpCircle, Check, Paperclip, X } from 'lucide-react';
import EmojiPicker from './EmojiPicker';
import VoiceRecorder from './VoiceRecorder';
import { voiceNoteFileName } from './msgComposerUtils';
import { MSG_MEDIA_VISUAL_PICKER_ACCEPT, clientAttachmentCheck, uploadErrorLocaleKey } from '../../utils/msgMedia';
import MessageAttachments from './MessageAttachments';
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
import { scrollContainerToBottom, findScrollContainer } from './threadScroll.js';
import './MsgThread.css';
import './MsgComposer.css';
import { parseClientIntakeMarker, parseClientIntakeResponseMarker, stripClientIntakeMarkers } from '../helperProfile/chat/messengerIntakes.js';
import '../helperProfile/chat/MessengerDock.css';
import api from '../../api/axios';
import { uploadGuestInquiryAttachment } from '../../api/chat';
import { toStoredAttachment } from '../../utils/messageAttachments';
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
  const [messagesLoadError, setMessagesLoadError] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const pendingMessageIdRef = useRef(null);
  const [sendError, setSendError] = useState('');
  const [pendingAttachment, setPendingAttachment] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [showQuoteShare, setShowQuoteShare] = useState(false);
  const [showPopShare, setShowPopShare] = useState(false);
  const [showAgreementShare, setShowAgreementShare] = useState(false);
  const [showIntakeShare, setShowIntakeShare] = useState(false);
  const [followUpIntakeId, setFollowUpIntakeId] = useState(null);
  // The guest header block (name, date, live hint, hero) is reference
  // material over the thread: it collapses to a slim Guest · email bar
  // and stays that way per device (Emile, 2026-12-25).
  const [headerCollapsed, setHeaderCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem('oxs:msg-guest-header-collapsed') === '1';
    } catch {
      return false;
    }
  });
  const toggleHeaderCollapsed = () => {
    setHeaderCollapsed((value) => {
      const next = !value;
      try {
        window.localStorage.setItem('oxs:msg-guest-header-collapsed', next ? '1' : '0');
      } catch {
        // Storage unavailable: the toggle still works for the session.
      }
      return next;
    });
  };
  const [menuOpen, setMenuOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const bottomRef = useRef(null);
  const composerRef = useRef(null);
  const imageInputRef = useRef(null);

  const autoResizeGuestComposer = useCallback((el) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, []);

  const inquiryUuid = useMemo(() => {
    const raw = String(rawId || '').trim();
    const stripped = raw.replace(/^guest-/i, '');
    return UUID_RE.test(stripped) ? stripped : null;
  }, [rawId]);

  const uploadScope = JSON.stringify([user?.id, inquiryUuid]);
  const uploadScopeRef = useRef(uploadScope);
  uploadScopeRef.current = uploadScope;
  const uploadControllerRef = useRef(null);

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
    setPendingAttachment(null);
    setUploading(false);
    setMessages([]);
    setShowQuoteShare(false);
    setShowPopShare(false);
    setShowAgreementShare(false);
    setShowIntakeShare(false);
    setFollowUpIntakeId(null);
    setMenuOpen(false);
    setToolsOpen(false);
    setEmojiOpen(false);
    pendingMessageIdRef.current = null;
    return () => {
      uploadControllerRef.current?.abort();
      uploadControllerRef.current = null;
    };
  }, [inquiryUuid, uploadScope]);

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
          businessId: data.business_id,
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

  const [hasOlderGuestMessages,setHasOlderGuestMessages] = useState(false);
  const [loadingOlderGuestMessages,setLoadingOlderGuestMessages] = useState(false);
  const loadOlderGuestRef=useRef(false);
  const olderScrollRef=useRef(null);
  const mergeHistory=(prev,data)=>data.reduce((items,row)=>appendGuestMessage(items,row),prev).sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at) || String(a.id).localeCompare(String(b.id),undefined,{numeric:true}));
  const sendReplyLock=useRef(false);
  const loadMessages = useCallback(async () => {
    if (!inquiryUuid || !user) return;
    setLoadingMessages(true);
    setMessagesLoadError(false);
    try {
      const { data } = await api.get(`/messages/guest-inquiries/${inquiryUuid}/messages`,{params:{markRead:false}});
      if (!Array.isArray(data)) throw new Error('history_unconfirmed');
      setMessages(prev => mergeHistory(prev,data));
      setHasOlderGuestMessages(data.length === 500);
      const through=data.filter(row=>row.sender_type==='guest' && /^\d+$/.test(String(row.id))).reduce((max,row)=>BigInt(row.id)>BigInt(max)?String(row.id):max,'0');
      if(through!=='0' && document.visibilityState==='visible' && document.hasFocus()){
        await api.post(`/messages/guest-inquiries/${inquiryUuid}/mark-read`,{throughId:through});
        notifyMessagesRead(`guest-${inquiryUuid}`);
      }
    } catch {
      setMessagesLoadError(true);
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
    const previous=olderScrollRef.current;
    if(previous){olderScrollRef.current=null;previous.node.scrollTop=previous.top+previous.node.scrollHeight-previous.height;return;}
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
      if (!sid || String(sid) !== String(inquiryUuid) || incoming?.conversationId) return;
      if (incoming.message?.session_id && String(incoming.message.session_id) !== String(sid)) return;
      if (!incoming?.guestInquiry && !incoming?.message && !incoming?.messageId) return;
      const content = String(
        incoming?.message?.content ||
          incoming?.message?.message ||
          (typeof incoming?.message === 'string' ? incoming.message : '') ||
          incoming?.content ||
          '',
      ).trim();
      const attachments = incoming?.message?.attachments || incoming?.attachments || [];
      if (!content && (!Array.isArray(attachments) || attachments.length === 0)) return;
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
        attachments,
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
      if (senderType === 'guest' && /^\d+$/.test(id) && document.visibilityState === 'visible' && document.hasFocus()) {
        api.post(`/messages/guest-inquiries/${inquiryUuid}/mark-read`,{throughId:id})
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

  useLayoutEffect(() => {
    autoResizeGuestComposer(composerRef.current);
  }, [autoResizeGuestComposer, guestName, draft]);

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

  const reconcileShare = (data) => {
    const content = data.content || data.message.message || data.message.content;
    if (!content) return void loadMessages();
    setMessages(prev => appendGuestMessage(prev, {
      ...data.message, sender_type: 'helper', message: content, content,
    }));
  };

  const loadOlderGuestMessages = async () => {
    const oldest=messages.find(row=>/^\d+$/.test(String(row.id)));
    if (!oldest || loadOlderGuestRef.current) return;
    loadOlderGuestRef.current=true;setLoadingOlderGuestMessages(true);
    try {
      const {data}=await api.get(`/messages/guest-inquiries/${inquiryUuid}/messages`,{params:{before:oldest.id,limit:500,markRead:false}});
      if (!Array.isArray(data)) throw new Error('history_unconfirmed');
      const node=findScrollContainer(bottomRef.current);
      if(node && data.length)olderScrollRef.current={node,top:node.scrollTop,height:node.scrollHeight};
      setMessages(prev=>mergeHistory(prev,data));
      setHasOlderGuestMessages(data.length===500);
    } catch {setMessagesLoadError(true);} finally {loadOlderGuestRef.current=false;setLoadingOlderGuestMessages(false);}
  };
  const sendReply = async (event) => {
    event?.preventDefault?.();
    const text = draft.trim();
    if ((!text && !pendingAttachment) || !inquiryUuid || sending || uploading || sendReplyLock.current) return;
    sendReplyLock.current=true;
    const clientMessageId = pendingMessageIdRef.current || createMessageRequestId();
    pendingMessageIdRef.current = clientMessageId;
    setSending(true);
    setSendError('');
    try {
      const { data } = await api.post(`/messages/guest-inquiries/${inquiryUuid}/messages`, {
        message: text,
        clientMessageId,
        attachments: pendingAttachment ? [pendingAttachment] : [],
      });
      if(data?.id==null)throw Error("reply_not_confirmed");
      setMessages((prev) => appendGuestMessage(prev, data));
      setDraft(current=>current.trim()===text?'':current);
      setPendingAttachment(current=>current===pendingAttachment?null:current);
      pendingMessageIdRef.current = null;
    } catch (err) {
      if (err?.response?.data?.code==='idempotency_conflict') {pendingMessageIdRef.current=null;void loadMessages();}
      setSendError(
        t(err?.response?.data?.code === 'idempotency_conflict' ? 'messages.retrySavedConflict' : 'messages.guestInquirySendError'),
      );
    } finally {
      sendReplyLock.current=false;
      setSending(false);
    }
  };

  const uploadGuestAttachment = async (file, { signal } = {}) => {
    if (!file || !inquiryUuid || signal?.aborted || uploadControllerRef.current) return false;
    const requestedScope = uploadScope;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    uploadControllerRef.current = controller;
    setUploading(true);
    setSendError('');
    try {
      const meta = await uploadGuestInquiryAttachment(inquiryUuid, file, { signal: controller.signal });
      if (uploadScopeRef.current !== requestedScope || controller.signal.aborted) return false;
      if (!toStoredAttachment(meta)) throw new Error('guest_upload_not_confirmed');
      setPendingAttachment(meta);
      return true;
    } catch {
      if (uploadScopeRef.current === requestedScope && !controller.signal.aborted) {
        setSendError(t('messages.attachUploadFailed'));
      }
      return false;
    } finally {
      signal?.removeEventListener('abort', abort);
      if (uploadControllerRef.current === controller) {
        uploadControllerRef.current = null;
        setUploading(false);
      }
    }
  };

  const handleImageChange = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if(!file)return;
    const check=clientAttachmentCheck(file);
    if(!check.ok){setSendError(t(uploadErrorLocaleKey(check)));return;}
    void uploadGuestAttachment(file);
  };

  const handleVoiceAttach = (blob, _duration, { signal, mimeType = 'video/webm', extension = 'webm' } = {}) => {
    const file = new File([blob], voiceNoteFileName(extension), { type: mimeType });
    return uploadGuestAttachment(file, { signal });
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
  // The slim info bar under the thread header (Emile's reference
  // picture, 2026-12-25): an accepted quote reads as the active job.
  const infoBarJob = displayQuote
    ? displayQuote.status === 'accepted'
      ? `${t('messages.guestActiveJob')}: ${displayQuote.title || t('messages.quoteShare.button')} (${formatGuestQuoteAmount(displayQuote, i18n.language)})`
      : heroQuoteParts.join(' · ')
    : '';

  const formatGuestTime = (value) => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  const formatGuestDay = (dayKey) => {
    const date = new Date(`${dayKey}T12:00:00`);
    if (Number.isNaN(date.getTime())) return dayKey;
    return date.toLocaleDateString(i18n.language, { year: 'numeric', month: 'long', day: 'numeric' });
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
          {/* Thread header and info bar follow Emile's reference
              picture (2026-12-25): avatar + name + Guest · Live in-app,
              an Email action, pin/star in the overflow menu, then one
              slim bar (email · job · Show/Hide guest info & actions)
              that collapses every piece of reference material. The
              picture's Call button is omitted: a guest thread has no
              call path, and a dead control is a defect. */}
          <header className="messages-guest-thread-head">
            {embedded && onBack && (
              <button type="button" className="messages-back msg-guest-back" onClick={onBack} data-track-private>
                <ArrowLeft size={16} aria-hidden />
                {t('common.back')}
              </button>
            )}
            <span className="messages-guest-avatar" aria-hidden>
              {(guestName || '?').trim().charAt(0).toUpperCase()}
              <span className="messages-guest-presence" />
            </span>
            <div className="messages-guest-head-main">
              <h1>{guestName}</h1>
              <p>{t('messages.guestLiveInApp')}</p>
            </div>
            <div className="messages-guest-head-actions">
              {mailto && (
                <a href={mailto} className="messages-guest-action-btn" data-track="ui.ad1a37c5b3.3">
                  <Mail size={16} aria-hidden />
                  {t('messages.guestEmailButton')}
                </a>
              )}
              {(onTogglePin || onToggleStar) && (
                <div className="messages-guest-overflow">
                  <button
                    type="button"
                    className="messages-guest-action-btn messages-guest-action-btn--icon"
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    aria-label={t('messages.guestMoreActions')}
                    title={t('messages.guestMoreActions')}
                    onClick={() => setMenuOpen((value) => !value)}
                    data-track-private
                  >
                    <MoreHorizontal size={18} aria-hidden />
                  </button>
                  {menuOpen && (
                    <div className="messages-guest-menu" role="menu">
                      {onTogglePin && (
                        <button
                          type="button"
                          role="menuitem"
                          aria-pressed={isPinned}
                          onClick={() => { setMenuOpen(false); onTogglePin(); }}
                          data-track-private
                        >
                          <Pin size={15} aria-hidden fill={isPinned ? 'currentColor' : 'none'} />
                          {isPinned ? t('msgList.unpin') : t('msgList.pin')}
                        </button>
                      )}
                      {onToggleStar && (
                        <button
                          type="button"
                          role="menuitem"
                          aria-pressed={isStarred}
                          onClick={() => { setMenuOpen(false); onToggleStar(); }}
                          data-track-private
                        >
                          <Star size={15} aria-hidden fill={isStarred ? 'currentColor' : 'none'} />
                          {isStarred ? t('msgShell.unstarConversation') : t('msgShell.starConversation')}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </header>

          <button
            type="button"
            className="messages-guest-infobar"
            aria-expanded={!headerCollapsed}
            onClick={toggleHeaderCollapsed}
            data-track-private
          >
            <Mail size={14} aria-hidden />
            <strong>{guestEmail}</strong>
            {infoBarJob && (
              <>
                <span aria-hidden>·</span>
                <span className="messages-guest-infobar-job">{infoBarJob}</span>
              </>
            )}
            <span aria-hidden>·</span>
            {headerCollapsed ? <ChevronDown size={15} aria-hidden /> : <ChevronUp size={15} aria-hidden />}
            <span className="messages-guest-infobar-label">
              {headerCollapsed ? t('messages.guestShowInfo') : t('messages.guestHideInfo')}
            </span>
          </button>

          {!headerCollapsed && (
            <div className="messages-guest-info">
              {createdAt && (
                <p className="messages-guest-time">{new Date(createdAt).toLocaleString()}</p>
              )}
              <p className="messages-guest-live-hint">{t('messages.guestInquiryLiveHint')}</p>
              <p className="messages-guest-info-ask">
                <strong>{heroTitle}</strong>
                {guestAsk.text && !guestAsk.topic ? <> &ldquo;{guestAsk.text}&rdquo;</> : null}
              </p>
              {heroQuoteParts.length > 0 ? (
                <p className="messages-guest-info-quote">{heroQuoteParts.join(' · ')}</p>
              ) : null}
              <div className="messages-guest-info-invite">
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
              </div>
            </div>
          )}

          <div className="messages-guest-scroll">

          <div className="messages-guest-thread" role="log" aria-live="polite">
            {hasOlderGuestMessages && <button type="button" disabled={loadingOlderGuestMessages} onClick={loadOlderGuestMessages} data-track="ui.ad1a37c5b3.15">{t('messages.loadMoreMessages')}</button>}
            {loadingMessages && threadMessages.length === 0 && !messagesLoadError ? (
              <div className="messages-guest-thread-status">
                <Loader2 size={16} className="animate-spin" aria-hidden />
                {t('messages.guestInquiryLoadingThread')}
              </div>
            ) : null}
            {messagesLoadError && threadMessages.length === 0 ? (
              <div className="messages-guest-thread-status" role="alert">
                <p>{t('messages.loadFailed')}</p>
                <button type="button" className="msg-retry-btn" onClick={() => { void loadMessages(); }} data-track-private>
                  {t('messages.retry')}
                </button>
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
              // reply is "me". Both sides show the time only: Emile's
              // reference picture (2026-12-25) supersedes the earlier
              // mockup's "time · name" guest meta. There is no read-receipt
              // source for guest threads, so helper bubbles never show an
              // invented Seen.
              const bubbleTime = formatGuestTime(m.created_at);
              const bubbleMeta = bubbleTime;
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
                        {Array.isArray(m.attachments) && m.attachments.length > 0 ? (
                          <MessageAttachments attachments={m.attachments} />
                        ) : null}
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
          </div>

          {toolsOpen && (
          <div className="messages-guest-composer-tools">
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
          )}
          {showQuoteShare && (
            <QuoteSharePanel
              open={showQuoteShare}
              onClose={() => setShowQuoteShare(false)}
              kind={payload?.businessId ? 'business' : 'helper'}
              businessId={payload?.businessId}
              guestSessionId={inquiryUuid}
              clientName={guestName}
              clientEmail={guestEmail}
              onShared={reconcileShare}
            />
          )}
          {showPopShare && (
            <PopSharePanel
              open={showPopShare}
              onClose={() => setShowPopShare(false)}
              guestSessionId={inquiryUuid}
              onShared={reconcileShare}
            />
          )}
          {showAgreementShare && (
            <AgreementSharePanel
              open={showAgreementShare}
              onClose={() => setShowAgreementShare(false)}
              guestSessionId={inquiryUuid}
              onShared={reconcileShare}
            />
          )}
          {showIntakeShare && (
            <ClientIntakeSharePanel
              open={showIntakeShare}
              onClose={() => { setFollowUpIntakeId(null); setShowIntakeShare(false); }}
              guestSessionId={inquiryUuid}
              followUpFor={followUpIntakeId}
              onShared={() => { void loadMessages(); }}
            />
          )}
          <form className="messages-composer messages-guest-composer" onSubmit={sendReply} data-track="ui.ad1a37c5b3.10">
            {sendError ? (
              <p className="messages-guest-send-error" role="alert">{sendError}</p>
            ) : null}
            <input
              ref={imageInputRef}
              type="file"
              accept={MSG_MEDIA_VISUAL_PICKER_ACCEPT}
              className="hidden"
              onChange={handleImageChange}
              aria-hidden="true"
            />
            {pendingAttachment ? (
              <div className="messages-pending-attachment" role="status">
                {pendingAttachment.mimeType?.startsWith('image/') ? (
                  <img src={pendingAttachment.url} alt={pendingAttachment.name || t('messages.attachImage')} />
                ) : (
                  <Paperclip size={16} aria-hidden />
                )}
                <span>{pendingAttachment.name || t('messages.attachFile')}</span>
                <button
                  type="button"
                  onClick={() => setPendingAttachment(null)}
                  aria-label={t('common.remove') || 'Remove'}
                  data-track-private
                >
                  <X size={14} aria-hidden />
                </button>
              </div>
            ) : null}
            <div className="messages-guest-quick-actions" role="group" aria-label={t('messages.quickReplies.title')}>
              <button
                type="button"
                className="messages-quote-share-btn"
                onClick={() => insertComposerText(t('messages.guestQuickPriceListText'))}
                disabled={sending} data-track="ui.ad1a37c5b3.12"
              >
                <FileText size={14} aria-hidden />
                {t('messages.guestQuickPriceList')}
              </button>
              <button
                type="button"
                className="messages-quote-share-btn"
                onClick={() => setShowIntakeShare(true)}
                disabled={sending} data-track="ui.ad1a37c5b3.13"
              >
                <ClipboardList size={14} aria-hidden />
                {t('messages.guestQuickIntakeForm')}
              </button>
              <button
                type="button"
                className="messages-quote-share-btn"
                onClick={() => insertComposerText(t('messages.guestQuickAskNeedsText'))}
                disabled={sending} data-track="ui.ad1a37c5b3.14"
              >
                <HelpCircle size={14} aria-hidden />
                {t('messages.guestQuickAskNeeds')}
              </button>
              <button
                type="button"
                className="messages-quote-share-btn"
                onClick={() => insertComposerText(`${t('msgShell.inbox.thanks')} `)}
                disabled={sending} data-track-private
              >
                <Check size={14} aria-hidden />
                {t('msgShell.inbox.thanks')}
              </button>
              <button
                type="button"
                className="messages-quote-share-btn"
                onClick={() => insertComposerText(`${t('msgShell.inbox.soundsGood')} `)}
                disabled={sending} data-track-private
              >
                <Check size={14} aria-hidden />
                {t('msgShell.inbox.soundsGood')}
              </button>
              <button
                type="button"
                className="messages-quote-share-btn"
                aria-expanded={toolsOpen}
                onClick={() => setToolsOpen((value) => !value)}
                disabled={sending}
                data-track-private
              >
                <Plus size={14} aria-hidden />
                {t('messages.guestMoreActions')}
              </button>
            </div>
            <div className="messages-composer-row messages-guest-composer-row">
              <div className="messages-composer-tools" role="group" aria-label={t('helperProfile.chat.messageComposer')}>
                <button
                  type="button"
                  aria-label={t('messages.shell.moreActions')}
                  title={t('messages.shell.moreActions')}
                  onClick={() => setToolsOpen((value) => !value)}
                  disabled={sending}
                  aria-expanded={toolsOpen}
                  data-track-private
                >
                  <Plus size={18} aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label={t('messages.attachFile')}
                  title={t('messages.attachFile')}
                  onClick={() => imageInputRef.current?.click()}
                  disabled={sending || uploading}
                  data-track-private
                >
                  <Paperclip size={18} aria-hidden />
                </button>
                <VoiceRecorder
                  key={uploadScope}
                  disabled={sending || uploading}
                  onAttach={handleVoiceAttach}
                  onCancel={() => {}}
                />
                <div className="messages-guest-emoji">
                  <button
                    type="button"
                    className="messages-guest-composer-icon"
                    aria-expanded={emojiOpen}
                    aria-label={t('msgComposer.emojiPickerTitle')}
                    title={t('msgComposer.emojiPickerTitle')}
                    onClick={() => setEmojiOpen((value) => !value)}
                    disabled={sending}
                    data-track-private
                  >
                    <Smile size={20} aria-hidden />
                  </button>
                  {emojiOpen && (
                    <EmojiPicker
                      onInsert={(emoji) => setDraft((prev) => prev + emoji)}
                      onClose={() => setEmojiOpen(false)}
                    />
                  )}
                </div>
              </div>
              <textarea
                ref={composerRef}
                className="messages-guest-composer-input"
                rows={1}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  autoResizeGuestComposer(e.target);
                }}
                onKeyDown={(e) => {
                  if (isImeComposing(e)) return;
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    sendReply();
                  }
                }}
                placeholder={t('msgShell.inbox.compose', { name: guestName || t('messages.guestInquiryBadge') })}
                maxLength={4000}
                disabled={sending}
              />
              <button
                type="submit"
                className="messages-guest-composer-send"
                disabled={sending || uploading || (!draft.trim() && !pendingAttachment)} data-track="ui.ad1a37c5b3.11"
              >
                {sending ? (
                  <Loader2 size={16} className="animate-spin" aria-hidden />
                ) : (
                  <Send size={16} aria-hidden />
                )}
                {t('common.send')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
