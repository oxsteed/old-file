import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, RefreshCw, ShieldCheck, Store, WalletCards } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  formatFoodMoney,
  downloadFoodRestaurantOxsteedCreditReport,
  getFoodRestaurantOxsteedCreditLedger,
  listFoodRestaurantOxsteedCreditSettlements,
  listFoodRestaurantOxsteedCreditTransactions,
} from '../../api/food';
import { apiErrorMessage } from './foodShared';
import '../../styles/FoodExperience.css';
import '../../styles/FoodFinanceExperience.css';
import './ConsumerCreditExperience.css';

import { localizeCreditStatus, localizeCreditTransactionType } from '../../lib/creditStatus';

function displayDate(value, language, unavailableText) {
  if (!value) return unavailableText;
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? unavailableText
    : new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function statusClass(value) {
  return `fd-ox-credit-status fd-ox-credit-status--${String(value || 'unknown').replace(/[^a-z0-9_-]/gi, '')}`;
}

export default function OxsteedCreditPartnerManager({ restaurant, onFinanceSnapshot }) {
  const { t, i18n } = useTranslation('credit');
  const { t: financeT } = useTranslation('common');
  const [notEnrolled, setNotEnrolled] = useState(false);
  const [transactions, setTransactions] = useState([]);
  const [settlements, setSettlements] = useState([]);
  const [partnerStatus, setPartnerStatus] = useState(null);
  const [ledger, setLedger] = useState(null);
  const [fundingRecords, setFundingRecords] = useState([]);
  const [transactionPagination, setTransactionPagination] = useState({ limit: 100, offset: 0, hasMore: false, nextOffset: null });
  const [settlementPagination, setSettlementPagination] = useState({ limit: 50, offset: 0, hasMore: false, nextOffset: null });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [settlementStatus, setSettlementStatus] = useState('');
  const requestIdRef = useRef(0);
  const [loadedRestaurantId, setLoadedRestaurantId] = useState(null);

  const load = useCallback(async ({ quiet = false, appendTransactions = false, appendSettlements = false, transactionOffset = 0, settlementOffset = 0, settlementStatusOverride } = {}) => {
    const requestId = ++requestIdRef.current;
    if (quiet) setRefreshing(true);
    else if (appendTransactions || appendSettlements) setLoadingMore(true);
    else setLoading(true);
    setError('');
    setNotEnrolled(false);
    try {
      const effectiveSettlementStatus = settlementStatusOverride === undefined ? settlementStatus : settlementStatusOverride;
      const [transactionResult, settlementResult, ledgerResult] = await Promise.all([
        appendSettlements ? Promise.resolve(null) : listFoodRestaurantOxsteedCreditTransactions(restaurant.id, { limit: 100, offset: transactionOffset }),
        appendTransactions ? Promise.resolve(null) : listFoodRestaurantOxsteedCreditSettlements(restaurant.id, { limit: 50, offset: settlementOffset, ...(effectiveSettlementStatus ? { status: effectiveSettlementStatus } : {}) }),
        getFoodRestaurantOxsteedCreditLedger(restaurant.id, { limit: 25, offset: 0 }),
      ]);
      if (requestId !== requestIdRef.current) return;
      const nextTransactions = Array.isArray(transactionResult?.transactions) ? transactionResult.transactions : [];
      const nextSettlements = Array.isArray(settlementResult?.settlements) ? settlementResult.settlements : [];
      const fullLoad = !appendTransactions && !appendSettlements;
      if (appendTransactions) setTransactions((current) => [...current, ...nextTransactions]);
      else if (fullLoad) setTransactions(nextTransactions);
      if (appendSettlements) setSettlements((current) => [...current, ...nextSettlements]);
      else if (fullLoad) setSettlements(nextSettlements);
      if (appendTransactions || fullLoad) {
        setTransactionPagination(transactionResult?.pagination || { limit: 100, offset: transactionOffset, hasMore: false, nextOffset: null });
      }
      if (appendSettlements || fullLoad) {
        setSettlementPagination(settlementResult?.pagination || { limit: 50, offset: settlementOffset, hasMore: false, nextOffset: null });
      }
      setLedger(ledgerResult?.ledger || null);
      setLoadedRestaurantId(restaurant.id);
      setFundingRecords(ledgerResult?.funding?.records || []);
      setPartnerStatus(transactionResult?.partnerStatus || settlementResult?.partnerStatus || ledgerResult?.partnerStatus || null);
    } catch (loadError) {
      if (requestId !== requestIdRef.current) return;
      if (loadError?.response?.data?.code === 'credit_partner_not_found') setNotEnrolled(true);
      else setError(apiErrorMessage(loadError, t('partnerActivityError')));
    } finally {
      if (requestId !== requestIdRef.current) return;
      if (appendTransactions || appendSettlements) setLoadingMore(false);
      else setLoading(false);
      setRefreshing(false);
    }
  }, [restaurant.id, settlementStatus, t]);

  useEffect(() => { load({ quiet: Boolean(settlementStatus) }); return () => { requestIdRef.current++; }; }, [load, settlementStatus]);

  const scopeReady = loadedRestaurantId === restaurant.id && !loading && !refreshing && !error && !notEnrolled;
  const payableAmount = scopeReady ? ledger?.payableAccount?.balanceCents ?? null : null;
  const payableCurrency = scopeReady ? ledger?.currencyCode ?? null : null;
  const snapshotStatus = notEnrolled ? 'not_applicable' : error ? 'unavailable' : !scopeReady ? 'loading' : (payableAmount != null && payableCurrency) ? 'ready' : 'not_applicable';
  useEffect(() => {
    onFinanceSnapshot?.({ amountCents: payableAmount, currencyCode: payableCurrency, status: snapshotStatus });
  }, [onFinanceSnapshot, payableAmount, payableCurrency, snapshotStatus]);
  const pendingByCurrency = new Map();
  let unknownPending = false;
  for (const settlement of settlements.filter((entry) => ['pending', 'approved'].includes(entry.status))) {
    const code = settlement.currencyCode;
    const amount = settlement.netCents;
    if (!code || amount == null || !Number.isFinite(Number(amount))) { unknownPending = true; continue; }
    pendingByCurrency.set(code, (pendingByCurrency.get(code) || 0) + Number(amount));
  }

  const downloadReport = async () => {
    setDownloading(true);
    setError('');
    try {
      const response = await downloadFoodRestaurantOxsteedCreditReport(restaurant.id);
      const blob = response.data instanceof Blob ? response.data : new Blob([response.data], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `oxsteed-credit-report-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (downloadError) {
      setError(apiErrorMessage(downloadError, t('partnerReportError')));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <section className="fd-section fd-ox-credit-partner food-experience food-experience--finance cc-experience cc-partner">
      <div className="fd-ox-credit-partner-head">
        <div>
          <p className="fd-credit-manager-kicker">{t('partnerOperations')}</p>
          <h2>{t('creditProductName')}</h2>
          <p className="fd-card-meta">{t('partnerActivityDescription')}</p>
        </div>
        <div className="fd-ox-credit-partner-actions">
          {scopeReady && partnerStatus && <span className={statusClass(partnerStatus)}>{localizeCreditStatus(partnerStatus, t)}</span>}
          <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={downloadReport} disabled={!scopeReady || downloading} data-track-private>
            <Download size={14} /> {downloading ? t('preparingReport') : t('downloadReport')}
          </button>
          <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={() => load({ quiet: true })} disabled={loading || refreshing} data-track-private>
            <RefreshCw size={14} className={refreshing ? 'fd-ox-credit-spin' : ''} /> {t('refresh')}
          </button>
        </div>
      </div>

      {error && <div className="fd-ox-credit-error" role="alert">{error} <button type="button" onClick={() => load()} data-track-private>{t('retry')}</button></div>}

      {notEnrolled && <div className="fd-finance-notice" role="status"><strong>{financeT('merchantFinance.notEnrolled')}</strong><p>{financeT('merchantFinance.notEnrolledHint')}</p></div>}
      {error || notEnrolled ? null : !scopeReady ? <div className="fd-empty" role="status">{t('loadingPartnerActivity')}</div> : (
        <>
          <div className="fd-ox-credit-summary" aria-label={t('partnerSummaryLabel')}>
            <div><WalletCards size={17} /><strong>{transactions.length}</strong><span>{t('creditEvents')}</span></div>
            <div><Store size={17} /><strong>{settlements.length}</strong><span>{t('settlementRecords')}</span></div>
            <div><ShieldCheck size={17} /><span>{t('pendingSettlementValue')}</span>{[...pendingByCurrency.entries()].map(([code, amount]) => <strong key={code}><bdi>{formatFoodMoney(amount, code)} {code}</bdi></strong>)}{(unknownPending || !pendingByCurrency.size) && <strong>{unknownPending ? t('notAvailable') : '—'}</strong>}<small>{t('loadedCount', { count: settlements.length })}{settlementPagination.hasMore ? '+' : ''}</small></div>
          </div>

          {ledger && <div className="fd-ox-credit-panel fd-ox-credit-ledger-panel">
            <div className="fd-ox-credit-panel-title"><div><h3>{t('partnerLedgerTitle')}</h3><span>{ledger.ledgerCode} · {localizeCreditStatus(ledger.status, t)}</span></div><span className={statusClass(ledger.status)}>{localizeCreditStatus(ledger.status, t)}</span></div>
            <div className="fd-ox-credit-summary">
              <div><WalletCards size={17} /><strong>{ledger.currencyCode && ledger.payableAccount?.balanceCents != null ? formatFoodMoney(ledger.payableAccount?.balanceCents, ledger.currencyCode) : t('notAvailable')} {ledger.currencyCode || ''}</strong><span>{t('payableBalance')}</span></div>
              <div><ShieldCheck size={17} /><strong>{ledger.currencyCode && ledger.reserveAccount?.balanceCents != null ? formatFoodMoney(ledger.reserveAccount?.balanceCents, ledger.currencyCode) : t('notAvailable')} {ledger.currencyCode || ''}</strong><span>{t('reserveBalance')}</span></div>
              <div><Store size={17} /><strong>{ledger.currencyCode && ledger.totalFundedCents != null ? formatFoodMoney(ledger.totalFundedCents, ledger.currencyCode) : t('notAvailable')} {ledger.currencyCode || ''}</strong><span>{t('totalFunded')}</span></div>
            </div>
            {fundingRecords.length > 0 && <div className="fd-ox-credit-list">
              {fundingRecords.map((record) => <div key={record.id} className="fd-ox-credit-row"><div><strong>{record.direction === 'fund' ? t('reserveFunded') : t('reserveReleased')}</strong><span>{record.externalReference} · {record.reason}</span><small>{displayDate(record.createdAt, i18n.language, t('notAvailable'))}</small></div><div className="fd-ox-credit-row-amount"><strong>{record.currencyCode && record.amountCents != null ? formatFoodMoney(record.amountCents, record.currencyCode) : t('notAvailable')} {record.currencyCode || ''}</strong><span className={statusClass(record.direction === 'fund' ? 'active' : 'approved')}>{record.direction === 'fund' ? t('fundDirection') : t('releaseDirection')}</span></div></div>)}
            </div>}
          </div>}

          <div className="fd-ox-credit-columns">
            <div className="fd-ox-credit-panel">
              <div className="fd-ox-credit-panel-title"><h3>{t('recentCreditActivity')}</h3><span>{t('loadedCount', { count: transactions.length })}</span></div>
              {transactions.length === 0 ? <p className="fd-card-meta">{t('noPartnerActivity')}</p> : (
                <div className="fd-ox-credit-list">
                  {transactions.map((transaction) => (
                    <div key={transaction.id} className="fd-ox-credit-row">
                      <div><strong>{localizeCreditTransactionType(transaction.transactionType, t)}</strong><span>{transaction.description || transaction.referenceType || t('ledgerEvent')}</span><small>{displayDate(transaction.postedAt || transaction.createdAt, i18n.language, t('notAvailable'))}</small></div>
                      <div className="fd-ox-credit-row-amount"><strong>{transaction.currencyCode && transaction.amountCents != null ? formatFoodMoney(transaction.amountCents, transaction.currencyCode) : t('notAvailable')} {transaction.currencyCode || ''}</strong><span className={statusClass(transaction.status)}>{localizeCreditStatus(transaction.status, t)}</span></div>
                    </div>
                  ))}
                </div>
              )}
              {transactionPagination.hasMore && <button type="button" className="fd-ox-credit-load-more" onClick={() => load({ appendTransactions: true, transactionOffset: transactionPagination.nextOffset || 0 })} disabled={loadingMore || loading || refreshing} data-track-private>{loadingMore ? t('loading') : t('loadOlderActivity')}</button>}
            </div>

            <div className="fd-ox-credit-panel">
              <div className="fd-ox-credit-panel-title">
                <div>
                  <h3>{t('settlementRecords')}</h3>
                  <span>{t('loadedCount', { count: settlements.length })}</span>
                </div>
                <label className="fd-ox-credit-filter">
                  <span className="sr-only">{t('filterSettlementStatus')}</span>
                  <select value={settlementStatus} onChange={(event) => setSettlementStatus(event.target.value)} disabled={loading || refreshing || loadingMore}>
                    <option value="">{t('allStatuses')}</option>
                    <option value="pending">{t('partnerLabelPending')}</option>
                    <option value="approved">{t('partnerLabelApproved')}</option>
                    <option value="paid">{t('partnerLabelPaid')}</option>
                    <option value="disputed">{t('partnerLabelDisputed')}</option>
                    <option value="voided">{t('partnerLabelVoided')}</option>
                    <option value="reversed">{t('partnerLabelReversed')}</option>
                  </select>
                </label>
              </div>
              {settlements.length === 0 ? <p className="fd-card-meta">{t('noSettlementRecords')}</p> : (
                <div className="fd-ox-credit-list">
                  {settlements.map((settlement) => (
                    <div key={settlement.id} className="fd-ox-credit-row">
                      <div><strong>{displayDate(settlement.periodStart, i18n.language, t('notAvailable'))} – {displayDate(settlement.periodEnd, i18n.language, t('notAvailable'))}</strong><span>{t('settlementAmounts', { gross: settlement.currencyCode && settlement.grossCents != null ? formatFoodMoney(settlement.grossCents, settlement.currencyCode) : t('notAvailable'), fees: settlement.currencyCode && settlement.feeCents != null ? formatFoodMoney(settlement.feeCents, settlement.currencyCode) : t('notAvailable') })}</span><small>{settlement.paymentReference || t('noPaymentReference')}</small></div>
                      <div className="fd-ox-credit-row-amount"><strong>{settlement.currencyCode && settlement.netCents != null ? formatFoodMoney(settlement.netCents, settlement.currencyCode) : t('notAvailable')} {settlement.currencyCode || ''}</strong><span className={statusClass(settlement.status)}>{localizeCreditStatus(settlement.status, t)}</span></div>
                    </div>
                  ))}
                </div>
              )}
              {settlementPagination.hasMore && <button type="button" className="fd-ox-credit-load-more" onClick={() => load({ appendSettlements: true, settlementOffset: settlementPagination.nextOffset || 0 })} disabled={loadingMore || loading || refreshing} data-track-private>{loadingMore ? t('loading') : t('loadOlderSettlements')}</button>}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
