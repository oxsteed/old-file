// DriverPayoutHistoryPage.jsx
//
// Weekly self-audit 2026-11-04 item 9: the driver-facing payout endpoint
// (GET /delivery/driver-payouts, scoped to the signed-in driver) had zero
// client callers. This is its read-only UI: status filter, paid/pending
// totals, and the payout rows. It moves no money: approval, mark-paid, and
// void stay in the operations workspace. There was no dedicated driver
// home to attach it to (DeliveryPage is customer booking, dispatch is
// ops-guarded), so it lives at /delivery/payouts and is linked from the
// assigned-driver section of the job detail page.

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { deliveryMoney, listMyDriverPayouts, downloadDeliveryReceipt } from '../api/delivery';
import { useAuth } from '../context/AuthContext';
import { CalendarClock, WalletCards, ChevronRight, Receipt } from 'lucide-react';
import '../styles/DeliveryPage.css';
import '../styles/LogisticsExperience.css';
import '../styles/DriverParcelExperience.css';

const STATUSES = ['all', 'accrued', 'approved', 'paid', 'voided'];

// G9-B1 (item 492, D-524): the driver list pages like the ops list.
// The page size matches the server default (100); the server total
// drives the pager, and the header totals come from the server over
// the full set, not from the rows on this page.
const PAYOUT_PAGE_SIZE = 100;

