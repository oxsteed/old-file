import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../lib/adminApi';
import { adminRoute } from '../adminRouteManifest';
import AiChatMetricsPanel from '../components/AiChatMetricsPanel';
import { SuggestDropdown } from '../../components/SuggestDropdown';
import '../lib/suggestDropdownAdmin.css';
import { useAuth } from '../../hooks/useAuth';
import { useSocket } from '../../hooks/useSocket';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import useAdminSupportAvailability from '../hooks/useAdminSupportAvailability';
import { SUPPORT_AREAS } from '../../shared/supportAreas';
import {
  Inbox,
  MessageSquare,
  User,
  Clock,
  AlertTriangle,
  CheckCircle,
  RefreshCw,
  Lock,
  Unlock,
  Send,
  FileText,
  Users,
  BookOpen,
  Settings,
  BarChart3,
  AlertCircle,
  TrendingUp,
  Layers,
  Flag,
  Filter,
  ChevronRight,
  X,
  ClipboardCheck,
} from 'lucide-react';

const STATUS_META = {
  open: { i18nKey: 'status.open', color: 'bg-blue-500/15 text-fg-blue border-line-blue-500/60' },
  assigned: { i18nKey: 'status.assigned', color: 'bg-yellow-500/15 text-fg-yellow border-line-yellow-500/60' },
  in_progress: { i18nKey: 'status.inProgress', color: 'bg-orange-500/15 text-fg-orange border-line-orange-500/60' },
  waiting_user: { i18nKey: 'status.waitingUser', color: 'bg-purple-500/15 text-fg-purple border-line-purple-500/60' },
  resolved: { i18nKey: 'status.resolved', color: 'bg-green-500/15 text-fg-green border-line-green-500/60' },
  closed: { i18nKey: 'status.closed', color: 'bg-gray-500/15 text-fg-gray dark:text-gray-400 border-gray-500/20' },
};

const PRIORITY_META = {
  urgent: { i18nKey: 'priority.urgent', color: 'bg-red-500/15 text-fg-red border-line-red-500/60' },
  high: { i18nKey: 'priority.high', color: 'bg-orange-500/15 text-fg-orange border-line-orange-500/60' },
  normal: { i18nKey: 'priority.normal', color: 'bg-gray-500/15 text-gray-700 dark:text-gray-300 border-gray-500/20' },
  low: { i18nKey: 'priority.low', color: 'bg-slate-500/15 text-fg-slate-muted border-slate-500/20' },
};

const SUPPORT_TOOLS = [
  { i18nKey: 'tools.agentDashboard', to: '/admin/support/agent-dashboard', icon: Users },
  { i18nKey: 'tools.agents', to: '/admin/support/agents', icon: Users },
  { i18nKey: 'tools.onboarding', to: '/admin/support/agent-onboarding', icon: User },
  { i18nKey: 'tools.shifts', to: '/admin/support/shifts', icon: Clock },
  { i18nKey: 'tools.liveChat', to: '/admin/support/chat', icon: MessageSquare },
  { i18nKey: 'tools.knowledgeBase', to: '/admin/support/kb', icon: BookOpen },
  { i18nKey: 'tools.templates', to: '/admin/support/templates', icon: FileText },
  { i18nKey: 'tools.metrics', to: '/admin/support/metrics', icon: BarChart3 },
  { i18nKey: 'tools.sla', to: '/admin/support/sla', icon: AlertCircle },
  { i18nKey: 'tools.performance', to: '/admin/support/performance', icon: TrendingUp },
  { i18nKey: 'tools.csat', to: '/admin/support/csat', icon: BarChart3 },
  { i18nKey: 'tools.qaReviews', to: '/admin/support/qa', icon: ClipboardCheck },
  { i18nKey: 'tools.escalations', to: '/admin/support/escalations', icon: AlertTriangle },
  { i18nKey: 'tools.hierarchy', to: '/admin/support/team-hierarchy', icon: Layers },
  { i18nKey: 'tools.settings', to: '/admin/support/settings', icon: Settings },
  { i18nKey: 'tools.audit', to: '/admin/support/audit', icon: FileText },
];

// Domain 1 audit 2026-11-10 finding 19: both quick-routes panels render the
// full SUPPORT_TOOLS list through this one component, so the panels cannot
// drift back to a sliced subset.
function SupportToolLinks({ onNavigate, className }) {
  const { t } = useTranslation();
  return (
    <div className={className}>
      {SUPPORT_TOOLS.map((item) => {
        const Icon = item.icon;
        return (
          <button
            key={item.to}
            onClick={() => onNavigate(item.to)}
            className="flex items-center justify-between rounded-2xl border border-gray-200 dark:border-gray-800 bg-white/70 dark:bg-gray-900/70 px-4 py-3 text-left transition hover:border-line-orange-500/75 hover:bg-white dark:hover:bg-gray-900"
          >
            <div className="flex items-center gap-3">
              <div className="rounded-xl bg-gray-100 dark:bg-gray-800 p-2 text-gray-700 dark:text-gray-300">
                <Icon size={14} />
              </div>
              <div className="text-sm font-medium text-gray-700 dark:text-gray-200">{t(`adminSupportTickets.${item.i18nKey}`)}</div>
            </div>
            <ChevronRight size={14} className="text-fg-gray" />
          </button>
        );
      })}
    </div>
  );
}

