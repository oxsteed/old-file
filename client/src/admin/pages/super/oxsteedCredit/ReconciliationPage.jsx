import { useHasGrant } from '../../../lib/GrantGuard';
import '../../../../styles/CreditAdminExperience.css';
import './CreditGovernanceExperience.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  History,
  RefreshCw,
  Snowflake,
} from 'lucide-react';
import { exactAdminInteger, formatAdminMinor, formatReportedInteger } from '../../../lib/creditAdminAmounts';
import { useAuth } from '../../../../hooks/useAuth';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { adminRoute } from '../../../adminRouteManifest';
import adminApi from '../../../../lib/adminApi';
import { safeCreditErrorMessage } from '../../../../lib/creditErrors';
import {
  Badge,
  CreditSubNav,
  DEFAULT_CURRENCY_OPTIONS,
  IntegritySummary,
  Section,
  dateTime,
  useCreditPageState,
} from './shared';

function ReconciliationHistory({
  reconciliationRuns,
  reconciliationStatus,
  setReconciliationStatus,
  reconciliationCurrency,
  setReconciliationCurrency,
  currencyOptions,
  reconciliationPagination,
  loadingMoreReconciliationRuns,
  loading,
  error,
  busy,
  downloadReconciliationHistory,
  load,
}) {
  const { t, i18n } = useTranslation('credit');
  const money = (value,currency) => formatAdminMinor(value,currency,i18n.language);
  const completeIntegrity = data => data && ['invalidEntryHashes', 'invalidHashChains', 'invalidAccountHashHeads'].every(key => { const n = exactAdminInteger(data[key]); return n !== null && n >= 0n; });
  return <Section eyebrow="Reconciliation history" title="Ledger check history" detail="Every check is preserved as a separate operational record. Use the difference and entry counts to decide whether a settlement is safe to approve; no reconciliation action changes balances." action={<div className="flex flex-wrap items-center gap-2"><button type="button" onClick={downloadReconciliationHistory} disabled={loading || busy || !!error} className="inline-flex items-center gap-2 rounded-lg border border-line-emerald-500/65 px-3 py-2 text-xs font-semibold text-fg-emerald hover:bg-emerald-500/10 disabled:opacity-85"><Download className="h-3.5 w-3.5" /> {t('adminDownloadCsv')}</button><label className="flex items-center gap-2 text-xs font-semibold text-fg-gray-muted"><span>{t('adminStatus')}</span><select aria-label={t('adminReconciliationStatusFilter')} value={reconciliationStatus} onChange={(event) => setReconciliationStatus(event.target.value)} disabled={loading || busy} className="rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-200 outline-none focus:border-line-orange-400"><option value="">{t('adminAllStatuses')}</option><option value="balanced">{t('statusBalanced')}</option><option value="difference">{t('statusDifference')}</option><option value="failed">{t('statusFailed')}</option></select></label><label className="flex items-center gap-2 text-xs font-semibold text-fg-gray-muted"><span>{t('adminCurrency')}</span><select aria-label={t('adminReconciliationCurrencyFilter')} value={reconciliationCurrency} onChange={(event) => setReconciliationCurrency(event.target.value)} disabled={loading || busy} className="rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-200 outline-none focus:border-line-orange-400"><option value="all">{t('adminAllCurrencies')}</option>{currencyOptions.map((currency) => <option key={currency} value={currency}>{currency}</option>)}</select></label>{reconciliationPagination.hasMore && <button type="button" onClick={() => load({ quiet: true, appendReconciliationRuns: true, reconciliationOffset: reconciliationPagination.nextOffset || 0 })} disabled={loadingMoreReconciliationRuns || loading || busy} className="rounded-lg border border-line-sky-500/65 px-3 py-2 text-xs font-semibold text-fg-sky hover:bg-sky-500/10 disabled:opacity-85">{loadingMoreReconciliationRuns ? t('adminLoading') : t('adminLoadOlder')}</button>}</div>}>
    <div className="mt-5 ca-table-wrap ca-table-mobile">
<table className="ca-table text-sm"><thead className="bg-gray-50/70 dark:bg-gray-950/70 text-fg-gray-muted"><tr><th className="px-3 py-3 font-medium">{t('adminRun')}</th><th className="px-3 py-3 font-medium">{t('adminRequestedPeriod')}</th><th className="px-3 py-3 font-medium">{t('adminResult')}</th><th className="px-3 py-3 font-medium">{t('adminBalances')}</th><th className="px-3 py-3 font-medium">{t('adminScope')}</th></tr></thead><tbody className="divide-y divide-gray-200 dark:divide-gray-800">{loading ? <tr><td colSpan="5" role="status">{t('adminLoading')}</td></tr> : error ? <tr><td colSpan="5" role="alert">{error} <button type="button" className="ca-secondary" onClick={() => load()}>{t('adminRetry')}</button></td></tr> : !reconciliationRuns.length ? <tr><td colSpan="5" className="px-3 py-10 text-center text-fg-gray-muted">{t('adminNoReconciliationRuns')}</td></tr> : reconciliationRuns.map((run) => <tr key={run.id}><td data-label={t('adminRun')} className="px-3 py-3 text-fg-gray dark:text-gray-400">{dateTime(run.startedAt)}<p className="mt-1 font-mono text-[10px] text-gray-700">{run.id}</p></td><td data-label={t('adminRequestedPeriod')} className="px-3 py-3 text-fg-gray dark:text-gray-400">{dateTime(run.periodStart)}<br />{t('adminTo')} {dateTime(run.periodEnd)}</td><td data-label={t('adminResult')} className="px-3 py-3"><Badge status={run.status} /><p className="mt-1 text-fg-gray">{run.currencyCode} · {formatReportedInteger(run.accountCount,i18n.language)} {t('adminAccounts')} · {formatReportedInteger(run.entryCount,i18n.language)} {t('adminEntries')}</p>{completeIntegrity(run.metadata?.hashIntegrity) && <IntegritySummary integrity={run.metadata.hashIntegrity} />}</td><td data-label={t('adminBalances')} className="px-3 py-3 text-fg-gray dark:text-gray-400">{t('adminAccounts')} {money(run.accountBalanceCents, run.currencyCode)}<br />{t('adminJournal')} {money(run.journalBalanceCents, run.currencyCode)}<br /><strong className={exactAdminInteger(run.differenceCents) === 0n ? 'text-fg-emerald' : exactAdminInteger(run.differenceCents) === null ? 'text-fg-gray-muted' : 'text-fg-red'}>{t('adminDifference')} {money(run.differenceCents, run.currencyCode)}</strong></td><td data-label={t('adminScope')} className="px-3 py-3 text-fg-gray-muted">{run.metadata?.scope === 'all_time_ledger' ? t('adminAllTimeLedger') : t('adminRecordedScopeUnavailable')}</td></tr>)}</tbody></table></div>
  </Section>;
}

