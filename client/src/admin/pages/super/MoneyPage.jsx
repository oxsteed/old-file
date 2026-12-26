import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Briefcase,
  Building2,
  CheckCircle2,
  DollarSign,
  Globe,
  Layers,
  Loader2,
  RefreshCw,
  Shield,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import adminApi from '../../../lib/adminApi';
import { useTranslation } from 'react-i18next';
import GovernedKpiPanel from '../../components/GovernedKpiPanel';
import { useAuth } from '../../../hooks/useAuth';
import {formatAdminMinor,formatReportedInteger,exactAdminInteger} from '../../lib/creditAdminAmounts';
import '../../../styles/CreditAdminExperience.css';

const PERIOD_OPTIONS = ['7d', '30d', '90d', '1y'];

const CATEGORY_META = {
  direct_revenue: {
    titleKey: 'superMoney.catDirectTitle',
    descriptionKey: 'superMoney.catDirectDesc',
    tone: 'border-line-emerald-500/65 bg-emerald-500/8',
    icon: DollarSign,
  },
  volume_signal: {
    titleKey: 'superMoney.catVolumeTitle',
    descriptionKey: 'superMoney.catVolumeDesc',
    tone: 'border-line-sky-500/65 bg-sky-500/8',
    icon: TrendingUp,
  },
  partner_flow: {
    titleKey: 'superMoney.catPartnerTitle',
    descriptionKey: 'superMoney.catPartnerDesc',
    tone: 'border-line-amber-500/65 bg-amber-500/8',
    icon: Briefcase,
  },
  configured_program: {
    titleKey: 'superMoney.catConfiguredTitle',
    descriptionKey: 'superMoney.catConfiguredDesc',
    tone: 'border-line-fuchsia-500/65 bg-fuchsia-500/8',
    icon: Building2,
  },
};

const STATUS_META = {
  live_revenue: {
    labelKey: 'superMoney.statusLive',
    className: 'border-line-emerald-500/65 bg-emerald-500/12 text-fg-emerald',
  },
  volume_only: {
    labelKey: 'superMoney.statusVolume',
    className: 'border-line-sky-500/65 bg-sky-500/12 text-fg-sky',
  },
  partner_payout_flow: {
    labelKey: 'superMoney.statusPartner',
    className: 'border-line-amber-500/65 bg-amber-500/12 text-fg-amber',
  },
  configured_program_economics: {
    labelKey: 'superMoney.statusConfigured',
    className: 'border-line-fuchsia-500/65 bg-fuchsia-500/12 text-fg-fuchsia',
  },
};

