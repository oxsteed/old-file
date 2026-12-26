import '../../styles/FoodExperience.css';
import '../../styles/AdminRestaurantExperience.css';
import './FoodAdminOperations.css';
import { formatCreditMinorUnits } from '../../lib/creditCurrency';
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Briefcase, Calendar, ChevronLeft, Gavel, History,
  LayoutDashboard, Loader2, Mail, MapPin, RefreshCw, ShieldAlert,
  ShoppingCart, Store, Ticket, User as UserIcon, Wallet,
} from 'lucide-react';
import adminApi from '../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import { adminDateTime, adminMoney } from '../lib/formatters';
import AdminErrorState from '../lib/AdminErrorState';

const DISPUTE_STATUSES = ['open', 'under_review', 'resolved'];

const NS = 'adminBusiness360';

function humanize(value) {
  if (value === null || value === undefined || value === '') return '';
  return String(value).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function toneClass(tone) {
  switch (tone) {
    case 'red':     return 'bg-red-500/15 text-fg-red-muted ring-1 ring-line-red-500/65';
    case 'amber':   return 'bg-amber-500/15 text-fg-amber ring-1 ring-line-amber-500/65';
    case 'emerald': return 'bg-emerald-500/15 text-fg-emerald-muted ring-1 ring-line-emerald-500/65';
    case 'sky':     return 'bg-sky-500/15 text-fg-sky ring-1 ring-line-sky-500/65';
    default:        return 'bg-gray-500/15 text-fg-gray dark:text-gray-400 ring-1 ring-gray-500/30';
  }
}

function ToneBadge({ tone, children }) {
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${toneClass(tone)}`}>
      {children}
    </span>
  );
}

function EmptyState({ message }) {
  return (
    <p className="rounded-lg border border-dashed border-gray-200 dark:border-gray-800 px-3 py-6 text-center text-xs text-fg-gray">
      {message}
    </p>
  );
}

function SectionError({ message, retryLabel, onRetry }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line-red-500/65 bg-red-500/11 px-3 py-3 text-xs text-fg-red">
      <span>{message}</span>
      <button
        type="button"
        onClick={onRetry}
        className="rounded-lg border border-line-red-400/65 px-3 py-1.5 text-fg-red-strong hover:bg-red-500/10"
      >
        {retryLabel}
      </button>
    </div>
  );
}

function Section({ title, subtitle, count, error, onRetry, children }) {
  const { t } = useTranslation();
  return (
    <div className="bg-white dark:bg-[#111318] border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden">
      <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-gray-900 dark:text-white">{title}</h2>
          {subtitle && <p className="text-xs text-fg-gray-muted mt-0.5">{subtitle}</p>}
        </div>
        {typeof count === 'number' && (
          <span className="rounded-full border border-gray-300 dark:border-gray-700 px-2 py-1 text-[10px] font-semibold text-fg-gray-muted">
            {t(`${NS}.common.records`, { count })}
          </span>
        )}
      </div>
      <div className="px-5 py-4">
        {error
          ? <SectionError message={error} retryLabel={t(`${NS}.retry`)} onRetry={onRetry} />
          : children}
      </div>
    </div>
  );
}

function TabButton({ active, onClick, icon: Icon, label, count }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex shrink-0 items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
        active
          ? 'border-line-orange-500/85 bg-orange-500/10 text-fg-orange-strong'
          : 'border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111318] text-fg-gray dark:text-gray-400 hover:border-gray-300 dark:hover:border-gray-600 hover:text-gray-700 dark:hover:text-gray-200'
      }`}
    >
      <Icon size={13} />
      {label}
      {typeof count === 'number' && (
        <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${active ? 'bg-orange-500/20 text-fg-orange-strong' : 'bg-gray-100 dark:bg-gray-800 text-fg-gray-muted'}`}>
          {count}
        </span>
      )}
    </button>
  );
}

function fraudSeverity(t, value) {
  const key = String(value || '').toLowerCase();
  const map = {
    low:      { label: t(`${NS}.fraud.severityLow`), tone: 'gray' },
    medium:   { label: t(`${NS}.fraud.severityMedium`), tone: 'sky' },
    high:     { label: t(`${NS}.fraud.severityHigh`), tone: 'amber' },
    critical: { label: t(`${NS}.fraud.severityCritical`), tone: 'red' },
  };
  return map[key] || { label: humanize(value) || t(`${NS}.common.unknown`), tone: 'gray' };
}

function fraudStatus(t, value) {
  const key = String(value || '').toLowerCase();
  const map = {
    open:          { label: t(`${NS}.fraud.statusOpen`), tone: 'sky' },
    investigating: { label: t(`${NS}.fraud.statusInvestigating`), tone: 'amber' },
    resolved:      { label: t(`${NS}.fraud.statusResolved`), tone: 'emerald' },
    dismissed:     { label: t(`${NS}.fraud.statusDismissed`), tone: 'gray' },
  };
  return map[key] || { label: humanize(value) || t(`${NS}.common.unknown`), tone: 'gray' };
}

function FraudCaseCard({ fraudCase }) {
  const { t } = useTranslation();
  const severity = fraudSeverity(t, fraudCase.severity);
  const status = fraudStatus(t, fraudCase.status);
  const shortId = String(fraudCase.id || '').slice(0, 8);
  return (
    <div className="rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50/55 dark:bg-gray-950/55 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-gray-900 dark:text-white">
            {t(`${NS}.fraud.caseId`)} <span className="font-mono text-xs text-fg-gray dark:text-gray-400">#{shortId || fraudCase.id}</span>
          </p>
          <p className="mt-1 text-xs text-fg-gray-muted">
            {t(`${NS}.fraud.category`)}: <span className="text-gray-700 dark:text-gray-300">{humanize(fraudCase.category) || t(`${NS}.common.unknown`)}</span>
            {' · '}{t(`${NS}.fraud.source`)}: <span className="text-gray-700 dark:text-gray-300">{humanize(fraudCase.source) || t(`${NS}.common.unknown`)}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <ToneBadge tone={severity.tone}>{severity.label}</ToneBadge>
          <ToneBadge tone={status.tone}>{status.label}</ToneBadge>
        </div>
      </div>
      {fraudCase.summary && (
        <p className="mt-2 text-xs leading-5 text-fg-gray dark:text-gray-400">{fraudCase.summary}</p>
      )}
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-fg-gray">
        <span>{t(`${NS}.fraud.openedAt`)}: {adminDateTime(fraudCase.created_at)}</span>
        {fraudCase.resolved_at && <span>{t(`${NS}.fraud.resolvedAt`)}: {adminDateTime(fraudCase.resolved_at)}</span>}
        {fraudCase.owner_admin_id && (
          <span>{t(`${NS}.fraud.owner`)}: <span className="font-mono">{String(fraudCase.owner_admin_id).slice(0, 8)}</span></span>
        )}
      </div>
      {fraudCase.evidence && (
        <details className="mt-2 rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40 px-3 py-2">
          <summary className="cursor-pointer text-[11px] font-semibold text-fg-gray dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200">
            {t(`${NS}.fraud.evidence`)}
          </summary>
          <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all text-[10px] leading-4 text-fg-gray-muted">
            {typeof fraudCase.evidence === 'string' ? fraudCase.evidence : JSON.stringify(fraudCase.evidence, null, 2)}
          </pre>
        </details>
      )}
    </div>
  );
}

export default function Business360() {
  const { t } = useTranslation();
  const { businessId } = useParams();
  const [tab, setTab] = useState('overview');

  // Profile: same endpoint the admin business detail page uses.
  const { data: profileRes, loading: profileLoading, error: profileError, reload } =
    useAbortableFetch(async (signal) => {
      const { data } = await adminApi.get(`/admin/businesses/${businessId}`, { signal });
      return data?.business ?? null;
    }, [businessId]);

  const business = profileRes ?? null;
  const jobs = business?.recent_jobs ?? business?.jobs ?? [];
  const restaurants = business?.restaurants ?? [];
  const ownerId = business?.owner_id ?? null;
  const [payRunOffset, setPayRunOffset] = useState(0);

  const profileKey = business ? String(business.id) : '';

  // Secondary sections: existing endpoints only, fetched in parallel with
  // per-section error capture so one failing call never blanks the page.
  const { data: aux, loading: auxLoading, reload: reloadAux } = useAbortableFetch(async (signal) => {
    if (!business) return null;
    const sections = {};
    const run = async (key, request, pick) => {
      try {
        const { data } = await request;
        sections[key] = { ok: true, value: pick(data) };
      } catch (err) {
        if (err?.code === 'ERR_CANCELED' || err?.name === 'AbortError') throw err;
        sections[key] = { ok: false, error: err?.response?.data?.error || err?.message || t(`${NS}.loadFailed`) };
      }
    };
    await Promise.all([
      run(
        'orders',
        adminApi.get('/admin/orders', { signal, params: { customerId: ownerId, limit: 50 } }),
        (d) => d?.data ?? [],
      ),
      run(
        'payouts',
        adminApi.get('/admin/payouts', { signal, params: { payee_id: ownerId, limit: 100 } }),
        (d) => d?.payouts ?? [],
      ),
      run(
        'tickets',
        adminApi.get(`/admin/users/${ownerId}/support-tickets`, { signal }),
        (d) => d?.tickets ?? [],
      ),
      run(
        'fraud',
        adminApi.get('/admin/fraud/cases', { signal, params: { subject_type: 'business', subject_id: businessId } }),
        (d) => d?.data?.cases ?? [],
      ),
      run(
        'adminAudit',
        adminApi.get('/admin/audit-log', { signal, params: { target_type: 'business', target_id: businessId, limit: 100 } }),
        (d) => d?.log ?? [],
      ),
      ...DISPUTE_STATUSES.map((status) => run(
        `disputes:${status}`,
        adminApi.get('/disputes/admin/all', { signal, params: { status, user_id: ownerId, limit: 100 } }),
        (d) => d?.disputes ?? [],
      )),
      // Restaurant health, not the operator's personal marketplace
      // activity: food orders per restaurant, support-case counts per
      // restaurant, and customer-wallet accounts for these restaurants.
      run(
        'restaurantSupport',
        adminApi.get('/admin/restaurants/support/metrics', { signal }),
        (d) => d?.metrics?.by_restaurant ?? [],
      ),
      run(
        'restaurantWallets',
        adminApi.get('/admin/super/restaurant-credit/overview', { signal, params: { pageSize: 100 } }),
        (d) => d ?? {},
      ),
      run(
        'restaurantOrders',
        Promise.all(restaurants.map(async (restaurant) => {
          try {
            const { data } = await adminApi.get('/admin/food-orders', {
              signal,
              params: { restaurant_id: restaurant.id, limit: 10 },
            });
            return [String(restaurant.id), { orders: data?.orders ?? [], total: data?.total ?? 0 }];
          } catch (err) {
            return [String(restaurant.id), {
              orders: [],
              total: 0,
              error: err?.response?.data?.error || err?.message || t(`${NS}.loadFailed`),
            }];
          }
        })).then((entries) => Object.fromEntries(entries)),
        (d) => d ?? {},
      ),
    ]);
    sections.restaurantScope = { ok: true, value: String(business.id) };
    return sections;
  }, [profileKey, businessId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pay-runs are paged separately from the aux sections so the tab can
  // page through a long payroll history without refetching everything.
  const { data: payRunPage, loading: payRunLoading, error: payRunError, reload: reloadPayRuns } = useAbortableFetch(async (signal) => {
    if (!business) return null;
    const { data } = await adminApi.get(`/admin/businesses/${businessId}/restaurant-pay-runs`, {
      signal,
      params: { limit: 20, offset: payRunOffset },
    });
    return { ...(data ?? { payRuns: [], total: 0 }), restaurantScope: String(businessId) };
  }, [profileKey, businessId, payRunOffset]); // eslint-disable-line react-hooks/exhaustive-deps

  const sectionValue = (key) => {
    const entry = aux?.[key];
    return entry && entry.ok ? entry.value : [];
  };
  const sectionError = (key) => {
    const entry = aux?.[key];
    return entry && !entry.ok ? entry.error : null;
  };

  const orders = sectionValue('orders');
  const payouts = sectionValue('payouts');
  const tickets = sectionValue('tickets');
  const fraudCases = sectionValue('fraud');
  const adminAudit = sectionValue('adminAudit');
  const restaurantSupportRows = sectionValue('restaurantSupport');
  const restaurantWallets = sectionValue('restaurantWallets');
  const restaurantOrdersById = sectionValue('restaurantOrders');
  const payRuns = payRunPage?.payRuns ?? [];
  const payRunsTotal = payRunPage?.total ?? 0;

  const supportFor = (restaurantId) => restaurantSupportRows.find(
    (row) => String(row.restaurant_id) === String(restaurantId),
  ) || null;
  const walletsFor = (restaurantId) => (restaurantWallets?.wallets || []).filter(
    (wallet) => String(wallet.restaurantId) === String(restaurantId),
  );
  const ordersFor = (restaurantId) => restaurantOrdersById[String(restaurantId)] || { orders: [], total: 0 };

  const disputeSectionError = DISPUTE_STATUSES.map((s) => sectionError(`disputes:${s}`)).find(Boolean) || null;
  const disputes = useMemo(() => {
    if (!aux) return [];
    // ADM-110: disputes are filtered server-side by ?user_id= (opener,
    // accused, or job party); the client only dedupes across statuses.
    const seen = new Set();
    const out = [];
    for (const status of DISPUTE_STATUSES) {
      const list = sectionValue(`disputes:${status}`);
      for (const dispute of list) {
        if (!dispute || seen.has(dispute.id)) continue;
        seen.add(dispute.id);
        out.push(dispute);
      }
    }
    return out.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aux]);

  if (profileLoading) {
    return (
      <div className="p-8 flex items-center justify-center min-h-48">
        <Loader2 size={20} className="animate-spin text-fg-gray-muted" />
        <span className="ml-2 text-sm text-fg-gray-muted">{t(`${NS}.loading`)}</span>
      </div>
    );
  }

  if (profileError || !business) {
    return (
      <div className="p-6 lg:p-8">
        <Link to="/admin/businesses" className="inline-flex items-center gap-1 text-xs text-fg-gray-muted hover:text-gray-700 dark:hover:text-gray-300 transition mb-4">
          <ChevronLeft size={14} />{t(`${NS}.backToBusiness`)}
        </Link>
        {profileError ? (
          <AdminErrorState onRetry={reload} />
        ) : (
          <p className="text-sm text-fg-gray-muted">{t(`${NS}.profileLoadFailed`)}</p>
        )}
      </div>
    );
  }

  const location = [business.address_city, business.address_state].filter(Boolean).join(', ');

  const tabs = [
    { id: 'overview', icon: LayoutDashboard, label: t(`${NS}.tabs.overview`) },
    { id: 'restaurants', icon: Store, label: t(`${NS}.tabs.restaurants`), count: restaurants.length },
    { id: 'jobs', icon: Briefcase, label: t(`${NS}.tabs.jobs`), count: jobs.length },
    { id: 'orders', icon: ShoppingCart, label: t(`${NS}.tabs.orders`), count: orders.length },
    { id: 'payouts', icon: Wallet, label: t(`${NS}.tabs.payouts`), count: payouts.length },
    { id: 'tickets', icon: Ticket, label: t(`${NS}.tabs.tickets`), count: tickets.length },
    { id: 'disputes', icon: Gavel, label: t(`${NS}.tabs.disputes`), count: disputes.length },
    { id: 'fraud', icon: ShieldAlert, label: t(`${NS}.tabs.fraud`), count: fraudCases.length },
    { id: 'audit', icon: History, label: t(`${NS}.tabs.audit`) },
  ];

  const refreshAll = () => { reload(); reloadAux(); reloadPayRuns(); };

  return (
    <div className="p-4 sm:p-8 max-w-6xl space-y-6">
      <Link to={`/admin/businesses/${businessId}`} className="inline-flex items-center gap-1 text-xs text-fg-gray-muted hover:text-gray-700 dark:hover:text-gray-300 transition">
        <ChevronLeft size={14} />{t(`${NS}.backToBusiness`)}
      </Link>

      {/* Header */}
      <div className="bg-white dark:bg-[#111318] border border-gray-200 dark:border-gray-800 rounded-2xl p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-start gap-5">
          <div className="w-16 h-16 rounded-xl bg-solid-blue flex items-center justify-center text-on-solid text-lg font-bold shrink-0">
            {(business.business_name || 'B').slice(0, 2).toUpperCase()}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-sky">{t(`${NS}.title`)}</p>
            <h1 className="mt-1 text-2xl font-bold text-gray-900 dark:text-white leading-tight">{business.business_name}</h1>
            <p className="mt-1 max-w-3xl text-xs leading-5 text-fg-gray dark:text-gray-400">{t(`${NS}.subtitle`)}</p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mt-3 text-xs text-fg-gray-muted">
              {business.owner_name && (
                <Link to={`/admin/users/${ownerId}`} className="flex items-center gap-1.5 text-fg-sky-muted hover:text-fg-sky">
                  <UserIcon size={12} />{business.owner_name}
                </Link>
              )}
              {business.owner_email && <span className="flex items-center gap-1.5"><Mail size={12} className="text-fg-gray" />{business.owner_email}</span>}
              {location && <span className="flex items-center gap-1.5"><MapPin size={12} className="text-fg-gray" />{location}</span>}
              {business.created_at && (
                <span className="flex items-center gap-1.5"><Calendar size={12} className="text-fg-gray" />{t(`${NS}.overview.memberSince`)} {adminDateTime(business.created_at)}</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-4">
              <ToneBadge tone={business.is_active ? 'emerald' : 'red'}>
                {business.is_active ? t(`${NS}.overview.statusActive`) : t(`${NS}.overview.statusInactive`)}
              </ToneBadge>
              {business.business_type && <ToneBadge tone="sky">{humanize(business.business_type)}</ToneBadge>}
            </div>
          </div>
          <button
            type="button"
            onClick={refreshAll}
            className="inline-flex items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-950/60 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800"
          >
            <RefreshCw size={13} className={profileLoading || auxLoading ? 'animate-spin' : ''} />
            {t(`${NS}.refresh`)}
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {tabs.map(({ id, icon, label, count }) => (
          <TabButton key={id} active={tab === id} onClick={() => setTab(id)} icon={icon} label={label} count={count} />
        ))}
      </div>

      {auxLoading && (
        <div className="flex items-center gap-2 text-xs text-fg-gray-muted">
          <Loader2 size={13} className="animate-spin" />{t(`${NS}.loading`)}
        </div>
      )}

      {/* ── Overview ── */}
      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              { label: t(`${NS}.overview.statJobs`), value: business.job_count ?? jobs.length },
              { label: t(`${NS}.overview.statOrders`), value: orders.length },
              { label: t(`${NS}.overview.statPayouts`), value: payouts.length },
              { label: t(`${NS}.overview.statTickets`), value: tickets.length },
              { label: t(`${NS}.overview.statDisputes`), value: disputes.length },
              { label: t(`${NS}.overview.statFraudCases`), value: fraudCases.length },
            ].map(({ label, value }) => (
              <div key={label} className="bg-white dark:bg-[#111318] border border-gray-200 dark:border-gray-800 rounded-xl p-4">
                <p className="text-xs text-fg-gray-muted uppercase tracking-wider mb-2">{label}</p>
                <p className="font-bold text-gray-900 dark:text-white text-xl sm:text-2xl">{value}</p>
              </div>
            ))}
          </div>
          <Section title={t(`${NS}.overview.profile`)}>
            <dl className="grid sm:grid-cols-2 gap-x-8 gap-y-3 text-sm">
              {[
                [t(`${NS}.overview.owner`), business.owner_name],
                [t(`${NS}.overview.ownerEmail`), business.owner_email],
                [t(`${NS}.overview.location`), location],
                [t(`${NS}.overview.website`), business.website],
                [t(`${NS}.overview.status`), business.is_active ? t(`${NS}.overview.statusActive`) : t(`${NS}.overview.statusInactive`)],
                [t(`${NS}.overview.totalEarnings`), business.total_earnings_cents != null ? adminMoney(Number(business.total_earnings_cents) / 100) : null],
                [t(`${NS}.overview.memberSince`), business.created_at ? adminDateTime(business.created_at) : null],
              ].map(([label, value]) => (
                <div key={label} className="flex items-start justify-between gap-4 border-b border-line-gray-800/80 pb-2">
                  <dt className="text-xs text-fg-gray-muted">{label}</dt>
                  <dd className="text-xs text-gray-700 dark:text-gray-200 text-right break-all">{value || t(`${NS}.overview.notAvailable`)}</dd>
                </div>
              ))}
            </dl>
          </Section>
        </div>
      )}

      {/* ── Restaurants ── */}
      {tab === 'restaurants' && (
        <div className="food-experience food-experience--admin afood-business-restaurants"><Section
          title={t(`${NS}.restaurants.title`)}
          subtitle={t(`${NS}.restaurants.subtitle`)}
          count={restaurants.length}
          error={sectionError('restaurantSupport') || sectionError('restaurantWallets') || sectionError('restaurantOrders')}
          onRetry={reloadAux}
        >
          {profileLoading || String(business?.id) !== String(businessId) || auxLoading || sectionValue('restaurantScope') !== String(businessId) ? <p role="status">{t(`${NS}.loading`)}</p> : !restaurants.length ? <EmptyState message={t(`${NS}.restaurants.empty`)} /> : (
            <div className="space-y-4">
              {restaurants.map((restaurant) => {
                const support = supportFor(restaurant.id);
                const wallets = walletsFor(restaurant.id);
                const walletSummary = restaurantWallets?.restaurants?.find((item) => String(item.id) === String(restaurant.id));
                const orderSection = ordersFor(restaurant.id);
                const walletBalanceByCurrency = {};
                let unknownWalletAmount = false;
                wallets.forEach((wallet) => {
                  const code = wallet.currencyCode;
                  if (!code || wallet.balanceCents == null || !Number.isFinite(Number(wallet.balanceCents))) { unknownWalletAmount = true; return; }
                  walletBalanceByCurrency[code] = (walletBalanceByCurrency[code] || 0) + Number(wallet.balanceCents);
                });
                const statusTone = restaurant.status === 'active' ? 'emerald'
                  : restaurant.status === 'suspended' ? 'red'
                  : restaurant.status === 'paused' ? 'amber' : 'gray';
                return (
                  <div key={restaurant.id} className="admin-experience-panel afood-business-restaurant">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-gray-900 dark:text-white">{restaurant.display_name || t(`${NS}.restaurants.unnamed`)}</p>
                        <p className="mt-1 text-[11px] text-fg-gray">
                          {restaurant.accepts_online_orders
                            ? t(`${NS}.restaurants.orderingOn`)
                            : t(`${NS}.restaurants.orderingOff`)}
                          {' · '}
                          {restaurant.accepts_in_store_orders
                            ? t(`${NS}.restaurants.inStoreOn`)
                            : t(`${NS}.restaurants.inStoreOff`)}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <ToneBadge tone={statusTone}>{humanize(restaurant.status)}</ToneBadge>
                        <ToneBadge tone={restaurant.is_verified ? 'emerald' : 'gray'}>
                          {restaurant.is_verified ? t(`${NS}.restaurants.verified`) : t(`${NS}.restaurants.notVerified`)}
                        </ToneBadge>
                      </div>
                    </div>

                    <div className="afood-summary-grid">
                      <div>
                        <p className="font-semibold text-gray-700 dark:text-gray-200">{t(`${NS}.restaurants.ordersHeading`)}</p>
                        {auxLoading ? <p>{t(`${NS}.loading`)}</p> : orderSection.error
                          ? <p className="mt-1 text-fg-red">{orderSection.error}</p>
                          : (
                            <>
                              <p className="mt-1">{t(`${NS}.restaurants.ordersTotal`, { count: orderSection.total })}</p>
                              {orderSection.orders.slice(0, 5).map((order) => (
                                <p key={order.id} className="mt-1 truncate">
                                  <Link to={`/admin/food-orders/${order.id}`} className="text-fg-sky-muted hover:text-fg-sky hover:underline">#{order.id}</Link>
                                  {' · '}{humanize(order.status)}
                                  {' · '}{order.currency_code && order.total_cents != null ? formatCreditMinorUnits(order.total_cents, order.currency_code) : '—'} {order.currency_code || ''}
                                </p>
                              ))}
                            </>
                          )}
                      </div>
                      <div>
                        <p className="font-semibold text-gray-700 dark:text-gray-200">{t(`${NS}.restaurants.supportHeading`)}</p>
                        {auxLoading ? <p>{t(`${NS}.loading`)}</p> : sectionError('restaurantSupport')
                          ? <p className="mt-1 text-fg-red">{sectionError('restaurantSupport')}</p>
                          : support
                            ? <p className="mt-1">{t(`${NS}.restaurants.supportCounts`, { cases: support.cases, open: support.open_cases, escalated: support.escalated_cases })}</p>
                            : <p className="mt-1">{t(`${NS}.restaurants.supportNone`)}</p>}
                        <p className="mt-1 font-semibold text-gray-700 dark:text-gray-200">{t(`${NS}.restaurants.walletsHeading`)}</p>
                        {auxLoading ? <p>{t(`${NS}.loading`)}</p> : sectionError('restaurantWallets')
                          ? <p className="mt-1 text-fg-red">{sectionError('restaurantWallets')}</p>
                          : (
                              <>
                                <p className="mt-1">{walletSummary?.walletCount != null ? t(`${NS}.restaurants.walletCount`, { count: walletSummary.walletCount }) : '—'}</p>
                                <p className="mt-1">{t('credit:loadedCount', { count: wallets.length })}</p>
                                {unknownWalletAmount && <p>—</p>}
                                {walletSummary?.walletCount === wallets.length && Object.entries(walletBalanceByCurrency).map(([code, cents]) => (
                                  <p key={code} className="mt-1">{formatCreditMinorUnits(cents, code)} {code}</p>
                                ))}
                              </>
                            )}
                      </div>
                      <div>
                        <p className="font-semibold text-gray-700 dark:text-gray-200">{t(`${NS}.restaurants.payRunsHeading`)}</p>
                        <p className="mt-1 text-fg-gray-muted">{t(`${NS}.restaurants.payRunsNote`)}</p>
                      </div>
                    </div>
                  </div>
                );
              })}

              <div>
                <p className="text-xs font-semibold text-gray-700 dark:text-gray-200 mb-2">
                  {t(`${NS}.restaurants.payRunsTitle`)} · {t(`${NS}.common.records`, { count: payRunsTotal })}
                </p>
                {payRunLoading && <p className="text-xs text-fg-gray-muted">{t(`${NS}.loading`)}</p>}
                {payRunError && !payRunLoading && <p role="alert" className="text-fg-red">{t(`${NS}.loadFailed`)} <button type="button" onClick={reloadPayRuns}>{t('common.retry')}</button></p>}
                {!payRunError && !payRunLoading && payRunPage?.restaurantScope === String(businessId) && payRuns.length === 0 && <EmptyState message={t(`${NS}.restaurants.payRunsEmpty`)} />}
                <div className="space-y-2">
                  {!payRunError && !payRunLoading && payRunPage?.restaurantScope === String(businessId) && payRuns.map((run) => (
                    <div key={run.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50/55 dark:bg-gray-950/55 px-3 py-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{run.restaurant_name || t(`${NS}.restaurants.unnamed`)}</p>
                        <p className="mt-1 text-[11px] text-fg-gray">
                          {adminDateTime(run.period_from)} – {adminDateTime(run.period_to)}
                          {' · '}{t(`${NS}.restaurants.payRunLines`, { count: run.line_count || 0 })}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <ToneBadge tone={run.status === 'finalized' ? 'emerald' : run.status === 'void' ? 'red' : 'gray'}>{humanize(run.status)}</ToneBadge>
                        {run.totals?.total_pay_cents != null && (
                          <strong className="text-sm text-gray-900 dark:text-white">{run.totals.currency ? formatCreditMinorUnits(run.totals.total_pay_cents, run.totals.currency) : '—'} {run.totals.currency || ''}</strong>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                {!payRunError && !payRunLoading && payRunPage?.restaurantScope === String(businessId) && payRunsTotal > 20 && (
                  <div className="flex flex-wrap items-center gap-2 mt-3">
                    <span className="text-[11px] text-fg-gray-muted">{t(`${NS}.restaurants.payRunsShowing`, { from: payRunOffset + 1, to: Math.min(payRunsTotal, payRunOffset + 20), total: payRunsTotal })}</span>
                    <button type="button" className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-1.5 text-xs font-semibold disabled:opacity-85" disabled={payRunOffset === 0} onClick={() => setPayRunOffset((v) => Math.max(0, v - 20))}>{t(`${NS}.common.previous`)}</button>
                    <button type="button" className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-1.5 text-xs font-semibold disabled:opacity-85" disabled={payRunOffset + 20 >= payRunsTotal} onClick={() => setPayRunOffset((v) => v + 20)}>{t(`${NS}.common.next`)}</button>
                  </div>
                )}
              </div>
            </div>
          )}
        </Section></div>
      )}

      {/* ── Jobs ── */}
      {tab === 'jobs' && (
        <Section
          title={t(`${NS}.jobs.title`)}
          subtitle={t(`${NS}.jobs.subtitle`)}
          count={jobs.length}
        >
          {!jobs.length ? <EmptyState message={t(`${NS}.jobs.empty`)} /> : (
            <div className="space-y-2">
              {jobs.map((job) => (
                <div key={job.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50/55 dark:bg-gray-950/55 px-3 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{job.title || t(`${NS}.jobs.job`)}</p>
                    <p className="mt-1 text-[11px] text-fg-gray">{t(`${NS}.jobs.created`)}: {adminDateTime(job.created_at)}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <ToneBadge tone="gray">{humanize(job.status)}</ToneBadge>
                    <Link to={`/admin/jobs/${job.id}`} className="text-xs text-fg-sky-muted hover:text-fg-sky hover:underline">
                      {t(`${NS}.jobs.viewJob`)}
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>
      )}

      {/* ── Orders ── */}
      {tab === 'orders' && (
        <Section
          title={t(`${NS}.orders.title`)}
          subtitle={t(`${NS}.orders.subtitle`)}
          count={orders.length}
          error={sectionError('orders')}
          onRetry={reloadAux}
        >
          {!orders.length ? <EmptyState message={t(`${NS}.orders.empty`)} /> : (
            <div className="space-y-2">
              {orders.map((order) => (
                <div key={order.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50/55 dark:bg-gray-950/55 px-3 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-gray-900 dark:text-white">
                      {t(`${NS}.orders.order`)} <span className="font-mono text-xs text-fg-gray dark:text-gray-400">#{order.id}</span>
                    </p>
                    <p className="mt-1 text-[11px] text-fg-gray">{t(`${NS}.orders.created`)}: {adminDateTime(order.createdAt)}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <ToneBadge tone="gray">{humanize(order.status)}</ToneBadge>
                    <strong className="text-sm text-gray-900 dark:text-white">{adminMoney(Number(order.totalCents || 0) / 100)}</strong>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>
      )}

      {/* ── Payouts ── */}
      {tab === 'payouts' && (
        <Section
          title={t(`${NS}.payouts.title`)}
          subtitle={t(`${NS}.payouts.subtitle`)}
          count={payouts.length}
          error={sectionError('payouts')}
          onRetry={reloadAux}
        >
          {!payouts.length ? <EmptyState message={t(`${NS}.payouts.empty`)} /> : (
            <div className="space-y-2">
              {payouts.map((payout) => (
                <div key={payout.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50/55 dark:bg-gray-950/55 px-3 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{payout.job_title || t(`${NS}.payouts.job`)}</p>
                    <p className="mt-1 text-[11px] text-fg-gray">
                      {t(`${NS}.payouts.releasedAt`)}: {adminDateTime(payout.released_at || payout.captured_at || payout.created_at)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <ToneBadge tone="gray">{humanize(payout.status)}</ToneBadge>
                    <strong className="text-sm text-fg-emerald">{adminMoney(Number(payout.helper_payout || 0))}</strong>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>
      )}

      {/* ── Support tickets ── */}
      {tab === 'tickets' && (
        <Section
          title={t(`${NS}.tickets.title`)}
          subtitle={t(`${NS}.tickets.subtitle`)}
          count={tickets.length}
          error={sectionError('tickets')}
          onRetry={reloadAux}
        >
          {!tickets.length ? <EmptyState message={t(`${NS}.tickets.empty`)} /> : (
            <div className="space-y-2">
              {tickets.map((ticket) => (
                <div key={ticket.id} className="rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50/55 dark:bg-gray-950/55 px-3 py-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-gray-900 dark:text-white truncate">
                        <span className="font-mono text-xs text-fg-gray-muted">#{ticket.ticket_number || ticket.id}</span>{' '}
                        {ticket.title || t(`${NS}.tickets.subject`)}
                      </p>
                      <p className="mt-1 text-[11px] text-fg-gray">
                        {t(`${NS}.tickets.created`)}: {adminDateTime(ticket.created_at)}
                        {ticket.resolved_at && <> · {t(`${NS}.tickets.resolved`)}: {adminDateTime(ticket.resolved_at)}</>}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <ToneBadge tone="sky">{humanize(ticket.status)}</ToneBadge>
                      {ticket.priority && <ToneBadge tone={String(ticket.priority).toLowerCase() === 'high' ? 'red' : 'gray'}>{humanize(ticket.priority)}</ToneBadge>}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>
      )}

      {/* ── Disputes ── */}
      {tab === 'disputes' && (
        <Section
          title={t(`${NS}.disputes.title`)}
          subtitle={t(`${NS}.disputes.subtitle`)}
          count={disputes.length}
          error={disputeSectionError}
          onRetry={reloadAux}
        >
          {!disputes.length ? <EmptyState message={t(`${NS}.disputes.empty`)} /> : (
            <div className="space-y-2">
              {disputes.map((dispute) => (
                <div key={dispute.id} className="rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50/55 dark:bg-gray-950/55 px-3 py-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-gray-900 dark:text-white">{humanize(dispute.reason) || t(`${NS}.disputes.reason`)}</p>
                      <p className="mt-1 text-[11px] text-fg-gray">
                        {t(`${NS}.disputes.openedAt`)}: {adminDateTime(dispute.created_at)}
                        {dispute.resolved_at && <> · {t(`${NS}.disputes.resolvedAt`)}: {adminDateTime(dispute.resolved_at)}</>}
                        {dispute.job_id && <> · {t(`${NS}.disputes.job`)}: <span className="font-mono">{dispute.job_id}</span></>}
                      </p>
                      {dispute.description && <p className="mt-1 text-[11px] leading-4 text-fg-gray-muted line-clamp-2">{dispute.description}</p>}
                    </div>
                    <div className="flex items-center gap-2">
                      <ToneBadge tone="amber">{humanize(dispute.status)}</ToneBadge>
                      <Link to={`/admin/disputes/${dispute.id}`} className="text-xs text-fg-sky-muted hover:text-fg-sky hover:underline">
                        {t(`${NS}.disputes.viewDispute`)}
                      </Link>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>
      )}

      {/* ── Fraud cases ── */}
      {tab === 'fraud' && (
        <Section
          title={t(`${NS}.fraud.title`)}
          subtitle={t(`${NS}.fraud.subtitle`)}
          count={fraudCases.length}
          error={sectionError('fraud')}
          onRetry={reloadAux}
        >
          {!fraudCases.length ? <EmptyState message={t(`${NS}.fraud.empty`)} /> : (
            <div className="space-y-3">
              {fraudCases.map((fraudCase) => (
                <FraudCaseCard key={fraudCase.id} fraudCase={fraudCase} />
              ))}
            </div>
          )}
        </Section>
      )}

      {/* ── Audit trail ── */}
      {tab === 'audit' && (
        <Section
          title={t(`${NS}.audit.adminActions`)}
          count={adminAudit.length}
          error={sectionError('adminAudit')}
          onRetry={reloadAux}
        >
          {!adminAudit.length ? <EmptyState message={t(`${NS}.audit.empty`)} /> : (
            <div className="space-y-2">
              {adminAudit.map((entry) => (
                <div key={entry.id} className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50/55 dark:bg-gray-950/55 px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="font-mono text-[11px] text-fg-orange">{entry.action}</p>
                    <p className="mt-0.5 text-[11px] text-fg-gray-muted">
                      {t(`${NS}.audit.actor`)}: {entry.admin_name || entry.admin_email || t(`${NS}.audit.system`)}
                      {entry.notes || entry.description ? ` · ${entry.notes || entry.description}` : ''}
                    </p>
                  </div>
                  <span className="text-[10px] text-fg-gray">{adminDateTime(entry.created_at)}</span>
                </div>
              ))}
            </div>
          )}
          {adminAudit.length === 100 && (
            <p className="mt-3 text-xs text-fg-gray-muted">{t(`${NS}.audit.firstHundred`)}</p>
          )}
        </Section>
      )}
    </div>
  );
}
