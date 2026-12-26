// PrinterSettingsPanel — network receipt printer (ESC/POS) + cash drawer.
// Self-contained settings card for the merchant Settings tab. Talks to
// /api/restaurants/:id/printer-settings and /printer-test. Printing is
// fire-and-forget: a failed print shows a clear error and never affects the
// order or payment it was printed from.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../api/axios';
import './RestaurantPOSExperience.css';
import { Printer } from 'lucide-react';

function Switch({ checked, onChange, disabled, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={!!checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`fd-switch${checked ? ' fd-switch--on' : ''}`} data-track="ui.e34bf5675e.1"
    >
      <span className="fd-switch-knob" aria-hidden="true" />
    </button>
  );
}

function apiErr(err, fallback, t) {
  const data = err?.response?.data || {};
  // The server rejects non-LAN printer hosts with a machine-readable code;
  // show the translated message instead of the raw English fallback.
  if (data.code === 'printer_host_not_local' && typeof t === 'function') {
    return t('printer.hostNotLocal');
  }
  return fallback;
}

export default function PrinterSettingsPanel({ t, restaurant }) {
  const restaurantId = restaurant?.id;
  const locations = Array.isArray(restaurant?.locations) ? restaurant.locations : [];
  const primaryLocation = locations.find((location) => location.is_primary) || locations[0];
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [printingLabels, setPrintingLabels] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [host, setHost] = useState('');
  const [port, setPort] = useState('9100');
  const [drawerKick, setDrawerKick] = useState(true);
  const [locationId, setLocationId] = useState(primaryLocation?.id ? String(primaryLocation.id) : '');
  const [testResult, setTestResult] = useState(null); // { ok, message }
  const [labelOrderId, setLabelOrderId] = useState('');
  const requestVersion = useRef(0);
  const busy = saving || testing || printingLabels;

  useEffect(() => {
    setLocationId(primaryLocation?.id ? String(primaryLocation.id) : '');
  }, [restaurantId, primaryLocation?.id]);

  const load = useCallback(async () => {
    if (!restaurantId) return;
    const version = ++requestVersion.current;
    setLoading(true);
    setTestResult(null);
    try {
      const res = await api.get(`/restaurants/${restaurantId}/printer-settings`, {
        params: locationId ? { locationId } : undefined,
      });
      if (version !== requestVersion.current) return;
      const s = res.data?.settings || {};
      setLoadError(false);
      setEnabled(Boolean(s.enabled));
      setHost(s.host || '');
      setPort(String(s.port ?? 9100));
      setDrawerKick(s.drawerKickOnCash !== false);
    } catch (err) {
      if (version !== requestVersion.current) return;
      setLoadError(true);
      setTestResult({ ok: false, message: apiErr(err, t('printer.loadError')) });
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [restaurantId, locationId, t]);

  useEffect(() => {
    load();
    return () => { requestVersion.current += 1; };
  }, [load]);

  const save = async () => {
    if (busy || loadError || loading) return;
    setSaving(true);
    setTestResult(null);
    try {
      const res = await api.put(`/restaurants/${restaurantId}/printer-settings`, {
        locationId: locationId || undefined,
        enabled,
        host: host.trim(),
        port: Number.parseInt(port, 10) || 9100,
        drawerKickOnCash: drawerKick,
      });
      const s = res.data?.settings || {};
      setEnabled(Boolean(s.enabled));
      setHost(s.host || '');
      setPort(String(s.port ?? 9100));
      setDrawerKick(s.drawerKickOnCash !== false);
      setTestResult({ ok: true, message: t('printer.saved') });
    } catch (err) {
      setTestResult({ ok: false, message: apiErr(err, t('printer.saveError'), t) });
    } finally {
      setSaving(false);
    }
  };

  const printTest = async () => {
    if (busy || loadError || loading || !enabled) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.post(`/restaurants/${restaurantId}/printer-test`, {
        locationId: locationId || undefined,
      });
      if (res.data?.queued) {
        // F-05: the print waits in the printer-jobs queue for a paired
        // in-store device; nothing was dialed from the server.
        setTestResult({ ok: true, message: t('printer.testQueued') });
      } else if (res.data?.ok) {
        setTestResult({ ok: true, message: t('printer.testSuccess') });
      } else {
        setTestResult({ ok: false, message: res.data?.error || t('printer.testFailed') });
      }
    } catch (err) {
      setTestResult({ ok: false, message: apiErr(err, t('printer.testFailed'), t) });
    } finally {
      setTesting(false);
    }
  };

  const printAllergenLabels = async () => {
    if (busy || loadError || loading || !enabled) return;
    const orderId = labelOrderId.trim();
    if (!/^\d+$/.test(orderId) || Number(orderId) < 1) {
      setTestResult({ ok: false, message: t('printer.labelOrderRequired') });
      return;
    }
    setPrintingLabels(true);
    setTestResult(null);
    try {
      const res = await api.post(`/restaurants/${restaurantId}/print-allergen-labels`, {
        orderId: Number(orderId),
        locationId: locationId || undefined,
      });
      const queued = Boolean(res.data?.queued);
      const ok = queued || Boolean(res.data?.ok);
      setTestResult({
        ok,
        message: queued ? t('printer.labelsQueued') : ok ? t('printer.labelsSent') : t('printer.labelsFailed'),
      });
    } catch (err) {
      setTestResult({ ok: false, message: apiErr(err, t('printer.labelsFailed'), t) });
    } finally {
      setPrintingLabels(false);
    }
  };

  if (loading) {
    return (
      <section className="fd-settings-card fd-settings-card--wide fd-pos-printer" aria-label={t('printer.title')}>
        <div className="fd-settings-card-body" role="status">{t('food.common.loading')}</div>
      </section>
    );
  }

  return (
    <section className="fd-settings-card fd-settings-card--wide fd-pos-printer" aria-label={t('printer.title')}>
      <header className="fd-settings-card-head">
        <span className="fd-settings-card-icon" aria-hidden="true"><Printer size={18} /></span>
        <div>
          <h3 className="fd-settings-card-title">{t('printer.title')}</h3>
          <p className="fd-card-meta fd-settings-card-desc">{t('printer.desc')}</p>
        </div>
      </header>
      <div className="fd-settings-card-body">
      {loadError && <div className="fd-pos-review-error" role="alert">{t('printer.loadError')} <button type="button" onClick={load} className="fd-btn fd-btn-secondary" data-track="ui.e34bf5675e.5">{t('food.common.retry')}</button></div>}
      {locations.length > 0 && (
        <div className="fd-field">
          <label htmlFor={`printer-location-${restaurantId}`}>{t('printer.locationLabel')}</label>
          <select
            id={`printer-location-${restaurantId}`}
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
            disabled={busy}
          >
            {locations.map((location) => (
              <option key={location.id} value={location.id}>{location.name}</option>
            ))}
          </select>
        </div>
      )}
        <div className="fd-settings-switch-row">
          <span className="fd-settings-switch-label">{t('printer.enable')}</span>
          <Switch checked={enabled} onChange={setEnabled} disabled={busy || loadError} label={t('printer.enable')} />
        </div>

        <div className="fd-field">
          <label htmlFor={`printer-host-${restaurantId}`}>{t('printer.hostLabel')}</label>
          <input
            id={`printer-host-${restaurantId}`}
            value={host}
            onChange={(e) => setHost(e.target.value)}
            placeholder={t('printer.hostPlaceholder')}
            disabled={busy || loadError}
            inputMode="text"
            autoComplete="off"
          />
          <p className="fd-settings-hint">{t('printer.hostHint')}</p>
        </div>

        <div className="fd-field">
          <label htmlFor={`printer-port-${restaurantId}`}>{t('printer.portLabel')}</label>
          <input
            id={`printer-port-${restaurantId}`}
            value={port}
            onChange={(e) => setPort(e.target.value.replace(/[^0-9]/g, '').slice(0, 5))}
            disabled={busy || loadError}
            inputMode="numeric"
            autoComplete="off"
          />
        </div>

        <div className="fd-settings-switch-row">
          <span className="fd-settings-switch-label">{t('printer.drawerKick')}</span>
          <Switch checked={drawerKick} onChange={setDrawerKick} disabled={busy || loadError} label={t('printer.drawerKick')} />
        </div>
        <p className="fd-settings-hint">{t('printer.drawerKickHint')}</p>

        <div className="fd-field">
          <label htmlFor={`printer-label-order-${restaurantId}`}>{t('printer.labelOrderId')}</label>
          <input
            id={`printer-label-order-${restaurantId}`}
            value={labelOrderId}
            onChange={(e) => setLabelOrderId(e.target.value.replace(/[^0-9]/g, '').slice(0, 12))}
            placeholder={t('printer.labelOrderPlaceholder')}
            disabled={busy || loadError}
            inputMode="numeric"
            autoComplete="off"
          />
          <p className="fd-settings-hint">{t('printer.labelOrderHint')}</p>
        </div>

        {testResult && !loadError && (
          <div
            role={testResult.ok ? 'status' : 'alert'}
            className={`fd-pos-printer-result ${testResult.ok ? 'fd-pos-printer-result--success' : 'fd-pos-printer-result--error'}`}
          >
            {testResult.message}
          </div>
        )}

        <div className="fd-settings-actions">
          <button type="button" className="fd-btn" disabled={busy || loadError} onClick={save} data-track="ui.e34bf5675e.2">
            {saving ? t('food.common.saving') : t('printer.save')}
          </button>
          <button
            type="button"
            className="fd-btn fd-btn-secondary"
            disabled={busy || loadError || !enabled}
            onClick={printTest}
            title={!enabled ? t('printer.enableFirst') : undefined} data-track="ui.e34bf5675e.3"
          >
            {testing ? t('printer.testing') : t('printer.printTest')}
          </button>
          <button
            type="button"
            className="fd-btn fd-btn-secondary"
            disabled={busy || loadError || !enabled || !/^\d+$/.test(labelOrderId.trim())}
            onClick={printAllergenLabels}
            title={!enabled ? t('printer.enableFirst') : undefined}
            data-track="ui.e34bf5675e.4"
          >
            {printingLabels ? t('printer.labelsPrinting') : t('printer.printLabels')}
          </button>
        </div>
      </div>
    </section>
  );
}
