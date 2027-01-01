import { isImeComposing } from '../../utils/keyboardInput.js';
import { useMemo, useState, useEffect, useLayoutEffect, useCallback, useRef, Fragment } from 'react';
import SkeletonRows from './SkeletonRows';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Mail, ArrowLeft, Send, Loader2, FileText, Pin, Receipt, ScrollText, ClipboardList, Star, ChevronDown, ChevronUp, MoreHorizontal, Smile, Paperclip, X, Image as ImageIcon, PencilLine, UserRound, Settings, ShieldCheck, Flag, Zap } from 'lucide-react';
import EmojiPicker from './EmojiPicker';
import ConversationActionsSheet from './ConversationActionsSheet';
import { TypingFocusExit } from './MobileTypingFocus';
import MessageSettingsPanel from './MessageSettingsPanel';
import AutoTranslatedMessage from '../AutoTranslatedMessage';
import GuestConversationDialog from './GuestConversationDialog';
import { resolveTranslateTarget, resolveThreadRtl } from './messageKeyboardNav';
import './GuestInquiryPanel.css';
import VoiceRecorder from './VoiceRecorder';
import { voiceNoteFileName } from './msgComposerUtils';
import { MSG_MEDIA_VISUAL_PICKER_ACCEPT, MSG_MEDIA_FILE_PICKER_ACCEPT, clientAttachmentCheck, uploadErrorLocaleKey } from '../../utils/msgMedia';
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

