/**
 * ReviewReportModal.tsx
 * Modal for users to report inappropriate or false reviews
 */

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X, AlertTriangle, Flag } from 'lucide-react';
import api from '../api/axios';

interface ReviewReportModalProps {
  reviewId: string | number;
  /** Review P2-8-F18: which review surface the report targets. Selects the
   *  matching report endpoint so job, business, food and product reviews are
   *  all reportable from the UI. */
  reviewType?: 'product' | 'business' | 'food' | 'job';
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

const REPORT_ENDPOINTS: Record<string, (id: string | number) => string> = {
  product: (id) => `/reviews/${id}/report`,
  business: (id) => `/business-reviews/${id}/report`,
  food: (id) => `/food/reviews/${id}/report`,
  job: (id) => `/job-reviews/${id}/report`,
};

const REPORT_REASONS = [
  'false_review',
  'inappropriate_language',
  'spam',
  'off_topic',
  'unrelated_to_product',
  'harassment',
];

const ReviewReportModal: React.FC<ReviewReportModalProps> = ({
  reviewId,
  reviewType = 'product',
  isOpen,
  onClose,
  onSuccess,
}) => {
  const { t } = useTranslation();
  const [selectedReason, setSelectedReason] = useState<string>('');
  const [description, setDescription] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!selectedReason || description.trim().length < 10) {
      setError(t('reviewReport.validationError'));
      return;
    }

    setIsSubmitting(true);
    try {
      const endpoint = (REPORT_ENDPOINTS[reviewType] || REPORT_ENDPOINTS.product)(reviewId);
      await api.post(endpoint, {
        reason: selectedReason,
        description: description.trim(),
      });

      setSelectedReason('');
      setDescription('');
      onSuccess?.();
      onClose();
    } catch (err: any) {
      setError(err.response?.data?.error?.message || err.response?.data?.error || err.message || 'Unknown error');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="bg-surf-gray-900 border border-line-gray-800 rounded-2xl w-full max-w-2xl mx-4 max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="sticky top-0 px-6 py-4 border-b border-line-gray-800 flex items-center justify-between bg-surf-gray-900/95">
          <h2 className="text-lg font-semibold text-fg-white flex items-center gap-2">
            <Flag className="w-5 h-5 text-fg-red-muted" />
            {t('reviewReport.title')}
          </h2>
          <button
            onClick={onClose}
            className="p-1 hover:bg-surf-gray-800 rounded-lg transition-colors"
            aria-label={t('common.close')} data-track="ui.0a07536313.1"
          >
            <X className="w-5 h-5 text-fg-gray-muted" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-6" data-track="ui.0a07536313.2">
          {/* Info box */}
          <div className="bg-blue-500/11 border border-blue-800/50 rounded-lg p-4">
            <p className="text-sm text-fg-blue-strong">
              {t('reviewReport.info')}
            </p>
          </div>

          {/* Reason selector */}
          <div>
            <label className="block text-sm font-semibold text-fg-white mb-3">
              {t('reviewReport.reasonLabel')}
              <span className="text-fg-red-muted ms-1">*</span>
            </label>
            <div className="space-y-2">
              {REPORT_REASONS.map((reason) => (
                <label
                  key={reason}
                  className="flex items-center gap-3 p-3 rounded-lg border border-line-gray-700 hover:border-line-gray-600 cursor-pointer transition-colors"
                >
                  <input
                    type="radio"
                    name="reason"
                    value={reason}
                    checked={selectedReason === reason}
                    onChange={(e) => setSelectedReason(e.target.value)}
                    className="w-4 h-4 text-fg-red-muted" data-track="ui.0a07536313.3"
                  />
                  <span className="text-sm text-fg-gray">
                    {t(`reviewReport.reason.${reason}`)}
                  </span>
                </label>
              ))}
            </div>
          </div>

          {/* Description */}
          <div>
            <label className="block text-sm font-semibold text-fg-white mb-2">
              {t('reviewReport.descriptionLabel')}
              <span className="text-fg-red-muted ms-1">*</span>
            </label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('reviewReport.descriptionPlaceholder')}
              rows={6}
              className="w-full px-4 py-3 bg-surf-gray-800 border border-line-gray-700 rounded-lg text-fg-white placeholder:text-fg-gray-muted focus:border-line-red-500 focus:outline-none transition-colors resize-none"
              minLength={10}
            />
            <p className="text-xs text-fg-gray-muted mt-1">
              {description.length} / 10 {t('reviewReport.characterMinimum')}
            </p>
          </div>

          {/* Error message */}
          {error && (
            <div className="p-4 bg-red-500/12 border border-line-red-700 rounded-lg flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-fg-red-muted flex-shrink-0 mt-0.5" />
              <p className="text-sm text-fg-red-strong">{error}</p>
            </div>
          )}

          {/* Warning */}
          <div className="bg-amber-500/11 border border-amber-800/50 rounded-lg p-4">
            <p className="text-xs text-fg-amber-strong">
              {t('reviewReport.warning')}
            </p>
          </div>

          {/* Actions */}
          <div className="flex gap-3 justify-end pt-4 border-t border-line-gray-800">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 rounded-lg border border-line-gray-700 text-fg-gray hover:bg-surf-gray-800 transition-colors disabled:opacity-85" data-track="ui.0a07536313.4"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !selectedReason || description.trim().length < 10}
              className="px-4 py-2 rounded-lg bg-solid-red hover:bg-solid-red-hover text-on-solid font-semibold transition-colors disabled:opacity-85 flex items-center gap-2" data-track="ui.0a07536313.5"
            >
              {isSubmitting ? (
                <>
                  <div className="w-4 h-4 border-2 border-veil/30 border-t-white rounded-full animate-spin" />
                  {t('reviewReport.submitting')}
                </>
              ) : (
                t('reviewReport.submit')
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default ReviewReportModal;
