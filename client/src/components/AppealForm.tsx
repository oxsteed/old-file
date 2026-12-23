/**
 * AppealForm.tsx
 * Form for users to submit appeals against enforcement restrictions
 */

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X, FileText, AlertTriangle } from 'lucide-react';
import api from '../api/axios';

interface AppealFormProps {
  restrictionId: string | number;
  onClose: () => void;
  onSuccess?: () => void;
}

const AppealForm: React.FC<AppealFormProps> = ({
  restrictionId,
  onClose,
  onSuccess,
}) => {
  const { t } = useTranslation();
  const [appealText, setAppealText] = useState('');
  const [evidence, setEvidence] = useState<Array<{ type: string; content: string }>>([]);
  const [newEvidenceContent, setNewEvidenceContent] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleAddEvidence = () => {
    if (newEvidenceContent.trim().length > 0) {
      setEvidence([
        ...evidence,
        {
          type: 'text',
          content: newEvidenceContent.trim(),
        },
      ]);
      setNewEvidenceContent('');
    }
  };

  const handleRemoveEvidence = (index: number) => {
    setEvidence(evidence.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (appealText.trim().length < 50) {
      setError(t('appeal.validationError'));
      return;
    }

    setIsSubmitting(true);
    try {
      await api.post('/enforcement-policy/appeals', {
        enforcementId: restrictionId,
        appealText: appealText.trim(),
        evidence,
      });

      setAppealText('');
      setEvidence([]);
      onSuccess?.();
      onClose();
    } catch (err: any) {
      // G18-B3 (D-1953): the 30-day resubmit rule is enforced server-side;
      // surface the date it lifts instead of a raw error string.
      if (err.response?.data?.code === 'appeal_resubmit_too_soon') {
        const resubmitAfter = err.response?.data?.fields?.resubmitAfter;
        setError(resubmitAfter
          ? t('appeal.resubmitTooSoon', { date: new Date(resubmitAfter).toLocaleDateString() })
          : t('appeal.resubmitTooSoonNoDate'));
      } else {
        setError(err.response?.data?.error?.message || err.response?.data?.error || err.message || 'Unknown error');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="bg-surf-gray-900 border border-line-gray-800 rounded-2xl w-full max-w-2xl mx-4 max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="sticky top-0 px-6 py-4 border-b border-line-gray-800 flex items-center justify-between bg-surf-gray-900/95">
          <h2 className="text-lg font-semibold text-fg-white flex items-center gap-2">
            <FileText className="w-5 h-5 text-fg-brand-muted" />
            {t('appeal.title')}
          </h2>
          <button
            onClick={onClose}
            className="p-1 hover:bg-surf-gray-800 rounded-lg transition-colors"
            aria-label={t('common.close')} data-track="ui.381ab219f9.1"
          >
            <X className="w-5 h-5 text-fg-gray-muted" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-6" data-track="ui.381ab219f9.2">
          {/* Info box */}
          <div className="bg-blue-500/11 border border-blue-800/50 rounded-lg p-4">
            <p className="text-sm text-fg-blue-strong">
              {t('appeal.info')}
            </p>
          </div>

          {/* Appeal text */}
          <div>
            <label className="block text-sm font-semibold text-fg-white mb-2">
              {t('appeal.textLabel')}
              <span className="text-fg-red-muted ms-1">*</span>
            </label>
            <textarea
              value={appealText}
              onChange={(e) => setAppealText(e.target.value)}
              placeholder={t('appeal.textPlaceholder')}
              rows={8}
              className="w-full px-4 py-3 bg-surf-gray-800 border border-line-gray-700 rounded-lg text-fg-white placeholder:text-fg-gray-muted focus:border-brand-500 focus:outline-none transition-colors resize-none"
              minLength={50}
            />
            <p className="text-xs text-fg-gray-muted mt-1">
              {appealText.length} / 50 {t('appeal.characterMinimum')}
            </p>
          </div>

          {/* Evidence */}
          <div>
            <label className="block text-sm font-semibold text-fg-white mb-2">
              {t('appeal.evidenceLabel')}
            </label>
            <div className="space-y-3">
              {evidence.map((item, idx) => (
                <div
                  key={idx}
                  className="bg-surf-gray-800/50 border border-line-gray-700 rounded-lg p-3 flex items-start justify-between"
                >
                  <p className="text-sm text-fg-gray flex-1 break-words">{item.content}</p>
                  <button
                    type="button"
                    onClick={() => handleRemoveEvidence(idx)}
                    className="ms-2 p-1 hover:bg-surf-gray-700 rounded transition-colors text-fg-gray-muted" data-track="ui.381ab219f9.3"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))}

              <div className="flex gap-2">
                <textarea
                  value={newEvidenceContent}
                  onChange={(e) => setNewEvidenceContent(e.target.value)}
                  placeholder={t('appeal.evidencePlaceholder')}
                  rows={3}
                  className="flex-1 px-4 py-2 bg-surf-gray-800 border border-line-gray-700 rounded-lg text-fg-white placeholder:text-fg-gray-muted focus:border-brand-500 focus:outline-none transition-colors resize-none"
                />
                <button
                  type="button"
                  onClick={handleAddEvidence}
                  disabled={newEvidenceContent.trim().length === 0}
                  className="px-3 py-2 bg-surf-gray-700 hover:bg-surf-gray-600 text-fg-white rounded-lg transition-colors disabled:opacity-85 font-semibold" data-track="ui.381ab219f9.4"
                >
                  {t('appeal.addEvidence')}
                </button>
              </div>
            </div>
          </div>

          {/* Error message */}
          {error && (
            <div className="p-4 bg-red-500/12 border border-line-red-700 rounded-lg flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-fg-red-muted flex-shrink-0 mt-0.5" />
              <p className="text-sm text-fg-red-strong">{error}</p>
            </div>
          )}

          {/* Actions */}
          <div className="flex gap-3 justify-end pt-4 border-t border-line-gray-800">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 rounded-lg border border-line-gray-700 text-fg-gray hover:bg-surf-gray-800 transition-colors disabled:opacity-85" data-track="ui.381ab219f9.5"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={isSubmitting || appealText.trim().length < 50}
              className="px-4 py-2 rounded-lg bg-solid-brand hover:bg-solid-brand-hover text-on-solid font-semibold transition-colors disabled:opacity-85 flex items-center gap-2" data-track="ui.381ab219f9.6"
            >
              {isSubmitting ? (
                <>
                  <div className="w-4 h-4 border-2 border-veil/30 border-t-white rounded-full animate-spin" />
                  {t('appeal.submitting')}
                </>
              ) : (
                t('appeal.submit')
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default AppealForm;