function ExternalReconciliationHistory({
  externalReconRuns,
  externalReconStatus,
  setExternalReconStatus,
  externalReconCurrency,
  setExternalReconCurrency,
  currencyOptions,
  externalReconPagination,
  loadingMoreExternalReconRuns,
  loading,
  error,
  busy,
  load,
  externalReconReason,
  setExternalReconReason,
  triggerExternalReconciliation,
  canTrigger,
}) {
  const { t, i18n } = useTranslation('credit');
  const findingCount = (run) => Array.isArray(run?.metadata?.findings) ? run.metadata.findings.length : null;
  return <Section eyebrow="External reconciliation" title="Stripe check history" detail="Each run compares the journal against Stripe top-ups, partner payouts, and partner commitments for the selected currency and period. A material finding freezes the Credit rail automatically; unfreeze it from the rail section only after the finding is resolved." action={<div className="flex flex-wrap items-center gap-2"><form onSubmit={triggerExternalReconciliation} className="flex flex-wrap items-center gap-2"><input aria-label={t('adminRequiredAuditReason')} value={externalReconReason} onChange={(event) => setExternalReconReason(event.target.value)} maxLength={1000} placeholder={t('adminReasonForReconciliationPlaceholder')} className="w-56 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-xs text-gray-700 dark:text-gray-200 outline-none placeholder:text-fg-gray focus:border-line-orange-400" /><button type="submit" disabled={!canTrigger || loading || busy || !!error || !externalReconReason.trim()} className="inline-flex items-center gap-2 rounded-lg bg-solid-sky px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-sky-hover disabled:opacity-85"><History className="h-3.5 w-3.5" /> {t('adminTriggerExternalReconciliation')}</button></form><label className="flex items-center gap-2 text-xs font-semibold text-fg-gray-muted"><span>{t('adminStatus')}</span><select aria-label={t('adminStatus')} value={externalReconStatus} onChange={(event) => setExternalReconStatus(event.target.value)} disabled={loading || busy} className="rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-200 outline-none focus:border-line-orange-400"><option value="">{t('adminAllStatuses')}</option><option value="completed">{t('statusCompleted')}</option><option value="completed_with_findings">{t('statusCompletedWithFindings')}</option><option value="running">{t('statusRunning')}</option><option value="failed">{t('statusFailed')}</option></select></label><label className="flex items-center gap-2 text-xs font-semibold text-fg-gray-muted"><span>{t('adminCurrency')}</span><select aria-label={t('adminCurrency')} value={externalReconCurrency} onChange={(event) => setExternalReconCurrency(event.target.value)} disabled={loading || busy} className="rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-200 outline-none focus:border-line-orange-400"><option value="all">{t('adminAllCurrencies')}</option>{currencyOptions.map((currency) => <option key={currency} value={currency}>{currency}</option>)}</select></label>{externalReconPagination.hasMore && <button type="button" onClick={() => load({ quiet: true, appendExternalReconRuns: true, externalReconOffset: externalReconPagination.nextOffset || 0 })} disabled={loadingMoreExternalReconRuns || loading || busy} className="rounded-lg border border-line-sky-500/65 px-3 py-2 text-xs font-semibold text-fg-sky hover:bg-sky-500/10 disabled:opacity-85">{loadingMoreExternalReconRuns ? t('adminLoading') : t('adminLoadOlder')}</button>}</div>}>
    <div className="mt-5 ca-table-wrap ca-table-mobile">
<table className="ca-table text-sm"><thead className="bg-gray-50/70 dark:bg-gray-950/70 text-fg-gray-muted"><tr><th className="px-3 py-3 font-medium">{t('adminRun')}</th><th className="px-3 py-3 font-medium">{t('adminRequestedPeriod')}</th><th className="px-3 py-3 font-medium">{t('adminResult')}</th><th className="px-3 py-3 font-medium">{t('adminTopups')}</th><th className="px-3 py-3 font-medium">{t('adminPayouts')}</th><th className="px-3 py-3 font-medium">{t('adminPartners')}</th><th className="px-3 py-3 font-medium">{t('adminRailFreeze')}</th></tr></thead><tbody className="divide-y divide-gray-200 dark:divide-gray-800">{loading ? <tr><td colSpan="7" role="status">{t('adminLoading')}</td></tr> : error ? <tr><td colSpan="7" role="alert">{error} <button type="button" className="ca-secondary" onClick={() => load()}>{t('adminRetry')}</button></td></tr> : !externalReconRuns.length ? <tr><td colSpan="7" className="px-3 py-10 text-center text-fg-gray-muted">{t('adminNoExternalReconciliationRuns')}</td></tr> : externalReconRuns.map((run) => <tr key={run.id}><td data-label={t('adminRun')} className="px-3 py-3 text-fg-gray dark:text-gray-400">{dateTime(run.startedAt)}<p className="mt-1 font-mono text-[10px] text-gray-700">{run.id}</p></td><td data-label={t('adminRequestedPeriod')} className="px-3 py-3 text-fg-gray dark:text-gray-400">{dateTime(run.periodStart)}<br />{t('adminTo')} {dateTime(run.periodEnd)}<p className="mt-1 text-fg-gray">{run.currencyCode}</p></td><td data-label={t('adminResult')} className="px-3 py-3"><Badge status={run.status} />{findingCount(run) > 0 && <p className={`mt-1 font-semibold ${run.material ? 'text-fg-red' : 'text-fg-amber'}`}>{findingCount(run)} {t('adminFindings')}{run.material ? ` · ${t('adminMaterial')}` : ''}</p>}{run.errorMessage && <p className="mt-1 break-all text-fg-red-muted">{run.errorMessage}</p>}</td><td data-label={t('adminTopups')} className="px-3 py-3 text-fg-gray dark:text-gray-400">{t('statusMatched')} {formatReportedInteger(run.topupsMatched,i18n.language)} / {formatReportedInteger(run.topupsChecked,i18n.language)}<p className="mt-1 text-fg-gray">{t('adminMissingInStripe')}: {formatReportedInteger(run.topupsMissingInStripe,i18n.language)} · {t('adminMissingInLedger')}: {formatReportedInteger(run.topupsMissingInLedger,i18n.language)}</p></td><td data-label={t('adminPayouts')} className="px-3 py-3 text-fg-gray dark:text-gray-400">{t('statusMatched')} {formatReportedInteger(run.payoutsMatched,i18n.language)} / {formatReportedInteger(run.payoutsChecked,i18n.language)}<p className="mt-1 text-fg-gray">{t('adminMissingInStripe')}: {formatReportedInteger(run.payoutsMissingInStripe,i18n.language)} · {t('statusReversed')}: {formatReportedInteger(run.payoutsReversedInStripe,i18n.language)}</p></td><td data-label={t('adminPartners')} className="px-3 py-3 text-fg-gray dark:text-gray-400">{t('statusMismatch')} {formatReportedInteger(run.partnerMismatches,i18n.language)} / {formatReportedInteger(run.partnerChecks,i18n.language)}</td><td data-label={t('adminRailFreeze')} className="px-3 py-3">{run.freezeEngaged ? <span className="inline-flex items-center gap-1 rounded-full border border-line-red-500/65 bg-red-500/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-fg-red"><Snowflake className="h-3 w-3" /> {t('adminRailFrozenBanner')}</span> : <span className="text-fg-gray">-</span>}</td></tr>)}</tbody></table></div>
  </Section>;
}

