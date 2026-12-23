import { useState, useEffect, useCallback, useRef } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle,
  Clock,
  Download,
  FileText,
  Mail,
  MessageSquare,
  Paperclip,
  Pencil,
  Phone,
  Send,
  ShieldCheck,
  Sparkles,
  Star,
  Users,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import io from 'socket.io-client';
import { useNavigate, useLocation } from 'react-router-dom';
import toast from 'react-hot-toast';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import api from '../api/axios';
import PageMeta from '../components/PageMeta';
import { realtimeNamespaceUrl } from '../lib/realtime';
import { createMessageRequestId } from '../lib/messageRequestId';
import { useAuth } from '../hooks/useAuth';
import './SupportEscalationPage.css';
import { readSupportEscalationHandoff } from '../components/helperProfile/chat/supportEscalationHandoff.js';
import SessionRecoveryPanel from '../components/SessionRecoveryPanel';
import SectionLoadError from '../components/SectionLoadError';
import { readSessionStorage, writeSessionStorage } from '../utils/sessionStorage';

const OXSTEED_SUPPORT_PHONE = '+1 (937) 408-5169';
const OXSTEED_SUPPORT_EMAIL = 'support@oxsteed.com';

function scheduleChatScroll(element, behavior = 'smooth') {
  if (!element) return undefined;
  const frame = window.requestAnimationFrame(() => {
    element.scrollTo({ top: element.scrollHeight, behavior });
  });
  return () => window.cancelAnimationFrame(frame);
}

function ConversationReviewForm({ t, review, rating, setRating, npsScore, setNpsScore, comment, setComment, busy, onSubmit }) {
  if (review) {
    return <div className="mb-5 rounded-2xl border border-line-emerald-500/55 bg-emerald-500/10 p-4"><p className="font-semibold text-fg-emerald-strong">{t('support.escalation.reviewThanks', { defaultValue: 'Thanks for your feedback.' })}</p><p className="mt-1 text-sm text-fg-slate">{t('support.escalation.reviewSaved', { defaultValue: 'Your review has been saved.' })}</p></div>;
  }
  return <form onSubmit={onSubmit} className="mb-5 rounded-2xl border border-line-slate-700 bg-surf-slate-950/60 p-4" data-track-private>
    <p className="font-semibold text-fg-white">{t('support.escalation.reviewTitle', { defaultValue: 'How did we do?' })}</p>
    <p className="mt-1 text-sm text-fg-slate-muted">{t('support.escalation.reviewBody', { defaultValue: 'Please rate your support experience.' })}</p>
    <div className="mt-3 flex gap-1" role="radiogroup" aria-label={t('support.escalation.reviewTitle', { defaultValue: 'How did we do?' })}>
      {[1, 2, 3, 4, 5].map((value) => <button key={value} type="button" onClick={() => setRating(value)} aria-label={`${value} / 5`} aria-pressed={rating === value} className={`rounded-lg p-1 transition ${value <= rating ? 'text-fg-orange' : 'text-fg-slate hover:text-fg-orange-strong'}`} data-track-private><Star size={22} fill="currentColor" /></button>)}
    </div>
    <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-fg-slate-muted">{t('support.escalation.npsQuestion', { defaultValue: 'How likely are you to recommend OxSteed?' })}</p>
    <div className="mt-2 grid grid-cols-6 gap-1.5 sm:grid-cols-11" role="radiogroup" aria-label={t('support.escalation.npsQuestion', { defaultValue: 'How likely are you to recommend OxSteed?' })}>
      {Array.from({ length: 11 }, (_, value) => <button key={value} type="button" onClick={() => setNpsScore(value)} aria-label={`${value} / 10`} aria-pressed={npsScore === value} className={`rounded-lg border px-1.5 py-1 text-xs font-semibold transition ${npsScore === value ? 'border-line-orange-400 bg-solid-orange text-on-solid' : 'border-line-slate-700 text-fg-slate-muted hover:border-line-orange-300 hover:text-fg-orange-strong'}`} data-track-private>{value}</button>)}
    </div>
    <textarea value={comment} onChange={(event) => setComment(event.target.value)} maxLength={1000} rows={2} className="mt-3 w-full rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-2 text-sm text-fg-white" placeholder={t('support.escalation.reviewPlaceholder', { defaultValue: 'Optional feedback' })} />
    <button type="submit" disabled={busy || !rating || npsScore === null} className="mt-3 rounded-xl bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid disabled:opacity-85" data-track-private>{busy ? t('support.escalation.savingReview', { defaultValue: 'Saving...' }) : t('support.escalation.submitReview', { defaultValue: 'Submit review' })}</button>
  </form>;
}

function ResolutionSummary({ t, summary }) {
  if (!summary) return null;
  return <section className="mb-5 rounded-2xl border border-line-orange-500/60 bg-orange-500/10 p-4" aria-live="polite">
    <p className="font-semibold text-fg-orange-strong">{t('support.escalation.resolutionSummaryTitle', { defaultValue: 'Resolution summary' })}</p>
    <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-fg-slate-strong">{summary}</p>
  </section>;
}

