import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X, AlertTriangle } from 'lucide-react';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import './MsgTrust.css';

// Item 52: report one specific message bubble, not the whole conversation.
const REPORT_REASONS = ['spam', 'harassment', 'fraud', 'scam', 'inappropriate', 'other'];

export default function ReportMessageModal({ conversationId, businessId = null, messageId, messagePreview, onClose, onSuccess }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('spam');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await api.post(businessId?"/businesses/"+businessId+"/messages/"+conversationId+"/messages/"+messageId+"/report":`/messages/conversations/${conversationId}/messages/${messageId}/report`, {
        reason,
        description: businessId?undefined:description.trim() || undefined,
      });
      toast.success(t('msgTrust.report.submitted'));
      onSuccess?.();
      onClose();
    } catch (error) {
      toast.error(t('msgTrust.report.failed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="msg-trust-modal-overlay" onClick={onClose}>
      <div className="msg-trust-modal" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="msg-trust-report-title">
        <div className="msg-trust-modal-head">
          <div className="msg-trust-modal-title-wrap">
            <AlertTriangle size={20} aria-hidden="true" />
            <h2 id="msg-trust-report-title">{t('msgTrust.report.title')}</h2>
          </div>
          <button type="button" className="msg-trust-modal-close" onClick={onClose} aria-label={t('common.close')} data-track-private>
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        {messagePreview ? (
          <p className="msg-trust-report-preview">{messagePreview}</p>
        ) : null}
        <form onSubmit={submit} data-track-private>
          <label className="msg-trust-label" htmlFor="msg-trust-report-reason">
            {t('msgTrust.report.reason')}
          </label>
          <select
            id="msg-trust-report-reason"
            className="msg-trust-select"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          >
            {REPORT_REASONS.map((value) => (
              <option key={value} value={value}>{t(`msgTrust.report.reasons.${value}`)}</option>
            ))}
          </select>
          {!businessId && <><label className="msg-trust-label" htmlFor="msg-trust-report-description">
            {t('msgTrust.report.details')}
          </label>
          <textarea
            id="msg-trust-report-description"
            className="msg-trust-textarea"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            maxLength={2000}
            rows={4}
          /></>}
          <div className="msg-trust-modal-actions">
            <button type="button" className="msg-trust-btn" onClick={onClose} disabled={saving} data-track-private>
              {t('common.cancel')}
            </button>
            <button type="submit" className="msg-trust-btn msg-trust-btn-danger" disabled={saving} data-track-private>
              {t('msgTrust.report.submit')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
