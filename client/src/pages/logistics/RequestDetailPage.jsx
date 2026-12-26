import React, { useEffect, useState, useRef } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { displayUsd, displayDate } from './logisticsOrderDisplay';
import { getSourcingRequest } from '../../api/logistics';
import PageShell from '../../components/PageShell';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import LogisticsStatusPill from '../../components/logistics/LogisticsStatusPill';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';
import '../../styles/logistics/LogisticsBuyerExperience.css';

/**
 * RequestDetailPage - sourcing request detail (Phase 2 refactor).
 *
 * Now renders inside PageShell + the shared LogisticsLayout (previously it
 * skipped the site chrome entirely). Specifications and quotes use
 * token-based key/value rows and item cards; status pills use theme tones.
 */
export default function RequestDetailPage() {
  const { t, i18n } = useTranslation();
  const tx = (key, fallback, opts = {}) => t(key, { defaultValue: fallback, ...opts });
  const { id } = useParams();
  const [request, setRequest] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const sequence = useRef(0);

  const load = () => {
    const requestId = ++sequence.current;
    setLoading(true); setRequest(null);
    setError(null);
    getSourcingRequest(id)
      .then((r) => { if (requestId === sequence.current) setRequest(r.data); })
      .catch((err) => { if (requestId === sequence.current) setError(err?.response?.status === 404 ? 'notFound' : 'loadError'); })
      .finally(() => { if (requestId === sequence.current) setLoading(false); });
  };

  useEffect(() => { load(); return () => { sequence.current += 1; }; }, [id]);

  const renderBody = () => {
    if (loading) {
      return (
        <div className="lx-loading" role="status" aria-live="polite">
          <span className="lx-spinner" aria-hidden="true" />
          {tx('logistics.requestDetail.loading', 'Loading…')}
        </div>
      );
    }
    if (error || !request) {
      return (
        <div className="lx-empty" role="alert">
          <p>{error === 'loadError' ? tx('logistics.workspace.dataError.body', 'Data unavailable. Please try again.') : tx('logistics.requestDetail.notFound', 'Sourcing request not found.')}</p>
          <div className="lx-btn-row" style={{ justifyContent: 'center' }}>
            <button type="button" onClick={load} className="lx-action-secondary" data-track="ui.426706938f.1">
              {tx('logistics.workspace.dataError.retry', 'Try again')}
            </button>
            <Link to="/logistics/sourcing" className="lx-link">{tx('logistics.requestDetail.backToSourcing', '← Back to Sourcing')}</Link>
          </div>
        </div>
      );
    }

    return (
      <>
        <div className="lx-card lx-mb-6">
          <div className="lx-detail-head">
            <div>
              <p className="lx-detail-kicker">
                {request.reference} {request.origin_country && `· ${request.origin_country} → ${request.destination_country}`}
              </p>
              <h1 className="lx-detail-title">{request.title}</h1>
              <p className="lx-detail-sub">{request.description || tx('logistics.requestDetail.defaultDescription', 'No description provided.')}</p>
            </div>
            <LogisticsStatusPill status={request.status} />
          </div>
        </div>

        <div className="lx-two-col">
          <div className="lx-card">
            <h3 className="lx-card-title lx-mb-4">{tx('logistics.requestDetail.sections.specifications', 'Specifications')}</h3>
            <div className="lx-kv-list">
              <div className="lx-kv-row"><span className="lx-kv-label">{tx('logistics.requestDetail.labels.category', 'Category')}</span><span className="lx-kv-value">{request.category}</span></div>
              <div className="lx-kv-row"><span className="lx-kv-label">{tx('logistics.requestDetail.labels.targetQuantity', 'Target quantity')}</span><span className="lx-kv-value">{request.target_qty != null ? `${request.target_qty} ${request.target_unit || ''}` : '—'}</span></div>
              <div className="lx-kv-row"><span className="lx-kv-label">{tx('logistics.requestDetail.labels.targetPrice', 'Target price')}</span><span className="lx-kv-value">{displayUsd(request.target_price_usd, i18n.language)}</span></div>
              <div className="lx-kv-row"><span className="lx-kv-label">{tx('logistics.requestDetail.labels.budgetMax', 'Budget max')}</span><span className="lx-kv-value">{displayUsd(request.budget_max_usd, i18n.language)}</span></div>
              <div className="lx-kv-row"><span className="lx-kv-label">{tx('logistics.requestDetail.labels.destination', 'Destination')}</span><span className="lx-kv-value">{[request.destination_city, request.destination_country].filter(Boolean).join(', ') || '—'}</span></div>
              <div className="lx-kv-row"><span className="lx-kv-label">{tx('logistics.requestDetail.labels.preferredFreight', 'Preferred freight')}</span><span className="lx-kv-value">{request.preferred_freight || '—'}</span></div>
              <div className="lx-kv-row"><span className="lx-kv-label">{tx('logistics.requestDetail.labels.privateLabel', 'Private label')}</span><span className="lx-kv-value">{request.private_label == null ? '—' : request.private_label ? tx('logistics.requestDetail.labels.yes', 'Yes') : tx('logistics.requestDetail.labels.no', 'No')}</span></div>
              <div className="lx-kv-row"><span className="lx-kv-label">{tx('logistics.requestDetail.labels.customMfg', 'Custom manufacturing')}</span><span className="lx-kv-value">{request.custom_mfg == null ? '—' : request.custom_mfg ? tx('logistics.requestDetail.labels.yes', 'Yes') : tx('logistics.requestDetail.labels.no', 'No')}</span></div>
              <div className="lx-kv-row"><span className="lx-kv-label">{tx('logistics.requestDetail.labels.deadline', 'Deadline')}</span><span className="lx-kv-value">{displayDate(request.deadline, i18n.language)}</span></div>
              <div className="lx-kv-row"><span className="lx-kv-label">{tx('logistics.requestDetail.labels.business', 'Business')}</span><span className="lx-kv-value">{request.business_name || (request.business_id != null ? '—' : tx('logistics.requestDetail.values.personalRequest', 'Personal request'))}</span></div>
            </div>
            {request.specs && (
              <div className="lx-mt-6">
                <h4 className="lx-t-semibold lx-t-small lx-mb-4">{tx('logistics.requestDetail.labels.structuredSpecs', 'Structured specs')}</h4>
                <pre className="lx-t-xs" style={{ background: 'var(--color-bg)', color: 'var(--color-text-muted)', padding: 'var(--space-4)', borderRadius: 'var(--radius-lg)', overflowX: 'auto', border: '1px solid var(--color-border)' }}>
                  {JSON.stringify(request.specs, null, 2)}
                </pre>
              </div>
            )}
          </div>

          <div className="lx-card">
            <h3 className="lx-card-title lx-mb-4">
              {tx('logistics.requestDetail.quotes.title', 'Quotes ({{count}})', { count: Array.isArray(request.quotes) ? request.quotes.length : '—' })}
            </h3>
            {!Array.isArray(request.quotes) && <p role="status">{tx('logistics.workspace.dataError.body', 'Data unavailable')}</p>}
            {Array.isArray(request.quotes) && !request.quotes.length && (
              <div className="lx-empty">
                <div className="lx-empty-icon" aria-hidden="true">💬</div>
                <p>{tx('logistics.requestDetail.quotes.empty', 'No supplier quotes yet.')}</p>
              </div>
            )}
            {Array.isArray(request.quotes) && request.quotes.length > 0 && (
              <div className="lx-compact-stack">
                {request.quotes.map((q) => (
                  <div key={q.id} className="lx-item-card">
                    <div className="lx-item-card-head">
                      <div>
                        <div className="lx-t-bold lx-t-small">{q.reference}</div>
                        <div className="lx-t-xs lx-t-faint">{tx('logistics.requestDetail.quotes.supplier', 'Supplier #{{id}}', { id: q.supplier_id })}</div>
                      </div>
                      <LogisticsStatusPill status={q.status} />
                    </div>
                    <div className="lx-item-card-grid">
                      <div><span className="lx-kv-label">{tx('logistics.requestDetail.labels.quotedQty', 'Quoted qty')}: </span><strong>{q.qty_quoted}</strong></div>
                      <div><span className="lx-kv-label">{tx('logistics.requestDetail.labels.unitPrice', 'Unit price')}: </span><strong>{displayUsd(q.unit_price_usd, i18n.language)}</strong></div>
                      <div><span className="lx-kv-label">{tx('logistics.requestDetail.labels.freightEst', 'Freight est')}: </span><strong>{displayUsd(q.freight_est_usd, i18n.language)}</strong></div>
                      <div><span className="lx-kv-label">{tx('logistics.requestDetail.labels.leadTime', 'Lead time')}: </span><strong>{q.lead_time_days != null ? `${q.lead_time_days} ${tx('logistics.requestDetail.labels.days', 'days')}` : '—'}</strong></div>
                    </div>
                    {q.notes && <p className="lx-t-faint lx-t-small lx-mt-6" style={{ marginBottom: 0 }}>{q.notes}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </>
    );
  };

  return (
    <PageShell>
      <LogisticsLayout className="logistics-experience logistics-buyer-experience logistics-request-detail" showNav={false}>
        <div className="lx-workspaces">
          <div className="lx-back-row">
            <Link to="/logistics/sourcing" className="lx-link">
              {tx('logistics.requestDetail.backToSourcing', '← Back to Sourcing')}
            </Link>
          </div>
          {renderBody()}
        </div>
      </LogisticsLayout>
    </PageShell>
  );
}
