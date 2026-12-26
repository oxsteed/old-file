import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity, AlertTriangle, CheckCircle2, CreditCard, ExternalLink,
  Headphones, Package, RefreshCw, Truck, Users, Utensils, Wallet, Zap,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../lib/adminApi';
import { adminRoute } from '../adminRouteManifest';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import { useHasGrant } from '../lib/GrantGuard';
import GovernedKpiPanel from '../components/GovernedKpiPanel';
import SectionLoadError from '../../components/SectionLoadError';

// Read-only command center: mutations stay inside authoritative modules.
const ICONS = {
  delivery: Truck,
  jobs: Users,
  orders: Utensils,
  support: Headphones,
  payments: CreditCard,
  disputes: AlertTriangle,
  queues: Activity,
  integrations: Zap,
  credit: Wallet,
  sla: Activity,
  risk: AlertTriangle,
  dataGovernance: Package,
  changeControl: CheckCircle2,
  observability: Activity,
  crm: Users,
};

function count(summary) {
  return summary?.available ? Number(summary.count || summary.total || 0) : null;
}

function statusEntries(summary) {
  return Object.entries(summary?.statuses || {}).sort((a, b) => b[1] - a[1]);
}

function statusLabel(t, status) {
  return t(`adminOperations.status.${status}`, {
    defaultValue: String(status).replaceAll('_', ' '),
  });
}

function Metric({ label, value, tone = 'text-fg-white' }) {
  return (
    <div className="rounded-lg border border-line-gray-700/90 bg-white/40 dark:bg-gray-900/40 px-3 py-2">
      <div className="text-[11px] uppercase tracking-wide text-fg-gray-muted">{label}</div>
      <div className={`mt-1 text-xl font-semibold ${tone}`}>{value ?? '—'}</div>
    </div>
  );
}

