import { useContext, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshCw, AlertTriangle } from 'lucide-react';
import adminApi from '../../../lib/adminApi';
import { useAbortableFetch } from '../../lib/useAbortableFetch';
import { AuthContext } from '../../../context/AuthContext';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../../../api/authSessionEpoch';
import './FranchiseHQSections.css';
import MarketplaceRoyaltyReview from './MarketplaceRoyaltyReview';

const NS = 'adminFranchiseRoyaltyFailures';
const STATUS_OPTIONS = [
  { value: 'open', labelKey: 'statusOpen' },
  { value: 'parked', labelKey: 'statusParked' },
  { value: 'resolved', labelKey: 'statusResolved' },
  { value: 'all', labelKey: 'statusAll' },
];
const LIMIT = 50;
function amountText(amount, locale) {
  // The retry outbox carries the original integer amount_cents but has
  // NO currency column. Do not infer a denomination from an agreement
  // that could have changed since the failure or divide by 100.
  if (amount == null || !/^-?\d+$/.test(String(amount)) || (typeof amount === 'number' && !Number.isSafeInteger(amount))) return '—';
  return new Intl.NumberFormat(locale).format(BigInt(amount));
}
function dateText(value, locale) {
  if (!value) return '—';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}
function rowStatus(row) {
  return row.resolved_at ? 'resolved' : row.parked_at ? 'parked' : 'open';
}

// Read-only royalty failure outbox. Super-admin route guard remains in
// AdminApp and at the API; this workspace adds no re-drive mutation.
export default function FranchiseRoyaltyFailuresPage() {
  const { user } = useContext(AuthContext) || {};
  return <RoyaltyFailuresWorkspace key={`${user?.id ?? 'anonymous'}:${currentAuthEpoch()}`} />;
}

function RoyaltyFailuresWorkspace() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language || 'en';
  const [status, setStatus] = useState('open');
  const [page, setPage] = useState(1);
  const epoch = currentAuthEpoch();
  const scope = `${status}:${page}:${epoch}`;
  const { data, error, loading, reload } = useAbortableFetch(async (signal) => {
    const res = await adminApi.get('/admin/super/franchise-royalty-failures', {
      params: { status, limit: LIMIT, offset: (page - 1) * LIMIT },
      signal,
    });
    const body = res.data;
    if (!isCurrentAuthEpoch(epoch) || !Array.isArray(body?.failures) || !Number.isSafeInteger(body.total) || body.total < 0
      || (body.status != null && body.status !== status) || (body.offset != null && body.offset !== (page - 1) * LIMIT)) {
      throw new Error('Unexpected royalty failure response');
    }
    return { failures: body.failures, totalCount: body.total, scope };
  }, [status, page, epoch]);

  // Never show the previous filter/page or failed request as a genuine
  // empty result. Scope is checked during render, before effects rerun.
  const ready = data?.scope === scope && !loading && !error && isCurrentAuthEpoch(epoch);
  const failures = ready ? data.failures : [];
  const totalCount = ready ? data.totalCount : null;
  const pages = totalCount == null ? null : Math.max(1, Math.ceil(totalCount / LIMIT));
  const columns = ['thSource', 'thStatus', 'thAmountUnits', 'thAttempts', 'thError', 'thNextRetry', 'thParkedAt', 'thCreatedAt'];

  return (
    <main className="frhq-workspace frhq-royalty">
      <div className="frhq-royalty-inner">
        <header className="frhq-panel frhq-royalty-heading">
          <div>
            <h1>{t(`${NS}.title`)}</h1>
            <p className="frhq-row-meta">{t(`${NS}.subtitle`)}</p>
          </div>
          <button type="button" onClick={reload} disabled={loading} className="frhq-secondary">
            <RefreshCw size={18} className={loading ? 'animate-spin' : ''} aria-hidden="true" />{t('common.refresh')}
          </button>
        </header>
        <MarketplaceRoyaltyReview />
        <section className="frhq-panel frhq-royalty-filter">
          <label htmlFor="royalty-failure-status" className="frhq-label">{t(`${NS}.statusFilterLabel`)}</label>
          <select id="royalty-failure-status" className="frhq-field" value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}>
            {STATUS_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{t(`${NS}.${opt.labelKey}`)}</option>)}
          </select>
        </section>
        {error ? <section className="frhq-panel frhq-royalty-error" role="alert">
          <AlertTriangle size={20} aria-hidden="true" />
          {t('adminFranchiseSectionUnavailable')}
          <button className="frhq-btn-primary" type="button" onClick={reload}>{t('common.refresh')}</button>
        </section> : !ready ? <div className="frhq-panel" role="status">{t('adminFranchiseLoadingPipeline')}</div> : (
          <section className="frhq-panel frhq-royalty-results">
            {failures.length === 0 ? <div className="frhq-empty">{t(`${NS}.noEntries`)}</div> : (
              <div className="frhq-royalty-table-wrap">
                <table className="frhq-royalty-table">
                  <thead><tr>{columns.map(key => <th key={key} scope="col">{t(`${NS}.${key}`)}</th>)}</tr></thead>
                  <tbody>{failures.map(failure => {
                    const status = rowStatus(failure);
                    const values = [
                      <><bdi className="frhq-source">{failure.source_type}:{failure.source_id}</bdi>{(failure.city || failure.region) && <div className="frhq-row-meta">{[failure.city, failure.region].filter(Boolean).join(', ')}</div>}</>,
                      <span className={`frhq-status-pill frhq-status-${status}`}>{t(`${NS}.${STATUS_OPTIONS.find(opt => opt.value === status).labelKey}`)}</span>,
                      <><bdi className="frhq-money">{amountText(failure.amount_cents, locale)}</bdi><div className="frhq-row-meta">{t(`${NS}.currencyUnavailable`)}</div></>,
                      failure.attempts == null ? '—' : new Intl.NumberFormat(locale).format(failure.attempts),
                      failure.error || '—',
                      dateText(failure.next_retry_at, locale),
                      dateText(failure.parked_at, locale),
                      dateText(failure.created_at, locale),
                    ];
                    return <tr key={failure.id}>{values.map((value, i) => (
                      <td key={columns[i]} data-label={t(`${NS}.${columns[i]}`)}>{value}</td>
                    ))}</tr>;
                  })}</tbody>
                </table>
              </div>
            )}
            <footer className="frhq-royalty-pagination">
              <p className="frhq-row-meta">{t(`${NS}.pagination`, { from: failures.length === 0 ? 0 : (page - 1) * LIMIT + 1, to: failures.length === 0 ? 0 : Math.min(page * LIMIT, totalCount), total: totalCount })}</p>
              <div className="frhq-row-actions">
                <button type="button" className="frhq-secondary" disabled={page === 1} onClick={() => setPage(p => Math.max(1, p - 1))}>{t(`${NS}.previous`)}</button>
                <button type="button" className="frhq-secondary" disabled={page >= pages} onClick={() => setPage(p => Math.min(pages, p + 1))}>{t(`${NS}.next`)}</button>
              </div>
            </footer>
          </section>
        )}
      </div>
    </main>
  );
}
