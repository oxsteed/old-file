// Unified admin dashboard (control-state slice 5, D-1263/D-1264).
//
// One home instead of 64 tabs: a sidebar groups the 195 admin routes into
// the 10 groups from the approved unified mockup, every section opens
// inside the same frame (React Router Links only, never a new tab), and
// detail pages stay the existing pages. This slice builds the shell, the
// smart Home, and the Access group (UnifiedDashboardAccess.jsx). The other
// eight groups are landing pages that list their real sections; they do
// not rebuild the 106 existing admin pages.
//
// Every Home widget is wired to a real existing endpoint, verified
// firsthand (D-1266/D-1267). A widget whose source is missing, forbidden,
// or failed shows "Not available" instead of a fabricated number:
//   - priority queue: access-control requests + tier changes,
//     staff/device signup provisioning requests (G-4, D-1340), monitoring
//     incident-summary, disputes/admin/all, admin money-approvals,
//     admin reconciliation, admin media flags, learn admin submissions,
//     operations overview SLA breaches
//   - health strip: /api/health, /api/health/deep, fleet-worker-heartbeats,
//     operations overview (webhooks, payments, incidents)
//   - key metrics: operations overview statusSummary totals
//   - search: /api/admin/search (users, jobs) + /api/admin/businesses
//     (businesses) + the static section index
//   - recent activity: /api/admin/audit-log
//   - access summary + legal-hold summary: access-control features
// No verified admin endpoint exists for signups-this-week, volume, or the
// Didit first-try pass rate, so those metrics read "Not available"
// (D-1267). No fictional sample data is used anywhere on this page.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import adminApi from '../lib/adminApi';
import { adminRoute } from '../adminRouteManifest';
import {
  DASHBOARD_GROUPS,
  buildPriorityQueue,
  filterSearchIndex,
  healthFromSources,
  heldFeatures,
} from '../lib/unifiedDashboardModel';
import UnifiedDashboardAccess, { useAccessGroupData } from './UnifiedDashboardAccess';

const K = 'unifiedDashboard';

const SEVERITY_STYLE = {
  critical: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
  high: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  medium: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300',
  low: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
};

