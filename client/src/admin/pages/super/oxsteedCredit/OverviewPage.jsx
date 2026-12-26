import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  CreditCard,
  FileCheck2,
  RefreshCw,
  ShieldCheck,
  Snowflake,
  Store,
  WalletCards,
  ChevronRight,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../../lib/adminApi';
import { adminRoute } from '../../../adminRouteManifest';
import { safeCreditErrorMessage } from '../../../../lib/creditErrors';
import {
  Badge,
  CreditSubNav,
  CREDIT_SUBNAV_ITEMS,
  Metric,
  Section,
  creditNotificationLabel,
  dateTime,
  money,
  useCreditPageState,
} from './shared';

export default function OxsteedCreditOverviewPage() {
  const { t } = useTranslation('credit');
  const { loading, setLoading, busy, setBusy, error, setError, notice, setNotice, idempotencyKeysRef, loadRequestRef } = useCreditPageState();
  const [overview, setOverview] = useState(null);
  const [rail, setRail] = useState(null);
  const [notificationRetryReason, setNotificationRetryReason] = useState('');
  const [retryingNotificationId, setRetryingNotificationId] = useState('');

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

  const retryNotification = async (notification) => {
    const reason = notificationRetryReason.trim();
    if (!reason) {
      setError(t('adminRetryNotificationReasonRequired'));
      return;
    }
    setRetryingNotificationId(notification.id); setNotice(''); setError('');
    try {
      await adminApi.post(`/admin/super/oxsteed-credit/notifications/${notification.id}/retry`, { reason });
      setNotificationRetryReason('');
      setNotice(t('adminNotificationRequeued'));
      await load({ quiet: true });
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminNotificationRetryFailed')));
    } finally { setRetryingNotificationId(''); }
  };

  // Phase 7 (gap 10): resolutions are now customer / merchant / rejected /
  // in-review. Only resolved_customer may carry compensationCents, which the
  // server posts as a compensating credit without touching journal history.

  const summary = overview?.summary || {};
  const summaryByCurrency = overview?.summaryByCurrency || [];
  const partnerCounts = overview?.partnerCounts || { total: 0, active: 0 };
  const coverageAlerts = overview?.coverageAlerts || { pendingPartners: 0, activePartnersWithoutAgreement: 0, expiringAgreements: 0 };
  const notificationHealth = overview?.notificationHealth || { pending: 0, sending: 0, failed: 0, oldestPendingAt: null, backlogStale: false, backlogStaleAfterMinutes: 15, oldestFailedAt: null, failedNotifications: [], workerHeartbeat: {} };
  const riskLimits = overview?.riskLimits || null;
  return (
    <>
      <main className="food-experience food-experience--admin credit-admin-workspace mx-auto w-full max-w-[1500px] space-y-6 pb-10">
              <header className="credit-admin-header rounded-3xl border border-gray-200 dark:border-gray-800 bg-gradient-to-br from-surf-hex-17131d via-surf-hex-111318 to-surf-hex-101923 p-5 sm:p-7"><div className="flex flex-wrap items-start justify-between gap-5"><div className="max-w-3xl"><div className="flex flex-wrap items-center gap-2"><span className="rounded-full border border-line-orange-500/65 bg-orange-500/10 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.18em] text-fg-orange">{t('adminSuperAdmin')}</span><span className="inline-flex items-center gap-1.5 rounded-full border border-line-emerald-500/65 bg-emerald-500/10 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.15em] text-fg-emerald"><ShieldCheck className="h-3.5 w-3.5" /> {t('adminStoredValueControl')}</span></div><h1 className="admin-experience-heading mt-4 text-3xl font-semibold tracking-tight text-gray-900 dark:text-white sm:text-4xl">{t('adminPageTitle')}</h1><p className="mt-3 text-sm leading-6 text-fg-gray dark:text-gray-400 sm:text-base">{t('adminPageDescription')}</p></div><button type="button" onClick={() => load({ quiet: true })} disabled={loading || busy} className="inline-flex items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white/70 dark:bg-gray-900/70 px-4 py-3 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85"><RefreshCw className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} /> {t('adminRefresh')}</button></div></header>
      <CreditSubNav />
        {rail && (
          <section className="admin-experience-panel rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111318] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Snowflake className="h-5 w-5 shrink-0 text-fg-sky" />
                <p className="text-sm font-semibold text-gray-900 dark:text-white">{t('adminCreditRail')}</p>
                <Badge status={rail.enabled ? 'enabled' : 'suspended'} />
              </div>
              <Link to={adminRoute('oxsteedCreditHealth').path} className="inline-flex items-center gap-1 rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800">{t('adminCreditSubnavHealth')} <ChevronRight className="h-3.5 w-3.5" /></Link>
            </div>
            {rail.frozen && (
              <div role="alert" className="mt-3 flex flex-wrap items-start gap-3 rounded-xl border border-line-red-500/65 bg-red-500/12 px-4 py-3 text-sm text-fg-red">
                <div><strong>{t('adminRailFrozenBanner')}</strong><p className="mt-1 text-xs text-fg-red/80">{t('adminRailFreezeReasonLabel')}: {rail.freeze?.reason || t('adminUnknown')}</p></div>
              </div>
            )}
            {rail.prerequisites && (
              <p className="mt-3 text-xs text-fg-gray-muted">{t('adminProductionPrerequisites')}: <span className={rail.prerequisites.readyForProductionActivation ? 'font-semibold text-fg-emerald' : 'font-semibold text-fg-amber'}>{rail.prerequisites.readyForProductionActivation ? t('adminInfrastructureReady') : t('adminNotReady')}</span></p>
            )}
          </section>
        )}
      {error && <div role="alert" aria-live="assertive" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-red-500/65 bg-red-500/12 px-4 py-3 text-sm text-fg-red"><span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 shrink-0" />{error}</span><button type="button" onClick={() => load({ quiet: true })} disabled={loading || busy} className="rounded-lg border border-line-red-400/65 px-3 py-2 text-xs font-semibold text-fg-red-strong hover:bg-red-500/10 disabled:opacity-85">{t('adminRetryDashboard')}</button></div>}
      {notice && <div className="flex items-center gap-2 rounded-xl border border-line-emerald-500/65 bg-emerald-500/12 px-4 py-3 text-sm text-fg-emerald"><CheckCircle2 className="h-4 w-4 shrink-0" />{notice}</div>}
      {loading && !overview && <div role="status" className="credit-admin-state">{t('adminLoading')}</div>}
      {overview && !error && <>
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5"><Metric icon={WalletCards} label={t('adminCustomerBalance', { currency: summary.currencyCode || 'USD' })} value={money(summary.customerBalanceCents, summary.currencyCode)} detail={t('adminCustomerAccounts', { count: summary.customerAccounts || 0 })} /><Metric icon={CreditCard} label={t('adminAvailableBalance', { currency: summary.currencyCode || 'USD' })} value={money(summary.customerAvailableCents, summary.currencyCode)} detail={`${money(summary.customerReservedCents, summary.currencyCode)} ${t('adminReserved')}`} tone="text-fg-emerald" /><Metric icon={Store} label={t('adminPartnerPayable', { currency: summary.currencyCode || 'USD' })} value={money(summary.partnerPayableCents, summary.currencyCode)} detail={t('adminPartnerAccounts', { count: summary.partnerAccounts || 0 })} tone="text-fg-sky" /><Metric icon={FileCheck2} label={t('adminPartnerNetwork')} value={partnerCounts.total} detail={t('adminActivePartners', { count: partnerCounts.active })} /><Metric icon={AlertTriangle} label={t('adminInactiveAccounts')} value={summary.inactiveAccounts || 0} detail={t('adminNeedsReviewBeforeSpending')} tone="text-fg-amber" /></section>
      <Section eyebrow="Coverage watch" title="Partner agreement health" detail="These counts are calculated across the full partner network, not just the first page. Resolve coverage gaps before customers are told they can spend Credit at a restaurant."><div className="mt-4 grid gap-3 sm:grid-cols-3"><div className={`rounded-xl border p-4 ${coverageAlerts.activePartnersWithoutAgreement ? 'border-line-red-500/65 bg-red-500/11' : 'border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40'}`}><p className="text-[10px] font-bold uppercase tracking-[0.14em] text-fg-gray-muted">{t('adminActivePartnersWithoutAgreement')}</p><strong className={`mt-2 block text-2xl ${coverageAlerts.activePartnersWithoutAgreement ? 'text-fg-red' : 'text-fg-emerald'}`}>{coverageAlerts.activePartnersWithoutAgreement}</strong><p className="mt-1 text-xs text-fg-gray">{t('adminNotEligibleForSpending')}</p></div><div className={`rounded-xl border p-4 ${coverageAlerts.expiringAgreements ? 'border-line-amber-500/65 bg-amber-500/11' : 'border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40'}`}><p className="text-[10px] font-bold uppercase tracking-[0.14em] text-fg-gray-muted">{t('adminAgreementsExpiring30Days')}</p><strong className={`mt-2 block text-2xl ${coverageAlerts.expiringAgreements ? 'text-fg-amber' : 'text-fg-emerald'}`}>{coverageAlerts.expiringAgreements}</strong><p className="mt-1 text-xs text-fg-gray">{t('adminReviewRenewals')}</p></div><div className={`rounded-xl border p-4 ${coverageAlerts.pendingPartners ? 'border-line-sky-500/65 bg-sky-500/11' : 'border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40'}`}><p className="text-[10px] font-bold uppercase tracking-[0.14em] text-fg-gray-muted">{t('adminPartnersPendingActivation')}</p><strong className={`mt-2 block text-2xl ${coverageAlerts.pendingPartners ? 'text-fg-sky' : 'text-fg-emerald'}`}>{coverageAlerts.pendingPartners}</strong><p className="mt-1 text-xs text-fg-gray">{t('adminConfirmCommercialTerms')}</p></div></div></Section>
      <Section eyebrow="Delivery watch" title="Credit customer notifications" detail="Ledger changes commit independently from notification delivery. Use this view to catch delivery backlog or terminal failures without changing customer balances."><div className="mt-4 grid gap-3 sm:grid-cols-3"><div className={`rounded-xl border p-4 ${notificationHealth.backlogStale ? 'border-line-red-500/75 bg-red-500/11' : notificationHealth.pending || notificationHealth.sending ? 'border-line-sky-500/65 bg-sky-500/11' : 'border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40'}`}><div className="flex items-center justify-between gap-2"><p className="text-[10px] font-bold uppercase tracking-[0.14em] text-fg-gray-muted">{t('adminQueuedSending')}</p><BellRing className={`h-4 w-4 ${notificationHealth.backlogStale ? 'text-fg-red' : 'text-fg-sky'}`} /></div><strong className={`mt-2 block text-2xl ${notificationHealth.backlogStale ? 'text-fg-red' : 'text-fg-sky'}`}>{notificationHealth.pending + notificationHealth.sending}</strong><p className={`mt-1 text-xs ${notificationHealth.backlogStale ? 'text-fg-red-strong' : 'text-fg-gray'}`}>{notificationHealth.backlogStale ? t('adminDeliveryBacklogThreshold', { minutes: notificationHealth.backlogStaleAfterMinutes || 15 }) : t('adminQueuedInFlight', { queued: notificationHealth.pending, inFlight: notificationHealth.sending })}{notificationHealth.oldestPendingAt ? ` · ${t('adminOldest')} ${dateTime(notificationHealth.oldestPendingAt)}` : ''}</p></div><div className={`rounded-xl border p-4 ${notificationHealth.failed ? 'border-line-red-500/65 bg-red-500/11' : 'border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40'}`}><div className="flex items-center justify-between gap-2"><p className="text-[10px] font-bold uppercase tracking-[0.14em] text-fg-gray-muted">{t('adminTerminalFailures')}</p><AlertTriangle className={`h-4 w-4 ${notificationHealth.failed ? 'text-fg-red' : 'text-fg-emerald'}`} /></div><strong className={`mt-2 block text-2xl ${notificationHealth.failed ? 'text-fg-red' : 'text-fg-emerald'}`}>{notificationHealth.failed}</strong><p className="mt-1 text-xs text-fg-gray">{notificationHealth.oldestFailedAt ? `${t('adminOldest')} ${dateTime(notificationHealth.oldestFailedAt)}` : t('adminNoTerminalDeliveryFailures')}</p></div><div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40 p-4"><p className="text-[10px] font-bold uppercase tracking-[0.14em] text-fg-gray-muted">{t('adminDeliveryContract')}</p><strong className="mt-2 block text-lg text-gray-900 dark:text-white">{t('adminDurableOutbox')}</strong><p className="mt-1 text-xs text-fg-gray">{t('adminDeliveryContractDescription')}</p></div></div>{notificationHealth.failedNotifications?.length > 0 && <div className="mt-4 rounded-xl border border-line-red-500/55 bg-red-500/9 p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-sm font-semibold text-fg-red-strong">{t('adminFailedDeliveriesAttention')}</h3><p className="mt-1 text-xs leading-5 text-fg-gray-muted">{t('adminRetryOnlyRequeues')}</p></div><label className="min-w-[240px] flex-1"><span className="mb-1 block text-[10px] font-bold uppercase tracking-[0.14em] text-fg-gray-muted">{t('adminRetryReason')}</span><input value={notificationRetryReason} onChange={(event) => setNotificationRetryReason(event.target.value)} maxLength={1000} placeholder={t('adminRetryReasonPlaceholder')} className="w-full rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2.5 text-xs text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /></label></div><div className="mt-4 space-y-2">{notificationHealth.failedNotifications.map((notification) => <article key={notification.id} className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-950/50 p-3"><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><strong className="text-xs text-gray-900 dark:text-white">{creditNotificationLabel(notification, t)}</strong><span className="font-mono text-[10px] text-fg-gray">{notification.id}</span></div><p className="mt-1 text-[11px] text-fg-gray-muted">{t('adminNotificationAttempts', { count: notification.attempts })} · {t('adminNotificationRecipient', { id: notification.userId || t('adminUnknown') })} · {dateTime(notification.updatedAt || notification.createdAt)}</p>{notification.lastError && <p className="mt-1 break-words text-[11px] text-fg-red">{notification.lastError}</p>}</div><button type="button" onClick={() => retryNotification(notification)} disabled={busy || retryingNotificationId === notification.id || !notificationRetryReason.trim()} className="inline-flex items-center gap-1.5 rounded-lg bg-solid-sky px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-sky-hover disabled:opacity-85"><RefreshCw className={`h-3.5 w-3.5 ${retryingNotificationId === notification.id ? 'animate-spin' : ''}`} />{retryingNotificationId === notification.id ? t('adminRequeuing') : t('adminRetryDelivery')}</button></article>)}</div></div>}</Section>
      {summaryByCurrency.length > 1 && <section className="admin-experience-panel rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111318] p-4 sm:p-5"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-orange-muted">{t('adminCurrencyControls')}</p><h2 className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{t('adminBalancesByCurrency')}</h2></div><span className="text-xs text-fg-gray-muted">{t('adminNoAutomaticFx')}</span></div><div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{summaryByCurrency.map((currencySummary) => <div key={currencySummary.currencyCode} className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40 p-3"><div className="flex items-center justify-between gap-2"><strong className="text-sm text-gray-900 dark:text-white">{currencySummary.currencyCode}</strong><span className="text-[10px] uppercase tracking-[0.14em] text-fg-gray">{t('adminWallets', { count: currencySummary.customerAccounts || 0 })}</span></div><p className="mt-2 text-lg font-semibold text-fg-emerald">{money(currencySummary.customerAvailableCents, currencySummary.currencyCode)}</p><p className="mt-1 text-xs text-fg-gray-muted">{t('adminCustomerAvailable')} · {money(currencySummary.partnerPayableCents, currencySummary.currencyCode)} {t('adminPartnerPayableShort')}</p></div>)}</div></section>}
      {riskLimits && <Section eyebrow={t('adminRiskGuardrails')} title={t('adminFundingSpendingTransferLimits')} detail={t('adminRiskGuardrailsDescription')}><div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><div className="rounded-xl border border-line-amber-500/55 bg-amber-500/9 p-3"><span className="text-[10px] font-bold uppercase tracking-[0.14em] text-fg-amber">{t('adminPerTransaction')}</span><strong className="mt-2 block text-lg text-gray-900 dark:text-white">{money(riskLimits.maxTransactionCents, summary.currencyCode)}</strong><span className="mt-1 block text-xs text-fg-gray-muted">{t('adminHardCapOneMovement')}</span></div><div className="rounded-xl border border-line-sky-500/55 bg-sky-500/9 p-3"><span className="text-[10px] font-bold uppercase tracking-[0.14em] text-fg-sky">{t('adminPerCustomerWallet')}</span><strong className="mt-2 block text-lg text-gray-900 dark:text-white">{money(riskLimits.maxCustomerBalanceCents, summary.currencyCode)}</strong><span className="mt-1 block text-xs text-fg-gray-muted">{t('adminMaxOutstandingBalance')}</span></div><div className="rounded-xl border border-line-violet-500/55 bg-violet-500/9 p-3"><span className="text-[10px] font-bold uppercase tracking-[0.14em] text-fg-violet">{t('adminGlobalOutstanding')}</span><strong className="mt-2 block text-lg text-gray-900 dark:text-white">{money(riskLimits.maxTotalIssuanceCents, summary.currencyCode)}</strong><span className="mt-1 block text-xs text-fg-gray-muted">{t('adminAllCustomerWalletsPerCurrency')}</span></div><div className="rounded-xl border border-line-emerald-500/55 bg-emerald-500/9 p-3"><span className="text-[10px] font-bold uppercase tracking-[0.14em] text-fg-emerald">{t('adminDailyFunding')}</span><strong className="mt-2 block text-lg text-gray-900 dark:text-white">{money(riskLimits.maxDailyCustomerIssuanceCents, summary.currencyCode)}</strong><span className="mt-1 block text-xs text-fg-gray-muted">{t('adminLoadsGrantsPerCustomer')}</span></div><div className="rounded-xl border border-line-orange-500/55 bg-orange-500/9 p-3"><span className="text-[10px] font-bold uppercase tracking-[0.14em] text-fg-orange">{t('adminDailySpending')}</span><strong className="mt-2 block text-lg text-gray-900 dark:text-white">{money(riskLimits.maxDailyCustomerSpendCents, summary.currencyCode)}</strong><span className="mt-1 block text-xs text-fg-gray-muted">{t('adminAcrossPartnerRestaurants')}</span></div><div className="rounded-xl border border-line-orange-500/55 bg-orange-500/9 p-3"><span className="text-[10px] font-bold uppercase tracking-[0.14em] text-fg-orange">{t('adminSpendMovements')}</span><strong className="mt-2 block text-lg text-gray-900 dark:text-white">{Number(riskLimits.maxDailyCustomerSpendCount || 0)}</strong><span className="mt-1 block text-xs text-fg-gray-muted">{t('adminPurchasesActiveHoldsPerDay')}</span></div><div className="rounded-xl border border-line-fuchsia-500/55 bg-fuchsia-500/9 p-3"><span className="text-[10px] font-bold uppercase tracking-[0.14em] text-fg-fuchsia">{t('adminDailyTransfers')}</span><strong className="mt-2 block text-lg text-gray-900 dark:text-white">{money(riskLimits.maxDailyCustomerTransferCents, summary.currencyCode)}</strong><span className="mt-1 block text-xs text-fg-gray-muted">{t('adminOutboundCustomerTransfers')}</span></div><div className="rounded-xl border border-line-fuchsia-500/55 bg-fuchsia-500/9 p-3"><span className="text-[10px] font-bold uppercase tracking-[0.14em] text-fg-fuchsia">{t('adminTransferMovements')}</span><strong className="mt-2 block text-lg text-gray-900 dark:text-white">{Number(riskLimits.maxDailyCustomerTransferCount || 0)}</strong><span className="mt-1 block text-xs text-fg-gray-muted">{t('adminOutboundTransfersPerDay')}</span></div></div></Section>}
      </>}
        <section className="admin-experience-panel rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111318] p-4 sm:p-5">
          <h2 className="text-sm font-semibold text-gray-900 dark:text-white">{t('adminCreditSectionsTitle')}</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {CREDIT_SUBNAV_ITEMS.filter((item) => item.routeKey !== 'oxsteedCredit').map((item) => (
              <Link key={item.routeKey} to={adminRoute(item.routeKey).path} className="group flex items-start justify-between gap-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/60 dark:bg-gray-950/60 p-4 transition hover:border-line-orange-500/75">
                <span>
                  <span className="block text-sm font-semibold text-gray-900 dark:text-white group-hover:text-fg-orange-strong">{t(item.labelKey)}</span>
                  {item.descriptionKey && <span className="mt-1 block text-xs leading-5 text-fg-gray-muted">{t(item.descriptionKey)}</span>}
                </span>
                <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-fg-gray group-hover:text-fg-orange" />
              </Link>
            ))}
          </div>
        </section>
      <div className="rounded-2xl border border-line-amber-500/55 bg-amber-500/10 p-4 text-xs leading-5 text-fg-amber-strong"><strong>{t('adminOperationalBoundary')}:</strong> {t('adminOperationalBoundaryDescription')}</div>
      </main>
    </>
  );
}
