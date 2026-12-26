import { useCallback, useMemo, useState } from 'react';
import {
  Activity, AlertTriangle, CheckCircle2, MinusCircle, RefreshCw, XCircle,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';

// Group 19 slice 5 (G19-A7): the operations-console view over
// business_integrations, wired to the existing ops endpoints:
// GET /api/admin/ops/integrations (list with per-integration status and
// failed_deliveries_24h), POST /:id/test (connectivity check),
// GET /:id/tests (persisted test trace), POST /:id/reconnect.
// Admin-gated (manage_operations) on the server and by GrantGuard here.
// A test that cannot run reports untestable, never a pass.

const STATUS_TONE = {
  connected: 'border-emerald-700/60 bg-emerald-500/14 text-fg-emerald',
  pending: 'border-amber-700/60 bg-amber-500/14 text-fg-amber',
  disabled: 'border-gray-300 dark:border-gray-700 bg-white/60 dark:bg-gray-900/60 text-fg-gray dark:text-gray-400',
};

const STATUS_ICON = {
  connected: CheckCircle2,
  pending: AlertTriangle,
  disabled: MinusCircle,
};

const TEST_TONE = {
  passed: 'border-emerald-700/60 bg-emerald-500/14 text-fg-emerald',
  failed: 'border-line-red-700/90 bg-red-500/14 text-fg-red',
  untestable: 'border-amber-700/60 bg-amber-500/14 text-fg-amber',
};

const TEST_ICON = {
  passed: CheckCircle2,
  failed: XCircle,
  untestable: AlertTriangle,
};

const INTEGRATION_TYPES = [
  'stripe', 'google_calendar', 'outlook_calendar', 'apple_calendar',
  'square', 'zoom', 'zapier', 'slack', 'custom_webhook', 'api_access',
  'sms_notifications',
];

function StatusPill({ status, t }) {
  const Icon = STATUS_ICON[status] || Activity;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${STATUS_TONE[status] || STATUS_TONE.pending}`}>
      <Icon size={13} aria-hidden="true" />
      {t(`adminOpsIntegrations.status.${status}`)}
    </span>
  );
}

function TestPill({ status, t }) {
  if (!status) return <span className="text-xs text-fg-gray-muted">{t('adminOpsIntegrations.testNever')}</span>;
  const Icon = TEST_ICON[status] || Activity;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${TEST_TONE[status] || TEST_TONE.untestable}`}>
      <Icon size={13} aria-hidden="true" />
      {t(`adminOpsIntegrations.testStatus.${status}`)}
    </span>
  );
}

