import { SkeletonList } from '../components/ui/Skeleton';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  Bell,
  Briefcase,
  CheckCircle2,
  ChevronRight,
  Clock3,
  ExternalLink,
  FileText,
  Filter,
  Link2,
  MessageCircle,
  RefreshCw,
  ShoppingBag,
  Wallet,
} from 'lucide-react';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import PageMeta from '../components/PageMeta';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';
import { formatDateTime, formatMoney } from '../lib/format';
import { moneyMinor } from '../lib/moneyExact';
import useNotifications from '../hooks/useNotifications';
import { openNotificationDestination } from '../shared/notificationDestinations.js';
import './ActivityPage.css';
import ConfirmPaymentReceiptModal from '../components/ConfirmPaymentReceiptModal';

const ACTIVITY_FILTERS = [
  { key: 'all', labelKey: 'filters.all' },
  { key: 'notifications', labelKey: 'filters.notifications' },
  { key: 'bids', labelKey: 'filters.bids' },
  { key: 'orders', labelKey: 'filters.orders' },
  { key: 'bookings', labelKey: 'filters.bookings' },
  { key: 'messages', labelKey: 'filters.messages' },
  { key: 'support', labelKey: 'filters.support' },
];

const EVENT_ICONS = {
  notification: Bell,
  bid: Briefcase,
  order: ShoppingBag,
  booking: Clock3,
  message: MessageCircle,
  support_case: CheckCircle2,
  restaurant_support_case: CheckCircle2,
};

const EVENT_FILTER_BY_SOURCE = {
  notification: 'notifications',
  bid: 'bids',
  order: 'orders',
  food_order: 'orders',
  booking: 'bookings',
  message: 'messages',
  support_case: 'support',
  restaurant_support_case: 'support',
};

const PAYMENT_STATUS_STYLES = {
  requested: 'bg-yellow-500/15 text-fg-yellow-muted',
  viewed: 'bg-blue-500/15 text-fg-blue-muted',
  processor_pending: 'bg-blue-500/15 text-fg-blue-muted',
  authorized: 'bg-blue-500/15 text-fg-blue-muted',
  confirmed: 'bg-emerald-500/15 text-fg-emerald-muted',
  settled: 'bg-emerald-500/15 text-fg-emerald-muted',
  cancelled: 'bg-gray-500/15 text-fg-gray-muted',
  expired: 'bg-gray-500/15 text-fg-gray-muted',
  failed: 'bg-red-500/15 text-fg-red-muted',
};

// Exponent-correct money (D-2197): minor units are scaled by the
// currency's own exponent (JPY 0, KWD 3), and a missing currency is never
// replaced with USD. Without a currency the raw minor amount is shown.
function money(amountCents, currencyCode, locale) {
  if (amountCents == null || amountCents === '') return '';
  const code = typeof currencyCode === 'string' && /^[A-Za-z]{3}$/.test(currencyCode.trim()) ? currencyCode.trim().toUpperCase() : null;
  const minor = Number(amountCents);
  if (!Number.isSafeInteger(minor)) return '';
  if (!code) return String(minor);
  const out = moneyMinor(minor, code, locale);
  return out === '—' ? `${code} ${minor}` : out;
}

function formatEventDetail(event) {
  // D-2745: the card already renders subtitle as the body line. The
  // old fallback to subtitle here printed every notification body
  // twice (detail is null for notifications, subtitle is the body).
  const detail = event.detail || event.description || '';
  return detail && detail !== event.subtitle ? detail : '';
}

function eventFilterKey(event) {
  return EVENT_FILTER_BY_SOURCE[event.source] || EVENT_FILTER_BY_SOURCE[event.type] || 'all';
}

function ActivityIcon({ event }) {
  const Icon = EVENT_ICONS[event.source] || EVENT_ICONS[event.type] || Activity;
  return (
    <div className="w-11 h-11 rounded-2xl bg-orange-500/10 text-fg-orange-muted flex items-center justify-center shrink-0">
      <Icon size={18} />
    </div>
  );
}