function PublicGuestSupport({ t, handoff }) {
  const navigate = useNavigate();
  const [step, setStep] = useState('start');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState(() => handoff?.prefillMessage || '');
  const [code, setCode] = useState('');
  const [conversationId, setConversationId] = useState(() => readSessionStorage('oxs:guest-support-id') || '');
  const [token, setToken] = useState(() => readSessionStorage('oxs:guest-support-token') || '');
  const [messages, setMessages] = useState([]);
  const [reply, setReply] = useState('');
  const [replyFile, setReplyFile] = useState(null);
  const [editingMessageId, setEditingMessageId] = useState(null);
  const [editingContent, setEditingContent] = useState('');
  const [reviewRating, setReviewRating] = useState(0);
  const [reviewNpsScore, setReviewNpsScore] = useState(null);
  const [reviewComment, setReviewComment] = useState('');
  const [review, setReview] = useState(null);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [conversationStatus, setConversationStatus] = useState('');
  const [resolutionSummary, setResolutionSummary] = useState('');
  const [agentTyping, setAgentTyping] = useState(false);
  const [reopenBusy, setReopenBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [showNewMessages, setShowNewMessages] = useState(false);
  const [realtimeState, setRealtimeState] = useState('connecting');
  const [refreshError, setRefreshError] = useState(false);
  const messageListRef = useRef(null);
  const messagesEndRef = useRef(null);
  const socketRef = useRef(null);
  const typingTimerRef = useRef(null);
  const stickToBottomRef = useRef(true);
  const pendingMessageIdRef = useRef(null);
  const pendingRequestIdRef = useRef(null);

  const load = useCallback(async () => {
    if (!conversationId || !token) return;
    try {
      const response = await api.get(`/support/public/conversations/${conversationId}`, { headers: { Authorization: `Guest ${token}` } });
      setMessages(normalizeSupportMessages(response.data.data?.messages || []));
      setConversationStatus(response.data.data?.status || '');
      setResolutionSummary(response.data.data?.resolution_summary || response.data.data?.resolutionSummary || '');
      setReview(response.data.data?.review || null);
      const state = response.data.data?.waiting;
      if (state) setWaiting({ ...state, localDeadline: Date.now() + state.remainingSeconds * 1000 });
      setRefreshError(false);
    } catch (err) {
      // D-3152: poll/socket refresh failure warns with exact retry and
      // keeps stale messages; it is never silent.
      setRefreshError(true);
      throw err;
    }
  }, [conversationId, token]);

  useEffect(() => { if (token) { setStep('chat'); load().catch(() => setError(t('support.escalation.sessionExpired', { defaultValue: 'This support session has expired. Please start a new request.' }))); } }, [token, load, t]);

  useEffect(() => {
    if (!token || !conversationId) return undefined;
    // Cost audit 2026-11-13 P5: the 5s guest-chat poll used to run with
    // the tab hidden. It now skips hidden tabs, refreshes once on return
    // to visible, and stops at a terminal status (the socket still
    // delivers live updates while the conversation is open).
    if (['resolved', 'closed'].includes(conversationStatus)) return undefined;
    const tick = () => { if (document.visibilityState !== 'hidden') load().catch(() => { /* refreshError banner owns it */ }); };
    const poll = window.setInterval(tick, 5000);
    const onVisible = () => { if (document.visibilityState === 'visible') load().catch(() => { /* refreshError banner owns it */ }); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.clearInterval(poll); document.removeEventListener('visibilitychange', onVisible); };
  }, [token, conversationId, load, conversationStatus]);

  useEffect(() => {
    if (!token || !conversationId) return undefined;
    const socket = io(realtimeNamespaceUrl('support'), { transports: ['websocket', 'polling'], auth: { guestToken: token, conversationId } });
    socketRef.current = socket;
    socket.on('connect', () => {
      setRealtimeState('connected');
      socket.emit('customer:join', { visitorName: name, visitorEmail: email });
      socket.emit('ticket:join', { ticketId: conversationId });
      load().catch(() => { /* refreshError banner owns it */ });
    });
    socket.on('disconnect', () => setRealtimeState('reconnecting'));
    socket.on('connect_error', () => setRealtimeState('unavailable'));
    socket.on('ticket:assigned', () => load().catch(() => { /* refreshError banner owns it */ }));
    socket.on('message:new', (data) => {
      if (data.ticketId === conversationId) load().catch(() => { /* refreshError banner owns it */ });
    });
    socket.on('message:updated', (data) => {
      if (data.ticketId === conversationId) load().catch(() => { /* refreshError banner owns it */ });
    });
    socket.on('messages:read', (data) => {
      if (data.ticketId !== conversationId) return;
      setMessages((previous) => previous.map((item) => item.sender.type === 'customer'
        ? { ...item, readByRecipient: true, readAt: data.readAt || new Date().toISOString() }
        : item));
    });
    socket.on('agent:typing-indicator', (data) => {
      if (data.ticketId === conversationId) setAgentTyping(Boolean(data.isTyping));
    });
    socket.on('ticket:status-changed', (data) => {
      if (data.ticketId === conversationId) {
        setConversationStatus(data.status || '');
        setResolutionSummary(data.resolutionSummary || '');
      }
    });
    return () => socket.disconnect();
  }, [conversationId, email, name, token, load]);

  useEffect(() => {
    if (step === 'chat') {
      if (stickToBottomRef.current) {
        const cancelScroll = scheduleChatScroll(messageListRef.current);
        setShowNewMessages(false);
        socketRef.current?.emit('ticket:read', { ticketId: conversationId });
        return cancelScroll;
      } else if (messages.length > 0) {
        setShowNewMessages(true);
      }
      socketRef.current?.emit('ticket:read', { ticketId: conversationId });
    }
  }, [conversationId, messages, step]);

  useEffect(() => () => {
    window.clearTimeout(typingTimerRef.current);
    socketRef.current?.emit('customer:typing', { ticketId: conversationId, isTyping: false });
  }, [conversationId]);

  const start = async (event) => {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const clientRequestId = pendingRequestIdRef.current || createMessageRequestId();
      pendingRequestIdRef.current = clientRequestId;
      const response = await api.post('/support/public/conversations', { visitorName: name, visitorEmail: email, message, clientRequestId });
      pendingRequestIdRef.current = null;
      setConversationId(response.data.conversationId); writeSessionStorage('oxs:guest-support-id', response.data.conversationId); setStep('verify');
    } catch (err) { setError(t('support.escalation.ticketError', { defaultValue: 'Could not start support.' })); }
    finally { setBusy(false); }
  };

  const verify = async (event) => {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const response = await api.post(`/support/public/conversations/${conversationId}/verify`, { visitorEmail: email, code });
      setToken(response.data.guestToken); writeSessionStorage('oxs:guest-support-token', response.data.guestToken); setStep('chat');
    } catch (err) { setError(t('support.escalation.invalidCode', { defaultValue: 'That code is invalid or expired.' })); }
    finally { setBusy(false); }
  };

  const resend = async () => {
    setBusy(true); setError('');
    try { await api.post(`/support/public/conversations/${conversationId}/resend-code`, { visitorEmail: email }); }
    catch (err) { setError(t('support.escalation.resendFailed', { defaultValue: 'Could not resend the code yet.' })); }
    finally { setBusy(false); }
  };

  const send = async (event) => {
    event.preventDefault(); const content = reply.trim(); if (!content && !replyFile) return; if (['resolved', 'closed'].includes(conversationStatus)) return; setBusy(true); setError('');
    try {
      const body = new FormData();
      if (content) body.append('message', content);
      if (replyFile) body.append('file', replyFile);
      const clientMessageId = pendingMessageIdRef.current || createMessageRequestId();
      pendingMessageIdRef.current = clientMessageId;
      body.append('clientMessageId', clientMessageId);
      await api.post(`/support/public/conversations/${conversationId}/messages`, body, { headers: { Authorization: `Guest ${token}` } });
      pendingMessageIdRef.current = null;
      setReply(''); setReplyFile(null); await load();
    }
    catch (err) { setError(t('support.escalation.ticketError', { defaultValue: 'Could not send your message.' })); }
    finally { setBusy(false); }
  };

  const handleReplyChange = (event) => {
    const value = event.target.value;
    setReply(value);
    if (!conversationId || ['resolved', 'closed'].includes(conversationStatus)) return;
    socketRef.current?.emit('customer:typing', { ticketId: conversationId, isTyping: Boolean(value.trim()) });
    window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      socketRef.current?.emit('customer:typing', { ticketId: conversationId, isTyping: false });
    }, 1500);
  };

  const download = async () => {
    if (!conversationId || !token) return;
    setDownloadBusy(true);
    try {
      const response = await api.get(`/support/public/conversations/${conversationId}/download`, {
        headers: { Authorization: `Guest ${token}` },
        responseType: 'blob',
      });
      const url = URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `oxsteed-support-${conversationId.slice(0, 8)}.txt`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(t('support.escalation.downloadError', { defaultValue: 'Could not download this conversation.' }));
    } finally { setDownloadBusy(false); }
  };

  const editMessage = async (messageId) => {
    const content = editingContent.trim();
    if (!content) return;
    setBusy(true); setError('');
    try {
      await api.put(`/support/public/conversations/${conversationId}/messages/${messageId}`, { content }, { headers: { Authorization: `Guest ${token}` } });
      setEditingMessageId(null); setEditingContent(''); await load();
    } catch (err) {
      setError(t('support.escalation.editError', { defaultValue: 'This message can no longer be edited.' }));
    } finally { setBusy(false); }
  };

  const submitReview = async (event) => {
    event.preventDefault();
    if (!reviewRating) return;
    setReviewBusy(true); setError('');
    try {
      const response = await api.post(`/support/public/conversations/${conversationId}/review`, { rating: reviewRating, npsScore: reviewNpsScore, comment: reviewComment }, { headers: { Authorization: `Guest ${token}` } });
      setReview(response.data.data); setReviewComment('');
    } catch (err) {
      setError(t('support.escalation.reviewError', { defaultValue: 'Could not save your review.' }));
    } finally { setReviewBusy(false); }
  };

  const reopen = async () => {
    if (conversationStatus !== 'resolved' || reopenBusy) return;
    setReopenBusy(true); setError('');
    try {
      await api.post(`/support/public/conversations/${conversationId}/reopen`, {}, { headers: { Authorization: `Guest ${token}` } });
      await load();
    } catch (err) {
      setError(t('support.escalation.reopenError', { defaultValue: 'Could not reopen this conversation.' }));
    } finally { setReopenBusy(false); }
  };

  const shell = (children) => (
    <>
      <Navbar />
      <main className="flex-1 support-escalation-page guest-support-page" dir={document.documentElement.dir || 'ltr'}>
        <div className="max-w-6xl mx-auto px-4 py-8 md:py-10">
          <header className="guest-support-banner mb-6 rounded-[28px] border p-6 md:p-8">
            <div className="flex items-center gap-3 text-fg-orange mb-3">
              <ShieldCheck size={24} aria-hidden="true" />
              <span className="text-sm font-bold uppercase tracking-widest">
                {t('support.escalation.brandName', { defaultValue: 'OxSteed Support' })}
              </span>
            </div>
            <p className="text-fg-slate text-lg leading-7">
              {t('support.escalation.guestBody', { defaultValue: 'Start a secure support conversation without signing in.' })}
            </p>
            {handoff?.isFromProfile && (
              <div className="mt-4 rounded-2xl border border-line-violet-500/65 bg-violet-500/10 p-4">
                <p className="font-semibold text-fg-violet-strong">
                  {t('support.escalation.profileHandoffTitle', { defaultValue: 'Continuing from a profile chat' })}
                </p>
                <p className="mt-1 text-sm text-fg-slate">
                  {t('support.escalation.profileHandoffBody', {
                    defaultValue: 'OxSteed on the profile is AI-only. This page connects you with platform support.',
                    name: handoff.helperName || '',
                  })}
                </p>
                {handoff.helperName && (
                  <p className="mt-2 text-xs text-fg-violet/90">
                    {t('support.escalation.profileHandoffContext', {
                      defaultValue: 'Profile: {{name}}',
                      name: handoff.helperName,
                    })}
                    {handoff.helperId ? ` · helperId ${handoff.helperId}` : ''}
                    {handoff.businessId ? ` · businessId ${handoff.businessId}` : ''}
                  </p>
                )}
                {handoff.returnTo && (
                  <button
                    type="button"
                    onClick={() => navigate(handoff.returnTo)}
                    className="mt-3 text-sm font-semibold text-fg-violet-strong underline hover:text-fg-white" data-track-private
                  >
                    {t('support.escalation.returnToProfile', { defaultValue: 'Return to profile' })}
                  </button>
                )}
              </div>
            )}
          </header>
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-6 items-start">
            <div className="min-w-0">
              {step === 'chat' && waiting && (
                <section className="guest-support-banner rounded-3xl border p-6 mb-4 text-fg-white">
                  <h2 className="text-xl font-semibold" role="status">
                    {waiting.state === 'connected' ? t('support.liveWait.connected')
                      : waiting.state === 'closed' ? t('support.liveWait.closed')
                        : waiting.state === 'waiting' && waiting.localDeadline > now
                          ? t('support.liveWait.title') : t('support.liveWait.unavailable')}
                  </h2>
                  {waiting.state === 'waiting' && waiting.localDeadline > now ? (
                    <>
                      <div className="text-4xl font-bold tabular-nums text-fg-orange my-3" role="timer" aria-label={t('support.liveWait.title')}>
                        {Math.floor(Math.max(0, Math.ceil((waiting.localDeadline - now) / 1000)) / 60)}:{String(Math.max(0, Math.ceil((waiting.localDeadline - now) / 1000)) % 60).padStart(2, '0')}
                      </div>
                      <p className="text-fg-slate">{t('support.liveWait.body')}</p>
                    </>
                  ) : waiting.state !== 'connected' && waiting.state !== 'closed' && (
                    <p className="mt-3 text-fg-slate">{t('support.liveWait.fallback')}</p>
                  )}
                </section>
              )}
              {children}
            </div>
            <aside className="grid gap-4">
              <section className="guest-support-banner rounded-3xl border p-6">
                <h2 className="text-fg-white font-semibold text-lg mb-3">
                  {t('support.escalation.directContactTitle', { defaultValue: 'Need a faster response?' })}
                </h2>
                <p className="text-fg-slate text-sm leading-6">
                  {t('support.escalation.directContactBody', { defaultValue: 'When no specialist is available, call or text OxSteed Support directly.' })}
                </p>
                <a href="tel:+19374085169" className="block my-4 text-fg-orange text-lg font-semibold" dir="ltr" data-track-private>{OXSTEED_SUPPORT_PHONE}</a>
                <div className="grid grid-cols-2 gap-3">
                  <a href="tel:+19374085169" className="inline-flex items-center justify-center gap-2 rounded-xl bg-solid-orange px-3 py-3 text-on-solid font-semibold hover:bg-solid-orange-hover" data-track-private>
                    <Phone size={17} aria-hidden="true" />{t('support.escalation.callSupport', { defaultValue: 'Call' })}
                  </a>
                  <a href="sms:+19374085169" className="inline-flex items-center justify-center gap-2 rounded-xl border border-line-slate-700 px-3 py-3 text-fg-white font-semibold hover:border-line-orange-500" data-track-private>
                    <MessageSquare size={17} aria-hidden="true" />{t('support.escalation.textSupport', { defaultValue: 'Text' })}
                  </a>
                </div>
                <a href={`mailto:${OXSTEED_SUPPORT_EMAIL}`} className="mt-4 flex items-center gap-2 text-fg-slate text-sm break-all" data-track-private><Mail size={16} aria-hidden="true" />{OXSTEED_SUPPORT_EMAIL}</a>
              </section>
              <section className="guest-support-banner rounded-3xl border p-6">
                <h2 className="text-fg-white font-semibold mb-3">{t('support.escalation.includeTitle')}</h2>
                <ul className="text-fg-slate text-sm leading-7 list-disc ps-5">
                  <li>{t('support.escalation.includeWhat')}</li>
                  <li>{t('support.escalation.includeIds')}</li>
                  <li>{t('support.escalation.includeWhy')}</li>
                </ul>
              </section>
            </aside>
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
  if (step === 'chat') return shell(
    <section className="rounded-[28px] border border-line-slate-700 bg-surf-slate-900 p-6 text-fg-white">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h1 className="text-3xl font-bold">{t('support.escalation.liveTitle', { defaultValue: 'OxSteed Support' })}</h1><p className="mt-2 text-fg-slate">{t('support.escalation.guestChatBody', { defaultValue: 'Your verified support conversation is open.' })}</p></div>
        <div className="flex flex-wrap gap-2">
          {conversationStatus === 'resolved' && <button type="button" onClick={reopen} disabled={reopenBusy} className="inline-flex items-center gap-2 rounded-xl border border-line-orange-500/75 px-3 py-2 text-sm text-fg-orange-strong hover:border-line-orange-400 disabled:opacity-85" data-track-private>{reopenBusy ? t('support.escalation.reopening', { defaultValue: 'Reopening…' }) : t('support.escalation.reopen', { defaultValue: 'Reopen conversation' })}</button>}
          <button type="button" onClick={download} disabled={downloadBusy} className="inline-flex items-center gap-2 rounded-xl border border-line-slate-700 px-3 py-2 text-sm text-fg-slate-strong hover:border-line-orange-500 disabled:opacity-85" data-track-private><Download size={16} />{downloadBusy ? t('support.escalation.downloading', { defaultValue: 'Preparing…' }) : t('support.escalation.download', { defaultValue: 'Download' })}</button>
        </div>
      </div>
      {realtimeState !== 'connected' && <div className="mt-4 rounded-xl border border-line-amber-500/65 bg-amber-500/10 px-3 py-2 text-sm text-fg-amber-strong" role="status" aria-live="polite">
        {realtimeState === 'unavailable' ? t('support.escalation.realtimeUnavailable') : t('support.escalation.realtimeReconnecting')}
      </div>}
      <div
        ref={messageListRef}
        onScroll={(event) => {
          const element = event.currentTarget;
          const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 96;
          stickToBottomRef.current = nearBottom;
          if (nearBottom) setShowNewMessages(false);
        }}
        className="my-6 max-h-[420px] space-y-3 overflow-y-auto"
      >
        {showNewMessages && <button type="button" onClick={() => { stickToBottomRef.current = true; setShowNewMessages(false); scheduleChatScroll(messageListRef.current); }} className="sticky top-2 z-10 mx-auto block rounded-full border border-line-orange-500/75 bg-surf-slate-900 px-3 py-1.5 text-xs font-semibold text-fg-orange-strong shadow-lg" data-track-private>{t('support.escalation.newMessages', { defaultValue: 'New messages' })} ↓</button>}
        {messages.map((item) => {
          const isCustomer = item.sender?.type === 'customer';
          const canEdit = isCustomer && item.content && !['resolved', 'closed'].includes(conversationStatus) && Date.now() - new Date(item.timestamp).getTime() < 15 * 60 * 1000;
          return <div key={item.id || `${item.timestamp}-${item.content}`} className={`rounded-2xl px-4 py-3 ${isCustomer ? 'ml-8 bg-orange-600' : 'bg-surf-slate-800'}`}>
            {item.attachmentUrl && <a href={item.attachmentUrl} download={item.attachmentName || undefined} target="_blank" rel="noreferrer" className="group relative mb-2 block w-fit" aria-label={`${t('support.escalation.downloadAttachment', { defaultValue: 'Download' })} ${item.attachmentName || t('support.escalation.attachImage', { defaultValue: 'support attachment' })}`} data-track-private><img src={item.attachmentUrl} alt={item.attachmentName || t('support.escalation.attachImage', { defaultValue: 'Support attachment' })} onLoad={() => { if (stickToBottomRef.current) scheduleChatScroll(messageListRef.current, 'auto'); }} className="max-h-64 max-w-full rounded-xl object-contain transition group-hover:opacity-90" /><span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-lg bg-surf-slate-950/85 px-2 py-1 text-[11px] font-semibold text-fg-white opacity-0 shadow transition group-hover:opacity-100 group-focus-visible:opacity-100"><Download size={12} /> {t('support.escalation.downloadAttachment', { defaultValue: 'Download' })}</span></a>}
            {editingMessageId === item.id ? <div className="space-y-2"><textarea value={editingContent} onChange={(event) => setEditingContent(event.target.value)} maxLength={5000} rows={3} className="w-full rounded-xl bg-surf-slate-900 px-3 py-2 text-fg-white" /><div className="flex gap-2"><button type="button" onClick={() => editMessage(item.id)} disabled={busy || !editingContent.trim()} className="rounded-lg bg-veil/20 px-3 py-1.5 text-xs font-semibold" data-track-private>{t('common.save', { defaultValue: 'Save' })}</button><button type="button" onClick={() => setEditingMessageId(null)} className="rounded-lg px-3 py-1.5 text-xs text-fg-white/85" data-track-private>{t('common.cancel', { defaultValue: 'Cancel' })}</button></div></div> : <>{item.content && <p className="whitespace-pre-wrap">{item.content}</p>}{item.editedAt && <span className="mt-2 block text-xs opacity-70">{t('support.escalation.edited', { defaultValue: 'Edited' })}</span>}{canEdit && <button type="button" onClick={() => { setEditingMessageId(item.id); setEditingContent(item.content); }} className="mt-2 inline-flex items-center gap-1 text-xs text-fg-white/75 hover:text-fg-white" data-track-private><Pencil size={12} />{t('support.escalation.edit', { defaultValue: 'Edit' })}</button>}</>}
            {item.readByRecipient && isCustomer && <span className="mt-2 block text-right text-[11px] opacity-70">{t('support.escalation.read', { defaultValue: 'Read' })}</span>}
          </div>;
        })}
        <div ref={messagesEndRef} />
      </div>
      {['resolved', 'closed'].includes(conversationStatus) && <ResolutionSummary t={t} summary={resolutionSummary} />}
      {['resolved', 'closed'].includes(conversationStatus) && <ConversationReviewForm t={t} review={review} rating={reviewRating} setRating={setReviewRating} npsScore={reviewNpsScore} setNpsScore={setReviewNpsScore} comment={reviewComment} setComment={setReviewComment} busy={reviewBusy} onSubmit={submitReview} />}
      {refreshError && <div className="mb-3"><SectionLoadError compact onRetry={() => load().catch(() => { /* refreshError banner owns it */ })} /></div>}
      {error && <p className="mb-3 text-fg-red">{error}</p>}
      {agentTyping && <p className="mb-2 text-xs text-fg-slate-muted" role="status">{t('support.escalation.agentTyping', { defaultValue: 'A support agent is typing…' })}</p>}
      {replyFile && <p className="mb-2 text-sm text-fg-orange-strong">{replyFile.name}</p>}
      <form onSubmit={send} className="flex gap-2" data-track-private><label className="cursor-pointer rounded-xl border border-line-slate-700 px-3 py-3 hover:border-line-orange-500" title={t('support.escalation.attachImage', { defaultValue: 'Attach image' })} aria-label={t('support.escalation.attachImage', { defaultValue: 'Attach image' })}><Paperclip size={18} aria-hidden="true" /><input type="file" accept="image/jpeg,image/png,image/gif,image/webp" className="hidden" onChange={(e) => setReplyFile(e.target.files?.[0] || null)} /></label><input value={reply} onChange={handleReplyChange} maxLength={5000} disabled={['resolved', 'closed'].includes(conversationStatus)} className="min-w-0 flex-1 rounded-xl bg-surf-slate-800 px-4 py-3 disabled:opacity-85" placeholder={t('support.escalation.messagePlaceholder', { defaultValue: 'Write a message...' })} /><button type="submit" aria-label={t('common.send', { defaultValue: 'Send message' })} disabled={busy || ['resolved', 'closed'].includes(conversationStatus) || (!reply.trim() && !replyFile)} className="rounded-xl bg-orange-600 px-4 py-3 disabled:opacity-85" data-track-private><Send size={18} aria-hidden="true" /></button></form>
    </section>
  );
  if (step === 'verify') return shell(<section className="rounded-[28px] border border-line-slate-700 bg-surf-slate-900 p-6 text-fg-white"><h1 className="text-3xl font-bold">{t('support.escalation.verifyTitle', { defaultValue: 'Check your email' })}</h1><p className="mt-2 text-fg-slate">{t('support.escalation.verifyBody', { defaultValue: 'Enter the six-digit code we sent to your email address.' })}</p><form onSubmit={verify} className="mt-6 space-y-4" data-track-private><input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" maxLength={6} required className="w-full rounded-xl bg-surf-slate-800 px-4 py-3" placeholder="000000" />{error && <p className="text-fg-red">{error}</p>}<button disabled={busy || code.length !== 6} className="w-full rounded-xl bg-orange-600 py-3 font-semibold disabled:opacity-85" data-track-private>{t('support.escalation.verifyButton', { defaultValue: 'Verify and continue' })}</button><button type="button" onClick={resend} disabled={busy} className="w-full rounded-xl border border-line-slate-700 py-3 text-fg-slate-strong disabled:opacity-85" data-track-private>{t('support.escalation.resendCode', { defaultValue: 'Resend code' })}</button></form></section>);
  return shell(<section className="rounded-[28px] border border-line-slate-700 bg-surf-slate-900 p-6 text-fg-white"><h1 className="text-3xl font-bold">{t('support.escalation.guestTitle', { defaultValue: 'Talk to OxSteed Support' })}</h1><p className="mt-2 text-fg-slate">{t('support.escalation.guestBody', { defaultValue: 'Start a secure support conversation without signing in.' })}</p><form onSubmit={start} className="mt-6 space-y-4" data-track-private><input required value={name} onChange={(e) => { setName(e.target.value); pendingRequestIdRef.current = null; }} maxLength={255} className="w-full rounded-xl bg-surf-slate-800 px-4 py-3" placeholder={t('support.escalation.namePlaceholder', { defaultValue: 'Your name' })} /><input required type="email" value={email} onChange={(e) => { setEmail(e.target.value); pendingRequestIdRef.current = null; }} maxLength={320} className="w-full rounded-xl bg-surf-slate-800 px-4 py-3" placeholder={t('support.escalation.emailPlaceholder', { defaultValue: 'Email address' })} /><textarea required value={message} onChange={(e) => { setMessage(e.target.value); pendingRequestIdRef.current = null; }} maxLength={5000} rows={6} className="w-full rounded-xl bg-surf-slate-800 px-4 py-3" placeholder={t('support.escalation.messagePlaceholder', { defaultValue: 'How can we help?' })} />{error && <p className="text-fg-red">{error}</p>}<button disabled={busy} className="w-full rounded-xl bg-orange-600 py-3 font-semibold disabled:opacity-85" data-track-private>{t('support.escalation.startButton', { defaultValue: 'Start support conversation' })}</button></form></section>);
}

function normalizeSupportMessages(messages = []) {
  return messages.map((message) => ({
    id: message.id,
    sender: { type: message.is_agent ? 'agent' : 'customer' },
    content: message.content,
    attachmentUrl: message.attachment_url || message.attachmentUrl,
    attachmentName: message.attachment_name || message.attachmentName,
    editedAt: message.edited_at || message.editedAt,
    editCount: message.edit_count || message.editCount || 0,
    readByRecipient: Boolean(message.read_by_recipient || message.readByRecipient),
    readAt: message.read_at || message.readAt,
    messageType: message.message_type || message.messageType,
    timestamp: message.created_at,
  }));
}

function localizeWaitingState(waiting) {
  if (!waiting) return null;
  return {
    ...waiting,
    localDeadline: Date.now() + Number(waiting.remainingSeconds || 0) * 1000,
  };
}

const PageFrame = ({ children }) => (
  <div
    className="min-h-[calc(100vh-140px)] support-escalation-frame"
  >
    <div className="max-w-6xl mx-auto px-4 py-8 md:py-10">{children}</div>
  </div>
);

const Hero = ({ eyebrow, title, body, right }) => (
  <section
    className="rounded-[28px] border p-6 md:p-8 shadow-2xl mb-6 support-escalation-hero"
  >
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.25fr)_320px] gap-6 items-start">
      <div>
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-[0.12em] mb-4 text-fg-orange bg-orange-500/10 border border-line-orange-500/55">
          <Sparkles size={13} />
          {eyebrow}
        </div>
        <h1 className="text-3xl md:text-5xl font-bold tracking-tight text-fg-white mb-3">{title}</h1>
        <p className="text-fg-slate text-base md:text-lg leading-7 max-w-3xl">{body}</p>
      </div>
      {right}
    </div>
  </section>
);

