import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import './MsgTrust.css';

// Item 51: block reason + duration picker. Shared by the contact drawer and
// the trust panel so both offer the same durations: until the job ends,
// 7 days, 30 days, or permanently.
export const BLOCK_DURATIONS = ['job_end', 'days_7', 'days_30', 'permanent'];
export const BLOCK_REASONS = ['spam', 'harassment', 'fraud', 'scam', 'inappropriate', 'other'];

export default function MsgBlockForm({ conversationId, hasJob, currentBlock, onBlocked, onUnblocked }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('harassment');
  const [duration, setDuration] = useState('permanent');
  const [saving, setSaving] = useState(false);

  const submitBlock = async () => {
    if (!conversationId || saving) return;
    setSaving(true);
    try {
      const { data } = await api.post(`/messages/conversations/${conversationId}/block`, { reason, duration });
      toast.success(t('msgTrust.block.blocked'));
      onBlocked?.(data);
    } catch (error) {
      toast.error(error.response?.data?.error || t('msgTrust.block.failed'));
    } finally {
      setSaving(false);
    }
  };

  const submitUnblock = async () => {
    if (!conversationId || saving) return;
    setSaving(true);
    try {
      await api.delete(`/messages/conversations/${conversationId}/block`);
      toast.success(t('msgTrust.block.unblocked'));
      onUnblocked?.();
    } catch (error) {
      toast.error(error.response?.data?.error || t('msgTrust.block.failed'));
    } finally {
      setSaving(false);
    }
  };

  if (currentBlock?.blocked) {
    return (
      <div className="msg-trust-block-current">
        <p>{t('msgTrust.block.current', { reason: t(`msgTrust.block.reasons.${currentBlock.reason || 'other'}`) })}</p>
        {currentBlock.duration === 'job_end' ? <p>{t('msgTrust.block.untilJobEnds')}</p> : null}
        {currentBlock.expiresAt ? <p>{t('msgTrust.block.expires', { date: new Date(currentBlock.expiresAt).toLocaleDateString() })}</p> : null}
        <button type="button" className="msg-trust-btn" onClick={submitUnblock} disabled={saving} data-track="ui.39743ff391.1">
          {t('msgTrust.block.unblock')}
        </button>
      </div>
    );
  }

  return (
    <div className="msg-trust-block-form">
      <label className="msg-trust-label" htmlFor="msg-trust-block-reason">
        {t('msgTrust.block.reason')}
      </label>
      <select
        id="msg-trust-block-reason"
        className="msg-trust-select"
        value={reason}
        onChange={(event) => setReason(event.target.value)}
      >
        {BLOCK_REASONS.map((value) => (
          <option key={value} value={value}>{t(`msgTrust.block.reasons.${value}`)}</option>
        ))}
      </select>
      <label className="msg-trust-label" htmlFor="msg-trust-block-duration">
        {t('msgTrust.block.duration')}
      </label>
      <select
        id="msg-trust-block-duration"
        className="msg-trust-select"
        value={duration}
        onChange={(event) => setDuration(event.target.value)}
      >
        {BLOCK_DURATIONS.map((value) => (
          <option key={value} value={value} disabled={value === 'job_end' && !hasJob}>
            {t(`msgTrust.block.durations.${value}`)}
          </option>
        ))}
      </select>
      <button type="button" className="msg-trust-btn msg-trust-btn-danger" onClick={submitBlock} disabled={saving} data-track="ui.39743ff391.2">
        {t('msgTrust.block.block')}
      </button>
    </div>
  );
}