const emptyPagination = { limit: 50, offset: 0, hasMore: false, nextOffset: null };
function useHistory(endpoint, status, currency, t) {
  const scope = JSON.stringify([endpoint, status, currency]);
  const [state, setState] = useState({ scope: '', runs: [], pagination: emptyPagination, loading: true, error: '', loadingMore: false });
  const generation = useRef(0);
  const currentScope = useRef(scope); currentScope.current = scope;
  const load = useCallback(async (offset = 0) => {
    const id = ++generation.current;
    const append = offset > 0;
    setState(old => ({ scope, runs: append && old.scope === scope ? old.runs : [], pagination: append && old.scope === scope ? old.pagination : emptyPagination, error: '', loading: !append, loadingMore: append }));
    try {
      const params = { limit: 50, offset };
      if (status) params.status = status;
      if (currency !== 'all') params.currencyCode = currency;
      const response = await adminApi.get(endpoint, { params });
      if (id !== generation.current || currentScope.current !== scope) return;
      if (!Array.isArray(response.data?.runs)) throw new Error('Invalid reconciliation history response');
      setState(old => ({ scope, runs: append ? [...old.runs, ...response.data.runs] : response.data.runs, pagination: response.data.pagination || emptyPagination, error: '', loading: false, loadingMore: false }));
    } catch (err) {
      if (id === generation.current && currentScope.current === scope) setState(old => ({ ...old, error: safeCreditErrorMessage(err, t('adminLoadFailed')), loading: false, loadingMore: false }));
    }
  }, [scope, endpoint, status, currency, t]);
  useEffect(() => { load(); return () => { generation.current++; }; }, [load]);
  return { ...(state.scope === scope ? state : { runs: [], pagination: emptyPagination, loading: true, error: '', loadingMore: false }), load };
}