const SideCard = ({ icon: Icon, title, children, tint = 'text-fg-slate' }) => (
  <div className="rounded-3xl border p-5 support-escalation-side-card">
    <div className={`flex items-center gap-2 text-xs font-bold uppercase tracking-[0.1em] mb-3 ${tint}`}>
      <Icon size={14} />
      {title}
    </div>
    {children}
  </div>
);

const StatPill = ({ icon: Icon, label, value }) => (
  <div className="rounded-2xl border px-4 py-3 support-escalation-stat">
    <div className="flex items-center gap-2 text-fg-slate-muted text-[11px] font-bold uppercase tracking-[0.08em]">
      <Icon size={13} />
      {label}
    </div>
    <div className="text-fg-white font-bold text-xl mt-1">{value}</div>
  </div>
);

export default function SupportEscalationPage() {
  const { t } = useTranslation();
  const { user, loading, verificationUnavailable } = useAuth();
  const location = useLocation();
  const handoff = readSupportEscalationHandoff(location);
  if (loading) return <div className="min-h-screen bg-surf-slate-950" />;
  // D-2767: unknown is not guest. Downgrading a signed-in person to the
  // guest support flow on a transient failure misattributes their ticket
  // and can surface a previous guest conversation; recover in place.
  if (!user && verificationUnavailable) {
    return <div className="min-h-screen bg-surf-slate-950 p-6"><SessionRecoveryPanel /></div>;
  }
  return user
    ? <AuthenticatedSupportEscalationPage user={user} handoff={handoff} />
    : <PublicGuestSupport t={t} handoff={handoff} />;
}

