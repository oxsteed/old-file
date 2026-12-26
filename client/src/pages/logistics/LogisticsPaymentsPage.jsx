import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageShell from '../../components/PageShell';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import { listMyPaymentAttempts } from '../../api/logistics';
import { formatUsdMinor, knownCount, positiveId } from './logisticsFinanceDisplay';
import { displayDate } from './logisticsOrderDisplay';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';
import '../../styles/logistics/LogisticsCheckout.css';
import '../../styles/logistics/LogisticsFinanceExperience.css';

/**
 * LogisticsPaymentsPage - buyer-facing list of all logistics payment
 * attempts (Phase 3).
 *
 * Each row shows the attempt state (pending / processing / succeeded /
 * failed / refunded) plus an explicit settled-vs-awaiting badge: "Settled"
 * appears only when the server confirmed settlement (Stripe webhook or a
 * committed Credit reversal). Awaiting rows link back to checkout for
 * status polling / retry.
 */
export default function LogisticsPaymentsPage() {
  const { t, i18n } = useTranslation();
  const tx = (key, fallback, opts = {}) => t(key, { defaultValue: fallback, ...opts });
  const [attempts, setAttempts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(null);
  const [loadedOffset, setLoadedOffset] = useState(null);
  const sequence = useRef(0);
  const limit = 50;

  const load = () => {
    const request = ++sequence.current;
    setLoading(true); setLoadedOffset(null); setError(null);
    listMyPaymentAttempts({ limit, offset }).then(res => {
      if (request !== sequence.current) return;
      const data = res?.data ?? res;
      if (!Array.isArray(data?.attempts)) throw new Error('Unavailable');
      const resultOffset = knownCount(data.offset), resultTotal = knownCount(data.total);
      if (resultOffset !== null && resultOffset !== offset) throw new Error('Wrong payment history scope');
      setAttempts(data.attempts); setTotal(resultTotal !== null && resultTotal >= offset + data.attempts.length ? resultTotal : null); setLoadedOffset(offset);
    }).catch(() => { if (request === sequence.current) setError(tx('logistics.workspace.dataError.body', 'Payment history unavailable. Please try again.')); })
      .finally(() => { if (request === sequence.current) setLoading(false); });
  };

  useEffect(() => { load(); return () => { sequence.current += 1; }; }, [offset]);
  const ready = !loading && !error && loadedOffset === offset;
  const money = attempt => attempt.currency === 'USD' ? formatUsdMinor(attempt.amount_cents, i18n.language) : '—';
  // Static key map (kept literal so the i18n static-key gate can verify it).
  // Server attempt statuses: pending | processing | succeeded | failed | canceled.
  const stateLabel = (status) => {
    switch (status) {
      case 'superseded': return tx('logistics.checkout.payments.states.superseded');
      case 'pending': return tx('logistics.checkout.payments.states.pending', 'Pending');
      case 'processing': return tx('logistics.checkout.payments.states.processing', 'Processing');
      case 'succeeded': return tx('logistics.checkout.payments.states.succeeded', 'Succeeded');
      case 'failed': return tx('logistics.checkout.payments.states.failed', 'Failed');
      case 'canceled': return tx('logistics.checkout.payments.states.canceled', 'Canceled');
      case 'refunded': return tx('logistics.checkout.payments.states.refunded', 'Refunded');
      default: return status || t('common.unknown');
    }
  };
  const installmentLabel = (name) => (name === 'final'
    ? tx('logistics.checkout.schedule.final', 'Final balance')
    : name === 'deposit' ? tx('logistics.checkout.schedule.deposit', 'Deposit') : t('common.unknown'));
  const methodLabel = (m) => (m === 'credit'
    ? tx('logistics.checkout.method.credit', 'OxSteed Credit')
    : m === 'stripe' ? tx('logistics.checkout.method.stripe', 'Card via Stripe') : t('common.unknown'));

  const renderBody = () => {
    if (loading || (!error && !ready)) {
      return (
        <div className="lx-loading" role="status" aria-live="polite">
          <span className="lx-spinner" aria-hidden="true" />
          {tx('logistics.checkout.loading', 'Loading checkout…')}
        </div>
      );
    }
    if (error) {
      return (
        <div className="lx-empty" role="alert">
          <p>{error}</p>
          <button type="button" onClick={load} className="lx-action-secondary">
            {tx('logistics.workspace.dataError.retry', 'Try again')}
          </button>
        </div>
      );
    }
    if (attempts.length === 0 && offset === 0) {
      return (
        <div className="lx-empty" role="status">
          <div className="lx-empty-icon" aria-hidden="true">💳</div>
          <p>{tx('logistics.checkout.payments.empty', 'No payment attempts yet.')}</p>
          <Link to="/logistics/buyer" className="lx-action-secondary">
            {tx('logistics.checkout.backToDashboard', 'Back to buyer dashboard')}
          </Link>
        </div>
      );
    }
    return (
      <div className="lx-card logistics-finance-history">
        <p className="logistics-finance-scope" role="status">{t('logistics.checkout.payments.pageCount', { from: attempts.length ? offset + 1 : 0, to: offset + attempts.length, total: total ?? '—' })}</p>
        {!attempts.length && <p>{t('logistics.checkout.payments.empty')}</p>}
        <div className="lx-table-wrap logistics-table-wrap" role="region" tabIndex={0} aria-label={t('logistics.checkout.payments.title')}>
          <table className="lx-table lx-t-small" role="table">
            <thead role="rowgroup">
              <tr>
                <th scope="col">{tx('logistics.checkout.payments.headers.date', 'Date')}</th>
                <th scope="col">{tx('logistics.checkout.payments.headers.reference', 'Reference')}</th>
                <th scope="col">{tx('logistics.checkout.payments.headers.installment', 'Installment')}</th>
                <th scope="col">{tx('logistics.checkout.payments.headers.method', 'Method')}</th>
                <th scope="col" style={{ textAlign: 'end' }}>{tx('logistics.checkout.payments.headers.amount', 'Amount')}</th>
                <th scope="col">{tx('logistics.checkout.payments.headers.status', 'Status')}</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {attempts.map((a) => {
                // 'succeeded' is set only with settled_at by the signed
                // webhook / committed Credit settlement: it means settled.
                const settled = a.status === 'succeeded' && a.settled_at && Number.isFinite(new Date(a.settled_at).getTime());
                const awaiting = ['pending', 'processing'].includes(a.status);
                const actionable = awaiting || ['failed', 'canceled'].includes(a.status);
                const validInstallment = ['deposit', 'final'].includes(a.installment);
                const isOrder = a.subject_type === 'purchase_order' && positiveId(a.purchase_order_id) && a.participant_id == null;
                const isParticipant = a.subject_type === 'pooled_participant' && positiveId(a.participant_id) && a.purchase_order_id == null;
                const subjectId = isOrder ? a.purchase_order_id : isParticipant ? a.participant_id : null;
                const checkoutHref = validInstallment && actionable && ['credit','stripe'].includes(a.method) && a.currency === 'USD' && isOrder
                  ? `/logistics/checkout?purchase_order_id=${a.purchase_order_id}&installment=${a.installment}`
                  : validInstallment && actionable && ['credit','stripe'].includes(a.method) && a.currency === 'USD' && isParticipant
                    ? `/logistics/checkout?participant_id=${a.participant_id}&installment=${a.installment}` : null;
                const tone = settled ? 'ok' : awaiting ? 'pending' : a.status === 'failed' ? 'error' : a.status === 'superseded' ? 'pending' : 'info';
                return (
                  <tr key={a.id} role="row">
                    <td role="cell" data-label={t('logistics.checkout.payments.headers.date')}>{displayDate(a.created_at, i18n.language)}</td>
                    <td role="cell" data-label={t('logistics.checkout.payments.headers.reference')}>
                      {checkoutHref ? (
                        <Link to={checkoutHref} className="lx-link">{a.reference || (subjectId ? `#${subjectId}` : `#${a.id}`)}</Link>
                      ) : (
                        <span className="lx-code">{a.reference || (subjectId ? `#${subjectId}` : `#${a.id}`)}</span>
                      )}
                    </td>
                    <td role="cell" data-label={t('logistics.checkout.payments.headers.installment')}>{installmentLabel(a.installment)}</td>
                    <td role="cell" data-label={t('logistics.checkout.payments.headers.method')}>{methodLabel(a.method)}</td>
                    <td role="cell" data-label={t('logistics.checkout.payments.headers.amount')} style={{ textAlign: 'end' }} className="lx-t-bold">{money(a)}</td>
                    <td role="cell" data-label={t('logistics.checkout.payments.headers.status')}>
                      <span className="logistics-status" data-tone={tone}>{stateLabel(a.status)}</span>
                      {(settled || awaiting) && <small className="logistics-finance-settlement-note">{settled
                        ? tx('logistics.checkout.payments.settledBadge', 'Settled')
                        : tx('logistics.checkout.payments.awaitingBadge', 'Awaiting settlement')}</small>}

                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {(offset > 0 || (total != null && offset + attempts.length < total)) && <nav className="lx-pagination" aria-label={t('logistics.checkout.payments.title')}>
          <button type="button" className="lx-btn-secondary" disabled={offset === 0} onClick={() => setOffset(value => Math.max(0, value - limit))}>{t('logistics.hub.prevPage')}</button>
          {total != null && <span className="lx-pagination-indicator" role="status">{t('logistics.hub.pageOf', { page: Math.floor(offset / limit) + 1, pages: Math.max(1, Math.ceil(total / limit)) })}</span>}
          <button type="button" className="lx-btn-secondary" disabled={total == null || offset + attempts.length >= total || attempts.length === 0} onClick={() => setOffset(value => value + limit)}>{t('logistics.hub.nextPage')}</button>
        </nav>}
      </div>
    );
  };

  return (
    <PageShell>
      <LogisticsLayout
        className="logistics-experience logistics-finance-experience logistics-payments-experience"
        title={tx('logistics.checkout.payments.title', 'My logistics payments')}
        subtitle={tx('logistics.checkout.payments.subtitle', 'Every payment attempt, with settlement confirmed by OxSteed.')}
      >
        <div className="lx-workspaces">{renderBody()}</div>
      </LogisticsLayout>
    </PageShell>
  );
}
