import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import api from '../api/axios';
import { formatCents } from '../lib/format';
import useLiveRefresh from '../hooks/useLiveRefresh';
import PageShell from '../components/PageShell';
import HelperWorkNotice from '../components/HelperWorkNotice';
import PageMeta from '../components/PageMeta';
import BidDeadlineNotice from '../components/BidDeadlineNotice';
import '../components/HelperWorkPanel.css';
import EditBidModal from '../components/jobs/EditBidModal';

const BID_STATUS_FILTERS = ['all', 'pending', 'accepted', 'rejected', 'withdrawn'];

const BID_STATUS_COLORS = {
  pending:   'bg-[var(--color-warning-bg)] text-[var(--color-warning)]',
  accepted:  'bg-[var(--color-success-bg)] text-[var(--color-success)]',
  rejected:  'bg-[var(--color-error-bg)] text-[var(--color-error)]',
  withdrawn: 'bg-[var(--color-surface-2)] text-[var(--color-text-muted)]',
};

const JOB_STATUS_COLORS = {
  published:   'bg-[var(--color-info-bg)] text-[var(--color-info)]',
  matched:     'bg-[var(--color-info-bg)] text-[var(--color-info)]',
  accepted:    'bg-[var(--color-success-bg)] text-[var(--color-success)]',
  in_progress: 'bg-[var(--color-primary-bg)] text-[var(--color-primary)]',
  completed:   'bg-[var(--color-surface-2)] text-[var(--color-text-muted)]',
  cancelled:   'bg-[var(--color-error-bg)] text-[var(--color-error)]',
};

function BidStatusBadge({ status }) {
  const { t } = useTranslation();
  const labels = {
    pending:   t('myBids.statusPending',   { defaultValue: 'Pending' }),
    accepted:  t('myBids.statusAccepted',  { defaultValue: 'Accepted' }),
    rejected:  t('myBids.statusRejected',  { defaultValue: 'Rejected' }),
    withdrawn: t('myBids.statusWithdrawn', { defaultValue: 'Withdrawn' }),
  };
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${BID_STATUS_COLORS[status] || 'bg-[var(--color-surface-3)] text-[var(--color-text-muted)]'}`}>
      {labels[status] || status}
    </span>
  );
}

function JobStatusBadge({ status }) {
  const { t } = useTranslation();
  const labels = {
    published:   t('myBids.jobOpen',        { defaultValue: 'Job Open' }),
    matched:     t('myBids.jobOpen',        { defaultValue: 'Job Open' }),
    accepted:    t('myBids.jobAwarded',     { defaultValue: 'Job Awarded' }),
    in_progress: t('myBids.jobInProgress',  { defaultValue: 'In Progress' }),
    completed:   t('myBids.jobCompleted',   { defaultValue: 'Completed' }),
    cancelled:   t('myBids.jobCancelled',   { defaultValue: 'Job Cancelled' }),
  };
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${JOB_STATUS_COLORS[status] || 'bg-[var(--color-surface-3)] text-[var(--color-text-muted)]'}`}>
      {labels[status] || status}
    </span>
  );
}