function AuthenticatedSupportEscalationPage({ user, handoff }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [phase, setPhase] = useState('checking'); // 'checking' | 'live-chat' | 'ticket' | 'success'
  const [agentsOnline, setAgentsOnline] = useState(0);
  const [ticketId, setTicketId] = useState(null);
  const [liveMessages, setLiveMessages] = useState([]);
  const [liveInput, setLiveInput] = useState('');
  const [liveFile, setLiveFile] = useState(null);
  const [editingMessageId, setEditingMessageId] = useState(null);
  const [editingContent, setEditingContent] = useState('');
  const [liveSending, setLiveSending] = useState(false);
  const [conversationStatus, setConversationStatus] = useState('');
  const [resolutionSummary, setResolutionSummary] = useState('');
  const [review, setReview] = useState(null);
  const [reviewRating, setReviewRating] = useState(0);
  const [reviewNpsScore, setReviewNpsScore] = useState(null);
  const [reviewComment, setReviewComment] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [agentTyping, setAgentTyping] = useState(false);
  const [reopenBusy, setReopenBusy] = useState(false);
  const [assignedAgent, setAssignedAgent] = useState(null);
  const [connectionState, setConnectionState] = useState('checking');
  const [routingError, setRoutingError] = useState(false);
  const [routingNonce, setRoutingNonce] = useState(0);
  const [waiting, setWaiting] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [showNewMessages, setShowNewMessages] = useState(false);
  const [realtimeState, setRealtimeState] = useState('connecting');
  const profileName = user?.name || [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim() || user?.email || '';
  const profileEmail = user?.email || '';
  const [visitorName, setVisitorName] = useState(profileName);
  const [visitorEmail, setVisitorEmail] = useState(profileEmail);
  const [ticketMessage, setTicketMessage] = useState(() => handoff?.prefillMessage || '');
  // Group 1, item 40: the customer picks the topic; accessibility
  // assistance is a first-class topic, routed with its own category.
  const [ticketCategory, setTicketCategory] = useState('support_request');
  const [ticketSubmitting, setTicketSubmitting] = useState(false);
  const [successTicketId, setSuccessTicketId] = useState(null);

  const socketRef = useRef(null);
  const messageListRef = useRef(null);
  const messagesEndRef = useRef(null);
  const ticketIdRef = useRef(null);
  const typingTimerRef = useRef(null);
  const stickToBottomRef = useRef(true);
  const pendingMessageIdRef = useRef(null);
  const pendingRoutingRequestIdRef = useRef(null);

  useEffect(() => {
    ticketIdRef.current = ticketId;
  }, [ticketId]);

  useEffect(() => {
    let active = true;
    const socket = io(realtimeNamespaceUrl('support'), {
      transports: ['websocket', 'polling'],
      reconnection: true,
      // Auth via the httpOnly oxsteed_access cookie (sent on the handshake).
      auth: {},
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setRealtimeState('connected');
      socket.emit('customer:join', {
        userId: user.id,
        visitorEmail: profileEmail,
        visitorName: profileName,
      });
      if (ticketIdRef.current) {
        socket.emit('ticket:join', {
          ticketId: ticketIdRef.current,
          userId: localStorage.getItem('userId'),
        });
      }
    });
    socket.on('disconnect', () => setRealtimeState('reconnecting'));
    socket.on('connect_error', () => setRealtimeState('unavailable'));

    const handleAssignment = (data) => {
      if (data.ticketId !== ticketIdRef.current) return;
      setAssignedAgent({ id: data.agentId, name: data.agentName || t('support.escalation.specialistFallback') });
      setConnectionState('connected');
    };

    socket.on('ticket:assigned', handleAssignment);
    socket.on('agent:assigned', handleAssignment);
    socket.on('agent:joined', handleAssignment);
    socket.on('message:new', (data) => {
      const { ticketId: messageTicketId, sender, content, timestamp, attachmentUrl, attachmentName, messageType } = data;
      if (messageTicketId !== ticketIdRef.current || sender.type !== 'agent') return;
      setLiveMessages((previous) => {
        const duplicate = previous.some((message) => (
          message.sender.type === 'agent'
          && message.content === content
          && message.timestamp === timestamp
        ));
        if (duplicate) return previous;
        return [
          ...previous,
          {
            id: data.messageId || `agent-${Date.now()}`,
            sender,
            content,
            attachmentUrl,
            attachmentName,
            messageType,
            timestamp,
          },
        ];
      });
    });
    socket.on('message:updated', (data) => {
      if (data.ticketId !== ticketIdRef.current) return;
      setLiveMessages((previous) => previous.map((message) => message.id === data.messageId ? {
        ...message,
        content: data.content,
        attachmentUrl: data.attachmentUrl,
        attachmentName: data.attachmentName,
        editedAt: data.editedAt,
        editCount: data.editCount,
      } : message));
    });
    socket.on('ticket:read', (data) => {
      if (data.ticketId !== ticketIdRef.current) return;
      setLiveMessages((previous) => previous.map((message) => message.sender.type === 'agent'
        ? { ...message, readByRecipient: true, readAt: data.readAt || new Date().toISOString() }
        : message));
    });
    socket.on('agent:typing-indicator', (data) => {
      if (data.ticketId === ticketIdRef.current) setAgentTyping(Boolean(data.isTyping));
    });
    socket.on('ticket:status-changed', (data) => {
      if (data.ticketId === ticketIdRef.current) {
        setConversationStatus(data.status || '');
        setResolutionSummary(data.resolutionSummary || '');
      }
    });

    const connect = async () => {
      try {
        const statusResponse = await api.get('/support-routing/status');
        if (!active) return;
        const onlineCount = statusResponse.data.liveAvailableAgents ?? statusResponse.data.agents ?? 0;
        setAgentsOnline(onlineCount);
        setConnectionState('connecting');
        const response = await api.post('/support-routing/connect', {
          accessRequestId: handoff?.accessRequestId || undefined,
        });
        if (!active) return;

        const nextTicketId = response.data.ticketId;
        ticketIdRef.current = nextTicketId;
        setTicketId(nextTicketId);
        setAssignedAgent(response.data.assignedAgent || null);
        setLiveMessages(normalizeSupportMessages(response.data.messages));
        setConversationStatus(response.data.status || '');
        setResolutionSummary(response.data.resolution_summary || response.data.resolutionSummary || '');
        setReview(response.data.review || null);
        const connected = response.data.routedTo === 'agent';
        const nextWaiting = localizeWaitingState(response.data.waiting);
        setWaiting(connected ? null : nextWaiting);
        if (!connected) setAgentsOnline(0);
        setRoutingError(false);
        setConnectionState(connected ? 'connected' : 'queued');
        setPhase(connected || nextWaiting?.state === 'waiting' ? 'live-chat' : 'ticket');
        socket.emit('ticket:join', {
          ticketId: nextTicketId,
          userId: user.id,
        });
      } catch (err) {
        if (active) {
          // D-3152: routing failure is named; agent count is unknown
          // (dash), never a false zero beside the ticket fallback.
          setRoutingError(true);
          setAgentsOnline(null);
          setWaiting(null);
          setConnectionState('failed');
          setPhase('ticket');
        }
      }
    };

    connect();
    return () => {
      active = false;
      socket.disconnect();
      if (socketRef.current === socket) socketRef.current = null;
    };
  }, [profileEmail, profileName, t, user.id, routingNonce]);

  useEffect(() => {
    if (phase !== 'live-chat' || connectionState !== 'queued') return undefined;
    let active = true;
    let connecting = false;
    const retryLiveRouting = async () => {
      if (connecting) return;
      try {
        const statusResponse = await api.get('/support-routing/status');
        if (!active) return;
        const available = statusResponse.data.liveAvailableAgents ?? statusResponse.data.agents ?? 0;
        setAgentsOnline(available);
        if (available < 1) return;
        connecting = true;
        const response = await api.post('/support-routing/connect', {
          accessRequestId: handoff?.accessRequestId || undefined,
        });
        if (!active) return;
        if (response.data.routedTo !== 'agent') {
          setAgentsOnline(0);
          return;
        }
        const nextTicketId = response.data.ticketId;
        ticketIdRef.current = nextTicketId;
        setTicketId(nextTicketId);
        setAssignedAgent(response.data.assignedAgent || null);
        setLiveMessages(normalizeSupportMessages(response.data.messages));
        setConversationStatus(response.data.status || '');
        setResolutionSummary(response.data.resolution_summary || response.data.resolutionSummary || '');
        setReview(response.data.review || null);
        setWaiting(null);
        setConnectionState('connected');
        setPhase('live-chat');
        socketRef.current?.emit('ticket:join', { ticketId: nextTicketId, userId: user.id });
      } catch (err) {
        console.error('Live support retry failed:', err);
      } finally {
        connecting = false;
      }
    };
    retryLiveRouting();
    // Cost audit 2026-11-13 P5: the 5s live-routing retry used to run
    // with the tab hidden. It now skips hidden tabs and retries once on
    // return to visible (retryLiveRouting is guarded against overlap).
    const timer = window.setInterval(() => { if (document.visibilityState !== 'hidden') retryLiveRouting(); }, 5_000);
    const onVisible = () => { if (document.visibilityState === 'visible') retryLiveRouting(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [connectionState, phase, user.id]);

  useEffect(() => {
    if (connectionState !== 'queued' || !waiting?.localDeadline) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [connectionState, waiting?.localDeadline]);

  useEffect(() => {
    if (connectionState !== 'queued' || !waiting?.localDeadline || waiting.localDeadline > now) return;
    setAgentsOnline(0);
    setConnectionState('unavailable');
    setPhase('ticket');
  }, [connectionState, now, waiting?.localDeadline]);

  useEffect(() => {
    if (!ticketId) return undefined;
    // Cost audit 2026-11-13 P5: the 10s conversation sync used to run
    // with the tab hidden and after resolution. It now skips hidden tabs,
    // refreshes once on return to visible, and stops at a terminal status.
    if (['resolved', 'closed'].includes(conversationStatus)) return undefined;

    let active = true;
    const syncConversation = async () => {
      try {
        const response = await api.get(`/support/conversations/${ticketId}`);
        if (!active) return;
        const conversation = response.data.data;
        setLiveMessages(normalizeSupportMessages(conversation.messages));
        setConversationStatus(conversation.status || '');
        setResolutionSummary(conversation.resolution_summary || conversation.resolutionSummary || '');
        setReview(conversation.review || null);
        if (conversation.agent_id) {
          setAssignedAgent({
            id: conversation.agent_id,
            name: conversation.agent_name || t('support.escalation.specialistFallback'),
          });
          setWaiting(null);
          setConnectionState('connected');
        } else if (conversation.status === 'waiting_for_agent') {
          const expiresAt = conversation.live_wait_expires_at
            ? new Date(conversation.live_wait_expires_at).getTime()
            : Date.now();
          setWaiting({
            state: conversation.live_wait_ended_at || expiresAt <= Date.now() ? 'message' : 'waiting',
            remainingSeconds: Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)),
            expiresAt: conversation.live_wait_expires_at,
            localDeadline: expiresAt,
          });
          setConnectionState('queued');
        }
      } catch (err) {
        console.error('Failed to refresh support conversation:', err);
      }
    };

    const intervalId = window.setInterval(() => { if (document.visibilityState !== 'hidden') syncConversation(); }, 10000);
    const onVisible = () => { if (document.visibilityState === 'visible') syncConversation(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [ticketId, conversationStatus]);

  useEffect(() => {
    if (stickToBottomRef.current) {
      const cancelScroll = scheduleChatScroll(messageListRef.current);
      setShowNewMessages(false);
      if (ticketId) socketRef.current?.emit('ticket:read', { ticketId });
      return cancelScroll;
    } else if (liveMessages.length > 0) {
      setShowNewMessages(true);
    }
    if (ticketId) socketRef.current?.emit('ticket:read', { ticketId });
  }, [liveMessages, ticketId]);

  useEffect(() => {
    stickToBottomRef.current = true;
  }, [ticketId]);

  useEffect(() => () => {
    window.clearTimeout(typingTimerRef.current);
    socketRef.current?.emit('customer:typing', { ticketId: ticketIdRef.current, isTyping: false });
  }, [ticketId]);

  const handleSendLiveMessage = useCallback(async () => {
    const content = liveInput.trim();
    if ((!content && !liveFile) || !ticketId || ['resolved', 'closed'].includes(conversationStatus)) return;

    setLiveSending(true);
    try {
      const body = new FormData();
      if (content) body.append('message', content);
      if (liveFile) body.append('file', liveFile);
      const clientMessageId = pendingMessageIdRef.current || createMessageRequestId();
      pendingMessageIdRef.current = clientMessageId;
      body.append('clientMessageId', clientMessageId);
      const response = await api.post(`/support/conversations/${ticketId}/message`, body);
      pendingMessageIdRef.current = null;

      setLiveMessages((prev) => [
        ...prev,
        {
          id: response.data.data?.id || `customer-${Date.now()}`,
          sender: { type: 'customer' },
          content: response.data.data?.content || content || 'Attachment',
          attachmentUrl: response.data.data?.attachment_url,
          attachmentName: response.data.data?.attachment_name,
          messageType: response.data.data?.message_type || 'text',
          editedAt: response.data.data?.edited_at,
          timestamp: response.data.data?.created_at || new Date().toISOString(),
        },
      ]);
      setLiveInput('');
      setLiveFile(null);
    } catch (err) {
      console.error('Live support message failed:', err);
      toast.error(t('support.escalation.ticketError', { defaultValue: 'Could not send your support message.' }));
    } finally {
      setLiveSending(false);
    }
  }, [conversationStatus, liveFile, liveInput, ticketId, t]);

  const downloadConversation = async () => {
    if (!ticketId) return;
    setDownloadBusy(true);
    try {
      const response = await api.get(`/support/conversations/${ticketId}/download`, { responseType: 'blob' });
      const url = URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `oxsteed-support-${ticketId.slice(0, 8)}.txt`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(t('support.escalation.downloadError', { defaultValue: 'Could not download this conversation.' }));
    } finally { setDownloadBusy(false); }
  };

  const editCustomerMessage = async (messageId) => {
    const content = editingContent.trim();
    if (!content || !ticketId) return;
    setLiveSending(true);
    try {
      await api.put(`/support/conversations/${ticketId}/messages/${messageId}`, { content });
      setLiveMessages((previous) => previous.map((message) => message.id === messageId ? {
        ...message,
        content,
        editedAt: new Date().toISOString(),
        editCount: (message.editCount || 0) + 1,
      } : message));
      setEditingMessageId(null); setEditingContent('');
    } catch (err) {
      toast.error(t('support.escalation.editError', { defaultValue: 'This message can no longer be edited.' }));
    } finally { setLiveSending(false); }
  };

  const handleLiveInputChange = (event) => {
    const value = event.target.value;
    setLiveInput(value);
    if (!ticketId || ['resolved', 'closed'].includes(conversationStatus)) return;
    socketRef.current?.emit('customer:typing', { ticketId, isTyping: Boolean(value.trim()) });
    window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      socketRef.current?.emit('customer:typing', { ticketId, isTyping: false });
    }, 1500);
  };

  const reopenConversation = async () => {
    if (!ticketId || conversationStatus !== 'resolved' || reopenBusy) return;
    setReopenBusy(true);
    try {
      const response = await api.post(`/support/conversations/${ticketId}/reopen`);
      setConversationStatus(response.data.data?.status || 'reopened');
      setWaiting(null);
    } catch (err) {
      toast.error(t('support.escalation.reopenError', { defaultValue: 'Could not reopen this conversation.' }));
    } finally { setReopenBusy(false); }
  };

  const submitConversationReview = async (event) => {
    event.preventDefault();
    if (!ticketId || !reviewRating) return;
    setReviewBusy(true);
    try {
      const response = await api.post(`/support/conversations/${ticketId}/review`, { rating: reviewRating, npsScore: reviewNpsScore, comment: reviewComment });
      setReview(response.data.data); setReviewComment('');
    } catch (err) {
      toast.error(t('support.escalation.reviewError', { defaultValue: 'Could not save your review.' }));
    } finally { setReviewBusy(false); }
  };

  const handleSubmitTicket = async (event) => {
    event.preventDefault();
    if (!visitorName.trim() || !visitorEmail.trim() || !ticketMessage.trim()) {
      toast.error(t('support.escalation.ticketError', { defaultValue: 'Please complete the required escalation fields.' }));
      return;
    }

    setTicketSubmitting(true);
    try {
      const clientRequestId = ticketId
        ? null
        : (pendingRoutingRequestIdRef.current || createMessageRequestId());
      if (clientRequestId) pendingRoutingRequestIdRef.current = clientRequestId;
      const response = ticketId
        ? await api.post(`/support/conversations/${ticketId}/message`, { message: ticketMessage, clientMessageId: createMessageRequestId() })
        : await api.post('/support-routing/conversations', {
          customerId: user.id,
          visitorEmail,
          visitorName,
          message: ticketMessage,
          category: ticketCategory,
          priority: 'normal',
          clientRequestId,
          accessRequestId: handoff?.accessRequestId || undefined,
          // G1-B7: booking-linked support — the server validates both ids
          // against the caller's own booking/job and stores them on the
          // conversation for the support workspace.
          jobId: handoff?.jobId || undefined,
          bookingId: handoff?.bookingId || undefined,
          // G1-D14: tool-rental booking linkage (BIGSERIAL id, renter only).
          toolBookingId: handoff?.toolBookingId || undefined,
        });

      localStorage.setItem('oxs:visitorName', visitorName);
      localStorage.setItem('oxs:visitorEmail', visitorEmail);

      setSuccessTicketId(ticketId || response.data.ticketId);
      setPhase('success');
      pendingRoutingRequestIdRef.current = null;
    } catch (err) {
      console.error('Ticket error:', err);
      toast.error(t('support.escalation.ticketError'));
    } finally {
      setTicketSubmitting(false);
    }
  };

  const waitRemainingSeconds = waiting?.localDeadline
    ? Math.max(0, Math.ceil((waiting.localDeadline - now) / 1000))
    : 0;

  const handleClose = () => {
    if (socketRef.current) socketRef.current.disconnect();
    if (handoff?.returnTo) {
      navigate(handoff.returnTo);
      return;
    }
    navigate(-1);
  };

  const supportModeLabel = connectionState === 'connected'
    ? t('support.escalation.connected', { defaultValue: 'Connected' })
    : connectionState === 'queued'
      ? t('support.escalation.queued', { defaultValue: 'Queued' })
      : t('support.escalation.matching', { defaultValue: 'Matching' });
  const supportPartyName = assignedAgent?.name
    || (connectionState === 'queued'
      ? t('support.escalation.queueName', { defaultValue: 'Support queue' })
      : t('support.escalation.agentWaiting'));
  const supportConnectionText = connectionState === 'connected'
    ? t('support.escalation.connectedStatus', { defaultValue: 'Conversation ready' })
    : connectionState === 'queued'
      ? t('support.escalation.queuedStatus', { defaultValue: 'Waiting for the next available specialist' })
      : t('support.escalation.preparingStatus', { defaultValue: 'Preparing your secure conversation' });
  const emptyConversationText = connectionState === 'queued'
    ? t('support.escalation.queuedDescription', { defaultValue: 'Send your issue now. It will be waiting for the specialist who accepts your conversation.' })
    : t('support.escalation.readyDescription', { defaultValue: 'Send the first message so the specialist sees the issue context immediately.' });

  return (
    <>
      <PageMeta
        title={t('support.escalation.pageTitle')}
        description={t('support.escalation.pageDesc')}
      />
      <Navbar />

      <main className="flex-1 support-escalation-page">
        {phase === 'checking' && (
          <PageFrame>
            <Hero
              eyebrow={t('support.escalation.eyebrow')}
              title={t('support.escalation.checking', { defaultValue: 'Checking specialist availability' })}
              body={t('support.escalation.checkingDesc', { defaultValue: 'We are checking whether a live support specialist is available right now or whether we should route this into a priority support ticket.' })}
              right={(
                <div className="rounded-3xl border p-5 support-escalation-inline-card">
                  <div className="w-16 h-16 bg-orange-500/20 rounded-full flex items-center justify-center mb-4">
                    <div className="w-10 h-10 border-4 border-line-orange-500/65 border-t-orange-500 rounded-full animate-spin" />
                  </div>
                  <p className="text-fg-white font-semibold">{t('support.escalation.routingTitle')}</p>
                  <p className="text-fg-slate-muted text-sm mt-2 leading-6">
                    {t('support.escalation.routingBody')}
                  </p>
                </div>
              )}
            />

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <StatPill icon={Users} label={t('support.escalation.availableForLiveChat', { defaultValue: 'Available for live chat' })} value={agentsOnline ?? '—'} />
              <StatPill icon={Clock} label={t('support.escalation.escalationMode')} value={t('support.escalation.autoRoute')} />
              <StatPill icon={ShieldCheck} label={t('support.escalation.coverage')} value={t('support.escalation.liveOrTicket')} />
            </div>
          </PageFrame>
        )}

        {phase === 'live-chat' && (
          <PageFrame>
            <Hero
              eyebrow={connectionState === 'queued' ? t('support.liveWait.title') : t('support.escalation.liveEyebrow')}
              title={connectionState === 'queued' ? t('support.liveWait.title') : t('support.escalation.liveTitle')}
              body={connectionState === 'queued' ? t('support.liveWait.body') : t('support.escalation.liveBody')}
              right={(
                <div className="grid gap-3">
                  <StatPill icon={Users} label={t('support.escalation.availableForLiveChat', { defaultValue: 'Available for live chat' })} value={agentsOnline ?? '—'} />
                  <StatPill icon={MessageSquare} label={t('support.escalation.conversationType')} value={t('support.escalation.liveChat')} />
                  <StatPill icon={ShieldCheck} label={t('support.escalation.supportMode')} value={supportModeLabel} />
                </div>
              )}
            />

            {connectionState === 'queued' && (
              <section className="mb-6 rounded-3xl border border-line-orange-500/60 bg-orange-500/10 p-5 text-fg-white" role="status">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-lg font-semibold">{t('support.liveWait.title')}</h2>
                    <p className="mt-1 text-sm text-fg-slate">{t('support.liveWait.body')}</p>
                  </div>
                  <div className="text-3xl font-bold tabular-nums text-fg-orange" role="timer" aria-label={t('support.liveWait.title')}>
                    {Math.floor(waitRemainingSeconds / 60)}:{String(waitRemainingSeconds % 60).padStart(2, '0')}
                  </div>
                </div>
              </section>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-6 items-start">
              <section className="rounded-[28px] border overflow-hidden shadow-2xl support-escalation-conversation">
                <div className="px-6 py-4 border-b border-line-slate-700/90 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className={`w-3 h-3 rounded-full ${connectionState === 'connected' ? 'bg-green-400' : 'bg-orange-400 animate-pulse'}`} />
                    <div>
                      <p className="text-fg-white font-semibold">
                        {supportPartyName}
                      </p>
                      <p className="text-fg-slate-muted text-xs">
                        {supportConnectionText}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {conversationStatus === 'resolved' && <button type="button" onClick={reopenConversation} disabled={reopenBusy} className="inline-flex items-center gap-2 rounded-xl border border-line-orange-500/75 px-3 py-2 text-sm text-fg-orange-strong hover:border-line-orange-400 disabled:opacity-85" data-track-private>{reopenBusy ? t('support.escalation.reopening', { defaultValue: 'Reopening…' }) : t('support.escalation.reopen', { defaultValue: 'Reopen conversation' })}</button>}
                    <button type="button" onClick={downloadConversation} disabled={downloadBusy || !ticketId} className="inline-flex items-center gap-2 rounded-xl border border-line-slate-700 px-3 py-2 text-sm text-fg-slate-strong hover:border-line-orange-500 disabled:opacity-85" data-track-private>
                      <Download size={16} />{downloadBusy ? t('support.escalation.downloading', { defaultValue: 'Preparing…' }) : t('support.escalation.download', { defaultValue: 'Download' })}
                    </button>
                  </div>
                  <button
                    onClick={handleClose}
                    className="p-2 text-fg-slate-muted hover:text-fg-white rounded-xl hover:bg-surf-slate-800 transition"
                    aria-label={t('common.close')} data-track-private
                  >
                    <X size={20} aria-hidden="true" />
                  </button>
                </div>
                {realtimeState !== 'connected' && <div className="mx-6 mt-4 rounded-xl border border-line-amber-500/65 bg-amber-500/10 px-3 py-2 text-sm text-fg-amber-strong" role="status" aria-live="polite">
                  {realtimeState === 'unavailable' ? t('support.escalation.realtimeUnavailable') : t('support.escalation.realtimeReconnecting')}
                </div>}

                <div
                  ref={messageListRef}
                  onScroll={(event) => {
                    const element = event.currentTarget;
                    const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 120;
                    stickToBottomRef.current = nearBottom;
                    if (nearBottom) setShowNewMessages(false);
                  }}
                  className="h-[520px] overflow-y-auto px-6 py-5 space-y-4 bg-surf-slate-950/30"
                >
                  {showNewMessages && <button type="button" onClick={() => { stickToBottomRef.current = true; setShowNewMessages(false); scheduleChatScroll(messageListRef.current); }} className="sticky top-2 z-10 mx-auto block rounded-full border border-line-orange-500/75 bg-surf-slate-900 px-3 py-1.5 text-xs font-semibold text-fg-orange-strong shadow-lg" data-track-private>{t('support.escalation.newMessages', { defaultValue: 'New messages' })} ↓</button>}
                  {liveMessages.length === 0 ? (
                    <div className="h-full flex items-center justify-center text-center">
                      <div>
                        <p className="text-fg-slate font-medium">{t('support.escalation.noMessages')}</p>
                        <p className="text-fg-slate-muted text-sm mt-2">{emptyConversationText}</p>
                        {ticketId && (
                          <p className="text-fg-slate text-xs mt-3">#{ticketId}</p>
                        )}
                      </div>
                    </div>
                  ) : (
                    liveMessages.map((msg, idx) => {
                      const isCustomerMessage = msg.sender.type === 'customer';
                      const canEdit = isCustomerMessage && msg.content && !['resolved', 'closed'].includes(conversationStatus)
                        && Date.now() - new Date(msg.timestamp).getTime() < 15 * 60 * 1000;
                      return <div key={msg.id || idx} className={`flex ${isCustomerMessage ? 'justify-end' : 'justify-start'}`}>
                        <div
                          className={`max-w-md px-4 py-3 rounded-2xl ${
                            msg.sender.type === 'customer'
                              ? 'bg-solid-orange text-on-solid'
                              : msg.sender.type === 'system'
                              ? 'bg-surf-slate-800 text-fg-slate italic'
                              : 'bg-surf-slate-800 text-fg-slate-strong'
                          }`}
                        >
                          {msg.attachmentUrl && <a href={msg.attachmentUrl} download={msg.attachmentName || undefined} target="_blank" rel="noreferrer" className="group relative mb-2 block w-fit" aria-label={`${t('support.escalation.downloadAttachment', { defaultValue: 'Download' })} ${msg.attachmentName || t('support.escalation.attachImage', { defaultValue: 'support attachment' })}`} data-track-private><img src={msg.attachmentUrl} alt={msg.attachmentName || t('support.escalation.attachImage', { defaultValue: 'Support attachment' })} onLoad={() => { if (stickToBottomRef.current) scheduleChatScroll(messageListRef.current, 'auto'); }} className="max-h-64 max-w-full rounded-xl object-contain transition group-hover:opacity-90" /><span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-lg bg-surf-slate-950/85 px-2 py-1 text-[11px] font-semibold text-fg-white opacity-0 shadow transition group-hover:opacity-100 group-focus-visible:opacity-100"><Download size={12} /> {t('support.escalation.downloadAttachment', { defaultValue: 'Download' })}</span></a>}
                          {editingMessageId === msg.id ? <div className="space-y-2"><textarea value={editingContent} onChange={(event) => setEditingContent(event.target.value)} maxLength={5000} rows={3} className="w-full rounded-xl bg-surf-slate-900 px-3 py-2 text-fg-white" /><div className="flex gap-2"><button type="button" onClick={() => editCustomerMessage(msg.id)} disabled={liveSending || !editingContent.trim()} className="rounded-lg bg-veil/20 px-3 py-1.5 text-xs font-semibold" data-track-private>{t('common.save', { defaultValue: 'Save' })}</button><button type="button" onClick={() => setEditingMessageId(null)} className="rounded-lg px-3 py-1.5 text-xs text-fg-white/85" data-track-private>{t('common.cancel', { defaultValue: 'Cancel' })}</button></div></div> : <>{msg.content && <p className="break-words leading-6 whitespace-pre-wrap">{msg.content}</p>}{msg.editedAt && <span className="mt-2 block text-xs opacity-70">{t('support.escalation.edited', { defaultValue: 'Edited' })}</span>}{canEdit && <button type="button" onClick={() => { setEditingMessageId(msg.id); setEditingContent(msg.content); }} className="mt-2 inline-flex items-center gap-1 text-xs opacity-75 hover:opacity-100" data-track-private><Pencil size={12} />{t('support.escalation.edit', { defaultValue: 'Edit' })}</button>}</>}
                          {msg.readByRecipient && msg.sender.type === 'customer' && <span className="mt-2 block text-right text-[11px] opacity-70">{t('support.escalation.read', { defaultValue: 'Read' })}</span>}
                          {msg.timestamp && (
                            <span className="text-xs opacity-70 mt-2 block">
                              {new Date(msg.timestamp).toLocaleTimeString(i18n.language || 'en', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          )}
                        </div>
                      </div>;
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {['resolved', 'closed'].includes(conversationStatus) && <div className="px-6 pt-4"><ResolutionSummary t={t} summary={resolutionSummary} /><ConversationReviewForm t={t} review={review} rating={reviewRating} setRating={setReviewRating} npsScore={reviewNpsScore} setNpsScore={setReviewNpsScore} comment={reviewComment} setComment={setReviewComment} busy={reviewBusy} onSubmit={submitConversationReview} /></div>}
                {agentTyping && <p className="px-6 pt-3 text-xs text-fg-slate-muted" role="status">{t('support.escalation.agentTyping', { defaultValue: 'A support agent is typing…' })}</p>}
                {liveFile && <div className="px-6 pt-3 text-sm text-fg-orange-strong">{liveFile.name}</div>}
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    handleSendLiveMessage();
                  }}
                  className="px-6 py-4 border-t border-line-slate-700/90 flex gap-3 bg-surf-slate-900/70" data-track-private
                >
                  <label className="cursor-pointer rounded-2xl border border-line-slate-700 px-3 py-3 text-fg-slate hover:border-line-orange-500" title={t('support.escalation.attachImage', { defaultValue: 'Attach image' })}>
                    <Paperclip size={20} />
                    <input type="file" accept="image/jpeg,image/png,image/gif,image/webp" className="hidden" onChange={(event) => setLiveFile(event.target.files?.[0] || null)} />
                  </label>
                  <input
                    type="text"
                    value={liveInput}
                    onChange={handleLiveInputChange}
                    placeholder={t('support.escalation.messagePlaceholder')}
                    className="flex-1 bg-surf-slate-800 border border-line-slate-700 rounded-2xl px-4 py-3 text-fg-white placeholder:text-fg-slate-muted focus:outline-none focus:border-line-orange-500 transition"
                    disabled={liveSending || !ticketId || ['resolved', 'closed'].includes(conversationStatus)}
                  />
                  <button
                    type="submit"
                    disabled={liveSending || !ticketId || ['resolved', 'closed'].includes(conversationStatus) || (!liveInput.trim() && !liveFile)}
                    className="bg-solid-orange hover:bg-solid-orange-hover text-on-solid p-3 rounded-2xl transition disabled:opacity-85 flex-shrink-0"
                    aria-label={t('common.send')} data-track-private
                  >
                    <Send size={20} />
                  </button>
                </form>
              </section>

              <div className="grid gap-4">
                <SideCard icon={ShieldCheck} title={t('support.escalation.bestUseTitle')} tint="text-fg-orange">
                  <ul className="text-fg-slate text-sm leading-7 pl-5 list-disc">
                    <li>{t('support.escalation.bestUsePayment')}</li>
                    <li>{t('support.escalation.bestUseSafety')}</li>
                    <li>{t('support.escalation.bestUseUrgent')}</li>
                  </ul>
                </SideCard>

                <SideCard icon={FileText} title={t('support.escalation.fasterTitle')} tint="text-fg-sky">
                  <ul className="text-fg-slate-muted text-sm leading-7 pl-5 list-disc">
                    <li>{t('support.escalation.fasterIssue')}</li>
                    <li>{t('support.escalation.fasterIdentifiers')}</li>
                    <li>{t('support.escalation.fasterHistory')}</li>
                  </ul>
                </SideCard>
              </div>
            </div>
          </PageFrame>
        )}

        {phase === 'ticket' && (
          <PageFrame>
            {routingError && <div className="mb-4"><SectionLoadError onRetry={() => setRoutingNonce((n) => n + 1)} /></div>}
            <Hero
              eyebrow={t('support.escalation.ticketEyebrow')}
              title={routingError ? t('common.sectionLoadFailed') : t('support.escalation.noAgentsTitle')}
              body={routingError ? t('support.escalation.noAgentsMessage') : t('support.escalation.noAgentsMessage')}
              right={(
                <div className="grid gap-3">
                  <StatPill icon={Users} label={t('support.escalation.availableForLiveChat', { defaultValue: 'Available for live chat' })} value={agentsOnline ?? '—'} />
                  <StatPill icon={Clock} label={t('support.escalation.routingMode')} value={t('support.escalation.ticketFallback')} />
                  <StatPill icon={Mail} label={t('support.escalation.responseChannel')} value={t('support.escalation.emailUpdates')} />
                </div>
              )}
            />

            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-6 items-start">
              <section className="rounded-[28px] border p-6 md:p-8 shadow-2xl support-escalation-ticket">
                {handoff?.isFromProfile && (
                  <div className="mb-6 rounded-3xl border border-line-violet-500/65 bg-violet-500/10 p-5">
                    <p className="font-semibold text-fg-violet-strong">
                      {t('support.escalation.profileHandoffTitle', { defaultValue: 'Continuing from a profile chat' })}
                    </p>
                    <p className="mt-1 text-sm text-fg-slate">
                      {t('support.escalation.profileHandoffBody', {
                        defaultValue: 'OxSteed on the profile is AI-only. This page connects you with platform support.',
                        name: handoff.helperName || '',
                      })}
                    </p>
                    {(handoff.helperName || handoff.helperId || handoff.businessId) && (
                      <p className="mt-2 text-xs text-fg-violet/90">
                        {handoff.helperName
                          ? t('support.escalation.profileHandoffContext', {
                              defaultValue: 'Profile: {{name}}',
                              name: handoff.helperName,
                            })
                          : ''}
                        {handoff.helperId ? ` · helperId ${handoff.helperId}` : ''}
                        {handoff.businessId ? ` · businessId ${handoff.businessId}` : ''}
                      </p>
                    )}
                    {handoff.returnTo && (
                      <button
                        type="button"
                        onClick={() => navigate(handoff.returnTo)}
                        className="mt-3 text-sm font-semibold text-fg-violet-strong underline hover:text-fg-white" data-track-private
                      >
                        {t('support.escalation.returnToProfile', { defaultValue: 'Return to profile' })}
                      </button>
                    )}
                  </div>
                )}

                <div className="flex items-start gap-4 p-5 rounded-3xl border mb-6 support-escalation-ticket-notice">
                  <AlertCircle className="text-fg-orange-muted flex-shrink-0 mt-1" size={24} />
                  <div>
                    <h2 className="text-fg-white font-semibold text-lg mb-2">{t('support.escalation.ticketFormTitle')}</h2>
                    <p className="text-fg-slate leading-7">{t('support.escalation.ticketCTA')}</p>
                    {/* G1-B7: the booking or job this ticket is about, carried
                        in from the booking/job detail page. Display only. */}
                    {(handoff?.jobId || handoff?.bookingId || handoff?.toolBookingId) && (
                      <p className="mt-2 text-sm leading-6 text-fg-orange-strong" role="status">
                        {handoff.bookingLabel
                          ? t('support.escalation.bookingHelpContext', { label: handoff.bookingLabel })
                          : t('support.escalation.bookingHelpContextGeneric')}
                      </p>
                    )}
                  </div>
                </div>

                <form onSubmit={handleSubmitTicket} className="space-y-5" data-track-private>
                  <div>
                    <label className="block text-fg-slate text-sm font-medium mb-2">
                      {t('support.escalation.topicLabel')} <span className="text-fg-red-muted">*</span>
                    </label>
                    <select
                      value={ticketCategory}
                      onChange={(event) => setTicketCategory(event.target.value)}
                      className="w-full bg-surf-slate-800 border border-line-slate-700 rounded-2xl px-4 py-3 text-fg-white focus:outline-none focus:border-line-orange-500 transition"
                    >
                      <option value="support_request">{t('support.escalation.topicGeneral')}</option>
                      <option value="billing">{t('support.escalation.topicBilling')}</option>
                      <option value="technical">{t('support.escalation.topicTechnical')}</option>
                      <option value="account">{t('support.escalation.topicAccount')}</option>
                      <option value="accessibility">{t('support.escalation.topicAccessibility')}</option>
                    </select>
                    <p className="text-fg-slate-muted text-xs mt-2">
                      {t('support.escalation.topicAccessibilityHint')}
                    </p>
                  </div>

                  <div>
                    <label className="block text-fg-slate text-sm font-medium mb-2">
                      {t('support.escalation.nameLabel')} <span className="text-fg-red-muted">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={visitorName}
                      readOnly
                      placeholder={t('support.escalation.namePlaceholder')}
                      className="w-full bg-surf-slate-800 border border-line-slate-700 rounded-2xl px-4 py-3 text-fg-white placeholder:text-fg-slate-muted focus:outline-none focus:border-line-orange-500 transition"
                    />
                  </div>

                  <div>
                    <label className="block text-fg-slate text-sm font-medium mb-2">
                      {t('support.escalation.emailLabel')} <span className="text-fg-red-muted">*</span>
                    </label>
                    <input
                      type="email"
                      required
                      value={visitorEmail}
                      readOnly
                      placeholder={t('support.escalation.emailPlaceholder')}
                      className="w-full bg-surf-slate-800 border border-line-slate-700 rounded-2xl px-4 py-3 text-fg-white placeholder:text-fg-slate-muted focus:outline-none focus:border-line-orange-500 transition"
                    />
                  </div>

                  <div>
                    <label className="block text-fg-slate text-sm font-medium mb-2">
                      {t('support.escalation.messageLabel')} <span className="text-fg-red-muted">*</span>
                    </label>
                    <textarea
                      required
                      value={ticketMessage}
                      onChange={(event) => setTicketMessage(event.target.value)}
                      maxLength={5000}
                      placeholder={t('support.escalation.messagePlaceholder')}
                      rows={7}
                      className="w-full bg-surf-slate-800 border border-line-slate-700 rounded-2xl px-4 py-3 text-fg-white placeholder:text-fg-slate-muted focus:outline-none focus:border-line-orange-500 transition resize-none"
                    />
                    <p className="text-fg-slate-muted text-xs mt-2">
                      {ticketMessage.length}/5000 {t('common.characters')}
                    </p>
                  </div>

                  <button
                    type="submit"
                    disabled={ticketSubmitting}
                    className="w-full bg-solid-orange hover:bg-solid-orange-hover text-on-solid font-semibold py-3.5 rounded-2xl transition disabled:opacity-85 disabled:cursor-not-allowed" data-track-private
                  >
                    {ticketSubmitting ? (
                      <>
                        <span className="inline-block animate-spin mr-2">⏳</span>
                        {t('common.sending')}
                      </>
                    ) : (
                      t('support.escalation.submitButton')
                    )}
                  </button>
                </form>

                <button
                  onClick={handleClose}
                  className="w-full mt-4 px-4 py-3 text-fg-slate-muted hover:text-fg-slate-strong rounded-2xl border border-line-slate-700 hover:border-line-slate-600 transition" data-track-private
                >
                  {t('common.close')}
                </button>
              </section>

              <div className="grid gap-4">
                <SideCard icon={Phone} title={t('support.escalation.directContactTitle', { defaultValue: 'Need a faster response?' })} tint="text-fg-orange">
                  <p className="text-fg-slate text-sm leading-6">
                    {t('support.escalation.directContactBody', { defaultValue: 'When no specialist is available, call or text OxSteed Support directly.' })}
                  </p>
                  <div className="grid grid-cols-2 gap-2 mt-4">
                    <a
                      href="tel:+19374085169"
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-solid-orange px-3 py-2.5 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover" data-track-private
                    >
                      <Phone size={15} />
                      {t('support.escalation.callSupport', { defaultValue: 'Call' })}
                    </a>
                    <a
                      href="sms:+19374085169"
                      className="inline-flex items-center justify-center gap-2 rounded-xl border border-line-slate-700 px-3 py-2.5 text-sm font-semibold text-fg-white transition hover:border-line-orange-500" data-track-private
                    >
                      <MessageSquare size={15} />
                      {t('support.escalation.textSupport', { defaultValue: 'Text' })}
                    </a>
                  </div>
                  <a href="tel:+19374085169" className="block mt-3 text-center text-fg-orange text-sm font-semibold hover:text-fg-orange-strong" data-track-private>
                    {OXSTEED_SUPPORT_PHONE}
                  </a>
                </SideCard>
                <SideCard icon={ShieldCheck} title={t('support.escalation.afterSubmitTitle')} tint="text-fg-orange">
                  <ul className="text-fg-slate text-sm leading-7 pl-5 list-disc">
                    <li>{t('support.escalation.afterSubmitTracked')}</li>
                    <li>{t('support.escalation.afterSubmitEmail')}</li>
                    <li>{t('support.escalation.afterSubmitIdentifier')}</li>
                  </ul>
                </SideCard>

                <SideCard icon={FileText} title={t('support.escalation.includeTitle')} tint="text-fg-sky">
                  <ul className="text-fg-slate-muted text-sm leading-7 pl-5 list-disc">
                    <li>{t('support.escalation.includeWhat')}</li>
                    <li>{t('support.escalation.includeIds')}</li>
                    <li>{t('support.escalation.includeWhy')}</li>
                  </ul>
                </SideCard>
              </div>
            </div>
          </PageFrame>
        )}

        {phase === 'success' && (
          <PageFrame>
            <div className="max-w-2xl mx-auto">
              <section
                className="rounded-[32px] border p-8 text-center shadow-2xl support-escalation-success"
              >
                <div className="w-16 h-16 bg-green-500/20 rounded-full flex items-center justify-center mx-auto mb-4">
                  <CheckCircle className="text-fg-green-muted" size={32} />
                </div>
                <h2 className="text-fg-white font-semibold text-3xl mb-3">
                  {t('support.escalation.successTitle')}
                </h2>
                <p className="text-fg-slate mb-3 leading-7">
                  {t('support.escalation.successMessage', { ticketId: successTicketId })}
                </p>
                <p className="text-fg-slate-muted text-sm mb-8">
                  {t('support.escalation.successNextSteps')}
                </p>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-8 text-left">
                  <StatPill icon={FileText} label={t('support.escalation.ticketIdLabel')} value={successTicketId || '—'} />
                  <StatPill icon={Mail} label={t('support.escalation.followUp')} value={t('support.escalation.email')} />
                  <StatPill icon={ShieldCheck} label={t('support.escalation.statusLabel')} value={t('support.escalation.escalated')} />
                </div>

                <button
                  onClick={handleClose}
                  className="inline-flex items-center justify-center gap-2 w-full bg-solid-orange hover:bg-solid-orange-hover text-on-solid font-semibold py-3 rounded-2xl transition" data-track-private
                >
                  {t('common.close')}
                  <ArrowRight size={16} />
                </button>
              </section>
            </div>
          </PageFrame>
        )}
      </main>

      <Footer />
    </>
  );
}
