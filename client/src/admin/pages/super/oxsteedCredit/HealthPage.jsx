import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Power,
  RefreshCw,
  Snowflake,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../../lib/adminApi';
import { safeCreditErrorMessage } from '../../../../lib/creditErrors';
import {
  Badge,
  CreditSubNav,
  CREDIT_WORKER_NAMES,
  dateTime,
  useCreditPageState,
  workerDisplayName,
  workerResultSummary,
} from './shared';

function CreditWorkerHealth({ heartbeats }) {
  const { t } = useTranslation('credit');
  const rows = CREDIT_WORKER_NAMES.map((jobName) => ({ jobName, heartbeat: heartbeats?.[jobName] || {} }));
  const isFailed = (heartbeat) => Boolean(heartbeat.lastError) || heartbeat.stale === true || Number(heartbeat.consecutiveFailures || 0) > 0;
  const hasFailure = rows.some(({ heartbeat }) => isFailed(heartbeat));
  const hasAwaiting = rows.some(({ heartbeat }) => !heartbeat.lastRunAt);
  const needsAttention = hasFailure || hasAwaiting;
  const panelStatus = hasFailure ? t('adminWorkerNeedsAttention') : hasAwaiting ? t('adminWorkerAwaitingCheckpoints') : t('adminWorkerNoActiveFailures');
  return <section className={`rounded-2xl border p-4 sm:p-5 ${hasFailure ? 'border-line-red-500/65 bg-red-500/10' : hasAwaiting ? 'border-line-amber-500/65 bg-amber-500/9' : 'border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111318]'}`}>
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-sky">{t('adminWorkerHealth')}</p><h2 className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{t('adminCreditMaintenanceWorkers')}</h2><p className="mt-1 text-xs leading-5 text-fg-gray-muted">{t('adminWorkerHealthDescription')}</p></div><span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] ${hasFailure ? 'border-line-red-500/65 bg-red-500/10 text-fg-red' : hasAwaiting ? 'border-line-amber-500/65 bg-amber-500/10 text-fg-amber' : 'border-line-emerald-500/65 bg-emerald-500/10 text-fg-emerald'}`}>{needsAttention ? <AlertTriangle className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}{panelStatus}</span></div>
    <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">{rows.map(({ jobName, heartbeat }) => { const failed = isFailed(heartbeat); const awaiting = !heartbeat.lastRunAt; const resultSummary = workerResultSummary(heartbeat.lastResult, t); return <div key={jobName} className={`rounded-xl border p-3 ${failed ? 'border-line-red-500/60 bg-red-500/11' : awaiting ? 'border-line-amber-500/55 bg-amber-500/9' : 'border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40'}`}><div className="flex items-start justify-between gap-3"><p className="text-sm font-semibold text-gray-900 dark:text-white">{workerDisplayName(jobName, t)}</p><span className={`inline-flex shrink-0 rounded-full border px-2 py-1 text-[9px] font-bold uppercase tracking-[0.12em] ${failed ? 'border-line-red-500/65 bg-red-500/10 text-fg-red' : awaiting ? 'border-line-amber-500/65 bg-amber-500/10 text-fg-amber' : 'border-line-emerald-500/65 bg-emerald-500/10 text-fg-emerald'}`}>{failed ? t('adminWorkerFailed') : awaiting ? t('adminWorkerAwaitingRun') : t('adminWorkerHealthy')}</span></div><div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3"><div><p className="text-[10px] uppercase tracking-[0.12em] text-fg-gray">{t('adminWorkerLastRun')}</p><p className="mt-1 text-gray-700 dark:text-gray-300">{dateTime(heartbeat.lastRunAt)}</p></div><div><p className="text-[10px] uppercase tracking-[0.12em] text-fg-gray">{t('adminWorkerLastSuccess')}</p><p className="mt-1 text-gray-700 dark:text-gray-300">{dateTime(heartbeat.lastSuccessAt)}</p></div><div><p className="text-[10px] uppercase tracking-[0.12em] text-fg-gray">{t('adminWorkerFailuresRuns')}</p><p className={`mt-1 font-semibold ${failed ? 'text-fg-red' : 'text-gray-700 dark:text-gray-300'}`}>{Number(heartbeat.consecutiveFailures || 0)} / {Number(heartbeat.runCount || 0)}</p></div></div>{resultSummary && <p className="mt-3 break-words text-[11px] text-fg-gray-muted">{t('adminWorkerLastResult')}: {resultSummary}</p>}{heartbeat.lastError && <p className="mt-3 break-words rounded-lg border border-line-red-500/55 bg-red-500/11 px-3 py-2 text-xs text-fg-red">{heartbeat.lastError}</p>}</div>; })}</div>
  </section>;
}