export default function GuestInquiryPanel({ inquiryId, embedded = false, onBack, onExitTypingFocus, isPinned = false, onTogglePin = null, isStarred = false, onToggleStar = null, displayPrefs, displayPrefsLoading = false, onDisplayPrefsChange, displayPrefsError = false, onRetryDisplayPrefs, isMuted = false, onMuteChange }) {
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
      return window.localStorage.getItem('oxs:msg-guest-header-collapsed') !== '0';
    } catch {
      return true;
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
  const [quickRepliesOpen, setQuickRepliesOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [guestDialog, setGuestDialog] = useState(null);
  const [reportNotice, setReportNotice] = useState('');
  const [priceReminder, setPriceReminder] = useState(false);
  const [translatePrefs, setTranslatePrefs] = useState(null);
  const detailsRef = useRef(null);
  const menuButtonRef = useRef(null);
  const reportRequestRef = useRef(null);
  const fileInputRef = useRef(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const bottomRef = useRef(null);
  const composerRef = useRef(null);
  const imageInputRef = useRef(null);
  const emojiDialogRef = useRef(null);

  useEffect(() => {
    if (!emojiOpen) return undefined;
    const dialog=emojiDialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return ()=>{if(dialog?.open)dialog.close();};
  }, [emojiOpen]);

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
    setSending(false);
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
    setQuickRepliesOpen(true);
    setSettingsOpen(false);
    setGuestDialog(null);
    setReportNotice('');
    reportRequestRef.current = null;
    setPriceReminder(false);
    setTranslatePrefs(null);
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

  useEffect(() => {
    if (!inquiryUuid || !user || !payload) return undefined;
    let cancelled = false;
    const scope = uploadScope;
    api.get(`/messages/guest-inquiries/${inquiryUuid}/translate-prefs`).then(({data}) => {
      if (!cancelled && uploadScopeRef.current === scope && data?.prefs) setTranslatePrefs(data.prefs);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [inquiryUuid, user, payload, uploadScope]);

  const [hasOlderGuestMessages,setHasOlderGuestMessages] = useState(false);
  const [loadingOlderGuestMessages,setLoadingOlderGuestMessages] = useState(false);
  const loadOlderGuestRef=useRef(false);
  const olderScrollRef=useRef(null);
  const mergeHistory=(prev,data)=>data.reduce((items,row)=>appendGuestMessage(items,row),prev).sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at) || String(a.id).localeCompare(String(b.id),undefined,{numeric:true}));
  const sendReplyLock=useRef(null);
  const loadMessages = useCallback(async () => {
    if (!inquiryUuid || !user) return;
    const scope=uploadScope;
    setLoadingMessages(true);
    setMessagesLoadError(false);
    try {
      const { data } = await api.get(`/messages/guest-inquiries/${inquiryUuid}/messages`,{params:{markRead:false}});
      if(uploadScopeRef.current!==scope)return;
      if (!Array.isArray(data)) throw new Error('history_unconfirmed');
      setMessages(prev => mergeHistory(prev,data));
      setHasOlderGuestMessages(data.length === 500);
      const through=data.filter(row=>row.sender_type==='guest' && /^\d+$/.test(String(row.id))).reduce((max,row)=>BigInt(row.id)>BigInt(max)?String(row.id):max,'0');
      if(through!=='0' && document.visibilityState==='visible' && document.hasFocus()){
        await api.post(`/messages/guest-inquiries/${inquiryUuid}/mark-read`,{throughId:through});
        if(uploadScopeRef.current===scope)notifyMessagesRead(`guest-${inquiryUuid}`);
      }
    } catch {
      if(uploadScopeRef.current===scope)setMessagesLoadError(true);
    } finally {
      if(uploadScopeRef.current===scope)setLoadingMessages(false);
    }
  }, [inquiryUuid, user, uploadScope]);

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
    const scope=uploadScope;
    if ((!text && !pendingAttachment) || !inquiryUuid || sending || uploading || sendReplyLock.current?.scope===scope) return;
    const lock={scope};
    sendReplyLock.current=lock;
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
      if(uploadScopeRef.current!==scope) return;
      if(data?.id==null)throw Error("reply_not_confirmed");
      setMessages((prev) => appendGuestMessage(prev, data));
      setDraft(current=>current.trim()===text?'':current);
      setPriceReminder(false);
      setPendingAttachment(current=>current===pendingAttachment?null:current);
      pendingMessageIdRef.current = null;
    } catch (err) {
      if(uploadScopeRef.current!==scope) return;
      if (err?.response?.data?.code==='idempotency_conflict') {pendingMessageIdRef.current=null;void loadMessages();}
      setSendError(
        t(err?.response?.data?.code === 'idempotency_conflict' ? 'messages.retrySavedConflict' : 'messages.guestInquirySendError'),
      );
    } finally {
      if(sendReplyLock.current===lock){
        sendReplyLock.current=null;
        if(uploadScopeRef.current===scope)setSending(false);
      }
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
  const showGuestDetails = () => {
    if (headerCollapsed) toggleHeaderCollapsed();
    requestAnimationFrame(() => detailsRef.current?.focus());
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

  const translateMode = translatePrefs?.mode ?? (translatePrefs?.translateAll ? 'all' : 'off');
  const translateTarget = resolveTranslateTarget({prefLanguage: translatePrefs?.targetLanguage, uiLanguage:i18n.language});
  const threadDir = resolveThreadRtl({prefLanguage:translatePrefs?.targetLanguage, uiLanguage:i18n.language}) ? 'rtl' : 'ltr';
  const groups = [
    {label:t('msgActions.workTools'),layout:'grid',items:[
      {id:'draft-price-list',label:t('msgActions.draftPriceList'),description:t('msgActions.priceListHint'),wide:true,icon:PencilLine,disabled:sending,onSelect:()=>{
        setPriceReminder(true);insertComposerText(t('messages.guestQuickPriceListText'));
      }},
      {id:'intake',label:t('messages.guestQuickIntakeForm'),icon:ClipboardList,chevron:true,onSelect:()=>setShowIntakeShare(true)},
      {id:'quote',label:t('messages.quoteShare.title'),icon:FileText,chevron:true,onSelect:()=>setShowQuoteShare(true)},
      {id:'agreement',label:t('messages.agreementShare.title'),icon:ScrollText,chevron:true,onSelect:()=>setShowAgreementShare(true)},
      {id:'proof-of-payment',label:t('messages.popShare.title'),icon:Receipt,chevron:true,onSelect:()=>setShowPopShare(true)},
    ]},
    {label:t('msgActions.conversation'),layout:'list',items:[
      {id:'details',wide:true,label:t('msgActions.guestDetails'),icon:UserRound,chevron:true,onSelect:showGuestDetails},
      ...(onTogglePin?[{id:'pin',wide:true,label:t(isPinned?'common:messagingV2.unpinConversation':'common:messagingV2.pinConversation'),icon:Pin,selected:isPinned,chevron:false,onSelect:onTogglePin}]:[]),
      ...(onToggleStar?[{id:'star',wide:true,label:t(isStarred?'msgShell.unstarConversation':'msgShell.starConversation'),icon:Star,selected:isStarred,chevron:false,onSelect:onToggleStar}]:[]),
      {id:'settings',wide:true,label:t('msgA11y.settingsTitle'),icon:Settings,chevron:true,onSelect:()=>setSettingsOpen(true)},
    ]},
    {label:t('msgActions.safetyTrust'),layout:'list',items:[
      {id:'trust',wide:true,label:t('msgActions.safetyAndSupport'),icon:ShieldCheck,chevron:true,onSelect:()=>setGuestDialog('safety')},
      {id:'report',wide:true,label:t('msgActions.reportGuestConversation'),icon:Flag,danger:true,chevron:false,onSelect:()=>setGuestDialog('report')},
    ]},
  ];

  const formatGuestTime = (value) => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  const formatGuestDay = (dayKey) => {
    const date = new Date(`${dayKey}T12:00:00`);
    if (Number.isNaN(date.getTime())) return dayKey;
    if(date.toDateString()===new Date().toDateString())return t('messages.today');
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
              <button type="button" className="messages-back msg-guest-back" onClick={onBack} aria-label={t('common.back')} data-track-private>
                <ArrowLeft size={16} aria-hidden />
                <span className="messages-guest-back-label">{t('common.back')}</span>
              </button>
            )}
            <span className="messages-guest-avatar" aria-hidden>
              {(guestName || '?').trim().charAt(0).toUpperCase()}

            </span>
            <div className="messages-guest-head-main">
              <h1>{guestName}</h1>
              <p>{t('messages.guestLiveInApp')}</p>
              <span className="msg-typing-guest-label">{t('messages.guestInquiryBadge')}</span>
            </div>
            <div className="messages-guest-head-actions">
              {mailto && (
                <a href={mailto} className="messages-guest-action-btn messages-guest-email-action" aria-label={t('messages.guestEmailButton')} data-track="ui.ad1a37c5b3.3">
                  <Mail size={16} aria-hidden />
                  <span>{t('messages.guestEmailButton')}</span>
                </a>
              )}
              <button type="button" ref={menuButtonRef} className="messages-guest-action-btn messages-guest-action-btn--icon"
                aria-haspopup="dialog" aria-expanded={menuOpen} aria-label={t('messages.guestMoreActions')}
                title={t('messages.guestMoreActions')} onClick={() => setMenuOpen(true)} data-track-private>
                <MoreHorizontal size={20} aria-hidden />
              </button>
              <TypingFocusExit onExit={onExitTypingFocus} />
            </div>
          </header>

          <button
            type="button"
            className="messages-guest-infobar"
            ref={detailsRef}
            aria-expanded={!headerCollapsed}
            onClick={toggleHeaderCollapsed}
            data-track-private
          >
            <ClipboardList size={16} aria-hidden />
            <strong>{guestAsk.topic || heroTitle}</strong>
            {infoBarJob && (
              <>
                <span aria-hidden>·</span>
                <span className="messages-guest-infobar-job">{infoBarJob}</span>
              </>
            )}
            {headerCollapsed ? <ChevronDown size={15} aria-hidden /> : <ChevronUp size={15} aria-hidden />}
            <span className="messages-guest-infobar-label">
              {headerCollapsed ? t('messages.guestShowInfo') : t('messages.guestHideInfo')}
            </span>
          </button>

          {!headerCollapsed && (
            <div className="messages-guest-info">
              {guestEmail && <p>{guestEmail}</p>}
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

          <div className="messages-guest-thread" role="log" aria-live="polite" dir={threadDir}>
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
                        {body ? <AutoTranslatedMessage text={body} messageId={JSON.stringify([uploadScope,m.id])}
                          enabled={translateMode !== 'off'} incomingOnly={translateMode !== 'all'}
                          isOwnMessage={!fromGuest} targetLanguage={translateTarget} className="messages-guest-bubble-body" /> : null}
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

          <ConversationActionsSheet open={menuOpen} onClose={()=>setMenuOpen(false)}
            conversationName={guestName} subtitle={t('msgActions.guestConversation')}
            initials={(guestName || '?').trim().charAt(0).toUpperCase()} isGuest groups={groups} />
          {settingsOpen && <MessageSettingsPanel open onClose={()=>{setSettingsOpen(false);requestAnimationFrame(()=>menuButtonRef.current?.focus({preventScroll:true}));}}
            conversationId={inquiryUuid} conversationKind="guest" conversationName={guestName}
            displayPrefs={displayPrefs} displayPrefsLoading={displayPrefsLoading} onDisplayPrefsChange={onDisplayPrefsChange}
            displayPrefsError={displayPrefsError || !onDisplayPrefsChange} onRetryDisplayPrefs={onRetryDisplayPrefs}
            translatePrefs={translatePrefs} onTranslatePrefsChange={next=>{if(uploadScopeRef.current===uploadScope)setTranslatePrefs(next);}}
            isMuted={isMuted} onMuteChange={onMuteChange} />}
          {guestDialog && <GuestConversationDialog key={`${uploadScope}:${guestDialog}`}
            kind={guestDialog} inquiryUuid={inquiryUuid} requestRef={reportRequestRef} onClose={()=>{setGuestDialog(null);requestAnimationFrame(()=>menuButtonRef.current?.focus({preventScroll:true}));}}
            onReport={data=>setReportNotice(t(data.alreadyPending?'msgActions.reportAlreadyPending':'msgTrust.report.submitted'))} />}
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
              className="hidden" hidden
              onChange={handleImageChange}
              aria-hidden="true"
            />
            <input ref={fileInputRef} type="file" accept={MSG_MEDIA_FILE_PICKER_ACCEPT}
              className="hidden" hidden onChange={handleImageChange} aria-hidden="true" />
            {reportNotice && <p className="messages-guest-report-notice" role="status">{reportNotice}</p>}
            {priceReminder && <p className="messages-guest-price-reminder" role="status">{t('msgActions.priceListHint')}
              <button type="button" aria-label={t('common.close')} onClick={()=>setPriceReminder(false)} data-track-private><X size={14} aria-hidden/></button>
            </p>}
            {pendingAttachment ? (
              <div className="messages-pending-attachment" role="status">
                {pendingAttachment.mimeType?.startsWith('image/') ? (
                  <img src={pendingAttachment.url} alt={pendingAttachment.name || t('common:messagingV2.attachPhotoVideo')} />
                ) : (
                  <Paperclip size={16} aria-hidden />
                )}
                <span>{pendingAttachment.name || t('messages.attachFile')}</span>
                <button
                  type="button"
                  onClick={() => setPendingAttachment(null)}
                  aria-label={t('common.remove')}
                  data-track-private
                >
                  <X size={14} aria-hidden />
                </button>
              </div>
            ) : null}
            <div className="messages-guest-quick-section">
              <button type="button" className="messages-guest-quick-heading"
                onClick={()=>setQuickRepliesOpen(v=>!v)} aria-expanded={quickRepliesOpen}
                aria-controls="guest-quick-replies" data-track-private>
                <Zap size={15} aria-hidden/><span>{t('messages.quickReplies.title')}</span>
                {quickRepliesOpen?<ChevronUp size={16} aria-hidden/>:<ChevronDown size={16} aria-hidden/>}
              </button>
              {quickRepliesOpen && <div id="guest-quick-replies" className="messages-guest-quick-actions" role="group" aria-label={t('messages.quickReplies.title')}>
                <button type="button" className="messages-quote-share-btn" onClick={()=>insertComposerText(t('messages.guestQuickAskNeedsText'))}
                  disabled={sending} data-track-private>{t('msgActions.askForDetails')}</button>
                <button type="button" className="messages-quote-share-btn" onClick={()=>insertComposerText(t('msgShell.inbox.soundsGood'))}
                  disabled={sending} data-track-private>{t('msgShell.inbox.soundsGood')}</button>
                <button type="button" className="messages-quote-share-btn" onClick={()=>insertComposerText(t('msgShell.inbox.thanks'))}
                  disabled={sending} data-track-private>{t('msgShell.inbox.thanks')}</button>
              </div>}
            </div>
            <div className="messages-composer-row messages-guest-composer-row">
              <div className="messages-composer-tools" role="group" aria-label={t('helperProfile.chat.messageComposer')}>
                <button
                  type="button"
                  aria-label={t('common:messagingV2.attachPhotoVideo')}
                  title={t('common:messagingV2.attachPhotoVideo')}
                  onClick={() => imageInputRef.current?.click()}
                  disabled={sending || uploading}
                  data-track-private
                >
                  <ImageIcon size={18} aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label={t('messages.attachFile')}
                  title={t('messages.attachFile')}
                  onClick={() => fileInputRef.current?.click()}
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
              </div>
              <div className="messages-guest-input-group">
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
                aria-label={t('msgShell.inbox.compose', { name: guestName || t('messages.guestInquiryBadge') })}
                placeholder={t('common:messagingV2.messageTo', { name: guestName || t('messages.guestInquiryBadge') })}
                maxLength={4000}
                disabled={sending}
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
                    <dialog className="messages-guest-emoji-dialog" ref={emojiDialogRef}
                      aria-label={t('msgComposer.emojiPickerTitle')}
                      onCancel={event=>{event.preventDefault();setEmojiOpen(false);}}
                      onClick={event=>{if(event.target===event.currentTarget)setEmojiOpen(false);}}>
                      <EmojiPicker
                        onInsert={(emoji) => setDraft((prev) => prev + emoji)}
                        onClose={() => setEmojiOpen(false)}
                      />
                    </dialog>
                  )}
                </div>
              </div>
              <button
                type="submit"
                className="messages-guest-composer-send"
                aria-label={t('common.send')} title={t('common.send')}
                disabled={sending || uploading || (!draft.trim() && !pendingAttachment)} data-track="ui.ad1a37c5b3.11"
              >
                {sending ? (
                  <Loader2 size={16} className="animate-spin" aria-hidden />
                ) : (
                  <Send size={16} aria-hidden />
                )}
                <span className="messages-guest-send-label">{t('common.send')}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
