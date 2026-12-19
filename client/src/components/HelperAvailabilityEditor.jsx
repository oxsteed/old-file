/**
 * HelperAvailabilityEditor
 *
 * Lets helpers set their weekly availability template — the schedule that
 * powers the BidAcceptanceModal calendar picker.
 *
 * UX:
 *   • 7 day-rows (Sun–Sat). Each has a toggle to enable/disable the day.
 *   • When enabled: start + end time pickers (HH:MM).
 *   • Save button PUTs to /api/helper-profile/availability/template.
 *   • Optional "Block a date" panel for date-specific overrides.
 *
 * The component is self-contained; no props needed.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import HelperCapacitySettings from './HelperCapacitySettings';
import { copyWeekdaySlotsToSaturday } from '../utils/profileStudio';
import { toast } from 'sonner';
import '../styles/HelperAvailabilityEditor.css';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// Slice B (mockup): the week grid reads Monday first, Sunday last.
const RENDER_ORDER = [1, 2, 3, 4, 5, 6, 0];
const COMMON_TIMES = Array.from({ length: 48 }, (_, i) =>
  `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);

function makeDefaultSlots() {
  // Item 2/8: no invented schedule. Every day starts off until the
  // helper turns it on; times are only a picker starting point.
  return DAY_NAMES.map((_, i) => ({
    day: i, active: false, start: '09:00', end: '17:00', start2: '', end2: '',
  }));
}

function to12(hhmm) {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  const ampm = h < 12 ? 'AM' : 'PM';
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${ampm}`;
}

export default function HelperAvailabilityEditor({ onTemplateLoaded, saveRef, onDirtyChange } = {}) {
  const onTemplateLoadedRef = useRef(onTemplateLoaded);
  onTemplateLoadedRef.current = onTemplateLoaded;
  const { t } = useTranslation();

  const [slots, setSlots]         = useState(makeDefaultSlots());
  const [overrides, setOverrides] = useState([]);
  const [saving, setSaving]       = useState(false);
  const [loading, setLoading]     = useState(true);
  const [loadError, setLoadError] = useState(false);
  const baselineRef = useRef('');

  // Override form state
  const [showOverrideForm, setShowOverrideForm] = useState(false);
  const [overrideDate, setOverrideDate]         = useState('');
  const [overrideReason, setOverrideReason]     = useState('');
  const [overrideKind, setOverrideKind]         = useState('time_off');
  const [overrideStart, setOverrideStart]       = useState('');
  const [overrideEnd, setOverrideEnd]           = useState('');
  const [savingOverride, setSavingOverride]      = useState(false);

  // Load saved template
  const loadTemplate = useCallback(async () => {
    try {
      const [tplRes, ovrRes] = await Promise.all([
        api.get('/helper-profile/availability/template'),
        api.get('/helper-profile/availability/overrides'),
      ]);

      const tplRows = tplRes.data?.template || [];
      if (tplRows.length > 0) {
        // Rebuild the 7-slot array from what's stored
        const newSlots = makeDefaultSlots().map(s => ({ ...s, active: false }));
        tplRows.forEach(row => {
          const s = newSlots[row.day_of_week];
          if (!s) return;
          if (!s.active) {
            s.active = true;
            s.start  = String(row.start_time).substring(0, 5);
            s.end    = String(row.end_time).substring(0, 5);
          } else if (!s.start2) {
            s.start2 = String(row.start_time).substring(0, 5);
            s.end2   = String(row.end_time).substring(0, 5);
          }
        });
        setSlots(newSlots);
        baselineRef.current = JSON.stringify(newSlots);
      } else {
        baselineRef.current = JSON.stringify(makeDefaultSlots());
      }

      setOverrides(ovrRes.data?.overrides || []);
      onTemplateLoadedRef.current?.(tplRows);
    } catch { setLoadError(true); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { loadTemplate(); }, [loadTemplate]);
  useEffect(() => {
    if (baselineRef.current) onDirtyChange?.(JSON.stringify(slots) !== baselineRef.current);
  }, [slots, onDirtyChange]);

  function toggleDay(i) {
    setSlots(prev => prev.map((s, idx) => idx === i ? { ...s, active: !s.active } : s));
  }

  function updateSlot(i, field, value) {
    setSlots(prev => prev.map((s, idx) => idx === i ? { ...s, [field]: value } : s));
  }

  // Slice B (mockup): copy Monday's slot onto Saturday. The day indices
  // stay 0=Sunday..6=Saturday; only the copy target changes.
  function copyWeekdaysToSaturday() {
    setSlots(prev => copyWeekdaySlotsToSaturday(prev));
    toast.success(t('availability.copiedToSaturday'));
  }

  async function handleSave() {
    const activeSlots = slots.filter(s => s.active);
    const errors = activeSlots.filter(s => !s.start || !s.end || s.end <= s.start);
    if (errors.length) {
      toast.error(t('availability.fixTimes', { defaultValue: 'Please fix the highlighted time errors before saving.' }));
      return;
    }

    setSaving(true);
    try {
      await api.put('/helper-profile/availability/template', {
        slots: activeSlots.flatMap(s => [
          { day_of_week: s.day, start_time: s.start, end_time: s.end },
          ...(s.start2 && s.end2 && s.end2 > s.start2
            ? [{ day_of_week: s.day, start_time: s.start2, end_time: s.end2 }] : []),
        ]),
      });
      baselineRef.current = JSON.stringify(slots);
      onDirtyChange?.(false);
      onTemplateLoadedRef.current?.(activeSlots);
      toast.success(t('availability.saved', { defaultValue: 'Availability saved! Customers can now see your open slots when accepting your bids.' }));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('availability.saveError', { defaultValue: 'Failed to save availability.' }));
    } finally {
      setSaving(false);
    }
  }

  // PS-6: let a parent reuse this exact save function. Profile Studio's hours
  // section wires its sticky Save bar to the same function the editor's own
  // "Save Schedule" button calls, so there is one save path, not two.
  useEffect(() => {
    if (saveRef) saveRef.current = handleSave;
  });

  async function handleAddOverride(e) {
    e.preventDefault();
    if (!overrideDate) return;
    // A partial block needs both times, and the end after the start; the
    // server rejects a lone start (it would default the end to 00:00).
    if ((overrideStart && !overrideEnd) || (!overrideStart && overrideEnd) || (overrideStart && overrideEnd && overrideEnd <= overrideStart)) {
      toast.error(t('availability.fixTimes'));
      return;
    }
    setSavingOverride(true);
    try {
      await api.post('/helper-profile/availability/overrides', {
        override_date: overrideDate,
        is_blocked:    true,
        start_time:    overrideStart || null,
        end_time:      overrideEnd || null,
        reason:        overrideReason || null,
        kind:          overrideKind,
      });
      toast.success(overrideKind === 'travel'
        ? t('availability.travelAdded')
        : t('availability.overrideAdded', { defaultValue: 'Day blocked.' }));
      setOverrideDate('');
      setOverrideReason('');
      setOverrideKind('time_off');
      setOverrideStart('');
      setOverrideEnd('');
      setShowOverrideForm(false);
      loadTemplate();
    } catch (err) {
      toast.error(err?.response?.data?.error || t('availability.overrideError', { defaultValue: 'Failed to block date.' }));
    } finally {
      setSavingOverride(false);
    }
  }

  async function handleDeleteOverride(id) {
    try {
      await api.delete(`/helper-profile/availability/overrides/${id}`);
      setOverrides(prev => prev.filter(o => o.id !== id));
    } catch {
      toast.error(t('availability.deleteOverrideError', { defaultValue: 'Failed to remove.' }));
    }
  }

  const todayStr = new Date().toISOString().split('T')[0];

  if (loading) {
    return (
      <div className="hae-loading">
        <div className="hae-spinner" />
        <span>{t('availability.loading', { defaultValue: 'Loading your availability…' })}</span>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="hae-root" role="alert">
        <p>{t('availability.loadError')}</p>
        <button type="button" className="hae-save-btn" onClick={() => { setLoadError(false); setLoading(true); loadTemplate(); }} data-track="ui.008c76b67b.8">
          {t('profileStudio.retryLoad')}
        </button>
      </div>
    );
  }

  return (
    <div className="hae-root">
      <HelperCapacitySettings />
      {/* Header */}
      <div className="hae-header">
        <div>
          <h2 className="hae-title">{t('availability.title', { defaultValue: 'Your Weekly Availability' })}</h2>
          <p className="hae-subtitle">
            {t('availability.timezoneLabel', { tz: Intl.DateTimeFormat().resolvedOptions().timeZone || '' })}
          </p>
          <p className="hae-subtitle">
            {t('availability.subtitle', { defaultValue: 'Set your typical working hours. Customers see these slots when they accept your bids, giving you the perfect job at the right time.' })}
          </p>
        </div>
        <button className="hae-save-btn" onClick={handleSave} disabled={saving} data-track="ui.008c76b67b.1">
          {saving
            ? t('availability.saving', { defaultValue: 'Saving…' })
            : t('availability.save', { defaultValue: 'Save Schedule' })}
        </button>
      </div>

      {/* Weekly template */}
      <div className="hae-week-grid">
        {RENDER_ORDER.map((i) => {
          const slot = slots[i];
          const hasError = slot.active && (!slot.start || !slot.end || slot.end <= slot.start);
          return (
            <div key={i} className={`hae-day-row ${slot.active ? 'hae-day-active' : 'hae-day-off'} ${hasError ? 'hae-day-error' : ''}`}>
              {/* Day toggle */}
              <label className="hae-day-toggle">
                <input
                  type="checkbox"
                  checked={slot.active}
                  onChange={() => toggleDay(i)}
                  aria-label={DAY_NAMES[i]} data-track="ui.008c76b67b.2"
                />
                <span className="hae-day-label">{DAY_NAMES[i]}</span>
              </label>

              {/* Time pickers */}
              {slot.active ? (
                <div className="hae-time-pickers">
                  <select
                    value={slot.start}
                    onChange={e => updateSlot(i, 'start', e.target.value)}
                    aria-label={`${DAY_NAMES[i]} start time`}
                    className="hae-time-select"
                  >
                    {COMMON_TIMES.map(t => (
                      <option key={t} value={t}>{to12(t)}</option>
                    ))}
                  </select>
                  <span className="hae-time-dash">–</span>
                  <select
                    value={slot.end}
                    onChange={e => updateSlot(i, 'end', e.target.value)}
                    aria-label={`${DAY_NAMES[i]} end time`}
                    className="hae-time-select"
                  >
                    {COMMON_TIMES.filter(t => t > slot.start).map(t => (
                      <option key={t} value={t}>{to12(t)}</option>
                    ))}
                  </select>
                  {hasError && (
                    <span className="hae-error-badge" aria-live="polite">
                      {t('availability.endAfterStart', { defaultValue: 'End must be after start' })}
                    </span>
                  )}
                  {slot.start2 ? (
                    <>
                      <select value={slot.start2} onChange={e => updateSlot(i, 'start2', e.target.value)}
                        aria-label={`${DAY_NAMES[i]} second start time`} className="hae-time-select">
                        {COMMON_TIMES.map(t => <option key={t} value={t}>{to12(t)}</option>)}
                      </select>
                      <span className="hae-time-dash">–</span>
                      <select value={slot.end2} onChange={e => updateSlot(i, 'end2', e.target.value)}
                        aria-label={`${DAY_NAMES[i]} second end time`} className="hae-time-select">
                        {COMMON_TIMES.filter(t => t > slot.start2).map(t => <option key={t} value={t}>{to12(t)}</option>)}
                      </select>
                      <button type="button" onClick={() => { updateSlot(i, 'start2', ''); updateSlot(i, 'end2', ''); }} data-track="ui.008c76b67b.9">
                        {t('availability.removeSplit')}
                      </button>
                    </>
                  ) : (
                    <button type="button" onClick={() => { updateSlot(i, 'start2', '18:00'); updateSlot(i, 'end2', '20:00'); }} data-track="ui.008c76b67b.10">
                      {t('availability.addSplit')}
                    </button>
                  )}
                </div>
              ) : (
                <span className="hae-unavailable-label">
                  {t('availability.closed')}
                </span>
              )}
            </div>
          );
        })}
      </div>

      <div className="hae-copy-row">
        <button
          type="button"
          className="hae-copy-btn"
          onClick={copyWeekdaysToSaturday}
          data-track="ui.008c76b67b.7"
        >
          {t('availability.copyWeekdays')}
        </button>
      </div>

      {/* Date overrides */}
      {/* Slice B: kept, not replaced with a calendar link (see D-1206).
          HelperDashboard has no calendar tab that manages availability
          blocks; this editor's overrides are the only place to block a
          date, so removing them would silently drop functionality. */}
      <div className="hae-overrides-section">
        <div className="hae-overrides-header">
          <h3>{t('availability.blockDates', { defaultValue: 'Block Specific Dates' })}</h3>
          <button className="hae-add-override-btn" onClick={() => setShowOverrideForm(v => !v)} data-track="ui.008c76b67b.3">
            {showOverrideForm
              ? t('availability.cancel', { defaultValue: 'Cancel' })
              : t('availability.blockADate', { defaultValue: '+ Block a date' })}
          </button>
        </div>
        <p className="hae-overrides-hint">
          {t('availability.blockHint', { defaultValue: 'Block out holidays, vacations, or any day you\'re unavailable, even if your weekly schedule would normally show you as open.' })}
        </p>

        {showOverrideForm && (
          <form className="hae-override-form" onSubmit={handleAddOverride} data-track="ui.008c76b67b.4">
            <div className="hae-override-fields">
              <div className="hae-field">
                <label>{t('availability.date', { defaultValue: 'Date' })}</label>
                <input
                  type="date"
                  value={overrideDate}
                  onChange={e => setOverrideDate(e.target.value)}
                  min={todayStr}
                  required
                />
              </div>
              <div className="hae-field">
                <label>{t('availability.blockKind')}</label>
                <select value={overrideKind} onChange={e => setOverrideKind(e.target.value)}>
                  <option value="time_off">{t('availability.kindTimeOff')}</option>
                  <option value="travel">{t('availability.kindTravel')}</option>
                </select>
              </div>
              <div className="hae-field">
                <label>{t('availability.startTime')}</label>
                <select value={overrideStart} onChange={e => setOverrideStart(e.target.value)}>
                  <option value="">{t('availability.allDay')}</option>
                  {COMMON_TIMES.map(t => (
                    <option key={t} value={t}>{to12(t)}</option>
                  ))}
                </select>
              </div>
              <div className="hae-field">
                <label>{t('availability.endTime')}</label>
                <select value={overrideEnd} onChange={e => setOverrideEnd(e.target.value)}>
                  <option value="">{t('availability.allDay')}</option>
                  {COMMON_TIMES.map(t => (
                    <option key={t} value={t}>{to12(t)}</option>
                  ))}
                </select>
              </div>
              <div className="hae-field">
                <label>{t('availability.reason', { defaultValue: 'Reason (optional)' })}</label>
                <input
                  type="text"
                  value={overrideReason}
                  onChange={e => setOverrideReason(e.target.value)}
                  placeholder={t('availability.reasonPlaceholder', { defaultValue: 'e.g. Holiday, Personal day' })}
                  maxLength={120}
                />
              </div>
            </div>
            <button type="submit" className="hae-save-btn" disabled={savingOverride} data-track="ui.008c76b67b.5">
              {savingOverride
                ? t('availability.blocking', { defaultValue: 'Blocking…' })
                : overrideKind === 'travel'
                  ? t('availability.blockTravel')
                  : t('availability.blockDay', { defaultValue: 'Block this day' })}
            </button>
          </form>
        )}

        {overrides.length > 0 && (
          <ul className="hae-overrides-list">
            {overrides.map(o => (
              <li key={o.id} className="hae-override-item">
                <span className="hae-override-date">
                  {new Date(o.override_date + 'T12:00:00').toLocaleDateString(undefined, {
                    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
                  })}
                </span>
                {o.type === 'travel' && <span className="hae-override-kind">{t('availability.travelBlock')}</span>}
                {o.start_time && <span className="hae-override-time">{to12(o.start_time)}–{to12(o.end_time)}</span>}
                {o.reason && <span className="hae-override-reason">{o.reason}</span>}
                <button
                  className="hae-remove-override"
                  onClick={() => handleDeleteOverride(o.id)}
                  aria-label={`Remove block for ${o.override_date}`} data-track="ui.008c76b67b.6"
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}

        {overrides.length === 0 && !showOverrideForm && (
          <p className="hae-no-overrides">
            {t('availability.noOverrides', { defaultValue: 'No dates blocked yet.' })}
          </p>
        )}
      </div>
    </div>
  );
}
