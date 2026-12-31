import { useState, useId } from 'react';
import {useNavigate} from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import api from '../../api/axios';

import { validateBidEdit } from '../../utils/bidEdit';

export default function EditBidModal({ bid, onClose, onSaved }) {
  const { t } = useTranslation();
  const fieldId = useId();
  const navigate=useNavigate();
  const [amount, setAmount] = useState(bid.amount != null ? String(bid.amount) : '');
  const [etaHours, setEtaHours] = useState(bid.eta_hours != null ? String(bid.eta_hours) : '');
  const [message, setMessage] = useState(bid.message || '');
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  async function submit(event) {
    event.preventDefault();
    const found = validateBidEdit({ amount, etaHours, message });
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true);
    try {
      const payload = { amount: Number(amount), ...(bid.job_revision!=null?{job_revision:bid.job_revision}:{}) };
      if (etaHours !== '') payload.eta_hours = Number(etaHours);
      if (message.trim()) payload.message = message.trim();
      const { data } = await api.put(`/bids/${bid.id}`, payload);
      toast.success(t('myBids.editSaved'));
      onSaved?.(data);
      onClose();
    } catch (err) {
      const code = err.response?.data?.code;
      if(code==='job_changed'){toast.error(t('jobEdit.bidJobChanged'));onClose();navigate(`/jobs/${bid.job_id}`);return;}
      toast.error(code === 'invalid_bid_state' || code === 'job_not_accepting_bids'
        ? t('myBids.editClosed') : t('myBids.editFailed'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation">
      <form role="dialog" aria-modal="true" aria-labelledby={`${fieldId}-title`} onSubmit={submit}
        className="w-full max-w-md rounded-2xl border border-line-gray-700 bg-surf-gray-900 p-5 space-y-3" data-track="ui.9c8c00d3d2.1">
        <h2 id={`${fieldId}-title`} className="text-lg font-semibold text-fg-white">{t('myBids.editTitle')}</h2>
        <label className="block text-sm text-fg-gray" htmlFor={`${fieldId}-amount`}>{t('myBids.editAmount')}</label>
        <input id={`${fieldId}-amount`} type="number" min="1" step="0.01" inputMode="decimal" value={amount}
          onChange={(e) => setAmount(e.target.value)} aria-invalid={Boolean(errors.amount)}
          className="w-full rounded-lg bg-surf-gray-800 px-3 py-2 text-fg-white" />
        {errors.amount && <p role="alert" className="text-xs text-fg-red-muted">{t(errors.amount)}</p>}
        <label className="block text-sm text-fg-gray" htmlFor={`${fieldId}-eta`}>{t('myBids.editEta')}</label>
        <input id={`${fieldId}-eta`} type="number" min="0.5" step="0.5" value={etaHours}
          onChange={(e) => setEtaHours(e.target.value)} aria-invalid={Boolean(errors.etaHours)}
          className="w-full rounded-lg bg-surf-gray-800 px-3 py-2 text-fg-white" />
        {errors.etaHours && <p role="alert" className="text-xs text-fg-red-muted">{t(errors.etaHours)}</p>}
        <label className="block text-sm text-fg-gray" htmlFor={`${fieldId}-message`}>{t('myBids.editMessage')}</label>
        <textarea id={`${fieldId}-message`} rows={4} maxLength={2000} value={message}
          onChange={(e) => setMessage(e.target.value)} className="w-full rounded-lg bg-surf-gray-800 px-3 py-2 text-fg-white" />
        {errors.message && <p role="alert" className="text-xs text-fg-red-muted">{t(errors.message)}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-fg-gray" data-track="ui.9c8c00d3d2.2">{t('myBids.editCancel')}</button>
          <button type="submit" disabled={saving} className="rounded-lg bg-solid-orange px-3 py-2 text-sm font-semibold text-on-solid disabled:opacity-85" data-track="ui.9c8c00d3d2.3">
            {saving ? t('myBids.editSaving') : t('myBids.editSave')}
          </button>
        </div>
      </form>
    </div>
  );
}
