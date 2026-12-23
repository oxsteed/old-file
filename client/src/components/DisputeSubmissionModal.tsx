/**
 * DisputeSubmissionModal.tsx
 * Modal for customers/helpers to submit disputes against jobs
 */

import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X, AlertTriangle, FileText } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import api from '../api/axios';
import { createMessageRequestId } from '../lib/messageRequestId';

interface DisputeSubmissionModalProps {
  jobId: string | number;
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

const DISPUTE_REASONS = [
  'work_not_completed',
  'poor_quality',
  'no_show',
  'overcharged',
  'property_damage',
  'safety_concern',
  'fraud',
  'other',
];

const DisputeSubmissionModal: React.FC<DisputeSubmissionModalProps> = ({
  jobId,
  isOpen,
  onClose,
  onSuccess,
}) => {
  const { t } = useTranslation();
  const [selectedReason, setSelectedReason] = useState<string>('');
  const [description, setDescription] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [barrierAgreementId, setBarrierAgreementId] = useState<string | null>(null);
  const pendingRequestRef = useRef<{ clientRequestId: string; fingerprint: string } | null>(null);

  const { data: jobData } = useQuery({
    queryKey: ['job', jobId],
    queryFn: async () => {
      const res = await api.get(`/jobs/${jobId}`);
      return res.data;
    },
    enabled: isOpen,
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBarrierAgreementId(null);

    if (!selectedReason || description.trim().length < 20) {
      setError(t('dispute.validationError'));
      return;
    }

    setIsSubmitting(true);
    try {
      const payload = {
        reason: selectedReason,
        description: description.trim(),
      };
      const fingerprint = JSON.stringify(payload);
      const pending = pendingRequestRef.current;
      const clientRequestId = pending?.fingerprint === fingerprint
        ? pending.clientRequestId
        : createMessageRequestId();
      pendingRequestRef.current = { clientRequestId, fingerprint };
      await api.post(`/disputes/jobs/${jobId}`, {
        ...payload,
        clientRequestId,
      }, {
        headers: { 'Idempotency-Key': clientRequestId },
      });

      setSelectedReason('');
      setDescription('');
      pendingRequestRef.current = null;
      onSuccess?.();
      onClose();
    } catch (err: any) {
      // Review P3-2-F09: the 30-day window is enforced server-side; surface
      // the localized message for that code instead of the raw English text.
      // Review P1-3-F08: the complaint barrier. A signed work agreement must
      // go through its warranty first; surface the agreement link instead of
      // a bare error.
      const code = err.response?.data?.code;
      if (code === 'warranty_claim_required') {
        setBarrierAgreementId(err.response?.data?.fields?.agreement_id || null);
        setError(t('dispute.warrantyClaimRequired'));
      } else {
        setError(code === 'dispute_window_expired'
          ? t('dispute.windowExpired')
          : err.response?.data?.error?.message || err.response?.data?.error || err.message || 'Unknown error');
      }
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
            <AlertTriangle className="w-5 h-5 text-fg-amber-muted" />
            {t('dispute.submitTitle')}
          </h2>
          <button
            onClick={onClose}
            className="p-1 hover:bg-surf-gray-800 rounded-lg transition-colors"
            aria-label={t('common.close')} data-track-private
          >
            <X className="w-5 h-5 text-fg-gray-muted" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-6" data-track-private>
          {/* Job info */}
          {jobData?.data && (
            <div className="bg-surf-gray-800/50 border border-line-gray-700 rounded-lg p-4">
              <p className="text-sm text-fg-gray-muted mb-1">{t('dispute.jobInfo')}</p>
              <p className="text-fg-white font-semibold">{jobData.data.title}</p>
            </div>
          )}

          {/* Reason selector */}
          <div>
            <label className="block text-sm font-semibold text-fg-white mb-3">
              {t('dispute.reasonLabel')}
              <span className="text-fg-red-muted ms-1">*</span>
            </label>
            <div className="space-y-2">
              {DISPUTE_REASONS.map((reason) => (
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
                    className="w-4 h-4 text-fg-brand-muted" data-track-private
                  />
                  <span className="text-sm text-fg-gray">
                    {t(`dispute.reason.${reason}`)}
                  </span>
                </label>
              ))}
            </div>
          </div>

          {/* Description */}
          <div>
            <label className="block text-sm font-semibold text-fg-white mb-2">
              {t('dispute.descriptionLabel')}
              <span className="text-fg-red-muted ms-1">*</span>
            </label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('dispute.descriptionPlaceholder')}
              rows={6}
              className="w-full px-4 py-3 bg-surf-gray-800 border border-line-gray-700 rounded-lg text-fg-white placeholder:text-fg-gray-muted focus:border-brand-500 focus:outline-none transition-colors resize-none"
              minLength={20}
            />
            <p className="text-xs text-fg-gray-muted mt-1">
              {description.length} / 20 {t('dispute.characterMinimum')}
            </p>
          </div>

          {/* Error message */}
          {error && (
            <div className="p-4 bg-red-500/12 border border-line-red-700 rounded-lg flex items-gap-3">
              <AlertTriangle className="w-5 h-5 text-fg-red-muted flex-shrink-0" />
              <div className="flex-1">
                <p className="text-sm text-fg-red-strong">{error}</p>
                {barrierAgreementId && (
                  <a
                    href={`/agreements/${barrierAgreementId}`}
                    className="inline-block mt-2 text-sm font-semibold text-fg-orange-muted hover:text-fg-orange underline" data-track-private
                  >
                    {t('dispute.warrantyClaimRequiredCta')}
                  </a>
                )}
              </div>
            </div>
          )}

          {/* Info box */}
          <div className="bg-blue-500/11 border border-blue-800/50 rounded-lg p-4 flex items-start gap-3">
            <FileText className="w-5 h-5 text-fg-blue-muted flex-shrink-0 mt-0.5" />
            <div className="text-xs text-fg-blue-strong space-y-1">
              <p className="font-semibold">{t('dispute.info.title')}</p>
              <p>{t('dispute.info.body')}</p>
            </div>
          </div>

          {/* Actions */}
          <div className="flex gap-3 justify-end pt-4 border-t border-line-gray-800">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 rounded-lg border border-line-gray-700 text-fg-gray hover:bg-surf-gray-800 transition-colors disabled:opacity-85" data-track-private
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !selectedReason || description.trim().length < 20}
              className="px-4 py-2 rounded-lg bg-solid-brand hover:bg-solid-brand-hover text-on-solid font-semibold transition-colors disabled:opacity-85 flex items-center gap-2" data-track-private
            >
              {isSubmitting ? (
                <>
                  <div className="w-4 h-4 border-2 border-veil/30 border-t-white rounded-full animate-spin" />
                  {t('dispute.submitting')}
                </>
              ) : (
                t('dispute.submit')
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default DisputeSubmissionModal;