export default function MyBidsPage() {
  const { t } = useTranslation();

  const [bids, setBids] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [filter, setFilter] = useState('all');
  const [withdrawing, setWithdrawing] = useState(null); // bid id currently being withdrawn
  const [editingBid, setEditingBid] = useState(null);

  const fetchBids = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setError(false);
    }
    try {
      const res = await api.get('/bids/me');
      const data = Array.isArray(res.data) ? res.data : (res.data?.bids || []);
      setBids(data);
    } catch (err) {
      console.error('MyBidsPage: failed to load bids', err);
      if (!silent) setError(true);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => { fetchBids(); }, [fetchBids]);

  // H-7: bid status (accepted, rejected, withdrawn, job changes) updates in place.
  useLiveRefresh(() => fetchBids({ silent: true }), { events: ['bid:updated'], notificationTypes: ['bid_*', 'job_*'] });

  const handleWithdraw = useCallback(async (bidId) => {
    if (!window.confirm(t('myBids.withdrawConfirm', { defaultValue: 'Are you sure you want to withdraw this bid?' }))) return;
    setWithdrawing(bidId);
    try {
      await api.post(`/bids/${bidId}/withdraw`);
      setBids(prev => prev.map(b => b.id === bidId ? { ...b, status: 'withdrawn' } : b));
      toast.success(t('myBids.withdrawSuccess', { defaultValue: 'Bid withdrawn.' }));
    } catch (err) {
      console.error('MyBidsPage: failed to withdraw bid', err);
      const msg = err.response?.data?.message || err.response?.data?.error || t('myBids.withdrawError', { defaultValue: 'Failed to withdraw bid.' });
      toast.error(typeof msg === 'string' ? msg : t('myBids.withdrawError', { defaultValue: 'Failed to withdraw bid.' }));
    } finally {
      setWithdrawing(null);
    }
  }, [t]);

  const displayed = filter === 'all'
    ? bids
    : bids.filter(b => b.status === filter);

  const counts = BID_STATUS_FILTERS.reduce((acc, s) => {
    acc[s] = s === 'all' ? bids.length : bids.filter(b => b.status === s).length;
    return acc;
  }, {});

  const pendingCount  = counts.pending  || 0;
  const acceptedCount = counts.accepted || 0;

  return (
    <PageShell>
      <PageMeta title={t('myBids.title', { defaultValue: 'My Bids' })} noIndex />
      <HelperWorkNotice />
      <div className="flex-1 max-w-3xl mx-auto w-full px-4 py-8">

        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-bold text-[var(--color-text)]">{t('myBids.title', { defaultValue: 'My Bids' })}</h1>
            <p className="text-sm text-[var(--color-text-faint)] mt-0.5">
              {t('myBids.subtitle', { defaultValue: 'Jobs you have placed bids on' })}
            </p>
          </div>
          <Link
            to="/jobs"
            className="flex items-center gap-1.5 bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-sm font-semibold px-4 py-2 rounded-xl transition"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
            </svg>
            {t('helperDashboard.findJobs', { defaultValue: 'Find Jobs' })}
          </Link>
        </div>

        {/* Summary strip */}
        {!loading && !error && bids.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
            <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-xl p-3 text-center">
              <p className="text-xl font-bold text-[var(--color-text)]">{bids.length}</p>
              <p className="text-[10px] text-[var(--color-text-faint)] uppercase tracking-wider mt-0.5">{t('myBids.totalBids', { defaultValue: 'Total' })}</p>
            </div>
            <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-xl p-3 text-center">
              <p className="text-xl font-bold text-[var(--color-warning)]">{pendingCount}</p>
              <p className="text-[10px] text-[var(--color-text-faint)] uppercase tracking-wider mt-0.5">{t('myBids.statusPending', { defaultValue: 'Pending' })}</p>
            </div>
            <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-xl p-3 text-center">
              <p className="text-xl font-bold text-[var(--color-success)]">{acceptedCount}</p>
              <p className="text-[10px] text-[var(--color-text-faint)] uppercase tracking-wider mt-0.5">{t('myBids.statusAccepted', { defaultValue: 'Accepted' })}</p>
            </div>
            <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-xl p-3 text-center">
              <p className="text-xl font-bold text-[var(--color-error)]">{counts.rejected || 0}</p>
              <p className="text-[10px] text-[var(--color-text-faint)] uppercase tracking-wider mt-0.5">{t('myBids.statusRejected', { defaultValue: 'Rejected' })}</p>
            </div>
          </div>
        )}

        {/* Filter tabs */}
        <div className="flex gap-2 mb-6 overflow-x-auto pb-1">
          {BID_STATUS_FILTERS.map(s => (
            <button
              key={s}
              onClick={() => setFilter(s)}
              className={`flex-shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                filter === s
                  ? 'bg-solid-orange text-on-solid'
                  : 'bg-[var(--color-surface-2)] text-[var(--color-text-faint)] hover:text-fg-white hover:bg-[var(--color-surface-3)]'
              }`} data-track="ui.e0c430728e.1"
            >
              {s === 'all'
                ? `${t('dashboard.jobs.all', { defaultValue: 'All' })} (${counts.all})`
                : `${t(`myBids.status${s.charAt(0).toUpperCase()}${s.slice(1)}`, { defaultValue: s })} (${counts[s] || 0})`
              }
            </button>
          ))}
        </div>

        {/* Error */}
        {error && (
          <div className="mb-4 p-3 bg-[var(--color-error-bg)] border border-[var(--color-error)] rounded-xl text-sm text-[var(--color-error)] flex items-center justify-between">
            <span>{t('myBids.loadError', { defaultValue: 'Failed to load bids.' })}</span>
            <button onClick={fetchBids} className="text-fg-orange-muted hover:text-[var(--color-primary)] font-medium" data-track="ui.e0c430728e.2">
              {t('dashboard.pulse.retry')}
            </button>
          </div>
        )}

        {/* Loading skeletons */}
        {loading && (
          <div className="space-y-3">
            {[1, 2, 3].map(i => (
              <div key={i} className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl p-5 animate-pulse">
                <div className="h-4 bg-[var(--color-surface-2)] rounded w-2/5 mb-3" />
                <div className="h-3 bg-[var(--color-surface-2)] rounded w-3/5" />
              </div>
            ))}
          </div>
        )}

        {/* Empty state */}
        {!loading && !error && displayed.length === 0 && (
          <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl p-12 text-center">
            <svg className="w-12 h-12 text-[var(--color-text-faint)] mx-auto mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
            </svg>
            <p className="text-[var(--color-text-faint)] text-sm mb-4">
              {filter === 'all'
                ? t('myBids.noBids', { defaultValue: 'You have not placed any bids yet.' })
                : t('myBids.noBidsInStatus', { status: filter, defaultValue: `No ${filter} bids.` })}
            </p>
            {filter === 'all' && (
              <Link
                to="/jobs"
                className="inline-flex items-center gap-1.5 bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-sm font-semibold px-4 py-2 rounded-xl transition"
              >
                {t('myBids.findJobsToBid', { defaultValue: 'Find Jobs to Bid On' })}
              </Link>
            )}
          </div>
        )}

        {/* Bid list */}
        {!loading && displayed.length > 0 && (
          <div className="space-y-3">
            {displayed.map(bid => {
              const isAccepted = bid.status === 'accepted';
              const isPending  = bid.status === 'pending';
              const jobStillOpen = ['published', 'matched', 'negotiating'].includes(bid.job_status);
              return (
                <div
                  key={bid.id}
                  className={`bg-[var(--color-surface)] border rounded-2xl p-5 transition group ${
                    isAccepted
                      ? 'border-[var(--color-success)]'
                      : 'border-[var(--color-border)] hover:border-[var(--color-border)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      {/* Status badges */}
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <BidStatusBadge status={bid.status} />
                        <JobStatusBadge status={bid.job_status} />
                      </div>

                      {/* Job title */}
                      <Link
                        to={`/bids/${bid.id}`}
                        className="inline-block text-[var(--color-text)] font-semibold text-base group-hover:text-fg-orange-muted transition truncate"
                      >
                        {bid.job_title || t('myBids.untitledJob', { defaultValue: 'Untitled Job' })}
                      </Link>

                      {/* Job meta */}
                      <p className="text-xs text-[var(--color-text-faint)] mt-0.5">
                        {[bid.job_category, bid.location_city, bid.location_state].filter(Boolean).join(' · ')}
                      </p>

                      {/* Bid amount */}
                      <p className="text-sm font-semibold text-[var(--color-success)] mt-1">
                        {bid.amount
                          ? formatCents(Math.round(parseFloat(bid.amount) * 100), { currency: bid.currency_code || 'USD' })
                          : t('myBids.noAmount', { defaultValue: 'No amount specified' })}
                        {bid.eta_hours && (
                          <span className="text-[var(--color-text-faint)] font-normal ml-2">
                            · {bid.eta_hours}h {t('myBids.estimated', { defaultValue: 'est.' })}
                          </span>
                        )}
                      </p>

                      {/* Bid message preview */}
                      {bid.message && (
                        <p className="text-xs text-[var(--color-text-faint)] mt-1.5 line-clamp-2 italic">
                          "{bid.message}"
                        </p>
                      )}

                      <BidDeadlineNotice bid={bid} />

                      {/* Bid date */}
                      <p className="text-[11px] text-[var(--color-text-faint)] mt-1.5">
                        {t('myBids.bidPlaced', { defaultValue: 'Bid placed' })}{' '}
                        {new Date(bid.created_at).toLocaleDateString()}
                      </p>
                    </div>

                    {/* Actions */}
                    <div className="flex flex-col gap-2 flex-shrink-0">
                      <Link
                        to={`/bids/${bid.id}`}
                        className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-[var(--color-surface-2)] hover:bg-[var(--color-surface-3)] text-[var(--color-text-muted)] hover:text-[var(--color-text)] transition text-center"
                      >
                        {t('myBids.viewBid', { defaultValue: 'View Bid' })}
                      </Link>
                      {isAccepted && (
                        <Link
                          to={`/jobs/${bid.job_id}`}
                          className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-solid-emerald hover:bg-solid-emerald-hover text-on-solid transition text-center"
                        >
                          {t('myBids.viewJob', { defaultValue: 'View Job' })}
                        </Link>
                      )}
                      {isPending && jobStillOpen && (
                        <button
                          type="button"
                          onClick={() => setEditingBid(bid)}
                          className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-[var(--color-surface-2)] hover:bg-[var(--color-surface-3)] text-[var(--color-primary)] transition text-center" data-track="ui.e0c430728e.3"
                        >
                          {t('myBids.edit')}
                        </button>
                      )}
                      {isPending && jobStillOpen && (
                        <button
                          onClick={() => handleWithdraw(bid.id)}
                          disabled={withdrawing === bid.id}
                          className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-[var(--color-error-bg)] hover:bg-[var(--color-error-bg)] text-[var(--color-error)] border border-[var(--color-error)] transition disabled:opacity-85 disabled:cursor-not-allowed text-center" data-track="ui.e0c430728e.4"
                        >
                          {withdrawing === bid.id
                            ? t('myBids.withdrawing', { defaultValue: 'Withdrawing…' })
                            : t('myBids.withdraw', { defaultValue: 'Withdraw' })}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {editingBid && (
          <EditBidModal
            bid={editingBid}
            onClose={() => setEditingBid(null)}
            onSaved={(saved) => setBids(prev => prev.map(b => (b.id === saved?.id ? { ...b, ...saved } : b)))}
          />
        )}
      </div>
    </PageShell>
  );
}
