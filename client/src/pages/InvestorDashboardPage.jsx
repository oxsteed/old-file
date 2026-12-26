/**
 * InvestorDashboardPage.jsx
 *
 * Live investor dashboard — platform health KPIs, revenue time-series,
 * franchise pipeline, and supply/demand data sourced from /api/investor/*.
 *
 * Accessible only to users with an investor.reporting grant, admin, or super_admin.
 */

import { useEffect, useState, useCallback, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Users,
  Briefcase,
  DollarSign,
  TrendingUp,
  TrendingDown,
  Activity,
  BarChart2,
  GitBranch,
  Zap,
  RefreshCw,
  Star,
  CheckCircle,
  XCircle,
  Clock,
  ChevronUp,
  ChevronDown,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useAuth';
import useAccessProjection from '../hooks/useAccessProjection';
import PageShell from '../components/PageShell';
import api from '../api/axios';
import InvestorEvidencePanel from '../components/investor/InvestorEvidencePanel';
import EntityReportingSection from '../components/investor/EntityReportingSection';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import { formatAdminMinor, exactAdminInteger } from '../admin/lib/creditAdminAmounts';
import '../styles/InvestorExperience.css';

// ── Helpers ──────────────────────────────────────────────────────────────────
const fmt = n => {const value=exactAdminInteger(n);return value===null?'—':new Intl.NumberFormat().format(value);};
// KPI revenue is explicitly the server's USD slice, not a mixed currency sum.
const fmtK = cents => formatAdminMinor(cents,'USD',(typeof document!=='undefined'&&document.documentElement.lang)||'en');
const pct = v => v==null||!Number.isFinite(Number(v))?'—':`${v}%`;
const delta = (cur, prev) => {
  const a=exactAdminInteger(cur),b=exactAdminInteger(prev);
  if (a===null||b===null||b===0n) return null;
  const result=Number(a-b)/Number(b)*100;
  return Number.isFinite(result)?Math.round(result):null;
};

// ── Sub-components ────────────────────────────────────────────────────────────
function Skeleton({ className = '' }) {
  return <div className={`animate-pulse rounded bg-surf-gray-800 ${className}`} />;
}

function DeltaBadge({ value }) {
  if (value == null) return null;
  const up = value >= 0;
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-medium px-1.5 py-0.5 rounded-full
      ${up ? 'bg-emerald-500/15 text-fg-emerald-muted' : 'bg-red-500/15 text-fg-red-muted'}`}>
      {up ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
      {Math.abs(value)}%
    </span>
  );
}

function KpiCard({ icon: Icon, label, value, sub, deltaPct, loading, accent = 'emerald' }) {
  const colors = {
    emerald: 'text-fg-emerald-muted bg-emerald-500/10 border-line-emerald-500/55',
    orange: 'text-fg-orange-muted  bg-orange-500/10  border-line-orange-500/55',
    blue: 'text-fg-blue-muted    bg-blue-500/10    border-line-blue-500/55',
    purple: 'text-fg-purple-muted  bg-purple-500/10  border-line-purple-500/55',
    rose: 'text-fg-rose-muted    bg-rose-500/10    border-line-rose-500/55',
  };
  const c = colors[accent] ?? colors.emerald;
  return (
    <div className={`investor-panel investor-kpi p-4 flex flex-col gap-2 ${c}`}>
      <div className="flex items-center justify-between">
        <p className="text-xs uppercase tracking-wide opacity-70">{label}</p>
        <Icon size={15} />
      </div>
      {loading
        ? <Skeleton className="h-7 w-24" />
        : <p className="text-2xl font-bold text-fg-white">{value}</p>
      }
      {!loading && (
        <div className="flex items-center gap-2">
          {sub && <p className="text-xs opacity-60">{sub}</p>}
          <DeltaBadge value={deltaPct} />
        </div>
      )}
    </div>
  );
}

// Simple SVG bar chart (no deps)
function MiniBarChart({ data = [], height = 64, emptyLabel }) {
  if (!data.length) return <p className="text-xs text-fg-gray text-center py-4">{emptyLabel}</p>;
  const maxVal = Math.max(...data.map(d => d.value), 1);
  return (
    <svg viewBox={`0 0 ${data.length * 24} ${height}`} className="w-full" preserveAspectRatio="none">
      {data.map((d, i) => {
        const barH = Math.max(2, (d.value / maxVal) * (height - 8));
        return (
          <g key={i}>
            <rect
              x={i * 24 + 2}
              y={height - barH}
              width={20}
              height={barH}
              rx={3}
              fill={d.color ?? '#10b981'}
              opacity={0.85}
            />
          </g>
        );
      })}
    </svg>
  );
}

// Multi-series area chart (SVG, no deps)
function AreaChart({ rows = [], height = 120, noDataLabel, series }) {
  if (!rows.length) return <p className="text-xs text-fg-gray text-center py-4">{noDataLabel}</p>;
  const w = 600; const h = height;
  const maxVal = Math.max(...rows.flatMap(r => series.map(s => Number(r[s.key] ?? 0))), 1);
  const xStep = w / Math.max(rows.length - 1, 1);
  const toY = (v) => h - 8 - ((v / maxVal) * (h - 16));
  const toX = (i) => i * xStep;

  const polyline = (key) =>
    rows.map((r, i) => `${toX(i).toFixed(1)},${toY(Number(r[key] ?? 0)).toFixed(1)}`).join(' ');

  const area = (key, color) => {
    const pts = rows.map((r, i) => [toX(i), toY(Number(r[key] ?? 0))]);
    const d = `M${pts[0][0]},${pts[0][1]} ` +
      pts.slice(1).map(p => `L${p[0]},${p[1]}`).join(' ') +
      ` L${pts[pts.length - 1][0]},${h} L${pts[0][0]},${h} Z`;
    return <path key={key} d={d} fill={color} fillOpacity={0.12} stroke={color} strokeWidth={1.5} />;
  };

  return (
    <div>
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full" preserveAspectRatio="none">
        {/* grid */}
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line key={f} x1={0} x2={w} y1={toY(maxVal * f)} y2={toY(maxVal * f)}
            stroke="#374151" strokeWidth={0.5} strokeDasharray="4 4" />
        ))}
        {series.map(s => area(s.key, s.color))}
        {series.map(s => (
          <polyline key={s.key} points={polyline(s.key)}
            fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" />
        ))}
      </svg>
      <div className="flex flex-wrap gap-4 mt-1">
        {series.map(s => (
          <span key={s.key} className="flex items-center gap-1 text-xs text-fg-gray-muted">
            <span className="inline-block w-2 h-2 rounded-full" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}

// Pipeline stage row. The statuses are the franchise_applications
// status values the franchise pipeline endpoint groups by (see
// APPLICATION_STATUSES in server/controllers/franchiseController.js);
// every one has a localized label. A status outside that set renders
// the generic localized "other stage" label, never the raw slug
// (D-2098).
function PipelineRow({ status, count, total, labels }) {
  const cfg = {
    inquiry: { color: 'bg-yellow-500', icon: Clock },
    screening: { color: 'bg-blue-500', icon: Activity },
    application_review: { color: 'bg-sky-500', icon: Activity },
    diligence: { color: 'bg-amber-500', icon: Briefcase },
    agreement_pending: { color: 'bg-orange-500', icon: Clock },
    approved: { color: 'bg-emerald-500', icon: CheckCircle },
    launched: { color: 'bg-purple-500', icon: Zap },
    rejected: { color: 'bg-red-500', icon: XCircle },
    archived: { color: 'bg-gray-500', icon: GitBranch },
  };
  const known = Object.prototype.hasOwnProperty.call(cfg, status);
  const c = known ? cfg[status] : { color: 'bg-surf-gray-600', icon: GitBranch };
  const Icon = c.icon;
  const barW = total > 0 ? Math.round((count / total) * 100) : 0;
  const label = (known && labels[status]) || labels.unknown;

  return (
    <div className="flex items-center gap-3">
      <Icon size={14} className="text-fg-gray-muted shrink-0" />
      <p className="text-sm leading-tight text-fg-gray w-32 shrink-0">{label}</p>
      <div className="flex-1 h-1.5 rounded-full bg-surf-gray-800">
        <div className={`h-full rounded-full ${c.color}`} style={{ width: `${barW}%` }} />
      </div>
      <p className="text-sm font-semibold text-fg-white w-6 text-right">{count}</p>
    </div>
  );
}

// ── Slice 5h, 736 (D-779): missing scope recovery ─────────────────────────
// A withheld dataset is a missing scope, not missing data. Name the
// dataset and the recovery (re-apply from Settings) instead of the bare
// "No data" the dashboard rendered before.
function DatasetRecoveryNote({ dataset }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-xl border border-line-amber-500/65 bg-amber-500/10 p-3">
      <p className="text-xs text-fg-gray leading-relaxed">
        {t('investorDashboard.datasetRecovery.copy', { dataset: t(`investorDashboard.entityReporting.datasets.labels.${dataset}`) })}
      </p>
      <Link to="/settings/applications" className="mt-1 inline-block text-xs font-semibold text-fg-orange-muted hover:text-fg-orange">
        {t('investorDashboard.datasetRecovery.action')}
      </Link>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────
export default function InvestorDashboardPage(){
  const {user}=useAuth();
  return <InvestorReportingWorkspace key={JSON.stringify([user?.id,user?.role,currentAuthEpoch()])}/>;
}
function InvestorReportingWorkspace() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const accessProjection = useAccessProjection(user);

  const [period, setPeriod] = useState('30d');
  const [kpis, setKpis] = useState(null);
  const [kpiScope, setKpiScope] = useState(null);
  // G14 (D-1928/D-1929): the freshness stamp for the KPI read — when
  // the figures were computed and which sources were unavailable, so a
  // partial read warns instead of showing fail-open zeros as real values.
  const [kpiFreshness, setKpiFreshness] = useState(null);
  const [chart, setChart] = useState([]);
  const [franchise, setFranchise] = useState(null);
  const [supDem, setSupDem] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  // Slice 5h, 736 (D-779): the recovery panel needs the failure code and
  // dataset, not just the message — a missing dataset or audience is
  // recoverable by re-applying, while any other load failure stays a
  // plain error.
  const [errorCode, setErrorCode] = useState(null);
  const [errorDataset, setErrorDataset] = useState(null);
  const [datasetErrors,setDatasetErrors]=useState({});
  const [datasetFreshness,setDatasetFreshness]=useState({});
  const [loadedScope,setLoadedScope]=useState(null);
  const generation=useRef(0);

  const legacyInvestor = ['admin', 'super_admin'].includes(user?.role);
  const projectedAccess = accessProjection?.access || accessProjection;
  const hasInvestorAccess = legacyInvestor || (accessProjection?.status==='ready' && projectedAccess?.personal?.includes('investor.reporting'));
  // Slice 5g, 731: reporting-only mode. A viewer with investor.reporting
  // but no investor.participate sees the reports without any way to commit;
  // the banner names that mode instead of leaving it implicit. Admins are
  // not reporting-only: they hold the full surface.
  const canParticipate = (projectedAccess?.personal || []).includes('investor.participate');
  const reportingOnly = hasInvestorAccess && !legacyInvestor && !canParticipate;
  const projectionSettled = Boolean(accessProjection?.status)
    && !['loading', 'refreshing'].includes(accessProjection.status);
  const audienceDatasets = projectedAccess?.investorAudience?.datasets || null;
  const audienceDatasetKey = audienceDatasets ? audienceDatasets.join('|') : null;
  const readScope=JSON.stringify([user?.id,currentAuthEpoch(),period,audienceDatasetKey,projectedAccess?.investorAudience,hasInvestorAccess]);
  const currentScope=useRef(readScope);currentScope.current=readScope;
  const datasetAllowed = useCallback((dataset) => (
    audienceDatasetKey == null
    || audienceDatasetKey.split('|').includes(dataset)
    || audienceDatasetKey.split('|').includes('all')
  ), [audienceDatasetKey]);

  // Customer-class accounts use the approved projection; they do not need a
  // legacy mode switch to reach the same reporting workspace.
  // G14-B7 (D-849): a user with no reporting grant at all used to be
  // bounced silently to /dashboard with no copy and no way forward.
  // The redirect now goes to the access-application page, which lists
  // the capabilities they can apply for (including investor.reporting)
  // and their grant history with reasons — the page itself is the
  // explanation and the next step.
  useEffect(() => {
    if (!user || !projectionSettled) return;
    if (!legacyInvestor && !hasInvestorAccess) {
      navigate('/settings/applications', { replace: true });
    }
  }, [user, legacyInvestor, projectionSettled, hasInvestorAccess, navigate]);

  const load = useCallback(async (p = period) => {
    if(!hasInvestorAccess)return;
    const mine=++generation.current,epoch=currentAuthEpoch(),scope=readScope;
    const current=()=>generation.current===mine&&currentScope.current===scope&&isCurrentAuthEpoch(epoch);
    setLoading(true); setLoadedScope(null);
    setError(null); setErrorCode(null); setErrorDataset(null);setDatasetErrors({});setDatasetFreshness({});
    setKpis(null);setKpiScope(null);setKpiFreshness(null);setChart([]);setFranchise(null);setSupDem(null);
    const requests = [
      api.get('/investor/kpis',{params:{period:p}}).then(r=>r.data),
      datasetAllowed('revenue')?api.get('/investor/revenue-chart',{params:{period:p,currency:'USD'}}).then(r=>r.data):Promise.resolve(null),
      datasetAllowed('franchise')?api.get('/investor/franchise').then(r=>r.data):Promise.resolve(null),
      datasetAllowed('supply_demand')?api.get('/investor/supply-demand').then(r=>r.data):Promise.resolve(null)
    ];
    const results=await Promise.allSettled(requests);
    if(!current())return;
    const names=['kpis','revenue','franchise','supply_demand'];
    const valid=[r=>r?.kpis&&typeof r.kpis==='object'&&!r.error,r=>r===null||Array.isArray(r.chart),r=>r===null||Array.isArray(r.pipeline),r=>r===null||Array.isArray(r.weekly)&&Array.isArray(r.categories)];
    const failures={};let primary=null;
    results.forEach((r,i)=>{
      if(r.status==='rejected'||!valid[i](r.value)){failures[names[i]]=true;primary??=r.reason||new Error('Invalid dataset');}
    });
    const k=results[0].value;
    if(!failures.kpis){setKpis(k.kpis);setKpiScope(k.scope ?? null);setKpiFreshness(k.freshness ?? null);}
    if(!failures.revenue)setChart(results[1].value?.chart ?? []);
    if(!failures.franchise)setFranchise(results[2].value);
    if(!failures.supply_demand)setSupDem(results[3].value);
    if(primary){setError(t('investorDashboard.error.loadFailed'));setErrorCode(primary.response?.data?.code||null);setErrorDataset(primary.response?.data?.dataset||null);}
    setDatasetErrors(failures);setDatasetFreshness(Object.fromEntries(names.slice(1).map((name,i)=>[name, results[i+1].value?.freshness||null])));setLoadedScope(scope);setLoading(false);
  }, [datasetAllowed, period, t, hasInvestorAccess, readScope]);

  useEffect(() => {
    if (hasInvestorAccess) load(period);
    return ()=>{++generation.current;};
  }, [period, load, hasInvestorAccess]);
  const displayLoading=loading||loadedScope!==readScope;
  const sourceUnreported=(dataset,source)=>datasetFreshness[dataset]?.state==='partial' && (datasetFreshness[dataset]?.unavailableSources||[]).includes(source);
  const emptyLabel=dataset=>datasetFreshness[dataset]?.state==='current'?t('investorDashboard.noData'):t('investorDashboard.freshness.recordsUnverified');
  const datasetNote=dataset=>datasetFreshness[dataset]?.state==='partial'?<p role="status" className="investor-note">{t('investorDashboard.freshness.partialCopy',{sources:(datasetFreshness[dataset]?.unavailableSources||[]).map(source=>t('investorDashboard.freshness.sources.'+source)).join(', ')})}</p>:null;
  const dataCurrent=hasInvestorAccess&&loadedScope===readScope&&!loading;

  const periods = [
    { key: '7d', label: t('investorDashboard.periods.sevenDays') },
    { key: '30d', label: t('investorDashboard.periods.thirtyDays') },
    { key: '90d', label: t('investorDashboard.periods.ninetyDays') },
    { key: '1y', label: t('investorDashboard.periods.oneYear') },
  ];

  const chartSeries = [
    { key: 'job_fee_cents', color: '#f97316', label: t('investorDashboard.charts.series.jobFees') },
    { key: 'subscription_cents', color: '#818cf8', label: t('investorDashboard.charts.series.subscriptions') },
  ];

  const pipelineLabels = {
    inquiry: t('investorDashboard.pipelineStatuses.inquiry'),
    screening: t('investorDashboard.pipelineStatuses.screening'),
    application_review: t('investorDashboard.pipelineStatuses.application_review'),
    diligence: t('investorDashboard.pipelineStatuses.diligence'),
    agreement_pending: t('investorDashboard.pipelineStatuses.agreement_pending'),
    approved: t('investorDashboard.pipelineStatuses.approved'),
    launched: t('investorDashboard.pipelineStatuses.launched'),
    rejected: t('investorDashboard.pipelineStatuses.rejected'),
    archived: t('investorDashboard.pipelineStatuses.archived'),
    unknown: t('investorDashboard.pipelineStatuses.unknown'),
  };

  // Supply/demand weekly bar data
  const weeklyBars = (supDem?.weekly ?? []).map((w) => ({
    value: Number(w.jobs_posted ?? 0),
    color: '#f97316',
  }));

  const unavailable=new Set(kpiFreshness?.unavailableSources||[]);
  const k = dataCurrent && kpis && kpiFreshness?.state ? {...kpis} : {};
  const groups={users:['new_users_cur','new_users_prev','total_users','verified_users','total_customers','total_helpers'],
    helper_profiles:['avg_helper_rating','verified_helpers'],jobs:['new_jobs_cur','new_jobs_prev','completion_rate','completion_rate_all_time'],
    platform_ledger:['revenue_cur_cents','revenue_prev_cents','revenue_mtd_cents','sub_revenue_cur_cents','refunds_cur_cents'],
    subscriptions:['active_subscriptions'],payouts:['pending_payouts_cents']};
  for(const [source,keys] of Object.entries(groups))if(unavailable.has(source))keys.forEach(key=>delete k[key]);
  const revDelta = delta(k.revenue_cur_cents, k.revenue_prev_cents);
  const userDelta = delta(k.new_users_cur, k.new_users_prev);
  const jobDelta = delta(k.new_jobs_cur, k.new_jobs_prev);

  return (
    <PageShell>
      <div className="investor-experience investor-workspace investor-reporting px-4 py-8 md:px-8">
        <div className="max-w-7xl mx-auto space-y-6">

          {/* ── Header ─────────────────────────────────────────────── */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <p className="investor-eyebrow">{t('investorDashboard.header.mode')}</p>
              <h1 className="text-2xl font-bold mt-0.5">{t('investorDashboard.header.title')}</h1>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {/* Period selector */}
              <div className="investor-periods flex text-sm">
                {periods.map((p) => (
                  <button
                    key={p.key} aria-pressed={period===p.key}
                    onClick={() => setPeriod(p.key)}
                    className={`px-3 py-1.5 transition-colors ${
                      period === p.key
                        ? 'investor-period-active font-semibold'
                        : 'text-fg-gray-muted hover:text-fg-white'
                    }`} data-track="ui.183b878c73.1"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <button
                onClick={() => load(period)} disabled={!hasInvestorAccess || displayLoading} aria-label={t('investorDashboard.actions.refresh')}
                className="p-2 rounded-xl bg-surf-gray-900 border border-line-gray-800 text-fg-gray-muted hover:text-fg-white"
                title={t('investorDashboard.actions.refresh')} data-track="ui.183b878c73.2"
              >
                <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
              </button>
            </div>
          </div>

          {/* Slice 5h, 736 (D-779): a missing scope is recoverable — name
              what is missing and where to re-apply, instead of the bare
              server message. Any other load failure stays a plain error. */}
          {dataCurrent && error && (errorCode === 'investor_audience_required' || errorCode === 'access_required' || errorCode === 'investor_dataset_not_granted') ? (
            <div className="rounded-2xl border border-line-amber-500/75 bg-amber-500/10 p-4">
              <p className="text-sm font-semibold text-fg-white">{t('investorDashboard.scopeRecovery.title')}</p>
              <p className="mt-1 text-sm text-fg-gray leading-relaxed">
                {errorDataset
                  ? t('investorDashboard.scopeRecovery.copyDataset', { dataset: t(`investorDashboard.entityReporting.datasets.labels.${errorDataset}`) })
                  : t('investorDashboard.scopeRecovery.copy')}
              </p>
              <Link to="/settings/applications" className="mt-2 inline-block text-sm font-semibold text-fg-orange-muted hover:text-fg-orange">
                {t('investorDashboard.scopeRecovery.action')}
              </Link>
            </div>
          ) : dataCurrent && error ? (
            <div className="rounded-xl bg-red-500/10 border border-line-red-500/55 text-fg-red-muted text-sm p-3">
              {error}
            </div>
          ) : null}

          {/* Slice 5g, 731: reporting-only mode copy. */}
          {reportingOnly && (
            <div className="rounded-2xl border border-line-amber-500/75 bg-amber-500/10 p-4">
              <p className="text-sm font-semibold text-fg-white">{t('investorDashboard.reportingOnly.title')}</p>
              <p className="mt-1 text-sm text-fg-gray leading-relaxed">{t('investorDashboard.reportingOnly.copy')}</p>
              <Link to="/invest" className="mt-2 inline-block text-sm font-semibold text-fg-orange-muted hover:text-fg-orange">
                {t('investorDashboard.reportingOnly.action')}
              </Link>
            </div>
          )}

          {/* G-45: KPIs are platform totals, not position reporting. */}
          {dataCurrent && kpiScope?.type === 'platform_wide' && (
            <p className="text-xs text-fg-gray-muted">{t('investorDashboard.scope.platformWide')}</p>
          )}

          {/* G-45 (D-1320): position-scoped KPIs. Jobs, revenue, GMV,
              take rate, subscriptions and payouts are scoped to the
              caller's positions; user and helper totals stay
              platform-wide and are labeled as such. */}
          {dataCurrent && kpiScope?.type === 'position' && (
            <>
              <p className="text-xs text-fg-gray-muted">{t('investorDashboard.scope.position', { count: kpiScope.entityIds?.length ?? 0 })}</p>
              <p className="text-xs text-fg-gray-muted">{t('investorDashboard.scope.positionPlatformWide')}</p>
            </>
          )}

          {/* G14 (D-1928/D-1929): dataset freshness for the KPI read.
              A current read names when the figures were computed; a
              partial read names the sources that could not be loaded, so
              a zero below is never mistaken for a real value. */}
          {dataCurrent && kpiFreshness?.state === 'current' && kpiFreshness.computedAt && Number.isFinite(Date.parse(kpiFreshness.computedAt)) && (
            <p className="text-xs text-fg-gray-muted">{t('investorDashboard.freshness.current', { date: new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(kpiFreshness.computedAt)) })}</p>
          )}
          {dataCurrent && kpiFreshness?.state === 'partial' && (
            <div className="rounded-2xl border border-line-amber-500/75 bg-amber-500/10 p-4">
              <p className="text-sm font-semibold text-fg-white">{t('investorDashboard.freshness.partialTitle')}</p>
              <p className="mt-1 text-sm text-fg-gray leading-relaxed">
                {t('investorDashboard.freshness.partialCopy', { sources: (kpiFreshness.unavailableSources ?? []).map((source) => t(`investorDashboard.freshness.sources.${source}`)).join(', ') })}
              </p>
            </div>
          )}

          {/* ── KPI grid ───────────────────────────────────────────── */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <KpiCard icon={DollarSign} label={t('investorDashboard.kpis.revenuePeriod')} loading={displayLoading}
              value={fmtK(k.revenue_cur_cents)}
              sub={t('investorDashboard.kpis.mtd', { value: fmtK(k.revenue_mtd_cents) })}
              deltaPct={revDelta} accent="emerald" />
            <KpiCard icon={Users} label={t('investorDashboard.kpis.newUsers')} loading={displayLoading}
              value={fmt(k.new_users_cur)}
              sub={t('investorDashboard.kpis.totalUsers', { value: fmt(k.total_users) })}
              deltaPct={userDelta} accent="blue" />
            <KpiCard icon={Briefcase} label={t('investorDashboard.kpis.newJobs')} loading={displayLoading}
              value={fmt(k.new_jobs_cur)}
              sub={t('investorDashboard.kpis.completionRates', { period: pct(k.completion_rate), allTime: pct(k.completion_rate_all_time) })}
              deltaPct={jobDelta} accent="orange" />
            <KpiCard icon={Activity} label={t('investorDashboard.kpis.activeSubscriptions')} loading={displayLoading}
              value={fmt(k.active_subscriptions)}
              sub={t('investorDashboard.kpis.subscriptionRevenue', { value: fmtK(k.sub_revenue_cur_cents) })}
              accent="purple" />
            <KpiCard icon={Star} label={t('investorDashboard.kpis.avgHelperRating')} loading={displayLoading}
              value={k.avg_helper_rating!=null&&Number.isFinite(Number(k.avg_helper_rating)) ? Number(k.avg_helper_rating).toFixed(2) : '—'}
              sub={t('investorDashboard.kpis.verifiedHelpers', { value: fmt(k.verified_helpers) })}
              accent="orange" />
            <KpiCard icon={TrendingDown} label={t('investorDashboard.kpis.refunds')} loading={displayLoading}
              value={fmtK(k.refunds_cur_cents)}
              sub={t('investorDashboard.kpis.pendingPayouts', { value: fmtK(k.pending_payouts_cents) })}
              accent="rose" />
          </div>

          {hasInvestorAccess && datasetAllowed('evidence') && <InvestorEvidencePanel key={readScope} period={period} />}

          {/* ── Revenue chart + franchise pipeline ─────────────────── */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">

            {/* Revenue chart */}
            <div className="lg:col-span-2 investor-panel p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-semibold text-sm text-fg-gray-strong">{t('investorDashboard.charts.revenueBySource')}</h2>
                <BarChart2 size={15} className="text-fg-gray-muted" />
              </div>
              {displayLoading
                ? <Skeleton className="h-28 w-full" />
                : !datasetAllowed('revenue')
                  ? <DatasetRecoveryNote dataset="revenue" />
                  : datasetErrors.revenue ? <p role="alert" className="investor-error">{t('investorDashboard.error.loadFailed')}</p>
                : (
                  <>{datasetNote('revenue')}<AreaChart
                    rows={sourceUnreported('revenue','platform_ledger')?[]:chart}
                    height={110}
                    noDataLabel={emptyLabel('revenue')}
                    series={chartSeries}
                  /></>
                )
              }
            </div>

            {/* Franchise pipeline */}
            <div className="investor-panel p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-semibold text-sm text-fg-gray-strong">{t('investorDashboard.pipeline.title')}</h2>
                <GitBranch size={15} className="text-fg-gray-muted" />
              </div>
              {/* G-45: franchise pipeline is scoped to the investor's positions. */}
              {dataCurrent && franchise?.scope?.type === 'position' && (
                <p className="text-xs text-fg-gray-muted mb-3">
                  {t('investorDashboard.scope.position', { count: franchise.scope.entityIds?.length ?? 0 })}
                </p>
              )}
              {dataCurrent && franchise?.scope?.type === 'platform_wide' && (
                <p className="text-xs text-fg-gray-muted mb-3">{t('investorDashboard.scope.platformWide')}</p>
              )}
              {displayLoading
                ? <div className="space-y-3">{[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-4" />)}</div>
                : !datasetAllowed('franchise')
                  ? <DatasetRecoveryNote dataset="franchise" />
                  : datasetErrors.franchise ? <p role="alert" className="investor-error">{t('investorDashboard.error.loadFailed')}</p>
                : sourceUnreported('franchise','franchise_applications') ? datasetNote('franchise') : franchise?.pipeline?.length
                  ? (
                    <div className="space-y-3">
                      {franchise.pipeline.map(row => (
                        <PipelineRow
                          key={row.status}
                          status={row.status}
                          count={Number(row.count)}
                          total={franchise.total}
                          labels={pipelineLabels}
                        />
                      ))}
                      <p className="text-xs text-fg-gray-muted pt-1">
                        {t('investorDashboard.pipeline.total', { count: fmt(franchise.total) })}
                      </p>
                    </div>
                  )
                  : <p className="text-xs text-fg-gray">{datasetFreshness.franchise?.state==='current'?t('investorDashboard.pipeline.empty'):emptyLabel('franchise')}</p>
              }
            </div>
          </div>

          {/* ── Supply / demand + user breakdown ───────────────────── */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">

            {/* Weekly job trend */}
            <div className="investor-panel p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-semibold text-sm text-fg-gray-strong">{t('investorDashboard.trends.weekly')}</h2>
                <TrendingUp size={15} className="text-fg-gray-muted" />
              </div>
              {displayLoading
                ? <Skeleton className="h-16 w-full" />
                : !datasetAllowed('supply_demand')
                  ? <DatasetRecoveryNote dataset="supply_demand" />
                  : datasetErrors.supply_demand ? <p role="alert" className="investor-error">{t('investorDashboard.error.loadFailed')}</p>
                : <>{datasetNote('supply_demand')}<MiniBarChart data={sourceUnreported('supply_demand','jobs')?[]:weeklyBars} height={64} emptyLabel={emptyLabel('supply_demand')} /></>
              }
              {dataCurrent && !datasetErrors.supply_demand && datasetAllowed('supply_demand') && (
                <div className="mt-2 flex items-center justify-between text-xs text-fg-gray-muted">
                  <span>{t('investorDashboard.trends.helpersAvailableNow', { count: fmt(sourceUnreported('supply_demand','helper_profiles')?null:supDem?.helpers_available) })}</span>
                  <span>{t('investorDashboard.trends.listed', { count: fmt(sourceUnreported('supply_demand','helper_profiles')?null:supDem?.helpers_listed) })}</span>
                </div>
              )}
            </div>

            {/* Top categories */}
            <div className="lg:col-span-2 investor-panel p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-semibold text-sm text-fg-gray-strong">{t('investorDashboard.charts.topCategories')}</h2>
                <Zap size={15} className="text-fg-gray-muted" />
              </div>
              {displayLoading
                ? <div className="space-y-2">{[1, 2, 3].map(i => <Skeleton key={i} className="h-4" />)}</div>
                : !datasetAllowed('supply_demand')
                  ? <DatasetRecoveryNote dataset="supply_demand" />
                  : datasetErrors.supply_demand ? <p role="alert" className="investor-error">{t('investorDashboard.error.loadFailed')}</p>
                : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-xs text-fg-gray-muted border-b border-line-gray-800">
                          <th className="text-start pb-2 font-normal">{t('investorDashboard.charts.table.category')}</th>
                          <th className="text-end pb-2 font-normal">{t('investorDashboard.charts.table.jobs')}</th>
                          <th className="text-end pb-2 font-normal">{t('investorDashboard.charts.table.completed')}</th>
                          <th className="text-end pb-2 font-normal">{t('investorDashboard.charts.table.avgBids')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(sourceUnreported('supply_demand','jobs')?[]:(supDem?.categories ?? [])).slice(0, 8).map(cat => (
                          <tr key={cat.category} className="border-b border-line-gray-800/72">
                            <td className="py-1.5 text-fg-gray-strong">{cat.category}</td>
                            <td className="py-1.5 text-end text-fg-gray">{fmt(cat.total)}</td>
                            <td className="py-1.5 text-end text-fg-emerald-muted">{fmt(cat.completed)}</td>
                            <td className="py-1.5 text-end text-fg-gray-muted">{cat.avg_bids ?? '—'}</td>
                          </tr>
                        ))}
                        {(sourceUnreported('supply_demand','jobs')||!supDem?.categories?.length) && (
                          <tr>
                            <td colSpan={4} className="py-4 text-center text-xs text-fg-gray">{datasetFreshness.supply_demand?.state==='current'?t('investorDashboard.charts.noCategoryData'):emptyLabel('supply_demand')}</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )
              }
            </div>
          </div>

          {/* ── User health summary ─────────────────────────────────── */}
          <div className="investor-panel p-5">
            <h2 className="font-semibold text-sm text-fg-gray-strong mb-4">{t('investorDashboard.users.title')}</h2>
            {displayLoading
              ? <div className="grid grid-cols-2 md:grid-cols-4 gap-3">{[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-12" />)}</div>
              : (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center">
                  {[
                    { label: t('investorDashboard.users.totalUsers'), value: fmt(k.total_users) },
                    { label: t('investorDashboard.users.customers'), value: fmt(k.total_customers) },
                    { label: t('investorDashboard.users.helpers'), value: fmt(k.total_helpers) },
                    { label: t('investorDashboard.users.verifiedUsers'), value: fmt(k.verified_users) },
                  ].map(item => (
                    <div key={item.label} className="rounded-xl bg-surf-gray-800/50 p-3">
                      <p className="text-xs text-fg-gray-muted mb-0.5">{item.label}</p>
                      <p className="text-lg font-bold text-fg-white">{item.value}</p>
                    </div>
                  ))}
                </div>
              )
            }
          </div>

          {/* ── Slice 5f, 726: entity reporting (entity summary) ───── */}
          {hasInvestorAccess && <EntityReportingSection key={readScope} />}

        </div>
      </div>
    </PageShell>
  );
}