export default function DriverPayoutHistoryPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const [status, setStatus] = useState('all');
  const [payouts, setPayouts] = useState([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [totals, setTotals] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loadedScope, setLoadedScope] = useState(null);
  const [retry, setRetry] = useState(0);
  const scope = `${user?.id || ''}:${status}:${offset}`;
  // Group 9 Slice F (item 493): the dedicated adjustments view is a
  // filter over this same history — only payouts with a persisted
  // adjustment explanation.
  const [adjustmentsOnly, setAdjustmentsOnly] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setTotals(null);
    listMyDriverPayouts(status === 'all' ? null : status, { limit: PAYOUT_PAGE_SIZE, offset })
      .then((data) => {
        if (cancelled) return;
        const nextTotal = Number(data?.total ?? 0);
        // An action on the last page can empty it; step back to the
        // last non-empty page instead of showing a false-empty list.
        if (nextTotal > 0 && offset >= nextTotal) {
          setOffset(Math.floor((nextTotal - 1) / PAYOUT_PAGE_SIZE) * PAYOUT_PAGE_SIZE);
          return;
        }
        setPayouts(Array.isArray(data?.payouts) ? data.payouts : []);
        setTotal(nextTotal);
        setTotals(data?.totals || null);
        setLoadedScope(scope);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadedScope(scope);
        setError(t('logistics.operations.driverPayouts.loadFailed'));
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, [status, offset, scope, retry, t]);

  // Header totals are the server totals over the full set, not the
  // rows on this page (G9-B1).
  const current = loadedScope === scope && !loading && !error;
  const headerTotals = { paid: current ? totals?.paidCents : null, pending: current ? totals?.pendingCents : null };

  const money = (cents, currency) => deliveryMoney(cents, i18n.language, currency || 'USD');
  const statusLabel = (value) => value ? t(`logistics.operations.driverPayouts.status${value[0].toUpperCase()}${value.slice(1)}`, value) : '—';
  const statusTone = (value) => value === 'paid' ? 'ok' : value === 'voided' ? 'error' : ['accrued','approved'].includes(value) ? 'pending' : 'info';
  const filterLabel = (value) => (value === 'all'
    ? t('logistics.operations.driverPayouts.filterAll')
    : t(`logistics.operations.driverPayouts.filter${value[0].toUpperCase()}${value.slice(1)}`));
  // Group 9 Slice F (items 493/494/495): adjustments are the persisted
  // explanation rows (what changed, why, by whom, before/after);
  // disputes ride on the payout's job.
  const shown = adjustmentsOnly ? payouts.filter((payout) => (payout.adjustments || []).length > 0) : payouts;
  const adjustmentLabel = (adjustment, currency) => t('delivery.driverPayoutHistory.adjustment', {
    from: money(adjustment.previous_payout_cents, currency),
    to: money(adjustment.new_payout_cents, currency),
    reason: adjustment.reason,
    by: [adjustment.first_name, adjustment.last_name].filter(Boolean).join(' ') || adjustment.adjusted_by_email || t('delivery.ui.unknown'),
  });

  return (
    <main className="delivery-page logistics-experience logistics-driver dpx-page dpx-history" dir={i18n.dir()}>
      <header className="delivery-hero">
        <div><h1>{t('delivery.driverPayoutHistory.title')}</h1><p>{t('delivery.driverPayoutHistory.subtitle')}</p></div>
        <nav className="logistics-toolbar"><Link className="delivery-button delivery-button--secondary" to="/delivery/weekly-report"><CalendarClock size={18} aria-hidden="true" /> {t('delivery.weeklyReport.link')}</Link><Link className="delivery-button delivery-button--secondary" to="/delivery/shifts">{t('delivery.shift.link')}</Link></nav>
      </header>
      {current && <div className="dpx-metric-grid">
        <div className="logistics-panel dpx-metric"><WalletCards size={20} aria-hidden="true" /><span>{t('delivery.driverPayoutHistory.totalPaid')}</span><strong>{money(headerTotals.paid)} <small>USD</small></strong></div>
        <div className="logistics-panel dpx-metric"><CalendarClock size={20} aria-hidden="true" /><span>{t('delivery.driverPayoutHistory.totalPending')}</span><strong>{money(headerTotals.pending)} <small>USD</small></strong></div>
      </div>}
      <section className="logistics-panel dpx-history-list">
        <div className="logistics-toolbar dpx-filter" role="group" aria-label={t('logistics.operations.driverPayouts.filterLabel')}>
          {STATUSES.map((value) => (
            <button
              key={value}
              type="button"
              className={status === value ? 'delivery-button delivery-button--primary' : 'delivery-button delivery-button--secondary'}
              onClick={() => { setStatus(value); setOffset(0); }}
              aria-pressed={status === value}
              data-track={`ui.fdc4d46ef9.${1 + STATUSES.indexOf(value)}`}
            >
              {filterLabel(value)}
            </button>
          ))}
          <button
            type="button"
            className={adjustmentsOnly ? 'delivery-button delivery-button--primary' : 'delivery-button delivery-button--secondary'}
            onClick={() => setAdjustmentsOnly(!adjustmentsOnly)}
            aria-pressed={adjustmentsOnly}
            data-track="ui.fdc4d46ef9.6"
          >
            {t('delivery.driverPayoutHistory.adjustmentsPageOnly')}
          </button>
        </div>
        {(loading || loadedScope !== scope) && <p className="dpx-loading" role="status">{t('logistics.operations.driverPayouts.loading')}</p>}
        {!loading && loadedScope === scope && error && <div className="dpx-error" role="alert"><p>{error}</p><button type="button" className="delivery-button delivery-button--secondary" onClick={() => setRetry(n => n+1)} data-track-private>{t('common.retry')}</button></div>}
        {current && shown.length === 0 && <p className="dpx-empty">{adjustmentsOnly ? t('delivery.driverPayoutHistory.adjustmentsPageEmpty') : t('logistics.operations.driverPayouts.empty')}</p>}
        {current && shown.length > 0 && <div className="dpx-payout-list">{shown.map((payout) => (
          <article key={payout.id} className="dpx-payout-row">
            <div className="dpx-payout-row-main">
              <div className="dpx-row-job"><span className="dpx-icon"><Receipt size={20} aria-hidden="true" /></span><div>
                {payout.delivery_job_id ? <Link className="dpx-record-link" to={`/delivery/jobs/${payout.delivery_job_id}`}>{t('logistics.operations.driverPayouts.job', { reference: payout.job_reference || payout.delivery_job_id })}</Link> : '—'}
                <small>{payout.status === 'paid' && payout.paid_at ? `${t('delivery.driverPayoutHistory.paidOn')} ${new Date(payout.paid_at).toLocaleDateString(i18n.language)}` : payout.created_at ? new Date(payout.created_at).toLocaleDateString(i18n.language) : '—'}</small>
              </div></div>
              <div className="dpx-row-amount"><strong>{money(payout.payout_cents, payout.currency)} <small>{payout.currency || 'USD'}</small></strong><span className="logistics-status" data-tone={statusTone(payout.status)}>{statusLabel(payout.status)}</span></div>
            </div>
            <dl className="dpx-facts"><div><dt>{t('delivery.driverPayoutHistory.referenceHeader')}</dt><dd><bdi>{payout.payment_reference || '—'}</bdi></dd></div></dl>
            <details className="dpx-payout-evidence"><summary>{t('delivery.driverPayoutHistory.adjustmentsHeader')} ({(payout.adjustments || []).length}) · {t('delivery.driverPayoutHistory.disputesHeader')} ({(payout.disputes || []).length})</summary>
              <div><strong>{t('delivery.driverPayoutHistory.adjustmentsHeader')}</strong>{(payout.adjustments || []).length ? payout.adjustments.map((adjustment) => <p key={adjustment.id}>{adjustmentLabel(adjustment, payout.currency)}</p>) : <p>{t('delivery.driverPayoutHistory.adjustmentsEmpty')}</p>}</div>
              <div><strong>{t('delivery.driverPayoutHistory.disputesHeader')}</strong>{(payout.disputes || []).length ? payout.disputes.map((dispute) => <p key={dispute.id}>{t(`delivery.detail.disputeSubjects.${dispute.subject}`)} · {t(`delivery.detail.disputeStatuses.${dispute.status}`)}</p>) : <p>{t('delivery.driverPayoutDetail.disputesEmpty')}</p>}</div>
            </details>
            <div className="logistics-toolbar dpx-row-actions">
              {payout.delivery_job_id && <button type="button" className="delivery-button delivery-button--secondary" onClick={() => downloadDeliveryReceipt(payout.delivery_job_id, payout.job_reference)} data-track="ui.fdc4d46ef9.7">{t('delivery.detail.receiptDownload')}</button>}
              <Link className="delivery-button delivery-button--secondary" to={`/delivery/payouts/${payout.id}`}>{t('delivery.driverPayoutHistory.viewDetail')} <ChevronRight size={16} aria-hidden="true" /></Link>
            </div>
          </article>
        ))}</div>}
        {current && total > 0 && (
          <div className="flex flex-wrap items-center gap-2 my-4" role="navigation" aria-label={t('logistics.operations.driverPayouts.pagerLabel')}>
            <p role="status">
              {t('logistics.operations.driverPayouts.showing', { from: offset + 1, to: Math.min(offset + PAYOUT_PAGE_SIZE, total), total })}
            </p>
            <button
              type="button"
              className="delivery-button delivery-button--secondary"
              disabled={loading || offset === 0}
              onClick={() => setOffset(Math.max(0, offset - PAYOUT_PAGE_SIZE))}
            >
              {t('logistics.operations.driverPayouts.previous')}
            </button>
            <button
              type="button"
              className="delivery-button delivery-button--secondary"
              disabled={loading || offset + PAYOUT_PAGE_SIZE >= total}
              onClick={() => setOffset(offset + PAYOUT_PAGE_SIZE)}
            >
              {t('logistics.operations.driverPayouts.next')}
            </button>
          </div>
        )}
      </section>
    </main>
  );
}