function EnvironmentBadge({ environment, t }) {
  return (
    <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${
      environment === 'test'
        ? 'border-sky-700/60 bg-sky-500/14 text-fg-sky'
        : 'border-emerald-700/60 bg-emerald-500/14 text-fg-emerald'
    }`}>
      {t(`adminOpsIntegrations.environment.${environment}`)}
    </span>
  );
}

function TestRunsPanel({ integrationId, t }) {
  const { data, loading } = useAbortableFetch(
    useCallback(async (signal) => {
      const res = await adminApi.get(`/admin/ops/integrations/${integrationId}/tests`, { signal });
      return res.data;
    }, [integrationId]),
    [integrationId]
  );
  const runs = useMemo(() => data?.tests || [], [data]);
  if (loading && runs.length === 0) {
    return <p className="px-4 py-3 text-xs text-fg-gray-muted">{t('adminOpsIntegrations.loading')}</p>;
  }
  if (runs.length === 0) {
    return <p className="px-4 py-3 text-xs text-fg-gray-muted">{t('adminOpsIntegrations.testsEmpty')}</p>;
  }
  return (
    <ul className="divide-y divide-gray-200 dark:divide-gray-800">
      {runs.map((run) => (
        <li key={run.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-xs">
          <TestPill status={run.status} t={t} />
          <span className="text-fg-gray dark:text-gray-400">
            {run.created_at ? new Date(run.created_at).toLocaleString() : ''}
          </span>
          {run.detail?.error && (
            <span className="font-mono text-fg-red">{String(run.detail.error).slice(0, 200)}</span>
          )}
          {run.detail?.reason && (
            <span className="text-fg-gray dark:text-gray-400">{String(run.detail.reason)}</span>
          )}
          {run.detail?.account_id && (
            <span className="font-mono text-fg-gray dark:text-gray-400">{String(run.detail.account_id)}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

export default function OpsIntegrationsPage() {
  const { t } = useTranslation();
  const [filters, setFilters] = useState({ status: '', type: '', environment: '', businessId: '' });
  const [page, setPage] = useState(0);
  const [testingId, setTestingId] = useState(null);
  const [testResults, setTestResults] = useState({});
  const [reconnectingId, setReconnectingId] = useState(null);
  const [confirmingReconnectId, setConfirmingReconnectId] = useState(null);
  const [expandedTestsId, setExpandedTestsId] = useState(null);

  const fetchParams = useMemo(() => ({
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.type ? { type: filters.type } : {}),
    ...(filters.environment ? { environment: filters.environment } : {}),
    ...(filters.businessId ? { business_id: filters.businessId } : {}),
    limit: 50,
    offset: page * 50,
  }), [filters, page]);

  const { data, loading, error, reload } = useAbortableFetch(
    useCallback(async (signal) => {
      const res = await adminApi.get('/admin/ops/integrations', { params: fetchParams, signal });
      return res.data;
    }, [fetchParams]),
    [fetchParams]
  );

  const integrations = useMemo(() => data?.integrations || [], [data]);
  const total = data?.total || 0;

  const applyFilter = useCallback((patch) => {
    setFilters((current) => ({ ...current, ...patch }));
    setPage(0);
  }, []);

  const handleTest = useCallback(async (integrationId) => {
    setTestingId(integrationId);
    try {
      const res = await adminApi.post(`/admin/ops/integrations/${integrationId}/test`);
      setTestResults((current) => ({ ...current, [integrationId]: res.data }));
      await reload();
    } catch (err) {
      const payload = err?.response?.data || {};
      setTestResults((current) => ({
        ...current,
        [integrationId]: {
          ok: false,
          status: payload.status || 'failed',
          error: payload.error || err?.message || t('adminOpsIntegrations.testFailed'),
        },
      }));
    } finally {
      setTestingId(null);
    }
  }, [reload, t]);

  const handleReconnect = useCallback(async (integration) => {
    if (confirmingReconnectId !== integration.id) {
      setConfirmingReconnectId(integration.id);
      return;
    }
    setConfirmingReconnectId(null);
    setReconnectingId(integration.id);
    try {
      await adminApi.post(`/admin/ops/integrations/${integration.id}/reconnect`);
      await reload();
    } catch (err) {
      setTestResults((current) => ({
        ...current,
        [integration.id]: {
          ok: false,
          status: 'failed',
          error: err?.response?.data?.error || err?.message || t('adminOpsIntegrations.reconnectFailed'),
        },
      }));
    } finally {
      setReconnectingId(null);
    }
  }, [confirmingReconnectId, reload, t]);

  return (
    <section className="min-h-full bg-white dark:bg-gray-900 p-5 text-fg-gray-strong sm:p-6 lg:p-8" aria-labelledby="ops-integrations-title">
      <div className="mx-auto max-w-7xl">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-fg-orange">
              <Activity size={15} aria-hidden="true" />
              {t('adminOpsIntegrations.eyebrow')}
            </div>
            <h1 id="ops-integrations-title" className="text-3xl font-bold tracking-tight text-gray-900 dark:text-white">
              {t('adminOpsIntegrations.title')}
            </h1>
            <p className="mt-2 max-w-3xl text-sm text-fg-gray dark:text-gray-400">{t('adminOpsIntegrations.subtitle')}</p>
          </div>
          <button
            type="button"
            onClick={() => reload()}
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-gray-300 dark:border-gray-700 px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-line-orange-400 disabled:cursor-wait disabled:opacity-85"
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            {t('adminOpsIntegrations.refresh')}
          </button>
        </div>

        <div className="mt-6 flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs font-medium text-fg-gray dark:text-gray-400">
            {t('adminOpsIntegrations.filters.status')}
            <select
              value={filters.status}
              onChange={(e) => applyFilter({ status: e.target.value })}
              className="rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-gray-100"
            >
              <option value="">{t('adminOpsIntegrations.filters.all')}</option>
              <option value="connected">{t('adminOpsIntegrations.status.connected')}</option>
              <option value="pending">{t('adminOpsIntegrations.status.pending')}</option>
              <option value="disabled">{t('adminOpsIntegrations.status.disabled')}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-fg-gray dark:text-gray-400">
            {t('adminOpsIntegrations.filters.type')}
            <select
              value={filters.type}
              onChange={(e) => applyFilter({ type: e.target.value })}
              className="rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-gray-100"
            >
              <option value="">{t('adminOpsIntegrations.filters.all')}</option>
              {INTEGRATION_TYPES.map((type) => (
                <option key={type} value={type}>{type}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-fg-gray dark:text-gray-400">
            {t('adminOpsIntegrations.filters.environment')}
            <select
              value={filters.environment}
              onChange={(e) => applyFilter({ environment: e.target.value })}
              className="rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-gray-100"
            >
              <option value="">{t('adminOpsIntegrations.filters.all')}</option>
              <option value="production">{t('adminOpsIntegrations.environment.production')}</option>
              <option value="test">{t('adminOpsIntegrations.environment.test')}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-fg-gray dark:text-gray-400">
            {t('adminOpsIntegrations.filters.businessId')}
            <input
              type="text"
              inputMode="numeric"
              value={filters.businessId}
              onChange={(e) => applyFilter({ businessId: e.target.value.replace(/[^0-9]/g, '') })}
              placeholder={t('adminOpsIntegrations.filters.businessIdPlaceholder')}
              className="rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-gray-100"
            />
          </label>
          <span className="pb-2 text-xs text-fg-gray-muted">
            {t('adminOpsIntegrations.total', { count: total })}
          </span>
        </div>

        {error && (
          <div role="alert" className="mt-6 flex items-center justify-between gap-3 rounded-xl border border-line-red-700/85 bg-red-500/12 px-4 py-3 text-sm text-fg-red-strong">
            <span>{error.message || t('adminOpsIntegrations.loadError')}</span>
            <button type="button" onClick={() => reload()} className="rounded px-2 py-1 font-medium underline focus:outline-none focus:ring-2 focus:ring-line-red-300">
              {t('adminOpsIntegrations.retryButton')}
            </button>
          </div>
        )}

        {loading && integrations.length === 0 ? (
          <div className="mt-8 grid gap-5" aria-busy="true" aria-label={t('adminOpsIntegrations.loading')}>
            {[0, 1, 2].map((i) => <div key={i} className="h-24 animate-pulse rounded-2xl border border-gray-200 dark:border-gray-800 bg-gray-50/60 dark:bg-gray-950/60" />)}
          </div>
        ) : integrations.length === 0 ? (
          <p className="mt-8 rounded-2xl border border-gray-200 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-950/70 p-5 text-sm text-fg-gray dark:text-gray-400">
            {t('adminOpsIntegrations.empty')}
          </p>
        ) : (
          <div className="mt-6 overflow-x-auto rounded-2xl border border-gray-200 dark:border-gray-800">
            <table className="w-full min-w-[960px] text-left text-sm text-gray-700 dark:text-gray-300">
              <thead>
                <tr className="text-xs uppercase tracking-wide text-fg-gray-muted">
                  <th scope="col" className="px-4 py-3">{t('adminOpsIntegrations.columns.business')}</th>
                  <th scope="col" className="px-4 py-3">{t('adminOpsIntegrations.columns.integration')}</th>
                  <th scope="col" className="px-4 py-3">{t('adminOpsIntegrations.columns.environment')}</th>
                  <th scope="col" className="px-4 py-3">{t('adminOpsIntegrations.columns.status')}</th>
                  <th scope="col" className="px-4 py-3">{t('adminOpsIntegrations.columns.productionOwner')}</th>
                  <th scope="col" className="px-4 py-3">{t('adminOpsIntegrations.columns.failed24h')}</th>
                  <th scope="col" className="px-4 py-3">{t('adminOpsIntegrations.columns.lastTest')}</th>
                  <th scope="col" className="px-4 py-3">{t('adminOpsIntegrations.columns.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {integrations.map((integration) => {
                  const result = testResults[integration.id];
                  return (
                    <tr key={integration.id} className="border-t border-gray-200 dark:border-gray-800 align-top">
                      <td className="px-4 py-3">
                        <div className="font-medium text-gray-900 dark:text-white">{integration.business_name}</div>
                        <div className="font-mono text-xs text-fg-gray-muted">#{integration.business_id}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-gray-900 dark:text-white">{integration.integration_type}</div>
                        <div className="text-xs text-fg-gray-muted">{integration.integration_name}</div>
                      </td>
                      <td className="px-4 py-3"><EnvironmentBadge environment={integration.environment} t={t} /></td>
                      <td className="px-4 py-3"><StatusPill status={integration.status} t={t} /></td>
                      <td className="px-4 py-3 text-xs">
                        {integration.production_owner_id ? (
                          <>
                            <div className="font-mono">{integration.production_owner_email || integration.production_owner_id}</div>
                            <div className="text-fg-gray-muted">{t('adminOpsIntegrations.ownerRole', { role: integration.production_owner_role })}</div>
                          </>
                        ) : (
                          <span className="text-fg-gray-muted">{t('adminOpsIntegrations.ownerNotSet')}</span>
                        )}
                      </td>
                      <td className={`px-4 py-3 ${integration.failed_deliveries_24h > 0 ? 'font-semibold text-fg-red' : ''}`}>
                        {integration.failed_deliveries_24h}
                      </td>
                      <td className="px-4 py-3">
                        <TestPill status={integration.last_test?.status} t={t} />
                        {integration.last_test?.tested_at && (
                          <div className="mt-1 text-xs text-fg-gray-muted">{new Date(integration.last_test.tested_at).toLocaleString()}</div>
                        )}
                        {result && (
                          <div className="mt-2 max-w-xs text-xs">
                            {result.status === 'passed' && (
                              <span className="text-fg-emerald">{t('adminOpsIntegrations.testPassed')}</span>
                            )}
                            {result.status === 'failed' && (
                              <span className="text-fg-red">{t('adminOpsIntegrations.testFailed')}{result.error ? `: ${String(result.error).slice(0, 160)}` : ''}</span>
                            )}
                            {result.status === 'untestable' && (
                              <span className="text-fg-amber">{t('adminOpsIntegrations.testUntestable')}{result.reason ? `: ${result.reason}` : ''}</span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col gap-2">
                          <button
                            type="button"
                            onClick={() => handleTest(integration.id)}
                            disabled={testingId === integration.id}
                            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-1.5 text-xs font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-line-orange-400 disabled:cursor-wait disabled:opacity-85"
                          >
                            {testingId === integration.id ? t('adminOpsIntegrations.testing') : t('adminOpsIntegrations.testButton')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setExpandedTestsId(expandedTestsId === integration.id ? null : integration.id)}
                            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-1.5 text-xs font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-line-orange-400"
                          >
                            {expandedTestsId === integration.id ? t('adminOpsIntegrations.hideTests') : t('adminOpsIntegrations.showTests')}
                          </button>
                          {integration.status === 'disabled' && (
                            <button
                              type="button"
                              onClick={() => handleReconnect(integration)}
                              disabled={reconnectingId === integration.id}
                              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-1.5 text-xs font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-line-orange-400 disabled:cursor-wait disabled:opacity-85"
                            >
                              {confirmingReconnectId === integration.id
                                ? t('adminOpsIntegrations.confirmReconnect')
                                : reconnectingId === integration.id
                                  ? t('adminOpsIntegrations.reconnecting')
                                  : t('adminOpsIntegrations.reconnectButton')}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {integrations.some((integration) => expandedTestsId === integration.id) && (
              <div className="border-t border-gray-200 dark:border-gray-800 bg-gray-50/60 dark:bg-gray-950/60">
                <h2 className="px-4 pt-3 text-xs font-semibold uppercase tracking-wide text-fg-gray-muted">
                  {t('adminOpsIntegrations.testsTitle')}
                </h2>
                <TestRunsPanel integrationId={expandedTestsId} t={t} />
              </div>
            )}
          </div>
        )}

        {total > 50 && (
          <div className="mt-4 flex items-center gap-3 text-sm">
            <button
              type="button"
              disabled={page <= 0 || loading}
              onClick={() => setPage((current) => Math.max(0, current - 1))}
              className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-1.5 text-xs font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-line-orange-400 disabled:opacity-85"
            >
              {t('adminOpsIntegrations.prevPage')}
            </button>
            <span className="text-xs text-fg-gray-muted">{t('adminOpsIntegrations.pageLabel', { page: page + 1 })}</span>
            <button
              type="button"
              disabled={(page + 1) * 50 >= total || loading}
              onClick={() => setPage((current) => current + 1)}
              className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-1.5 text-xs font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-line-orange-400 disabled:opacity-85"
            >
              {t('adminOpsIntegrations.nextPage')}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