function Badge({ map, value }) {
  const { t } = useTranslation();
  const cfg = map[value] || { i18nKey: null, color: 'bg-gray-500/15 text-fg-gray dark:text-gray-400 border-gray-500/20' };
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-medium ${cfg.color}`}>
      {cfg.i18nKey ? t(`adminSupportTickets.${cfg.i18nKey}`) : value}
    </span>
  );
}

function timeAgo(iso, t) {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return t('adminSupportTickets.time.justNow');
  if (m < 60) return t('adminSupportTickets.time.minutesAgo', { count: m });
  const h = Math.floor(m / 60);
  if (h < 24) return t('adminSupportTickets.time.hoursAgo', { count: h });
  return t('adminSupportTickets.time.daysAgo', { count: Math.floor(h / 24) });
}

function StatCard({ icon: Icon, label, value, tone = 'text-gray-700 dark:text-gray-300', detail }) {
  return (
    <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white/85 dark:bg-gray-900/85 p-4 shadow-[0_0_0_1px_rgba(255,255,255,0.01)]">
      <div className="mb-3 flex items-center justify-between">
        <div className="text-[11px] uppercase tracking-[0.2em] text-fg-gray-muted">{label}</div>
        <div className={`rounded-xl bg-gray-100 dark:bg-gray-800 p-2 ${tone}`}>
          <Icon size={16} />
        </div>
      </div>
      <div className={`text-2xl font-semibold ${tone}`}>{value ?? '–'}</div>
      <div className="mt-1 text-sm text-fg-gray-muted">{detail}</div>
    </div>
  );
}

function MiniStat({ label, value, tone = 'text-fg-white' }) {
  return (
    <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white/70 dark:bg-gray-900/70 px-4 py-3">
      <div className={`text-lg font-semibold ${tone}`}>{value ?? '–'}</div>
      <div className="mt-1 text-xs uppercase tracking-[0.16em] text-fg-gray-muted">{label}</div>
    </div>
  );
}

function EmptyState({ title, body, icon: Icon = Inbox }) {
  return (
    <div className="flex h-full flex-col items-center justify-center px-6 text-center">
      <div className="mb-4 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-4 text-fg-gray-muted">
        <Icon size={28} />
      </div>
      <div className="text-base font-medium text-gray-700 dark:text-gray-200">{title}</div>
      <div className="mt-2 max-w-md text-sm leading-6 text-fg-gray-muted">{body}</div>
    </div>
  );
}

function DetailPlaceholder({ total, unassigned, mine, onNavigate }) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-0 flex-1 flex-col rounded-[28px] border border-gray-200 dark:border-gray-800 bg-gradient-to-br from-surf-gray-950 via-surf-gray-900 to-surf-gray-950 p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <div className="flex items-center gap-2 text-sm font-medium text-fg-orange">
            <MessageSquare size={15} />
            {t('adminSupportTickets.placeholder.eyebrow')}
          </div>
          <h2 className="mt-2 text-2xl font-semibold text-gray-900 dark:text-white">{t('adminSupportTickets.placeholder.title')}</h2>
          <p className="mt-3 text-sm leading-6 text-fg-gray dark:text-gray-400">
            {t('adminSupportTickets.placeholder.body')}
          </p>
        </div>

        <div className="grid min-w-[240px] grid-cols-3 gap-3">
          <MiniStat label={t('adminSupportTickets.placeholder.queue')} value={total} />
          <MiniStat label={t('adminSupportTickets.stats.unassigned')} value={unassigned} tone="text-fg-blue" />
          <MiniStat label={t('adminSupportTickets.placeholder.mine')} value={mine} tone="text-fg-orange" />
        </div>
      </div>

      <div className="mt-6 grid flex-1 min-h-0 grid-cols-1 gap-4 xl:grid-cols-[1.1fr_0.9fr]">
        <div className="rounded-[24px] border border-gray-200 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-950/70 p-5">
          <div className="text-sm font-medium text-gray-900 dark:text-white">{t('adminSupportTickets.placeholder.stepsTitle')}</div>
          <div className="mt-4 space-y-3">
            {['placeholder.step1', 'placeholder.step2', 'placeholder.step3'].map((key, index) => (
              <div key={key} className="flex gap-3 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white/70 dark:bg-gray-900/70 p-4">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-orange-500/15 text-sm font-semibold text-fg-orange">
                  {index + 1}
                </div>
                <div className="text-sm leading-6 text-fg-gray dark:text-gray-400">{t(`adminSupportTickets.${key}`)}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-[24px] border border-gray-200 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-950/70 p-5">
          <div className="text-sm font-medium text-gray-900 dark:text-white">{t('adminSupportTickets.placeholder.routesTitle')}</div>
          <div className="mt-1 text-xs text-fg-gray-muted">{t('adminSupportTickets.placeholder.routesSubtitle')}</div>
          <SupportToolLinks onNavigate={onNavigate} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2" />
        </div>
      </div>
    </div>
  );
}

function TicketRow({ ticket, selected, onClick }) {
  const { t } = useTranslation();
  const hasUnread = parseInt(ticket.unread_user_replies, 10) > 0;
  const preview = ticket.latest_message_preview || ticket.message_preview || ticket.description || '';

  return (
    <button
      onClick={onClick}
      className={`w-full rounded-2xl border p-4 text-left transition ${
        selected
          ? 'border-line-orange-500/85 bg-orange-500/8 shadow-[0_0_0_1px_rgba(249,115,22,0.15)]'
          : 'border-gray-200 dark:border-gray-800 bg-white/70 dark:bg-gray-900/70 hover:border-gray-300 dark:hover:border-gray-700 hover:bg-white dark:hover:bg-gray-900'
      }`}
    >
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {hasUnread && <span className="h-2.5 w-2.5 rounded-full bg-orange-500 shadow-[0_0_12px_rgba(249,115,22,0.55)]" />}
            <span className="truncate text-sm font-semibold text-gray-900 dark:text-white">{ticket.subject}</span>
          </div>
          <div className="mt-1 text-xs text-fg-gray-muted">
            #{ticket.ticket_number} · {ticket.name || ticket.email}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-xs text-fg-gray-muted">{timeAgo(ticket.created_at, t)}</div>
          {ticket.assignee_id && (
            <div className="mt-1 text-[11px] text-fg-gray">
              {ticket.assignee_first} {ticket.assignee_last}
            </div>
          )}
        </div>
      </div>

      {preview && (
        <div className="mb-3 max-h-[3.2rem] overflow-hidden text-sm leading-6 text-fg-gray dark:text-gray-400">
          {preview}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Badge map={STATUS_META} value={ticket.status} />
        <Badge map={PRIORITY_META} value={ticket.priority} />
        {ticket.category && (
          <span className="rounded-full border border-gray-300 dark:border-gray-700 bg-gray-100/70 dark:bg-gray-800/70 px-2.5 py-1 text-xs text-fg-gray dark:text-gray-400">
            {ticket.category}
          </span>
        )}
      </div>
    </button>
  );
}

export function TicketDetail({ ticketId, currentUserId, isSuper, onUpdated, detailHref }) {
  const { t } = useTranslation();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [reply, setReply] = useState('');
  const [isInternal, setIsInternal] = useState(false);
  const [requestInformation, setRequestInformation] = useState(false);
  const [sending, setSending] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  // ADMIN-B5: resolving or closing collects the closure evidence the
  // server checklist requires (closing note, root cause, and a money
  // reference on money tickets) instead of firing the bare status.
  const [closeStatus, setCloseStatus] = useState(null);
  const [closingNote, setClosingNote] = useState('');
  const [rootCause, setRootCause] = useState('');
  const [moneyReference, setMoneyReference] = useState('');
  const messagesEndRef = useRef(null);
  const pendingReplyRef = useRef(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data: d } = await adminApi.get(`/admin/support/tickets/${ticketId}`);
      setData(d);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [ticketId]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [data?.messages?.length]);

  const action = async (fn) => {
    setActionBusy(true);
    try {
      await fn();
      await load();
      onUpdated();
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminSupportTickets.detail.actionFailed'));
    } finally {
      setActionBusy(false);
    }
  };

  const handleClaim = () => action(() => adminApi.post(`/admin/support/tickets/${ticketId}/claim`));
  const handleUnclaim = () => action(() => adminApi.post(`/admin/support/tickets/${ticketId}/unclaim`));
  const handleStatus = (status) => action(() => adminApi.put(`/admin/support/tickets/${ticketId}/status`, { status }));

  const openCloseDialog = (status) => {
    setClosingNote('');
    setRootCause('');
    setMoneyReference('');
    setCloseStatus(status);
  };

  const closeFormValid = closingNote.trim().length >= 10
    && rootCause.trim().length >= 3
    && rootCause.trim().toLowerCase() !== 'unknown';

  const submitClose = async () => {
    if (!closeStatus || !closeFormValid) return;
    setActionBusy(true);
    try {
      await adminApi.put(`/admin/support/tickets/${ticketId}/status`, {
        status: closeStatus,
        closingNote: closingNote.trim(),
        rootCause: rootCause.trim(),
        moneyReference: moneyReference.trim() || undefined,
      });
      setCloseStatus(null);
      await load();
      onUpdated();
    } catch (err) {
      const data = err?.response?.data;
      toast.error(data?.missing?.length
        ? `${data.error} (${data.missing.join(', ')})`
        : (data?.error || t('adminSupportTickets.detail.actionFailed')));
    } finally {
      setActionBusy(false);
    }
  };
  const handlePriority = (priority) => action(() => adminApi.put(`/admin/support/tickets/${ticketId}/priority`, { priority }));

  const handleSend = async (event) => {
    event.preventDefault();
    if (!reply.trim()) return;
    setSending(true);
    const content = reply.trim();
    const pending = pendingReplyRef.current;
    const clientMessageId = pending
      && pending.content === content
      && pending.isInternal === isInternal
      && pending.requestInformation === requestInformation
      ? pending.clientMessageId
      : crypto.randomUUID();
    pendingReplyRef.current = { content, isInternal, requestInformation, clientMessageId };
    try {
      await adminApi.post(`/admin/support/tickets/${ticketId}/reply`, {
        content,
        is_internal: isInternal,
        // G18-A15: waiting on the customer is an explicit choice, never a
        // side effect of replying.
        request_information: !isInternal && requestInformation,
        client_message_id: clientMessageId,
      });
      setReply('');
      setRequestInformation(false);
      pendingReplyRef.current = null;
      await load();
      onUpdated();
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminSupportTickets.detail.replyFailed'));
    } finally {
      setSending(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center text-fg-gray-muted">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-line-orange-500 border-t-transparent" />
      </div>
    );
  }

  if (!data) {
    return (
      <EmptyState
        title={t('adminSupportTickets.detail.unavailableTitle')}
        body={t('adminSupportTickets.detail.unavailableBody')}
        icon={AlertTriangle}
      />
    );
  }

  const { ticket, messages } = data;
  const isMine = ticket?.assigned_to === currentUserId;
  const isClosed = ticket && ['resolved', 'closed'].includes(ticket.status);

  return (
    <div className="flex flex-1 flex-col overflow-hidden rounded-[28px] border border-gray-200 dark:border-gray-800 bg-gray-50/80 dark:bg-gray-950/80">
      <div className="border-b border-gray-200 dark:border-gray-800 bg-gradient-to-r from-surf-gray-950 via-surf-gray-900 to-surf-gray-950 px-6 py-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge map={STATUS_META} value={ticket.status} />
              <Badge map={PRIORITY_META} value={ticket.priority} />
              {ticket.category && (
                <span className="rounded-full border border-gray-300 dark:border-gray-700 bg-gray-100/70 dark:bg-gray-800/70 px-2.5 py-1 text-xs text-fg-gray dark:text-gray-400">
                  {ticket.category}
                </span>
              )}
            </div>
            <h2 className="mt-3 text-xl font-semibold text-gray-900 dark:text-white">{ticket.subject}</h2>
            <p className="mt-2 text-sm text-fg-gray dark:text-gray-400">
              {detailHref ? <Link to={detailHref} className="text-fg-orange-muted hover:text-fg-orange">#{ticket.ticket_number}</Link> : <>#{ticket.ticket_number}</>} · {ticket.name} &lt;{ticket.email}&gt;
              {ticket.user_first && <> · {t('adminSupportTickets.detail.registeredAs', { first: ticket.user_first, last: ticket.user_last })}</>}
            </p>
            {ticket.metadata?.information_request?.requested_at && !ticket.metadata.information_request.cleared_at && (
              <p className="mt-3 inline-block rounded-full border border-line-purple-500/65 bg-purple-500/10 px-2.5 py-1 text-xs text-fg-purple" role="status">
                {t('adminSupportTickets.detail.informationRequested')}
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-4 text-xs text-fg-gray-muted">
              <span>{t('adminSupportTickets.detail.opened', { time: timeAgo(ticket.created_at, t) })}</span>
              {ticket.first_response_at && <span>{t('adminSupportTickets.detail.firstResponse', { time: timeAgo(ticket.first_response_at, t) })}</span>}
              {ticket.assignee_id && <span>{t('adminSupportTickets.detail.assignedTo', { first: ticket.assignee_first, last: ticket.assignee_last })}</span>}
            </div>
            {/* AI chat handoff: page + screenshot (the account summary is the internal note). */}
            {(ticket.metadata?.page || data.handoff_image_url) && (
              <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-fg-gray-muted">
                {ticket.metadata?.page && (
                  <span dir="ltr">{t('adminSupportTickets.detail.handoffPage', { page: ticket.metadata.page })}</span>
                )}
                {data.handoff_image_url && (
                  <a href={data.handoff_image_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-fg-orange hover:text-fg-orange-strong">
                    <img
                      src={data.handoff_image_url}
                      alt={t('adminSupportTickets.detail.handoffImageAlt')}
                      className="h-12 w-auto rounded border border-line-gray-700 object-cover"
                    />
                    {t('adminSupportTickets.detail.handoffImage')}
                  </a>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isClosed && !ticket.assigned_to && (
              <button
                onClick={handleClaim}
                disabled={actionBusy}
                className="flex items-center gap-1.5 rounded-xl bg-solid-orange px-3 py-2 text-xs font-medium text-on-solid transition hover:bg-solid-orange-hover disabled:opacity-85"
              >
                <Lock size={12} /> {t('adminSupportTickets.detail.claim')}
              </button>
            )}
            {!isClosed && ticket.assigned_to && (isMine || isSuper) && (
              <button
                onClick={handleUnclaim}
                disabled={actionBusy}
                className="flex items-center gap-1.5 rounded-xl bg-gray-100 dark:bg-gray-800 px-3 py-2 text-xs font-medium text-gray-700 dark:text-gray-200 transition hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-85"
              >
                <Unlock size={12} /> {t('adminSupportTickets.detail.unclaim')}
              </button>
            )}
            {!isClosed && ticket.assigned_to && !isMine && isSuper && (
              <button
                onClick={handleClaim}
                disabled={actionBusy}
                className="flex items-center gap-1.5 rounded-xl bg-solid-purple px-3 py-2 text-xs font-medium text-on-solid transition hover:bg-solid-purple-hover disabled:opacity-85"
              >
                <Lock size={12} /> {t('adminSupportTickets.detail.takeOver')}
              </button>
            )}
            <button
              onClick={load}
              className="rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 p-2 text-fg-gray dark:text-gray-400 transition hover:border-gray-300 dark:hover:border-gray-600 hover:text-gray-900 dark:hover:text-white"
            >
              <RefreshCw size={14} />
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {!isClosed && (
            <>
              <button
                onClick={() => handleStatus('waiting_user')}
                disabled={actionBusy || ticket.status === 'waiting_user'}
                className="rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-xs text-gray-700 dark:text-gray-300 transition hover:border-gray-300 dark:hover:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85"
              >
                {t('adminSupportTickets.status.waitingUser')}
              </button>
              <button
                onClick={() => openCloseDialog('resolved')}
                disabled={actionBusy}
                className="flex items-center gap-1 rounded-xl bg-green-500/15 px-3 py-2 text-xs text-fg-green transition hover:bg-green-500/20 disabled:opacity-85"
              >
                <CheckCircle size={11} /> {t('adminSupportTickets.detail.resolve')}
              </button>
              <button
                onClick={() => openCloseDialog('closed')}
                disabled={actionBusy}
                className="flex items-center gap-1 rounded-xl bg-gray-100 dark:bg-gray-800 px-3 py-2 text-xs text-fg-gray dark:text-gray-400 transition hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-85"
              >
                <X size={11} /> {t('adminSupportTickets.detail.close')}
              </button>
            </>
          )}

          {isClosed && (
            <button
              onClick={() => handleStatus('open')}
              disabled={actionBusy}
              className="rounded-xl bg-blue-500/15 px-3 py-2 text-xs text-fg-blue transition hover:bg-blue-500/20 disabled:opacity-85"
            >
              {t('adminSupportTickets.detail.reopen')}
            </button>
          )}

          <select
            value={ticket.priority}
            onChange={(event) => handlePriority(event.target.value)}
            disabled={actionBusy}
            className="rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-xs text-gray-700 dark:text-gray-300 focus:border-line-orange-500 focus:outline-none disabled:opacity-85"
          >
            <option value="low">{t('adminSupportTickets.detail.priorityLow')}</option>
            <option value="normal">{t('adminSupportTickets.detail.priorityNormal')}</option>
            <option value="high">{t('adminSupportTickets.detail.priorityHigh')}</option>
            <option value="urgent">{t('adminSupportTickets.detail.priorityUrgent')}</option>
          </select>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto bg-[radial-gradient(circle_at_top,rgba(249,115,22,0.05),transparent_30%),linear-gradient(to_bottom,rgba(17,24,39,0.55),rgba(2,6,23,0.1))] px-6 py-5">
        <div className="space-y-5">
          {messages.map((msg) => (
            <div key={msg.id} className={`flex gap-3 ${msg.is_from_admin ? 'justify-end' : 'justify-start'}`}>
              {!msg.is_from_admin && (
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-gray-100 dark:bg-gray-800 text-xs font-bold text-gray-700 dark:text-gray-300">
                  {msg.sender_name?.[0]?.toUpperCase() || '?'}
                </div>
              )}

              <div className={`max-w-[82%] ${msg.is_from_admin ? 'items-end' : 'items-start'} flex flex-col`}>
                <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-fg-gray-muted">
                  <span>{msg.sender_name || t('adminSupportTickets.detail.unknownSender')}</span>
                  {msg.is_internal && (
                    <span className="rounded-full border border-line-yellow-500/65 bg-yellow-500/10 px-2 py-0.5 text-fg-yellow">
                      {t('adminSupportTickets.detail.internalNote')}
                    </span>
                  )}
                  <span>{timeAgo(msg.created_at, t)}</span>
                </div>

                <div
                  className={`whitespace-pre-wrap rounded-3xl px-4 py-3 text-sm leading-7 ${
                    msg.is_internal
                      ? 'border border-yellow-800/40 bg-yellow-500/11 text-fg-yellow-strong'
                      : msg.is_from_admin
                        ? 'rounded-tr-md bg-solid-orange text-on-solid'
                        : 'rounded-tl-md border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-200'
                  }`}
                >
                  {msg.content}
                </div>
              </div>

              {msg.is_from_admin && (
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-solid-orange text-xs font-bold text-on-solid">
                  {msg.sender_name?.[0]?.toUpperCase() || 'A'}
                </div>
              )}
            </div>
          ))}
          <div ref={messagesEndRef} />
        </div>
      </div>

      {isClosed && (
        <div className="border-t border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-950 px-6 py-5 text-sm text-fg-gray dark:text-gray-400" role="status">
          {t('adminSupportTickets.detail.closedNotice')}
        </div>
      )}
      {!isClosed && (
        <div className="border-t border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-950 px-6 py-5">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <button
              onClick={() => setIsInternal(false)}
              className={`rounded-xl px-3 py-2 text-xs font-medium transition ${
                !isInternal ? 'bg-solid-orange text-on-solid' : 'bg-gray-100 dark:bg-gray-800 text-fg-gray dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700'
              }`}
            >
              <MessageSquare size={11} className="mr-1 inline" />
              {t('adminSupportTickets.detail.replyToUser')}
            </button>
            <button
              onClick={() => setIsInternal(true)}
              className={`rounded-xl px-3 py-2 text-xs font-medium transition ${
                isInternal ? 'bg-solid-yellow text-on-solid' : 'bg-gray-100 dark:bg-gray-800 text-fg-gray dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700'
              }`}
            >
              <FileText size={11} className="mr-1 inline" />
              {t('adminSupportTickets.detail.internalNote')}
            </button>
            {!isInternal && (
              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-xs text-gray-700 dark:text-gray-300">
                <input
                  type="checkbox"
                  checked={requestInformation}
                  onChange={(event) => setRequestInformation(event.target.checked)}
                  className="accent-purple-600"
                />
                {t('adminSupportTickets.detail.requestInformation')}
              </label>
            )}
          </div>

          <form onSubmit={handleSend} className="flex gap-3">
            <textarea
              value={reply}
              onChange={(event) => setReply(event.target.value)}
              placeholder={isInternal ? t('adminSupportTickets.detail.notePlaceholder') : t('adminSupportTickets.detail.replyPlaceholder')}
              rows={4}
              style={{ resize: 'none' }}
              className={`flex-1 rounded-2xl border bg-white dark:bg-gray-900 px-4 py-3 text-sm text-gray-900 dark:text-white placeholder:text-fg-gray-muted focus:outline-none ${
                isInternal ? 'border-yellow-700 focus:border-line-yellow-500' : 'border-gray-300 dark:border-gray-700 focus:border-line-orange-500'
              }`}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) handleSend(event);
              }}
            />
            <button
              type="submit"
              disabled={sending || !reply.trim()}
              className="self-end rounded-2xl bg-solid-orange px-4 py-3 text-on-solid transition hover:bg-solid-orange-hover disabled:opacity-85"
            >
              {sending ? (
                <div className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
              ) : (
                <Send size={16} />
              )}
            </button>
          </form>
          <div className="mt-2 text-xs text-fg-gray">{t('adminSupportTickets.detail.sendHint')}</div>
        </div>
      )}
      {closeStatus && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 sm:items-center" role="presentation">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t(closeStatus === 'resolved'
              ? 'adminSupportTickets.closeDialog.titleResolved'
              : 'adminSupportTickets.closeDialog.titleClosed')}
            className="w-full max-w-lg rounded-3xl border border-gray-200 bg-white p-6 shadow-xl dark:border-gray-800 dark:bg-gray-900"
          >
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {t(closeStatus === 'resolved'
                ? 'adminSupportTickets.closeDialog.titleResolved'
                : 'adminSupportTickets.closeDialog.titleClosed')}
            </h3>
            <p className="mt-1 text-xs text-fg-gray-muted dark:text-gray-400">
              {t('adminSupportTickets.closeDialog.requirements')}
            </p>
            {['billing', 'dispute', 'account', 'verification'].includes(ticket.category) && (
              <p className="mt-2 rounded-xl border border-line-amber-500/65 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                {t('adminSupportTickets.closeDialog.secondPersonHint')}
              </p>
            )}
            <label className="mt-4 block text-xs font-medium text-gray-700 dark:text-gray-300">
              {t('adminSupportTickets.closeDialog.noteLabel')}
              <textarea
                value={closingNote}
                onChange={(event) => setClosingNote(event.target.value)}
                rows={3}
                maxLength={2000}
                placeholder={t('adminSupportTickets.closeDialog.notePlaceholder')}
                className="mt-1 w-full resize-none rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none dark:border-gray-700 dark:bg-gray-950 dark:text-white"
              />
            </label>
            <label className="mt-3 block text-xs font-medium text-gray-700 dark:text-gray-300">
              {t('adminSupportTickets.closeDialog.rootCauseLabel')}
              <input
                type="text"
                value={rootCause}
                onChange={(event) => setRootCause(event.target.value)}
                maxLength={2000}
                placeholder={t('adminSupportTickets.closeDialog.rootCausePlaceholder')}
                className="mt-1 w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none dark:border-gray-700 dark:bg-gray-950 dark:text-white"
              />
            </label>
            {['billing', 'dispute'].includes(ticket.category) && (
              <label className="mt-3 block text-xs font-medium text-gray-700 dark:text-gray-300">
                {t('adminSupportTickets.closeDialog.moneyReferenceLabel')}
                <input
                  type="text"
                  value={moneyReference}
                  onChange={(event) => setMoneyReference(event.target.value)}
                  maxLength={200}
                  placeholder={t('adminSupportTickets.closeDialog.moneyReferencePlaceholder')}
                  className="mt-1 w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none dark:border-gray-700 dark:bg-gray-950 dark:text-white"
                />
                <span className="mt-1 block text-xs font-normal text-fg-gray-muted dark:text-gray-400">
                  {t('adminSupportTickets.closeDialog.moneyReferenceHint')}
                </span>
              </label>
            )}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setCloseStatus(null)}
                disabled={actionBusy}
                className="rounded-xl border border-gray-300 bg-white px-4 py-2 text-xs font-medium text-gray-700 transition hover:bg-gray-100 disabled:opacity-85 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300 dark:hover:bg-gray-800"
              >
                {t('adminSupportTickets.closeDialog.cancel')}
              </button>
              <button
                type="button"
                onClick={submitClose}
                disabled={actionBusy || !closeFormValid}
                className="rounded-xl bg-solid-orange px-4 py-2 text-xs font-medium text-on-solid transition hover:bg-solid-orange-hover disabled:opacity-85"
              >
                {t(closeStatus === 'resolved'
                  ? 'adminSupportTickets.closeDialog.confirmResolved'
                  : 'adminSupportTickets.closeDialog.confirmClosed')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function SupportTickets() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { socket } = useSocket();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const isSuper = user?.role === 'super_admin';

  const [tickets, setTickets] = useState([]);
  const [stats, setStats] = useState(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [selected, setSelected] = useState(null);
  const [showDetail, setShowDetail] = useState(false);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [assigned, setAssigned] = useState('');
  const [area, setArea] = useState('');
  // T10-F02: paginate the ticket queue.
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 50;

  // Typeahead items for the ticket search, fed by the most recent server results.
  const ticketSuggestItems = useMemo(() => tickets
    .filter((ticket) => ticket.subject)
    .map((ticket) => ({
      id: `ticket:${ticket.id}`,
      title: ticket.subject,
      meta: [`#${ticket.ticket_number ?? ticket.id}`, t(`adminSupportTickets.status.${ticket.status}`, { defaultValue: ticket.status })].filter(Boolean).join(' · '),
    })), [tickets, t]);
  const ticketRequestRef = useRef(0);
  const ticketLoadingRequestRef = useRef(null);
  const {
    availability,
    busy: availabilityBusy,
    toggleAvailability: updateAvailability,
  } = useAdminSupportAvailability();

  const loadTickets = useCallback(async () => {
    const requestId = ticketRequestRef.current + 1;
    ticketRequestRef.current = requestId;
    ticketLoadingRequestRef.current = requestId;
    setLoading(true);
    setLoadError(null);
    try {
      const params = {};
      if (search) params.search = search;
      if (status) params.status = status;
      if (priority) params.priority = priority;
      if (assigned) params.assigned = assigned;
      if (area) params.area = area;
      params.page = page;
      params.limit = PAGE_SIZE;

      // D-2746: tickets and stats settle independently. The old
      // Promise.all cleared the inbox to empty when only the stats
      // leg failed, so a real queue (Ticket #1001) read as no tickets.
      const [ticketResult, statsResult] = await Promise.allSettled([
        adminApi.get('/admin/support/tickets', { params }),
        adminApi.get('/admin/support/stats'),
      ]);

      if (requestId !== ticketRequestRef.current) return;
      if (statsResult.status === 'fulfilled') setStats(statsResult.value.data || null);
      if (ticketResult.status === 'rejected') throw ticketResult.reason;
      setTickets(ticketResult.value.data.tickets || []);
      setTotal(ticketResult.value.data.total || 0);
      setLastUpdated(new Date());
    } catch (error) {
      if (requestId !== ticketRequestRef.current) return;
      // Keep the last good list on a refresh failure; empty is a
      // claim about the queue, not about the network.
      setLoadError(error?.response?.data?.error || t('adminSupportTickets.loadFailed'));
    } finally {
      if (ticketLoadingRequestRef.current === requestId) {
        ticketLoadingRequestRef.current = null;
        setLoading(false);
      }
    }
  }, [search, status, priority, assigned, area, page, t]);

  useEffect(() => { loadTickets(); }, [loadTickets]);

  // Deep links use the registered inbox route plus a ticket query parameter.
  // This keeps the route contract single and preserves normal authorization.
  useEffect(() => {
    const ticketId = searchParams.get('ticket');
    if (ticketId) {
      setSelected(ticketId);
      setShowDetail(true);
    }
  }, [searchParams]);

  const toggleAvailability = async () => {
    try {
      const nextValue = !availability;
      await updateAvailability();
      toast.success(nextValue ? t('adminSupportTickets.availability.available') : t('adminSupportTickets.availability.unavailable'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminSupportTickets.availability.failed'));
    }
  };
  useEffect(() => {
    if (!socket) return undefined;
    const events = ['support:ticket_updated', 'support:ticket_claimed', 'support:user_reply'];
    const handler = () => loadTickets();
    events.forEach((eventName) => socket.on(eventName, handler));
    return () => events.forEach((eventName) => socket.off(eventName, handler));
  }, [socket, loadTickets]);

  // Item 10: the all-admin 'support:new_ticket' socket broadcast was
  // dropped as a duplicate channel. The scoped in-app notification still
  // emits 'notification:new' to each recipient, so the list reloads off
  // that surviving leg when the notification carries a new ticket.
  useEffect(() => {
    if (!socket) return undefined;
    const handler = (payload) => {
      if (payload?.type === 'new_message' && payload?.data?.supportTicketId) loadTickets();
    };
    socket.on('notification:new', handler);
    return () => socket.off('notification:new', handler);
  }, [socket, loadTickets]);

  const openTicket = (ticket) => {
    setSelected(ticket.id);
    setShowDetail(true);
    const next = new URLSearchParams(searchParams);
    next.set('ticket', ticket.id);
    setSearchParams(next, { replace: true });
  };

  const closeTicketDetail = () => {
    setShowDetail(false);
    setSelected(null);
    const next = new URLSearchParams(searchParams);
    next.delete('ticket');
    setSearchParams(next, { replace: true });
  };

  const totalOpen = stats
    ? (stats.by_status?.open || 0) + (stats.by_status?.assigned || 0) + (stats.by_status?.in_progress || 0)
    : null;

  const activeFilterCount = [search, status, priority, assigned, area].filter(Boolean).length;

  return (
    <div className="min-h-full overflow-visible bg-[radial-gradient(circle_at_top_left,rgba(249,115,22,0.07),transparent_22%),linear-gradient(180deg,var(--surf-gray-950)_0%,var(--surf-hex-0b1120)_100%)] p-4 md:p-6">
      <div className="flex min-h-full flex-col gap-4">
        <AiChatMetricsPanel />
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.55fr_0.75fr]">
          <div className="rounded-[28px] border border-gray-200 dark:border-gray-800 bg-gradient-to-br from-surf-gray-950 via-surf-gray-900 to-surf-gray-950 p-6">
            <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
              <div className="max-w-3xl">
                <div className="flex items-center gap-2 text-sm font-medium text-fg-orange">
                  <Inbox size={15} />
                  {t('adminSupportTickets.header.eyebrow')}
                </div>
                <h1 className="mt-2 text-2xl font-semibold text-gray-900 dark:text-white">{t('adminSupportTickets.title')}</h1>
                <p className="mt-3 text-sm leading-6 text-fg-gray dark:text-gray-400">
                  {t('adminSupportTickets.subtitle')}
                </p>
                <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-line-blue-500/60 bg-blue-500/5 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3">
                    <MessageSquare size={16} className="mt-0.5 shrink-0 text-fg-blue" />
                    <div>
                      <div className="text-sm font-semibold text-fg-blue-strong">{t('adminSupportTickets.banner.title')}</div>
                      <div className="mt-1 text-xs leading-5 text-fg-blue-strong/70">{t('adminSupportTickets.banner.body')}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('/admin/support/chat')}
                    className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-line-blue-400/65 bg-blue-500/10 px-3 py-2 text-xs font-semibold text-fg-blue-strong transition hover:bg-blue-500/20"
                  >
                    {t('adminSupportTickets.banner.open')}
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2 self-start">
                <button
                  onClick={loadTickets}
                  className="flex items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-700 dark:text-gray-300 transition hover:border-gray-300 dark:hover:border-gray-600 hover:text-gray-900 dark:hover:text-white"
                >
                  <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                  {t('adminSupportTickets.refresh')}
                </button>
              <button
                onClick={toggleAvailability}
                disabled={availabilityBusy || availability === null}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition disabled:opacity-85 ${
                  availability
                    ? 'border-green-600/40 bg-green-500/15 text-fg-green hover:bg-green-500/20'
                    : 'border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-fg-gray dark:text-gray-400 hover:border-gray-300 dark:hover:border-gray-600 hover:text-gray-900 dark:hover:text-white'
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${availability ? 'bg-green-400' : 'bg-surf-gray-600'}`} />
                {availability ? t('adminSupportTickets.availability.availableShort') : t('adminSupportTickets.availability.unavailableShort')}
              </button>
                {stats?.unassigned > 0 && (
                  <div className="rounded-full bg-solid-orange px-3 py-1 text-xs font-medium text-on-solid">
                    {t('adminSupportTickets.unassignedBadge', { count: stats.unassigned })}
                  </div>
                )}
              </div>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-3 xl:grid-cols-4">
              <StatCard
                icon={Inbox}
                label={t('adminSupportTickets.stats.openQueue')}
                value={totalOpen}
                tone="text-fg-white"
                detail={t('adminSupportTickets.stats.openQueueDetail')}
              />
              <StatCard
                icon={User}
                label={t('adminSupportTickets.stats.myTickets')}
                value={stats?.my_open ?? '–'}
                tone="text-fg-orange"
                detail={t('adminSupportTickets.stats.myTicketsDetail')}
              />
              <StatCard
                icon={AlertTriangle}
                label={t('adminSupportTickets.stats.unassigned')}
                value={stats?.unassigned ?? '–'}
                tone="text-fg-blue"
                detail={t('adminSupportTickets.stats.unassignedDetail')}
              />
              <StatCard
                icon={CheckCircle}
                label={t('adminSupportTickets.stats.resolvedToday')}
                value={stats?.resolved_today ?? stats?.today_resolved ?? '–'}
                tone="text-fg-green"
                detail={t('adminSupportTickets.stats.resolvedTodayDetail')}
              />
            </div>
          </div>

          <div className="rounded-[28px] border border-gray-200 dark:border-gray-800 bg-gray-50/90 dark:bg-gray-950/90 p-5">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <div className="text-sm font-medium text-gray-900 dark:text-white">{t('adminSupportTickets.quickRoutes.title')}</div>
                <div className="mt-1 text-xs text-fg-gray-muted">{t('adminSupportTickets.quickRoutes.subtitle')}</div>
              </div>
              <Flag size={15} className="text-fg-gray" />
            </div>
            <SupportToolLinks onNavigate={(to) => navigate(to)} className="grid grid-cols-1 gap-2 sm:grid-cols-2" />
          </div>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 xl:grid-cols-[420px_minmax(0,1fr)]">
          <div className={`${showDetail ? 'hidden xl:flex' : 'flex'} min-h-0 flex-col rounded-[28px] border border-gray-200 dark:border-gray-800 bg-gray-50/90 dark:bg-gray-950/90`}>
            <div className="border-b border-gray-200 dark:border-gray-800 px-5 py-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-lg font-semibold text-gray-900 dark:text-white">{t('adminSupportTickets.inbox.title')}</div>
                  <div className="mt-1 text-sm text-fg-gray-muted">
                    {t('adminSupportTickets.inbox.count', { count: total })}
                  </div>
                  {lastUpdated && <div className="mt-1 text-xs text-fg-gray">{t('adminSupportTickets.inbox.updated', { time: lastUpdated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) })}</div>}
                </div>
                <div className="rounded-full border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-1 text-xs text-fg-gray dark:text-gray-400">
                  {t('adminSupportTickets.inbox.filters', { count: activeFilterCount })}
                </div>
              </div>

              <div className="mt-4 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white/80 dark:bg-gray-900/80 p-3">
                <SuggestDropdown
                  id="tickets-search"
                  items={ticketSuggestItems}
                  value={search}
                  onQueryChange={(q) => { setSearch(q); setPage(1); }}
                  onSelect={(item) => { setSearch(item.title || ''); setPage(1); }}
                  recentsKey="oxsteed_admin_ticket_recents"
                  placeholder={t('adminSupportTickets.inbox.searchPlaceholder')}
                  ariaLabel={t('adminSupportTickets.inbox.searchPlaceholder')}
                  className="sd-admin-dark"
                />

                <div className="mt-3 flex items-center gap-2 text-xs text-fg-gray-muted">
                  <Filter size={12} />
                  {t('adminSupportTickets.inbox.filterHint')}
                </div>

                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <select
                    value={status}
                    onChange={(event) => { setStatus(event.target.value); setPage(1); }}
                    className="rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-xs text-gray-700 dark:text-gray-300 focus:border-line-orange-500 focus:outline-none"
                  >
                    <option value="">{t('adminSupportTickets.filters.allStatuses')}</option>
                    <option value="open">{t('adminSupportTickets.status.open')}</option>
                    <option value="assigned">{t('adminSupportTickets.status.assigned')}</option>
                    <option value="in_progress">{t('adminSupportTickets.status.inProgress')}</option>
                    <option value="waiting_user">{t('adminSupportTickets.status.waitingUser')}</option>
                    <option value="resolved">{t('adminSupportTickets.status.resolved')}</option>
                    <option value="closed">{t('adminSupportTickets.status.closed')}</option>
                  </select>
                  <select
                    value={priority}
                    onChange={(event) => { setPriority(event.target.value); setPage(1); }}
                    className="rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-xs text-gray-700 dark:text-gray-300 focus:border-line-orange-500 focus:outline-none"
                  >
                    <option value="">{t('adminSupportTickets.filters.allPriorities')}</option>
                    <option value="urgent">{t('adminSupportTickets.priority.urgent')}</option>
                    <option value="high">{t('adminSupportTickets.priority.high')}</option>
                    <option value="normal">{t('adminSupportTickets.priority.normal')}</option>
                    <option value="low">{t('adminSupportTickets.priority.low')}</option>
                  </select>
                  <select
                    value={assigned}
                    onChange={(event) => { setAssigned(event.target.value); setPage(1); }}
                    className="rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-xs text-gray-700 dark:text-gray-300 focus:border-line-orange-500 focus:outline-none"
                  >
                    <option value="">{t('adminSupportTickets.filters.allAgents')}</option>
                    <option value="me">{t('adminSupportTickets.filters.mine')}</option>
                    <option value="unassigned">{t('adminSupportTickets.filters.unassigned')}</option>
                  </select>
                  <select
                    value={area}
                    onChange={(event) => { setArea(event.target.value); setPage(1); }}
                    className="rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-xs text-gray-700 dark:text-gray-300 focus:border-line-orange-500 focus:outline-none"
                  >
                    <option value="">{t('adminSupportTickets.filters.allAreas')}</option>
                    {SUPPORT_AREAS.map((entry) => (
                      <option key={entry.id} value={entry.id}>{t(`support.hub.areas.${entry.id}`)}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {loadError && (
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line-red-500/65 bg-red-500/10 px-4 py-3 text-sm text-fg-red">
                  <span>{loadError}</span>
                  <button type="button" onClick={loadTickets} disabled={loading} className="rounded-lg border border-line-red-400/65 px-3 py-1.5 text-xs font-semibold hover:bg-red-500/10 disabled:opacity-85">{t('adminSupportTickets.inbox.tryAgain')}</button>
                </div>
              )}
              {loading && !tickets.length ? (
                <div className="flex h-32 items-center justify-center text-sm text-fg-gray-muted">
                  <div className="mr-2 h-5 w-5 animate-spin rounded-full border-2 border-line-orange-500 border-t-transparent" />
                  {t('adminSupportTickets.inbox.loading')}
                </div>
              ) : tickets.length === 0 ? (
                <div className="flex h-full min-h-[260px] flex-col items-center justify-center rounded-[24px] border border-dashed border-gray-200 dark:border-gray-800 bg-white/40 dark:bg-gray-900/40 px-6 text-center">
                  <div className="mb-4 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-4 text-fg-gray-muted">
                    <CheckCircle size={28} />
                  </div>
                  <div className="text-base font-medium text-gray-700 dark:text-gray-200">{loadError ? t('adminSupportTickets.empty.unavailableTitle') : t('adminSupportTickets.empty.noMatchTitle')}</div>
                  <div className="mt-2 max-w-sm text-sm leading-6 text-fg-gray-muted">
                    {loadError ? t('adminSupportTickets.detail.unavailableBody') : t('adminSupportTickets.empty.noMatchBody')}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {tickets.map((ticket) => (
                    <TicketRow
                      key={ticket.id}
                      ticket={ticket}
                      selected={selected === ticket.id}
                      onClick={() => openTicket(ticket)}
                    />
                  ))}
                </div>
              )}
            </div>

            {/* T10-F02: pagination controls */}
            {total > PAGE_SIZE && (
              <div className="flex items-center justify-center gap-3 py-3 border-t border-gray-200 dark:border-gray-800">
                <button
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                  disabled={page <= 1}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-85"
                >
                  {t('common.previous', { defaultValue: 'Previous' })}
                </button>
                <span className="text-xs text-fg-gray dark:text-gray-400">
                  {t('adminSupportTickets.pageOf', { defaultValue: 'Page {{page}} of {{total}}', page, total: Math.ceil(total / PAGE_SIZE) })}
                </span>
                <button
                  onClick={() => setPage(p => Math.min(Math.ceil(total / PAGE_SIZE), p + 1))}
                  disabled={page >= Math.ceil(total / PAGE_SIZE)}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-85"
                >
                  {t('common.next', { defaultValue: 'Next' })}
                </button>
              </div>
            )}
          </div>

          <div className={`${showDetail ? 'flex' : 'hidden xl:flex'} min-h-0 flex-col`}>
            {selected ? (
              <>
                <div className="mb-3 xl:hidden">
                  <button
                    onClick={closeTicketDetail}
                    className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-sm text-fg-gray dark:text-gray-400 transition hover:text-gray-900 dark:hover:text-white"
                  >
                    ← {t('adminSupportTickets.detail.backToInbox')}
                  </button>
                </div>
                <TicketDetail
                  key={selected}
                  ticketId={selected}
                  currentUserId={user?.id}
                  isSuper={isSuper}
                  onUpdated={loadTickets}
                  detailHref={adminRoute('supportTicketDetail').path.replace(':id', selected)}
                />
              </>
            ) : (
              <DetailPlaceholder
                total={total}
                unassigned={stats?.unassigned ?? '–'}
                mine={stats?.my_open ?? '–'}
                onNavigate={navigate}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
