// Read-only payout detail. Driver endpoint is own-data; operations endpoint
// intentionally includes the driver identity. All payout rows are USD cents
// (the server's payout detail and settlement contract explicitly use USD).
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, CalendarClock, WalletCards, History, Receipt, ShieldCheck } from 'lucide-react';
import { deliveryMoney, deliveryDate, getInternalDriverPayout, getMyDriverPayout } from '../api/delivery';
import { useAuth } from '../context/AuthContext';
import { canAccessOperationsWorkspace } from '../utils/logisticsWorkspaces';
import '../styles/DeliveryPage.css';
import '../styles/LogisticsExperience.css';
import '../styles/DriverParcelExperience.css';

const tone = (status) => status === 'paid' ? 'ok' : status === 'voided' ? 'error' : ['accrued','approved'].includes(status) ? 'pending' : 'info';

export default function DriverPayoutDetailPage() {
  const { t, i18n } = useTranslation();
  const { payoutId } = useParams();
  const { user } = useAuth();
  const [payout, setPayout] = useState(null);
  const [loadedScope, setLoadedScope] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const isOps = canAccessOperationsWorkspace(user);
  const scope = `${user?.id || ''}:${isOps}:${payoutId}`;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setPayout(null);
    const load = isOps ? getInternalDriverPayout(payoutId) : getMyDriverPayout(payoutId);
    load.then((data) => {
      if (cancelled) return;
      setLoadedScope(scope);
      const record = data?.payout;
      if (!record || String(record.id) !== String(payoutId)) {
        setError(t('delivery.driverPayoutDetail.notFound'));
      } else setPayout(record);
      setLoading(false);
    }).catch((err) => {
      if (cancelled) return;
      setLoadedScope(scope);
      setError(err?.response?.status === 404 ? t('delivery.driverPayoutDetail.notFound') : t('delivery.driverPayoutDetail.loadFailed'));
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [payoutId, isOps, scope, retry, t]);

  const current = loadedScope === scope && !loading && !error && payout;
  const currency = current?.currency || 'USD';
  const money = (cents) => deliveryMoney(cents, i18n.language, currency);
  const statusLabel = (value) => value ? t(`logistics.operations.driverPayouts.status${value[0].toUpperCase()}${value.slice(1)}`, value) : '—';
  const fmtDate = (value) => deliveryDate(value, i18n.language);
  const driverName = isOps && current?.driver
    ? ([current.driver.first_name, current.driver.last_name].filter(Boolean).join(' ') || current.driver.email) : null;

  return (
    <main className="delivery-page logistics-experience logistics-driver dpx-page dpx-detail" dir={i18n.dir()}>
      <header className="delivery-hero">
        <div>
          <div className="logistics-toolbar dpx-back">
            <Link className="delivery-back-link" to="/delivery/payouts"><ArrowLeft size={16} aria-hidden="true" /> {t('delivery.driverPayoutDetail.backToHistory')}</Link>
            {isOps && <Link className="delivery-back-link" to="/logistics/operations">{t('delivery.driverPayoutDetail.backToOperations')}</Link>}
          </div>
          <h1>{t('delivery.driverPayoutDetail.title')}</h1>
          <p>{t('delivery.driverPayoutDetail.subtitle')}</p>
        </div>
      </header>
      {(loading || loadedScope !== scope) && <section className="logistics-panel dpx-loading" role="status">{t('logistics.operations.driverPayouts.loading')}</section>}
      {!loading && loadedScope === scope && error && <section className="logistics-panel dpx-error" role="alert"><p>{error}</p><button type="button" className="delivery-button delivery-button--secondary" onClick={() => setRetry((n) => n + 1)} data-track-private>{t('common.retry')}</button></section>}
      {current && (
        <div className="logistics-stack">
          <section className="logistics-panel dpx-payout-hero">
            <div className="dpx-payout-amount"><span className="dpx-icon"><WalletCards size={24} aria-hidden="true" /></span><div><p>{t('delivery.driverPayoutHistory.amountHeader')}</p><strong>{money(current.payout_cents)} <small>{currency}</small></strong></div><span className="logistics-status" data-tone={tone(current.status)}>{statusLabel(current.status)}</span></div>
            <dl className="dpx-facts">
              <div><dt>{t('delivery.driverPayoutHistory.jobHeader')}</dt><dd>{current.delivery_job_id ? <Link to={`/delivery/jobs/${current.delivery_job_id}`}>{t('logistics.operations.driverPayouts.job', { reference: current.job_reference || current.delivery_job_id })}</Link> : '—'}</dd></div>
              <div><dt>{t('delivery.driverPayoutHistory.referenceHeader')}</dt><dd><bdi>{current.payment_reference || '—'}</bdi></dd></div>
              {driverName && <div><dt>{t('delivery.driverPayoutDetail.driver')}</dt><dd>{driverName}</dd></div>}
              <div><dt>{t('delivery.driverPayoutDetail.created')}</dt><dd>{fmtDate(current.created_at)}</dd></div>
              {current.note && <div className="dpx-note"><dt>{t('delivery.driverPayoutDetail.note')}</dt><dd>{current.note}</dd></div>}
            </dl>
          </section>
          <div className="dpx-detail-columns">
            <section className="logistics-panel">
              <h2 className="logistics-section"><History size={20} aria-hidden="true" /> {t('delivery.driverPayoutDetail.timelineTitle')}</h2>
              <ol className="dpx-timeline">{(current.timeline || []).map((event) => (
                <li key={`${event.status}-${event.at}`}><span className="dpx-timeline-mark" data-tone={tone(event.status)}><CalendarClock size={16} aria-hidden="true" /></span><div><strong>{statusLabel(event.status)}</strong><p>{fmtDate(event.at)}{event.by ? ` · ${t('delivery.driverPayoutDetail.by', { name: event.by })}` : ''}</p></div></li>
              ))}{!(current.timeline || []).length && <li>—</li>}</ol>
            </section>
            <div className="logistics-stack">
              <section className="logistics-panel">
                <h2 className="logistics-section"><Receipt size={20} aria-hidden="true" /> {t('delivery.driverPayoutDetail.adjustmentsTitle')}</h2>
                {(current.adjustments || []).length === 0 ? <p className="dpx-empty">{t('delivery.driverPayoutDetail.adjustmentsEmpty')}</p> : (
                  <ul className="dpx-event-list">{current.adjustments.map((adjustment) => <li key={adjustment.id}><strong>{t('delivery.driverPayoutHistory.adjustment', { from: money(adjustment.previous_payout_cents), to: money(adjustment.new_payout_cents), reason: adjustment.reason, by: [adjustment.first_name, adjustment.last_name].filter(Boolean).join(' ') || adjustment.adjusted_by_email || t('delivery.ui.unknown') })}</strong><small>{fmtDate(adjustment.created_at)}</small></li>)}</ul>
                )}
              </section>
              <section className="logistics-panel"><h2 className="logistics-section"><ShieldCheck size={20} aria-hidden="true" /> {t('delivery.driverPayoutDetail.disputesTitle')}</h2>
                {(current.disputes || []).length === 0 ? <p className="dpx-empty">{t('delivery.driverPayoutDetail.disputesEmpty')}</p> : <ul className="dpx-event-list">{current.disputes.map((dispute) => <li key={dispute.id}><strong>{t(`delivery.detail.disputeSubjects.${dispute.subject}`)} · {t(`delivery.detail.disputeStatuses.${dispute.status}`)}</strong><small>{fmtDate(dispute.created_at)}</small></li>)}</ul>}
              </section>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
