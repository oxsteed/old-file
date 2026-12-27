import { useState, useEffect, useRef, useMemo } from 'react';
import { MessageSquare, RefreshCw, AlertTriangle } from 'lucide-react';
import toast from 'react-hot-toast';
import adminApi from '../../../lib/adminApi';
import { useTranslation } from 'react-i18next';
import { useAbortableFetch } from '../../lib/useAbortableFetch';
import { SuggestDropdown } from '../../../components/SuggestDropdown';
import '../../lib/suggestDropdownAdmin.css';
import MessageOutboxFailures from './MessageOutboxFailures';
import { adminMoney } from '../../lib/formatters';

const STATUS_TABS = [
  { key: 'all', labelKey: 'superConversations.tabAll' },
  { key: 'active', labelKey: 'superConversations.tabActive' },
  { key: 'blocked', labelKey: 'superConversations.tabBlocked' },
  { key: 'archived', labelKey: 'superConversations.tabArchived' },
];

function convStatusBadge(status) {
  switch (status) {
    case 'active':   return 'bg-green-500/20 text-fg-green-muted';
    case 'blocked':  return 'bg-red-500/20 text-fg-red-muted';
    case 'archived': return 'bg-gray-500/20 text-fg-gray dark:text-gray-400';
    default:         return 'bg-gray-500/20 text-fg-gray dark:text-gray-400';
  }
}

