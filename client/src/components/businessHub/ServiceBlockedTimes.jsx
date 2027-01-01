import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import { CalendarOff, Plus, Trash2, X } from 'lucide-react';

// Review P2-3-F03: per-service "time off" manager. business_service_blocked_times
// previously had zero writers; the slot engine already subtracts these blocks,
// so this UI is what lets a merchant actually block bookings for time off.

function formatBlockRange(startIso, endIso,timezone) {
  try {
    const s = new Date(startIso);
    const e = new Date(endIso);
    const opts = { month: 'short', day: 'numeric',timeZone:timezone };
    const timeOpts = { hour: 'numeric', minute: '2-digit',timeZone:timezone };
    return `${s.toLocaleDateString(undefined, opts)} ${s.toLocaleTimeString(undefined, timeOpts)} - ${e.toLocaleDateString(undefined, opts)} ${e.toLocaleTimeString(undefined, timeOpts)}`;
  } catch {
    return String(startIso);
  }
}

export function ServiceBlockedTimes({ businessId, serviceId,timezone }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [blocks, setBlocks] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed,setFailed]=useState(false);
  const [form, setForm] = useState({ date: '', endDate:'', start: '', end: '', reason: '' });

  const load = async () => {
    setLoading(true);setFailed(false);
    try {
      const res = await api.get(`/businesses/${businessId}/services/${serviceId}/blocked-times`);
      if(!Array.isArray(res.data))throw Error('Invalid blocked times response');
      setBlocks(res.data);
      setLoaded(true);
    } catch {
      setFailed(true);toast.error(t('businessServices.toastBlocksLoadFailed'));
    } finally {
      setLoading(false);
    }
  };

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && !loaded) load();
  };

  const handleSave = async () => {
    if (!timezone || !form.date || !form.start || !form.end) {
      toast.error(t('businessServices.toastBlockInvalid'));
      return;
    }
    const startIso=`${form.date}T${form.start}:00`;
    const endIso=`${form.endDate||form.date}T${form.end}:00`;
    if (startIso>=endIso) {
      toast.error(t('businessServices.toastBlockInvalid'));
      return;
    }
    setSaving(true);
    try {
      await api.post(`/businesses/${businessId}/services/${serviceId}/blocked-times`, {
        start_local: startIso,
        end_local: endIso,
        reason: form.reason || undefined,
      });
      toast.success(t('businessServices.toastBlockSaved'));
      setForm({ date: '', endDate:'', start: '', end: '', reason: '' });
      setShowForm(false);
      await load();
    } catch (err) {
      const msg = err?.response?.data?.error;
      toast.error(msg || t('businessServices.toastBlockFailed'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (blockId) => {
    if (!window.confirm(t('businessServices.timeOffConfirmRemove'))) return;
    try {
      await api.delete(`/businesses/${businessId}/services/${serviceId}/blocked-times/${blockId}`);
      toast.success(t('businessServices.toastBlockRemoved'));
      await load();
    } catch {
      toast.error(t('businessServices.toastBlockFailed'));
    }
  };

  return (
    <div className="bst-timeoff">
      <button type="button" className="bst-timeoff-toggle" onClick={toggle} aria-expanded={open} data-track="ui.7a8762894b.1">
        <CalendarOff size={14} />
        <span>{t('businessServices.timeOffToggle')}</span>
        {loaded && blocks.length > 0 && <span className="bst-timeoff-count">{blocks.length}</span>}
      </button>
      {open && (
        <div className="bst-timeoff-body">
          <p className="bst-timeoff-desc">{t('businessServices.timeOffDesc')} {timezone||t('common.unavailable')}</p>
          {loading ? (
            <p className="bst-timeoff-empty">{t('businessServices.loading')}</p>
          ) : failed ? <button type="button" onClick={load} data-track-private>{t('common.retry')}</button> : blocks.length === 0 ? (
            <p className="bst-timeoff-empty">{t('businessServices.timeOffEmpty')}</p>
          ) : (
            <ul className="bst-timeoff-list">
              {blocks.map((b) => (
                <li key={b.id} className="bst-timeoff-row">
                  <div>
                    <div className="bst-timeoff-range">{formatBlockRange(b.start_time, b.end_time,timezone)}</div>
                    {b.reason && <div className="bst-timeoff-reason">{b.reason}</div>}
                  </div>
                  <button
                    type="button"
                    className="bst-btn-action delete"
                    aria-label={t('businessServices.timeOffRemove')}
                    onClick={() => handleDelete(b.id)} data-track="ui.7a8762894b.2"
                  >
                    <Trash2 size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {showForm ? (
            <div className="bst-timeoff-form">
              <div className="bst-timeoff-form-row">
                <label>
                  {t('businessServices.timeOffDate')}
                  <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
                </label>
                <label>
                  {t('businessServices.timeOffStart')}
                  <input type="time" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} />
                </label>
                <label>{t('businessServices.timeOffEndDate')}<input type="date" min={form.date} value={form.endDate||form.date} onChange={e=>setForm({...form,endDate:e.target.value})}/></label>
                <label>
                  {t('businessServices.timeOffEnd')}
                  <input type="time" value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} />
                </label>
              </div>
              <label className="bst-timeoff-reason-label">
                {t('businessServices.timeOffReason')}
                <input
                  type="text"
                  value={form.reason}
                  maxLength={500}
                  onChange={(e) => setForm({ ...form, reason: e.target.value })}
                />
              </label>
              <div className="bst-timeoff-form-actions">
                <button type="button" className="bst-btn-cancel" onClick={() => setShowForm(false)} data-track="ui.7a8762894b.3">
                  <X size={14} /> {t('businessServices.timeOffCancel')}
                </button>
                <button type="button" className="bst-btn-save" onClick={handleSave} disabled={saving} data-track="ui.7a8762894b.4">
                  {t('businessServices.timeOffBlock')}
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="bst-timeoff-add" onClick={() => setShowForm(true)} data-track="ui.7a8762894b.5">
              <Plus size={14} /> {t('businessServices.timeOffBlock')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