function formatDate(value, language) {
  if (!value) return null;
  try {
    return new Date(value).toLocaleDateString(language || 'en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  } catch { return String(value); }
}

function formatMoney(cents, currency) {
  if (cents === null || cents === undefined) return null;
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD' }).format(Number(cents) / 100);
  } catch { return `${Number(cents) / 100}`; }
}

// ── Priority queue assembly (D-1265) ────────────────────────────────────
// Each source contributes rows built only from fields verified firsthand in
// the page that already renders that source. Count-only sources (SLA
// breaches) contribute one row with the count, never fabricated titles.
function queueFromSources({ requests, features, provisioning, incidents, disputes, moneyApprovals, recon, mediaFlags, learn, slaBreaches }) {
  const items = [];
  for (const r of requests || []) {
    items.push({
      id: `access-${r.id}`,
      kind: 'access',
      severity: r.status === 'awaiting_identity' ? 'medium' : (r.first_approved_by ? 'high' : 'medium'),
      title: `${r.name || r.email}`,
      meta: `${r.feature_key} · ${r.status === 'pending_second_approval' ? '1 of 2' : '0 of 2'} approvals`,
      to: '/admin/unified-dashboard/access',
      createdAt: r.created_at,
    });
  }
  // G-4 (D-1340): staff and device signup intents become provisioning
  // requests (signupIntent.js) that no queue read before this slice.
  // They surface here as access rows, decided on the access requests page.
  for (const p of provisioning || []) {
    items.push({
      id: `provisioning-${p.id}`,
      kind: 'access',
      severity: 'medium',
      title: `${p.applicantName || p.applicantEmail || p.id}`,
      meta: `${p.kind} · ${p.intent || p.status}`,
      to: '/admin/access-requests',
      createdAt: p.createdAt,
    });
  }
  for (const f of features || []) {
    if (!f.pendingChange) continue;
    items.push({
      id: `tier-${f.key}`,
      kind: 'access',
      severity: 'medium',
      title: `${f.key}`,
      meta: `tier ${f.pendingChange.fromLevel} to ${f.pendingChange.toLevel} · 1 of 2 approvals`,
      to: '/admin/unified-dashboard/access',
      createdAt: f.pendingChange.createdAt,
    });
  }
  for (const inc of incidents?.recentIncidents || []) {
    if (inc.resolved_at) continue;
    items.push({
      id: `incident-${inc.id}`,
      kind: 'safety',
      severity: ['critical', 'high', 'medium', 'low'].includes(inc.severity) ? inc.severity : 'medium',
      title: inc.message || inc.type || `incident ${inc.id}`,
      meta: `${inc.type || ''} · ${inc.occurrence_count ? `${inc.occurrence_count} occurrences` : ''}`.trim(),
      to: '/admin/operations/incidents',
      createdAt: inc.created_at || inc.last_seen_at,
    });
  }
  for (const d of disputes || []) {
    items.push({
      id: `dispute-${d.id}`,
      kind: 'jobs',
      severity: d.status === 'open' ? 'high' : 'medium',
      title: d.job_title || d.reason?.replace(/_/g, ' ') || `dispute ${String(d.id).split('-')[0]}`,
      meta: `${d.reason?.replace(/_/g, ' ') || d.status}${d.job_amount ? ` · $${Number(d.job_amount).toFixed(2)}` : ''}`,
      to: '/admin/disputes',
      createdAt: d.created_at || null,
    });
  }
  for (const a of moneyApprovals || []) {
    items.push({
      id: `money-${a.id}`,
      kind: 'money',
      severity: 'high',
      title: `${a.movementType} · ${a.resolvedSubject || ''}`.trim(),
      meta: `${a.movementReason || ''}${a.amountCents != null ? ` · ${formatMoney(a.amountCents, a.currencyCode)}` : ''} · 1 of 2 approvals`,
      to: '/admin/super/money-approvals',
      createdAt: a.requestedAt,
    });
  }
  for (const e of recon?.exceptions || []) {
    items.push({
      id: `recon-${e.id}`,
      kind: 'money',
      severity: ['critical', 'high', 'medium', 'low'].includes(e.severity) ? e.severity : 'medium',
      title: e.summary || e.domain,
      meta: `${e.domain || ''}${e.reference_id ? ` · ${e.reference_id}` : ''}`.trim(),
      to: '/admin/super/reconciliation-exceptions',
      createdAt: e.created_at || e.detected_at || null,
    });
  }
  for (const flag of mediaFlags || []) {
    items.push({
      id: `media-${flag.id}`,
      kind: 'safety',
      severity: flag.status === 'dmca' ? 'high' : 'medium',
      title: flag.post_body ? String(flag.post_body).slice(0, 120) : `flag ${flag.id}`,
      meta: `${flag.reason || flag.status || ''}${flag.actor_handle ? ` · @${flag.actor_handle}` : ''}`.trim(),
      to: '/admin/media-flags',
      createdAt: flag.created_at || null,
    });
  }
  for (const sub of learn || []) {
    items.push({
      id: `learn-${sub.id}`,
      kind: 'content',
      severity: 'medium',
      title: `${sub.category || 'Learn submission'}${sub.intro ? ` · ${String(sub.intro).slice(0, 80)}` : ''}`,
      meta: sub.submitted_at ? `submitted ${sub.submitted_at}` : '',
      to: '/admin/learn/submissions',
      createdAt: sub.submitted_at || null,
    });
  }
  if (slaBreaches > 0) {
    items.push({
      id: 'sla-breaches',
      kind: 'support',
      severity: 'high',
      title: `${slaBreaches}`,
      meta: 'slaBreaches',
      to: '/admin/support/sla',
      createdAt: null,
      countRow: true,
    });
  }
  return buildPriorityQueue(items);
}

// Static search index: groups + sections. Live people/business/job hits
// are appended by DashboardSearch with the same shape.
function buildSectionIndex(t) {
  const entries = [];
  for (const group of DASHBOARD_GROUPS) {
    entries.push({ label: t(`${K}.groups.${group.key}.title`), kind: t(`${K}.search.sectionKind`), to: `/admin/unified-dashboard/${group.key}` });
    for (const section of group.sections) {
      entries.push({ label: t(section.labelKey), kind: t(`${K}.groups.${group.key}.title`), to: adminRoute(section.routeKey).path });
    }
  }
  return entries;
}

function DashboardSearch({ t }) {
  const inputRef = useRef(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const [searchUnavailable, setSearchUnavailable] = useState(false);
  const sectionIndex = useMemo(() => buildSectionIndex(t), [t]);

  useEffect(() => {
    const handler = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        inputRef.current?.focus();
      }
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  useEffect(() => {
    if (query.trim().length < 2) { setResults([]); setOpen(false); return; }
    const timer = window.setTimeout(async () => {
      const q = query.trim();
      const staticHits = filterSearchIndex(sectionIndex, q);
      try {
        const [peopleJobs, businesses] = await Promise.all([
          adminApi.get('/admin/search', { params: { q, types: 'users,jobs', limit: 5, page: 1 } }).catch(() => null),
          adminApi.get('/admin/businesses', { params: { search: q, page: 1 } }).catch(() => null),
        ]);
        const live = [];
        for (const u of peopleJobs?.data?.results?.users || []) {
          live.push({ label: `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.email, kind: u.email || 'user', to: `/admin/users/${u.id}` });
        }
        for (const j of peopleJobs?.data?.results?.jobs || []) {
          live.push({ label: j.title || `job ${j.id}`, kind: j.client_name || 'job', to: `/admin/jobs/${j.id}` });
        }
        for (const b of businesses?.data?.businesses || []) {
          live.push({ label: b.business_name || String(b.id), kind: b.owner_email || b.business_type || 'business', to: `/admin/businesses/${b.id}` });
        }
        setSearchUnavailable(!peopleJobs && !businesses);
        setResults([...live, ...staticHits].slice(0, 8));
        setOpen(true);
      } catch {
        setSearchUnavailable(true);
        setResults(staticHits);
        setOpen(true);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query, sectionIndex]);

  return (
    <div className="relative min-w-0 flex-1">
      <label className="sr-only" htmlFor="ud-search">{t(`${K}.search.label`)}</label>
      <input
        ref={inputRef}
        id="ud-search"
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onFocus={() => { if (query.trim().length >= 2) setOpen(true); }}
        placeholder={t(`${K}.search.placeholder`)}
        autoComplete="off"
        className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
      />
      {open ? (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-80 overflow-auto rounded-lg border border-gray-200 bg-white shadow-lg dark:border-gray-700 dark:bg-gray-900" role="listbox">
          {searchUnavailable ? <p className="px-3 py-2 text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.search.liveUnavailable`)}</p> : null}
          {results.length === 0 ? (
            <p className="px-3 py-2 text-sm text-fg-gray-muted dark:text-gray-400">{t(`${K}.search.noResults`, { query })}</p>
          ) : results.map((hit) => (
            <Link key={`${hit.to}-${hit.label}`} to={hit.to} onClick={() => { setOpen(false); setQuery(''); }} className="block px-3 py-2 text-sm text-gray-900 hover:bg-gray-100 dark:text-white dark:hover:bg-gray-800">
              {hit.label} <span className="text-xs text-fg-gray-muted dark:text-gray-400">{hit.kind}</span>
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function HomeView({ t, language, access, home }) {
  const { features, requests } = access;
  const held = useMemo(() => heldFeatures(features), [features]);
  const queue = useMemo(() => queueFromSources({
    requests,
    features,
    provisioning: home.provisioning,
    incidents: home.incidents,
    disputes: home.disputes,
    moneyApprovals: home.moneyApprovals,
    recon: home.recon,
    mediaFlags: home.mediaFlags,
    learn: home.learn,
    slaBreaches: Number(home.overview?.sections?.sla?.openBreaches?.count || 0),
  }), [requests, features, home]);
  const health = useMemo(() => healthFromSources({
    health: home.health, deep: home.deep, heartbeats: home.heartbeats, overview: home.overview,
  }), [home]);
  const overview = home.overview?.sections || null;
  // Most overview sections are a statusSummary ({ available, total,
  // statuses }); support nests two summaries under tickets/queue.
  const metric = (section, key) => {
    const s = overview?.[section];
    if (!s?.available) return null;
    if (section === 'support') return key === 'total' ? s.tickets?.total : s.tickets?.statuses?.[key];
    return key === 'total' ? s.total : s.statuses?.[key];
  };
  const openTickets = metric('support', 'total');
  const openDisputes = metric('disputes', 'total');
  const openJobs = metric('jobs', 'total');
  const pendingAccess = requests?.length;
  const firstAwaiting = (requests || []).filter((r) => !r.first_approved_by).length;
  const secondAwaiting = (requests || []).filter((r) => r.first_approved_by && !r.second_approved_by).length;
  const critical = queue.filter((i) => i.severity === 'critical').length;
  const high = queue.filter((i) => i.severity === 'high').length;
  const medium = queue.filter((i) => i.severity === 'medium').length;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t(`${K}.home.title`)}</h1>
        <p className="mt-0.5 text-sm text-fg-gray-muted dark:text-gray-400">
          {queue.length ? t(`${K}.home.subtitle`, { count: queue.length }) : t(`${K}.home.subtitleEmpty`)}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-gray-muted dark:text-gray-400">{t(`${K}.home.needsYou`)}</p>
          <p className="mt-1 text-2xl font-extrabold text-gray-900 dark:text-white">{queue.length}</p>
          <p className="text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.home.severityBreakdown`, { critical, high, medium })}</p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-gray-muted dark:text-gray-400">{t(`${K}.home.accessApprovals`)}</p>
          <p className="mt-1 text-2xl font-extrabold text-gray-900 dark:text-white">{pendingAccess ?? t(`${K}.notAvailable`)}</p>
          <p className="text-xs text-fg-gray-muted dark:text-gray-400">{pendingAccess === undefined ? t(`${K}.notAvailable`) : t(`${K}.home.accessSplit`, { first: firstAwaiting, second: secondAwaiting })}</p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-gray-muted dark:text-gray-400">{t(`${K}.home.openTickets`)}</p>
          <p className="mt-1 text-2xl font-extrabold text-gray-900 dark:text-white">{openTickets ?? t(`${K}.notAvailable`)}</p>
          <p className="text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.home.openDisputes`, { count: openDisputes ?? t(`${K}.notAvailable`) })}</p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-gray-muted dark:text-gray-400">{t(`${K}.home.openJobs`)}</p>
          <p className="mt-1 text-2xl font-extrabold text-gray-900 dark:text-white">{openJobs ?? t(`${K}.notAvailable`)}</p>
          <p className="text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.home.jobsNote`)}</p>
        </div>
      </div>

      <section className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900" aria-labelledby="ud-queue-title">
        <h2 id="ud-queue-title" className="text-base font-bold text-gray-900 dark:text-white">{t(`${K}.home.queueTitle`)}</h2>
        <p className="mt-0.5 text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.home.queueHint`)}</p>
        {queue.length === 0 ? <p className="mt-3 text-sm text-fg-gray-muted dark:text-gray-400">{t(`${K}.home.queueEmpty`)}</p> : null}
        {queue.slice(0, 15).map((item) => (
          <div key={item.id} className="flex flex-wrap items-start gap-3 border-t border-gray-200 py-3 first:border-t-0 dark:border-gray-800">
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${SEVERITY_STYLE[item.severity]}`}>{t(`${K}.severity.${item.severity}`)}</span>
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-gray-900 dark:text-white">
                {item.countRow ? t(`${K}.home.slaBreaches`, { count: item.title }) : item.title}
              </p>
              <p className="text-xs text-fg-gray-muted dark:text-gray-400">{item.meta === 'slaBreaches' ? t(`${K}.home.slaBreachesMeta`) : item.meta}</p>
            </div>
            <Link to={item.to} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-semibold text-gray-900 hover:bg-gray-100 dark:border-gray-700 dark:text-white dark:hover:bg-gray-800">
              {t(`${K}.home.review`)}
            </Link>
          </div>
        ))}
        {queue.length > 15 ? <p className="mt-2 text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.home.queueMore`, { count: queue.length - 15 })}</p> : null}
      </section>

      {/* Legal-clearance visibility (D-1232/D-1270): Home carries the
          summary; the Access group carries the full list with reasons. */}
      <section className="rounded-xl border border-line-orange-200 bg-orange-50 p-4 dark:border-orange-900 dark:bg-orange-900/10" aria-labelledby="ud-home-legal-title">
        <h2 id="ud-home-legal-title" className="text-base font-bold text-gray-900 dark:text-white">{t(`${K}.home.legalHoldTitle`)}</h2>
        <p className="mt-0.5 text-xs text-fg-gray dark:text-gray-300">{t(`${K}.home.legalHoldHint`)}</p>
        {features === null ? <p className="mt-2 text-sm text-fg-gray dark:text-gray-300">{t('common.loading')}</p> : null}
        {features && held.length === 0 ? <p className="mt-2 text-sm text-fg-gray dark:text-gray-300">{t(`${K}.home.legalHoldNone`)}</p> : null}
        {held.length ? (
          <ul className="mt-2 space-y-1">
            {held.map((f) => (
              <li key={f.key} className="text-sm text-gray-900 dark:text-white">
                <span className="font-semibold">{f.key}</span>
                {' — '}
                <span className="text-gray-700 dark:text-gray-300">{t(`${K}.home.legalHoldReason`, { reason: f.legalHold.reason || '' })}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <Link to="/admin/unified-dashboard/access" className="mt-2 inline-block text-sm font-semibold text-orange-700 underline dark:text-orange-300">
          {t(`${K}.home.legalHoldOpen`)}
        </Link>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900" aria-labelledby="ud-health-title">
          <h2 id="ud-health-title" className="text-base font-bold text-gray-900 dark:text-white">{t(`${K}.home.healthTitle`)}</h2>
          <p className="mt-0.5 text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.home.healthHint`)}</p>
          <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm">
            {health.map((h) => (
              <li key={h.key} className="flex items-center gap-2">
                <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 rounded-full ${h.status === 'ok' ? 'bg-green-500' : h.status === 'warn' ? 'bg-amber-500' : 'bg-gray-400'}`} />
                <span className="text-gray-900 dark:text-white">{t(`${K}.health.${h.key}`)}</span>
                <span className="text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.healthStatus.${h.status}`)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
            <div><p className="text-xl font-extrabold text-gray-900 dark:text-white">{t(`${K}.notAvailable`)}</p><p className="text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.home.metricSignups`)}</p></div>
            <div><p className="text-xl font-extrabold text-gray-900 dark:text-white">{t(`${K}.notAvailable`)}</p><p className="text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.home.metricVolume`)}</p></div>
            <div><p className="text-xl font-extrabold text-gray-900 dark:text-white">{t(`${K}.notAvailable`)}</p><p className="text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.home.metricDiditPass`)}</p></div>
            <div><p className="text-xl font-extrabold text-gray-900 dark:text-white">{metric('payments', 'total') ?? t(`${K}.notAvailable`)}</p><p className="text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.home.metricPayments`)}</p></div>
          </div>
        </section>

        <section className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900" aria-labelledby="ud-access-summary-title">
          <h2 id="ud-access-summary-title" className="text-base font-bold text-gray-900 dark:text-white">{t(`${K}.home.accessSummaryTitle`)}</h2>
          <p className="mt-0.5 text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.home.accessSummaryHint`)}</p>
          <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
            <div><p className="text-xl font-extrabold text-gray-900 dark:text-white">{pendingAccess ?? t(`${K}.notAvailable`)}</p><p className="text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.home.pendingApprovals`)}</p></div>
            <div><p className="text-xl font-extrabold text-gray-900 dark:text-white">{held.length}</p><p className="text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.home.legalHolds`)}</p></div>
            <div><p className="text-xl font-extrabold text-gray-900 dark:text-white">{(features || []).filter((f) => (f.effectiveLevel || f.level) === 'invite_only').length}</p><p className="text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.home.inviteOnlyFeatures`)}</p></div>
            <div><p className="text-xl font-extrabold text-gray-900 dark:text-white">{(features || []).filter((f) => f.pendingChange).length}</p><p className="text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.home.pendingTierChanges`)}</p></div>
          </div>
          <Link to="/admin/unified-dashboard/access" className="mt-3 inline-block rounded-lg bg-solid-orange px-3 py-2 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover">
            {t(`${K}.home.openAccess`)}
          </Link>
        </section>
      </div>

      <section className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900" aria-labelledby="ud-activity-title">
        <h2 id="ud-activity-title" className="text-base font-bold text-gray-900 dark:text-white">{t(`${K}.home.activityTitle`)}</h2>
        <p className="mt-0.5 text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.home.activityHint`)}</p>
        {home.auditLog === undefined ? <p className="mt-3 text-sm text-fg-gray-muted dark:text-gray-400">{t('common.loading')}</p> : null}
        {home.auditLog === null ? <p className="mt-3 text-sm text-fg-gray-muted dark:text-gray-400">{t(`${K}.notAvailable`)}</p> : null}
        {Array.isArray(home.auditLog) && !home.auditLog.length ? <p className="mt-3 text-sm text-fg-gray-muted dark:text-gray-400">{t(`${K}.home.activityEmpty`)}</p> : null}
        {Array.isArray(home.auditLog) && home.auditLog.length ? (
          <table className="mt-3 w-full text-sm">
            <thead><tr className="text-left text-xs uppercase text-fg-gray-muted dark:text-gray-400"><th className="py-1 pr-2">{t(`${K}.home.activityWhen`)}</th><th className="py-1 pr-2">{t(`${K}.home.activityWho`)}</th><th className="py-1">{t(`${K}.home.activityWhat`)}</th></tr></thead>
            <tbody>
              {home.auditLog.slice(0, 10).map((e) => (
                <tr key={e.id} className="border-t border-gray-200 dark:border-gray-800">
                  <td className="whitespace-nowrap py-2 pr-2 text-xs text-fg-gray-muted dark:text-gray-400">{formatDate(e.created_at, language)}</td>
                  <td className="py-2 pr-2 text-xs text-gray-900 dark:text-white">{e.admin_name || e.admin_email || '—'}</td>
                  <td className="py-2 text-xs text-gray-900 dark:text-white">{e.action}<span className="block text-fg-gray-muted dark:text-gray-400">{e.description || ''}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </section>
    </div>
  );
}

function GroupView({ group, t }) {
  const sections = group.sections;
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t(`${K}.groups.${group.key}.title`)}</h1>
        <p className="mt-0.5 text-sm text-fg-gray-muted dark:text-gray-400">{t(`${K}.groups.${group.key}.subtitle`)}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {sections.map((section) => (
          <Link
            key={section.routeKey}
            to={adminRoute(section.routeKey).path}
            className="rounded-xl border border-gray-200 bg-white p-4 hover:border-line-orange-500 dark:border-gray-800 dark:bg-gray-900 dark:hover:border-orange-500"
          >
            <p className="font-semibold text-gray-900 dark:text-white">{t(section.labelKey)}</p>
            <p className="mt-1 text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.groups.${group.key}.openSection`)}</p>
          </Link>
        ))}
      </div>
      {group.key === 'settings' ? (
        <section className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900">
          <h2 className="text-base font-bold text-gray-900 dark:text-white">{t(`${K}.groups.settings.guardrailsTitle`)}</h2>
          <p className="mt-1 text-sm text-gray-700 dark:text-gray-300">{t(`${K}.groups.settings.guardrailsBody`)}</p>
        </section>
      ) : null}
    </div>
  );
}

export default function UnifiedDashboard() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { group: groupParam } = useParams();
  const language = i18n.language;
  const access = useAccessGroupData();
  const [home, setHome] = useState({
    overview: null, health: null, deep: null, heartbeats: null,
    incidents: null, disputes: null, moneyApprovals: null, recon: null,
    mediaFlags: null, learn: null, auditLog: undefined, provisioning: null,
  });

  // Each widget fetches its own real endpoint and degrades independently:
  // one 403 or failure never blanks the whole home (D-1266/D-1267).
  const loadHome = useCallback(() => {
    adminApi.get('/admin/operations/overview').then((r) => setHome((h) => ({ ...h, overview: r.data }))).catch(() => setHome((h) => ({ ...h, overview: null })));
    adminApi.get('/health').then((r) => setHome((h) => ({ ...h, health: r.data }))).catch(() => setHome((h) => ({ ...h, health: null })));
    adminApi.get('/health/deep').then((r) => setHome((h) => ({ ...h, deep: r.data }))).catch(() => setHome((h) => ({ ...h, deep: null })));
    adminApi.get('/admin/operations/fleet-worker-heartbeats').then((r) => setHome((h) => ({ ...h, heartbeats: r.data?.heartbeats || [] }))).catch(() => setHome((h) => ({ ...h, heartbeats: null })));
    adminApi.get('/monitoring/incident-summary', { params: { hours: 24 } }).then((r) => setHome((h) => ({ ...h, incidents: r.data }))).catch(() => setHome((h) => ({ ...h, incidents: null })));
    adminApi.get('/disputes/admin/all', { params: { status: 'open' } }).then((r) => setHome((h) => ({ ...h, disputes: r.data?.disputes || [] }))).catch(() => setHome((h) => ({ ...h, disputes: null })));
    adminApi.get('/admin/money-approvals', { params: { limit: 50 } }).then((r) => setHome((h) => ({ ...h, moneyApprovals: r.data?.approvals || [] }))).catch(() => setHome((h) => ({ ...h, moneyApprovals: null })));
    adminApi.get('/admin/reconciliation', { params: { page: 1, limit: 10 } }).then((r) => setHome((h) => ({ ...h, recon: { exceptions: r.data?.data || [], total: r.data?.pagination?.total || 0 } }))).catch(() => setHome((h) => ({ ...h, recon: null })));
    adminApi.get('/admin/media/flags', { params: { status: 'open' } }).then((r) => setHome((h) => ({ ...h, mediaFlags: r.data?.flags || [] }))).catch(() => setHome((h) => ({ ...h, mediaFlags: null })));
    adminApi.get('/learn/admin/submissions', { params: { status: 'pending', limit: 5 } }).then((r) => setHome((h) => ({ ...h, learn: r.data?.submissions || [] }))).catch(() => setHome((h) => ({ ...h, learn: null })));
    // G-4 (D-1340): pending staff/device signup provisioning requests.
    // A 403 (no provisioning review scope) degrades to no rows, like every other widget.
    adminApi.get('/admin/signup-provisioning-requests', { params: { status: 'pending' } }).then((r) => setHome((h) => ({ ...h, provisioning: r.data?.requests || [] }))).catch(() => setHome((h) => ({ ...h, provisioning: null })));
    adminApi.get('/admin/audit-log', { params: { page: 1, limit: 10 } }).then((r) => setHome((h) => ({ ...h, auditLog: r.data?.log || [] }))).catch(() => setHome((h) => ({ ...h, auditLog: null })));
  }, []);
  useEffect(() => { loadHome(); }, [loadHome]);

  const group = groupParam ? DASHBOARD_GROUPS.find((g) => g.key === groupParam) : null;
  const isHome = !groupParam;
  const accessCount = access.requests?.length || 0;

  return (
    <div className="flex min-h-full">
      <nav aria-label={t(`${K}.nav.label`)} className="hidden w-60 shrink-0 border-r border-gray-200 bg-surf-gray-900 p-3 text-fg-gray md:block dark:border-gray-800">
        <Link to="/admin/unified-dashboard" className={`mb-1 flex items-center justify-between rounded-lg px-3 py-2 text-sm font-semibold hover:bg-surf-gray-800 hover:text-fg-white ${isHome ? 'bg-surf-gray-800 text-fg-white' : ''}`}>
          <span>{t(`${K}.nav.dashboard`)}</span>
          {accessCount > 0 ? <span className="rounded-full bg-solid-red px-2 py-0.5 text-[11px] font-bold text-on-solid">{accessCount}</span> : null}
        </Link>
        {DASHBOARD_GROUPS.map((g) => (
          <Link
            key={g.key}
            to={`/admin/unified-dashboard/${g.key}`}
            className={`mb-1 flex items-center justify-between rounded-lg px-3 py-2 text-sm hover:bg-surf-gray-800 hover:text-fg-white ${group?.key === g.key ? 'bg-surf-gray-800 font-semibold text-fg-white' : ''}`}
          >
            <span>{t(`${K}.groups.${g.key}.title`)}</span>
            {g.key === 'access' && accessCount > 0 ? <span className="rounded-full bg-solid-red px-2 py-0.5 text-[11px] font-bold text-on-solid">{accessCount}</span> : null}
          </Link>
        ))}
        <p className="mt-4 border-t border-line-gray-800 px-3 pt-3 text-xs text-fg-gray-muted">{t(`${K}.nav.footnote`)}</p>
      </nav>
      <div className="min-w-0 flex-1 p-4 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-fg-gray-muted dark:text-gray-400">OxSteed {t(`${K}.nav.admin`)}</p>
            {user ? <p className="truncate text-sm text-gray-700 dark:text-gray-300">{user.first_name || user.email} · {user.role}</p> : null}
          </div>
          <DashboardSearch t={t} />
        </div>
        {isHome ? <HomeView t={t} language={language} access={access} home={home} /> : null}
        {group?.key === 'access' ? <UnifiedDashboardAccess features={access.features} requests={access.requests} onReload={access.reload} /> : null}
        {group && group.key !== 'access' ? <GroupView group={group} t={t} /> : null}
        {groupParam && !group ? (
          <div className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
            <h1 className="text-xl font-bold text-gray-900 dark:text-white">{t(`${K}.unknownGroup.title`)}</h1>
            <p className="mt-1 text-sm text-fg-gray-muted dark:text-gray-400">{t(`${K}.unknownGroup.body`)}</p>
            <Link to="/admin/unified-dashboard" className="mt-3 inline-block font-semibold text-orange-700 underline dark:text-orange-300">{t(`${K}.unknownGroup.back`)}</Link>
          </div>
        ) : null}
      </div>
    </div>
  );
}