export default function OxsteedCreditReconciliationPage() {
  const { user } = useAuth();
  return <ReconciliationContent key={user?.id || 'unknown'} />;
}
function ReconciliationContent() {
  const grant = useHasGrant('manage_financials');
  const { t } = useTranslation('credit');
  const { loading, setLoading, busy, setBusy, error, setError, notice, setNotice, idempotencyKeysRef, loadRequestRef } = useCreditPageState();
  const [overview, setOverview] = useState(null);
  const [overviewError, setOverviewError] = useState('');
  const [reconciliationStatus, setReconciliationStatus] = useState('');
  const [reconciliationCurrency, setReconciliationCurrency] = useState('all');
  const [externalReconStatus, setExternalReconStatus] = useState('');
  const [externalReconCurrency, setExternalReconCurrency] = useState('all');
  const [externalReconReason, setExternalReconReason] = useState('');
  const actionLock = useRef(false);
  const currencyOptions = overview?.supportedCurrencies?.length ? overview.supportedCurrencies : DEFAULT_CURRENCY_OPTIONS;
  const ledger = useHistory('/admin/super/oxsteed-credit/reconciliation', reconciliationStatus, reconciliationCurrency, t);
  const external = useHistory('/admin/super/oxsteed-credit/external-reconciliation', externalReconStatus, externalReconCurrency, t);
  const loadOverview = useCallback(async () => {
    const requestId = ++loadRequestRef.current;
    setLoading(true); setOverview(null); setOverviewError('');
    try {
      const response = await adminApi.get('/admin/super/oxsteed-credit/overview');
      if (requestId !== loadRequestRef.current) return;
      if (!response.data || typeof response.data !== 'object') throw new Error('Invalid overview response');
      setOverview(response.data);
    } catch (err) {
      if (requestId === loadRequestRef.current) setOverviewError(safeCreditErrorMessage(err, t('adminLoadFailed')));
    } finally {
      if (requestId === loadRequestRef.current) setLoading(false);
    }
  }, [t, loadRequestRef, setLoading]);
  useEffect(() => { loadOverview(); return () => { loadRequestRef.current++; }; }, [loadOverview, loadRequestRef]);
  const load = async () => Promise.all([loadOverview(), ledger.load(), external.load()]);
  const loadLedger = ({ appendReconciliationRuns = false, reconciliationOffset = 0 } = {}) => ledger.load(appendReconciliationRuns ? reconciliationOffset : 0);
  const loadExternal = ({ appendExternalReconRuns = false, externalReconOffset = 0 } = {}) => external.load(appendExternalReconRuns ? externalReconOffset : 0);

  const triggerExternalReconciliation = async (event) => {
    event.preventDefault();
    if (!grant.allowed || grant.loading || actionLock.current || external.loading || external.error) return;
    if (!externalReconReason.trim()) return setError(t('adminRailReasonRequired'));
    actionLock.current = true; setBusy(true); setNotice(''); setError('');
    try {
      const response = await adminApi.post('/admin/super/oxsteed-credit/external-reconciliation', {
        currencyCode: externalReconCurrency !== 'all' ? externalReconCurrency : undefined,
        reason: externalReconReason.trim(),
      });
      if (!Array.isArray(response.data?.runs)) throw new Error('Invalid external reconciliation response');
      const runs = response.data.runs;
      setNotice(t('adminExternalReconciliationTriggered', { count: runs.length }));
      setExternalReconReason('');
      await external.load();
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminExternalReconciliationFailed')));
    } finally { actionLock.current = false; setBusy(false); }
  };
  const downloadReconciliationHistory = async () => {
    if (actionLock.current || ledger.loading || ledger.error) return;
    actionLock.current = true; setBusy(true); setError(''); setNotice('');
    try {
      const params = {};
      if (reconciliationStatus) params.status = reconciliationStatus;
      if (reconciliationCurrency !== 'all') params.currencyCode = reconciliationCurrency;
      const response = await adminApi.get('/admin/super/oxsteed-credit/reconciliation.csv', { params, responseType: 'blob' });
      const url = window.URL.createObjectURL(response.data);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `oxsteed-credit-reconciliation-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.URL.revokeObjectURL(url);
      setNotice(t('adminReconciliationCsvDownloaded'));
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminReconciliationCsvFailed')));
    } finally { actionLock.current = false; setBusy(false); }
  };
  return (
    <>
      <main className="credit-admin-experience credit-governance mx-auto w-full max-w-[1500px] space-y-6 pb-10">
        <CreditSubNav />
      <header className="ca-card ca-governance-header">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="max-w-3xl">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-orange-muted">{t('adminSuperAdmin')}</p>
            <h1 className="ca-heading mt-2">{t('adminReconciliationHistory')}</h1>
            <p className="mt-2 text-sm leading-6 text-fg-gray dark:text-gray-400">{t('adminReconciliationHistoryDescription')}</p>
            <Link to={adminRoute('reconciliationExceptions').path} className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-fg-orange hover:text-fg-orange-strong">
              {t('adminReconciliationExceptionsLink')}
            </Link>
          </div>
          <button type="button" onClick={() => load({ quiet: true })} disabled={loading || busy} className="inline-flex items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white/70 dark:bg-gray-900/70 px-4 py-3 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85"><RefreshCw className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} /> {t('adminRefresh')}</button>
        </div>
      </header>
      {error && <div role="alert" aria-live="assertive" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-red-500/65 bg-red-500/12 px-4 py-3 text-sm text-fg-red"><span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 shrink-0" />{error}</span><button type="button" onClick={() => load({ quiet: true })} disabled={loading || busy} className="rounded-lg border border-line-red-400/65 px-3 py-2 text-xs font-semibold text-fg-red-strong hover:bg-red-500/10 disabled:opacity-85">{t('adminRetryDashboard')}</button></div>}
      {notice && <div className="flex items-center gap-2 rounded-xl border border-line-emerald-500/65 bg-emerald-500/12 px-4 py-3 text-sm text-fg-emerald"><CheckCircle2 className="h-4 w-4 shrink-0" />{notice}</div>}
      {overviewError && <div role="alert" className="ca-error">{overviewError}<button className="ca-secondary" onClick={loadOverview}>{t('adminRetry')}</button></div>}
      <ReconciliationHistory
        reconciliationRuns={ledger.runs}
        reconciliationStatus={reconciliationStatus}
        setReconciliationStatus={setReconciliationStatus}
        reconciliationCurrency={reconciliationCurrency}
        setReconciliationCurrency={setReconciliationCurrency}
        currencyOptions={currencyOptions}
        reconciliationPagination={ledger.pagination}
        loadingMoreReconciliationRuns={ledger.loadingMore}
        loading={ledger.loading}
        error={ledger.error}
        busy={busy}
        downloadReconciliationHistory={downloadReconciliationHistory}
        load={loadLedger}
      />
      <ExternalReconciliationHistory
        externalReconRuns={external.runs}
        externalReconStatus={externalReconStatus}
        setExternalReconStatus={setExternalReconStatus}
        externalReconCurrency={externalReconCurrency}
        setExternalReconCurrency={setExternalReconCurrency}
        currencyOptions={currencyOptions}
        externalReconPagination={external.pagination}
        loadingMoreExternalReconRuns={external.loadingMore}
        loading={external.loading}
        error={external.error}
        busy={busy}
        load={loadExternal}
        externalReconReason={externalReconReason}
        setExternalReconReason={setExternalReconReason}
        triggerExternalReconciliation={triggerExternalReconciliation}
        canTrigger={grant.allowed && !grant.loading}
      />
      </main>
    </>
  );
}
