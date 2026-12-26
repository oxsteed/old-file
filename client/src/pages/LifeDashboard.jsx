// client/src/pages/LifeDashboard.jsx
//
// First-screen experience for users in the `life_only` mode. Pulls together
// the personal-life surfaces that the OxSteed backend has been quietly
// shipping for the customer side:
//
//   /api/life/pulse                       financial health score + timeline
//   /api/planned-needs                    recurring jobs (auto-publish)
//   /api/planned-needs/projection         next-90-day cost outlook
//   /api/planned-needs/suggestions        "you should plan for X"
//   /api/life/summary                     expenses/budgets/goals roll-up
//   /api/life/expenses                    recent expense feed
//   /api/life/goals                       goal progress
//   /api/life/home-tasks                  open home tasks
//   /api/vehicles/my                      garage list
//   /api/house/my                         properties list
//
// NOTE (detail pages build): the fetch URLs above are the real server
// paths. An earlier version of this file called /life-dashboard/*,
// /life-pulse, /vehicles, and /house, none of which exist on the server,
// so those sections always failed. The detail pages under
// /life-dashboard/*, /vehicles, and /house use the same real APIs.
//
// Everything is best-effort — if one endpoint is down or missing, that card
// shows an empty/loading state but the page still renders.

import { AccountDashboardIntro } from '../components/AccountDashboardIntro';
import { useEffect, useMemo, useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useAuth';
import { getLifeSnapshot, invalidateLifeSnapshots } from '../api/lifeSnapshot';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import { formatDateExact, exactDecimal, formatMajorExact } from '../lib/creditCustomerRead';
import { appLocale, lifeCurrencyForUser } from '../lib/lifeMoney';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import DashboardQuickLinks, { DASHBOARD_QUICK_LINKS } from '../components/DashboardQuickLinks';
import {
  HeartPulse, Car, Home, Wallet, Target, ListChecks,
  CalendarClock, Lightbulb, ArrowRight, Wrench, Hammer, Sparkles,
} from 'lucide-react';

function Card({ title, icon, action, children }) {
  return (
    <section
      className="ox-account-panel ox-life-card"
      style={{
        borderColor: 'var(--color-border, #1f2937)',
        background: 'var(--color-surface, rgba(17,24,39,0.6))',
      }}
    >
      <header className="ox-dashboard-card-header flex items-center justify-between gap-3 pb-3">
        <div className="flex items-center gap-2">
          {icon}
          <h3 className="ox-account-section-title" style={{ color: 'var(--color-text, #e5e7eb)' }}>
            {title}
          </h3>
        </div>
        {action}
      </header>
      <div className="ox-life-card-body">{children}</div>
    </section>
  );
}

function StatRow({ label, value, hint }) {
  return (
    <div className="ox-life-stat-row flex items-baseline justify-between py-1">
      <span className="ox-dashboard-meta" style={{ color: 'var(--color-text-muted, #9ca3af)' }}>{label}</span>
      <div className="text-end">
        <div className="text-base font-semibold" style={{ color: 'var(--color-text, #f3f4f6)' }}>{value}</div>
        {hint && <div className="text-[10px]" style={{ color: 'var(--color-text-muted, #9ca3af)' }}>{hint}</div>}
      </div>
    </div>
  );
}

// D-1618 (HL-02): the Life APIs return dollars, not cents. The old local
// fmtCurrency divided every value by 100, so $1,250 of income rendered as
// $13. Dollar API values go through formatLifeDollars (no division); only
// values that really are cents use formatLifeCents. See lib/lifeMoney.js.

function PulseRing({ score }) {
  // score 0..100
  if (score == null || !Number.isFinite(Number(score))) {
    return <div className="text-sm" style={{ color: 'var(--color-text-muted)' }}>—</div>;
  }
  const radius = 36;
  const stroke = 6;
  const c = 2 * Math.PI * radius;
  const offset = c - (Math.max(0, Math.min(100, score)) / 100) * c;
  return (
    <div className="relative" style={{ width: 96, height: 96 }}>
      <svg width="96" height="96" viewBox="0 0 96 96">
        <circle cx="48" cy="48" r={radius} stroke="rgba(148,163,184,0.2)" strokeWidth={stroke} fill="none" />
        <circle
          cx="48" cy="48" r={radius}
          stroke="#F97316" strokeWidth={stroke} fill="none"
          strokeDasharray={c} strokeDashoffset={offset}
          strokeLinecap="round"
          transform="rotate(-90 48 48)"
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        <span className="text-2xl font-bold" style={{ color: 'var(--color-text, #f3f4f6)' }}>{Math.round(score)}</span>
      </div>
    </div>
  );
}

// ── Cross-sell engine ──────────────────────────────────────────────────────────
// Generates contextual OxSteed suggestions from pillar data already on the page.
function buildCrossSells({ vehicles, homes, goals, expenses, summary, t }) {
  const suggestions = [];

  // Car pillar → car maintenance helpers
  if (vehicles.length > 0) {
    suggestions.push({
      id: 'car_maintenance',
      icon: <Car size={16} className="text-fg-yellow-muted" />,
      title: t('dashboards.life.crossSell.scheduleCarMaintenance'),
      subtitle: t('dashboards.life.crossSell.carSubtitle', { count: vehicles.length }),
      href: '/helpers?categories=Automotive',
      cta: t('dashboards.life.crossSell.findMechanic'),
      color: 'yellow',
    });
  }

  // Home pillar → home repair helpers
  if (homes.length > 0) {
    suggestions.push({
      id: 'home_repair',
      icon: <Home size={16} className="text-fg-blue-muted" />,
      title: t('dashboards.life.crossSell.homeMaintenance'),
      subtitle: t('dashboards.life.crossSell.homeSubtitle', { count: homes.length }),
      href: '/helpers?categories=Home+Repair',
      cta: t('dashboards.life.crossSell.findHelper'),
      color: 'blue',
    });
  }

  // Goals shortfall → suggest side income (rent tools)
  const shortfallGoal = goals.find(g =>
    g.target_value > 0 &&
    (g.current_value / g.target_value) < 0.5 &&
    !g.is_completed
  );
  if (shortfallGoal) {
    suggestions.push({
      id: 'tool_rental',
      icon: <Hammer size={16} className="text-fg-orange-muted" />,
      title: t('dashboards.life.crossSell.earnSideIncome'),
      subtitle: t('dashboards.life.crossSell.toolSubtitle', { goal: shortfallGoal.title }),
      href: '/tool-rentals',
      cta: t('dashboards.life.crossSell.listTools'),
      color: 'orange',
    });
  }

  // Negative monthly net → suggest posting skills as a helper
  const net = summary?.net != null && Number.isFinite(Number(summary.net)) ? Number(summary.net) : null;
  if (net !== null && net < 0) {
    suggestions.push({
      id: 'become_helper',
      icon: <Wrench size={16} className="text-fg-green-muted" />,
      title: t('dashboards.life.crossSell.turnSkills'),
      subtitle: t('dashboards.life.crossSell.helperSubtitle'),
      href: '/join?mode=helper',
      cta: t('dashboards.life.crossSell.becomeHelper'),
      color: 'green',
    });
  }

  // Gated dead links (Nov 3 audit): the planned-needs and consulting
  // cross-sell cards linked to launch-gated routes (/planned-needs,
  // /consulting) that bounce, so they are removed. No live equivalent
  // exists for either surface.

  return suggestions.slice(0, 4); // cap at 4 cards
}

const COLOR_MAP = {
  yellow:  { bg: 'rgba(234,179,8,0.08)',   border: 'rgba(234,179,8,0.25)',   text: '#facc15' },
  blue:    { bg: 'rgba(59,130,246,0.08)',   border: 'rgba(59,130,246,0.25)', text: '#60a5fa' },
  orange:  { bg: 'rgba(249,115,22,0.08)',   border: 'rgba(249,115,22,0.25)', text: '#f97316' },
  green:   { bg: 'rgba(34,197,94,0.08)',    border: 'rgba(34,197,94,0.25)',  text: '#4ade80' },
  purple:  { bg: 'rgba(168,85,247,0.08)',   border: 'rgba(168,85,247,0.25)', text: '#c084fc' },
  pink:    { bg: 'rgba(236,72,153,0.08)',   border: 'rgba(236,72,153,0.25)', text: '#f472b6' },
};

function CrossSellPanel({ vehicles, homes, goals, expenses, summary, loaded, t }) {
  const suggestions = useMemo(
    () => buildCrossSells({ vehicles, homes, goals, expenses, summary, t }),
    [vehicles, homes, goals, expenses, summary, t],
  );
  if (!loaded || suggestions.length === 0) return null;
  return (
    <Card title={t('dashboards.life.crossSell.title')} icon={<Sparkles size={16} className="text-fg-orange-muted" />}>
      <div className="grid sm:grid-cols-2 gap-3 pt-1">
        {suggestions.map((s) => {
          const c = COLOR_MAP[s.color] || COLOR_MAP.orange;
          return (
            <a
              key={s.id}
              href={s.href}
              className="flex flex-col gap-2 rounded-xl p-3 transition hover:opacity-90"
              style={{ background: c.bg, border: `1px solid ${c.border}` }} data-track="ui.3a64f0eab7.1"
            >
              <div className="flex items-center gap-2">
                {s.icon}
                <span className="text-sm font-semibold" style={{ color: 'var(--color-text, #f3f4f6)' }}>{s.title}</span>
              </div>
              <p className="text-[11px] leading-relaxed" style={{ color: 'var(--color-text-muted, #9ca3af)' }}>{s.subtitle}</p>
              <span className="text-xs font-semibold mt-auto flex items-center gap-1" style={{ color: c.text }}>
                {s.cta} <ArrowRight size={11} />
              </span>
            </a>
          );
        })}
      </div>
    </Card>
  );
}

export default function LifeDashboard() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const epoch=currentAuthEpoch();
  // D-1618/D-1619: money locale follows the language selected in-app, and
  // the currency is the user's own (preferred_currency, else their
  // country's). No USD default, no browser-locale default.
  const moneyLocale = appLocale(i18n?.language);
  const moneyCurrency = lifeCurrencyForUser(user);

  const [pulse, setPulse] = useState(null);
  const [needs, setNeeds] = useState([]);
  const [projection, setProjection] = useState(null);
  const [suggestions, setSuggestions] = useState([]);
  const [summary, setSummary] = useState(null);
  const [expenses, setExpenses] = useState([]);
  const [goals, setGoals] = useState([]);
  const [homeTasks, setHomeTasks] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [homes, setHomes] = useState([]);
  const [loaded, setLoaded] = useState(false);
  // UI-gap fix 1: track per-section fetch failures separately from empty
  // data. The old safeGet swallowed every error into null, so a failed
  // fetch rendered the same "nothing logged yet" empty state as genuinely
  // empty data, with no error and no retry.
  const [failedSections, setFailedSections] = useState({});
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    if(!user?.id)return;
    setLoaded(false);
    if(loadAttempt>0)invalidateLifeSnapshots(user.id);
    // Cost audit 2026-11-13 item 3: the /life/* and /house/my fetches go
    // through the shared lifeSnapshot cache, so a Dashboard mount followed
    // by this page within 5s reuses the pulse, summary, goals, and homes
    // responses instead of re-firing them. Other endpoints here
    // (planned-needs, vehicles) are not fetched by Dashboard and still
    // hit the network.
    const safeGet = (url) => getLifeSnapshot(user?.id, url).then(r => ({ ok: true, data: r.data })).catch(() => ({ ok: false, data: null }));
    Promise.all([
      safeGet('/life/pulse?window=1m'),
      safeGet('/planned-needs?status=planned,funding,activating_soon'),
      safeGet('/planned-needs/projection?window=3m'),
      safeGet('/planned-needs/suggestions'),
      safeGet('/life/summary'),
      safeGet('/life/expenses?limit=5'),
      safeGet('/life/goals'),
      safeGet('/life/home-tasks?completed=false&section=home'),
      safeGet('/vehicles/my'),
      safeGet('/house/my'),
    ]).then((all) => {
      if (cancelled || !isCurrentAuthEpoch(epoch)) return;
      const rows = (data,key) => Array.isArray(data?.[key]) ? data[key] : Array.isArray(data) ? data : null;
      const [p,n,pr,s,sm,ex,g,ht,v,h] = all.map(result=>result.data);
      const finances=sm?.finances || null;
      const sections={pulse:p?.pulse_score!=null || p?.no_data===true?p:null,needs:rows(n,'planned_needs'),
        projection:pr?.projected_fixed_expenses!=null?pr:null,suggestions:rows(s,'suggestions'),
        summary:finances,expenses:rows(ex,'expenses'),goals:rows(g,'goals'),
        homeTasks:rows(ht,'home_tasks'),vehicles:rows(v,'vehicles'),homes:rows(h,'homes')};
      const failed={};Object.entries(sections).forEach(([key,value])=>{if(value==null)failed[key]=true;});
      setFailedSections(failed);
      // Normalize only actual server fields. No result is never zero or an empty list.
      setPulse(sections.pulse ? {score:{
        overall:p.no_data?null:p.pulse_score,label:p.no_data?t('dashboard.pulse.noData'):null,coverage:p.score_breakdown?.coverage,
        buffer:p.score_breakdown?.buffer,reliability:p.score_breakdown?.reliability,obligations:p.score_breakdown?.obligations,
      }} : null);
      setNeeds(sections.needs || []);setProjection(sections.projection);setSuggestions(sections.suggestions || []);
      setSummary(sections.summary);setExpenses(sections.expenses || []);setGoals(sections.goals || []);
      setHomeTasks(sections.homeTasks || []);setVehicles(sections.vehicles || []);setHomes(sections.homes || []);
      setLoaded(true);
    });
    return () => { cancelled = true; };
  }, [loadAttempt,user?.id,epoch]);

  const next30Need = useMemo(() => {
    if (!needs.length) return null;
    return [...needs]
      .filter(n => n.due_date && !n.is_paused)
      .sort((a, b) => new Date(a.due_date) - new Date(b.due_date))[0] || null;
  }, [needs]);

  const monthlyNet = summary?.net != null && Number.isFinite(Number(summary.net)) ? Number(summary.net) : null;
  const count=(section,items,cap)=>loaded && !failedSections[section] ? (cap && items.length>=cap ? `≥${items.length}` : items.length) : '—';

  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'var(--color-bg, #030712)', color: 'var(--color-text, #f3f4f6)' }}>
      <Navbar />

      <main className="ox-account-container ox-dashboard-body ox-life-dashboard flex-1 flex flex-col gap-6 py-6">
        <section>
          <h1 className="ox-account-heading">
            {t('dashboards.life.title')}
          </h1>
          <p className="ox-account-lead" style={{ color: 'var(--color-text-muted, #9ca3af)' }}>
            {t('dashboards.life.subtitle')}
          </p>
        </section>
        <AccountDashboardIntro />
        {!loaded && <p role="status" className="ox-account-state">{t('common.loading')}</p>}

        {/* UI-gap fix 1: a failed fetch is not empty data. Show the failure
            with a retry instead of "nothing logged yet" states. */}
        {loaded && Object.keys(failedSections).length > 0 && (
          <div role="alert" className="ox-dashboard-error flex flex-wrap items-center justify-between gap-3 rounded-xl p-4" style={{ background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)' }}>
            <span className="text-sm text-fg-red">{t('dashboards.life.loadFailed')}</span>
            <button
              type="button"
              onClick={() => { setLoaded(false); setFailedSections({}); setLoadAttempt((a) => a + 1); }}
              className="ox-account-action ox-account-action--secondary" data-track="ui.3a64f0eab7.2"
            >
              {t('common.retry')}
            </button>
          </div>
        )}

        {loaded && <>
        <div className="ox-dashboard-grid grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card
            title={t('dashboards.life.pulse')}
            icon={<HeartPulse size={16} className="text-fg-orange-muted" />}
          >
            <div className="flex items-center gap-4">
              <PulseRing score={pulse?.score?.overall} />
              <div className="flex-1">
                <div className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                  {pulse?.score?.label || t('dashboards.life.pulseHint')}
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
                  <div>
                    <div style={{ color: 'var(--color-text-muted)' }}>{t('dashboards.life.coverage')}</div>
                    <div className="font-semibold">{pulse?.score?.coverage ?? '—'}</div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--color-text-muted)' }}>{t('dashboards.life.buffer')}</div>
                    <div className="font-semibold">{pulse?.score?.buffer ?? '—'}</div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--color-text-muted)' }}>{t('dashboards.life.reliability')}</div>
                    <div className="font-semibold">{pulse?.score?.reliability ?? '—'}</div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--color-text-muted)' }}>{t('dashboards.life.obligations')}</div>
                    <div className="font-semibold">{pulse?.score?.obligations ?? '—'}</div>
                  </div>
                </div>
              </div>
            </div>
          </Card>

          <Card
            title={t('dashboards.life.thisMonth')}
            icon={<Wallet size={16} className="text-fg-orange-muted" />}
          >
            <StatRow label={t('dashboards.life.income')} value={formatMajorExact(summary?.total_income, moneyCurrency, moneyLocale)} />
            <StatRow label={t('dashboards.life.expenses')} value={formatMajorExact(summary?.total_expenses, moneyCurrency, moneyLocale)} />
            <StatRow
              label={t('dashboards.life.net')}
              value={monthlyNet == null ? '—' : formatMajorExact(summary?.net, moneyCurrency, moneyLocale)}
              hint={monthlyNet != null && monthlyNet < 0 ? t('dashboards.life.netNegative') : null}
            />
          </Card>

          <Card
            title={t('dashboards.life.next30')}
            icon={<CalendarClock size={16} className="text-fg-orange-muted" />}
          >
            <StatRow
              label={t('dashboards.life.expectedSpend')}
              value={formatMajorExact(projection?.projected_fixed_expenses, moneyCurrency, moneyLocale)}
            />
            <StatRow
              label={t('dashboards.life.upcomingNeeds')}
              value={count('needs',needs,100)}
            />
            {next30Need && (
              <div className="mt-3 p-3 rounded-lg" style={{ background: 'rgba(249,115,22,0.08)', border: '1px solid rgba(249,115,22,0.2)' }}>
                <div className="text-[11px] uppercase tracking-wide" style={{ color: '#F97316' }}>{t('dashboards.life.nextUp')}</div>
                <div className="text-sm font-semibold mt-0.5">{next30Need.title}</div>
                <div className="text-[11px]" style={{ color: 'var(--color-text-muted)' }}>
                  {next30Need.due_date ? formatDateExact(next30Need.due_date,moneyLocale) : ''}
                  {next30Need.estimated_cost != null ? ` · ${formatMajorExact(next30Need.estimated_cost, moneyCurrency, moneyLocale)}` : ''}
                </div>
              </div>
            )}
          </Card>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card
            title={t('dashboards.life.recentExpenses')}
            icon={<Wallet size={16} className="text-fg-orange-muted" />}
            action={<Link to="/life-dashboard/expenses" className="text-xs font-semibold text-fg-orange-muted underline">{t('lifePages.viewAll')}</Link>}
          >
            {expenses.length === 0 ? (
              <div className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                {failedSections.expenses ? t('dashboards.life.sectionFailed') : (loaded ? t('dashboards.life.noExpenses') : t('common.loading'))}
              </div>
            ) : (
              <ul className="divide-y" style={{ borderColor: 'var(--color-border)' }}>
                {expenses.map((e) => (
                  <li key={e.id} className="py-2 flex items-center justify-between">
                    <div className="min-w-0">
                      <div className="text-sm truncate">{e.description || e.category}</div>
                      <div className="text-[11px]" style={{ color: 'var(--color-text-muted)' }}>
                        {formatDateExact(e.occurred_at,moneyLocale)} · {e.category}
                      </div>
                    </div>
                    <div className={`text-sm font-semibold ${e.type === 'income' ? 'text-fg-green-muted' : 'text-fg-red-muted'}`}>
                      {exactDecimal(e.amount) ? (e.type === 'income' ? '+' : '-') + formatMajorExact(e.amount,moneyCurrency,moneyLocale) : '—'}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card
            title={t('dashboards.life.goals')}
            icon={<Target size={16} className="text-fg-orange-muted" />}
            action={<Link to="/life-dashboard/goals" className="text-xs font-semibold text-fg-orange-muted underline">{t('lifePages.viewAll')}</Link>}
          >
            {goals.length === 0 ? (
              <div className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                {failedSections.goals ? t('dashboards.life.sectionFailed') : (loaded ? t('dashboards.life.noGoals') : t('common.loading'))}
              </div>
            ) : (
              <ul className="flex flex-col gap-3">
                {goals.slice(0, 4).map((g) => {
                  const pct = g.target_value > 0 && g.current_value != null && Number.isFinite(Number(g.current_value)) ? Math.max(0, Math.min(100, Math.round((g.current_value / g.target_value) * 100))) : null;
                  return (
                    <li key={g.id}>
                      <div className="flex justify-between items-baseline">
                        <span className="text-sm font-medium">{g.title}</span>
                        <span className="text-[11px]" style={{ color: 'var(--color-text-muted)' }}>{pct == null ? '—' : `${pct}%`}</span>
                      </div>
                      {pct!=null && <div className="mt-1 h-1.5 rounded-full overflow-hidden" style={{ background: 'rgba(148,163,184,0.15)' }}>
                        <div className="h-full" style={{ width: `${pct}%`, background: '#F97316' }} />
                      </div>}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card
            title={t('dashboards.life.homeTasks')}
            icon={<ListChecks size={16} className="text-fg-orange-muted" />}
            action={<Link to="/life-dashboard/home-tasks" className="text-xs font-semibold text-fg-orange-muted underline">{t('lifePages.viewAll')}</Link>}
          >
            {homeTasks.length === 0 ? (
              <div className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                {failedSections.homeTasks ? t('dashboards.life.sectionFailed') : (loaded ? t('dashboards.life.noHomeTasks') : t('common.loading'))}
              </div>
            ) : (
              <ul className="flex flex-col gap-2">
                {homeTasks.slice(0, 5).map((tk) => (
                  <li key={tk.id} className="text-sm flex items-center justify-between">
                    <span className="truncate pr-2">{tk.title}</span>
                    {tk.due_date && (
                      <span className="text-[11px] whitespace-nowrap" style={{ color: 'var(--color-text-muted)' }}>
                        {formatDateExact(tk.due_date,moneyLocale)}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card
            title={t('dashboards.life.suggestions')}
            icon={<Lightbulb size={16} className="text-fg-orange-muted" />}
          >
            {suggestions.length === 0 ? (
              <div className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                {failedSections.suggestions ? t('dashboards.life.sectionFailed') : (loaded ? t('dashboards.life.noSuggestions') : t('common.loading'))}
              </div>
            ) : (
              <ul className="flex flex-col gap-2">
                {suggestions.slice(0, 5).map((s, i) => (
                  <li key={i} className="text-sm flex items-start gap-2">
                    <ArrowRight size={14} className="mt-0.5 text-fg-orange-muted flex-shrink-0" />
                    <span>{s.title || s.message || s}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <CrossSellPanel
          vehicles={vehicles}
          homes={homes}
          goals={goals}
          expenses={expenses}
          summary={summary}
          loaded={loaded}
          t={t}
        />

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {/* Detail pages now exist, so these tiles link again (they were
              de-linked while the destinations did not exist). */}
          <Link to="/vehicles" className="rounded-lg border p-4 flex items-center gap-3 hover:bg-orange-500/5 transition" style={{ borderColor: 'var(--color-border)' }}>
            <Car size={20} className="text-fg-orange-muted" />
            <div>
              <div className="text-xs" style={{ color: 'var(--color-text-muted)' }}>{t('dashboards.life.garage')}</div>
              <div className="text-lg font-semibold">{count('vehicles',vehicles)}</div>
            </div>
          </Link>
          <Link to="/house" className="rounded-lg border p-4 flex items-center gap-3 hover:bg-orange-500/5 transition" style={{ borderColor: 'var(--color-border)' }}>
            <Home size={20} className="text-fg-orange-muted" />
            <div>
              <div className="text-xs" style={{ color: 'var(--color-text-muted)' }}>{t('dashboards.life.properties')}</div>
              <div className="text-lg font-semibold">{count('homes',homes)}</div>
            </div>
          </Link>
          <div className="rounded-lg border p-4 flex items-center gap-3" style={{ borderColor: 'var(--color-border)' }}>
            <CalendarClock size={20} className="text-fg-orange-muted" />
            <div>
              <div className="text-xs" style={{ color: 'var(--color-text-muted)' }}>{t('dashboards.life.plannedNeeds')}</div>
              <div className="text-lg font-semibold">{count('needs',needs,100)}</div>
            </div>
          </div>
          <Link to="/post-job" className="rounded-lg border p-4 hover:bg-orange-500/5 transition flex items-center gap-3 bg-orange-500/10" style={{ borderColor: 'rgba(249,115,22,0.4)' }}>
            <ArrowRight size={20} className="text-fg-orange-muted" />
            <div>
              <div className="text-xs text-fg-orange">{t('dashboards.life.needHelp')}</div>
              <div className="text-sm font-semibold">{t('dashboards.life.postJob')}</div>
            </div>
          </Link>
        </div></>}
      </main>

      <div className="mx-auto w-full max-w-6xl px-4 pb-6 sm:px-6 lg:px-8">
        <DashboardQuickLinks items={DASHBOARD_QUICK_LINKS.life} />
      </div>

      <Footer />
    </div>
  );
}
