import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Rocket, GitBranch, Plug, Gauge, Activity, Plus, RefreshCw, RotateCcw,
  Send, AlertTriangle, CheckCircle, Loader2, ChevronRight, KeyRound,
} from 'lucide-react';
import adminApi from '../../../lib/adminApi';
import { useAbortableFetch } from '../../../lib/useAbortableFetch';
import AdminErrorState from '../../../lib/AdminErrorState';
import { adminDate } from '../../../lib/formatters';

const TABS = ['releases', 'migrations', 'integrations', 'budgets', 'workers', 'encryption'];
const QUEUE_KEYS = ['queue:payment-capture', 'queue:stripe-webhook', 'queue:notifications'];

function ts(d, fallback = '-') {
  if (!d) return fallback;
  return adminDate(d, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function shortSha(sha) {
  if (!sha) return '-';
  return String(sha).length > 12 ? String(sha).slice(0, 12) : String(sha);
}

// ── shared bits ─────────────────────────────────────────────────────────────

function Panel({ children, className = '' }) {
  return (
    <div className={`bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg ${className}`}>
      {children}
    </div>
  );
}

function PanelTitle({ children }) {
  return <h3 className="text-sm font-semibold text-gray-900 dark:text-white px-5 pt-4">{children}</h3>;
}

function TableHead({ columns }) {
  return (
    <thead>
      <tr className="border-b border-gray-200 dark:border-gray-800">
        {columns.map((c) => (
          <th key={c} className="px-5 py-2.5 text-left text-xs font-semibold text-fg-gray dark:text-gray-400 uppercase tracking-wide">{c}</th>
        ))}
      </tr>
    </thead>
  );
}

function StatusBadge({ status }) {
  const { t } = useTranslation();
  const styles = {
    deployed:   'bg-surf-green-900 text-fg-green',
    rolled_back: 'bg-surf-yellow-900 text-fg-yellow',
    failed:     'bg-surf-red-900 text-fg-red',
    applied:    'bg-surf-green-900 text-fg-green',
  };
  return (
    <span className={`px-2 py-0.5 text-xs rounded-full font-medium ${styles[status] || 'bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300'}`}>
      {t(`wsReliability.status.${status}`, { defaultValue: status })}
    </span>
  );
}

// ── Releases tab ────────────────────────────────────────────────────────────

// Domain 7 #4: the running release vs the last recorded deployment. The
// host-side release controller has no DB access and its state file is not
// visible to this server, so a failed deploy cannot write here directly;
// what this panel can show is whether the build actually running is the
// build last recorded as deployed. A mismatch means a deploy was recorded
// but never went live (or the running build is older) and deserves a look
// at the controller log on the host.
function CurrentReleasePanel() {
  const { t } = useTranslation();
  const { data, loading, error } = useAbortableFetch(async (signal) => {
    const { data: body } = await adminApi.get('/admin/super/reliability/current-release', { signal });
    return body || {};
  }, []);

  if (loading || error || !data) return null;
  const { current, lastRecorded, lastKnownGood, mismatch } = data;
  return (
    <Panel className="p-5 space-y-3">
      <PanelTitle>{t('wsReliability.currentRelease.title')}</PanelTitle>
      <dl className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2 text-sm">
        <div>
          <dt className="text-xs font-semibold text-fg-gray dark:text-gray-400">{t('wsReliability.currentRelease.release')}</dt>
          <dd className="text-gray-900 dark:text-white font-mono">{current?.release || '-'}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold text-fg-gray dark:text-gray-400">{t('wsReliability.currentRelease.gitSha')}</dt>
          <dd className="text-gray-900 dark:text-white font-mono">{shortSha(current?.gitSha)}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold text-fg-gray dark:text-gray-400">{t('wsReliability.currentRelease.deploymentId')}</dt>
          <dd className="text-gray-900 dark:text-white font-mono">{current?.deploymentId || '-'}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold text-fg-gray dark:text-gray-400">{t('wsReliability.currentRelease.lastRecorded')}</dt>
          <dd className="text-gray-900 dark:text-white">
            {lastRecorded
              ? `${lastRecorded.version || ''} (${shortSha(lastRecorded.commit_sha)}) · ${lastRecorded.status} · ${ts(lastRecorded.deployed_at)}`
              : t('wsReliability.currentRelease.noneRecorded')}
          </dd>
        </div>
      </dl>
      {lastKnownGood && (mismatch ? (
        <p role="alert" className="flex items-start gap-2 text-sm text-fg-amber bg-amber-500/14 border border-amber-900/60 rounded-md px-3 py-2">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" />
          {t('wsReliability.currentRelease.mismatch', {
            recorded: shortSha(lastKnownGood.commit_sha),
            running: shortSha(current?.gitSha),
          })}
        </p>
      ) : (
        <p className="flex items-start gap-2 text-sm text-fg-green-muted">
          <CheckCircle size={16} className="shrink-0 mt-0.5" />
          {t('wsReliability.currentRelease.match')}
        </p>
      ))}
    </Panel>
  );
}

function ReleasesTab() {
  const { t } = useTranslation();
  const { data, loading, error, reload } = useAbortableFetch(async (signal) => {
    const { data: body } = await adminApi.get('/admin/super/reliability/releases', { signal });
    return body.releases || [];
  }, []);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ version: '', commit_sha: '', status: 'deployed', notes: '' });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      await adminApi.post('/admin/super/reliability/releases', form);
      setForm({ version: '', commit_sha: '', status: 'deployed', notes: '' });
      setShowForm(false);
      reload();
    } catch (err) {
      const fields = err.response?.data?.fields;
      setFormError(fields
        ? Object.values(fields).join(' ')
        : (err.response?.data?.error || t('wsReliability.releases.saveFailed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <CurrentReleasePanel />
      <div className="flex items-center justify-between">
        <p className="text-sm text-fg-gray dark:text-gray-400">{t('wsReliability.releases.manualNote')}</p>
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md text-sm font-medium text-on-solid bg-solid-purple hover:bg-solid-purple-hover"
        >
          <Plus size={15} /> {t('wsReliability.releases.record')}
        </button>
      </div>

      {showForm && (
        <Panel className="p-5">
          <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-fg-gray dark:text-gray-400 mb-1.5">{t('wsReliability.releases.version')}</label>
              <input
                value={form.version}
                onChange={(e) => setForm({ ...form, version: e.target.value })}
                placeholder="v2.14.0"
                className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-purple-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-fg-gray dark:text-gray-400 mb-1.5">{t('wsReliability.releases.commitSha')}</label>
              <input
                value={form.commit_sha}
                onChange={(e) => setForm({ ...form, commit_sha: e.target.value })}
                placeholder="a1b2c3d4..."
                className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-purple-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-fg-gray dark:text-gray-400 mb-1.5">{t('wsReliability.releases.statusLabel')}</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
                className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white focus:outline-none focus:border-line-purple-500"
              >
                {['deployed', 'rolled_back', 'failed'].map((s) => (
                  <option key={s} value={s}>{t(`wsReliability.status.${s}`)}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-fg-gray dark:text-gray-400 mb-1.5">
                {t('wsReliability.releases.notes')} <span className="text-fg-gray">({t('common.optional')})</span>
              </label>
              <input
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-purple-500"
              />
            </div>
            {formError && (
              <p className="md:col-span-2 text-sm text-fg-red-muted">{formError}</p>
            )}
            <div className="md:col-span-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="px-4 py-2 rounded-md text-sm text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 hover:bg-gray-200 dark:hover:bg-gray-700"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium text-on-solid bg-solid-purple hover:bg-solid-purple-hover disabled:opacity-85"
              >
                {saving && <Loader2 size={15} className="animate-spin" />}
                {t('wsReliability.releases.save')}
              </button>
            </div>
          </form>
        </Panel>
      )}

      {loading && <p className="text-sm text-fg-gray-muted">{t('common.loading')}</p>}
      {error && <AdminErrorState onRetry={reload} />}
      {!loading && !error && (
        <Panel>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <TableHead columns={[
                t('wsReliability.releases.version'),
                t('wsReliability.releases.commitSha'),
                t('wsReliability.releases.statusLabel'),
                t('wsReliability.releases.deployedAt'),
                t('wsReliability.releases.source'),
                t('wsReliability.releases.notes'),
              ]} />
              <tbody>
                {(data || []).map((r) => (
                  <tr key={r.id} className="border-b border-gray-200 dark:border-gray-800 last:border-0">
                    <td className="px-5 py-3 font-medium text-gray-900 dark:text-white">{r.version}</td>
                    <td className="px-5 py-3 font-mono text-gray-700 dark:text-gray-300" title={r.commit_sha}>{shortSha(r.commit_sha)}</td>
                    <td className="px-5 py-3"><StatusBadge status={r.status} /></td>
                    <td className="px-5 py-3 text-fg-gray dark:text-gray-400">{ts(r.deployed_at)}</td>
                    {/* Slice C item 32 (Q6): auto-recorded at startup vs manual. */}
                    <td className="px-5 py-3 text-fg-gray dark:text-gray-400">
                      {r.source === 'auto'
                        ? t('wsReliability.releases.sourceAuto')
                        : t('wsReliability.releases.sourceManual')}
                    </td>
                    <td className="px-5 py-3 text-fg-gray dark:text-gray-400 max-w-xs truncate">{r.notes || '-'}</td>
                  </tr>
                ))}
                {(!data || data.length === 0) && (
                  <tr><td colSpan={6} className="px-5 py-8 text-center text-fg-gray-muted">{t('wsReliability.releases.empty')}</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}

// ── Migrations tab ──────────────────────────────────────────────────────────

function MigrationsTab() {
  const { t } = useTranslation();
  const { data, loading, error, reload } = useAbortableFetch(async (signal) => {
    const { data: body } = await adminApi.get('/admin/super/reliability/migrations', { signal });
    return body.migrations || [];
  }, []);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-fg-gray dark:text-gray-400">{t('wsReliability.migrations.note')}</p>
        <button
          type="button"
          onClick={reload}
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md text-sm text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 hover:bg-gray-200 dark:hover:bg-gray-700"
        >
          <RefreshCw size={15} /> {t('common.refresh')}
        </button>
      </div>
      {loading && <p className="text-sm text-fg-gray-muted">{t('common.loading')}</p>}
      {error && <AdminErrorState onRetry={reload} />}
      {!loading && !error && (
        <Panel>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <TableHead columns={[
                t('wsReliability.migrations.file'),
                t('wsReliability.migrations.statusLabel'),
                t('wsReliability.migrations.appliedAt'),
              ]} />
              <tbody>
                {(data || []).map((m) => (
                  <tr key={m.filename} className="border-b border-gray-200 dark:border-gray-800 last:border-0">
                    <td className="px-5 py-3 font-mono text-gray-700 dark:text-gray-200">{m.filename}</td>
                    <td className="px-5 py-3"><StatusBadge status={m.status} /></td>
                    <td className="px-5 py-3 text-fg-gray dark:text-gray-400">{ts(m.applied_at)}</td>
                  </tr>
                ))}
                {(!data || data.length === 0) && (
                  <tr><td colSpan={3} className="px-5 py-8 text-center text-fg-gray-muted">{t('wsReliability.migrations.empty')}</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}

// ── Integrations tab ────────────────────────────────────────────────────────

function HealthSummary() {
  const { t } = useTranslation();
  const { data, loading, error, reload } = useAbortableFetch(async (signal) => {
    const { data: body } = await adminApi.get('/monitoring/health', { signal });
    return body;
  }, []);

  if (loading) return <p className="text-sm text-fg-gray-muted">{t('common.loading')}</p>;
  if (error) return <AdminErrorState title={t('wsReliability.integrations.healthFailed')} onRetry={reload} />;
  if (!data) return null;

  const healthy = data.status === 'healthy';
  return (
    <Panel className="p-5">
      <div className="flex items-center gap-3">
        {healthy
          ? <CheckCircle size={22} className="text-fg-green-muted" />
          : <AlertTriangle size={22} className="text-fg-yellow-muted" />}
        <div>
          <p className="text-sm font-semibold text-gray-900 dark:text-white">
            {t(healthy ? 'wsReliability.integrations.healthy' : 'wsReliability.integrations.degraded')}
          </p>
          <p className="text-xs text-fg-gray-muted">{t('wsReliability.integrations.healthCheckedAt', { when: ts(data.timestamp) })}</p>
        </div>
      </div>
      {(data.alerts || []).length > 0 && (
        <ul className="mt-4 space-y-2">
          {(data.alerts || []).map((a, i) => (
            <li key={i} className="flex items-start gap-2 text-sm">
              <ChevronRight size={15} className={a.severity === 'critical' ? 'text-fg-red-muted mt-0.5' : 'text-fg-yellow-muted mt-0.5'} />
              <span className="text-gray-700 dark:text-gray-300">{a.message}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function DeadLetterPanel() {
  const { t } = useTranslation();
  const [queue, setQueue] = useState(QUEUE_KEYS[0]);
  const [busy, setBusy] = useState(null);
  const { data, loading, error, reload } = useAbortableFetch(async (signal) => {
    const { data: body } = await adminApi.get('/admin/ops/queues/dead-letter', {
      params: { queue, limit: 50 }, signal,
    });
    return body.jobs || [];
  }, [queue]);

  const requeue = async (jobId) => {
    setBusy(jobId);
    try {
      await adminApi.post(`/admin/ops/queues/dead-letter/${jobId}/requeue`, { queue });
      reload();
    } catch {
      // Error is visible to the operator as a toast on the shared client;
      // refresh anyway so the row reflects reality.
      reload();
    } finally {
      setBusy(null);
    }
  };

  return (
    <Panel>
      <div className="px-5 pt-4 flex items-center justify-between">
        <PanelTitle>{t('wsReliability.integrations.deadLetter')}</PanelTitle>
      </div>
      <div className="px-5 py-3 flex flex-wrap items-center gap-2">
        <select
          value={queue}
          onChange={(e) => setQueue(e.target.value)}
          className="px-3 py-1.5 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white focus:outline-none focus:border-line-purple-500"
        >
          {QUEUE_KEYS.map((q) => <option key={q} value={q}>{q}</option>)}
        </select>
        <button
          type="button"
          onClick={reload}
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md text-sm text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 hover:bg-gray-200 dark:hover:bg-gray-700"
        >
          <RefreshCw size={14} /> {t('common.refresh')}
        </button>
      </div>
      {loading && <p className="px-5 pb-5 text-sm text-fg-gray-muted">{t('common.loading')}</p>}
      {error && <div className="px-5 pb-5"><AdminErrorState onRetry={reload} /></div>}
      {!loading && !error && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <TableHead columns={[
              t('wsReliability.integrations.jobId'),
              t('wsReliability.integrations.reason'),
              t('wsReliability.integrations.action'),
            ]} />
            <tbody>
              {(data || []).map((job) => (
                <tr key={job.id || job.jobId} className="border-b border-gray-200 dark:border-gray-800 last:border-0">
                  <td className="px-5 py-3 font-mono text-gray-700 dark:text-gray-200 text-xs">{job.id || job.jobId}</td>
                  <td className="px-5 py-3 text-fg-gray dark:text-gray-400 max-w-md truncate">{job.error || job.reason || '-'}</td>
                  <td className="px-5 py-3">
                    <button
                      type="button"
                      disabled={busy === (job.id || job.jobId)}
                      onClick={() => requeue(job.id || job.jobId)}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium text-on-solid bg-solid-purple hover:bg-solid-purple-hover disabled:opacity-85"
                    >
                      {busy === (job.id || job.jobId)
                        ? <Loader2 size={13} className="animate-spin" />
                        : <RotateCcw size={13} />}
                      {t('wsReliability.integrations.requeue')}
                    </button>
                  </td>
                </tr>
              ))}
              {(!data || data.length === 0) && (
                <tr><td colSpan={3} className="px-5 py-8 text-center text-fg-gray-muted">{t('wsReliability.integrations.noDeadLetter')}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function WebhookRetryPanel() {
  const { t } = useTranslation();
  const [deliveryId, setDeliveryId] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const retry = async (e) => {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      const { data } = await adminApi.post(`/admin/ops/webhooks/${deliveryId.trim()}/retry`);
      setResult({ ok: true, message: t('wsReliability.integrations.retryOk') });
      setDeliveryId('');
    } catch (err) {
      setResult({ ok: false, message: err.response?.data?.error || t('wsReliability.integrations.retryFailed') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel className="p-5">
      <PanelTitle>{t('wsReliability.integrations.webhookRetry')}</PanelTitle>
      <p className="text-sm text-fg-gray dark:text-gray-400 mt-1 mb-4">{t('wsReliability.integrations.webhookRetryNote')}</p>
      <form onSubmit={retry} className="flex flex-col sm:flex-row gap-2">
        <input
          value={deliveryId}
          onChange={(e) => setDeliveryId(e.target.value)}
          placeholder="delivery UUID"
          className="flex-1 px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white placeholder:text-fg-gray-muted font-mono focus:outline-none focus:border-line-purple-500"
        />
        <button
          type="submit"
          disabled={busy || !deliveryId.trim()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium text-on-solid bg-solid-purple hover:bg-solid-purple-hover disabled:opacity-85"
        >
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
          {t('wsReliability.integrations.retry')}
        </button>
      </form>
      {result && (
        <p className={`mt-3 text-sm ${result.ok ? 'text-fg-green-muted' : 'text-fg-red-muted'}`}>{result.message}</p>
      )}
    </Panel>
  );
}

function IntegrationsTab() {
  return (
    <div className="space-y-4">
      <HealthSummary />
      <DeadLetterPanel />
      <WebhookRetryPanel />
    </div>
  );
}

// ── Budgets tab ─────────────────────────────────────────────────────────────

function BudgetsTab() {
  const { t } = useTranslation();
  const { data, loading, error, reload } = useAbortableFetch(async (signal) => {
    const { data: body } = await adminApi.get('/admin/super/reliability/budgets', { signal });
    return body.budgets || [];
  }, []);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-fg-gray dark:text-gray-400">{t('wsReliability.budgets.note')}</p>
        <button
          type="button"
          onClick={reload}
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md text-sm text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 hover:bg-gray-200 dark:hover:bg-gray-700"
        >
          <RefreshCw size={15} /> {t('common.refresh')}
        </button>
      </div>
      {loading && <p className="text-sm text-fg-gray-muted">{t('common.loading')}</p>}
      {error && <AdminErrorState onRetry={reload} />}
      {!loading && !error && (
        <Panel>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <TableHead columns={[
                t('wsReliability.budgets.name'),
                t('wsReliability.budgets.maxConcurrent'),
                t('wsReliability.budgets.active'),
                t('wsReliability.budgets.queued'),
                t('wsReliability.budgets.queueTimeout'),
                t('wsReliability.budgets.statementTimeout'),
              ]} />
              <tbody>
                {(data || []).map((b) => (
                  <tr key={b.name} className="border-b border-gray-200 dark:border-gray-800 last:border-0">
                    <td className="px-5 py-3 font-medium text-gray-900 dark:text-white">{b.name}</td>
                    <td className="px-5 py-3 text-gray-700 dark:text-gray-300">{b.config?.maxConcurrent ?? '-'}</td>
                    <td className="px-5 py-3">
                      <span className={`px-2 py-0.5 text-xs rounded-full font-medium ${
                        (b.state?.active ?? 0) >= (b.config?.maxConcurrent ?? Infinity)
                          ? 'bg-surf-red-900 text-fg-red'
                          : 'bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300'
                      }`}>
                        {b.state?.active ?? '-'}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-gray-700 dark:text-gray-300">{b.state?.queued ?? '-'}</td>
                    <td className="px-5 py-3 text-fg-gray dark:text-gray-400">{b.config?.queueTimeoutMs != null ? `${b.config.queueTimeoutMs} ms` : '-'}</td>
                    <td className="px-5 py-3 text-fg-gray dark:text-gray-400">{b.config?.statementTimeoutMs != null ? `${b.config.statementTimeoutMs} ms` : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}

// ── Workers tab ─────────────────────────────────────────────────────────────
// Domain 7 #15: fleet worker heartbeats, read-only. The endpoint note says
// it plainly, and so does this tab: the state is per-process and resets on
// restart, so an empty list in dedicated-worker mode means "not this
// process", not "no workers".

function WorkersTab() {
  const { t } = useTranslation();
  const { data, loading, error, reload } = useAbortableFetch(async (signal) => {
    const { data: body } = await adminApi.get('/admin/super/reliability/fleet-workers', { signal });
    return body || { workers: [] };
  }, []);

  const workers = data?.workers || [];
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-fg-gray dark:text-gray-400">{t('wsReliability.workers.note')}</p>
        <button
          type="button"
          onClick={reload}
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md text-sm text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 hover:bg-gray-200 dark:hover:bg-gray-700"
        >
          <RefreshCw size={15} /> {t('common.refresh')}
        </button>
      </div>
      {loading && <p className="text-sm text-fg-gray-muted">{t('common.loading')}</p>}
      {error && <AdminErrorState onRetry={reload} />}
      {!loading && !error && workers.length === 0 && (
        <p className="text-sm text-fg-gray-muted">{t('wsReliability.workers.empty')}</p>
      )}
      {!loading && !error && workers.length > 0 && (
        <Panel>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <TableHead columns={[
                t('wsReliability.workers.worker'),
                t('wsReliability.workers.lastRun'),
                t('wsReliability.workers.lastSuccess'),
                t('wsReliability.workers.lastOutcome'),
                t('wsReliability.workers.skips'),
                t('wsReliability.workers.failures'),
                t('wsReliability.workers.interval'),
              ]} />
              <tbody>
                {workers.map((w) => (
                  <tr key={w.worker} className="border-b border-gray-200 dark:border-gray-800 last:border-0">
                    <td className="px-5 py-3 font-medium text-gray-900 dark:text-white">{w.worker}</td>
                    <td className="px-5 py-3 text-gray-700 dark:text-gray-300">{ts(w.lastRunAt)}</td>
                    <td className="px-5 py-3 text-gray-700 dark:text-gray-300">{ts(w.lastSuccessAt)}</td>
                    <td className="px-5 py-3 text-gray-700 dark:text-gray-300">{w.lastOutcome || '-'}</td>
                    <td className="px-5 py-3 text-gray-700 dark:text-gray-300">{w.consecutiveSkips ?? '-'}</td>
                    <td className="px-5 py-3 text-gray-700 dark:text-gray-300">{w.consecutiveFailures ?? '-'}</td>
                    <td className="px-5 py-3 text-fg-gray dark:text-gray-400">{w.intervalMs != null ? `${Math.round(w.intervalMs / 1000)}s` : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}


// ── Encryption tab ──────────────────────────────────────────────────────────
// Keyring status and rotation sweep progress. The API returns key ids and
// counts only; key material and plaintext never reach this surface.

function EncryptionTab() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState(null);
  const { data, loading, error, reload } = useAbortableFetch(async (signal) => {
    const { data: body } = await adminApi.get('/monitoring/encryption-rotation', { signal });
    return body || null;
  }, []);
  const remainder = useAbortableFetch(async (signal) => {
    const { data: body } = await adminApi.get('/monitoring/encryption-remainder', { signal });
    return body || null;
  }, []);
  const runSweep = async (dryRun) => {
    setBusy(dryRun ? 'dry' : 'sweep');
    setResult(null);
    try {
      const { data: body } = await adminApi.post('/monitoring/encryption-rotation/sweep', { dryRun });
      setResult(body);
      reload();
    } catch {
      setResult({ error: true });
    } finally {
      setBusy('');
    }
  };
  const totals = data?.totals || {};
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-sm text-fg-gray dark:text-gray-400">{t('wsReliability.encryption.note')}</p>
        <div className="flex gap-2">
          <button type="button" disabled={Boolean(busy)} onClick={() => runSweep(true)}
            className="px-3 py-1.5 rounded-md text-sm text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-85">
            {busy === 'dry' ? t('wsReliability.encryption.running') : t('wsReliability.encryption.dryRun')}
          </button>
          <button type="button" disabled={Boolean(busy)} onClick={() => runSweep(false)}
            className="px-3 py-1.5 rounded-md text-sm text-on-solid bg-solid-purple hover:bg-solid-purple-hover disabled:opacity-85">
            {busy === 'sweep' ? t('wsReliability.encryption.running') : t('wsReliability.encryption.runSweep')}
          </button>
          <button type="button" onClick={reload}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md text-sm text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 hover:bg-gray-200 dark:hover:bg-gray-700">
            <RefreshCw size={15} /> {t('common.refresh')}
          </button>
        </div>
      </div>
      {loading && <p className="text-sm text-fg-gray-muted">{t('common.loading')}</p>}
      {error && <AdminErrorState onRetry={reload} />}
      {!loading && !error && data && (
        <>
          <Panel>
            <div className="px-5 py-4 space-y-1 text-sm text-gray-700 dark:text-gray-300">
              <p>{t('wsReliability.encryption.mode')}: <span className="font-medium">{data.keyring?.mode || '-'}</span>
                {' · '}{t('wsReliability.encryption.kekSource')}: <span className="font-medium">{data.keyring?.kekSource || '-'}</span></p>
              {data.keyring?.bootstrap && (
                <p className="text-amber-600 dark:text-amber-400">{t('wsReliability.encryption.bootstrapWarning')}</p>
              )}
              <p>
                {t('wsReliability.encryption.legacyV1')}: <span className="font-medium">{totals.v1 ?? '-'}</span>
                {' · '}{t('wsReliability.encryption.active')}: <span className="font-medium">{totals.active ?? '-'}</span>
                {' · '}{t('wsReliability.encryption.retired')}: <span className="font-medium">{totals.retired ?? '-'}</span>
                {' · '}{t('wsReliability.encryption.unknown')}: <span className="font-medium">{totals.unknown ?? '-'}</span>
                {' · '}{data.zeroV1 ? t('wsReliability.encryption.zeroV1') : t('wsReliability.encryption.v1Remain')}
              </p>
              {result && !result.error && (
                <>
                  <p>{t('wsReliability.encryption.converted')}: <span className="font-medium">{result.converted ?? 0}</span>
                    {' · '}{t('wsReliability.encryption.errors')}: <span className="font-medium">{result.errors ?? 0}</span></p>
                  <p>{t('wsReliability.encryption.bearerTokensRemaining')}: <span className="font-medium">{result.plaintextSecrets?.surfaces?.bearerTokens?.remainingPlaintext ?? '-'}</span>
                    {' · '}{t('wsReliability.encryption.contactBlindIndexesRemaining')}: <span className="font-medium">{result.plaintextSecrets?.surfaces?.contactBlindIndexes?.remainingPlaintext ?? '-'}</span>
                    {' · '}{t('wsReliability.encryption.contactEncryptionRemaining')}: <span className="font-medium">{result.plaintextSecrets?.surfaces?.contactEncryption?.remainingPlaintext ?? '-'}</span>
                    {' · '}{t('wsReliability.encryption.userContactBlindIndexesRemaining')}: <span className="font-medium">{result.plaintextSecrets?.surfaces?.userContactBlindIndexes?.remainingPlaintext ?? '-'}</span></p>
                  {result.plaintextSecrets?.surfaces?.bearerTokens?.bySurface && (
                    <p>{t('wsReliability.encryption.bearerSurfacesRemaining')}:{' '}
                      {Object.entries(result.plaintextSecrets.surfaces.bearerTokens.bySurface)
                        .map(([surface, counts]) => `${surface} ${counts?.remainingPlaintext ?? '-'}`)
                        .join(' · ')}</p>
                  )}
                </>
              )}
              {result?.error && <p className="text-red-600 dark:text-red-400">{t('wsReliability.encryption.sweepFailed')}</p>}
            </div>
          </Panel>
          <Panel>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <TableHead columns={[
                  t('wsReliability.encryption.column'),
                  t('wsReliability.encryption.purpose'),
                  t('wsReliability.encryption.activeKey'),
                  t('wsReliability.encryption.legacyV1'),
                  t('wsReliability.encryption.active'),
                  t('wsReliability.encryption.retired'),
                ]} />
                <tbody>
                  {(data.columns || []).map((c) => (
                    <tr key={`${c.table}.${c.column}`} className="border-b border-gray-200 dark:border-gray-800 last:border-0">
                      <td className="px-5 py-3 font-medium text-gray-900 dark:text-white">{c.table}.{c.column}</td>
                      <td className="px-5 py-3 text-gray-700 dark:text-gray-300">{c.purpose}</td>
                      <td className="px-5 py-3 text-gray-700 dark:text-gray-300">{c.activeKeyId}</td>
                      <td className="px-5 py-3 text-gray-700 dark:text-gray-300">{c.v1}</td>
                      <td className="px-5 py-3 text-gray-700 dark:text-gray-300">{c.active}</td>
                      <td className="px-5 py-3 text-gray-700 dark:text-gray-300">{c.retired}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      )}
      {remainder.loading && <p className="text-sm text-fg-gray-muted">{t('common.loading')}</p>}
      {remainder.error && <AdminErrorState onRetry={remainder.reload} />}
      {!remainder.loading && !remainder.error && remainder.data && (
        <Panel>
          <PanelTitle>{t('wsReliability.encryption.remainderTitle')}</PanelTitle>
          <p className="px-5 pt-1 text-sm text-fg-gray dark:text-gray-400">
            {t('wsReliability.encryption.remainderNote')}
            {' '}{t('wsReliability.encryption.remainderDebt')}:{' '}
            <span className="font-medium">{remainder.data.totals?.plaintextDebtColumns ?? '-'}</span>
            {' · '}{t('wsReliability.encryption.remainderJsonb')}:{' '}
            <span className="font-medium">{remainder.data.totals?.jsonbDebtColumns ?? '-'}</span>
            {' · '}{t('wsReliability.encryption.blindIndexKey')}:{' '}
            <span className="font-medium">{remainder.data.blindIndexKeySource || '-'}</span>
          </p>
          <div className="overflow-x-auto mt-2">
            <table className="w-full text-sm">
              <TableHead columns={[
                t('wsReliability.encryption.remainderPhase'),
                t('wsReliability.encryption.remainderSpec'),
                t('wsReliability.encryption.remainderDebtColumns'),
                t('wsReliability.encryption.remainderAcceptance'),
              ]} />
              <tbody>
                {(remainder.data.phases || []).map((phase) => (
                  <tr key={phase.id} className="border-b border-gray-200 dark:border-gray-800 last:border-0">
                    <td className="px-5 py-3 font-medium text-gray-900 dark:text-white">{phase.title}</td>
                    <td className="px-5 py-3 text-gray-700 dark:text-gray-300">{phase.specSection}</td>
                    <td className="px-5 py-3 text-gray-700 dark:text-gray-300">
                      {phase.hostSide ? t('wsReliability.encryption.remainderHostSide') : phase.debtColumns}
                    </td>
                    <td className="px-5 py-3 text-gray-700 dark:text-gray-300">{phase.acceptance}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}

// ── page ────────────────────────────────────────────────────────────────────

const TAB_META = {
  releases:     { icon: Rocket,    labelKey: 'wsReliability.tabs.releases' },
  migrations:   { icon: GitBranch, labelKey: 'wsReliability.tabs.migrations' },
  integrations: { icon: Plug,      labelKey: 'wsReliability.tabs.integrations' },
  budgets:      { icon: Gauge,     labelKey: 'wsReliability.tabs.budgets' },
  workers:      { icon: Activity,  labelKey: 'wsReliability.tabs.workers' },
  encryption:   { icon: KeyRound,  labelKey: 'wsReliability.tabs.encryption' },
};

export default function ReliabilityPage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState('releases');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-gray-900 dark:text-white">{t('wsReliability.title')}</h1>
        <p className="text-sm text-fg-gray dark:text-gray-400 mt-1">{t('wsReliability.subtitle')}</p>
      </div>

      <div className="flex gap-1 border-b border-gray-200 dark:border-gray-800">
        {TABS.map((key) => {
          const { icon: Icon, labelKey } = TAB_META[key];
          const active = tab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition ${
                active
                  ? 'border-line-purple-500 text-gray-900 dark:text-white'
                  : 'border-transparent text-fg-gray dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
              }`}
            >
              <Icon size={16} /> {t(labelKey)}
            </button>
          );
        })}
      </div>

      {tab === 'releases' && <ReleasesTab />}
      {tab === 'migrations' && <MigrationsTab />}
      {tab === 'integrations' && <IntegrationsTab />}
      {tab === 'budgets' && <BudgetsTab />}
      {tab === 'workers' && <WorkersTab />}
      {tab === 'encryption' && <EncryptionTab />}
    </div>
  );
}