function CreditRailPrerequisites({ prerequisites }) {
  const { t } = useTranslation('credit');
  const checks = [
    [t('adminSharedRedis'), prerequisites.sharedRedisConfigured, t('adminSharedRedisDetail')],
    [t('adminDedicatedLedgerKey'), prerequisites.dedicatedLedgerSecretConfigured, t('adminDedicatedLedgerKeyDetail')],
    [t('adminLedgerKeyConfiguration'), prerequisites.ledgerKeyConfigurationValid, t('adminLedgerKeyConfigurationDetail')],
    [t('adminServerErrorMonitoring'), prerequisites.serverErrorMonitoringConfigured, t('adminServerErrorMonitoringDetail')],
  ];
  const ready = prerequisites.readyForProductionActivation === true;
  return <section className={`rounded-2xl border p-4 sm:p-5 ${ready ? 'border-line-emerald-500/60 bg-emerald-500/9' : 'border-line-amber-500/60 bg-amber-500/9'}`}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-sky">{t('adminActivationReadiness')}</p><h2 className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{t('adminProductionPrerequisites')}</h2><p className="mt-1 max-w-3xl text-xs leading-5 text-fg-gray-muted">{t('adminProductionPrerequisitesDescription')}</p></div>
      <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] ${ready ? 'border-line-emerald-500/65 bg-emerald-500/10 text-fg-emerald' : 'border-line-amber-500/65 bg-amber-500/10 text-fg-amber'}`}>{ready ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}{ready ? t('adminInfrastructureReady') : t('adminNotReady')}</span>
    </div>
    <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">{checks.map(([label, passed, detail]) => <div key={label} className={`rounded-xl border p-3 ${passed ? 'border-line-emerald-500/55 bg-emerald-500/9' : 'border-line-red-500/55 bg-red-500/9'}`}><div className="flex items-center justify-between gap-2"><strong className="text-sm text-gray-900 dark:text-white">{label}</strong>{passed ? <CheckCircle2 className="h-4 w-4 text-fg-emerald" /> : <AlertTriangle className="h-4 w-4 text-fg-red" />}</div><p className="mt-2 text-[11px] leading-5 text-fg-gray-muted">{detail}</p><p className={`mt-2 text-[10px] font-bold uppercase tracking-[0.14em] ${passed ? 'text-fg-emerald' : 'text-fg-red'}`}>{passed ? t('adminPass') : t('adminActionRequired')}</p></div>)}</div>
  </section>;
}

export default function OxsteedCreditHealthPage() {
  const { t } = useTranslation('credit');
  const { loading, setLoading, busy, setBusy, error, setError, notice, setNotice, idempotencyKeysRef, loadRequestRef } = useCreditPageState();
  const [overview, setOverview] = useState(null);
  const [rail, setRail] = useState(null);
  const [railFreezeReason, setRailFreezeReason] = useState('');
  const [railReason, setRailReason] = useState('');

  const notificationHealth = overview?.notificationHealth || { pending: 0, sending: 0, failed: 0, oldestPendingAt: null, backlogStale: false, backlogStaleAfterMinutes: 15, oldestFailedAt: null, failedNotifications: [], workerHeartbeat: {} };
  const workerHeartbeats = overview?.workerHeartbeats && typeof overview.workerHeartbeats === 'object'
    ? overview.workerHeartbeats
    : { [CREDIT_WORKER_NAMES[0]]: notificationHealth.workerHeartbeat || {} };

  const load = useCallback(async ({ quiet = false } = {}) => {
    const requestId = ++loadRequestRef.current;
    if (!quiet) setLoading(true);
    setError('');
    try {
      const [overviewResponse, railResponse] = await Promise.all([
        adminApi.get('/admin/super/oxsteed-credit/overview'),
        adminApi.get('/admin/super/oxsteed-credit/rail'),
      ]);
      if (requestId !== loadRequestRef.current) return;
      setOverview(overviewResponse.data || null);
      setRail(railResponse.data?.rail || null);
    } catch (err) {
      if (requestId === loadRequestRef.current) setError(safeCreditErrorMessage(err, t('adminLoadFailed')));
    } finally {
      if (requestId === loadRequestRef.current) setLoading(false);
    }
  }, [t]);

  useEffect(() => { load(); }, [load]);

  const updateRail = async (event) => {
    event.preventDefault();
    if (!rail || !railReason.trim()) return setError(t('adminRailReasonRequired'));
    const expectedEnabled = rail.enabled === true;
    setBusy(true); setNotice(''); setError('');
    try {
      const response = await adminApi.post('/admin/super/oxsteed-credit/rail', { enabled: !expectedEnabled, expectedEnabled, reason: railReason.trim() });
      setRail(response.data?.rail || rail);
      setRailReason('');
      setNotice(response.data?.rail?.enabled ? t('adminRailEnabled') : t('adminRailSuspended'));
      await load({ quiet: true });
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminRailStatusFailed')));
    } finally { setBusy(false); }
  };
  const freezeRail = async (event) => {
    event.preventDefault();
    if (!railFreezeReason.trim()) return setError(t('adminRailReasonRequired'));
    setBusy(true); setNotice(''); setError('');
    try {
      const response = await adminApi.post('/admin/super/oxsteed-credit/rail/freeze', { reason: railFreezeReason.trim() });
      setRail((current) => current ? { ...current, frozen: true, freeze: response.data?.freeze || current.freeze } : current);
      setRailFreezeReason('');
      setNotice(t('adminRailFrozen'));
      await load({ quiet: true });
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminRailFreezeFailed')));
    } finally { setBusy(false); }
  };
  const unfreezeRail = async (event) => {
    event.preventDefault();
    if (!railFreezeReason.trim()) return setError(t('adminRailReasonRequired'));
    setBusy(true); setNotice(''); setError('');
    try {
      await adminApi.post('/admin/super/oxsteed-credit/rail/unfreeze', { reason: railFreezeReason.trim() });
      setRail((current) => current ? { ...current, frozen: false, freeze: null } : current);
      setRailFreezeReason('');
      setNotice(t('adminRailUnfrozen'));
      await load({ quiet: true });
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminRailUnfreezeFailed')));
    } finally { setBusy(false); }
  };
  return (
    <>
      <main className="mx-auto w-full max-w-[1500px] space-y-6 pb-10">
        <CreditSubNav />
      <header className="rounded-3xl border border-gray-200 dark:border-gray-800 bg-gradient-to-br from-surf-hex-17131d via-surf-hex-111318 to-surf-hex-101923 p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="max-w-3xl">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-orange-muted">{t('adminSuperAdmin')}</p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight text-gray-900 dark:text-white sm:text-3xl">{t('adminCreditHealthTitle')}</h1>
            <p className="mt-2 text-sm leading-6 text-fg-gray dark:text-gray-400">{t('adminCreditHealthDescription')}</p>
          </div>
          <button type="button" onClick={() => load({ quiet: true })} disabled={loading || busy} className="inline-flex items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white/70 dark:bg-gray-900/70 px-4 py-3 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85"><RefreshCw className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} /> {t('adminRefresh')}</button>
        </div>
      </header>
      {error && <div role="alert" aria-live="assertive" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-red-500/65 bg-red-500/12 px-4 py-3 text-sm text-fg-red"><span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 shrink-0" />{error}</span><button type="button" onClick={() => load({ quiet: true })} disabled={loading || busy} className="rounded-lg border border-line-red-400/65 px-3 py-2 text-xs font-semibold text-fg-red-strong hover:bg-red-500/10 disabled:opacity-85">{t('adminRetryDashboard')}</button></div>}
      {notice && <div className="flex items-center gap-2 rounded-xl border border-line-emerald-500/65 bg-emerald-500/12 px-4 py-3 text-sm text-fg-emerald"><CheckCircle2 className="h-4 w-4 shrink-0" />{notice}</div>}
      <section className="rounded-2xl border border-line-amber-500/60 bg-amber-500/10 p-4 sm:p-5"><div className="flex flex-wrap items-start justify-between gap-4"><div className="max-w-3xl"><p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-amber">{t('adminEmergencyControl')}</p><h2 className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{t('adminCreditRail')}</h2><p className="mt-1 text-xs leading-5 text-fg-gray dark:text-gray-400">{t('adminCreditRailDescription')}</p></div><Badge status={rail ? (rail.enabled ? 'enabled' : 'suspended') : 'unknown'} /></div>{rail?.frozen && <div role="alert" className="mt-4 flex flex-wrap items-start gap-3 rounded-xl border border-line-red-500/65 bg-red-500/12 px-4 py-3 text-sm text-fg-red"><Snowflake className="mt-0.5 h-4 w-4 shrink-0" /><div><strong>{t('adminRailFrozenBanner')}</strong><p className="mt-1 text-xs text-fg-red/80">{t('adminRailFreezeReasonLabel')}: {rail.freeze?.reason || t('adminUnknown')}</p>{rail.freeze?.incidentRef && <p className="mt-1 font-mono text-[11px] text-fg-red/70">{rail.freeze.incidentRef}</p>}<p className="mt-1 text-[11px] text-fg-red/70">{t('adminRailFrozenAt')} {dateTime(rail.freeze?.frozenAt)}</p></div></div>}<form onSubmit={rail?.frozen ? unfreezeRail : freezeRail} className="mt-4 flex flex-col gap-3 border-t border-line-amber-500/50 pt-4 sm:flex-row sm:items-end"><label className="min-w-0 flex-1"><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminRequiredAuditReason')}</span><input value={railFreezeReason} onChange={(event) => setRailFreezeReason(event.target.value)} maxLength={1000} placeholder={rail?.frozen ? t('adminUnfreezeRailPlaceholder') : t('adminFreezeRailPlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-amber-300" /></label><button type="submit" disabled={!rail || busy || !railFreezeReason.trim()} className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold text-on-solid disabled:opacity-85 ${rail?.frozen ? 'bg-solid-emerald hover:bg-solid-emerald-hover' : 'bg-solid-red hover:bg-solid-red-hover'}`}><Snowflake className="h-4 w-4" />{rail?.frozen ? t('adminUnfreezeRail') : t('adminFreezeRail')}</button></form><form onSubmit={updateRail} className="mt-4 flex flex-col gap-3 border-t border-line-amber-500/50 pt-4 sm:flex-row sm:items-end"><label className="min-w-0 flex-1"><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminRequiredAuditReason')}</span><input value={railReason} onChange={(event) => setRailReason(event.target.value)} maxLength={1000} placeholder={rail?.enabled ? t('adminSuspendRailPlaceholder') : t('adminEnableRailPlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-amber-300" /></label><button type="submit" disabled={!rail || busy || !railReason.trim()} className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold text-on-solid disabled:opacity-85 ${rail?.enabled ? 'bg-solid-amber hover:bg-solid-amber-hover' : 'bg-solid-emerald hover:bg-solid-emerald-hover'}`}><Power className="h-4 w-4" />{rail?.enabled ? t('adminSuspendRail') : t('adminEnableRail')}</button></form></section>
      {rail?.prerequisites && <CreditRailPrerequisites prerequisites={rail.prerequisites} />}
      <CreditWorkerHealth heartbeats={workerHeartbeats} />
      </main>
    </>
  );
}
