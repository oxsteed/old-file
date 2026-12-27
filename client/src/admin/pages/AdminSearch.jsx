import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useSearchParams, Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Search, User, Briefcase, MessageSquare, Loader2,
  AlertTriangle, CreditCard, LifeBuoy, Star, Gavel,
  ChevronLeft, ChevronRight,
} from 'lucide-react';
import adminApi from '../../lib/adminApi';
import AdminErrorState from '../lib/AdminErrorState';
import { adminDate } from '../lib/formatters';
import { useAuth } from '../../hooks/useAuth';
import { useMyScopes } from '../lib/GrantGuard';
import { SuggestDropdown } from '../../components/SuggestDropdown';
import '../lib/suggestDropdownAdmin.css';

// ── Helpers ───────────────────────────────────────────────────────────────────

function Badge({ text, colorClass }) {
  return (
    <span className={`px-2 py-0.5 text-xs rounded-full font-medium ${colorClass}`}>
      {text}
    </span>
  );
}

function ts(dateStr) {
  return adminDate(dateStr, {
    month: 'short', day: 'numeric', year: 'numeric',
  });
}

function money(val) {
  if (val == null) return '-';
  return `$${parseFloat(val).toFixed(2)}`;
}

// ── Result section components ─────────────────────────────────────────────────

function UserResults({ users }) {
  const { t } = useTranslation();
  if (!users?.length) return <Empty />;
  return (
    <div className="divide-y divide-gray-200 dark:divide-gray-800">
      {users.map(u => (
        <Link
          key={u.id}
          to={`/admin/users/${u.id}`}
          className="flex items-center gap-3 py-3 px-4 hover:bg-gray-100/50 dark:hover:bg-gray-800/50 transition group"
        >
          <div className="w-8 h-8 rounded-full bg-gray-200 dark:bg-gray-700 flex items-center justify-center text-xs font-bold text-gray-700 dark:text-gray-300 shrink-0">
            {(u.first_name?.[0] || '?').toUpperCase()}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-gray-900 dark:text-white truncate group-hover:text-fg-orange transition">
              {u.first_name} {u.last_name}
            </p>
            <p className="text-xs text-fg-gray dark:text-gray-400 truncate">{u.email}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Badge text={u.role} colorClass="bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300" />
            {u.is_banned  && <Badge text={t('adminSearch.badgeBanned')}   colorClass="bg-surf-red-900 text-fg-red" />}
            {!u.is_active && <Badge text={t('adminSearch.badgeInactive')} colorClass="bg-surf-yellow-900 text-fg-yellow" />}
            <span className="text-xs text-fg-gray-muted">{ts(u.created_at)}</span>
          </div>
        </Link>
      ))}
    </div>
  );
}

