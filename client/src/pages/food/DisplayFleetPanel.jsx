// DisplayFleetPanel — restaurant dashboard "Displays" tab (Track B).
//
// Authenticated owner view: pairs new wall displays by entering the
// 6-character code shown on the TV, and lists paired displays for the
// selected restaurant with online/offline status, last seen, and Refresh /
// Unpair actions. Talks to /api/restaurant/displays.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../api/axios';
import './DeviceFleet.css';

// D-3150: translated fallback only; raw server English never renders.
function apiErr(_err, fallback) {
  return fallback;
}

function formatLastSeen(t, lastSeen) {
  if (!lastSeen || !Number.isFinite(new Date(lastSeen).getTime())) return t('displayFleet.neverSeen');
  const diffMs = Date.now() - new Date(lastSeen).getTime();
  if (diffMs < 60 * 1000) return t('displayFleet.justNow');
  const mins = Math.floor(diffMs / (60 * 1000));
  return t('displayFleet.minutesAgo', { count: mins });
}

export default function DisplayFleetPanel({ t, restaurant }) {
  const [displays, setDisplays] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const scopeRef = useRef(String(restaurant.id));
  const loadAttempt = useRef(0);
  scopeRef.current = String(restaurant.id);
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  // Default to the least-privilege role; the owner chooses deliberately at
  // claim time. Kitchen-role tokens are what authorize ready/handoff on the
  // kitchen display.
  const [deviceRole, setDeviceRole] = useState('kiosk');
  const [pairing, setPairing] = useState(false);
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    const attempt = ++loadAttempt.current;
    const scope = String(restaurant.id);
    setLoading(true);
    setLoadError(false);
    try {
      const { data } = await api.get('/restaurant/displays');
      if (scopeRef.current !== scope || attempt !== loadAttempt.current) return;
      const all = Array.isArray(data?.displays) ? data.displays : [];
      setDisplays(all.filter((d) => Number(d.restaurant_id) === Number(restaurant.id)));
    } catch (err) {
      if (scopeRef.current === scope && attempt === loadAttempt.current) {
        setLoadError(true);
        toast.error(apiErr(err, t('displayFleet.loadError')));
      }
    } finally {
      if (scopeRef.current === scope && attempt === loadAttempt.current) setLoading(false);
    }
  }, [restaurant.id, t]);

  // Load on mount and re-poll every 30s while mounted so the
  // connection status does not go stale as displays heartbeat.
  // Cost audit 2026-11-13 P5: the poll used to run with the tab hidden.
  // It now skips hidden tabs and reloads once on return to visible.
  useEffect(() => {
    load();
    const id = setInterval(() => { if (document.visibilityState !== 'hidden') load(); }, 30000);
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVisible); };
  }, [load]);

  const pair = async (e) => {
    e.preventDefault();
    const cleanCode = code.trim();
    if (!cleanCode || pairing) return;
    setPairing(true);
    try {
      await api.post('/restaurant/displays/claim', {
        code: cleanCode,
        label: label.trim() || undefined,
        device_role: deviceRole,
      });
      toast.success(t('displayFleet.pairedOk'));
      setCode('');
      setLabel('');
      setDeviceRole('kiosk');
      load();
    } catch (err) {
      toast.error(apiErr(err, t('displayFleet.pairError')));
    } finally {
      setPairing(false);
    }
  };

  const refresh = async (id) => {
    setBusyId(id);
    try {
      await api.post(`/restaurant/displays/${id}/refresh`);
      toast.success(t('displayFleet.refreshSent'));
      load();
    } catch (err) {
      toast.error(apiErr(err, t('displayFleet.refreshError')));
    } finally {
      setBusyId(null);
    }
  };

  const unpair = async (id) => {
    if (!window.confirm(t('displayFleet.unpairConfirm'))) return;
    setBusyId(id);
    try {
      await api.delete(`/restaurant/displays/${id}`);
      toast.success(t('displayFleet.unpairedOk'));
      load();
    } catch (err) {
      toast.error(apiErr(err, t('displayFleet.unpairError')));
    } finally {
      setBusyId(null);
    }
  };

  const scopedDisplays = displays.filter((display) => String(display.restaurant_id) === String(restaurant.id));
  const roleLabels = { kiosk: 'roleKiosk', kitchen: 'roleKitchen', queue_board: 'roleQueueBoard' };
  return (
    <div className="fd-section device-fleet">
      <header className="device-fleet-heading"><h2>{t('displayFleet.title')}</h2><button type="button" className="fd-btn fd-btn-secondary" disabled={loading} onClick={load} data-track="ui.58589c1e2d.5">{t('displayFleet.refreshButton')}</button></header>
      <p className="fd-card-meta">{t('displayFleet.intro')}</p>

      <form onSubmit={pair} className="device-fleet-pair" data-track-private data-track="ui.58589c1e2d.1">
        <div className="fd-field">
          <label htmlFor="display-pair-code">{t('displayFleet.codeLabel')}</label>
          <input
            id="display-pair-code"
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''))}
            placeholder={t('displayFleet.codePlaceholder')}
            maxLength={8}
            autoComplete="off"
            spellCheck={false}
            className="device-fleet-code" dir="ltr"
          />
        </div>
        <div className="fd-field">
          <label htmlFor="display-pair-label">{t('displayFleet.nameLabel')}</label>
          <input
            id="display-pair-label"
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={t('displayFleet.namePlaceholder')}
            maxLength={60}
            autoComplete="off"
          />
        </div>
        <div className="fd-field">
          <label htmlFor="display-pair-role">{t('displayFleet.roleLabel')}</label>
          <select
            id="display-pair-role"
            value={deviceRole}
            onChange={(e) => setDeviceRole(e.target.value)}
          >
            <option value="kiosk">{t('displayFleet.roleKiosk')}</option>
            <option value="kitchen">{t('displayFleet.roleKitchen')}</option>
            <option value="queue_board">{t('displayFleet.roleQueueBoard')}</option>
          </select>
        </div>
        <button type="submit" className="fd-btn fd-btn-primary" disabled={pairing || !code.trim()} data-track="ui.58589c1e2d.2">
          {pairing ? t('displayFleet.pairing') : t('displayFleet.pairButton')}
        </button>
      </form>

      <div className="device-fleet-list">
        {loadError && <div className="device-fleet-error" role="alert">{t('displayFleet.loadError')}</div>}
        {loading && scopedDisplays.length === 0 ? (
          <div className="fd-empty" role="status">{t('food.common.loading')}</div>
        ) : !loadError && scopedDisplays.length === 0 ? (
          <div className="fd-empty">{t('displayFleet.noDisplays')}</div>
        ) : scopedDisplays.length > 0 && (
          <ul className="device-fleet-grid">
            {scopedDisplays.map((d) => (
              <li key={d.id} className="device-fleet-card">
                <div className="device-fleet-card-header">
                  <strong>{d.label || t('displayFleet.title')}</strong>
                  <span className="device-fleet-status" data-online={Boolean(d.online)}>
                    {d.online ? t('displayFleet.online') : t('displayFleet.offline')}
                  </span>
                </div>
                <dl className="device-fleet-meta">
                  {roleLabels[d.device_role] && <>
                    <dt>{t('displayFleet.roleLabel')}</dt>
                    <dd>{t(`displayFleet.${roleLabels[d.device_role]}`)}</dd>
                  </>}
                  {d.location_id != null && <>
                    <dt>{t('screens.location')}</dt>
                    <dd>{restaurant.locations?.find((location) => String(location.id) === String(d.location_id))?.name || `#${d.location_id}`}</dd>
                  </>}
                  <dt>{t('displayFleet.lastSeen')}</dt>
                  <dd>{formatLastSeen(t, d.last_seen_at)}</dd>
                </dl>
                <div className="device-fleet-actions">
                <button
                  type="button"
                  className="fd-btn fd-btn-secondary fd-btn-sm"
                  disabled={busyId === d.id}
                  onClick={() => refresh(d.id)} data-track="ui.58589c1e2d.3"
                >
                  {t('displayFleet.refreshButton')}
                </button>
                <button
                  type="button"
                  className="fd-btn fd-btn-danger fd-btn-sm"
                  disabled={busyId === d.id}
                  onClick={() => unpair(d.id)} data-track="ui.58589c1e2d.4"
                >
                  {t('displayFleet.unpairButton')}
                </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