// Dec 1 audit batch (A8): blocking or unblocking a thread needs fresh
// step-up (purpose conversation_block). Local TOTP dialog, same pattern
// as the admin user pages.
function TotpStepUpDialog({ open, verifying, error, onSubmit, onCancel, title, body, codeLabel, cancelLabel, verifyLabel }) {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const inputRef = useRef(null);
  useEffect(() => {
    if (open) {
      setCode('');
      const id = setTimeout(() => inputRef.current?.focus(), 50);
      return () => clearTimeout(id);
    }
    return undefined;
  }, [open ]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => !verifying && onCancel()}>
      <div className="bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-2xl p-6 w-full max-w-sm shadow-2xl" onClick={e => e.stopPropagation()}>
        <h3 className="font-bold text-gray-900 dark:text-white text-sm">{title}</h3>
        {body ? <p className="text-fg-gray dark:text-gray-400 text-xs mt-2">{body}</p> : null}
        <form onSubmit={(e) => { e.preventDefault(); if (code.trim() && !verifying) onSubmit(code.trim()); }} className="mt-4 space-y-3">
          <input ref={inputRef} value={code} onChange={e => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" disabled={verifying}
            placeholder={codeLabel || t('superConversations.blockStepupCode')}
            className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white focus:outline-none focus:border-line-orange-500" />
          {error && <p role="alert" className="text-fg-red-muted text-xs">{error}</p>}
          <div className="flex gap-3">
            <button type="button" onClick={onCancel} disabled={verifying} className="flex-1 px-3 py-2 bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 rounded-lg text-sm disabled:opacity-85">{cancelLabel || t('superConversations.cancel')}</button>
            <button type="submit" disabled={verifying || !code.trim()} className="flex-1 px-3 py-2 bg-solid-orange hover:bg-solid-orange-hover text-on-solid rounded-lg text-sm font-semibold disabled:opacity-85">{verifying ? '…' : (verifyLabel || t('superConversations.confirm'))}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// Human-readable, translated status label. Unknown statuses fall back to the
// raw value so nothing renders blank if the server adds a new state.
function convStatusLabel(status, t) {
  const key = 'superConversations.status' + String(status || '').charAt(0).toUpperCase() + String(status || '').slice(1);
  const label = t(key);
  return label === key ? String(status || '') : label;
}

function timeAgo(iso, t) {
  if (!iso) return '-';
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1)  return t('superConversations.justNow');
  if (m < 60) return t('superDashboard.minutesAgo', { count: m });
  const h = Math.floor(m / 60);
  if (h < 24) return t('superDashboard.hoursAgo', { count: h });
  return t('superDashboard.daysAgo', { count: Math.floor(h / 24) });
}

// ─── Thread detail panel ──────────────────────────────────────────────────────

function ThreadDetail({ conv, onStatusChange, actionBusy, breakGlassReason }) {
  const { t } = useTranslation();
  const [reason,   setReason]   = useState('');
  const [pendingStatus, setPendingStatus] = useState(null);
  const messagesEndRef = useRef(null);

  // Break-glass access: audited POST with the reason in the body (never a query param).
  const { data: thread, loading, error: fetchError, reload: reloadThread } = useAbortableFetch(async (signal) => {
    if (!breakGlassReason || String(breakGlassReason).trim().length < 10) {
      throw new Error(t('superConversations.errorThreadReason'));
    }
    const { data } = await adminApi.post(
      `/admin/super/conversations/${conv.id}/break-glass`,
      { reason: breakGlassReason },
      { signal }
    );
    return data;
  }, [conv.id, breakGlassReason]);
  const error = !loading && fetchError
    ? (fetchError.response?.data?.error || fetchError.message || t('superConversations.errorLoadThread'))
    : '';

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [thread?.messages?.length]);

  const handleStatusConfirm = async () => {
    if (!reason.trim()) return;
    await onStatusChange(conv.id, pendingStatus, reason.trim());
    setPendingStatus(null);
    setReason('');
    reloadThread();
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center text-fg-gray-muted">
        <div className="animate-spin w-6 h-6 border-2 border-line-orange-500 border-t-transparent rounded-full" />
      </div>
    );
  }

  if (!thread) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 text-fg-gray-muted text-sm p-6 text-center">
        <p>{error || t('superConversations.errorLoadThread')}</p>
        <button
          type="button"
          onClick={reloadThread}
          className="inline-flex items-center gap-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-100 dark:bg-gray-800 px-3 py-2 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-700 transition"
        >
          <RefreshCw size={14} /> {t('superConversations.tryAgain')}
        </button>
      </div>
    );
  }

  const { conversation, messages } = thread;
  const currentStatus = conversation?.status || conv.status;

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Audit banner */}
      <div className="px-5 py-2 bg-yellow-500/12 border-b border-yellow-700/30 flex items-center gap-2">
        <AlertTriangle size={13} className="text-fg-yellow-muted shrink-0" />
        <p className="text-fg-yellow text-xs">
          {t('superConversations.auditBanner', { reason: breakGlassReason })}
        </p>
      </div>

      {/* Header */}
      <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900">
        <div className="flex items-start justify-between gap-3 flex-wrap mb-2">
          <div className="min-w-0">
            <h2 className="text-gray-900 dark:text-white font-semibold text-base">
              {conv.customer_name} ↔ {conv.helper_name}
            </h2>
            <p className="text-fg-gray dark:text-gray-400 text-xs mt-0.5">
              {conv.customer_email} / {conv.helper_email}
              {conv.job_title && (
                <span className="ml-2 text-fg-gray-muted">· Job: {conv.job_title}</span>
              )}
            </p>
          </div>
          <span className={`px-2 py-0.5 rounded-full text-xs font-semibold shrink-0 ${convStatusBadge(currentStatus)}`}>
            {convStatusLabel(currentStatus, t)}
          </span>
        </div>

        {/* Status controls */}
        <div className="flex items-center gap-2 flex-wrap mt-2">
          <span className="text-fg-gray-muted text-xs">{t('superConversations.setStatus')}</span>
          {[
            { key: 'active', labelKey: 'superConversations.statusActive' },
            { key: 'blocked', labelKey: 'superConversations.statusBlocked' },
            { key: 'archived', labelKey: 'superConversations.statusArchived' },
          ].map(s => (
            <button
              key={s.key}
              disabled={actionBusy || currentStatus === s.key}
              onClick={() => { setPendingStatus(s.key); setReason(''); }}
              className={`px-2.5 py-1 text-xs rounded-lg transition capitalize disabled:opacity-85 ${
                  currentStatus === s.key
                    ? 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300 cursor-default'
                    : s.key === 'blocked'
                      ? 'bg-red-500/14 text-fg-red-muted hover:bg-surf-red-900/70'
                      : s.key === 'archived'
                        ? 'bg-gray-100 dark:bg-gray-800 text-fg-gray dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700'
                        : 'bg-green-500/14 text-fg-green-muted hover:bg-surf-green-900/70'
                }`}
            >
              {t(s.labelKey)}
            </button>
          ))}
          <button
            onClick={reloadThread}
            className="p-1.5 text-fg-gray-muted hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition ml-auto"
          >
            <RefreshCw size={13} />
          </button>
        </div>

        {/* Inline reason prompt */}
        {pendingStatus && (
          <div className="mt-3 flex items-center gap-2">
            <input
              type="text"
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder={t('superConversations.reasonPlaceholder', { status: t('superConversations.status' + pendingStatus[0].toUpperCase() + pendingStatus.slice(1)) })}
              className="flex-1 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-gray-900 dark:text-white text-xs px-3 py-2 placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
              onKeyDown={e => { if (e.key === 'Enter') handleStatusConfirm(); if (e.key === 'Escape') { setPendingStatus(null); setReason(''); } }}
              autoFocus
            />
            <button
              onClick={handleStatusConfirm}
              disabled={!reason.trim() || actionBusy}
              className="px-3 py-2 bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-xs font-medium rounded-lg transition disabled:opacity-85"
            >
              {actionBusy ? '…' : t('superConversations.confirm')}
            </button>
            <button
              onClick={() => { setPendingStatus(null); setReason(''); }}
              className="px-3 py-2 bg-gray-100 dark:bg-gray-800 text-fg-gray dark:text-gray-400 hover:text-gray-900 dark:hover:text-white text-xs rounded-lg transition"
            >
              {t('superConversations.cancel')}
            </button>
          </div>
        )}
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
        {messages && messages.length === 0 ? (
          <p className="text-fg-gray-muted text-sm text-center py-8">{t('superConversations.noMessages')}</p>
        ) : (messages || []).map(msg => (
          <div key={msg.id} className="flex gap-3">
            <div className="w-8 h-8 rounded-full bg-gray-200 dark:bg-gray-700 flex items-center justify-center text-xs font-bold text-gray-700 dark:text-gray-300 shrink-0">
              {(msg.sender_name || '?')[0].toUpperCase()}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1 flex-wrap">
                <span className="text-gray-900 dark:text-white text-xs font-medium">{msg.sender_name || t('superConversations.unknownSender')}</span>
                <span className="text-fg-gray-muted text-xs">{msg.sender_email || ''}</span>
                {msg.message_type && msg.message_type !== 'text' && (
                  <span className="text-xs bg-gray-200 dark:bg-gray-700 text-fg-gray dark:text-gray-400 px-1.5 py-0.5 rounded capitalize">
                    {msg.message_type}
                  </span>
                )}
                <span className="text-fg-gray text-xs ml-auto">{timeAgo(msg.created_at, t)}</span>
              </div>
              <div className="bg-gray-100 dark:bg-gray-800 rounded-2xl rounded-tl-sm px-4 py-2.5 text-sm text-gray-700 dark:text-gray-200 leading-relaxed whitespace-pre-wrap break-words">
                {msg.content}
              </div>
            </div>
          </div>
        ))}
        <div ref={messagesEndRef} />
      </div>
      <LinkedArtifacts thread={thread} />
    </div>
  );
}

