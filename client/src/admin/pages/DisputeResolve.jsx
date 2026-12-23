import { useState }  from 'react';
import { useTranslation } from 'react-i18next';
import { useParams, useNavigate } from 'react-router-dom';
import adminApi                 from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import ConfirmDialog from '../lib/ConfirmDialog';
import { adminDate } from '../lib/formatters';

const RESOLUTION_OPTIONS = [
  {
    value: 'refund_customer',
    labelKey: 'fullRefund',
    descriptionKey: 'fullRefundDescription',
    color: 'border-line-green-500 bg-surf-green-950'
  },
  {
    value: 'split_resolution',
    labelKey: 'partialRefund',
    descriptionKey: 'partialRefundDescription',
    color: 'border-line-yellow-500 bg-surf-yellow-950',
    needsAmount: true
  },
  {
    value: 'helper_wins',
    labelKey: 'releaseToHelper',
    descriptionKey: 'releaseToHelperDescription',
    color: 'border-line-blue-500 bg-surf-blue-950'
  },
  {
    value: 'dismissed',
    labelKey: 'dismiss',
    descriptionKey: 'dismissDescription',
    color: 'border-gray-500 bg-surf-gray-800'
  }
];

export default function DisputeResolve() {
  const { t } = useTranslation();
  const { disputeId }            = useParams();
  const navigate                 = useNavigate();
  const [resolution,  setResolution] = useState('');
  const [notes,       setNotes]  = useState('');
  const [summary,     setSummary] = useState('');
  const [refundAmt,   setRefundAmt] = useState('');
  const [submitting,  setSubmitting] = useState(false);
  const [formError,   setFormError]  = useState(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  // Slice C item 27/28: evidence visibility + resolved-dispute reopen.
  const [togglingVisibility, setTogglingVisibility] = useState(null);
  const [reopenReason, setReopenReason] = useState('');
  const [reopenError, setReopenError] = useState(null);
  const [reopening, setReopening] = useState(false);

  const handleToggleVisibility = async (item) => {
    const next = item.visibility === 'shared' ? 'admin_only' : 'shared';
    setTogglingVisibility(item.id);
    try {
      await adminApi.post(`/disputes/${disputeId}/evidence/${item.id}/visibility`, { visibility: next });
      await reload();
    } catch (err) {
      setFormError(err.response?.data?.error || 'Failed to change evidence visibility.');
    } finally {
      setTogglingVisibility(null);
    }
  };

  const handleReopenResolved = async () => {
    if (reopenReason.trim().length < 10) {
      setReopenError(t('adminDisputeResolve.reopenReasonRequired'));
      return;
    }
    setReopening(true);
    setReopenError(null);
    try {
      // The server confirms the refund state first and moves no money.
      await adminApi.post(`/disputes/admin/${disputeId}/reopen`, { reason: reopenReason.trim() });
      navigate('/admin/disputes?reopened=true');
    } catch (err) {
      setReopenError(err.response?.data?.error || 'Failed to reopen dispute.');
    } finally {
      setReopening(false);
    }
  };

  const { data, error: loadError, loading, reload } = useAbortableFetch(async (signal) => {
    const { data: res } = await adminApi.get(`/disputes/${disputeId}`, { signal });
    return res;
  }, [disputeId]);

  const handleResolve = (e) => {
    e.preventDefault();
    if (!resolution) {
      setFormError(t('adminDisputeResolve.resolutionRequired'));
      return;
    }
    if (!notes.trim()) {
      setFormError(t('adminDisputeResolve.notesRequired'));
      return;
    }
    if (!summary.trim()) {
      setFormError(t('adminDisputeResolve.summaryRequired'));
      return;
    }
    if (resolution === 'split_resolution' && !refundAmt) {
      setFormError(t('adminDisputeResolve.refundRequired'));
      return;
    }
    setFormError(null);
    setConfirmOpen(true);
  };

  // ConfirmDialog keeps itself open and shows the error if this throws.
  const confirmResolve = async () => {
    setSubmitting(true);
    try {
      const { data } = await adminApi.post(`/disputes/admin/${disputeId}/resolve`, {
        resolution,
        resolution_notes: notes,
        resolution_summary: summary.trim(),
        ...(resolution === 'split_resolution' && {
          refund_amount: parseFloat(refundAmt)
        })
      });
      // ADM-016: above-threshold refunds queue for a second admin (202)
      // instead of resolving immediately.
      if (data?.code === 'money_movement_pending_approval') {
        navigate('/admin/super/money-approvals?queued=1');
      } else {
        navigate('/admin/disputes?resolved=true');
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return (
    <div className="p-8 text-center text-fg-gray-muted">{t('adminDisputeResolve.loading')}</div>
  );

  if (loadError || !data) return (
    <div className="p-8 max-w-4xl">
      <AdminErrorState onRetry={reload} />
    </div>
  );

  const { dispute, evidence } = data;

  return (
    <div className="p-8 max-w-4xl">
      <h1 className="text-2xl font-bold text-fg-white mb-2">
        {t('adminDisputeResolve.title')}
      </h1>
      <p className="text-fg-gray-muted text-sm mb-8">
        {t('adminDisputeResolve.job')}: <span className="text-fg-white">{dispute.job_title}</span>
        {' '}· {t('adminDisputeResolve.amountAtStake')}:{' '}
        <span className="text-fg-orange-muted font-bold">
          ${parseFloat(dispute.job_amount || 0).toFixed(2)}
        </span>
      </p>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">

        {/* Evidence summary */}
        <div className="bg-surf-gray-800 border border-line-gray-700 rounded-2xl p-5">
          <h2 className="font-semibold text-fg-white mb-4">
            {t('adminDisputeResolve.evidence', { count: evidence.length })}
          </h2>
          {evidence.length === 0 ? (
            <p className="text-fg-gray-muted text-sm text-center py-6">
              {t('adminDisputeResolve.noEvidence')}
            </p>
          ) : (
            <div className="space-y-4 max-h-80 overflow-y-auto pr-1">
              {evidence.map(item => (
                <div key={item.id}
                     className={`rounded-xl p-3 text-sm ${
                  item.submitter_role === 'client'
                    ? 'bg-blue-500/14 border border-blue-800'
                    : item.submitter_role === 'admin'
                    ? 'bg-purple-500/14 border border-purple-800'
                    : 'bg-green-500/14 border border-green-800'
                }`}>
                  <div className="flex items-center gap-2 mb-2">
                    <span className={`text-xs font-semibold capitalize
                                      px-2 py-0.5 rounded-full ${
                      item.submitter_role === 'client'
                        ? 'bg-surf-blue-900 text-fg-blue'
                        : item.submitter_role === 'admin'
                        ? 'bg-surf-purple-900 text-fg-purple'
                        : 'bg-surf-green-900 text-fg-green'
                    }`}>
                      {item.submitter_role}
                    </span>
                    <span className="text-xs text-fg-gray-muted">
                      {item.submitted_by_name}
                    </span>
                    <span className="text-xs text-fg-gray ml-auto">
                      {adminDate(item.created_at)}
                    </span>
                    {/* Slice C item 28: per-evidence visibility. */}
                    <span className={`text-xs px-1.5 py-0.5 rounded-full ${
                      item.visibility === 'shared'
                        ? 'bg-surf-teal-900 text-fg-teal'
                        : 'bg-surf-gray-700 text-fg-gray'
                    }`}>
                      {item.visibility === 'shared'
                        ? t('adminDisputeResolve.evidenceShared')
                        : t('adminDisputeResolve.evidenceAdminOnly')}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleToggleVisibility(item)}
                      disabled={togglingVisibility === item.id}
                      className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:opacity-85"
                    >
                      {togglingVisibility === item.id
                        ? '...'
                        : item.visibility === 'shared'
                          ? t('adminDisputeResolve.unshareEvidence')
                          : t('adminDisputeResolve.shareEvidence')}
                    </button>
                  </div>

                  {item.type === 'text' && (
                    <p className="text-fg-gray-strong leading-relaxed">
                      {item.content}
                    </p>
                  )}

                  {item.file_url && (
                    <a href={item.file_url}
                       target="_blank"
                       rel="noopener noreferrer"
                       className="flex items-center gap-2 text-xs
                                  text-fg-orange-muted hover:text-fg-orange
                                  transition mt-1">
                      {item.type === 'image' ? '🖼' :
                       item.type === 'video' ? '🎥' : '📄'}{' '}
                      {item.file_name || t('adminDisputeResolve.viewFile')}
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Resolution form */}
        <div>
          {/* Slice C item 27: reopen a resolved dispute with a reason. */}
          {dispute.status === 'resolved' && (
            <div className="bg-surf-amber-950 border border-amber-800 rounded-2xl p-5 mb-4">
              <h2 className="font-semibold text-fg-amber mb-2">
                {t('adminDisputeResolve.reopenTitle')}
              </h2>
              <p className="text-xs text-fg-amber-strong/70 mb-3">
                {t('adminDisputeResolve.reopenBody')}
              </p>
              <textarea
                value={reopenReason}
                onChange={e => { setReopenReason(e.target.value); setReopenError(null); }}
                rows={3}
                maxLength={2000}
                placeholder={t('adminDisputeResolve.reopenReasonPh')}
                className="w-full px-3 py-2.5 bg-surf-gray-700 border border-line-gray-600 rounded-lg text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-amber-500 resize-none mb-2"
              />
              {reopenError && (
                <p className="text-xs text-fg-red-muted mb-2">{reopenError}</p>
              )}
              <button
                type="button"
                onClick={handleReopenResolved}
                disabled={reopening || reopenReason.trim().length < 10}
                className="px-4 py-2 bg-solid-amber text-on-solid text-sm font-semibold rounded-lg hover:bg-solid-amber-hover disabled:opacity-85 transition"
              >
                {reopening ? t('adminDisputeResolve.processing') : t('adminDisputeResolve.reopenConfirm')}
              </button>
            </div>
          )}
          <form onSubmit={handleResolve} className="space-y-4">
            <h2 className="font-semibold text-fg-white mb-4">
              {t('adminDisputeResolve.selectResolution')}
            </h2>

            {RESOLUTION_OPTIONS.map(opt => (
              <label key={opt.value}
                     className={`block border-2 rounded-xl p-4 cursor-pointer
                                 transition ${
                resolution === opt.value
                  ? opt.color
                  : 'border-line-gray-700 bg-surf-gray-800 hover:border-gray-500'
              }`}>
                <input
                  type="radio"
                  name="resolution"
                  value={opt.value}
                  checked={resolution === opt.value}
                  onChange={() => setResolution(opt.value)}
                                    className="sr-only"
                />
                <p className="font-semibold text-fg-white text-sm">
                  {t(`adminDisputeResolve.${opt.labelKey}`)}
                </p>
                <p className="text-xs text-fg-gray-muted mt-0.5">
                  {t(`adminDisputeResolve.${opt.descriptionKey}`)}
                </p>
              </label>
            ))}

            {/* Partial refund amount */}
            {resolution === 'split_resolution' && (
              <div>
                <label className="block text-sm font-medium
                                  text-fg-gray mb-1">
                  {t('adminDisputeResolve.refundAmount')}
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2
                                   -translate-y-1/2 text-fg-gray-muted">
                    $
                  </span>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    max={parseFloat(dispute.job_amount || 0)}
                    value={refundAmt}
                    onChange={e => setRefundAmt(e.target.value)}
                    placeholder="0.00"
                    className="w-full pl-8 pr-4 py-2.5 bg-surf-gray-700
                               border border-line-gray-600 rounded-lg text-sm
                               text-fg-white focus:outline-none
                               focus:border-line-orange-500"
                  />
                </div>
                <p className="text-xs text-fg-gray-muted mt-1">
                  {t('adminDisputeResolve.maxRefund', { amount: parseFloat(dispute.job_amount || 0).toFixed(2) })}
                </p>
              </div>
            )}

            {/* Resolution notes */}
            <div>
              <label className="block text-sm font-medium
                                text-fg-gray mb-1">
                {t('adminDisputeResolve.notes')}
                <span className="text-fg-red-muted ml-1">*</span>
              </label>
              <textarea
                value={notes}
                onChange={e => setNotes(e.target.value)}
                rows={4}
                maxLength={1000}
                placeholder={t('adminDisputeResolve.notesPlaceholder')}
                className="w-full px-3 py-2.5 bg-surf-gray-700 border
                           border-line-gray-600 rounded-lg text-sm text-fg-white
                           placeholder:text-fg-gray-muted focus:outline-none
                           focus:border-line-orange-500 resize-none"
              />
              <p className="text-xs text-fg-gray-muted text-right mt-1">
                {notes.length}/1000
              </p>
            </div>

            {/* Party-facing resolution summary (G18R2-A3): both parties
                read this; the notes above stay private to admins. */}
            <div>
              <label className="block text-sm font-medium
                                text-fg-gray mb-1">
                {t('adminDisputeResolve.summary')}
                <span className="text-fg-red-muted ml-1">*</span>
              </label>
              <textarea
                value={summary}
                onChange={e => setSummary(e.target.value)}
                rows={3}
                maxLength={2000}
                placeholder={t('adminDisputeResolve.summaryPlaceholder')}
                className="w-full px-3 py-2.5 bg-surf-gray-700 border
                           border-line-gray-600 rounded-lg text-sm text-fg-white
                           placeholder:text-fg-gray-muted focus:outline-none
                           focus:border-line-orange-500 resize-none"
              />
              <p className="text-xs text-fg-gray-muted mt-1">
                {t('adminDisputeResolve.summaryHelp')}
              </p>
              <p className="text-xs text-fg-gray-muted text-right mt-1">
                {summary.length}/2000
              </p>
            </div>

            {formError && (
              <div className="bg-surf-red-900 border border-line-red-700
                              text-fg-red text-sm rounded-xl px-4 py-3">
                {formError}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !resolution || !notes.trim() || !summary.trim()}
              className="w-full py-3 bg-orange-500 text-fg-white font-bold
                         rounded-xl hover:bg-orange-600 disabled:opacity-85
                         disabled:cursor-not-allowed transition text-sm"
            >
              {submitting
                ? t('adminDisputeResolve.processing')
                : t('adminDisputeResolve.confirmIrreversible')
              }
            </button>
          </form>
        </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        danger
        title={t('adminDisputeResolve.confirmTitle')}
        message={t('adminDisputeResolve.confirmMessage', { resolution: t(`adminDisputeResolve.${RESOLUTION_OPTIONS.find((option) => option.value === resolution)?.labelKey || 'dismiss'}`) })}
        confirmLabel={t('adminDisputeResolve.resolve')}
        onConfirm={confirmResolve}
        onClose={() => setConfirmOpen(false)}
      />
    </div>
  );
}