function JobResults({ jobs }) {
  const { t } = useTranslation();
  if (!jobs?.length) return <Empty />;
  const STATUS_COLOR = {
    published:   'bg-surf-green-900 text-fg-green',
    in_progress: 'bg-surf-blue-900 text-fg-blue',
    completed:   'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300',
    cancelled:   'bg-surf-red-900 text-fg-red',
  };
  return (
    <div className="divide-y divide-gray-200 dark:divide-gray-800">
      {jobs.map(j => (
        <Link
          key={j.id}
          to={`/admin/jobs/${j.id}`}
          className="block py-3 px-4 hover:bg-gray-100/50 dark:hover:bg-gray-800/50 transition group"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-gray-900 dark:text-white truncate group-hover:text-fg-orange transition">{j.title}</p>
              <p className="text-xs text-fg-gray dark:text-gray-400 mt-0.5">
                {j.client_name} · {j.location_city}{j.location_state ? `, ${j.location_state}` : ''}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Badge text={t(`adminJobs.status.${j.status || 'unknown'}`, { defaultValue: (j.status || 'unknown').replace(/_/g, ' ') })} colorClass={STATUS_COLOR[j.status] || 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300'} />
              <span className="text-xs text-fg-gray-muted">{ts(j.created_at)}</span>
            </div>
          </div>
          <p className="text-xs text-fg-gray-muted mt-1">
            {j.category_name && <span className="mr-2">{j.category_name}</span>}
            {j.budget_min != null && <span>{money(j.budget_min)}–{money(j.budget_max)}</span>}
          </p>
        </Link>
      ))}
    </div>
  );
}

function MessageResults({ messages }) {
  if (!messages?.length) return <Empty />;
  return (
    <div className="divide-y divide-gray-200 dark:divide-gray-800">
      {messages.map(m => (
        <div key={m.id} className="py-3 px-4">
          <div className="flex items-start justify-between gap-3 mb-1">
            <p className="text-xs font-medium text-gray-700 dark:text-gray-300">
              {m.sender_name}
              <span className="text-fg-gray-muted ml-1">({m.sender_email})</span>
            </p>
            <span className="text-xs text-fg-gray-muted shrink-0">{ts(m.created_at)}</span>
          </div>
          <p className="text-sm text-gray-700 dark:text-gray-300 line-clamp-2">{m.content}</p>
        </div>
      ))}
    </div>
  );
}

function DisputeResults({ disputes }) {
  const { t } = useTranslation();
  if (!disputes?.length) return <Empty />;
  const STATUS_COLOR = {
    open:         'bg-surf-yellow-900 text-fg-yellow',
    under_review: 'bg-surf-blue-900 text-fg-blue',
    escalated:    'bg-surf-orange-900 text-fg-orange',
    resolved_poster: 'bg-surf-green-900 text-fg-green',
    resolved_helper: 'bg-surf-green-900 text-fg-green',
    closed:       'bg-gray-200 dark:bg-gray-700 text-fg-gray dark:text-gray-400',
  };
  return (
    <div className="divide-y divide-gray-200 dark:divide-gray-800">
      {disputes.map(d => (
        <Link
          key={d.id}
          to={`/admin/disputes/${d.id}`}
          className="block py-3 px-4 hover:bg-gray-100/50 dark:hover:bg-gray-800/50 transition group"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-gray-900 dark:text-white truncate group-hover:text-fg-orange transition">
                {d.job_title}
              </p>
              <p className="text-xs text-fg-gray dark:text-gray-400 mt-0.5">
                {d.raised_by_name} vs {d.against_name}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Badge text={d.status} colorClass={STATUS_COLOR[d.status] || 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300'} />
              <span className="text-xs text-fg-gray-muted">{ts(d.created_at)}</span>
            </div>
          </div>
          <p className="text-xs text-fg-gray-muted mt-1 line-clamp-1">
            <span className="capitalize mr-1">{d.reason}</span>·{' '}
            {d.description}
          </p>
          {d.refund_amount && (
            <p className="text-xs text-fg-blue-muted mt-0.5">{t('adminSearch.refundLabel')} {money(d.refund_amount)}</p>
          )}
        </Link>
      ))}
    </div>
  );
}

function PaymentResults({ payments }) {
  if (!payments?.length) return <Empty />;
  const STATUS_COLOR = {
    pending:    'bg-surf-yellow-900 text-fg-yellow',
    authorized: 'bg-surf-blue-900 text-fg-blue',
    captured:   'bg-surf-green-900 text-fg-green',
    released:   'bg-surf-green-900 text-fg-green',
    refunded:   'bg-surf-orange-900 text-fg-orange',
    disputed:   'bg-surf-red-900 text-fg-red',
    failed:     'bg-surf-red-900 text-fg-red-muted',
  };
  return (
    <div className="divide-y divide-gray-200 dark:divide-gray-800">
      {payments.map(p => (
        <div key={p.id} className="py-3 px-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{p.job_title}</p>
              <p className="text-xs text-fg-gray dark:text-gray-400 mt-0.5">
                {p.payer_name} → {p.payee_name}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-sm font-semibold text-gray-900 dark:text-white">{money(p.amount)}</span>
              <Badge text={p.status} colorClass={STATUS_COLOR[p.status] || 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300'} />
              <span className="text-xs text-fg-gray-muted">{ts(p.created_at)}</span>
            </div>
          </div>
          {p.stripe_payment_intent_id && (
            <p className="text-xs text-fg-gray font-mono mt-1 truncate">
              {p.stripe_payment_intent_id}
            </p>
          )}
          <p className="text-xs text-fg-gray-muted mt-0.5">
            Fee: {money(p.platform_fee)} · Payout: {money(p.helper_payout)}
          </p>
        </div>
      ))}
    </div>
  );
}

function SupportResults({ tickets }) {
  const { t: tt } = useTranslation();
  if (!tickets?.length) return <Empty />;
  const PRIORITY_KEY = {
    low: 'priority.low', normal: 'priority.normal', high: 'priority.high', urgent: 'priority.urgent',
  };
  const STATUS_KEY = {
    open: 'status.open', assigned: 'status.assigned', in_progress: 'status.inProgress',
    waiting_user: 'status.waitingUser', resolved: 'status.resolved', closed: 'status.closed',
  };
  const PRIORITY_COLOR = {
    low:    'bg-gray-200 dark:bg-gray-700 text-fg-gray dark:text-gray-400',
    normal: 'bg-surf-blue-900 text-fg-blue',
    high:   'bg-surf-orange-900 text-fg-orange',
    urgent: 'bg-surf-red-900 text-fg-red',
  };
  const STATUS_COLOR = {
    open:         'bg-surf-yellow-900 text-fg-yellow',
    assigned:     'bg-surf-blue-900 text-fg-blue',
    in_progress:  'bg-surf-blue-900 text-fg-blue',
    waiting_user: 'bg-surf-purple-900 text-fg-purple',
    resolved:     'bg-surf-green-900 text-fg-green',
    closed:       'bg-gray-200 dark:bg-gray-700 text-fg-gray dark:text-gray-400',
  };
  return (
    <div className="divide-y divide-gray-200 dark:divide-gray-800">
      {tickets.map(t => (
        <Link
          key={t.id}
          to={`/admin/support?ticket=${encodeURIComponent(t.id)}`}
          className="block py-3 px-4 hover:bg-gray-100/50 dark:hover:bg-gray-800/50 transition group"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-gray-900 dark:text-white truncate group-hover:text-fg-orange transition">
                #{t.ticket_number} · {t.subject}
              </p>
              <p className="text-xs text-fg-gray dark:text-gray-400 mt-0.5">
                {t.name} ({t.email})
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Badge text={tt(`adminSupportTickets.${PRIORITY_KEY[t.priority] || 'priority.normal'}`, { defaultValue: t.priority })} colorClass={PRIORITY_COLOR[t.priority] || 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300'} />
              <Badge text={tt(`adminSupportTickets.${STATUS_KEY[t.status] || 'status.open'}`, { defaultValue: t.status })} colorClass={STATUS_COLOR[t.status]     || 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300'} />
              <span className="text-xs text-fg-gray-muted">{ts(t.created_at)}</span>
            </div>
          </div>
          <p className="text-xs text-fg-gray-muted mt-0.5 capitalize">{t.category}</p>
        </Link>
      ))}
    </div>
  );
}

function ReviewResults({ reviews }) {
  const { t } = useTranslation();
  if (!reviews?.length) return <Empty />;
  return (
    <div className="divide-y divide-gray-200 dark:divide-gray-800">
      {reviews.map(r => (
        <div key={r.id} className="py-3 px-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{r.job_title}</p>
              <p className="text-xs text-fg-gray dark:text-gray-400 mt-0.5">
                {r.reviewer_name} → {r.reviewee_name}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-fg-yellow-muted text-xs font-semibold">{'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)}</span>
              {!r.is_public && <Badge text={t('adminSearch.badgeHidden')} colorClass="bg-gray-200 dark:bg-gray-700 text-fg-gray dark:text-gray-400" />}
              <span className="text-xs text-fg-gray-muted">{ts(r.created_at)}</span>
            </div>
          </div>
          {r.comment && (
            <p className="text-xs text-fg-gray dark:text-gray-400 mt-1 line-clamp-2">{r.comment}</p>
          )}
        </div>
      ))}
    </div>
  );
}

function BidResults({ bids }) {
  if (!bids?.length) return <Empty />;
  const STATUS_COLOR = {
    pending:   'bg-surf-yellow-900 text-fg-yellow',
    accepted:  'bg-surf-green-900 text-fg-green',
    rejected:  'bg-surf-red-900 text-fg-red',
    withdrawn: 'bg-gray-200 dark:bg-gray-700 text-fg-gray dark:text-gray-400',
    expired:   'bg-gray-200 dark:bg-gray-700 text-fg-gray-muted',
  };
  return (
    <div className="divide-y divide-gray-200 dark:divide-gray-800">
      {bids.map(b => (
        <div key={b.id} className="py-3 px-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{b.job_title}</p>
              <p className="text-xs text-fg-gray dark:text-gray-400 mt-0.5">{b.helper_name} ({b.helper_email})</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-sm font-semibold text-gray-900 dark:text-white">{money(b.amount)}</span>
              <Badge text={b.status} colorClass={STATUS_COLOR[b.status] || 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300'} />
              <span className="text-xs text-fg-gray-muted">{ts(b.created_at)}</span>
            </div>
          </div>
          {b.message && (
            <p className="text-xs text-fg-gray-muted mt-1 line-clamp-1">{b.message}</p>
          )}
        </div>
      ))}
    </div>
  );
}

function Empty() {
  const { t } = useTranslation();
  return <p className="text-sm text-fg-gray-muted py-4 text-center">{t('adminSearch.empty')}</p>;
}

// ── Pagination control ────────────────────────────────────────────────────────

function Pagination({ type, page, total, limit, onPage }) {
  const { t } = useTranslation();
  const pages = Math.ceil(total / limit);
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-between px-4 py-2 border-t border-gray-200 dark:border-gray-800 text-xs text-fg-gray-muted">
      <span>
        {t('adminSearch.pagination', { page, pages, total })}
      </span>
      <div className="flex gap-1">
        <button
          onClick={() => onPage(type, page - 1)}
          disabled={page <= 1}
          className="p-1 rounded hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-85 transition"
        >
          <ChevronLeft size={14} />
        </button>
        <button
          onClick={() => onPage(type, page + 1)}
          disabled={page >= pages}
          className="p-1 rounded hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-85 transition"
        >
          <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────

const ALL_TYPES = [
  'users', 'jobs', 'messages',
  'disputes', 'payments', 'support_tickets', 'reviews', 'bids',
];

const ENTITY_GRANT_REQUIREMENTS = {
  users: 'manage_users',
  jobs: 'manage_operations',
  messages: 'manage_support',
  disputes: 'manage_disputes',
  payments: 'view_financials',
  support_tickets: 'manage_support',
  reviews: 'moderate_content',
  bids: 'moderate_content',
};

const getTypeMeta = (t) => ({
  users:           { icon: User,          label: t('adminSearch.typeUsers'),           color: 'text-fg-blue-muted'   },
  jobs:            { icon: Briefcase,     label: t('adminSearch.typeJobs'),            color: 'text-fg-green-muted'  },
  messages:        { icon: MessageSquare, label: t('adminSearch.typeMessages'),        color: 'text-fg-purple-muted' },
  disputes:        { icon: AlertTriangle, label: t('adminSearch.typeDisputes'),        color: 'text-fg-orange-muted' },
  payments:        { icon: CreditCard,    label: t('adminSearch.typePayments'),        color: 'text-fg-emerald-muted'},
  support_tickets: { icon: LifeBuoy,      label: t('adminSearch.typeSupportTickets'),  color: 'text-fg-sky-muted'    },
  reviews:         { icon: Star,          label: t('adminSearch.typeReviews'),         color: 'text-fg-yellow-muted' },
  bids:            { icon: Gavel,         label: t('adminSearch.typeBids'),            color: 'text-fg-rose-muted'   },
});

const RESULT_COMPONENT = {
  users:           (rows) => <UserResults    users={rows}    />,
  jobs:            (rows) => <JobResults     jobs={rows}     />,
  messages:        (rows) => <MessageResults messages={rows} />,
  disputes:        (rows) => <DisputeResults disputes={rows} />,
  payments:        (rows) => <PaymentResults payments={rows} />,
  support_tickets: (rows) => <SupportResults tickets={rows}  />,
  reviews:         (rows) => <ReviewResults  reviews={rows}  />,
  bids:            (rows) => <BidResults     bids={rows}     />,
};

export default function AdminSearch() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { loading: scopesLoading, scopes } = useMyScopes();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [query,   setQuery]   = useState(searchParams.get('q') || '');
  const [input,   setInput]   = useState(searchParams.get('q') || '');
  const [results, setResults] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState(null);
  const [types,   setTypes]   = useState([]);
  // Per-type page state
  const [pages, setPages]     = useState(
    Object.fromEntries(ALL_TYPES.map(t => [t, 1]))
  );
  const searchRequestRef = useRef({ controller: null, seq: 0 });
  const liveSearchTimerRef = useRef(null);
  const searchWrapRef = useRef(null);
  const LIMIT = 10;
  const TYPE_META = getTypeMeta(t);
  const permittedTypes = useMemo(() => {
    if (user?.role === 'super_admin') return ALL_TYPES;
    const granted = new Set(scopes);
    return ALL_TYPES.filter((type) => granted.has(ENTITY_GRANT_REQUIREMENTS[type]));
  }, [scopes, user?.role]);

  // The server rejects explicitly requested types without their domain grant.
  // Resolve the same scope before the first search so the default request is
  // useful for ordinary search staff instead of failing with a blanket 403.
  useEffect(() => {
    if (scopesLoading) return;
    setTypes((current) => {
      const retained = current.filter((type) => permittedTypes.includes(type));
      return retained.length ? retained : permittedTypes;
    });
  }, [permittedTypes, scopesLoading]);

  const unavailableSources = Object.entries(results?.source_status || {})
    .filter(([, state]) => state === 'unavailable')
    .map(([type]) => TYPE_META[type]?.label || type);

  // Preserve the old input's autoFocus through the typeahead wrapper.
  useEffect(() => {
    searchWrapRef.current?.querySelector('input')?.focus();
  }, []);

  // Abort the in-flight search when this page unmounts.
  useEffect(() => () => {
    searchRequestRef.current.controller?.abort();
    if (liveSearchTimerRef.current) clearTimeout(liveSearchTimerRef.current);
  }, []);

  // Abortable and sequence-guarded: a new search cancels the previous one,
  // and a slower earlier response can never clobber newer results.
  const doSearch = useCallback(async (q, entityTypes, pageMap) => {
    if (!q || q.trim().length < 2) return;
    const prev = searchRequestRef.current;
    prev.controller?.abort();
    const controller = new AbortController();
    const seq = prev.seq + 1;
    searchRequestRef.current = { controller, seq };
    setLoading(true);
    setError(null);
    try {
      // Fan out one request per type that needs a non-default page,
      // or a single combined request when all active pages are 1.
      // Only check active (included) types - deactivated types may retain
      // a stale page > 1 from a previous session without affecting this query.
      const allPage1 = entityTypes.every(t => (pageMap[t] || 1) === 1);

      let payload;
      if (allPage1) {
        const { data } = await adminApi.get('/admin/search', {
          params: { q: q.trim(), types: entityTypes.join(','), limit: LIMIT, page: 1 },
          signal: controller.signal,
        });
        payload = data;
      } else {
        // For paginated state, fetch each active type individually so we can
        // honour their individual page numbers, then merge. All requests must
        // succeed; a partial failure surfaces as an error, never as silently
        // incomplete results.
        const responses = await Promise.all(
          entityTypes.map(t =>
            adminApi.get('/admin/search', {
              params: { q: q.trim(), types: t, limit: LIMIT, page: pageMap[t] || 1 },
              signal: controller.signal,
            })
          )
        );

        payload = {
          query: q.trim(),
          entity_types: entityTypes,
          total: 0,
          totals: {},
          page: 1,
          limit: LIMIT,
          results: Object.fromEntries(ALL_TYPES.map(t => [t, []])),
        };
        responses.forEach((res, i) => {
          const d = res.data;
          const t = entityTypes[i];
          payload.results[t] = d.results[t] || [];
          payload.totals[t]  = d.totals?.[t] || 0;
          payload.total     += (d.results[t] || []).length;
        });
      }
      if (searchRequestRef.current.seq !== seq) return; // stale
      setResults(payload);
    } catch (err) {
      if (controller.signal.aborted || searchRequestRef.current.seq !== seq) return;
      setError(err.response?.data?.error || t('adminSearch.searchFailed'));
      setResults(null);
    } finally {
      if (searchRequestRef.current.seq === seq) setLoading(false);
    }
  }, []);

  // Run search when URL param changes.
  // Always reset per-type pages to 1 here so that sidebar navigation
  // (which bypasses handleSubmit) never carries stale page offsets into
  // a new query.
  useEffect(() => {
    const q = searchParams.get('q') || '';
    setInput(q);
    setQuery(q);
    if (!scopesLoading && types.length && q.trim().length >= 2) {
      const freshPages = Object.fromEntries(ALL_TYPES.map(t => [t, 1]));
      setPages(freshPages);
      doSearch(q, types, freshPages);
    }
  }, [doSearch, searchParams, scopesLoading, types]);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (input.trim().length < 2) return;
    // A pending debounced keystroke must not fire a second search after this one.
    if (liveSearchTimerRef.current) clearTimeout(liveSearchTimerRef.current);
    // Reset pages on new query
    setPages(Object.fromEntries(ALL_TYPES.map(t => [t, 1])));
    setSearchParams({ q: input.trim() });
  };

  // Debounced live results: typing updates the same URL param the submit
  // path uses, so the existing search effect does the work. Only fires when
  // the debounced value actually differs from the current URL param.
  const handleQueryChange = (value) => {
    setInput(value);
    if (liveSearchTimerRef.current) clearTimeout(liveSearchTimerRef.current);
    if (value.trim().length >= 2) {
      liveSearchTimerRef.current = setTimeout(() => {
        if (searchParams.get('q') !== value.trim()) {
          setSearchParams({ q: value.trim() });
        }
      }, 500);
    }
  };

  // Typeahead items for the search input: top hits across every result
  // type, fed by the debounced live results. Linkable types navigate to
  // their admin detail page; the rest just narrow the query.
  const searchSuggestItems = useMemo(() => {
    const grouped = results?.results;
    if (!grouped) return [];
    const items = [];
    const push = (id, title, meta, icon, to) => {
      if (title) items.push({ id, title, meta, icon, to });
    };
    (grouped.users || []).forEach((u) =>
      push(
        `user:${u.id}`,
        `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.email,
        u.email,
        <User size={14} aria-hidden="true" />,
        `/admin/users/${u.id}`
      )
    );
    (grouped.jobs || []).forEach((j) =>
      push(
        `job:${j.id}`,
        j.title,
        [j.client_name, j.location_city].filter(Boolean).join(' · '),
        <Briefcase size={14} aria-hidden="true" />,
        `/admin/jobs/${j.id}`
      )
    );
    (grouped.support_tickets || []).forEach((ticket) =>
      push(
        `ticket:${ticket.id}`,
        `#${ticket.ticket_number} · ${ticket.subject}`,
        ticket.email,
        <LifeBuoy size={14} aria-hidden="true" />,
        `/admin/support?ticket=${encodeURIComponent(ticket.id)}`
      )
    );
    (grouped.disputes || []).forEach((d) =>
      push(
        `dispute:${d.id}`,
        d.job_title,
        `${d.raised_by_name || ''} vs ${d.against_name || ''}`,
        <AlertTriangle size={14} aria-hidden="true" />,
        `/admin/disputes/${d.id}`
      )
    );
    (grouped.messages || []).forEach((m) =>
      push(
        `message:${m.id}`,
        (m.content || '').slice(0, 80),
        m.sender_name || m.sender_email,
        <MessageSquare size={14} aria-hidden="true" />,
        null
      )
    );
    (grouped.payments || []).forEach((p) =>
      push(
        `payment:${p.id}`,
        p.job_title,
        `${p.payer_name || ''} → ${p.payee_name || ''}`,
        <CreditCard size={14} aria-hidden="true" />,
        null
      )
    );
    (grouped.reviews || []).forEach((r) =>
      push(
        `review:${r.id}`,
        r.job_title,
        `${r.reviewer_name || ''} → ${r.reviewee_name || ''}`,
        <Star size={14} aria-hidden="true" />,
        null
      )
    );
    (grouped.bids || []).forEach((b) =>
      push(
        `bid:${b.id}`,
        b.job_title,
        b.helper_name || b.helper_email,
        <Gavel size={14} aria-hidden="true" />,
        null
      )
    );
    return items.slice(0, 24);
  }, [results]);

  const handleSuggestionSelect = (item) => {
    if (item.to) {
      navigate(item.to);
    } else {
      setInput(item.title || '');
    }
  };

  const toggleType = (t) => {
    setTypes(prev => {
      const next = prev.includes(t) ? prev.filter(x => x !== t) : [...prev, t];
      return next.length ? next : prev;
    });
  };

  const handlePageChange = useCallback((type, newPage) => {
    const updated = { ...pages, [type]: newPage };
    setPages(updated);
    doSearch(query, types, updated);
  }, [pages, query, types, doSearch]);

  return (
    <div className="p-4 sm:p-8 max-w-4xl">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('adminSearch.title')}</h1>
        <p className="text-fg-gray dark:text-gray-400 text-sm mt-1">
          {t('adminSearch.description')}
        </p>
      </div>

      {/* Search form */}
      <form onSubmit={handleSubmit} className="flex gap-2 mb-4">
        <div className="relative flex-1" ref={searchWrapRef}>
          <SuggestDropdown
            id="admin-search"
            className="sd-admin-dark"
            items={searchSuggestItems}
            value={input}
            onQueryChange={handleQueryChange}
            onSelect={handleSuggestionSelect}
            recentsKey="oxsteed_admin_search_recents"
            placeholder={t(results?.contact_search?.mode === 'exact_email_phone' ? 'adminSearch.exactContactSearchPlaceholder' : 'adminSearch.searchPlaceholder')}
            ariaLabel={t(results?.contact_search?.mode === 'exact_email_phone' ? 'adminSearch.exactContactSearchPlaceholder' : 'adminSearch.searchPlaceholder')}
          />
        </div>
        <button
          type="submit"
          disabled={loading || input.trim().length < 2}
          className="px-4 py-2 bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-sm font-semibold rounded-lg transition disabled:opacity-85 disabled:cursor-not-allowed"
        >
          {t('adminSearch.submit')}
        </button>
      </form>

      {/* Type filters */}
      <div className="flex gap-2 mb-6 flex-wrap">
        {permittedTypes.map(t => {
          const { icon: Icon, label } = TYPE_META[t];
          const active = types.includes(t);
          return (
            <button
              key={t}
              onClick={() => toggleType(t)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
                active
                  ? 'bg-gray-200 dark:bg-gray-700 border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white'
                  : 'bg-transparent border-gray-300 dark:border-gray-700 text-fg-gray-muted hover:border-gray-500'
              }`}
            >
              <Icon size={12} />
              {label}
              {results?.totals?.[t] > 0 && active && (
                <span className="ml-1 bg-surf-gray-600 text-gray-700 dark:text-gray-300 rounded-full px-1.5 py-0.5 text-[10px] font-semibold">
                  {results.totals[t]}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Loading */}
      {loading && (
        <div className="flex items-center justify-center py-12">
          <Loader2 size={24} className="animate-spin text-fg-orange-muted" />
        </div>
      )}

      {/* Error */}
      {error && !loading && (
        <AdminErrorState
          message={error}
          onRetry={() => doSearch(query, types, pages)}
        />
      )}

      {/* Results */}
      {!loading && results && (
        <>
          <p className="text-xs text-fg-gray-muted mb-4">
            {t('adminSearch.resultsFor', { count: results.total, query: results.query })}
          </p>
          {unavailableSources.length > 0 && (
            <p className="mb-4 rounded-lg border border-yellow-700/50 bg-yellow-500/11 px-3 py-2 text-xs text-fg-yellow-strong" role="alert">
              {t('adminSearch.sourcesUnavailable', { sources: unavailableSources.join(', ') })}
            </p>
          )}

          {permittedTypes.filter(t => types.includes(t)).map(t => {
            const { icon: Icon, label, color } = TYPE_META[t];
            const rows  = results.results?.[t] || [];
            const total = results.totals?.[t]  || rows.length;
            if (!rows.length) return null;
            return (
              <div key={t} className="mb-6 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl overflow-hidden">
                <div className="flex items-center gap-2 px-4 py-3 border-b border-gray-200 dark:border-gray-800">
                  <Icon size={14} className={color} />
                  <h2 className="text-sm font-semibold text-gray-900 dark:text-white">{label}</h2>
                  <span className="ml-auto text-xs text-fg-gray-muted">
                    {t('adminSearch.rowsOf', { shown: rows.length, total })}
                  </span>
                </div>
                {RESULT_COMPONENT[t](rows)}
                <Pagination
                  type={t}
                  page={pages[t] || 1}
                  total={total}
                  limit={LIMIT}
                  onPage={handlePageChange}
                />
              </div>
            );
          })}

          {results.total === 0 && (
            <div className="py-16 text-center">
              <Search size={36} className="mx-auto mb-3 text-gray-700" />
              <p className="text-fg-gray-muted text-sm">{t('adminSearch.noResultsFor', { query: results.query })}</p>
            </div>
          )}
        </>
      )}

      {/* Empty state */}
      {!loading && !results && !error && (
        <div className="py-16 text-center">
          <Search size={36} className="mx-auto mb-3 text-gray-700" />
          <p className="text-fg-gray-muted text-sm">{t('adminSearch.emptyHint')}</p>
        </div>
      )}
    </div>
  );
}
