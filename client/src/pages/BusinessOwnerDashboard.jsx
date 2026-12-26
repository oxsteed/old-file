// client/src/pages/BusinessOwnerDashboard.jsx
//
// First-screen experience for users in the `business_owner` mode. This is
// the *portfolio* view — distinct from BusinessHubPage which is a single
// workspace. An owner with 3 businesses lands here, sees all 3 side-by-side
// with their KPIs, and drills into the one they want to operate.
//
// Pulls from:
//   GET /me/businesses                      (unified owned + member list)
//   GET /businesses/:id/analytics           (per-business KPI snapshot)
//
// For users with exactly one business, we still render the portfolio shell
// (so the experience is consistent and the "Add another business" CTA is
// always visible) but it's a single card occupying the full row.

import { AccountDashboardIntro } from '../components/AccountDashboardIntro';
import { SkeletonList } from '../components/ui/Skeleton';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import {useAuth} from '../context/AuthContext';
import {currentAuthEpoch} from '../api/authSessionEpoch';
import '../styles/BusinessOperatorAcceptance.css';
import { getMyBusinesses } from '../api/vortex';
import { getAttention } from '../api/businesses';
import TenantIdentity, { PoweredByOxSteed } from '../components/TenantIdentity';
import '../styles/FoodExperience.css';
import '../styles/FoodOperatorExperience.css';
import AttentionModal from '../components/attention/AttentionModal';
import DashboardQuickLinks, { DASHBOARD_QUICK_LINKS } from '../components/DashboardQuickLinks';
import { LAUNCH_VISIBILITY } from '../utils/launchScope';
import {
  Building2, Plus, Users, Calendar, MessageSquare, UtensilsCrossed,
  Wrench, ArrowRight, AlertCircle, BarChart3, ClipboardList, Store,
  Settings2, Monitor, TrendingUp,
} from 'lucide-react';

function colorFromName(name) {
  // Deterministic accent color so each business card has a stable identity.
  const palette = ['#F97316', '#10B981', '#3B82F6', '#A855F7', '#EC4899', '#F59E0B', '#06B6D4'];
  let hash = 0;
  for (const c of String(name || '')) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return palette[hash % palette.length];
}

function getBusinessId(biz) {
  return biz.business_id || biz.id;
}

function getBusinessKind(biz) {
  return biz.business_kind || (biz.business_mode === 'food' ? 'restaurant' : 'service');
}

function restaurantWorkspacePath(biz, tab = 'home') {
  const params = new URLSearchParams({ business: String(getBusinessId(biz)) });
  if (tab !== 'home') params.set('tab', tab);
  return `/restaurants/merchant?${params.toString()}`;
}

function hasPermission(biz, requested) {
  if (biz.role === 'owner' || biz.permissions?.includes('*')) return true;
  return requested.some((permission) => biz.permissions?.includes(permission));
}

function getRestaurantReadiness(biz) {
  if (biz.setup_status === 'draft' || biz.restaurant_status === 'draft') return {key:'draft'};
  if (biz.setup_status != null && biz.setup_status !== 'active' || biz.restaurant_id == null && biz.setup_status==='active') return {key:'setupNeeded'};
  if (biz.restaurant_status === 'paused') return {key:'paused'};
  if (biz.restaurant_status != null && biz.restaurant_status !== 'active') return {key:'setupNeeded'};
  if (biz.is_listed === false || (biz.restaurant_discovery_status != null && biz.restaurant_discovery_status !== 'visible')) return {key:'hidden'};
  if (biz.restaurant_accepts_online_orders === false || biz.restaurant_is_accepting_orders_now === false) return {key:'ordersPaused'};
  const known=biz.setup_status==='active'&&biz.restaurant_status==='active'&&biz.restaurant_id!=null&&biz.is_listed===true&&biz.restaurant_discovery_status==='visible'&&biz.restaurant_accepts_online_orders===true&&biz.restaurant_is_accepting_orders_now===true;
  return {key:known?'live':'unknown'};
}

function knownCount(value){if(typeof value!=='number'&&(typeof value!=='string'||!/^\d+$/.test(value)))return null;const n=Number(value);return Number.isSafeInteger(n)&&n>=0?n:null;}
function signalCount(signals,key){return knownCount(signals?.[key]);}
function messageCount(data){if(!Array.isArray(data?.conversations))return null;const counts=data.conversations.map(row=>knownCount(row.unread_count));return counts.some(n=>n===null)?null:counts.reduce((a,b)=>a+b,0);}