function formatPercent(value) {
  if(typeof value!=='number'||!Number.isFinite(value))return '—';
  return `${value >= 0 ? '+' : '-'}${Math.abs(value).toFixed(1)}%`;
}
function SummaryCard({ icon: Icon, label, value, hint, tone = 'text-fg-white', trend = null }) {
  return (
    <div className="ca-card">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-fg-gray-muted">{label}</p>
          <p className={`mt-3 text-3xl font-semibold ${tone}`}>{value}</p>
        </div>
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-gray-200 dark:border-gray-800 bg-white/75 dark:bg-gray-900/75">
          <Icon className="h-5 w-5 text-gray-700 dark:text-gray-300" />
        </div>
      </div>
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm leading-6 text-fg-gray dark:text-gray-400">{hint}</p>
        {trend!=null&&Number.isFinite(trend) ? (
          <div className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold ${
            trend >= 0
              ? 'border-line-emerald-500/65 bg-emerald-500/10 text-fg-emerald'
              : 'border-line-red-500/65 bg-red-500/10 text-fg-red'
          }`}>
            {trend >= 0 ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
            {formatPercent(trend)}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ChannelCard({ channel }) {
  const {t,i18n}=useTranslation();
  const statusMeta = STATUS_META[channel.trackingStatus] || {labelKey:'superMoney.metricUnknown',className:'ca-muted'};
  const formatMoneyFromCents=value=>formatAdminMinor(value,'USD',i18n.language);
  const formatCompactNumber=value=>formatReportedInteger(value,i18n.language);

  return (
    <article className="ca-card">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] ${statusMeta.className}`}>
              {t(statusMeta.labelKey)}
            </span>
            {!!channel.count && (
              <span className="rounded-full border border-gray-300 dark:border-gray-700 bg-white/70 dark:bg-gray-900/70 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-gray dark:text-gray-400">
                {t('superMoney.trackedCount', { count: formatCompactNumber(channel.count) })}
              </span>
            )}
          </div>
          <h3 className="text-lg font-semibold text-gray-900 dark:text-white">{channel.label}</h3>
          <p className="mt-2 text-sm leading-6 text-fg-gray dark:text-gray-400">{channel.note}</p>
        </div>
        <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white/75 dark:bg-gray-900/75 px-3 py-2 text-right">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('superMoney.colPeriod')}</p>
          <p className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{formatMoneyFromCents(channel.periodCents)}</p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white/55 dark:bg-gray-900/55 p-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('superMoney.colLifetime')}</p>
          <p className="mt-2 text-lg font-semibold text-gray-900 dark:text-white">{formatMoneyFromCents(channel.lifetimeCents)}</p>
        </div>
        <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white/55 dark:bg-gray-900/55 p-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('superMoney.colPipeline')}</p>
          <p className="mt-2 text-lg font-semibold text-fg-amber">{formatMoneyFromCents(channel.pendingCents)}</p>
        </div>
        <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white/55 dark:bg-gray-900/55 p-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('superMoney.colRefunds')}</p>
          <p className="mt-2 text-lg font-semibold text-fg-red">{formatMoneyFromCents(channel.refundsCents)}</p>
        </div>
      </div>

      {Array.isArray(channel.byCurrency)&&channel.byCurrency.length>0&&<div className="ca-money-breakdown"><h4 className="ca-section-heading">{t('superMoney.perCurrency')}</h4>{channel.byCurrency.map(row=><div key={row.currency} className="ca-card"><strong dir="auto">{row.currency||'—'}</strong><dl><div><dt>{t('superMoney.colLifetime')}</dt><dd>{formatReportedInteger(row.signedInitialFeesCents,i18n.language)} {t('superMoney.reportedMinorUnits')}</dd></div><div><dt>{t('superMoney.colPipeline')}</dt><dd>{formatReportedInteger(row.pendingInitialFeesCents,i18n.language)} {t('superMoney.reportedMinorUnits')}</dd></div><div><dt>{t('superMoney.trackedCount',{count:formatReportedInteger(row.signedAgreements,i18n.language)})}</dt><dd/></div></dl></div>)}</div>}
      <div className="mt-4 flex flex-wrap gap-2">
        {(channel.sources || []).map((source) => (
          <span
            key={source}
            className="rounded-full border border-gray-300 dark:border-gray-700 bg-black/20 px-2.5 py-1 text-[11px] font-medium uppercase tracking-[0.16em] text-fg-gray dark:text-gray-400"
          >
            {source.replace(/_/g, ' ')}
          </span>
        ))}
      </div>
    </article>
  );
}

function ControlCard({ title, value, hint, icon: Icon }) {
  return (
    <div className="ca-card p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-sm font-semibold text-gray-900 dark:text-white">{title}</p>
        <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-gray-200 dark:border-gray-800 bg-white/75 dark:bg-gray-900/75">
          <Icon className="h-4 w-4 text-fg-gray dark:text-gray-400" />
        </div>
      </div>
      <p className="text-2xl font-semibold text-gray-900 dark:text-white">{value}</p>
      <p className="mt-2 text-xs leading-5 text-fg-gray-muted">{hint}</p>
    </div>
  );
}

