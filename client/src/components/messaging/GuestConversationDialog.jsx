import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Flag, ShieldCheck, X } from 'lucide-react';
import api from '../../api/axios';
import { createMessageRequestId } from '../../lib/messageRequestId';
import './GuestInquiryPanel.css';

const REASONS = ['spam', 'harassment', 'fraud', 'scam', 'inappropriate', 'other'];

// Guest cases have no registered counterparty. Do not offer ordinary
// conversation block, pause, or per-message-report endpoints here.
export default function GuestConversationDialog({ kind, inquiryUuid, onClose, onReport, requestRef }) {
  const { t } = useTranslation();
  const ref = useRef(null);
  const live = useRef(true);
  const lock = useRef(false);
  const [reason, setReason] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const uid = useId();
  const report = kind === 'report';
  const title = t(report ? 'msgActions.reportGuestConversation' : 'msgActions.safetyAndSupport');

  useEffect(() => {
    live.current = true;
    const target = ref.current;
    target?.showModal();
    return () => {
      live.current = false;
      target?.close();
    };
  }, []);

  const close = () => { if (!lock.current) onClose(); };
  async function submit(event) {
    event.preventDefault();
    if (lock.current || !REASONS.includes(reason)) return;
    lock.current = true;
    setSaving(true);
    setError('');
    const detail = description.trim();
    const payloadKey = JSON.stringify([inquiryUuid,reason,detail]);
    if (requestRef.current?.payloadKey !== payloadKey)
      requestRef.current = {payloadKey,id:createMessageRequestId()};
    const clientRequestId = requestRef.current.id;
    try {
      const {data} = await api.post(`/messages/guest-inquiries/${inquiryUuid}/report`, {
        reason, description: detail || undefined, clientRequestId,
      });
      if (!data?.success || !data.reportId) throw new Error('report_not_confirmed');
      if (!live.current) return;
      requestRef.current = null;
      onReport(data);
      onClose();
    } catch {
      if (live.current) setError(t('msgTrust.report.failed'));
    } finally {
      lock.current = false;
      if (live.current) setSaving(false);
    }
  }

  return (
    <dialog ref={ref} className="messages-guest-dialog" aria-labelledby={`${uid}-title`}
      onCancel={e=>{e.preventDefault();close();}} onClick={e=>{if(e.target===ref.current)close();}}>
      <div className="messages-guest-dialog-inner">
        <header>
          {report?<Flag size={20} aria-hidden/>:<ShieldCheck size={20} aria-hidden/>}
          <h2 id={`${uid}-title`}>{title}</h2>
          <button type="button" aria-label={t('common.close')} disabled={saving} onClick={close} data-track-private><X size={20} aria-hidden/></button>
        </header>
        {report ? <form onSubmit={submit} data-track-private>
          <label htmlFor={`${uid}-reason`}>{t('msgTrust.report.reason')}</label>
          <select id={`${uid}-reason`} required value={reason} disabled={saving} onChange={e=>setReason(e.target.value)}>
            <option value="" disabled>{t('msgTrust.report.reason')}</option>
            {REASONS.map(value=><option key={value} value={value}>{t(`msgTrust.report.reasons.${value}`)}</option>)}
          </select>
          <label htmlFor={`${uid}-detail`}>{t('msgTrust.report.details')}</label>
          <textarea id={`${uid}-detail`} rows={4} maxLength={2000} disabled={saving} value={description} onChange={e=>setDescription(e.target.value)} />
          {error && <p role="alert">{error}</p>}
          <div className="messages-guest-dialog-actions">
            <button type="button" onClick={close} disabled={saving}>{t('common.cancel')}</button>
            <button type="submit" className="messages-guest-dialog-danger" disabled={saving || !reason}>{saving?t('common.loading'):t('msgTrust.report.submit')}</button>
          </div>
        </form> : <div className="messages-guest-dialog-links">
          <p>{t('msgTrust.scam.body')}</p>
          <Link to="/safety" onClick={onClose} data-track-private>{t('supportInfo.safetyGuidance')}</Link>
          <Link to="/support" onClick={onClose} data-track-private>{t('msgShell.supportTitle')}</Link>
        </div>}
      </div>
    </dialog>
  );
}