function BusinessCard({ biz, currency, signals, t }) {
  const accent = colorFromName(biz.business_name);
  const businessId = getBusinessId(biz);
  const kind = getBusinessKind(biz);
  const isRestaurant = kind === 'restaurant';
  const workspaceHref = isRestaurant
    ? restaurantWorkspacePath(biz)
    : `/business/${businessId}/workspace`;
  const readiness = isRestaurant
    ? getRestaurantReadiness(biz)
    : biz.setup_status === 'draft'
      ? { key: 'draft', color: '#f59e0b' }
      : { key: biz.setup_status === 'active' ? 'live' : 'setupNeeded', color: biz.setup_status === 'active' ? '#34d399' : '#f59e0b' };
  const roleKeys = {
    owner: 'owner',
    manager: 'roleManager',
    representative: 'roleRepresentative',
    employee: 'roleEmployee',
    support_agent: 'roleSupportAgent',
    member: 'member',
  };
  const roleLabel = t(`dashboards.businessOwner.${roleKeys[biz.role] || 'member'}`);
  const actionLinks = (isRestaurant ? [
    [restaurantWorkspacePath(biz, 'orders'), ClipboardList, t('dashboards.businessOwner.orders'), ['orders.view', 'orders.manage', 'kitchen.view', 'kitchen.update'], 'orders'],
    [restaurantWorkspacePath(biz, 'menu'), UtensilsCrossed, t('dashboards.businessOwner.menu'), ['menu.view', 'menu.manage']],
    [restaurantWorkspacePath(biz, 'store'), Settings2, t('dashboards.businessOwner.storeDevices'), ['settings.view', 'settings.manage', 'credit.manage', 'display.manage']],
    [biz.restaurant_id ? `/restaurants/queue/${biz.restaurant_id}` : restaurantWorkspacePath(biz, 'store'), Monitor, t('dashboards.businessOwner.queueBoard'), ['display.view', 'display.manage'], 'queue'],
    [`/business/${businessId}/workspace/messages`, MessageSquare, t('dashboards.businessOwner.messages'), ['messages.view_all', 'messages.view_assigned', 'messages.reply'], 'messages'],
  ] : [
    [`/business/${businessId}/workspace/services`, Wrench, t('dashboards.businessOwner.services'), ['business.view', 'business.edit_profile']],
    [`/business/${businessId}/workspace/clients`, Users, t('dashboards.businessOwner.clients'), ['clients.view', 'clients.manage', 'business.view']],
    [`/business/${businessId}/workspace/calendar`, Calendar, t('dashboards.businessOwner.schedule'), ['calendar.view_all', 'calendar.view_self', 'calendar.manage_all', 'calendar.manage_self'], 'schedule'],
    [`/business/${businessId}/workspace/messages`, MessageSquare, t('dashboards.businessOwner.messages'), ['messages.view_all', 'messages.view_assigned', 'messages.reply'], 'messages'],
  ]).filter(([, , , permissions]) => hasPermission(biz, permissions));
  const activeSignals = [
    signalCount(signals, 'messages') > 0 && { key: 'messages', label: t('dashboards.businessOwner.newMessages'), to: `/business/${businessId}/workspace/messages` },
    isRestaurant && signalCount(signals, 'orders') > 0 && { key: 'orders', label: t('dashboards.businessOwner.newOrders'), to: restaurantWorkspacePath(biz, 'orders') },
    isRestaurant && signalCount(signals, 'queue') > 0 && { key: 'queue', label: t('dashboards.businessOwner.queueActivity'), to: biz.restaurant_id ? `/restaurants/queue/${biz.restaurant_id}` : restaurantWorkspacePath(biz, 'store') },
    !isRestaurant && signalCount(signals, 'schedule') > 0 && { key: 'schedule', label: t('dashboards.businessOwner.scheduleRequests'), to: `/business/${businessId}/workspace/calendar` },
  ].filter(Boolean);
  return (
    <article
      className={`rounded-xl border overflow-hidden flex flex-col ${isRestaurant ? "food-experience food-experience--operator food-owner-card" : ""}`}
      style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface)' }}
    >
      <header className="px-5 pt-4 pb-3" style={{ borderBottom: '1px solid var(--color-border)' }}>
        {actionLinks.length > 0 ? (
          <Link to={workspaceHref} className="block hover:text-fg-orange-muted transition">
            <TenantIdentity name={biz.business_name} logoUrl={biz.logo_url} accentHex={accent} size="sm" headingLevel={null} />
          </Link>
        ) : (
          <TenantIdentity name={biz.business_name} logoUrl={biz.logo_url} accentHex={accent} size="sm" headingLevel={null} />
        )}
        <div className="min-w-0 mt-2">
          <div className="flex items-center gap-2 text-[11px] flex-wrap" style={{ color: 'var(--color-text-muted)' }}>
            <span className="inline-flex items-center gap-1 font-semibold bo-category">
              {isRestaurant ? <UtensilsCrossed size={11} /> : <Wrench size={11} />}
              {isRestaurant
                ? t('dashboards.businessOwner.restaurant')
                : t('dashboards.businessOwner.serviceBusiness')}
            </span>
            {biz.role && (
              <span className="px-1.5 py-0.5 rounded-md uppercase tracking-wider" style={{ background: 'rgba(148,163,184,0.1)' }}>
                {roleLabel}
              </span>
            )}
            {biz.is_primary && (
              <span className="text-fg-orange-muted">{t('dashboards.businessOwner.primary')}</span>
            )}
            {activeSignals.length > 0 && (
              <span
                className="ml-auto inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold"
                style={{ background: 'rgba(249,115,22,0.16)', color: '#fb923c' }}
                title={activeSignals.map((item) => `${item.label}: ${signalCount(signals, item.key)}`).join(' · ')}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-orange-400" aria-hidden="true" />
                {activeSignals.reduce((total, item) => total + signalCount(signals, item.key), 0)}{signals?.partial?'+':''}
              </span>
            )}
            {(biz.setup_status === 'draft' || biz.restaurant_status === 'draft') && (
              <span
                className="px-1.5 py-0.5 rounded-md uppercase tracking-wider font-semibold"
                style={{ background: 'rgba(245,158,11,0.15)', color: '#f59e0b' }}
              >
                {t('dashboards.businessOwner.draft')}
              </span>
            )}
          </div>
        </div>
      </header>

      <div className="px-5 pt-4 grid grid-cols-2 gap-3">
        <div>
          <div className="text-[10px] uppercase tracking-wider flex items-center gap-1" style={{ color: 'var(--color-text-muted)' }}>
            <AlertCircle size={11} /> {t('dashboards.businessOwner.readiness')}
          </div>
          <div className="text-sm font-semibold mt-1 bo-readiness" data-tone={readiness.key==="live"?"ok":readiness.key==="draft"||readiness.key==="setupNeeded"?"pending":"muted"}>
            {readiness.key==='unknown'?t('food.merchantHome.unknown'):t(`dashboards.businessOwner.${readiness.key}`)}
          </div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wider flex items-center gap-1" style={{ color: 'var(--color-text-muted)' }}>
            <Calendar size={11} /> {isRestaurant
              ? t('dashboards.businessOwner.currency')
              : t('dashboards.businessOwner.openJobs')}
          </div>
          <div className="text-lg font-semibold mt-0.5">{isRestaurant ? currency : (biz.open_jobs ?? '—')}</div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wider flex items-center gap-1" style={{ color: 'var(--color-text-muted)' }}>
            {isRestaurant ? <Store size={11} /> : <MessageSquare size={11} />} {isRestaurant
              ? t('dashboards.businessOwner.customerStore')
              : t('dashboards.businessOwner.unread')}
          </div>
          {isRestaurant ? (
            <div className="text-sm font-semibold mt-1 bo-readiness" data-tone={readiness.key==="live"?"ok":readiness.key==="draft"||readiness.key==="setupNeeded"?"pending":"muted"}>
              {readiness.key==='unknown'?t('food.merchantHome.unknown'):t(`dashboards.businessOwner.${readiness.key}`)}
            </div>
          ) : (
            <div className="text-lg font-semibold mt-0.5">
              {biz.unread_messages ?? '—'}
              {biz.unread_messages > 0 && <span className="ml-1 inline-block w-1.5 h-1.5 rounded-full" style={{ background: accent }} />}
            </div>
          )}
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wider flex items-center gap-1" style={{ color: 'var(--color-text-muted)' }}>
            <Users size={11} /> {t('dashboards.businessOwner.team')}
          </div>
          <div className="text-lg font-semibold mt-0.5">{biz.member_count ?? '—'}</div>
        </div>
      </div>

      {signals?.partial&&<p className="bo-partial" role="status">{t('attention:list.partialFailure')}</p>}
      <div className="px-5 py-4 grid grid-cols-2 gap-2 flex-1 bo-action-grid">
        {actionLinks.map(([to, Icon, label, , signalKey]) => (
          <Link
            key={label}
            to={to}
            className="min-h-11 rounded-lg border px-3 py-2 text-xs font-semibold inline-flex items-center gap-2 transition hover:bg-orange-500/5"
            style={{ borderColor: 'var(--color-border)' }}
          >
            <Icon size={16} className="bo-category-icon" />
            <span className="flex-1">{label}</span>
            {signalKey && signalCount(signals, signalKey) > 0 && (
              <span
                className="inline-flex min-w-5 h-5 items-center justify-center rounded-full px-1 text-[10px] font-bold text-fg-white"
                style={{ background: accent }}
                aria-label={`${signalCount(signals, signalKey)} ${label}`}
              >
                {signalCount(signals, signalKey) > 99 ? '99+' : signalCount(signals, signalKey)}
              </span>
            )}
          </Link>
        ))}
        {actionLinks.length === 0 && (
          <p className="col-span-2 text-xs py-3" style={{ color: 'var(--color-text-muted)' }}>
            {t('dashboards.businessOwner.noAuthorizedActions')}
          </p>
        )}
      </div>

      <footer className="px-5 py-3 flex items-center justify-between gap-2" style={{ borderTop: '1px solid var(--color-border)', background: 'rgba(148,163,184,0.03)' }}>
        {actionLinks.length > 0 ? (
          <Link
            to={workspaceHref}
            className="text-xs font-semibold inline-flex items-center gap-1 hover:text-fg-orange-muted transition bo-workspace-action"
          >
            {isRestaurant
              ? t('dashboards.businessOwner.manageRestaurant')
              : t('dashboards.businessOwner.openServiceWorkspace')} <ArrowRight size={12} />
          </Link>
        ) : <span />}
        {isRestaurant && biz.restaurant_id && biz.is_listed && biz.restaurant_discovery_status === 'visible' ? (
          <Link
            to={`/restaurants/r/${biz.restaurant_id}`}
            className="text-xs hover:text-fg-orange inline-flex items-center gap-1"
            style={{ color: 'var(--color-text-muted)' }}
          >
            <Store size={12} /> {t('dashboards.businessOwner.viewStore')}
          </Link>
        ) : LAUNCH_VISIBILITY.businessHubGrowthTools ? (
          <Link
            to={`/business/${businessId}/workspace/analytics`}
            className="text-xs text-fg-orange-muted hover:text-fg-orange inline-flex items-center gap-1"
          >
            <BarChart3 size={12} /> {t('dashboards.businessOwner.analytics')}
          </Link>
        ) : null}
      </footer>
    </article>
  );
}