export default function MoneyPage(){const {user}=useAuth();return <MoneyWorkspace key={JSON.stringify([user?.id,user?.role])}/>;}
function MoneyWorkspace() {
  const {t,i18n}=useTranslation();
  const formatMoneyFromCents=value=>formatAdminMinor(value,'USD',i18n.language);
  const formatCompactNumber=value=>formatReportedInteger(value,i18n.language);
  const [period, setPeriod] = useState('30d');
  const [reloadNonce, setReloadNonce] = useState(0);
  const [loaded, setPayload] = useState(null);
  const scope=JSON.stringify([period,reloadNonce]);
  const payload=loaded?.scope===scope?loaded.payload:null;
  const [isLoading, setLoading] = useState(true);
  const loading=isLoading||loaded?.scope!==scope;
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;

    const fetchData = async () => {
      setLoading(true);
      setError('');
      setPayload({scope:JSON.stringify([period,reloadNonce]),payload:null});
      try {
        const { data } = await adminApi.get('/admin/super/money', { params: { period } });
        if (!active) return;
        if(!data||data.period!==period||!data.summary||!Array.isArray(data.channels)||!Array.isArray(data.recentMovements))throw Error('Unavailable money overview');
        setPayload({scope:JSON.stringify([period,reloadNonce]),payload:data});
      } catch (err) {
        if (!active) return;
        setError(t('superMoney.errorLoad'));
      } finally {
        if (active) setLoading(false);
      }
    };

    fetchData();
    return () => {
      active = false;
    };
  }, [period, reloadNonce]);

  const groupedChannels = useMemo(() => {
    const grouped = {
      direct_revenue: [],
      volume_signal: [],
      partner_flow: [],
      configured_program: [],
    };

    (payload?.channels || []).forEach((channel) => {
      if (!grouped[channel.category]) grouped[channel.category] = [];
      grouped[channel.category].push(channel);
    });

    return grouped;
  }, [payload]);

  const feeSettingRows = useMemo(() => {
    const settings = payload?.controls?.feeSettings || {};
    return Object.entries(settings).map(([channel, rateBps]) => [
      channel,
      `pricingPage.channels.${channel}`,
      rateBps!=null&&Number.isFinite(Number(rateBps))?`${(Number(rateBps) / 100).toFixed(2).replace(/\.?0+$/, '')}%`:'—',
    ]);
  }, [payload]);

  const recentMovements = payload?.recentMovements || [];
  const summary = payload?.summary || {};

  return (
    <div className="min-h-full bg-surf-hex-07090d px-4 py-6 text-fg-gray-strong sm:px-6 lg:px-8">
      <div className="credit-admin-experience ca-money-overview mx-auto flex w-full max-w-7xl flex-col gap-6">
        <section className="ca-card ca-money-hero p-6 lg:p-8">
          <div className="flex flex-col gap-6 xl:flex-row xl:items-end xl:justify-between">
            <div className="max-w-3xl">
              <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-line-orange-500/60 bg-orange-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.22em] text-fg-orange-strong">
                <Sparkles className="h-3.5 w-3.5" />
                {t('superMoney.badge')}
              </div>
              <h1 className="ca-heading">
                {t('superMoney.title')}
              </h1>
              <p className="mt-4 max-w-2xl text-sm leading-7 text-gray-700 dark:text-gray-300 lg:text-base">
                {t('superMoney.intro')}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {PERIOD_OPTIONS.map((option) => (
                <button
                  key={option}
                  aria-pressed={period===option} onClick={() => setPeriod(option)}
                  className={`ca-secondary ${
                    period === option
                      ? 'bg-solid-orange text-on-solid'
                      : 'border border-gray-300 dark:border-gray-700 bg-white/70 dark:bg-gray-900/70 text-gray-700 dark:text-gray-300 hover:border-gray-500 hover:text-gray-900 dark:hover:text-white'
                  }`}
                >
                  {t('superDashboard.period' + option)}
                </button>
              ))}
              <button
                onClick={() => setReloadNonce((current) => current + 1)}
                className="ca-secondary"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                {t('superDashboard.refresh')}
              </button>
            </div>
          </div>
        </section>

        {error ? (
          <div className="ca-error" role="alert">
            {error}
          </div>
        ) : null}

        <GovernedKpiPanel
          metrics={['platform_revenue_cents', 'refund_rate_pct', 'promo_discount_cents', 'mrr_cents', 'escrow_held_cents', 'payout_failure_count', 'investor_gmv_cents', 'investor_take_rate_pct']}
          period={period}
        />

        <p className="ca-muted">{t('superMoney.operationalEstimateNote')} {t('superMoney.reportingCurrency')}</p>
        <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <SummaryCard
            icon={DollarSign}
            label={t('superMoney.summaryTracked')}
            value={loading ? '...' : formatMoneyFromCents(summary.trackedRevenuePeriodCents)}
            hint={t('superMoney.summaryTrackedHint')}
            tone="text-fg-white"
            trend={summary.trackedGrowth}
          />
          <SummaryCard
            icon={TrendingUp}
            label={t('superMoney.summaryGmv')}
            value={loading ? '...' : formatMoneyFromCents(summary.gmvPeriodCents)}
            hint={t('superMoney.summaryGmvHint')}
            tone="text-fg-sky"
          />
          <SummaryCard
            icon={Layers}
            label={t('superMoney.summaryPipeline')}
            value={loading ? '...' : formatMoneyFromCents(summary.pipelineCents)}
            hint={t('superMoney.summaryPipelineHint')}
            tone="text-fg-amber"
          />
          <SummaryCard
            icon={Shield}
            label={t('superMoney.summaryOutflow')}
            value={loading ? '...' : formatMoneyFromCents(summary.outflowsLifetimeCents)}
            hint={t('superMoney.summaryOutflowHint')}
            tone="text-fg-red"
          />
        </section>

        <section className="grid gap-4 xl:grid-cols-[1.8fr_1fr]">
          <div className="ca-card p-5 lg:p-6">
            <div className="mb-6 flex items-center justify-between gap-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-fg-gray-muted">{t('superMoney.revenueArchitecture')}</p>
                <h2 className="mt-2 text-2xl font-semibold text-gray-900 dark:text-white">{t('superMoney.howMakesMoney')}</h2>
                <p className="mt-1 text-xs text-fg-gray-muted">{t('superMoney.channelsNotGoverned')}</p>
              </div>
              <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white/75 dark:bg-gray-900/75 px-4 py-3 text-right">
                <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('superMoney.lifetimeTracked')}</p>
                <p className="mt-1 text-xl font-semibold text-gray-900 dark:text-white">
                  {loading ? '...' : formatMoneyFromCents(summary.trackedRevenueLifetimeCents)}
                </p>
              </div>
            </div>

            <div className="space-y-5">
              {Object.entries(CATEGORY_META).map(([key, meta]) => {
                const Icon = meta.icon;
                const items = groupedChannels[key] || [];

                return (
                  <div key={key} className={`rounded-xl border p-4 lg:p-5 ${meta.tone}`}>
                    <div className="mb-4 flex items-start gap-3">
                      <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-veil/10 bg-black/20">
                        <Icon className="h-5 w-5 text-gray-900 dark:text-white" />
                      </div>
                      <div>
                        <h3 className="text-lg font-semibold text-gray-900 dark:text-white">{t(meta.titleKey)}</h3>
                        <p className="mt-1 text-sm leading-6 text-gray-700 dark:text-gray-300">{t(meta.descriptionKey)}</p>
                      </div>
                    </div>

                    {items.length ? (
                      <div className="grid gap-4">
                        {items.map((channel) => <ChannelCard key={channel.key} channel={channel} />)}
                      </div>
                    ) : (
                      <div className="rounded-2xl border border-dashed border-gray-300 dark:border-gray-700 bg-black/15 px-4 py-5 text-sm text-fg-gray dark:text-gray-400">
                        {t('superMoney.noChannelData')}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-4">
            <section className="ca-card p-5">
              <div className="mb-5 flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-gray-200 dark:border-gray-800 bg-white/80 dark:bg-gray-900/80">
                  <Globe className="h-5 w-5 text-gray-700 dark:text-gray-300" />
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-fg-gray-muted">{t('superMoney.controlLevers')}</p>
                  <h2 className="text-xl font-semibold text-gray-900 dark:text-white">{t('superMoney.pricingTakeRate')}</h2>
                </div>
              </div>

              <div className="grid gap-3">
                <ControlCard
                  title={t('superMoney.countryOverrides')}
                  value={loading ? '...' : formatCompactNumber(payload?.controls?.pricingOverrides)}
                  hint={payload?.controls?.overrideCountries?.length ? t('superMoney.countryOverridesHint', { countries: `${payload.controls.overrideCountries.slice(0, 5).join(', ')}${payload.controls.overrideCountries.length > 5 ? '…' : ''}` }) : t('superMoney.countryOverridesHintNone')}
                  icon={Globe}
                />
                <ControlCard
                  title={t('superMoney.franchiseRoyalty')}
                  value={loading ? '...' : (payload?.controls?.franchiseRoyaltyBps==null?'—':`${payload.controls.franchiseRoyaltyBps} bps`)}
                  hint={t('superMoney.franchiseRoyaltyHint')}
                  icon={Building2}
                />
                <ControlCard
                  title={t('superMoney.franchiseMarketingFee')}
                  value={loading ? '...' : (payload?.controls?.franchiseMarketingFeeBps==null?'—':`${payload.controls.franchiseMarketingFeeBps} bps`)}
                  hint={t('superMoney.franchiseMarketingFeeHint')}
                  icon={Sparkles}
                />
              </div>

              <div className="mt-5 ca-card p-4">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('superMoney.feeSettingsTitle')}</h3>
                  <span className="rounded-full border border-gray-300 dark:border-gray-700 bg-white/80 dark:bg-gray-900/80 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-fg-gray dark:text-gray-400">
                    {t('superMoney.liveKeys', { count: feeSettingRows.length })}
                  </span>
                </div>
                <div className="space-y-2">
                  {feeSettingRows.map(([id, labelKey, value]) => (
                    <div key={id} className="flex items-center justify-between gap-4 rounded-2xl border border-gray-200 dark:border-gray-800 bg-black/15 px-3 py-2.5 text-sm">
                      <span className="text-fg-gray dark:text-gray-400">{t(labelKey)}</span>
                      <span className="font-semibold text-gray-900 dark:text-white">{String(value)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            <section className="ca-card p-5">
              <div className="mb-5 flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-gray-200 dark:border-gray-800 bg-white/80 dark:bg-gray-900/80">
                  <CheckCircle2 className="h-5 w-5 text-gray-700 dark:text-gray-300" />
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-fg-gray-muted">{t('superMoney.diagnostics')}</p>
                  <h2 className="text-xl font-semibold text-gray-900 dark:text-white">{t('superMoney.operationalChecks')}</h2>
                </div>
              </div>

              <div className="grid gap-3">
                {[
                  ['subs', 'superMoney.diagSubscriptions', payload?.diagnostics?.activeSubscriptions],
                  ['api', 'superMoney.diagApiProducts', payload?.diagnostics?.publishedApiProducts],
                  ['recurring', 'superMoney.diagRecurringApi', payload?.diagnostics?.recurringApiProducts],
                  ['franchise', 'superMoney.diagFranchiseStores', payload?.diagnostics?.launchedFranchiseStores],
                ].map(([id, labelKey, value]) => (
                  <div key={id} className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111318] px-4 py-3">
                    <p className="text-xs uppercase tracking-[0.18em] text-fg-gray-muted">{t(labelKey)}</p>
                    <p className="mt-2 text-2xl font-semibold text-gray-900 dark:text-white">{loading ? '...' : formatCompactNumber(value)}</p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </section>

        <section className="ca-card p-5 lg:p-6">
          <div className="mb-5 flex items-center justify-between gap-4">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-fg-gray-muted">{t('superMoney.recentMovement')}</p>
              <h2 className="mt-2 text-2xl font-semibold text-gray-900 dark:text-white">{t('superMoney.latestSignals')}</h2>
            </div>
            <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white/80 dark:bg-gray-900/80 px-3 py-2 text-sm text-gray-700 dark:text-gray-300">
              {t('superMoney.latestEntries', { count: recentMovements.length })}
            </div>
          </div>

          <div className="grid gap-3">
            {loading ? (
              <div className="rounded-2xl border border-dashed border-gray-300 dark:border-gray-700 bg-white dark:bg-[#111318] px-4 py-8 text-center text-sm text-fg-gray dark:text-gray-400">
                {t('superMoney.loadingActivity')}
              </div>
            ) : error ? null : recentMovements.length ? (
              recentMovements.map((item) => {
                const raw=exactAdminInteger(item.amount_cents);
                const positive=raw!==null&&raw>=0n;
                const currency=item.currency||item.currency_code||(item.source==='consulting'?'USD':null);
                return (
                  <div key={`${item.source}-${item.id}`} className="ca-card px-4 py-4">
                    <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                      <div className="min-w-0">
                        <div className="mb-2 flex flex-wrap items-center gap-2">
                          <span className="rounded-full border border-gray-300 dark:border-gray-700 bg-white/80 dark:bg-gray-900/80 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-fg-gray dark:text-gray-400">
                            {item.source}
                          </span>
                          <span className="rounded-full border border-gray-300 dark:border-gray-700 bg-black/20 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-gray-700 dark:text-gray-300">
                            {String(item.label || t('superMoney.movementFallback')).replace(/_/g, ' ')}
                          </span>
                        </div>
                        <p className="text-sm text-gray-700 dark:text-gray-300">
                          {item.description || t('superMoney.movementFallback')}
                        </p>
                        <p className="mt-2 text-xs text-fg-gray-muted">
                          {item.created_at ? new Date(item.created_at).toLocaleString(i18n.language) : '—'}
                        </p>
                      </div>

                      <div className={`text-right text-lg font-semibold ${positive ? 'text-fg-emerald' : 'text-fg-red'}`}>
                        {raw===null?'—':currency?formatAdminMinor(raw,currency,i18n.language):<span>{formatReportedInteger(raw,i18n.language)} <small>{t('superMoney.currencyNotReported')}</small></span>}
                      </div>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="rounded-2xl border border-dashed border-gray-300 dark:border-gray-700 bg-white dark:bg-[#111318] px-4 py-8 text-center text-sm text-fg-gray dark:text-gray-400">
                {t('superMoney.noMovement')}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
