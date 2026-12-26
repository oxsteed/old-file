/**
 * LearnCorrectionsAdmin.jsx
 * Admin review for learner training record corrections (Group 16
 * Slice 8j, 849): a learner asks to void a guide completion recorded
 * in error. An admin approves (the completion row is deleted; derived
 * receipts, progress, roster, and milestones self-correct) or rejects
 * with a note. One open request per (learner, guide); decided
 * requests stay on the record.
 * Route: /admin/learn/corrections
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshCw } from 'lucide-react';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';

const STATUS_OPTIONS = ['open', 'approved', 'rejected', 'withdrawn'];

export default function LearnCorrectionsAdmin() {
  const { t } = useTranslation();
  const [status, setStatus] = useState('open');
  const [notes, setNotes] = useState({});
  const [deciding, setDeciding] = useState(null);
  const [decideError, setDecideError] = useState('');

  const { data, error, loading, reload } = useAbortableFetch(async (signal) => {
    const params = status === 'all' ? {} : { status };
    const { data: res } = await adminApi.get('/learn/admin/corrections', { params, signal });
    return { corrections: res.corrections ?? [] };
  }, [status]);

  const corrections = data?.corrections || [];

  const handleDecide = async (correctionId, decision) => {
    const note = (notes[correctionId] || '').trim();
    if (decision === 'rejected' && !note) {
      setDecideError(t('adminLearnCorrectionsPage.noteRequired'));
      return;
    }
    setDeciding(correctionId);
    setDecideError('');
    try {
      await adminApi.post(`/learn/admin/corrections/${correctionId}/decide`, { decision, note: note || undefined });
      setNotes((prev) => ({ ...prev, [correctionId]: '' }));
      reload();
    } catch (err) {
      setDecideError(err?.response?.data?.error || t('adminLearnCorrectionsPage.decideError'));
    } finally {
      setDeciding(null);
    }
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">{t('adminLearnCorrectionsPage.title')}</h1>
          <p className="text-sm text-fg-gray-muted">{t('adminLearnCorrectionsPage.subtitle')}</p>
        </div>
        <button
          type="button"
          onClick={reload}
          className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm"
          disabled={loading}
        >
          <RefreshCw size={16} aria-hidden="true" />
          {t('adminLearnCorrectionsPage.refresh')}
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {['all', ...STATUS_OPTIONS].map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => setStatus(option)}
            className={`rounded-full border px-3 py-1 text-sm ${status === option ? 'bg-surf-gray-900 text-fg-white' : ''}`}
          >
            {t(`adminLearnCorrectionsPage.status.${option}`)}
          </button>
        ))}
      </div>

      {error && <AdminErrorState error={error} onRetry={reload} />}
      {decideError && <p role="alert" className="text-sm text-red-600">{decideError}</p>}
      {loading && <p className="text-sm text-fg-gray-muted">{t('common.loading')}</p>}
      {!loading && corrections.length === 0 && (
        <p className="text-sm text-fg-gray-muted">{t('adminLearnCorrectionsPage.empty')}</p>
      )}

      <ul className="space-y-4">
        {corrections.map((correction) => (
          <li key={correction.id} className="rounded-lg border p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">{correction.guideTitle}</span>
              <span className="text-xs rounded-full border px-2 py-1">
                {t(`adminLearnCorrectionsPage.status.${correction.status}`)}
              </span>
            </div>
            <p className="text-sm text-fg-gray">
              {correction.learnerDisplayName}
              {' · '}
              {new Date(correction.createdAt).toLocaleDateString()}
            </p>
            <p className="text-sm">{correction.reason}</p>
            {correction.decisionNote && (
              <p className="text-sm text-fg-gray">
                {t('adminLearnCorrectionsPage.decisionNote', { note: correction.decisionNote })}
              </p>
            )}
            {correction.status === 'open' && (
              <div className="space-y-2">
                <input
                  className="w-full rounded-md border px-3 py-2 text-sm"
                  value={notes[correction.id] || ''}
                  onChange={(e) => setNotes((prev) => ({ ...prev, [correction.id]: e.target.value }))}
                  placeholder={t('adminLearnCorrectionsPage.notePlaceholder')}
                  maxLength={500}
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="rounded-md bg-solid-green px-3 py-2 text-sm text-on-solid disabled:opacity-85"
                    disabled={deciding === correction.id}
                    onClick={() => handleDecide(correction.id, 'approved')}
                  >
                    {t('adminLearnCorrectionsPage.approve')}
                  </button>
                  <button
                    type="button"
                    className="rounded-md bg-solid-red px-3 py-2 text-sm text-on-solid disabled:opacity-85"
                    disabled={deciding === correction.id}
                    onClick={() => handleDecide(correction.id, 'rejected')}
                  >
                    {t('adminLearnCorrectionsPage.reject')}
                  </button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