function StatCard({ label, value, hint, icon: Icon }) {
  return (
    <article className="rounded-2xl border ox-activity-border ox-activity-panelbg p-4 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-[11px] uppercase tracking-[0.2em] ox-activity-faint">{label}</p>
          <div className="mt-2 text-2xl font-semibold ox-activity-strong">{value}</div>
        </div>
        {Icon && (
          <div className="w-10 h-10 rounded-2xl bg-orange-500/10 text-fg-orange-muted flex items-center justify-center">
            <Icon size={18} />
          </div>
        )}
      </div>
      <p className="mt-3 text-sm ox-activity-muted">{hint}</p>
    </article>
  );
}

const SOURCE_LABEL_KEYS = {
  notification: 'filters.notifications',
  bid: 'filters.bids',
  order: 'filters.orders',
  food_order: 'filters.orders',
  booking: 'filters.bookings',
  message: 'filters.messages',
  support_case: 'filters.support',
  restaurant_support_case: 'filters.support',
};

function ActivityCard({ event, onOpen, onMarkRead }) {
  const { t, i18n } = useTranslation();
  const actionLabel = event.actionLabel || t('activity.open');
  const isNotification = event.source === 'notification';
  const unread = Boolean(event.isUnread);
  const sourceKey = SOURCE_LABEL_KEYS[event.source];
  const [markFailed, setMarkFailed] = useState(false);
  const openTarget = async () => {
    // D-2743: tap-through marks a notification read first (same rule
    // as the bell panel) and only opens when the server confirmed;
    // a failed mark leaves the row unread and says so.
    setMarkFailed(false);
    if (isNotification && unread) {
      const marked = await onMarkRead?.(event);
      if (marked === false) { setMarkFailed(true); return; }
    }
    onOpen(event.actionUrl);
  };
  const amount = event.amountMinor != null ? money(event.amountMinor, event.currencyCode, i18n.language) : '';
  return (
    <article className={`ox-activity-card${unread ? ' ox-activity-card--unread' : ''}`}>
      <div className="flex gap-3">
        <ActivityIcon event={event} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="ox-activity-strong font-semibold leading-tight">{event.title}</h3>
              <p className="ox-activity-muted mt-1 text-sm">{event.subtitle}</p>
            </div>
            {event.eventAt && (
              <span className="ox-activity-faint text-xs shrink-0">{formatDateTime(event.eventAt)}</span>
            )}
          </div>

          {(amount || formatEventDetail(event)) && (
            <p className="ox-activity-body mt-3 text-sm leading-relaxed">
              {amount && <span className="ox-activity-strong font-semibold">{amount}</span>}
              {amount && formatEventDetail(event) ? ' · ' : ''}
              {formatEventDetail(event)}
            </p>
          )}

          {markFailed && (
            <p className="mt-3 text-sm text-red-600 dark:text-red-300" role="alert">{t('notificationPanel.markReadFailed')}</p>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="ox-activity-chip inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide">
              {sourceKey ? t(`activity.${sourceKey}`) : t('activity.filters.all')}
            </span>
            {unread && (
              <span className="inline-flex items-center rounded-full bg-blue-500/15 px-2.5 py-1 text-[11px] font-semibold text-blue-600 dark:text-blue-300">
                {t('activity.unread')}
              </span>
            )}
            <span className="ms-auto flex flex-wrap items-center gap-2">
              {isNotification && unread && (
                <button
                  type="button"
                  onClick={() => onMarkRead?.(event)}
                  className="ox-activity-btn-secondary inline-flex min-h-[44px] items-center gap-1 rounded-full px-3 text-sm font-semibold"
                  data-track="ui.activity.markread"
                >
                  <CheckCircle2 size={15} />
                  {t('activity.markRead')}
                </button>
              )}
              {event.actionUrl && (
                <button
                  type="button"
                  onClick={openTarget}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-full bg-solid-orange px-4 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover" data-track="ui.4fe3ffa8c8.1"
                >
                  {actionLabel}
                  <ChevronRight size={15} className="rtl:rotate-180" />
                </button>
              )}
            </span>
          </div>
        </div>
      </div>
    </article>
  );
}

// Day grouping (D-2197): Today, Yesterday, then the localized date.
function dayKey(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'unknown';
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function groupByDay(events) {
  const groups = [];
  for (const event of events) {
    const key = dayKey(event.eventAt);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.events.push(event);
    else groups.push({ key, at: event.eventAt, events: [event] });
  }
  return groups;
}

const PAGE_SIZE = 30;
const FILTER_KEYS = ACTIVITY_FILTERS.map((f) => f.key);

function humanizeEventType(type) {
  const words = String(type || '').replace(/_/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : '';
}

function AuditTimeline({ events, request, t, i18n }) {
  if (!events || events.length === 0) {
    return <p className="text-sm ox-activity-faint">{t('activity.historyEmpty')}</p>;
  }
  return (
    <ol className="relative mt-1 space-y-4 border-s ox-activity-border ps-5">
      {events.map((event) => {
        const details = event.details && typeof event.details === 'object' && !Array.isArray(event.details)
          ? event.details
          : {};
        return (
          <li key={event.id} className="relative">
            <span
              className="absolute -start-[23px] top-1 h-2.5 w-2.5 rounded-full bg-emerald-400 ring-4 ring-line-emerald-400/45"
              aria-hidden="true"
            />
            <p className="text-sm font-semibold ox-activity-strong">
              {t(`activity.auditEvents.${event.event_type}`, humanizeEventType(event.event_type))}
            </p>
            <p className="mt-0.5 text-xs ox-activity-faint">
              {event.actor_name}
              {event.created_at ? ` · ${formatDateTime(event.created_at)}` : ''}
            </p>
            {(details.amount_cents != null || details.confirmation_code || details.note || details.proof || details.proof_link) && (
              <div className="mt-1 space-y-0.5 text-xs ox-activity-muted">
                {details.amount_cents != null && (
                  <p>
                    {t('activity.auditAmount')}: <span className="ox-activity-strong">{money(details.amount_cents, details.currency_code || request.currencyCode, i18n.language)}</span>
                  </p>
                )}
                {details.confirmation_code && (
                  <p>
                    {t('activity.confirmationCode')}: <span className="ox-activity-strong">{details.confirmation_code}</span>
                  </p>
                )}
                {details.note && (
                  <p>
                    {t('activity.note')}: <span className="ox-activity-strong">{details.note}</span>
                  </p>
                )}
                {(details.proof || details.proof_link) && (
                  <p>{t('activity.auditProof')}: <span className="ox-activity-strong">{t('activity.proofLinkAvailable')}</span></p>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function PaymentRequestCard({ request, onConfirm, currentUserId }) {
  const { t, i18n } = useTranslation();
  const isRecipient = request.payeeId && String(request.payeeId) === String(currentUserId);
  const confirmed = request.status === 'confirmed' || !!request.confirmedAt;
  const metadata = request.metadata || {};
  const clientMetadata = metadata.clientMetadata || {};
  const proofAttachment = request.proofAttachment || metadata.proofAttachment || clientMetadata.proofAttachment || null;
  const proofLink = request.proofLink || metadata.proofLink || clientMetadata.proofLink || proofAttachment?.url || '';
  const confirmationCode = request.confirmationCode || metadata.confirmationCode || clientMetadata.confirmationCode || '';
  const note = request.confirmationNote || metadata.confirmationNote || metadata.note || clientMetadata.confirmationNote || clientMetadata.note || '';
  const amountLabel = money(request.amountCents, request.currencyCode, i18n.language);
  const [expanded, setExpanded] = useState(false);
  const [auditEvents, setAuditEvents] = useState(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState('');

  const toggleHistory = async () => {
    if (expanded) {
      setExpanded(false);
      return;
    }
    setExpanded(true);
    if (auditEvents || auditLoading) return;
    setAuditLoading(true);
    setAuditError('');
    try {
      const { data } = await api.get(`/main-app/payment-requests/${request.id}`);
      const payload = data?.data || data || {};
      setAuditEvents(Array.isArray(payload.events) ? payload.events : []);
    } catch (err) {
      setAuditError(t('activity.historyError'));
    } finally {
      setAuditLoading(false);
    }
  };

  return (
    <article className="rounded-2xl border ox-activity-border ox-activity-panelbg p-4 shadow-sm">
      <div className="flex gap-3">
        <div className="w-11 h-11 rounded-2xl bg-emerald-500/10 text-fg-emerald-muted flex items-center justify-center shrink-0">
          <Wallet size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
            <h3 className="ox-activity-strong font-semibold leading-tight">{request.description || t('activity.paymentRecord')}</h3>
              <p className="mt-1 text-sm ox-activity-muted">
                {request.sourceType?.replace('_', ' ')}{request.sourceId ? ` · ${request.sourceId}` : ''}
              </p>
            </div>
            <span className="text-sm font-semibold ox-activity-strong">{amountLabel}</span>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide ${PAYMENT_STATUS_STYLES[request.status] || 'ox-activity-chipbg ox-activity-muted'}`}>
              {request.status}
            </span>
            {request.settlementMode && (
              <span className="inline-flex items-center rounded-full ox-activity-chipbg px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide ox-activity-muted">
                {request.settlementMode.replace('_', ' ')}
              </span>
            )}
            {confirmed && (
              <span className="inline-flex items-center rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-fg-emerald">
                {t('activity.confirmedInApp')}
              </span>
            )}
          </div>

          <div className="mt-3 space-y-1 text-sm ox-activity-muted">
            {confirmationCode && <p>{t('activity.confirmationCode')}: <span className="ox-activity-strong">{confirmationCode}</span></p>}
            {note && <p>{t('activity.note')}: <span className="ox-activity-strong">{note}</span></p>}
            {(proofAttachment?.name || proofLink) && (
              <div className="space-y-1">
                {proofAttachment?.name && (
                  <p className="flex items-center gap-2">
                    {t('activity.attachment')}: <span className="ox-activity-strong">{proofAttachment.name}</span>
                    <Link2 size={14} />
                  </p>
                )}
                {proofLink && (
                  <p className="flex items-center gap-2">
                    {t('activity.proofLinkAvailable')}
                    <Link2 size={14} />
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            {proofLink && (
              <a
                href={proofLink}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-full ox-activity-chipbg px-3 py-1.5 text-sm font-medium ox-activity-strong transition hover:bg-veil/10" data-track="ui.4fe3ffa8c8.2"
                >
                  {t('activity.openProof')} <ExternalLink size={14} />
                </a>
            )}
            {isRecipient && !confirmed && (
              <button
                type="button"
                onClick={() => onConfirm(request)}
                className="inline-flex items-center gap-1 rounded-full bg-emerald-500 px-3 py-1.5 text-sm font-semibold ox-activity-strong transition hover:bg-emerald-600" data-track="ui.4fe3ffa8c8.3"
              >
                <CheckCircle2 size={14} />
                {t('activity.confirmReceipt')}
              </button>
            )}
            <button
              type="button"
              onClick={toggleHistory}
              aria-expanded={expanded}
              className="inline-flex items-center gap-1 rounded-full ox-activity-chipbg px-3 py-1.5 text-sm font-medium ox-activity-strong transition hover:bg-veil/10" data-track="ui.4fe3ffa8c8.4"
            >
              <ChevronRight size={14} className={`transition-transform ${expanded ? 'rotate-90' : ''}`} />
              {expanded ? t('activity.hideHistory') : t('activity.viewHistory')}
            </button>
          </div>

          {expanded && (
            <div className="mt-4 border-t ox-activity-border pt-4">
              {auditLoading && (
                <p className="text-sm ox-activity-faint">{t('activity.historyLoading')}</p>
              )}
              {auditError && !auditLoading && (
                <p className="text-sm text-fg-red-muted">{auditError}</p>
              )}
              {!auditLoading && !auditError && (
                <AuditTimeline events={auditEvents} request={request} t={t} i18n={i18n} />
              )}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

const NOTIFICATION_TEXT_LIMITED = 1;
const MESSAGE_TEXT_LIMITED = 2;
function activitySearchLimitations(data) {
  if (!Array.isArray(data?.contract?.sources)) return 0;
  let limited = 0;
  for (const source of data.contract.sources) {
    if (source.key === 'notifications' && source.errorCode === 'new_message_notification_encrypted_search_not_available') limited |= NOTIFICATION_TEXT_LIMITED;
    if (source.key === 'messages' && source.errorCode === 'primary_message_encrypted_search_not_available') limited |= MESSAGE_TEXT_LIMITED;
  }
  return limited;
}

export default function ActivityPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    unreadCount: bellUnread,
    markAsReadOrThrow: markNotificationRead,
    markAllAsReadOrThrow: markAllNotificationsRead,
    refresh: refreshNotifications,
  } = useNotifications();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [messageSearchLimited,setMessageSearchLimited]=useState(0);
  const [events, setEvents] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [paymentRequests, setPaymentRequests] = useState([]);
  const filterParam = searchParams.get('filter');
  const selectedFilter = FILTER_KEYS.includes(filterParam) ? filterParam : 'all';
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [confirmingRequest, setConfirmingRequest] = useState(null);
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const requestSeq = useRef(0);

  // Debounce the search box so typing does not fire a request per key.
  useEffect(() => {
    const id = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(id);
  }, [searchInput]);

  const setSelectedFilter = useCallback((key) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (key === 'all') next.delete('filter'); else next.set('filter', key);
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const feedParams = useCallback((cursor) => {
    const params = { paged: 1, limit: PAGE_SIZE, filter: selectedFilter };
    if (search) params.q = search;
    if (cursor) params.cursor = cursor;
    return params;
  }, [selectedFilter, search]);

  const loadActivity = useCallback(async ({ silent = false } = {}) => {
    const seq = ++requestSeq.current;
    if (silent) setRefreshing(true);
    else setLoading(true);
    setError('');
    setMessageSearchLimited(0);
    try {
      const [activityRes, paymentRes] = await Promise.all([
        api.get('/main-app/activity', { params: feedParams(null) }),
        api.get('/main-app/payment-requests?limit=40'),
      ]);
      if (seq !== requestSeq.current) return;
      setEvents(Array.isArray(activityRes.data?.events) ? activityRes.data.events : []);
      setMessageSearchLimited(activitySearchLimitations(activityRes.data));
      setNextCursor(activityRes.data?.nextCursor || null);
      setHasMore(Boolean(activityRes.data?.hasMore));
      setPaymentRequests(Array.isArray(paymentRes.data?.paymentRequests) ? paymentRes.data.paymentRequests : []);
    } catch (err) {
      if (seq !== requestSeq.current) return;
      const message = err?.response?.data?.error?.message
        || err?.response?.data?.message
        || t('activity.loadFailed');
      setError(message);
    } finally {
      if (seq === requestSeq.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [t, feedParams]);

  useEffect(() => {
    loadActivity();
  }, [loadActivity]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    const seq = requestSeq.current;
    setLoadingMore(true);
    try {
      const { data } = await api.get('/main-app/activity', { params: feedParams(nextCursor) });
      if (seq !== requestSeq.current) return;
      const more = Array.isArray(data?.events) ? data.events : [];
      setMessageSearchLimited((previous)=>previous|activitySearchLimitations(data));
      setEvents((prev) => {
        const seen = new Set(prev.map((e) => e.id));
        return [...prev, ...more.filter((e) => !seen.has(e.id))];
      });
      setNextCursor(data?.nextCursor || null);
      setHasMore(Boolean(data?.hasMore));
    } catch {
      if (seq === requestSeq.current) setError(t('activity.loadMoreFailed'));
    } finally {
      setLoadingMore(false);
    }
  }, [nextCursor, loadingMore, feedParams, t]);

  // Live badge sync (D-2197): the notifications store refreshes on
  // socket notification:new. When its unread count changes while this
  // page is open, read state stays in step with the bell badge.
  // Review follow-up: later pages the user loaded are kept. The first
  // page is re-read and merged into the loaded list instead of
  // replacing it, so an own mark-read no longer collapses the feed to
  // page 1. If the re-read fails, the feed is reloaded from the server
  // so Activity and the badge reconcile.
  const lastBellUnread = useRef(bellUnread);
  const syncLoadedPages = useCallback(async () => {
    const seq = requestSeq.current;
    try {
      const { data } = await api.get('/main-app/activity', { params: feedParams(null) });
      if (seq !== requestSeq.current) return;
      const fresh = Array.isArray(data?.events) ? data.events : [];
      setMessageSearchLimited(activitySearchLimitations(data));
      const freshById = new Map(fresh.map((e) => [e.id, e]));
      setEvents((prev) => {
        const known = new Set(prev.map((e) => e.id));
        const added = fresh.filter((e) => !known.has(e.id));
        const merged = prev.map((e) => (freshById.has(e.id) ? { ...e, ...freshById.get(e.id) } : e));
        return [...added, ...merged];
      });
    } catch {
      if (seq === requestSeq.current) loadActivity({ silent: true });
    }
  }, [feedParams, loadActivity]);
  useEffect(() => {
    if (lastBellUnread.current === bellUnread) return;
    lastBellUnread.current = bellUnread;
    syncLoadedPages();
  }, [bellUnread, syncLoadedPages]);

  const handleMarkRead = useCallback(async (event) => {
    if (event.source !== 'notification') return true;
    setEvents((prev) => prev.map((e) => (e.id === event.id ? { ...e, isUnread: false } : e)));
    try {
      await markNotificationRead(event.sourceId);
      return true;
    } catch {
      setEvents((prev) => prev.map((e) => (e.id === event.id ? { ...e, isUnread: true } : e)));
      refreshNotifications?.();
      return false;
    }
  }, [markNotificationRead]);

  const handleMarkAllRead = useCallback(async () => {
    const before = events;
    setEvents((prev) => prev.map((e) => (e.source === 'notification' ? { ...e, isUnread: false } : e)));
    try {
      await markAllNotificationsRead();
      await refreshNotifications?.();
    } catch {
      setEvents(before);
      refreshNotifications?.();
    }
  }, [events, markAllNotificationsRead, refreshNotifications]);

  const groups = useMemo(() => groupByDay(events), [events]);

  const dayLabel = useCallback((at) => {
    const d = new Date(at);
    if (Number.isNaN(d.getTime())) return t('activity.dayUnknown');
    const today = new Date();
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    if (dayKey(at) === dayKey(today.toISOString())) return t('activity.dayToday');
    if (dayKey(at) === dayKey(yesterday.toISOString())) return t('activity.dayYesterday');
    const locale = i18n.language === 'ht' ? 'fr-HT' : i18n.language;
    try {
      return new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' }).format(d);
    } catch {
      return d.toDateString();
    }
  }, [t, i18n.language]);

  // One unread rule across badge, panel and Activity: the notification
  // unread count is the shared store count (server is_read = false).
  const unreadCount = bellUnread;
  const paymentActionCount = useMemo(
    () => paymentRequests.filter((request) => request.status !== 'confirmed' && request.status !== 'settled').length,
    [paymentRequests]
  );
  const confirmedCount = useMemo(
    () => paymentRequests.filter((request) => request.status === 'confirmed' || request.confirmedAt).length,
    [paymentRequests]
  );

  const handleOpen = useCallback((path) => {
    // D-2740: admin destinations are a separate document; the shared
    // contract decides document vs SPA navigation.
    openNotificationDestination(path, { navigate });
  }, [navigate]);

  const handleConfirm = useCallback((request) => {
    setConfirmingRequest(request);
    setConfirmModalOpen(true);
  }, []);

  const handleConfirmSuccess = useCallback((updatedRequest) => {
    if (!updatedRequest) return;
    setPaymentRequests((prev) => prev.map((request) => (
      String(request.id) === String(updatedRequest.id) ? { ...request, ...updatedRequest } : request
    )));
    loadActivity({ silent: true });
  }, [loadActivity]);

  return (
    <div className="ox-activity-page min-h-screen">
      <PageMeta title={t('activity.title')} noIndex />
      <Navbar />

      <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="ox-activity-hero mb-6 flex flex-col gap-4 rounded-3xl border p-6 shadow-lg lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-line-orange-500/55 bg-orange-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.2em] text-orange-600 dark:text-orange-300">
              <Activity size={13} />
              {t('activity.liveHistory')}
            </div>
            <h1 className="ox-activity-strong mt-4 text-3xl font-bold tracking-tight sm:text-4xl">
              {t('activity.title')}
            </h1>
            <p className="ox-activity-body mt-3 max-w-2xl text-sm leading-6 sm:text-base">
              {t('activity.description')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleMarkAllRead}
              disabled={unreadCount === 0}
              className="ox-activity-btn-secondary inline-flex min-h-[44px] items-center gap-2 rounded-full px-4 text-sm font-medium disabled:opacity-85"
              data-track="ui.activity.markall"
            >
              <CheckCircle2 size={15} />
              {t('activity.markAllRead')}
            </button>
            <button
              type="button"
              onClick={() => { loadActivity({ silent: true }); refreshNotifications?.(); }}
              className="ox-activity-btn-secondary inline-flex min-h-[44px] items-center gap-2 rounded-full px-4 text-sm font-medium" data-track="ui.4fe3ffa8c8.5"
            >
              <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />
              {t('activity.refresh')}
            </button>
          </div>
        </div>

        {error && (
          <div role="alert" className="mb-6 rounded-2xl border border-line-red-500/55 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-200">
            {error}
          </div>
        )}

        <section className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <StatCard label={t('activity.stats.unread')} value={unreadCount} hint={t('activity.stats.unreadHint')} icon={Bell} />
          <StatCard label={t('activity.stats.paymentRecords')} value={paymentRequests.length} hint={t('activity.stats.paymentRecordsHint')} icon={Wallet} />
          <StatCard label={t('activity.stats.needsConfirmation')} value={paymentActionCount} hint={t('activity.stats.needsConfirmationHint')} icon={CheckCircle2} />
          <StatCard label={t('activity.stats.confirmedReceipts')} value={confirmedCount} hint={t('activity.stats.confirmedReceiptsHint')} icon={FileText} />
        </section>

        <section className="ox-activity-panel mb-6 rounded-2xl border p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="ox-activity-body flex items-center gap-2 text-sm font-semibold">
              <Filter size={15} className="text-fg-orange-muted" />
              {t('activity.filterActivity')}
            </div>
            <label className="ox-activity-search flex min-h-[44px] w-full items-center gap-2 rounded-full border px-4 sm:w-80">
              <span className="ox-activity-sr">{t('activity.searchLabel')}</span>
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={t('activity.searchPlaceholder')}
                className="w-full bg-transparent text-sm outline-none"
                maxLength={100}
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label={t('activity.filterActivity')}>
            {ACTIVITY_FILTERS.map((filter) => {
              const active = selectedFilter === filter.key;
              return (
                <button
                  key={filter.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelectedFilter(filter.key)}
                  className={`min-h-[44px] rounded-full px-4 py-2 text-sm font-medium transition ${
                    active
                      ? 'bg-solid-orange text-on-solid shadow-lg shadow-orange-500/20'
                      : 'ox-activity-btn-secondary'
                  }`} data-track="ui.4fe3ffa8c8.6"
                >
                  {t(`activity.${filter.labelKey}`)}
                </button>
              );
            })}
          </div>
        </section>

        <section className="grid gap-6 xl:grid-cols-[minmax(0,1.45fr)_minmax(320px,0.85fr)]">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="ox-activity-strong text-xl font-semibold">{t('activity.feedTitle')}</h2>
                <p className="ox-activity-muted mt-1 text-sm">
                  {t('activity.feedDescription')}
                </p>
              </div>
            </div>

            {!loading && Boolean(messageSearchLimited & NOTIFICATION_TEXT_LIMITED) && (
              <p role="status" className="ox-activity-panel ox-activity-muted rounded-lg border p-3 text-sm">
                {t('activity.messageNotificationSearchLimited')}
              </p>
            )}
            {!loading && Boolean(messageSearchLimited & MESSAGE_TEXT_LIMITED) && (
              <p role="status" className="ox-activity-panel ox-activity-muted rounded-lg border p-3 text-sm">
                {t('activity.messageBodySearchLimited')}
              </p>
            )}
            {loading ? (
              <div className="ox-activity-panel rounded-3xl border p-8">
                <SkeletonList count={5} />
              </div>
            ) : events.length ? (
              <div className="space-y-6">
                {groups.map((group) => (
                  <section key={group.key + String(group.at)} aria-label={dayLabel(group.at)}>
                    <h3 className="ox-activity-day mb-3 text-xs font-semibold uppercase tracking-[0.18em]">{dayLabel(group.at)}</h3>
                    <div className="space-y-4">
                      {group.events.map((event) => (
                        <ActivityCard key={event.id} event={event} onOpen={handleOpen} onMarkRead={handleMarkRead} />
                      ))}
                    </div>
                  </section>
                ))}
                {hasMore && nextCursor && (
                  <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={loadMore}
                      disabled={loadingMore}
                      className="ox-activity-btn-secondary inline-flex min-h-[44px] items-center gap-2 rounded-full px-5 text-sm font-semibold disabled:opacity-85"
                      data-track="ui.activity.loadmore"
                    >
                      {loadingMore ? t('activity.loadingMore') : t('activity.loadMore')}
                    </button>
                  </div>
                )}
              </div>
            ) : search && (messageSearchLimited & MESSAGE_TEXT_LIMITED) ? null : (
              <div className="ox-activity-panel rounded-3xl border p-8 text-center">
                <p className="ox-activity-strong text-lg font-semibold">{search ? t('activity.searchEmptyTitle') : t('activity.emptyTitle')}</p>
                <p className="ox-activity-muted mt-2 text-sm">
                  {search ? t('activity.searchEmptyDescription') : t('activity.emptyDescription')}
                </p>
              </div>
            )}
          </div>

          <aside className="space-y-4">
            <div className="ox-activity-panel rounded-3xl border p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="ox-activity-strong text-lg font-semibold">{t('activity.paymentReceipts')}</h2>
                  <p className="ox-activity-muted mt-1 text-sm">
                    {t('activity.paymentDescription')}
                  </p>
                </div>
                <Wallet size={18} className="text-fg-orange-muted" />
              </div>

              <div className="mt-4 space-y-3">
                {paymentRequests.length ? (
                  paymentRequests.slice(0, 8).map((request) => (
                    <PaymentRequestCard
                      key={request.id}
                      request={request}
                      currentUserId={user?.id}
                      onConfirm={handleConfirm}
                    />
                  ))
                ) : (
                  <div className="ox-activity-chip rounded-2xl border border-dashed p-4 text-sm">
                    {t('activity.noPaymentRecords')}
                  </div>
                )}
              </div>
            </div>

            <div className="ox-activity-panel rounded-3xl border p-5">
              <div className="ox-activity-strong flex items-center gap-2 text-sm font-semibold">
                <Clock3 size={16} className="text-fg-orange-muted" />
                {t('activity.coverageTitle')}
              </div>
              <ul className="ox-activity-muted mt-4 space-y-3 text-sm">
                <li className="flex gap-2">
                  <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-fg-emerald-muted" />
                  {t('activity.coverageFeed')}
                </li>
                <li className="flex gap-2">
                  <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-fg-emerald-muted" />
                  {t('activity.coverageConfirmations')}
                </li>
                <li className="flex gap-2">
                  <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-fg-emerald-muted" />
                  {t('activity.coverageProof')}
                </li>
              </ul>
            </div>
          </aside>
        </section>
      </main>

      <Footer />

      <ConfirmPaymentReceiptModal
        isOpen={confirmModalOpen}
        paymentRequest={confirmingRequest}
        onClose={() => {
          setConfirmModalOpen(false);
          setConfirmingRequest(null);
        }}
        onSuccess={handleConfirmSuccess}
      />
    </div>
  );
}