// ─── Conversation list item ───────────────────────────────────────────────────

function ConvRow({ conv, selected, onClick }) {
  const { t } = useTranslation();
  return (
    <button
      onClick={onClick}
      className={`w-full text-left px-4 py-3 border-b border-gray-200 dark:border-gray-800 transition-all hover:bg-gray-100/60 dark:hover:bg-gray-800/60 ${selected ? 'bg-gray-100/80 dark:bg-gray-800/80 border-l-2 border-l-orange-500' : ''}`}
    >
      <div className="flex items-start justify-between gap-2 mb-1">
        <span className="text-gray-900 dark:text-white text-sm font-medium truncate">
          {conv.customer_name} ↔ {conv.helper_name}
        </span>
        <span className="text-fg-gray-muted text-xs shrink-0">{timeAgo(conv.last_message_at, t)}</span>
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-fg-gray-muted text-xs truncate max-w-[180px]">
          {conv.customer_email}
        </span>
        <span className={`px-1.5 py-0.5 rounded-full text-xs font-medium ${convStatusBadge(conv.status)}`}>
          {convStatusLabel(conv.status, t)}
        </span>
      </div>
      {conv.job_title && (
        <p className="text-fg-gray text-xs mt-0.5 truncate">{t('superConversations.jobLabel', { title: conv.job_title })}</p>
      )}
      <p className="text-fg-gray text-xs mt-0.5">{t('superConversations.messageCount', { count: conv.message_count })}</p>
    </button>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

function LinkedArtifacts({ thread }) {
  const { t } = useTranslation();
  if (!thread) return null;
  const pops = thread.proof_of_payments || [];
  const agreements = thread.agreements || [];
  const quotes = thread.quotes || [];
  const bookings = thread.bookings || [];
  if (!pops.length && !agreements.length && !quotes.length && !bookings.length) return null;
  return (
    <div className="px-5 py-3 border-t border-gray-200 dark:border-gray-800 bg-gray-50/60 dark:bg-gray-950/60 text-xs text-gray-700 dark:text-gray-300 space-y-2">
      <p className="text-fg-gray dark:text-gray-400 font-semibold uppercase tracking-wide">{t('superConversations.linkedArtifacts')}</p>
      {quotes.length > 0 && (
        <div>
          <span className="text-fg-orange">{t('superConversations.quotesCount', { count: quotes.length })}</span>
          <ul className="mt-1 space-y-1">
            {quotes.slice(0, 8).map((q) => (
              <li key={`${q.kind}-${q.id}`}>{q.kind} · {q.title || q.id} · {q.status}</li>
            ))}
          </ul>
        </div>
      )}
      {pops.length > 0 && (
        <div>
          <span className="text-fg-orange">{t('superConversations.popsCount', { count: pops.length })}</span>
          <ul className="mt-1 space-y-1">
            {pops.slice(0, 8).map((p) => (
              <li key={p.id}>{adminMoney(p.amount_cents / 100, p.currency)} · {p.status}</li>
            ))}
          </ul>
        </div>
      )}
      {agreements.length > 0 && (
        <div>
          <span className="text-fg-orange">{t('superConversations.agreementsCount', { count: agreements.length })}</span>
          <ul className="mt-1 space-y-1">
            {agreements.slice(0, 8).map((a) => (
              <li key={a.id}>{a.title} · v{a.version} · {a.status}</li>
            ))}
          </ul>
        </div>
      )}
      {bookings.length > 0 && (
        <div>
          <span className="text-fg-orange">{t('superConversations.bookingsCount', { count: bookings.length })}</span>
          <ul className="mt-1 space-y-1">
            {bookings.slice(0, 8).map((b) => (
              <li key={b.id}>{b.service_name || b.id} · {b.status}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export default function ConversationsAdmin() {
  const { t } = useTranslation();
  const [selected,   setSelected]   = useState(null); // conv object
  const [breakGlassReason, setBreakGlassReason] = useState('');
  const [pendingConv, setPendingConv] = useState(null);
  const [reasonDraft, setReasonDraft] = useState('');
  const [showDetail, setShowDetail] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);
  // Dec 1 audit batch (A8): blocking / unblocking needs fresh step-up.
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [stepUpVerifying, setStepUpVerifying] = useState(false);
  const [stepUpError, setStepUpError] = useState('');
  const stepUpResolverRef = useRef(null);
  const promptStepUpCode = () => new Promise((resolve) => {
    stepUpResolverRef.current = resolve;
    setStepUpError('');
    setStepUpOpen(true);
  });
  const closeStepUp = (result) => {
    setStepUpOpen(false);
    const resolve = stepUpResolverRef.current;
    stepUpResolverRef.current = null;
    if (resolve) resolve(result);
  };
  const submitStepUpCode = async (code) => {
    setStepUpVerifying(true); setStepUpError('');
    try {
      await adminApi.post('/admin/super/stepup/verify', { code, purpose: 'conversation_block' });
      closeStepUp(code);
    } catch (error) {
      setStepUpError(error.response?.data?.error || t('superConversations.actionFailed'));
    } finally { setStepUpVerifying(false); }
  };

  const [search,     setSearch]     = useState('');
  const [statusTab,  setStatusTab]  = useState('all');

  const { data, loading, error: fetchError, reload } = useAbortableFetch(async (signal) => {
    const params = {};
    if (search)                           params.search = search;
    if (statusTab && statusTab !== 'all') params.status = statusTab;
    const { data: payload } = await adminApi.get('/admin/super/conversations', { params, signal });
    return payload;
  }, [search, statusTab]);
  const exactContactSearch=data?.contact_search?.mode==='exact_email';
  const convs = data?.conversations || [];
  const total = data?.total || 0;

  // Dec 1 audit batch (C2, D-1158): poll the list so a new conversation
  // or a status change shows without a manual refresh. Visible tab only,
  // every 30 s; the thread view (reloadThread) is not polled.
  useEffect(() => {
    const id = setInterval(() => { if (!document.hidden) reload(); }, 30000);
    return () => clearInterval(id);
  }, [reload]);

  // Typeahead suggestions from the latest loaded conversation rows.
  const superConvSuggestItems = useMemo(() => {
    const seen = new Set();
    const items = [];
    for (const c of convs) {
      if (c.id == null || seen.has(c.id)) continue;
      seen.add(c.id);
      const title = c.customer_name || c.customer_email || c.helper_name || String(c.id);
      items.push({ id: c.id, title, meta: c.customer_email || c.helper_name || undefined, searchValue:c.customer_id||c.helper_id });
    }
    return items;
  }, [convs]);
  const error = !loading && fetchError
    ? (fetchError.response?.data?.error || t('superConversations.errorLoad'))
    : '';

  useEffect(() => {
    if (data) setLastUpdated(new Date());
  }, [data]);

  const handleStatusChange = async (convId, status, reason) => {
    setActionBusy(true);
    try {
      // Dec 1 audit batch (A8): blocking or unblocking a thread needs
      // fresh step-up (purpose conversation_block). Prompt first, then
      // post; a 401 fresh_auth_required re-prompts instead of failing.
      // Cancelling the prompt abandons the change.
      const touchesBlock = status === 'blocked' || selected?.status === 'blocked';
      if (touchesBlock) {
        const firstCode = await promptStepUpCode();
        if (!firstCode) return;
      }
      for (;;) {
        try {
          await adminApi.post(`/admin/super/conversations/${convId}/status`, { status, reason });
          break;
        } catch (err) {
          if (touchesBlock && err?.response?.status === 401 && err?.response?.data?.code === 'fresh_auth_required') {
            const code = await promptStepUpCode();
            if (!code) return;
            continue;
          }
          throw err;
        }
      }
      if (selected?.id === convId) {
        setSelected(prev => ({ ...prev, status }));
      }
      await reload();
    } catch (err) {
      toast.error(err?.response?.data?.error || t('superConversations.actionFailed'));
    } finally {
      setActionBusy(false);
    }
  };

  const openConv = (conv) => {
    setPendingConv(conv);
    setReasonDraft('');
  };

  const confirmBreakGlass = () => {
    const reason = reasonDraft.trim();
    if (reason.length < 10) {
      toast.error(t('superConversations.reasonTooShort'));
      return;
    }
    setBreakGlassReason(reason);
    setSelected(pendingConv);
    setPendingConv(null);
    setShowDetail(true);
  };

  return (
    <div className="flex h-full">
      {/* ── Left panel ── */}
      <div className={`flex flex-col border-r border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-950
        ${showDetail ? 'hidden md:flex md:w-[360px] lg:w-[400px]' : 'flex-1 md:w-[360px] lg:w-[400px]'}`}>

        {/* Header */}
        <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-800">
          <div className="flex items-center justify-between mb-3">
            <h1 className="text-gray-900 dark:text-white font-bold text-lg flex items-center gap-2">
              <MessageSquare size={20} className="text-fg-orange-muted" />
              {t('superConversations.title')}
            </h1>
            <div className="flex items-center gap-2">
              {lastUpdated && !loading && (
                <span className="hidden lg:inline text-[11px] text-fg-gray">
                  {t('superConversations.updatedAt', { time: lastUpdated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) })}
                </span>
              )}
              <button
                type="button"
              onClick={reload}
                aria-label={loading ? t('superConversations.refreshing') : t('superConversations.refresh')}
                title={loading ? t('superConversations.refreshing') : t('superConversations.refresh')}
                className="p-1.5 text-fg-gray-muted hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition disabled:opacity-85"
                disabled={loading}
              >
                <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
              </button>
            </div>
          </div>
          <MessageOutboxFailures />

          {/* Search */}
          <div className="mb-3">
            <SuggestDropdown
              id="super-conversations-search"
              items={superConvSuggestItems}
              value={search}
              onQueryChange={setSearch}
              onSelect={(item) => setSearch(exactContactSearch && item.searchValue ? String(item.searchValue) : item.title || '')}
              recentsKey="oxsteed_admin_super_conversations_search_recents"
              placeholder={t(exactContactSearch ? 'adminMessages.exactContactSearchPlaceholder' : 'superConversations.searchPlaceholder')}
              ariaLabel={t(exactContactSearch ? 'adminMessages.exactContactSearchPlaceholder' : 'superConversations.searchPlaceholder')}
              className="sd-admin-dark"
            />
          </div>

          {/* Status tabs */}
          <div className="flex gap-1.5 flex-wrap">
            {STATUS_TABS.map(tab => (
              <button
                key={tab.key}
                onClick={() => setStatusTab(tab.key)}
                className={`px-3 py-1 rounded-full text-xs font-semibold capitalize transition ${
                  statusTab === tab.key
                    ? 'bg-solid-orange text-on-solid'
                    : 'bg-gray-100 dark:bg-gray-800 text-fg-gray dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                }`}
              >
                {t(tab.labelKey)}
              </button>
            ))}
          </div>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto">
          {error && (
            <div className="m-3 flex items-center justify-between gap-3 rounded-lg border border-line-red-500/65 bg-red-500/10 px-3 py-2 text-xs text-fg-red-strong" role="alert">
              <span>{error}</span>
              <button type="button" onClick={reload} className="font-semibold underline underline-offset-2 hover:text-gray-900 dark:hover:text-white">
                {t('superConversations.tryAgain')}
              </button>
            </div>
          )}
          {loading && !convs.length ? (
            <div className="flex items-center justify-center h-32 text-fg-gray-muted text-sm">
              <div className="animate-spin w-5 h-5 border-2 border-line-orange-500 border-t-transparent rounded-full mr-2" />
              {t('superConversations.loading')}
            </div>
          ) : convs.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-48 text-fg-gray-muted">
              <MessageSquare size={32} className="mb-2 text-gray-700" />
              <p className="text-sm">{error ? t('superConversations.listUnavailable') : t('superConversations.empty')}</p>
            </div>
          ) : (
            <>
              {convs.map(c => (
                <ConvRow
                  key={c.id}
                  conv={c}
                  selected={selected?.id === c.id}
                  onClick={() => openConv(c)}
                />
              ))}
              <p className="text-center text-xs text-fg-gray py-3">
                {t('superConversations.showing', { shown: convs.length, total })}
              </p>
            </>
          )}
        </div>
      </div>

      {/* ── Right panel ── */}
      <div className={`flex-1 flex flex-col min-h-0 ${showDetail ? 'flex' : 'hidden md:flex'}`}>
        {selected ? (
          <>
            {/* Mobile back */}
            <div className="md:hidden px-4 py-2 border-b border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900">
              <button
                onClick={() => setShowDetail(false)}
                className="flex items-center gap-1 text-sm text-fg-gray dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition"
              >
                {t('superConversations.backToList')}
              </button>
            </div>
            <ThreadDetail
              key={`${selected.id}:${breakGlassReason}`}
              conv={selected}
              onStatusChange={handleStatusChange}
              actionBusy={actionBusy}
              breakGlassReason={breakGlassReason}
            />
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-fg-gray">
            <MessageSquare size={48} className="mb-3 text-gray-800" />
            <p className="text-sm">{t('superConversations.selectPrompt')}</p>
          </div>
        )}
      </div>

      {pendingConv && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-xl border border-yellow-700/40 bg-white dark:bg-gray-900 p-5 shadow-xl">
            <div className="mb-3 flex items-center gap-2 text-fg-yellow">
              <AlertTriangle size={16} />
              <h2 className="font-semibold text-gray-900 dark:text-white">{t('superConversations.breakGlassTitle')}</h2>
            </div>
            <p className="mb-3 text-sm text-fg-gray dark:text-gray-400">
              {t('superConversations.breakGlassBody')}
            </p>
            <p className="mb-2 text-xs text-fg-gray-muted">
              {pendingConv.customer_name} ↔ {pendingConv.helper_name}
            </p>
            <textarea
              className="mb-3 w-full rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-sm text-gray-900 dark:text-white"
              rows={3}
              value={reasonDraft}
              onChange={(e) => setReasonDraft(e.target.value)}
              placeholder={t('superConversations.whyPlaceholder')}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-sm text-gray-700 dark:text-gray-300"
                onClick={() => setPendingConv(null)}
              >
                {t('superConversations.cancel')}
              </button>
              <button
                type="button"
                className="rounded-lg bg-solid-orange px-3 py-2 text-sm font-medium text-on-solid"
                onClick={confirmBreakGlass}
              >
                {t('superConversations.openWithAudit')}
              </button>
            </div>
          </div>
        </div>
      )}

      <TotpStepUpDialog
        open={stepUpOpen}
        verifying={stepUpVerifying}
        error={stepUpError}
        onSubmit={submitStepUpCode}
        onCancel={() => closeStepUp(null)}
        title={t('superConversations.blockStepupTitle')}
        body={t('superConversations.blockStepupBody')}
        codeLabel={t('superConversations.blockStepupCode')}
      />
    </div>
  );
}
