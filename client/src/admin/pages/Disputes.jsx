import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Link }                from 'react-router-dom';
import { AlertTriangle }       from 'lucide-react';
import adminApi                from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import { adminDate } from '../lib/formatters';

const STATUS_TABS = ['open','under_review','resolved','closed','appeals'];

export default function AdminDisputes() {
  const { t } = useTranslation();
  const [tab,      setTab]      = useState('open');
  const [acting,   setActing]   = useState(null);
  // Slice C item 27: appeal queue + resolved-dispute reopen.
  const [appeals, setAppeals] = useState([]);
  const [appealsError, setAppealsError] = useState(null);
  const [appealsLoading, setAppealsLoading] = useState(false);
  const [appealNotes, setAppealNotes] = useState({});
  const [reopenFor, setReopenFor] = useState(null);
  const [reopenReason, setReopenReason] = useState('');
  const [reopenError, setReopenError] = useState(null);

  const { data, error, loading, reload } = useAbortableFetch(async (signal) => {
    const { data: payload } = await adminApi.get('/disputes/admin/all', {
      params: { status: tab === 'appeals' ? 'resolved' : tab }, signal,
    });
    return { disputes: payload.disputes || [], total: payload.total || 0 };
  }, [tab]);

  const loadAppeals = async () => {
    setAppealsLoading(true);
    setAppealsError(null);
    try {
      const { data: payload } = await adminApi.get('/disputes/admin/appeals', {
        params: { status: 'pending' },
      });
      setAppeals(payload.appeals || []);
    } catch (err) {
      setAppealsError(err.response?.data?.error || 'Failed to fetch appeals');
    } finally {
      setAppealsLoading(false);
    }
  };

  const handleDecideAppeal = async (appealId, decision) => {
    setActing(appealId);
    try {
      await adminApi.post(`/disputes/admin/appeals/${appealId}/decide`, {
        decision,
        note: appealNotes[appealId] || '',
      });
      await loadAppeals();
    } catch (err) {
      setAppealsError(err.response?.data?.error || 'Failed to decide appeal');
    } finally {
      setActing(null);
    }
  };

  const handleReopenResolved = async (disputeId) => {
    if (reopenReason.trim().length < 10) {
      setReopenError(t('adminDisputes.reopenReasonRequired'));
      return;
    }
    setActing(disputeId);
    setReopenError(null);
    try {
      // The server confirms the refund state first and moves no money.
      await adminApi.post(`/disputes/admin/${disputeId}/reopen`, { reason: reopenReason.trim() });
      setReopenFor(null);
      setReopenReason('');
      await reload();
    } catch (err) {
      setReopenError(err.response?.data?.error || 'Failed to reopen dispute');
    } finally {
      setActing(null);
    }
  };

  // Keep previously loaded disputes on failure; the error panel below makes
  // the outage visible instead of faking an empty queue.
  const disputes = data?.disputes ?? [];
  const total = data?.total ?? 0;

  // Slice C item 27: the appeals queue loads when its tab opens.
  useEffect(() => {
    if (tab === 'appeals') loadAppeals();
  }, [tab]);

  const handleStartReview = async (disputeId) => {
    setActing(disputeId);
    try {
      await adminApi.post(`/disputes/admin/${disputeId}/review`);
      // The list is owned by the abortable query. Reload the authoritative
      // record after the mutation instead of updating an undefined local
      // setter or leaving counts and tab results stale.
      await reload();
    } catch (err) {
      console.error(err);
    } finally {
      setActing(null);
    }
  };

  return (
    <div className="p-8">
      <div className="flex items-center gap-3 mb-6">
        <AlertTriangle size={22} className="text-fg-orange-muted" />
        <div>
          <h1 className="text-2xl font-bold text-fg-white">{t('adminDisputes.title')}</h1>
          <p className="text-fg-gray-muted text-sm mt-0.5">
            {tab === 'appeals'
              ? t('adminDisputes.appealsCount', { count: appeals.length })
              : t('adminDisputes.count', { count: total, status: t(`disputes.center.status.${tab === 'under_review' ? 'underReview' : tab}`, { defaultValue: tab }) })}
          </p>
        </div>
      </div>

      {/* Status tabs */}
      <div className="flex gap-2 mb-6">
        {STATUS_TABS.map(statusKey => (
          <button
            key={statusKey}
            onClick={() => setTab(statusKey)}
            className={`px-4 py-1.5 rounded-full text-xs font-semibold
                        capitalize transition ${
              tab === statusKey
                ? 'bg-solid-orange text-on-solid'
                : 'bg-surf-gray-800 text-fg-gray-muted hover:text-fg-white'
            }`}
          >
            {statusKey === 'appeals'
              ? t('adminDisputes.appealsTab')
              : t(`disputes.center.status.${statusKey === 'under_review' ? 'underReview' : statusKey}`, { defaultValue: statusKey })}
          </button>
        ))}
      </div>

      {/* Slice C item 27: appeal queue. An appeal is decided by a
          different admin than the one who decided the dispute; the
          server enforces that and returns 409 otherwise. */}
      {tab === 'appeals' && (
        appealsLoading ? (
          <div className="text-center py-16 text-fg-gray-muted">{t('common.loading')}</div>
        ) : appealsError ? (
          <AdminErrorState onRetry={loadAppeals} />
        ) : appeals.length === 0 ? (
          <div className="text-center py-16">
            <p className="text-fg-gray-muted font-medium">{t('adminDisputes.noAppeals')}</p>
          </div>
        ) : (
          <div className="space-y-4">
            {appeals.map(appeal => (
              <div key={appeal.id} className="bg-surf-gray-800 border border-line-gray-700 rounded-2xl p-5">
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div className="flex-1">
                    <p className="font-semibold text-fg-white">{appeal.job_title || `#${appeal.dispute_id}`}</p>
                    <p className="text-xs text-fg-gray-muted mt-1">
                      {t('adminDisputes.appealBy', { name: appeal.appellant_name })}
                      {' · '}
                      {t('adminDisputes.appealDecidedBy', { name: appeal.resolved_by_name || '-' })}
                      {' · '}
                      {adminDate(appeal.created_at)}
                    </p>
                    <p className="text-sm text-fg-gray mt-2 leading-relaxed">{appeal.reason}</p>
                    {appeal.resolution && (
                      <p className="text-xs text-fg-gray-muted mt-2 capitalize">
                        {t('adminDisputes.appealOriginalResolution', { resolution: appeal.resolution.replace(/_/g, ' ') })}
                        {appeal.refund_amount ? ` · $${parseFloat(appeal.refund_amount).toFixed(2)}` : ''}
                      </p>
                    )}
                  </div>
                </div>
                <div className="mt-4 flex gap-2 flex-wrap items-center">
                  <input
                    type="text"
                    value={appealNotes[appeal.id] || ''}
                    onChange={e => setAppealNotes(prev => ({ ...prev, [appeal.id]: e.target.value }))}
                    maxLength={2000}
                    placeholder={t('adminDisputes.appealNotePh')}
                    className="flex-1 min-w-52 px-3 py-2 bg-surf-gray-700 border border-line-gray-600 rounded-lg text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-orange-500"
                  />
                  <button
                    onClick={() => handleDecideAppeal(appeal.id, 'approved')}
                    disabled={acting === appeal.id}
                    className="px-3 py-2 bg-surf-green-900 text-fg-green text-xs font-semibold rounded-lg hover:bg-surf-green-800 disabled:opacity-85 transition"
                  >
                    {t('adminDisputes.appealApprove')}
                  </button>
                  <button
                    onClick={() => handleDecideAppeal(appeal.id, 'denied')}
                    disabled={acting === appeal.id}
                    className="px-3 py-2 bg-surf-red-900 text-fg-red text-xs font-semibold rounded-lg hover:bg-surf-red-800 disabled:opacity-85 transition"
                  >
                    {t('adminDisputes.appealDeny')}
                  </button>
                </div>
                <p className="text-xs text-fg-gray-muted mt-2">{t('adminDisputes.appealIndependenceNote')}</p>
              </div>
            ))}
          </div>
        )
      )}

      {tab !== 'appeals' && (error ? (
        <AdminErrorState onRetry={reload} />
      ) : loading ? (
        <div className="text-center py-16 text-fg-gray-muted">{t('common.loading')}</div>
      ) : disputes.length === 0 ? (
        <div className="text-center py-16">
          <p className="text-4xl mb-3">✓</p>
          <p className="text-fg-gray-muted font-medium">
            {t('adminDisputes.empty', { status: t(`disputes.center.status.${tab === 'under_review' ? 'underReview' : tab}`, { defaultValue: tab }) })}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {disputes.map(dispute => (
            <div key={dispute.id}
                 className="bg-surf-gray-800 border border-line-gray-700 rounded-2xl p-5">
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div className="flex-1">
                  <div className="flex items-center gap-2 flex-wrap mb-2">
                    <span className="text-xs font-mono text-fg-gray-muted">
                      #{dispute.id.split('-')[0]}
                    </span>
                    <span className={`text-xs font-medium px-2 py-0.5
                                      rounded-full capitalize ${
                      dispute.status === 'open'
                        ? 'bg-surf-yellow-900 text-fg-yellow-muted'
                        : dispute.status === 'under_review'
                        ? 'bg-surf-blue-900 text-fg-blue-muted'
                        : 'bg-surf-green-900 text-fg-green-muted'
                    }`}>
                      {t(`disputes.center.status.${dispute.status === 'under_review' ? 'underReview' : dispute.status}`, { defaultValue: dispute.status })}
                    </span>
                    <span className="text-xs px-2 py-0.5 bg-surf-gray-700
                                     text-fg-gray-muted rounded-full capitalize">
                      {dispute.reason.replace(/_/g,' ')}
                    </span>
                  </div>

                  <p className="font-semibold text-fg-white">
                    {dispute.job_title}
                  </p>

                  <div className="flex items-center gap-4 mt-2
                                  text-xs text-fg-gray-muted flex-wrap">
                    <span>
                      {t('adminDisputes.by')} <span className="text-fg-gray">
                        {dispute.opened_by_name}
                      </span>
                      {' '}({dispute.opened_by_role})
                    </span>
                    <span>
                      {t('adminDisputes.against')} <span className="text-fg-gray">
                        {dispute.against_user_name}
                      </span>
                    </span>
                    {dispute.job_amount && (
                      <span className="text-fg-white font-bold">
                        ${parseFloat(dispute.job_amount).toFixed(2)}
                      </span>
                    )}
                    <span>
                      {adminDate(dispute.created_at)}
                    </span>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex flex-col gap-2 items-end shrink-0">
                  <div className="flex gap-2 flex-wrap justify-end">
                    <div className="flex gap-1.5 text-xs text-fg-gray-muted">
                      <span title={t('adminDisputes.evidenceTitle')}>
                        📎 {t('adminDisputes.evidence', { count: dispute.evidence_count })}
                      </span>
                      <span title={t('adminDisputes.messagesTitle')}>
                        💬 {t('adminDisputes.messages', { count: dispute.message_count })}
                      </span>
                    </div>
                  </div>

                  <div className="flex gap-2">
                    {dispute.status === 'open' && (
                      <button
                        onClick={() => handleStartReview(dispute.id)}
                        disabled={acting === dispute.id}
                        className="px-3 py-1.5 bg-surf-blue-900 text-fg-blue
                                   text-xs font-semibold rounded-lg
                                   hover:bg-surf-blue-800 disabled:opacity-85
                                   transition"
                      >
                        {acting === dispute.id ? '...' : t('adminDisputes.startReview')}
                      </button>
                    )}
                    {/* Slice C item 27: reopen a resolved dispute with a
                        reason. The server confirms the refund state first
                        and moves no money. */}
                    {dispute.status === 'resolved' && reopenFor !== dispute.id && (
                      <button
                        onClick={() => { setReopenFor(dispute.id); setReopenReason(''); setReopenError(null); }}
                        className="px-3 py-1.5 bg-surf-amber-900 text-fg-amber
                                   text-xs font-semibold rounded-lg
                                   hover:bg-surf-amber-800 transition"
                      >
                        {t('adminDisputes.reopen')}
                      </button>
                    )}
                    <Link
                      to={`/admin/disputes/${dispute.id}`}
                      className="px-3 py-1.5 bg-surf-orange-900 text-fg-orange
                                 text-xs font-semibold rounded-lg
                                 hover:bg-surf-orange-800 transition"
                    >
                      {t('common.view')} →
                    </Link>
                  </div>
                </div>
              </div>

              {dispute.status === 'resolved' && reopenFor === dispute.id && (
                <div className="mt-3 pt-3 border-t border-line-gray-700">
                  <input
                    type="text"
                    value={reopenReason}
                    onChange={e => { setReopenReason(e.target.value); setReopenError(null); }}
                    maxLength={2000}
                    placeholder={t('adminDisputes.reopenReasonPh')}
                    className="w-full px-3 py-2 bg-surf-gray-700 border border-line-gray-600 rounded-lg text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-orange-500 mb-2"
                  />
                  {reopenError && (
                    <p className="text-xs text-fg-red-muted mb-2">{reopenError}</p>
                  )}
                  <div className="flex gap-2">
                    <button
                      onClick={() => handleReopenResolved(dispute.id)}
                      disabled={acting === dispute.id}
                      className="px-3 py-1.5 bg-solid-amber text-on-solid text-xs font-semibold rounded-lg hover:bg-solid-amber-hover disabled:opacity-85 transition"
                    >
                      {acting === dispute.id ? '...' : t('adminDisputes.reopenConfirm')}
                    </button>
                    <button
                      onClick={() => { setReopenFor(null); setReopenReason(''); setReopenError(null); }}
                      className="px-3 py-1.5 bg-surf-gray-700 text-fg-gray text-xs font-semibold rounded-lg hover:bg-surf-gray-600 transition"
                    >
                      {t('common.cancel')}
                    </button>
                  </div>
                  <p className="text-xs text-fg-gray-muted mt-2">{t('adminDisputes.reopenMoneyNote')}</p>
                </div>
              )}

              {/* Evidence deadline indicator */}
              {dispute.status === 'open' && dispute.evidence_deadline && (
                <div className="mt-3 pt-3 border-t border-line-gray-700
                                flex items-center gap-2">
                  <AlertTriangle size={12} className="text-fg-yellow-muted" />
                  <p className="text-xs text-fg-yellow-muted">
                    {t('adminDisputes.evidenceDeadline')}{' '}
                    {adminDate(dispute.evidence_deadline)}
                    {new Date(dispute.evidence_deadline) < new Date() &&
                      ` - ${t('adminDisputes.expired')}`
                    }
                  </p>
                </div>
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