function SectionCard({ section, title, description, t, canLink }) {
  const Icon = ICONS[section.key] || Package;
  const unavailableReason = section.reason === 'permission_required'
    ? t('adminOperations.permissionRequired')
    : section.reason === 'not_configured'
      ? t('adminOperations.notConfigured')
      : t('adminOperations.unavailable');
  const summaries = [section.statuses, section.reconciliation, section.tickets, section.queue, section.privacy, section.conversations, section.leads, section.clients];
  const statusSummary = summaries.find((summary) => summary?.available) || summaries.find(Boolean);
  const statuses = statusEntries(statusSummary);
  const total = count(statusSummary);

  return (
    <article className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-950/70 p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="rounded-xl bg-orange-500/15 p-2 text-fg-orange" aria-hidden="true">
            <Icon size={20} />
          </span>
          <div>
            <h2 className="font-semibold text-gray-900 dark:text-white">{title}</h2>
            <p className="mt-1 text-sm text-fg-gray dark:text-gray-400">{description}</p>
          </div>
        </div>
        {section.available ? (
          <CheckCircle2 size={18} className="text-fg-emerald-muted" aria-label={t('adminOperations.available')} />
        ) : (
          <AlertTriangle size={18} className="text-fg-amber" aria-label={unavailableReason} />
        )}
      </div>

      {!section.available ? (
        <div className="mt-5 rounded-xl border border-amber-700/40 bg-amber-500/10 px-4 py-3 text-sm text-fg-amber-strong">
          {unavailableReason}
          {section.correlation_id && (
            <div className="mt-2 text-xs text-fg-amber/80">
              {t('adminOperations.correlationId', { id: section.correlation_id })}
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="mt-5 grid grid-cols-2 gap-2">
            <Metric label={t('adminOperations.total')} value={total} />
            {section.openIssues && <Metric label={t('adminOperations.openIssues')} value={count(section.openIssues)} tone="text-fg-amber" />}
            {section.pendingEvents && <Metric label={t('adminOperations.pendingEvents')} value={count(section.pendingEvents)} tone="text-fg-amber" />}
            {section.eventsLast24h && <Metric label={t('adminOperations.eventsLast24h')} value={count(section.eventsLast24h)} />}
            {section.connected && <Metric label={t('adminOperations.connected')} value={count(section.connected)} tone="text-fg-emerald" />}
            {section.pendingWebhooks && <Metric label={t('adminOperations.pendingWebhooks')} value={count(section.pendingWebhooks)} tone="text-fg-amber" />}
            {section.openBreaches && <Metric label={t('adminOperations.openBreaches')} value={count(section.openBreaches)} tone="text-fg-red" />}
            {section.openIncidents && <Metric label={t('adminOperations.openIncidents')} value={count(section.openIncidents)} tone="text-fg-red" />}
            {section.securityFailures24h && <Metric label={t('adminOperations.securityFailures24h')} value={count(section.securityFailures24h)} tone="text-fg-red" />}
            {section.changes24h && <Metric label={t('adminOperations.changes24h')} value={count(section.changes24h)} />}
            {section.enabledFlags && <Metric label={t('adminOperations.enabledFlags')} value={count(section.enabledFlags)} tone="text-fg-purple" />}
            {section.failedDeliveryEvents && <Metric label={t('adminOperations.failedDeliveryEvents')} value={count(section.failedDeliveryEvents)} tone="text-fg-red" />}
            {section.failedWebhooks && <Metric label={t('adminOperations.failedWebhooks')} value={count(section.failedWebhooks)} tone="text-fg-red" />}
          </div>
          {statuses.length > 0 && (
            <div className="mt-4 flex flex-wrap gap-2" aria-label={t('adminOperations.statusBreakdown')}>
              {statuses.slice(0, 6).map(([status, value]) => (
                <span key={status} className="rounded-full border border-gray-300 dark:border-gray-700 px-2.5 py-1 text-xs text-gray-700 dark:text-gray-300">
                  {statusLabel(t, status)}: {value}
                </span>
              ))}
            </div>
          )}
          {section.key === 'support' && section.queue?.available && (
            <p className="mt-3 text-xs text-fg-gray dark:text-gray-400">
              {t('adminOperations.supportQueue', { count: count(section.queue) })}
            </p>
          )}
          {section.key === 'credit' && section.disputes?.available && (
            <p className="mt-3 text-xs text-fg-gray dark:text-gray-400">
              {t('adminOperations.creditDisputes', { count: count(section.disputes) })}
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-fg-gray-muted">
            <span>{t('adminOperations.source')}: <code className="font-mono text-fg-gray dark:text-gray-400">{section.source || 'unknown'}</code></span>
            {section.correlation_id && (
              <span>{t('adminOperations.correlationId', { id: section.correlation_id })}</span>
            )}
          </div>
          {canLink && section.route && (
            section.route.startsWith('/admin/') ? (
              <Link
                to={section.route}
                className="mt-5 inline-flex items-center gap-2 text-sm font-medium text-fg-orange hover:text-fg-orange-strong focus:outline-none focus:ring-2 focus:ring-line-orange-400 focus:ring-offset-2 focus:ring-offset-gray-950 rounded"
              >
                {t('adminOperations.openModule')}
                <ExternalLink size={14} aria-hidden="true" />
              </Link>
            ) : (
              <a
                href={section.route}
                className="mt-5 inline-flex items-center gap-2 text-sm font-medium text-fg-orange hover:text-fg-orange-strong focus:outline-none focus:ring-2 focus:ring-line-orange-400 focus:ring-offset-2 focus:ring-offset-gray-950 rounded"
              >
                {t('adminOperations.openModule')}
                <ExternalLink size={14} aria-hidden="true" />
              </a>
            )
          )}
          {section.key === 'risk' && (
            <Link
              to={adminRoute('incidents').path}
              className="mt-3 inline-flex items-center gap-2 text-sm font-medium text-fg-orange hover:text-fg-orange-strong focus:outline-none focus:ring-2 focus:ring-line-orange-400 focus:ring-offset-2 focus:ring-offset-gray-950 rounded"
            >
              {t('adminOperations.manageIncidents')}
              <ExternalLink size={14} aria-hidden="true" />
            </Link>
          )}
          {section.key === 'integrations' && (
            <>
              <Link
                to={adminRoute('providerHealth').path}
                className="mt-3 inline-flex items-center gap-2 text-sm font-medium text-fg-orange hover:text-fg-orange-strong focus:outline-none focus:ring-2 focus:ring-line-orange-400 focus:ring-offset-2 focus:ring-offset-gray-950 rounded"
              >
                {t('adminProviderHealth.title')}
                <ExternalLink size={14} aria-hidden="true" />
              </Link>
              <Link
                to={adminRoute('opsIntegrations').path}
                className="mt-3 ml-4 inline-flex items-center gap-2 text-sm font-medium text-fg-orange hover:text-fg-orange-strong focus:outline-none focus:ring-2 focus:ring-line-orange-400 focus:ring-offset-2 focus:ring-offset-gray-950 rounded"
              >
                {t('adminOperations.viewOpsIntegrations')}
                <ExternalLink size={14} aria-hidden="true" />
              </Link>
            </>
          )}
        </>
      )}
    </article>
  );
}

// Domain 8 #30: live fleet worker heartbeats from this API replica.
// Per-process by design: each replica reports only its own ticks.
function FleetWorkerHeartbeatsCard({ heartbeats, heartbeatsError, onRetryHeartbeats, t }) {
  const formatTime = (value) => (value ? new Date(value).toLocaleTimeString() : t('adminOperations.fleetWorkersNever'));
  return (
    <article className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-950/70 p-5 shadow-sm">
      <div className="flex items-start gap-3">
        <span className="rounded-xl bg-orange-500/15 p-2 text-fg-orange" aria-hidden="true">
          <Activity size={20} />
        </span>
        <div>
          <h2 className="font-semibold text-gray-900 dark:text-white">{t('adminOperations.fleetWorkersTitle')}</h2>
          <p className="mt-1 text-sm text-fg-gray dark:text-gray-400">{t('adminOperations.fleetWorkersDescription')}</p>
        </div>
      </div>
      {heartbeatsError && <div className="mt-5"><SectionLoadError compact onRetry={onRetryHeartbeats} /></div>}
      {heartbeats.length === 0 && !heartbeatsError ? (
        <p className="mt-5 text-sm text-fg-gray dark:text-gray-400">{t('adminOperations.fleetWorkersEmpty')}</p>
      ) : (
        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-left text-sm text-gray-700 dark:text-gray-300">
            <thead>
              <tr className="text-xs uppercase tracking-wide text-fg-gray-muted">
                <th scope="col" className="py-2 pr-3">{t('adminOperations.fleetWorkersWorker')}</th>
                <th scope="col" className="py-2 pr-3">{t('adminOperations.fleetWorkersLastRun')}</th>
                <th scope="col" className="py-2 pr-3">{t('adminOperations.fleetWorkersLastSuccess')}</th>
                <th scope="col" className="py-2 pr-3">{t('adminOperations.fleetWorkersOutcome')}</th>
                <th scope="col" className="py-2 pr-3">{t('adminOperations.fleetWorkersSkips')}</th>
                <th scope="col" className="py-2">{t('adminOperations.fleetWorkersFailures')}</th>
              </tr>
            </thead>
            <tbody>
              {heartbeats.map((heartbeat) => (
                <tr key={heartbeat.worker} className="border-t border-gray-200 dark:border-gray-800">
                  <td className="py-2 pr-3 font-mono text-xs">{heartbeat.worker}</td>
                  <td className="py-2 pr-3">{formatTime(heartbeat.lastRunAt)}</td>
                  <td className="py-2 pr-3">{formatTime(heartbeat.lastSuccessAt)}</td>
                  <td className="py-2 pr-3">{heartbeat.lastOutcome || '—'}</td>
                  <td className={`py-2 pr-3 ${heartbeat.consecutiveSkips > 0 ? 'font-semibold text-fg-amber' : ''}`}>{heartbeat.consecutiveSkips ?? 0}</td>
                  <td className={`py-2 ${heartbeat.consecutiveFailures > 0 ? 'font-semibold text-fg-red' : ''}`}>{heartbeat.consecutiveFailures ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-4 text-xs text-fg-gray-muted">{t('adminOperations.fleetWorkersNote')}</p>
    </article>
  );
}

export default function OperationsOverview() {
  const { t } = useTranslation();
  const [lastUpdated, setLastUpdated] = useState(null);
  const { allowed: canViewFinancials } = useHasGrant('view_financials');
  const { allowed: canManageSettings } = useHasGrant('manage_settings');
  const { allowed: canViewAuditLog } = useHasGrant('view_audit_log');
  const { data, loading, error, reload } = useAbortableFetch(async (signal) => {
    try {
      const response = await adminApi.get('/admin/operations/overview', { signal });
      return response.data;
    } catch (err) {
      if (err?.name === 'AbortError' || err?.code === 'ERR_CANCELED') throw err;
      const wrapped = new Error(t('adminOperations.loadError'));
      wrapped.cause = err;
      throw wrapped;
    }
  }, [t]);

  // D-3130: heartbeats settle on their own; failure is named with an
  // exact retry and stale rows stay, never a false empty fleet.
  const [heartbeats, setHeartbeats] = useState([]);
  const [sectionErrors, setSectionErrors] = useState({});
  const loadHeartbeats = useCallback(async () => {
    try {
      const heartbeatResponse = await adminApi.get('/admin/operations/fleet-worker-heartbeats');
      setHeartbeats(Array.isArray(heartbeatResponse?.data?.heartbeats) ? heartbeatResponse.data.heartbeats : []);
      setSectionErrors((e) => ({ ...e, heartbeats: false }));
    } catch { setSectionErrors((e) => ({ ...e, heartbeats: true })); }
  }, []);
  useEffect(() => { loadHeartbeats(); }, [loadHeartbeats]);

  useEffect(() => {
    if (data?.generated_at) setLastUpdated(new Date(data.generated_at));
  }, [data]);

  // Keep the command center useful during an active operations shift without
  // polling hidden tabs or creating a client-side status store. The API
  // remains authoritative and useAbortableFetch drops stale responses.
  useEffect(() => {
    let timer;
    const schedule = () => {
      window.clearTimeout(timer);
      if (document.visibilityState !== 'visible') return;
      timer = window.setTimeout(() => {
        reload();
        loadHeartbeats();
        schedule();
      }, 30_000);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') reload();
      schedule();
    };
    schedule();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [reload, loadHeartbeats]);

  const sections = useMemo(() => data?.sections || {}, [data]);
  const cards = [
    ['delivery', t('adminOperations.deliveryTitle'), t('adminOperations.deliveryDescription')],
    ['jobs', t('adminOperations.jobsTitle'), t('adminOperations.jobsDescription')],
    ['orders', t('adminOperations.ordersTitle'), t('adminOperations.ordersDescription')],
    ['support', t('adminOperations.supportTitle'), t('adminOperations.supportDescription')],
    ['payments', t('adminOperations.paymentsTitle'), t('adminOperations.paymentsDescription')],
    ['disputes', t('adminOperations.disputesTitle'), t('adminOperations.disputesDescription')],
    ['queues', t('adminOperations.queuesTitle'), t('adminOperations.queuesDescription')],
    ['integrations', t('adminOperations.integrationsTitle'), t('adminOperations.integrationsDescription')],
    ['credit', t('adminOperations.creditTitle'), t('adminOperations.creditDescription')],
    ['sla', t('adminOperations.slaTitle'), t('adminOperations.slaDescription')],
    ['risk', t('adminOperations.riskTitle'), t('adminOperations.riskDescription')],
    ['dataGovernance', t('adminOperations.dataGovernanceTitle'), t('adminOperations.dataGovernanceDescription')],
    ['changeControl', t('adminOperations.changeControlTitle'), t('adminOperations.changeControlDescription')],
    ['observability', t('adminOperations.observabilityTitle'), t('adminOperations.observabilityDescription')],
    ['crm', t('adminOperations.crmTitle'), t('adminOperations.crmDescription')],
  ];

  return (
    <section className="min-h-full bg-white dark:bg-gray-900 p-5 text-fg-gray-strong sm:p-6 lg:p-8" aria-labelledby="operations-title">
      <div className="mx-auto max-w-7xl">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-fg-orange">
              <Activity size={15} aria-hidden="true" />
              {t('adminOperations.eyebrow')}
            </div>
            <h1 id="operations-title" className="text-3xl font-bold tracking-tight text-gray-900 dark:text-white">
              {t('adminOperations.title')}
            </h1>
            <p className="mt-2 max-w-3xl text-sm text-fg-gray dark:text-gray-400">{t('adminOperations.subtitle')}</p>
          </div>
          <button
            type="button"
            onClick={reload}
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-gray-300 dark:border-gray-700 px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-line-orange-400 disabled:cursor-wait disabled:opacity-85"
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            {t('adminOperations.refresh')}
          </button>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-fg-gray-muted" aria-live="polite">
          <span>{t('adminOperations.authoritativeNote')}</span>
          {lastUpdated && <span>{t('adminOperations.updated', { time: lastUpdated.toLocaleTimeString() })}</span>}
        </div>

        {error && (
          <div role="alert" className="mt-6 flex items-center justify-between gap-3 rounded-xl border border-line-red-700/85 bg-red-500/12 px-4 py-3 text-sm text-fg-red-strong">
            <span>{error.message}</span>
            <button type="button" onClick={reload} className="rounded px-2 py-1 font-medium underline focus:outline-none focus:ring-2 focus:ring-line-red-300">
              {t('adminOperations.retry')}
            </button>
          </div>
        )}

        <div className="mt-6">
          <GovernedKpiPanel
            metrics={['open_disputes', 'dispute_rate_pct', 'refund_rate_pct', 'payout_failure_count', 'job_completion_rate_pct', 'cancel_rate_pct', 'sla_first_response_compliance_pct', 'support_nps_index']}
          />
          <p className="text-xs text-fg-gray-muted">{t('adminOperations.sectionsNotGoverned')}</p>
        </div>

        {loading && !data ? (
          <div className="mt-8 grid gap-5 md:grid-cols-2 xl:grid-cols-3" aria-busy="true" aria-label={t('adminOperations.loading')}>
            {cards.map(([key]) => <div key={key} className="h-64 animate-pulse rounded-2xl border border-gray-200 dark:border-gray-800 bg-gray-50/60 dark:bg-gray-950/60" />)}
          </div>
        ) : (
          <div className="mt-8 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            {cards.map(([key, title, description]) => (
              <SectionCard
                key={key}
                section={sections[key] || { key, available: false, reason: 'temporarily_unavailable' }}
                title={title}
                description={description}
                t={t}
                    canLink={key === 'payments'
                      ? canViewFinancials
                      : key === 'integrations'
                        ? canManageSettings
                        : key === 'credit'
                        ? sections[key]?.available
                        : key === 'changeControl'
                          ? canViewAuditLog
                          : true}
              />
            ))}
          </div>
        )}
        <div className="mt-8">
          <FleetWorkerHeartbeatsCard heartbeats={heartbeats} heartbeatsError={sectionErrors.heartbeats} onRetryHeartbeats={loadHeartbeats} t={t} />
        </div>
        <p className="mt-8 text-xs text-fg-gray-muted">{t('adminOperations.sourceDisclaimer')}</p>
      </div>
    </section>
  );
}