export default function BusinessOwnerDashboard(){
  const auth=useAuth();
  return <BusinessPortfolio key={JSON.stringify([auth?.user?.id??null,currentAuthEpoch()])} authPending={Boolean(auth&&(auth.loading||!auth.user))}/>;
}
function BusinessPortfolio({authPending}) {
  const { t } = useTranslation();

  const [businesses, setBusinesses] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [listError,setListError]=useState(false);
  const [reload,setReload]=useState(0);
  const [workspaceSignals, setWorkspaceSignals] = useState({});
  const [attentionSummary, setAttentionSummary] = useState(null);
  const [attentionStatus, setAttentionStatus] = useState('idle');
  const [attentionOpen, setAttentionOpen] = useState(false);
  const attentionAbortRef = useRef(null);

  // Attention inbox totals (GET /api/businesses/attention). Cheap totals-only
  // fetch: limit=1 still returns the full totals block. Refreshed on mount,
  // every 60s while the tab is visible, on focus/visibility regain, and after
  // successful task actions inside the modal. Obsolete requests are aborted.
  const refreshAttention = async () => {
    attentionAbortRef.current?.abort();
    const controller = new AbortController();
    attentionAbortRef.current = controller;
    setAttentionStatus((prev) => (prev === 'idle' ? 'loading' : prev));
    try {
      const data = await getAttention({ limit: 1 }, controller.signal);
      if (controller.signal.aborted) return;
      const total=knownCount(data?.totals?.total),affectedBusinesses=knownCount(data?.totals?.affectedBusinesses);
      if(total===null||affectedBusinesses===null)throw new Error('Invalid attention totals');
      setAttentionSummary({
        total, affectedBusinesses,
        partial: Array.isArray(data?.partialFailures) && data.partialFailures.length > 0,
      });
      setAttentionStatus('ready');
    } catch {
      if (controller.signal.aborted) return;
      // Never render a reassuring zero when the source is unavailable.
      setAttentionStatus('error');
    }
  };

  useEffect(() => {
    if(authPending)return;
    refreshAttention();
    const interval = setInterval(() => {
      if (!document.hidden) refreshAttention();
    }, 60000);
    const onVisible = () => {
      if (!document.hidden) refreshAttention();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      attentionAbortRef.current?.abort();
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [authPending]);

  // 1. Load the unified business list (cheap — one round-trip).
  useEffect(() => {
    let cancelled = false;setLoaded(false);setListError(false);setBusinesses([]);
    if(authPending)return;
    getMyBusinesses()
      .then((data) => {
        if (cancelled) return;
        if(!Array.isArray(data?.items))throw new Error("Invalid business list");
        const items=data.items;
        // Include active memberships and owned draft/in-progress workspaces (Hub keeps drafts).
        setBusinesses(items.filter((b) => (
          b.status === 'active'
          || b.is_owner
          || ['draft', 'in_progress'].includes(b.setup_status)
        )));
        setLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        setBusinesses([]);setListError(true);
        setLoaded(true);
      });
    return () => { cancelled = true; };
  }, [authPending,reload]);

  // 2. Lazy-enrich each business with its analytics snapshot. Fail silent
  //    per business so one bad workspace doesn't poison the portfolio view.
  const serviceBusinessIds = useMemo(
    () => businesses.filter((b) => getBusinessKind(b) === 'service').map(getBusinessId).join(','),
    [businesses],
  );

  useEffect(() => {
    if (!serviceBusinessIds) return undefined;
    let cancelled = false;
    Promise.all(
      serviceBusinessIds.split(',').map((id) =>
        api.get(`/businesses/${id}/analytics`)
          .then(r => ({ id: String(id), data: r.data }))
          .catch(() => ({ id: String(id), data: null })),
      ),
    ).then((results) => {
      if (cancelled) return;
      setBusinesses(prev => prev.map(b => {
        const found = results.find(r => r.id === String(getBusinessId(b)));
        if (!found?.data) return b;
        const a = found.data.analytics || found.data;
        return {
          ...b,
          mtd_revenue_cents: a.mtd_revenue_cents ?? a.month_revenue_cents ?? a.revenue_cents,
          open_jobs: a.open_jobs ?? a.active_jobs ?? a.pending_jobs,
          unread_messages: a.unread_messages ?? a.unread_inbox,
          member_count: a.member_count ?? a.team_size,
        };
      }));
    });
    return () => { cancelled = true; };
  }, [serviceBusinessIds]);

  // Load small, actionable attention counts for every workspace. These are
  // intentionally separate from the portfolio analytics request so a missing
  // optional feed never prevents the dashboard from rendering.
  useEffect(() => {
    if (!businesses.length) {
      setWorkspaceSignals({});
      return undefined;
    }
    let cancelled = false;
    const loadSignals = async () => {
      const entries = await Promise.all(businesses.map(async (biz) => {
        const id = getBusinessId(biz);
        const kind = getBusinessKind(biz);
        const empty = { messages:null, orders:null, queue:null, schedule:null,partial:true };
        try {
          if (kind === 'restaurant' && biz.restaurant_id) {
            const [ordersResult, queueResult, messagesResult] = await Promise.allSettled([
              api.get(`/food/restaurants/${biz.restaurant_id}/orders`, { params: { includeMeta: 'true', scope: 'active', limit: 1 } }),
              api.get(`/food/restaurants/${biz.restaurant_id}/queue-board`),
              api.get(`/businesses/${id}/messages`, { params: { limit: 100, offset: 0 } }),
            ]);
            const summary=ordersResult.status==='fulfilled'?ordersResult.value.data?.summary:null;
            const queue=queueResult.status==='fulfilled'?queueResult.value.data:null;
            const messages=messagesResult.status==='fulfilled'?messageCount(messagesResult.value.data):null;
            const orders=knownCount(summary?.new_orders);
            const queueCount=Array.isArray(queue?.preparing)&&Array.isArray(queue?.ready)?queue.preparing.length+queue.ready.length:null;
            return [String(id), {...empty,messages,orders,queue:queueCount,partial:[messages,orders,queueCount].some(v=>v===null)}];
          }

          const [messagesResult, appointmentsResult] = await Promise.allSettled([
            api.get(`/businesses/${id}/messages`, { params: { limit: 100, offset: 0 } }),
            api.get(`/businesses/${id}/appointments`, { params: { status: 'pending', limit: 1, offset: 0 } }),
          ]);
          const messages=messagesResult.status==='fulfilled'?messageCount(messagesResult.value.data):null;
          const schedule=appointmentsResult.status==='fulfilled'?knownCount(appointmentsResult.value.data?.total):null;
          return [String(id),{...empty,messages,schedule,partial:messages===null||schedule===null}];
        } catch {
          return [String(id), empty];
        }
      }));
      if (!cancelled) setWorkspaceSignals(Object.fromEntries(entries));
    };
    loadSignals();
    return () => { cancelled = true; };
  }, [businesses]);

  const totals = useMemo(() => {
    const restaurants = businesses.filter((b) => getBusinessKind(b) === 'restaurant').length;
    const services = businesses.filter((b) => getBusinessKind(b) === 'service').length;
    return { restaurants, services, count: businesses.length };
  }, [businesses]);

  if (!loaded||authPending) {
    return (
      <div className="business-owner-experience min-h-screen flex flex-col" style={{ background: 'var(--color-bg, #030712)' }}>
        <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-8">
          <SkeletonList count={6} />
        </main>
        <PoweredByOxSteed />
      </div>
    );
  }

  if(listError)return <div className="business-owner-experience min-h-screen flex flex-col"><main className="bo-state" role="alert"><TenantIdentity workspaceLabel={t("dashboards.businessOwner.title")} size="lg"/><p>{t("businessHub.toastLoadBizFail")}</p><button type="button" className="bo-primary" onClick={()=>setReload(n=>n+1)} data-track="ui.5b334e1ca4.2">{t("businessHub.tryAgain")}</button></main><PoweredByOxSteed/></div>;

  // Empty state — owner hasn't created their first business yet.
  if (businesses.length === 0) {
    return (
      <div className="business-owner-experience min-h-screen flex flex-col" style={{ background: 'var(--color-bg, #030712)', color: 'var(--color-text, #f3f4f6)' }}>
        <main className="flex-1 max-w-3xl w-full mx-auto px-4 py-16 flex flex-col gap-6 text-center">
          <AccountDashboardIntro />
          <TenantIdentity
            workspaceLabel={t('dashboards.businessOwner.emptyTitle')}
            size="lg"
            className="justify-center"
          >
            <p className="text-base mt-2" style={{ color: 'var(--color-text-muted)' }}>
              {t('dashboards.businessOwner.emptySubtitle')}
            </p>
          </TenantIdentity>
          <div className="flex justify-center gap-3 flex-wrap">
            <Link
              to="/business-hub?create=service"
              className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-sm font-semibold transition"
            >
              {t('dashboards.businessOwner.createFirst')} <ArrowRight size={16} />
            </Link>
            {LAUNCH_VISIBILITY.vortexWorkspaceEntry && (
              <Link
                to="/vortex"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-lg border text-sm font-semibold transition hover:bg-orange-500/5"
                style={{ borderColor: 'var(--color-border)' }}
              >
                {t('dashboards.businessOwner.joinExisting')}
              </Link>
            )}
          </div>
        </main>
        <PoweredByOxSteed />
      </div>
    );
  }

  return (
    <div className="business-owner-experience min-h-screen flex flex-col" style={{ background: 'var(--color-bg, #030712)', color: 'var(--color-text, #f3f4f6)' }}>
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-8 flex flex-col gap-6">
          <AccountDashboardIntro />
        <section className="flex items-start justify-between gap-4 flex-wrap">
          <TenantIdentity workspaceLabel={t('dashboards.businessOwner.title')} size="lg">
            <p className="text-sm mt-1" style={{ color: 'var(--color-text-muted, #9ca3af)' }}>
              {totals.count === 1
                ? t('dashboards.businessOwner.subtitleSingular')
                : t('dashboards.businessOwner.subtitlePlural', { count: totals.count })}
            </p>
          </TenantIdentity>
          <Link
            to="/business-hub?create=service"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-sm font-semibold transition"
          >
            <Plus size={16} /> {t('dashboards.businessOwner.addBusiness')}
          </Link>
        </section>

        {/* Portfolio rollup */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border p-4" style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface)' }}>
            <div className="text-[10px] uppercase tracking-wider flex items-center gap-1" style={{ color: 'var(--color-text-muted)' }}>
              <Building2 size={11} /> {t('dashboards.businessOwner.workspaces')}
            </div>
            <div className="text-2xl font-bold mt-1">{totals.count}</div>
          </div>
          <div className="rounded-xl border p-4" style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface)' }}>
            <div className="text-[10px] uppercase tracking-wider flex items-center gap-1" style={{ color: 'var(--color-text-muted)' }}>
              <UtensilsCrossed size={11} /> {t('dashboards.businessOwner.restaurants')}
            </div>
            <div className="text-2xl font-bold mt-1">{totals.restaurants}</div>
          </div>
          <div className="rounded-xl border p-4" style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface)' }}>
            <div className="text-[10px] uppercase tracking-wider flex items-center gap-1" style={{ color: 'var(--color-text-muted)' }}>
              <Wrench size={11} /> {t('dashboards.businessOwner.serviceBusinesses')}
            </div>
            <div className="text-2xl font-bold mt-1">{totals.services}</div>
          </div>
          <button
            type="button"
            onClick={() => setAttentionOpen(true)}
            className="rounded-xl border p-4 text-start w-full cursor-pointer"
            style={{
              borderColor: (attentionSummary?.total > 0 || attentionStatus === 'error') ? 'rgba(249,115,22,0.4)' : 'var(--color-border)',
              background: (attentionSummary?.total > 0 || attentionStatus === 'error') ? 'rgba(249,115,22,0.08)' : 'var(--color-surface)',
            }}
            aria-haspopup="dialog" data-track="ui.5b334e1ca4.1"
          >
            <div className="text-[10px] uppercase tracking-wider flex items-center gap-1" style={{ color: 'var(--color-text-muted)' }}>
              <AlertCircle size={11} /> {t('dashboards.businessOwner.needsAttention')}
            </div>
            <div className="text-2xl font-bold mt-1">
              {attentionStatus === 'ready'
                ? `${attentionSummary.total}${attentionSummary.partial?'+':''}`
                : attentionStatus === 'loading' || attentionStatus === 'idle'
                  ? '…'
                  : '—'}
            </div>
            {attentionStatus==='ready'&&attentionSummary.partial&&<p className="bo-partial">{t('attention:list.partialFailure')}</p>}
            {attentionStatus === 'ready' && attentionSummary.affectedBusinesses > 0 && (
              <div className="text-xs mt-1" style={{ color: 'var(--color-text-muted)' }}>
                {t('attention:list.affectedBusinesses', { count: attentionSummary.affectedBusinesses })}
              </div>
            )}
          </button>
        </section>

        {/* Per-business cards */}
        <section className={`grid gap-4 ${businesses.length === 1 ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3'}`}>
          {businesses.map((b) => (
            <BusinessCard
              key={b.business_id || b.id}
              biz={b}
              currency={/^[A-Z]{3}$/i.test(String(b.currency_code||''))?String(b.currency_code).toUpperCase():'—'}
              signals={workspaceSignals[String(getBusinessId(b))]}
              t={t}
            />
          ))}
        </section>

        {LAUNCH_VISIBILITY.businessHubGrowthTools && (
          <section className="rounded-xl border p-5 flex items-center gap-4 flex-wrap" style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface)' }}>
            <TrendingUp size={20} className="text-fg-orange-muted" />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold">
                {t('dashboards.businessOwner.growHero')}
              </div>
              <div className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                {t('dashboards.businessOwner.growSubtitle')}
              </div>
            </div>
          </section>
        )}

        <DashboardQuickLinks items={DASHBOARD_QUICK_LINKS.businessOwner} />
      </main>
      <PoweredByOxSteed />
      {/* Attention inbox overlays the dashboard: the page stays mounted so
          scroll position, business selection, and filters are preserved. */}
      <AttentionModal
        open={attentionOpen}
        onClose={() => setAttentionOpen(false)}
        businesses={businesses}
        onAction={refreshAttention}
      />
    </div>
  );
}
