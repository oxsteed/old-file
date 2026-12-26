// RestaurantRunnerPage — web runner/delivery management for restaurant operators.
// Mirrors the OxSteed Runner iOS app: delivery dashboard, task claiming,
// status updates, proof of delivery, issue reporting.
//
// Phase 0 contract: the server sends a narrow task/offer/settlement
// projection with `status_key` and `allowed_actions` (only the actions
// legal for this actor). The client renders actions from allowed_actions
// and only falls back to deriving them from the status when the field is
// absent (older payload), never when it is an empty array.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import api from '../../api/axios';
import { getFoodRestaurant } from '../../api/food';
import TenantIdentity, { PoweredByOxSteed } from '../../components/TenantIdentity';
import { useDisplayPoller } from '../../hooks/useDisplayPoller';
import { moneyMinor } from '../../lib/moneyExact';
import { getCreditMinorUnits } from '../../lib/creditCurrency';
import PageShell from '../../components/PageShell';
import SectionLoadError from '../../components/SectionLoadError';
import { isNetworkFailure } from '../../api/offlineOutbox';
import {
  loadOfflineState, saveOfflineState, ensureDevice, markDeviceRegistered,
  queueOfflineEvent, applySyncResults, pendingStatusFor, pendingCountFor,
  cacheActiveTasks, markCachedTerminal,
} from '../../lib/runnerOfflineQueue';
import '../../styles/FoodPages.css';
import '../../styles/FoodExperience.css';
import '../../styles/FoodDeviceExperience.css';
import './DeviceServiceScreens.css';

const STATUS_KEYS = [
  'queued', 'assigned', 'ready', 'picked_up',
  'en_route', 'completed', 'issue', 'cancelled',
];

const STATUS_KEY_BY_LABEL = {
  Queued: 'queued',
  Assigned: 'assigned',
  Ready: 'ready',
  'Picked up': 'picked_up',
  'En route': 'en_route',
  Completed: 'completed',
  Issue: 'issue',
  Cancelled: 'cancelled',
  Canceled: 'cancelled',
  Delivered: 'completed',
  Failed: 'issue',
};

function statusKeyOf(task) {
  if (task?.status_key && STATUS_KEYS.includes(task.status_key)) return task.status_key;
  const status = task?.status;
  if (STATUS_KEYS.includes(status)) return status;
  return STATUS_KEY_BY_LABEL[status] || null;
}

function statusKeyForValue(value) {
  if (STATUS_KEYS.includes(value)) return value;
  return STATUS_KEY_BY_LABEL[value] || null;
}

// Localized status label; unknown server values render as-is rather than
// as a missing translation key.
function statusLabel(t, task) {
  const key = statusKeyOf(task);
  return key ? t(`food.runner.status_${key}`) : (task?.status || '');
}

// Phase 5 (D-2341..D-2344): advisory optimization labels. Reason codes are
// allowlisted client-side so an unknown server code never renders a raw key.
const ETA_CONFIDENCE_KEYS = ['high', 'medium', 'low', 'unknown'];
const ETA_RISK_KEYS = ['on_time', 'at_risk', 'late', 'unknown'];
const FAIR_REASON_KEYS = ['ready_now', 'waiting_longest', 'expiring_soon', 'promised_soon', 'eta_risk'];
const DISPATCH_REASON_KEYS = ['eligible', 'online', 'lowest_custody'];
const BATCH_REASON_KEYS = ['same_store', 'same_area', 'promised_window'];

function EtaAssessmentLine({ assessment }) {
  const { t } = useTranslation();
  if (!assessment) return null;
  const confidence = ETA_CONFIDENCE_KEYS.includes(assessment.confidence)
    ? assessment.confidence : 'unknown';
  const risk = ETA_RISK_KEYS.includes(assessment.risk) ? assessment.risk : 'unknown';
  return (
    <div className="fd-card-meta">
      {t('food.runner.etaConfidence')}: {t(`food.runner.etaConfidence_${confidence}`)}
      {' · '}{t('food.runner.etaRisk')}: {t(`food.runner.etaRisk_${risk}`)}
    </div>
  );
}

function reasonLabels(t, prefix, reasons, allowed) {
  return (Array.isArray(reasons) ? reasons : [])
    .filter((reason) => allowed.includes(reason))
    .map((reason) => t(`food.runner.${prefix}_${reason}`));
}

function normalizeActions(raw) {
  if (!Array.isArray(raw)) return null;
  return raw
    .map((entry) => (typeof entry === 'string'
      ? { action: entry }
      : { action: entry?.action, to_status: entry?.to_status }))
    .filter((entry) => entry.action);
}

// Resilience fallback for payloads without allowed_actions: derive the
// legal actions from the status with the same transition map the server
// enforces. An explicit empty array means "no actions" and is honored.
function fallbackTaskActions(task) {
  const key = statusKeyOf(task);
  switch (key) {
    case 'assigned':
      return [{ action: 'mark_ready' }, { action: 'report_issue' }];
    case 'ready':
      return [{ action: 'mark_picked_up' }, { action: 'report_issue' }];
    case 'picked_up':
      return [{ action: 'start_delivery' }, { action: 'report_issue' }];
    case 'en_route':
      return [
        { action: 'mark_delivered' }, { action: 'share_location' },
        { action: 'log_proof' }, { action: 'report_issue' },
      ];
    case 'completed':
      return task.cash_collection_required === true
        ? [{ action: 'create_settlement' }]
        : [];
    case 'issue':
      return [
        { action: 'recover', to_status: 'Assigned' },
        { action: 'recover', to_status: 'Ready' },
        { action: 'recover', to_status: 'Picked up' },
        { action: 'recover', to_status: 'En route' },
        { action: 'report_issue' },
      ];
    default:
      return [];
  }
}

function taskActions(task) {
  return normalizeActions(task.allowed_actions) || fallbackTaskActions(task);
}

function hasAction(actions, name) {
  return actions.some((entry) => entry.action === name);
}

// Parse a cash prompt answer into minor units respecting the currency
// exponent (JPY 0, KWD 3, most 2) instead of assuming cents.
function parseCashToMinor(raw, currency) {
  const text = String(raw ?? '').trim();
  if (!/^\d+(?:\.\d+)?$/.test(text)) return null;
  const units = getCreditMinorUnits(currency || 'USD');
  const [whole, fraction = ''] = text.split('.');
  if (fraction.length > units) return null;
  const minor = BigInt(whole) * (10n ** BigInt(units))
    + (units ? BigInt(fraction.padEnd(units, '0')) : 0n);
  return minor <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(minor) : null;
}

function formatDateTime(value, language, timeZone) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const locale = language === 'ht' ? 'fr-HT' : language;
  const options = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
  try {
    return new Intl.DateTimeFormat(locale, timeZone ? { ...options, timeZone } : options).format(date);
  } catch {
    try {
      return new Intl.DateTimeFormat(locale, options).format(date);
    } catch {
      return null;
    }
  }
}

// F14: surface the proof-required 409 as a specific message instead of the
// generic loadError toast.
function runnerActionErrorKey(err) {
  return err?.response?.data?.code || err?.response?.data?.error_code || null;
}

function LocationShareToggle({ task, restaurantId }) {
  const { t } = useTranslation();
  const [sharing, setSharing] = useState(false);
  const watchRef = useRef(null);
  const lastPingRef = useRef(0);

  const stop = useCallback(() => {
    if (watchRef.current != null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchRef.current);
    }
    watchRef.current = null;
    setSharing(false);
  }, []);

  useEffect(() => () => stop(), [stop]);
  useEffect(() => {
    // Stop sharing once the task is no longer en route.
    if (sharing && statusKeyOf(task) !== 'en_route') stop();
  }, [task, sharing, stop]);

  const start = () => {
    if (watchRef.current != null) return;
    if (!navigator.geolocation) {
      toast.error(t('food.runner.geoUnsupported'));
      return;
    }
    const post = (coords) => {
      const now = Date.now();
      // Location events are lower priority than custody and droppable
      // under bandwidth pressure: skip offline instead of queueing a
      // stale trail, and say so in the toggle label below.
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (now - lastPingRef.current < 15000) return;
      lastPingRef.current = now;
      api.post(`/restaurants/${restaurantId}/runner/tasks/${task.id}/location`, {
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracyMeters: coords.accuracy,
      }).catch(() => {
        // Server rejected the ping (task completed/reassigned): stop
        // sharing instead of silently pretending location is live.
        toast.error(t('food.common.loadError'));
        stop();
      });
    };
    watchRef.current = navigator.geolocation.watchPosition(
      (pos) => post(pos.coords),
      () => {
        toast.error(t('food.runner.geoDenied'));
        stop();
      },
      { enableHighAccuracy: false, maximumAge: 10000, timeout: 15000 }
    );
    setSharing(true);
  };

  if (statusKeyOf(task) !== 'en_route') return null;
  return (
    <button
      className={`fd-btn-secondary fd-btn-sm${sharing ? ' fd-active' : ''}`}
      onClick={() => (sharing ? stop() : start())} data-track="ui.42d5812ef7.1"
    >
      {sharing
        ? (typeof navigator !== 'undefined' && navigator.onLine === false
          ? t('food.runner.offlineLocationDegraded')
          : t('food.runner.stopSharing'))
        : t('food.runner.shareLocation')}
    </button>
  );
}

function ProofModal({ task, restaurantId, onSaved, onClose, onQueue }) {
  const { t } = useTranslation();
  const [note, setNote] = useState('');
  // D-2358 proof ladder: cash/high-value jobs default to recipient-name
  // strength; the server enforces the minimum either way.
  const strongDefault = task.cash_collection_required || Number(task.total_cents || 0) >= 10000;
  const [method, setMethod] = useState(strongDefault ? 'customer_name' : 'delivery');
  const [code, setCode] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [saving, setSaving] = useState(false);

  const handle = async () => {
    setSaving(true);
    try {
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (offline && method === 'customer_code') {
        toast.error(t('food.runner.proofCodeOnlineOnly'));
        return;
      }
      const payload = { method, note, recipient_name: recipientName || undefined };
      if (offline) {
        await onQueue(task, 'proof', payload);
        onSaved();
        onClose();
        return;
      }
      await api.post(`/restaurants/${restaurantId}/runner/tasks/${task.id}/proofs`, {
        ...payload,
        code: method === 'customer_code' ? code : undefined,
      });
      toast.success(t('food.runner.proofSaved'));
      onSaved();
      onClose();
    } catch (err) {
      if (isNetworkFailure(err) && method !== 'customer_code') {
        await onQueue(task, 'proof', { method, note, recipient_name: recipientName || undefined });
        onSaved();
        onClose();
      } else if (runnerActionErrorKey(err) === 'runner_proof_required') {
        toast.error(t('food.runner.proofRequired'));
      } else if (runnerActionErrorKey(err) === 'runner_proof_code_invalid') {
        toast.error(t('food.runner.proofCodeInvalid'));
      } else if (runnerActionErrorKey(err) === 'runner_proof_too_weak') {
        toast.error(t('food.runner.proofTooWeak'));
      } else {
        toast.error(t('food.common.loadError'));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fd-modal-overlay" role="presentation" onClick={onClose} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <div className="fd-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <h3>{t('food.runner.logProof')}</h3>
        <p className="fd-card-meta">{t('food.runner.proofFor')}: {task.order_reference || task.order_number || task.id}</p>
        <div className="fd-field">
          <label>{t('food.runner.proofMethod')}</label>
          <select aria-label={t('food.runner.proofMethod')} value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="customer_code">{t('food.runner.proofMethod_customer_code')}</option>
            <option value="signature">{t('food.runner.proofMethod_signature')}</option>
            <option value="photo">{t('food.runner.proofMethod_photo')}</option>
            <option value="customer_name">{t('food.runner.proofMethod_customer_name')}</option>
            <option value="delivery">{t('food.runner.proofMethod_delivery')}</option>
            <option value="note">{t('food.runner.proofMethod_note')}</option>
          </select>
        </div>
        {method === 'customer_code' && (
          <div className="fd-field">
            <label>{t('food.runner.proofCode')}</label>
            <input aria-label={t('food.runner.proofCode')} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
          </div>
        )}
        {method === 'customer_name' && (
          <div className="fd-field">
            <label>{t('food.runner.proofRecipient')}</label>
            <input aria-label={t('food.runner.proofRecipient')} value={recipientName} onChange={(e) => setRecipientName(e.target.value)} />
          </div>
        )}
        <div className="fd-field">
          <label>{t('food.runner.proofNote')}</label>
          <textarea aria-label={t('food.runner.proofNote')} rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('food.runner.proofPlaceholder')} />
        </div>
        <div className="fd-pos-modal-actions">
          <button className="fd-btn-secondary" onClick={onClose} data-track="ui.42d5812ef7.2">{t('food.common.cancel')}</button>
          <button className="fd-btn" onClick={handle} disabled={saving} data-track="ui.42d5812ef7.3">
            {saving ? t('food.common.saving') : t('food.runner.saveProof')}
          </button>
        </div>
      </div>
    </div>
  );
}

const ISSUE_TYPES = [
  'customer_unreachable', 'wrong_address', 'customer_absent', 'damaged',
  'delivery_failure', 'vehicle_failure', 'unsafe_location', 'accident',
  'cash_dispute', 'app_failure', 'other',
];

function IssueModal({ task, restaurantId, onSaved, onClose, onQueue }) {
  const { t } = useTranslation();
  const [note, setNote] = useState('');
  const [issueType, setIssueType] = useState('customer_unreachable');
  const [severity, setSeverity] = useState('medium');
  const [saving, setSaving] = useState(false);

  const handle = async () => {
    if (!note.trim()) return;
    setSaving(true);
    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await onQueue(task, 'issue', { note, severity, issue_type: issueType });
        onSaved();
        onClose();
        return;
      }
      await api.post(`/restaurants/${restaurantId}/runner/tasks/${task.id}/issues`, { note, severity, issueType });
      toast.success(t('food.runner.issueSent'));
      onSaved();
      onClose();
    } catch (err) {
      if (isNetworkFailure(err)) {
        await onQueue(task, 'issue', { note, severity, issue_type: issueType });
        onSaved();
        onClose();
      } else {
        toast.error(t('food.common.loadError'));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fd-modal-overlay" role="presentation" onClick={onClose} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <div className="fd-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <h3>{t('food.runner.reportIssue')}</h3>
        <div className="fd-field">
          <label>{t('food.runner.issueType')}</label>
          <select aria-label={t('food.runner.issueType')} value={issueType} onChange={(e) => setIssueType(e.target.value)}>
            {ISSUE_TYPES.map((type) => (
              <option key={type} value={type}>{t(`food.runner.issueType_${type}`)}</option>
            ))}
          </select>
        </div>
        <div className="fd-field">
          <label>{t('food.runner.issueSeverity')}</label>
          <select aria-label={t('food.runner.issueSeverity')} value={severity} onChange={(e) => setSeverity(e.target.value)}>
            {['low', 'medium', 'high', 'critical'].map((s) => (
              <option key={s} value={s}>{t(`food.runner.severity_${s}`)}</option>
            ))}
          </select>
        </div>
        <div className="fd-field">
          <label>{t('food.runner.issueDesc')}</label>
          <textarea aria-label={t('food.runner.issueDesc')} rows={3} value={note} onChange={(e) => setNote(e.target.value)} required />
        </div>
        <div className="fd-pos-modal-actions">
          <button className="fd-btn-secondary" onClick={onClose} data-track="ui.42d5812ef7.4">{t('food.common.cancel')}</button>
          <button className="fd-btn" onClick={handle} disabled={saving || !note.trim()} data-track="ui.42d5812ef7.5">
            {saving ? t('food.common.saving') : t('food.runner.submit')}
          </button>
        </div>
      </div>
    </div>
  );
}

function TaskCard({ task, restaurantId, onRefresh, defaultCurrency, timeZone, roster = [], onDispatch, pendingStatus = null, pendingCount = 0, onQueue }) {
  const { t, i18n } = useTranslation();
  const [showProof, setShowProof] = useState(false);
  const [showIssue, setShowIssue] = useState(false);
  const [busy, setBusy] = useState(false);
  const [assignTo, setAssignTo] = useState('');

  // Pending offline actions project the next legal step locally so the
  // runner can keep moving through a dead zone; the badge below keeps
  // it honest that the restaurant has not confirmed it yet.
  const actions = pendingStatus
    ? fallbackTaskActions({ ...task, status: pendingStatus })
      .filter((entry) => !['share_location', 'create_settlement'].includes(entry.action))
    : taskActions(task);
  const currency = task.currency_code || defaultCurrency;
  const money = (cents) => moneyMinor(cents, currency, i18n.language);

  const advance = async (newStatus) => {
    setBusy(true);
    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (!['Ready', 'Picked up', 'En route', 'Assigned'].includes(newStatus)) {
          toast.error(t('food.common.loadError'));
          return;
        }
        await onQueue(task, 'status', { to_status: newStatus });
        onRefresh();
        return;
      }
      await api.patch(`/restaurants/${restaurantId}/runner/tasks/${task.id}/status`, { status: newStatus });
      onRefresh();
    } catch (err) {
      if (isNetworkFailure(err)
        && ['Ready', 'Picked up', 'En route', 'Assigned'].includes(newStatus)) {
        await onQueue(task, 'status', { to_status: newStatus });
        onRefresh();
      } else 
      // F14: the proof-required 409 must not surface as a generic load error.
      if (runnerActionErrorKey(err) === 'runner_proof_required') {
        toast.error(t('food.runner.proofRequired'));
        setShowProof(true);
      } else {
        toast.error(t('food.common.loadError'));
      }
    } finally {
      setBusy(false);
    }
  };

  const createSettlement = async () => {
    const raw = window.prompt(t('food.runner.cashCollectedPrompt'));
    if (raw === null) return;
    const cents = parseCashToMinor(raw, currency);
    if (cents === null) {
      toast.error(t('food.common.loadError'));
      return;
    }
    setBusy(true);
    try {
      await api.post(`/restaurants/${restaurantId}/runner/tasks/${task.id}/settlements`, {
        status: 'pending',
        cashCollectedCents: cents,
      });
      toast.success(t('food.runner.settlementCreated'));
      onRefresh();
    } catch (err) {
      toast.error(err?.response?.data?.message || t('food.common.loadError'));
    } finally {
      setBusy(false);
    }
  };

  const statusColor = {
    queued: '#6b7280',
    assigned: '#f97316',
    ready: '#ca8a04',
    picked_up: '#0891b2',
    en_route: '#3b82f6',
    completed: '#22c55e',
    issue: '#ef4444',
    cancelled: '#6b7280',
  }[statusKeyOf(task)] || '#888';

  const eta = formatDateTime(task.delivery_eta_at || task.pickup_eta_at, i18n.language, timeZone);
  const promised = formatDateTime(task.promised_at, i18n.language, timeZone);
  const feeParts = [];
  if (task.delivery_fee_cents != null) feeParts.push(`${t('food.runner.deliveryFee')}: ${money(task.delivery_fee_cents)}`);
  if (task.tip_cents != null) feeParts.push(`${t('food.runner.tip')}: ${money(task.tip_cents)}`);
  const itemParts = [];
  if (task.items_summary) itemParts.push(task.items_summary);
  if (task.item_count != null) itemParts.push(t('food.runner.itemsCount', { count: task.item_count }));

  return (
    <div className="fd-runner-card">
      <div className="fd-runner-card-head">
        <div>
          <strong>#{task.order_reference || task.order_number || task.id}</strong>
          {task.customer_name && <span className="fd-card-meta"> · {task.customer_name}</span>}
          {task.stop_name && task.stop_name !== task.customer_name && (
            <span className="fd-card-meta"> · {task.stop_name}</span>
          )}
        </div>
        <span className="fd-tag" style={{ background: statusColor, color: '#fff' }}>{statusLabel(t, task)}</span>
        {pendingCount > 0 && (
          <span className="fd-tag fd-runner-pending-tag" role="status">
            {t('food.runner.offlinePendingBadge')}
            {pendingStatus ? `: ${statusLabel(t, { status: pendingStatus })}` : ''}
          </span>
        )}
      </div>

      {task.store_name && (
        <div className="fd-card-meta">{t('food.runner.store')}: {task.store_name}</div>
      )}

      {task.delivery_address && (
        <div className="fd-runner-address">
          {task.delivery_address}{' '}
          <a
            href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(task.delivery_address)}`}
            target="_blank"
            rel="noopener noreferrer" data-track="ui.42d5812ef7.19"
          >
            {t('food.runner.navigate')}
          </a>
        </div>
      )}
      {!task.delivery_address && task.delivery_area && (
        <div className="fd-card-meta">{t('food.runner.deliveryArea')}: {task.delivery_area}</div>
      )}

      {task.delivery_instructions && (
        <div className="fd-card-meta">{t('food.runner.instructions')}: {task.delivery_instructions}</div>
      )}
      {task.contact_rule && (
        <div className="fd-card-meta">{t('food.runner.contactRule')}: {task.contact_rule}</div>
      )}
      {itemParts.length > 0 && (
        <div className="fd-card-meta">{itemParts.join(' · ')}</div>
      )}

      {(task.cash_collection_required === true || task.cash_collection_required === false) && (
        <div className="fd-card-meta">
          {task.cash_collection_required
            ? `${t('food.runner.cashDue')}: ${money(task.cash_due_cents ?? 0)}`
            : t('food.runner.prepaid')}
        </div>
      )}
      {feeParts.length > 0 && (
        <div className="fd-card-meta">{feeParts.join(' · ')}</div>
      )}
      {(eta || promised || task.route_window) && (
        <div className="fd-card-meta">
          {[
            eta ? `${t('food.runner.eta')}: ${eta}` : null,
            promised ? `${t('food.runner.promised')}: ${promised}` : null,
            task.route_window || null,
          ].filter(Boolean).join(' · ')}
        </div>
      )}
      <EtaAssessmentLine assessment={task.eta_assessment} />

      <div className="fd-runner-actions">
        {hasAction(actions, 'mark_ready') && (
          <button className="fd-btn fd-btn-sm" disabled={busy} onClick={() => advance('Ready')} data-track="ui.42d5812ef7.23">
            {t('food.runner.action_mark_ready')}
          </button>
        )}
        {hasAction(actions, 'mark_picked_up') && (
          <button className="fd-btn fd-btn-sm" disabled={busy} onClick={() => advance('Picked up')} data-track="ui.42d5812ef7.24">
            {t('food.runner.action_mark_picked_up')}
          </button>
        )}
        {hasAction(actions, 'start_delivery') && (
          <button className="fd-btn fd-btn-sm" disabled={busy} onClick={() => advance('En route')} data-track="ui.42d5812ef7.6">
            {t('food.runner.startDelivery')}
          </button>
        )}
        {hasAction(actions, 'mark_delivered') && (
          <button className="fd-btn fd-btn-sm" disabled={busy} onClick={() => advance('Completed')} data-track="ui.42d5812ef7.7">
            {t('food.runner.markDelivered')}
          </button>
        )}
        {actions
          .filter((entry) => entry.action === 'recover' && entry.to_status)
          .map((entry) => {
            const targetKey = statusKeyForValue(entry.to_status);
            const targetLabel = targetKey ? t(`food.runner.status_${targetKey}`) : entry.to_status;
            return (
              <button
                key={`recover-${entry.to_status}`}
                className="fd-btn fd-btn-sm"
                disabled={busy}
                onClick={() => advance(entry.to_status)} data-track="ui.42d5812ef7.20"
              >
                {t('food.runner.action_recover_to', { status: targetLabel })}
              </button>
            );
          })}
        {(hasAction(actions, 'assign') || hasAction(actions, 'reassign')) && roster.length > 0 && (
          <>
            <select
              aria-label={t('food.runner.selectRunner')}
              value={assignTo}
              onChange={(e) => setAssignTo(e.target.value)}
              className="fd-runner-assign-select"
            >
              <option value="">{t('food.runner.selectRunner')}</option>
              {roster.filter((person) => person.can_take_runner_work !== false).map((person) => (
                <option key={person.user_id} value={person.user_id}>
                  {person.display_name || person.user_id}
                  {person.presence?.online === false ? ` (${t('food.runner.offline')})` : ''}
                </option>
              ))}
            </select>
            <button
              className="fd-btn-secondary fd-btn-sm"
              disabled={busy || !assignTo}
              onClick={() => onDispatch?.(task, { assignedTo: assignTo })} data-track="ui.42d5812ef7.26"
            >
              {hasAction(actions, 'reassign') ? t('food.runner.reassign') : t('food.runner.assign')}
            </button>
          </>
        )}
        {hasAction(actions, 'unassign') && (
          <button
            className="fd-btn-secondary fd-btn-sm"
            disabled={busy}
            onClick={() => onDispatch?.(task, { release: true })} data-track="ui.42d5812ef7.27"
          >
            {t('food.runner.unassign')}
          </button>
        )}
        {hasAction(actions, 'cancel') && (
          <button
            className="fd-btn-danger fd-btn-sm"
            disabled={busy}
            onClick={() => { if (window.confirm(t('food.runner.cancelTaskConfirm'))) advance('Cancelled'); }}
            data-track="ui.42d5812ef7.25"
          >
            {t('food.runner.action_cancel_task')}
          </button>
        )}
        {hasAction(actions, 'create_settlement') && (
          <button
            className="fd-btn-secondary fd-btn-sm"
            disabled={busy}
            onClick={createSettlement}
            data-track="ui.42d5812ef7.8"
          >
            {t('food.runner.createSettlement')}
          </button>
        )}
        {hasAction(actions, 'share_location') && (
          <LocationShareToggle task={task} restaurantId={restaurantId} />
        )}
        {hasAction(actions, 'log_proof') && (
          <button className="fd-btn-secondary fd-btn-sm" onClick={() => setShowProof(true)} data-track="ui.42d5812ef7.9">
            {t('food.runner.logProof')}
          </button>
        )}
        {hasAction(actions, 'report_issue') && (
          <button className="fd-btn-danger fd-btn-sm" onClick={() => setShowIssue(true)} data-track="ui.42d5812ef7.10">
            {t('food.runner.urgentSupport')}
          </button>
        )}
      </div>

      {showProof && (
        <ProofModal task={task} restaurantId={restaurantId} onSaved={onRefresh} onClose={() => setShowProof(false)} onQueue={onQueue} />
      )}
      {showIssue && (
        <IssueModal task={task} restaurantId={restaurantId} onSaved={onRefresh} onClose={() => setShowIssue(false)} onQueue={onQueue} />
      )}
    </div>
  );
}

const SETTLEMENT_STATUSES = ['pending', 'approved', 'paid', 'disputed', 'voided'];
const SETTLEMENT_BLOCKED_KEYS = ['same_approver', 'cash_remittance_required', 'approver_unknown', 'proof_dispute_open'];

// Resilience fallback when a settlement carries no allowed_actions.
function settlementActions(settlement, viewer) {
  const normalized = normalizeActions(settlement.allowed_actions);
  if (normalized) return normalized.map((entry) => entry.action);
  // Fallback mirrors the server role rules; without a manager viewer it
  // offers nothing rather than approve/pay buttons the server rejects.
  if (!viewer?.can_manage) return [];
  const actions = [];
  if (['pending', 'disputed'].includes(settlement.status)) actions.push('approve');
  if (['pending', 'approved', 'disputed'].includes(settlement.status)
    && Number(settlement.cash_collected_cents || 0) > Number(settlement.cash_remitted_cents || 0)) {
    actions.push('record_remittance');
  }
  if (settlement.status === 'approved'
    && settlement.approved_by
    && String(settlement.approved_by) !== String(viewer.user_id)
    && Number(settlement.cash_collected_cents || 0) <= Number(settlement.cash_remitted_cents || 0)) {
    actions.push('mark_paid');
  }
  return actions;
}

function SettlementsSection({ restaurantId, refreshSignal, defaultCurrency }) {
  const { t, i18n } = useTranslation();
  const [settlements, setSettlements] = useState([]);
  const [viewer, setViewer] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get(`/restaurants/${restaurantId}/runner/settlements`);
      setSettlements(data?.settlements || []);
      setViewer(data?.viewer || null);
      setLoadError(false);
    } catch {
      // Keep last-good settlements; the error row below offers a retry
      // instead of silently rendering an empty section.
      setLoadError(true);
    }
  }, [restaurantId]);

  useEffect(() => { load(); }, [load, refreshSignal]);

  // Settlement mutations omit cashCollectedCents on approve / paid / remit:
  // the server preserves the recorded cash amount.
  const mutate = async (settlement, body, successKey) => {
    setBusyId(settlement.id);
    try {
      await api.post(`/restaurants/${restaurantId}/runner/tasks/${settlement.task_id}/settlements`, body);
      toast.success(t(successKey));
      load();
    } catch (err) {
      toast.error(err?.response?.data?.message || t('food.common.loadError'));
    } finally {
      setBusyId(null);
    }
  };

  const mutatePath = async (settlement, path, body, successKey) => {
    setBusyId(settlement.id);
    try {
      await api.post(`/restaurants/${restaurantId}/runner/settlements/${settlement.id}/${path}`, body);
      toast.success(t(successKey));
      load();
    } catch (err) {
      toast.error(err?.response?.data?.message || t('food.common.loadError'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div style={{ marginTop: '2rem' }}>
      <h2 className="fd-runner-section-title">{t('food.runner.settlements')}</h2>
      {loadError && (
        <div className="fd-empty" role="alert">
          {t('food.runner.settlementsLoadError')}{' '}
          <button type="button" className="fd-btn fd-btn-sm" onClick={load} data-track="ui.42d5812ef7.21">{t('food.common.retry')}</button>
        </div>
      )}
      {!loadError && settlements.length === 0 && <div className="fd-empty">{t('food.runner.noSettlements')}</div>}
      {settlements.map((s) => {
        const currency = s.currency_code || defaultCurrency;
        const fmt = (cents) => moneyMinor(cents ?? 0, currency, i18n.language);
        const actions = settlementActions(s, viewer);
        const busy = busyId === s.id;
        const statusText = SETTLEMENT_STATUSES.includes(s.status)
          ? t(`food.runner.settlement_${s.status}`)
          : s.status;
        return (
          <div key={s.id} className="fd-runner-card">
            <div className="fd-runner-card-head">
              <div>
                <strong>#{s.task_id}</strong>
                <span className="fd-card-meta"> · {statusText}</span>
              </div>
              <span className="fd-tag">{fmt(Number(s.delivery_fee_cents || 0) + Number(s.tip_cents || 0))}</span>
            </div>
            <div className="fd-card-meta">
              {t('food.runner.cashCollected')}: {fmt(s.cash_collected_cents)} · {t('food.runner.cashRemitted')}: {fmt(s.cash_remitted_cents)}
            </div>
            {s.blocked_reason_key && SETTLEMENT_BLOCKED_KEYS.includes(s.blocked_reason_key) && (
              <div className="fd-card-meta" role="alert">
                {t(`food.runner.settlementBlocked_${s.blocked_reason_key}`)}
              </div>
            )}
            <div className="fd-runner-actions">
              {actions.includes('approve') && (
                <button className="fd-btn fd-btn-sm" disabled={busy} onClick={() => {
                  const amount = fmt(Number(s.delivery_fee_cents || 0) + Number(s.tip_cents || 0));
                  const cash = fmt(s.cash_collected_cents);
                  if (!window.confirm(t('food.runner.settlementApproveConfirm', { task: s.task_id, cash, amount }))) return;
                  mutate(s, { status: 'approved' }, 'food.runner.settlementApproved');
                }} data-track="ui.42d5812ef7.11">
                  {t('food.runner.approve')}
                </button>
              )}
              {actions.includes('mark_paid') && (
                <button
                  className="fd-btn fd-btn-sm"
                  disabled={busy}
                  onClick={() => {
                    const ref = window.prompt(t('food.runner.paymentReferencePrompt'));
                    if (!ref) return;
                    mutate(s, { status: 'paid', paymentReference: ref }, 'food.runner.settlementPaid');
                  }} data-track="ui.42d5812ef7.12"
                >
                  {t('food.runner.markPaid')}
                </button>
              )}
              {actions.includes('record_remittance') && (
                <button
                  className="fd-btn-secondary fd-btn-sm"
                  disabled={busy}
                  onClick={() => {
                    const raw = window.prompt(t('food.runner.remitPrompt', { amount: fmt(s.cash_collected_cents) }));
                    if (raw === null) return;
                    const cents = parseCashToMinor(raw, currency);
                    if (cents === null) {
                      toast.error(t('food.common.loadError'));
                      return;
                    }
                    mutate(s, { status: s.status, cashRemittedCents: cents }, 'food.runner.remittanceRecorded');
                  }} data-track="ui.42d5812ef7.13"
                >
                  {t('food.runner.recordRemittance')}
                </button>
              )}
              {actions.includes('mark_paid_single_manager') && (
                <button
                  className="fd-btn fd-btn-sm"
                  disabled={busy}
                  onClick={() => {
                    const ref = window.prompt(t('food.runner.paymentReferencePrompt'));
                    if (!ref) return;
                    const reason = window.prompt(t('food.runner.singleManagerReasonPrompt'));
                    if (!reason) return;
                    mutate(s, {
                      status: 'paid', paymentReference: ref,
                      singleManagerException: true, singleManagerExceptionReason: reason,
                    }, 'food.runner.settlementPaid');
                  }} data-track="ui.42d5812ef7.33"
                >
                  {t('food.runner.markPaidSingleManager')}
                </button>
              )}
              {actions.includes('correct') && (
                <button
                  className="fd-btn-secondary fd-btn-sm"
                  disabled={busy}
                  onClick={() => {
                    const field = window.prompt(t('food.runner.correctionFieldPrompt'));
                    if (!field) return;
                    const raw = window.prompt(t('food.runner.correctionAmountPrompt'));
                    if (raw === null) return;
                    const cents = parseCashToMinor(raw.replace('-', ''), currency);
                    if (cents === null) { toast.error(t('food.common.loadError')); return; }
                    const reason = window.prompt(t('food.runner.correctionReasonPrompt'));
                    if (!reason) return;
                    mutatePath(s, 'corrections', {
                      field: field.trim(),
                      deltaCents: raw.trim().startsWith('-') ? -cents : cents,
                      reason,
                      idempotencyKey: `ui-${s.id}-${Date.now()}`,
                    }, 'food.runner.correctionSaved');
                  }} data-track="ui.42d5812ef7.34"
                >
                  {t('food.runner.correctSettlement')}
                </button>
              )}
              {actions.includes('reverse') && (
                <button
                  className="fd-btn-secondary fd-btn-sm"
                  disabled={busy}
                  onClick={() => {
                    const reason = window.prompt(t('food.runner.reversalReasonPrompt'));
                    if (!reason) return;
                    mutatePath(s, 'reverse', { reason }, 'food.runner.settlementReversed');
                  }} data-track="ui.42d5812ef7.35"
                >
                  {t('food.runner.reverseSettlement')}
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}


// D-2356: derived ledger balances and recent events. The server
// derives balances from append-only events per currency; the client
// renders them and never sums across currencies.
function LedgerSection({ restaurantId, refreshSignal }) {
  const { t, i18n } = useTranslation();
  const [ledger, setLedger] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const load = useCallback(async () => {
    try {
      const { data } = await api.get(`/restaurants/${restaurantId}/runner/ledger`);
      setLedger(data);
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, [restaurantId]);
  useEffect(() => { load(); }, [load, refreshSignal]);
  const balances = ledger?.balances || [];
  const events = (ledger?.events || []).slice(0, 20);
  return (
    <div className="fd-runner-ledger-section">
      <h2 className="fd-runner-section-title">{t('food.runner.cashLedger')}</h2>
      {loadError && (
        <div className="fd-empty" role="alert">
          {t('food.runner.ledgerLoadError')}{' '}
          <button type="button" className="fd-btn fd-btn-sm" onClick={load} data-track="ui.42d5812ef7.36">{t('food.common.retry')}</button>
        </div>
      )}
      {!loadError && balances.length === 0 && <div className="fd-empty">{t('food.runner.noLedgerEvents')}</div>}
      {balances.map((b) => {
        const fmt = (cents) => moneyMinor(cents ?? 0, b.currency_code, i18n.language);
        return (
          <div key={b.currency_code} className="fd-runner-card">
            <div className="fd-card-meta">
              {b.currency_code} · {t('food.runner.ledgerEarnings')}: {fmt(b.earnings_cents)}
              {' · '}{t('food.runner.ledgerPaid')}: {fmt(b.paid_cents)}
              {' · '}{t('food.runner.ledgerPending')}: {fmt(b.pending_earnings_cents)}
            </div>
            <div className="fd-card-meta">
              {t('food.runner.cashCollected')}: {fmt(b.cash_collected_cents)}
              {' · '}{t('food.runner.cashRemitted')}: {fmt(b.cash_remitted_cents)}
              {' · '}{t('food.runner.cashOwed')}: {fmt(b.cash_owed_cents)}
            </div>
          </div>
        );
      })}
      {events.map((e) => (
        <div key={e.id} className="fd-card-meta">
          {t(`food.runner.ledgerEvent_${e.event_type}`)}
          {' · '}{moneyMinor(e.amount_cents ?? 0, e.currency_code, i18n.language)}
          {e.reason ? ` · ${e.reason}` : ''}
        </div>
      ))}
      {ledger?.truncated && <div className="fd-card-meta">{t('food.runner.ledgerTruncated')}</div>}
    </div>
  );
}

// Phase 4 independent tier (D-2398): invite-only eligibility card. The
// self endpoint 404s for non-invitees and this section renders nothing,
// so the tier is unseen unless invited. Managers get the invite and
// store opt-in controls; eligibility truth is the server evaluation.
const INDEPENDENT_BLOCKER_KEYS = [
  'not_invited', 'suspended', 'store_not_invited', 'store_paused',
  'store_not_opted_in', 'identity_unverified', 'vehicle_missing',
  'vehicle_unverified', 'capacity_reached', 'cash_limit_exceeded',
  'bond_cover_insufficient',
];
const INDEPENDENT_VEHICLE_KEYS = ['bicycle', 'moto', 'car', 'van', 'on_foot'];

function IndependentTierSection({ restaurantId, canManage }) {
  const { t, i18n } = useTranslation();
  const [independent, setIndependent] = useState(null);
  const [storeTier, setStoreTier] = useState(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [bondDetail, setBondDetail] = useState(null);
  const [reconciliation, setReconciliation] = useState(null);
  const [fairness, setFairness] = useState(null);
  const [storeBond, setStoreBond] = useState(null);
  const [storeReconciliation, setStoreReconciliation] = useState(null);
  const [storeFairness, setStoreFairness] = useState(null);
  const [bondAmount, setBondAmount] = useState('');
  const [bondReference, setBondReference] = useState('');

  const load = useCallback(async () => {
    let self = null;
    try {
      const { data } = await api.get('/runner/independent/me', { params: { restaurantId } });
      self = data?.independent || null;
      setIndependent(self);
    } catch {
      setIndependent(null);
    }
    if (self) {
      // Bond, payout reconciliation, and fairness: the runner reads
      // the same numbers the manager reads (D-2683/D-2684).
      try {
        const { data } = await api.get('/runner/independent/me/bond', { params: { restaurantId } });
        setBondDetail(data || null);
      } catch { setBondDetail(null); }
      try {
        const { data } = await api.get('/runner/independent/me/reconciliation', { params: { restaurantId } });
        setReconciliation(data?.reconciliation || null);
      } catch { setReconciliation(null); }
      try {
        const { data } = await api.get('/runner/independent/me/fairness', { params: { restaurantId } });
        setFairness(data?.fairness || null);
      } catch { setFairness(null); }
    }
    if (canManage) {
      try {
        const { data } = await api.get(`/runner/independent/stores/${restaurantId}`);
        setStoreTier(data || null);
      } catch {
        setStoreTier(null);
      }
      try {
        const { data } = await api.get(`/runner/independent/stores/${restaurantId}/bond`);
        setStoreBond(data || null);
      } catch { setStoreBond(null); }
      try {
        const { data } = await api.get(`/runner/independent/stores/${restaurantId}/reconciliation`);
        setStoreReconciliation(data?.reconciliation || null);
      } catch { setStoreReconciliation(null); }
      try {
        const { data } = await api.get(`/runner/independent/stores/${restaurantId}/fairness-audit`);
        setStoreFairness(data?.fairness || null);
      } catch { setStoreFairness(null); }
    }
  }, [restaurantId, canManage]);

  useEffect(() => { load(); }, [load]);

  if (!independent && !canManage) return null;

  const act = async (fn) => {
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (err) {
      toast.error(err?.response?.data?.message || t('food.common.loadError'));
    } finally {
      setBusy(false);
    }
  };

  const money = (cents) => moneyMinor(cents ?? 0, independent?.currency_code, i18n.language);
  const bondMoney = (cents, currency) => moneyMinor(cents ?? 0, currency || independent?.currency_code, i18n.language);
  const idempotencyKey = () => (window.crypto?.randomUUID
    ? window.crypto.randomUUID()
    : `bond-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const renderReconciliation = (recon) => recon && (
    <div>
      <div className="fd-card-meta"><strong>{t('food.runner.reconTitle')}</strong></div>
      {(recon.totals || []).map((row) => (
        <div key={row.currency_code} className="fd-card-meta">
          {t('food.runner.reconTotals', {
            currency: row.currency_code,
            earned: bondMoney(row.earnings_cents, row.currency_code),
            paid: bondMoney(row.paid_cents, row.currency_code),
            pending: bondMoney(row.pending_cents, row.currency_code),
            owed: bondMoney(row.cash_owed_cents, row.currency_code),
          })}
        </div>
      ))}
      {recon.reconciled
        ? <div className="fd-card-meta">{t('food.runner.reconOk')}</div>
        : (recon.breaks || []).map((entry, index) => (
          <div key={`${entry.code}-${entry.settlement_id || index}`} className="fd-card-meta" role="alert">
            {t(`food.runner.reconBreak_${entry.code}`)}
            {entry.task_id ? ` · #${entry.task_id}` : ''}
          </div>
        ))}
      {recon.truncated && <div className="fd-card-meta">{t('food.runner.reconTruncated')}</div>}
    </div>
  );
  const renderFairness = (audit, ownOnly) => audit && (
    <div>
      <div className="fd-card-meta"><strong>{t('food.runner.fairTitle')}</strong></div>
      <div className="fd-card-meta">{t('food.runner.fairDeclineTruth')}</div>
      <div className="fd-card-meta">
        {t('food.runner.fairSummary', {
          assigned: audit.summary?.assigned ?? 0,
          completed: audit.summary?.completed ?? 0,
          declines: audit.summary?.declines ?? 0,
          days: audit.window_days ?? 30,
        })}
      </div>
      {(audit.runners || []).map((runner) => (
        <div key={runner.runner_user_id} className="fd-card-meta">
          {t('food.runner.fairRunnerLine', {
            name: ownOnly ? t('food.runner.fairYou') : (runner.display_name || runner.runner_user_id),
            assigned: runner.assigned,
            declines: runner.declines,
            avg: runner.avg_payout_cents == null ? '-' : money(runner.avg_payout_cents),
          })}
        </div>
      ))}
      {(audit.flags || []).length === 0
        ? <div className="fd-card-meta">{t('food.runner.fairNoFlags')}</div>
        : audit.flags.map((flag, index) => (
          <div key={`${flag.code}-${index}`} className="fd-card-meta" role="alert">
            {t(`food.runner.fairFlag_${flag.code}`)}
          </div>
        ))}
    </div>
  );

  return (
    <section className="fd-runner-offline" aria-label={t('food.runner.independentTitle')}>
      <div className="fd-runner-offline-head">
        <strong>{t('food.runner.independentTitle')}</strong>
      </div>
      {independent && (
        <>
          <p className="fd-card-meta">
            {independent.eligible
              ? t('food.runner.independentEligible')
              : t('food.runner.independentBlocked')}
          </p>
          {(independent.blockers || [])
            .filter((blocker) => INDEPENDENT_BLOCKER_KEYS.includes(blocker))
            .map((blocker) => (
              <div key={blocker} className="fd-card-meta">
                {t(`food.runner.independentBlocker_${blocker}`)}
              </div>
            ))}
          <div className="fd-card-meta">
            {t('food.runner.independentLimits', {
              jobs: independent.limits?.max_active_jobs ?? 0,
              cash: money(independent.limits?.max_cash_cents),
            })}
          </div>
          {independent.offers_open && (
            <p className="fd-card-meta">{t('food.runner.independentOffersOpen')}</p>
          )}
          {bondDetail?.bond && (
            <div>
              <div className="fd-card-meta"><strong>{t('food.runner.bondTitle')}</strong></div>
              <div className="fd-card-meta">
                {bondDetail.bond.bond_currency
                  ? t('food.runner.bondSummary', {
                    currency: bondDetail.bond.bond_currency,
                    available: bondMoney(bondDetail.bond.bond_available_cents, bondDetail.bond.bond_currency),
                    reserved: bondMoney(bondDetail.bond.bond_reserved_cents, bondDetail.bond.bond_currency),
                    free: bondMoney(bondDetail.bond.bond_free_cents, bondDetail.bond.bond_currency),
                  })
                  : t('food.runner.bondNone')}
              </div>
              {(bondDetail.reservations || [])
                .filter((r) => r.status === 'reserved')
                .map((r) => (
                  <div key={r.id} className="fd-card-meta">
                    {t('food.runner.bondReservation', {
                      task: r.task_id,
                      amount: bondMoney(r.amount_cents - r.slashed_cents, r.currency_code),
                    })}
                  </div>
                ))}
              {(bondDetail.slash_requests || []).map((q) => (
                <div key={q.id} className="fd-card-meta" role={q.status === 'pending' ? 'alert' : undefined}>
                  {t('food.runner.bondSlashLine', {
                    amount: bondMoney(q.amount_cents, q.currency_code),
                    status: t(`food.runner.bondSlashStatus_${q.status}`),
                    reason: q.reason,
                  })}
                </div>
              ))}
            </div>
          )}
          {renderReconciliation(reconciliation)}
          {renderFairness(fairness, true)}
          <label className="fd-card-meta">
            {t('food.runner.independentVehicle')}{' '}
            <select
              value={independent.profile?.vehicle_type || ''}
              disabled={busy}
              onChange={(event) => {
                if (!event.target.value) return;
                act(() => api.patch('/runner/independent/me/preferences', {
                  restaurantId: Number(restaurantId),
                  vehicleType: event.target.value,
                }));
              }}
              data-track="ui.runner-independent.vehicle"
            >
              <option value="">{t('food.runner.independentVehicleNone')}</option>
              {INDEPENDENT_VEHICLE_KEYS.map((vehicle) => (
                <option key={vehicle} value={vehicle}>
                  {t(`food.runner.independentVehicle_${vehicle}`)}
                </option>
              ))}
            </select>
          </label>
          {independent.profile?.appeal_status === 'open' ? (
            <p className="fd-card-meta">{t('food.runner.independentAppealOpen')}</p>
          ) : (
            <button
              type="button" className="fd-btn-secondary fd-btn-sm fd-runner-touch"
              disabled={busy}
              onClick={() => {
                const appealText = window.prompt(t('food.runner.independentAppealPrompt'));
                if (!appealText) return;
                act(() => api.post('/runner/independent/me/appeal', {
                  restaurantId: Number(restaurantId), appealText,
                }));
              }}
              data-track="ui.runner-independent.appeal"
            >
              {t('food.runner.independentAppeal')}
            </button>
          )}
        </>
      )}
      {canManage && storeTier && (
        <>
          <div className="fd-card-meta">
            {storeTier.settings?.independent_offers_enabled
              ? t('food.runner.independentStoreOptedIn')
              : t('food.runner.independentStoreNotOptedIn')}
          </div>
          <button
            type="button" className="fd-btn-secondary fd-btn-sm fd-runner-touch"
            disabled={busy}
            onClick={() => act(() => api.patch(
              `/runner/independent/stores/${restaurantId}/settings`,
              {
                independentOffersEnabled: !storeTier.settings?.independent_offers_enabled,
                maxCashCents: storeTier.settings?.max_cash_cents ?? undefined,
              }
            ))}
            data-track="ui.runner-independent.store-opt-in"
          >
            {storeTier.settings?.independent_offers_enabled
              ? t('food.runner.independentStoreOptOut')
              : t('food.runner.independentStoreOptIn')}
          </button>
          <div>
            <input
              type="email"
              value={inviteEmail}
              onChange={(event) => setInviteEmail(event.target.value)}
              placeholder={t('food.runner.independentInviteEmail')}
              aria-label={t('food.runner.independentInviteEmail')}
            />
            <button
              type="button" className="fd-btn fd-btn-sm fd-runner-touch"
              disabled={busy || !inviteEmail.trim()}
              onClick={() => act(async () => {
                await api.post(`/runner/independent/stores/${restaurantId}/invite`, {
                  email: inviteEmail.trim(),
                });
                setInviteEmail('');
                toast.success(t('food.runner.independentInvited'));
              })}
              data-track="ui.runner-independent.invite"
            >
              {t('food.runner.independentInvite')}
            </button>
          </div>
          <div>
            <input
              type="number" min="1" step="1" value={bondAmount}
              onChange={(event) => setBondAmount(event.target.value)}
              placeholder={t('food.runner.bondAmountMinor')}
              aria-label={t('food.runner.bondAmountMinor')}
            />
            <input
              type="text" value={bondReference}
              onChange={(event) => setBondReference(event.target.value)}
              placeholder={t('food.runner.bondReference')}
              aria-label={t('food.runner.bondReference')}
            />
          </div>
          {(storeTier.members || []).map((member) => (
            <div key={member.user_id} className="fd-card-meta">
              {member.email}
              {' · '}{member.store_status}
              {' · '}{member.identity_verified
                ? t('food.runner.independentIdentityVerified')
                : t('food.runner.independentBlocker_identity_unverified')}
              {' · '}{member.vehicle_verified
                ? t('food.runner.independentVehicleVerified')
                : t('food.runner.independentBlocker_vehicle_unverified')}
              {' · '}{member.bond_currency
                ? t('food.runner.bondSummary', {
                  currency: member.bond_currency,
                  available: bondMoney(member.bond_available_cents, member.bond_currency),
                  reserved: bondMoney(member.bond_reserved_cents, member.bond_currency),
                  free: bondMoney(member.bond_free_cents, member.bond_currency),
                })
                : t('food.runner.bondNone')}
              <button
                type="button" className="fd-btn-secondary fd-btn-sm"
                disabled={busy || !bondAmount || !bondReference.trim()}
                onClick={() => act(async () => {
                  await api.post(
                    `/runner/independent/stores/${restaurantId}/members/${member.user_id}/bond-movements`,
                    {
                      direction: 'deposit',
                      amountCents: Number(bondAmount),
                      currencyCode: member.bond_currency || storeTier.settings?.currency_code || independent?.currency_code || undefined,
                      reference: bondReference.trim(),
                      idempotencyKey: idempotencyKey(),
                    }
                  );
                  toast.success(t('food.runner.bondRecorded'));
                })}
                data-track="ui.runner-independent.bond-deposit"
              >
                {t('food.runner.bondDeposit')}
              </button>
              <button
                type="button" className="fd-btn-secondary fd-btn-sm"
                disabled={busy || !bondAmount || !bondReference.trim() || !member.bond_currency}
                onClick={() => act(async () => {
                  await api.post(
                    `/runner/independent/stores/${restaurantId}/members/${member.user_id}/bond-movements`,
                    {
                      direction: 'withdraw',
                      amountCents: Number(bondAmount),
                      currencyCode: member.bond_currency,
                      reference: bondReference.trim(),
                      idempotencyKey: idempotencyKey(),
                    }
                  );
                  toast.success(t('food.runner.bondRecorded'));
                })}
                data-track="ui.runner-independent.bond-withdraw"
              >
                {t('food.runner.bondWithdraw')}
              </button>
              {member.vehicle_type && !member.vehicle_verified && (
                <button
                  type="button" className="fd-btn-secondary fd-btn-sm"
                  disabled={busy}
                  onClick={() => act(() => api.patch(
                    `/runner/independent/stores/${restaurantId}/members/${member.user_id}`,
                    { vehicleVerified: true }
                  ))}
                  data-track="ui.runner-independent.verify-vehicle"
                >
                  {t('food.runner.independentVerifyVehicle')}
                </button>
              )}
            </div>
          ))}
          {storeBond && (
            <div>
              <div className="fd-card-meta"><strong>{t('food.runner.bondTitle')}</strong></div>
              {(storeBond.reservations || [])
                .filter((r) => r.status === 'reserved')
                .map((r) => (
                  <div key={r.id} className="fd-card-meta">
                    {t('food.runner.bondReservation', {
                      task: r.task_id,
                      amount: bondMoney(r.amount_cents - r.slashed_cents, r.currency_code),
                    })}
                    <button
                      type="button" className="fd-btn-secondary fd-btn-sm"
                      disabled={busy}
                      onClick={() => {
                        const amount = window.prompt(t('food.runner.bondSlashAmountPrompt'));
                        if (!amount) return;
                        const reason = window.prompt(t('food.runner.bondSlashReasonPrompt'));
                        if (!reason) return;
                        act(() => api.post(
                          `/runner/independent/stores/${restaurantId}/bond-slash-requests`,
                          {
                            reservationId: r.id,
                            amountCents: Number(amount),
                            reason,
                            idempotencyKey: idempotencyKey(),
                          }
                        ));
                      }}
                      data-track="ui.runner-independent.bond-slash-request"
                    >
                      {t('food.runner.bondSlashRequest')}
                    </button>
                  </div>
                ))}
              {(storeBond.slash_requests || []).map((q) => (
                <div key={q.id} className="fd-card-meta">
                  {t('food.runner.bondSlashLine', {
                    amount: bondMoney(q.amount_cents, q.currency_code),
                    status: t(`food.runner.bondSlashStatus_${q.status}`),
                    reason: q.reason,
                  })}
                  {q.status === 'pending' && (
                    <>
                      <button
                        type="button" className="fd-btn-secondary fd-btn-sm"
                        disabled={busy}
                        onClick={() => act(() => api.post(
                          `/runner/independent/stores/${restaurantId}/bond-slash-requests/${q.id}/decide`,
                          { approve: true }
                        ))}
                        data-track="ui.runner-independent.bond-slash-approve"
                      >
                        {t('food.runner.bondSlashApprove')}
                      </button>
                      <button
                        type="button" className="fd-btn-secondary fd-btn-sm"
                        disabled={busy}
                        onClick={() => act(() => api.post(
                          `/runner/independent/stores/${restaurantId}/bond-slash-requests/${q.id}/decide`,
                          { approve: false }
                        ))}
                        data-track="ui.runner-independent.bond-slash-reject"
                      >
                        {t('food.runner.bondSlashReject')}
                      </button>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
          {renderReconciliation(storeReconciliation)}
          {renderFairness(storeFairness, false)}
        </>
      )}
    </section>
  );
}

export default function RestaurantRunnerPage() {
  const { restaurantId } = useParams();
  const { t, i18n } = useTranslation();

  const [restaurant, setRestaurant] = useState(null);
  const [identityError, setIdentityError] = useState(false);
  const [dashboard, setDashboard] = useState(null);
  const [tasks, setTasks] = useState([]);
  const [offers, setOffers] = useState([]);
  const [offersError, setOffersError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [settlementTick, setSettlementTick] = useState(0);
  const [busyOfferId, setBusyOfferId] = useState(null);
  const [context, setContext] = useState(null);
  const [contextError, setContextError] = useState(false);
  const [dispatch, setDispatch] = useState(null);
  const [dispatchError, setDispatchError] = useState(false);
  const [presenceBusy, setPresenceBusy] = useState(false);
  const [lastDeclinedId, setLastDeclinedId] = useState(null);
  // Phase 3 offline: signed queue state, server conflict surface, and
  // cached-job honesty. The queue is keyed by restaurant + runner so a
  // shared device never mixes two runners' pending custody actions.
  const [offlineState, setOfflineState] = useState(null);
  const [serverConflicts, setServerConflicts] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [usingCache, setUsingCache] = useState(false);
  const offlineRef = useRef(null);
  const userIdRef = useRef(null);
  try {
    if (!userIdRef.current) {
      userIdRef.current = globalThis.localStorage?.getItem(
        `oxsteed.runnerOffline.lastUser.${restaurantId}`
      ) || null;
    }
  } catch { /* private mode */ }

  const persistOffline = useCallback((next) => {
    offlineRef.current = next;
    setOfflineState(next);
    if (userIdRef.current) {
      saveOfflineState({ restaurantId, userId: userIdRef.current }, next);
    }
    return next;
  }, [restaurantId]);

  const queueAction = useCallback(async (task, action, payload) => {
    const current = offlineRef.current
      || loadOfflineState({ restaurantId, userId: userIdRef.current });
    const expected = pendingStatusFor(current, task.id) || task.status;
    const { state } = await queueOfflineEvent(current, {
      restaurantId,
      taskId: task.id,
      action,
      payload: { ...payload, expected_status: expected },
    });
    persistOffline(state);
    toast.success(t('food.runner.offlineQueuedToast'));
  }, [restaurantId, persistOffline, t]);

  const settledRef = useRef(false);
  const POLL_MS = 8000;

  // Dashboard and offers load independently: an offers failure shows an
  // offers error with retry while tasks keep rendering, and a dashboard
  // failure keeps the last-good tasks/KPIs and raises the offline banner
  // (the loader rejects so the poller backs off instead of hammering a
  // failing endpoint every 8s).
  const loadData = useCallback(async () => {
    try {
      const [dashResult, offersResult, contextResult, dispatchResult, conflictsResult] = await Promise.allSettled([
        api.get(`/restaurants/${restaurantId}/runner/dashboard`),
        api.get(`/restaurants/${restaurantId}/runner/offers`),
        api.get(`/restaurants/${restaurantId}/runner/context`),
        api.get(`/restaurants/${restaurantId}/runner/dispatch`),
        api.get(`/restaurants/${restaurantId}/runner/offline/conflicts`),
      ]);
      if (conflictsResult.status === 'fulfilled') {
        setServerConflicts(conflictsResult.value.data?.conflicts || []);
      }
      if (contextResult.status === 'fulfilled') {
        setContext(contextResult.value.data || null);
        setContextError(false);
      } else {
        setContextError(true);
      }
      if (dispatchResult.status === 'fulfilled') {
        setDispatch(dispatchResult.value.data || null);
        setDispatchError(false);
      } else if (dispatchResult.reason?.response?.status !== 403) {
        // Non-managers get 403 by design; only managers see a board error.
        setDispatchError(true);
      }
      if (offersResult.status === 'fulfilled') {
        setOffers(offersResult.value.data?.offers || []);
        setOffersError(false);
      } else {
        setOffersError(true);
      }
      if (dashResult.status === 'rejected') {
        // Cached active jobs keep the runner working through a dead
        // zone; the banner names the cache age instead of pretending
        // the list is live.
        const cached = offlineRef.current
          || loadOfflineState({ restaurantId, userId: userIdRef.current });
        if (cached.cached_tasks?.length) {
          offlineRef.current = cached;
          setOfflineState(cached);
          setTasks(cached.cached_tasks);
          setUsingCache(true);
          setLoading(false);
          settledRef.current = true;
          return;
        }
        throw dashResult.reason;
      }
      const dash = dashResult.value.data?.dashboard || dashResult.value.data || {};
      setDashboard(dash);
      setTasks(dash.tasks || dash.active_tasks || []);
      setUsingCache(false);
      setSettlementTick((n) => n + 1);
      const viewerId = dash.viewer?.user_id
        || (contextResult.status === 'fulfilled'
          ? contextResult.value.data?.viewer?.user_id : null);
      if (viewerId) {
        userIdRef.current = viewerId;
        try {
          globalThis.localStorage?.setItem(
            `oxsteed.runnerOffline.lastUser.${restaurantId}`, viewerId
          );
        } catch { /* private mode */ }
        const current = offlineRef.current
          || loadOfflineState({ restaurantId, userId: viewerId });
        persistOffline(cacheActiveTasks(current, dash.tasks || []));
      }
    } finally {
      if (!settledRef.current) {
        settledRef.current = true;
        setLoading(false);
      }
    }
  }, [restaurantId, persistOffline]);

  const { offline: pollOffline, retryNow } = useDisplayPoller(loadData, { intervalMs: POLL_MS });

  const loadIdentity = useCallback(() => {
    getFoodRestaurant(restaurantId)
      .then((r) => { setRestaurant(r?.restaurant || r); setIdentityError(false); })
      .catch(() => setIdentityError(true));
  }, [restaurantId]);
  useEffect(() => { loadIdentity(); }, [loadIdentity]);

  useEffect(() => {
    let cancelled = false;
    const report = (gpsStatus) => {
      if (!cancelled) {
        api.patch(`/restaurants/${restaurantId}/runner/presence`, { gpsStatus })
          .then(({ data }) => {
            if (!cancelled && data?.presence) {
              setContext((prev) => (prev ? { ...prev, presence: data.presence, setup_blockers: data.setup_blockers } : prev));
            }
          })
          .catch(() => { if (!cancelled) setContextError(true); });
      }
    };
    if (!navigator.geolocation) {
      report('unavailable');
    } else if (navigator.permissions?.query) {
      navigator.permissions.query({ name: 'geolocation' })
        .then((status) => report(status.state === 'granted' ? 'granted' : status.state === 'denied' ? 'denied' : 'unknown'))
        .catch(() => report('unknown'));
    }
    return () => { cancelled = true; };
  }, [restaurantId]);

  const syncOffline = useCallback(async () => {
    const current = offlineRef.current;
    if (!current || syncing) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    setSyncing(true);
    try {
      let state = await ensureDevice(current);
      if (!state.device.registered || state.pending.length > 0) {
        const { data } = await api.post(
          `/restaurants/${restaurantId}/runner/offline/devices`,
          {
            deviceId: state.device.device_id,
            publicKeyJwk: state.device.public_jwk,
          }
        );
        state = markDeviceRegistered(state, data?.device);
        persistOffline(state);
      }
      if (state.pending.length === 0) return;
      const { data } = await api.post(
        `/restaurants/${restaurantId}/runner/offline/sync`,
        { deviceId: state.device.device_id, events: state.pending }
      );
      let next = applySyncResults(state, data?.results || [], data?.device);
      for (const result of data?.results || []) {
        if (result.result === 'applied' && result.applied_status === 'Completed') {
          const event = state.pending.find((e) => e.event_id === result.event_id);
          if (event) next = markCachedTerminal(next, event.task_id);
        }
      }
      persistOffline(next);
      if ((data?.results || []).some((r) => r.result === 'applied')) {
        toast.success(t('food.runner.offlineAppliedToast'));
      }
      retryNow();
    } catch (err) {
      // Network failure keeps the queue intact; a revoked device or
      // other server refusal surfaces through the conflict list after
      // the next successful load instead of a generic dead end.
      if (!isNetworkFailure(err)) {
        toast.error(err?.response?.data?.message || t('food.common.loadError'));
      }
    } finally {
      setSyncing(false);
    }
  }, [restaurantId, persistOffline, retryNow, syncing, t]);

  useEffect(() => {
    const onOnline = () => { syncOffline(); };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [syncOffline]);

  useEffect(() => {
    if (offlineState?.pending?.length && !pollOffline) syncOffline();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offlineState?.pending?.length, pollOffline]);

  const acknowledgeConflict = async (conflict) => {
    try {
      await api.post(
        `/restaurants/${restaurantId}/runner/offline/conflicts/${conflict.event_id}/acknowledge`,
        {}
      );
      retryNow();
    } catch {
      toast.error(t('food.common.loadError'));
    }
  };

  const togglePresence = async () => {
    const online = context?.presence?.online !== false;
    setPresenceBusy(true);
    try {
      const { data } = await api.patch(`/restaurants/${restaurantId}/runner/presence`, { online: !online });
      setContext((prev) => (prev ? { ...prev, presence: data.presence, setup_blockers: data.setup_blockers } : prev));
      retryNow();
    } catch {
      toast.error(t('food.common.loadError'));
    } finally {
      setPresenceBusy(false);
    }
  };

  const dispatchTask = async (task, body) => {
    const reason = window.prompt(t('food.runner.dispatchReasonPrompt'));
    if (reason === null) return;
    try {
      await api.patch(`/restaurants/${restaurantId}/runner/tasks/${task.id}/dispatch`, {
        ...body, reason: reason || undefined,
      });
      toast.success(t(body.release ? 'food.runner.unassignedToast' : 'food.runner.assignedToast'));
      retryNow();
    } catch (err) {
      toast.error(err?.response?.data?.message || t('food.common.loadError'));
    }
  };

  const assignExceptionToMe = async (exception) => {
    try {
      await api.patch(`/restaurants/${restaurantId}/runner/tasks/${exception.task_id}/issue-owner`, {});
      retryNow();
    } catch {
      toast.error(t('food.common.loadError'));
    }
  };

  const claimOffer = async (offerId) => {
    setBusyOfferId(offerId);
    try {
      await api.post(`/restaurants/${restaurantId}/runner/tasks/${offerId}/claim`);
      toast.success(t('food.runner.claimed'));
      retryNow();
    } catch {
      toast.error(t('food.common.loadError'));
    } finally {
      setBusyOfferId(null);
    }
  };

  const declineOffer = async (offerId) => {
    const reason = window.prompt(t('food.runner.declineReasonPrompt'));
    if (reason === null) return;
    setBusyOfferId(offerId);
    try {
      await api.post(`/restaurants/${restaurantId}/runner/tasks/${offerId}/decline`, {
        reason: reason || undefined,
      });
      setLastDeclinedId(offerId);
      retryNow();
    } catch {
      toast.error(t('food.common.loadError'));
    } finally {
      setBusyOfferId(null);
    }
  };

  const undoDecline = async () => {
    if (!lastDeclinedId) return;
    try {
      await api.post(`/restaurants/${restaurantId}/runner/tasks/${lastDeclinedId}/decline/undo`);
      toast.success(t('food.runner.declineUndone'));
      setLastDeclinedId(null);
      retryNow();
    } catch {
      toast.error(t('food.common.loadError'));
      setLastDeclinedId(null);
    }
  };

  const dashRestaurant = dashboard?.restaurant || null;
  const restaurantName = dashRestaurant?.name || restaurant?.name || null;
  const defaultCurrency = dashRestaurant?.currency_code || restaurant?.currency_code || null;
  const timeZone = dashRestaurant?.timezone || null;

  const filteredTasks = statusFilter === 'all'
    ? tasks
    : tasks.filter((task) => statusKeyOf(task) === statusFilter);

  const lanes = context?.lanes || null;
  const activeCount = lanes
    ? (lanes.assigned + lanes.at_store + lanes.picked_up + lanes.en_route + lanes.exception)
    : tasks.filter((task) => (
      ['assigned', 'ready', 'picked_up', 'en_route', 'issue'].includes(statusKeyOf(task))
    )).length;
  const now = new Date();
  const deliveredTodayCount = tasks.filter((task) => {
    if (statusKeyOf(task) !== 'completed' || !task.completed_at) return false;
    const completed = new Date(task.completed_at);
    return !Number.isNaN(completed.getTime())
      && completed.getFullYear() === now.getFullYear()
      && completed.getMonth() === now.getMonth()
      && completed.getDate() === now.getDate();
  }).length;
  const issueCount = tasks.filter((task) => statusKeyOf(task) === 'issue').length;

  const presence = context?.presence || { online: false, gps_status: 'unknown' };
  const presenceKnown = Boolean(context?.presence);
  const canManage = Boolean(context?.viewer?.can_manage || dashboard?.viewer?.can_manage);
  const contextCurrency = context?.currency_code || defaultCurrency;
  const contextMoney = (cents) => moneyMinor(cents ?? 0, contextCurrency, i18n.language);
  const gpsLabel = {
    granted: t('food.runner.gpsGranted'),
    denied: t('food.runner.gpsDenied'),
    unavailable: t('food.runner.gpsUnavailable'),
  }[presence.gps_status] || t('food.runner.gpsUnknown');
  const nextTask = context?.next_task || null;

  if (loading) {
    return (
      <PageShell hideNav hideFooter>
        <div className="fd-page fd-empty food-experience food-experience--device fd-runner-experience">{t('food.common.loading')}</div>
      </PageShell>
    );
  }

  return (
    <PageShell hideNav hideFooter>
      <div className={`fd-page fd-runner-mode food-experience food-experience--device fd-runner-experience${offlineState?.text_first ? ' fd-runner-text-first' : ''}`}>
        <div className="fd-hero fd-runner-shell-head">
          <TenantIdentity
            name={restaurantName || restaurant?.display_name}
            logoUrl={restaurant?.logo_url || dashRestaurant?.logo_url}
            workspaceLabel={t('food.runner.title')}
            accentHex={restaurant?.brand_accent_hex}
          />
          <div className="fd-runner-presence">
            <span className={`fd-runner-presence-dot${presence.online ? ' fd-online' : ''}`} aria-hidden="true" />
            <span>{!presenceKnown ? t('workList.unknown') : presence.online ? t('food.runner.online') : t('food.runner.offline')}</span>
            <span className="fd-card-meta">
              {!presenceKnown ? t('workList.unknown') : presence.online ? t('food.runner.visibleToDispatch') : t('food.runner.notVisibleToDispatch')}
              {' · '}{gpsLabel}
            </span>
            <button
              type="button"
              className="fd-btn-secondary fd-btn-sm fd-runner-touch"
              aria-pressed={presence.online}
              disabled={presenceBusy || !presenceKnown}
              onClick={togglePresence} data-track="ui.42d5812ef7.28"
            >
              {presence.online ? t('food.runner.goOffline') : t('food.runner.goOnline')}
            </button>
            <Link className="fd-btn-secondary fd-btn-sm" to="/restaurants/merchant">{t('food.common.back')}</Link>
          </div>
        </div>

        {identityError && !restaurantName && !restaurant?.display_name && (
          <div style={{ marginBottom: '0.75rem' }}>
            <SectionLoadError compact onRetry={loadIdentity} />
          </div>
        )}
        {contextError && (
          <div className="fd-inv-alert" role="alert">
            {t('food.runner.contextLoadError')}{' '}
            <button type="button" className="fd-btn fd-btn-sm" onClick={retryNow} data-track="ui.42d5812ef7.29">{t('food.common.retry')}</button>
          </div>
        )}
        {(context?.setup_blockers || []).map((blocker) => (
          <div key={blocker} className="fd-inv-alert" role="alert">
            {t(`food.runner.setup_${blocker}`)}
          </div>
        ))}
        {lastDeclinedId && (
          <div className="fd-inv-alert" role="status">
            {t('food.runner.declinedOffer')}{' '}
            <button type="button" className="fd-btn fd-btn-sm" onClick={undoDecline} data-track="ui.42d5812ef7.30">
              {t('food.runner.undoDecline')}
            </button>
          </div>
        )}

        {/* Runner home truth: next stop, earnings today, cash to remit. */}
        <div className="fd-runner-home" aria-live="polite">
          <div className="fd-runner-home-card">
            <div className="fd-card-meta">{t('food.runner.nextStop')}</div>
            <strong>
              {nextTask
                ? `#${nextTask.order_reference || nextTask.order_number || nextTask.id} · ${statusLabel(t, nextTask)}`
                : context ? t('food.runner.noNextStop') : t('workList.unknown')}
            </strong>
            {nextTask?.store_name && <div className="fd-card-meta">{nextTask.store_name}</div>}
          </div>
          <div className="fd-runner-home-card">
            <div className="fd-card-meta">{t('food.runner.earningsToday')}</div>
            <strong>{context?.earnings_today_cents != null ? contextMoney(context.earnings_today_cents) : t('workList.unknown')}</strong>
          </div>
          <div className="fd-runner-home-card">
            <div className="fd-card-meta">{t('food.runner.cashOwed')}</div>
            <strong>{context?.cash_owed_cents != null ? contextMoney(context.cash_owed_cents) : t('workList.unknown')}</strong>
          </div>
        </div>


        <IndependentTierSection restaurantId={restaurantId} canManage={canManage} />

        {/* Phase 3 offline: pending queue, conflicts, cached-job and
            text-first truth. Pending is never shown as confirmed. */}
        <section className="fd-runner-offline" aria-label={t('food.runner.offlineQueueTitle')}>
          <div className="fd-runner-offline-head">
            <strong>{t('food.runner.offlineQueueTitle')}</strong>
            <span className="fd-card-meta">
              {t('food.runner.offlinePending', { count: offlineState?.pending?.length || 0 })}
            </span>
            {(offlineState?.pending?.length || 0) > 0 && (
              <button
                type="button" className="fd-btn fd-btn-sm fd-runner-touch"
                disabled={syncing} onClick={syncOffline} data-track="ui.runner-offline.sync"
              >
                {syncing ? t('food.runner.offlineSyncing') : t('food.runner.offlineSyncNow')}
              </button>
            )}
            <button
              type="button" className="fd-btn-secondary fd-btn-sm fd-runner-touch"
              aria-pressed={Boolean(offlineState?.text_first)}
              onClick={() => {
                const current = offlineRef.current
                  || loadOfflineState({ restaurantId, userId: userIdRef.current });
                persistOffline({ ...current, text_first: !current.text_first });
              }} data-track="ui.runner-offline.text-first"
            >
              {t('food.runner.offlineTextFirst')}
            </button>
          </div>
          {(offlineState?.pending?.length || 0) > 0 && (
            <>
              <p className="fd-card-meta">{t('food.runner.offlinePendingNote')}</p>
              <ul className="fd-runner-offline-list">
                {offlineState.pending.map((event) => (
                  <li key={event.event_id}>
                    {t(`food.runner.offlineAction_${event.action}`)}
                    {' · #'}{event.task_id}
                    {' · '}{formatDateTime(event.client_ts, i18n.language, timeZone) || event.client_ts}
                  </li>
                ))}
              </ul>
            </>
          )}
          {usingCache && offlineState?.cached_at && (
            <div className="fd-inv-alert" role="alert">
              {t('food.runner.offlineCachedNote', {
                time: formatDateTime(new Date(offlineState.cached_at).toISOString(), i18n.language, timeZone) || '',
              })}
            </div>
          )}
          {(() => {
            const conflicts = serverConflicts
              || (offlineState?.conflicts || []).map((event) => ({
                event_id: event.event_id, task_id: event.task_id,
                action: event.action, reason: event.reason,
                client_ts: event.client_ts, resolved: false, allowed_actions: [],
              }));
            if (!conflicts.length) return null;
            return (
              <div className="fd-runner-conflicts" role="alert">
                <h3 className="fd-runner-section-title">{t('food.runner.offlineConflictTitle')}</h3>
                <p className="fd-card-meta">{t('food.runner.offlineConflictNote')}</p>
                {conflicts.map((conflict) => (
                  <div key={conflict.event_id} className="fd-runner-card">
                    <div className="fd-card-meta">
                      {t(`food.runner.offlineAction_${conflict.action}`)}
                      {' · #'}{conflict.order_reference || conflict.task_id}
                      {' · '}
                      {t(`food.runner.offlineConflictReason_${
                        ['state_conflict', 'illegal_runner_status_transition',
                          'runner_task_not_assigned', 'runner_proof_required',
                          'order_unpaid', 'device_revoked', 'sequence_gap',
                          'sequence_replay', 'chain_mismatch', 'payload_tampered',
                          'clock_skew', 'late_sync', 'bad_signature',
                        ].includes(conflict.reason) ? conflict.reason : 'generic'
                      }`)}
                      {conflict.resolved ? ` · ${t('food.runner.offlineResolved')}` : ''}
                    </div>
                    {(conflict.allowed_actions || []).some((a) => a.action === 'acknowledge_conflict') && (
                      <div className="fd-runner-actions">
                        <button
                          type="button" className="fd-btn fd-btn-sm fd-runner-touch"
                          onClick={() => acknowledgeConflict(conflict)}
                          data-track="ui.runner-offline.acknowledge"
                        >
                          {t('food.runner.offlineAcknowledge')}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            );
          })()}
        </section>

        {pollOffline && (
          <div className="fd-inv-alert" role="alert">
            {t('food.runner.pollError')} <button type="button" className="fd-btn fd-btn-sm" onClick={retryNow} data-track="ui.42d5812ef7.18">{t('food.common.retry')}</button>
          </div>
        )}

        {/* KPI strip */}
        <div className="fd-inv-kpis">
          <div className={`fd-inv-kpi${activeCount > 0 ? ' fd-inv-kpi--warn' : ''}`}>
            <div className="fd-inv-kpi-val">{activeCount}</div>
            <div className="fd-inv-kpi-label">{t('food.runner.kpi_active')}</div>
          </div>
          <div className="fd-inv-kpi">
            <div className="fd-inv-kpi-val">{deliveredTodayCount}</div>
            <div className="fd-inv-kpi-label">{t('food.runner.kpi_delivered')}</div>
          </div>
          <div className="fd-inv-kpi">
            <div className="fd-inv-kpi-val">{offers.length}</div>
            <div className="fd-inv-kpi-label">{t('food.runner.kpi_offers')}</div>
          </div>
          <div className="fd-inv-kpi">
            <div className="fd-inv-kpi-val">{issueCount}</div>
            <div className="fd-inv-kpi-label">{t('food.runner.kpi_failed')}</div>
          </div>
        </div>

        {/* Open offers. Offer cards show the delivery area only, never a
            full address, until the runner claims the task. */}
        {(offers.length > 0 || offersError) && (
          <div style={{ marginBottom: '1.5rem' }} aria-live="polite">
            <h2 className="fd-runner-section-title">{t('food.runner.newOffers')}</h2>
            {offersError && (
              <div className="fd-empty" role="alert">
                {t('food.runner.offersLoadError')}{' '}
                <button type="button" className="fd-btn fd-btn-sm" onClick={retryNow} data-track="ui.42d5812ef7.22">{t('food.common.retry')}</button>
              </div>
            )}
            {offers.map((offer) => {
              const offerActions = normalizeActions(offer.allowed_actions)
                || [{ action: 'claim' }, { action: 'decline' }];
              const currency = offer.currency_code || defaultCurrency;
              const money = (cents) => moneyMinor(cents, currency, i18n.language);
              const expires = formatDateTime(offer.offer_expires_at, i18n.language, timeZone);
              const eta = formatDateTime(offer.delivery_eta_at, i18n.language, timeZone);
              const promised = formatDateTime(offer.promised_at, i18n.language, timeZone);
              const feeParts = [];
              if (offer.delivery_fee_cents != null) feeParts.push(`${t('food.runner.deliveryFee')}: ${money(offer.delivery_fee_cents)}`);
              if (offer.tip_cents != null) feeParts.push(`${t('food.runner.tip')}: ${money(offer.tip_cents)}`);
              const itemParts = [];
              if (offer.items_summary) itemParts.push(offer.items_summary);
              if (offer.item_count != null) itemParts.push(t('food.runner.itemsCount', { count: offer.item_count }));
              const busy = busyOfferId === offer.id;
              return (
                <div key={offer.id} className="fd-runner-offer">
                  <div className="fd-runner-card-head">
                    <strong>#{offer.order_reference || offer.order_number || offer.id}</strong>
                    {offer.stop_name && <span className="fd-card-meta"> · {offer.stop_name}</span>}
                    {offer.delivery_area && (
                      <span className="fd-card-meta"> · {t('food.runner.deliveryArea')}: {offer.delivery_area}</span>
                    )}
                  </div>
                  {offer.store_name && (
                    <div className="fd-card-meta">{t('food.runner.store')}: {offer.store_name}</div>
                  )}
                  {itemParts.length > 0 && (
                    <div className="fd-card-meta">{itemParts.join(' · ')}</div>
                  )}
                  {(offer.cash_collection_required === true || offer.cash_collection_required === false) && (
                    <div className="fd-card-meta">
                      {offer.cash_collection_required
                        ? `${t('food.runner.cashDue')}: ${money(offer.cash_due_cents ?? 0)}`
                        : t('food.runner.prepaid')}
                    </div>
                  )}
                  {feeParts.length > 0 && (
                    <div className="fd-card-meta">{feeParts.join(' · ')}</div>
                  )}
                  {offer.payout_cents != null && (
                    <div className="fd-card-meta">
                      {t('food.runner.payout')}: {money(offer.payout_cents)}
                      {offer.bond_exposure_cents > 0
                        ? ` · ${t('food.runner.bondExposure')}: ${money(offer.bond_exposure_cents)}`
                        : ''}
                    </div>
                  )}
                  {(expires || eta || promised) && (
                    <div className="fd-card-meta">
                      {[
                        expires ? `${t('food.runner.offerExpires')}: ${expires}` : null,
                        eta ? `${t('food.runner.eta')}: ${eta}` : null,
                        promised ? `${t('food.runner.promised')}: ${promised}` : null,
                      ].filter(Boolean).join(' · ')}
                    </div>
                  )}
                  {offer.fair_rank != null && (
                    <div className="fd-card-meta">
                      {t('food.runner.fairRank', { rank: offer.fair_rank })}
                      {reasonLabels(t, 'fairReason', offer.fair_reasons, FAIR_REASON_KEYS).length > 0
                        ? ` · ${reasonLabels(t, 'fairReason', offer.fair_reasons, FAIR_REASON_KEYS).join(' · ')}`
                        : ''}
                    </div>
                  )}
                  <EtaAssessmentLine assessment={offer.eta_assessment} />
                  <div className="fd-runner-offer-actions">
                    {hasAction(offerActions, 'claim') && (
                      <button className="fd-btn fd-btn-sm" disabled={busy} onClick={() => claimOffer(offer.id)} data-track="ui.42d5812ef7.14">{t('food.runner.claim')}</button>
                    )}
                    {hasAction(offerActions, 'decline') && (
                      <button className="fd-btn-secondary fd-btn-sm" disabled={busy} onClick={() => declineOffer(offer.id)} data-track="ui.42d5812ef7.15">{t('food.runner.decline')}</button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Status filter */}
        <div className="fd-inv-tabs" style={{ marginBottom: '1rem' }}>
          <button className={`fd-inv-tab${statusFilter === 'all' ? ' fd-active' : ''}`} aria-pressed={statusFilter === 'all'} onClick={() => setStatusFilter('all')} data-track="ui.42d5812ef7.16">
            {t('food.runner.filterAll')}
          </button>
          {STATUS_KEYS.map((key) => (
            <button key={key} className={`fd-inv-tab${statusFilter === key ? ' fd-active' : ''}`} aria-pressed={statusFilter === key} onClick={() => setStatusFilter(key)} data-track="ui.42d5812ef7.17">
              {t(`food.runner.status_${key}`)}
            </button>
          ))}
        </div>

        {/* Task list */}
        <div className="fd-runner-list">
          {filteredTasks.length === 0 && dashboard === null && pollOffline
            ? <div className="fd-empty" role="alert">{t('food.common.loadError')}</div>
            : filteredTasks.length === 0 && (
              <div className="fd-empty">
                {statusFilter !== 'all'
                  ? t('food.runner.noTasks')
                  : (presence.online ? t('food.runner.emptyOnline') : t('food.runner.emptyOffline'))}
              </div>
            )}
          {filteredTasks.map((task) => (
            <TaskCard
              key={task.id}
              task={task}
              restaurantId={restaurantId}
              onRefresh={retryNow}
              defaultCurrency={defaultCurrency}
              timeZone={timeZone}
              roster={dispatch?.roster || []}
              onDispatch={dispatchTask}
              pendingStatus={offlineState ? pendingStatusFor(offlineState, task.id) : null}
              pendingCount={offlineState ? pendingCountFor(offlineState, task.id) : 0}
              onQueue={queueAction}
            />
          ))}
        </div>

        {canManage && (
          <section className="fd-runner-dispatch" aria-label={t('food.runner.dispatchBoard')}>
            <h2 className="fd-runner-section-title">{t('food.runner.dispatchBoard')}</h2>
            {dispatchError && (
              <div className="fd-empty" role="alert">
                {t('food.runner.dispatchLoadError')}{' '}
                <button type="button" className="fd-btn fd-btn-sm" onClick={retryNow} data-track="ui.42d5812ef7.31">{t('food.common.retry')}</button>
              </div>
            )}
            {dispatch && (
              <>
                <div className="fd-runner-lanes">
                  {Object.entries(dispatch.lanes || {}).map(([lane, count]) => (
                    <span key={lane} className="fd-tag">
                      {t(`food.runner.lane_${lane}`)}: {count}
                    </span>
                  ))}
                </div>
                {dispatch.optimization && (
                  <>
                    <h3 className="fd-runner-section-title">{t('food.runner.optimizationTitle')}</h3>
                    <div className="fd-card-meta">
                      {dispatch.optimization.enabled === false
                        ? t('food.runner.optimizationDisabled')
                        : t('food.runner.optimizationAdvisory')}
                    </div>
                    {dispatch.optimization.enabled !== false
                      && (dispatch.optimization.batch_suggestions || []).length === 0
                      && (dispatch.optimization.dispatch_suggestions || []).length === 0 && (
                      <div className="fd-empty">{t('food.runner.optimizationNoSuggestions')}</div>
                    )}
                    {(dispatch.optimization.batch_suggestions || []).map((batch) => (
                      <div key={(batch.task_ids || []).join('-')} className="fd-runner-card">
                        <div className="fd-runner-card-head">
                          <strong>{t('food.runner.batchSuggestion')}</strong>
                          <span className="fd-card-meta">
                            {t('food.runner.batchTasks', { count: (batch.task_ids || []).length })}
                            {batch.delivery_area ? ` · ${batch.delivery_area}` : ''}
                            {batch.item_count != null
                              ? ` · ${t('food.runner.itemsCount', { count: batch.item_count })}` : ''}
                          </span>
                        </div>
                        <div className="fd-card-meta">
                          {(batch.task_ids || []).map((id) => `#${id}`).join(' · ')}
                          {reasonLabels(t, 'batchReason', batch.reasons, BATCH_REASON_KEYS).length > 0
                            ? ` · ${reasonLabels(t, 'batchReason', batch.reasons, BATCH_REASON_KEYS).join(' · ')}`
                            : ''}
                        </div>
                        {batch.cash_collection_required && (
                          <div className="fd-card-meta">{t('food.runner.batchCash')}</div>
                        )}
                        <div className="fd-card-meta">{t('food.runner.batchConsent')}</div>
                      </div>
                    ))}
                    {(dispatch.optimization.dispatch_suggestions || []).map((suggestion) => (
                      <div key={suggestion.task_id} className="fd-runner-roster-row">
                        <strong>{t('food.runner.dispatchSuggestion')}</strong>
                        <span className="fd-card-meta">
                          {t('food.runner.suggestedForTask', { taskId: suggestion.task_id })}
                          {': '}{suggestion.suggested_display_name || suggestion.suggested_user_id}
                          {reasonLabels(t, 'dispatchReason', suggestion.reasons, DISPATCH_REASON_KEYS).length > 0
                            ? ` · ${reasonLabels(t, 'dispatchReason', suggestion.reasons, DISPATCH_REASON_KEYS).join(' · ')}`
                            : ''}
                        </span>
                      </div>
                    ))}
                  </>
                )}
                <h3 className="fd-runner-section-title">{t('food.runner.exceptions')}</h3>
                {(dispatch.exceptions || []).length === 0 && (
                  <div className="fd-empty">{t('food.runner.noExceptions')}</div>
                )}
                {(dispatch.exceptions || []).map((exception) => (
                  <div key={exception.task_id} className="fd-runner-card">
                    <div className="fd-runner-card-head">
                      <strong>#{exception.task_id}</strong>
                      <span className="fd-card-meta">
                        {t(`food.runner.issueType_${exception.issue_type || 'other'}`)}
                        {' · '}{t('food.runner.exceptionOwner')}: {exception.owner_name || t('food.runner.unowned')}
                      </span>
                    </div>
                    {exception.note && <div className="fd-card-meta">{exception.note}</div>}
                    <div className="fd-runner-actions">
                      <button
                        type="button"
                        className="fd-btn fd-btn-sm fd-runner-touch"
                        onClick={() => assignExceptionToMe(exception)} data-track="ui.42d5812ef7.32"
                      >
                        {t('food.runner.assignToMe')}
                      </button>
                    </div>
                  </div>
                ))}
                <h3 className="fd-runner-section-title">{t('food.runner.roster')}</h3>
                <div className="fd-runner-roster">
                  {(dispatch.roster || []).map((person) => (
                    <div key={person.user_id} className="fd-runner-roster-row">
                      <span className={`fd-runner-presence-dot${person.presence?.online ? ' fd-online' : ''}`} aria-hidden="true" />
                      <strong>{person.display_name || person.user_id}</strong>
                      <span className="fd-card-meta">
                        {person.tier === 'independent' ? `${t('food.runner.rosterIndependent')} · ` : ''}
                        {person.presence?.online ? t('food.runner.online') : t('food.runner.offline')}
                        {' · '}{t('food.runner.activeCustody')}: {person.active_custody}
                        {' · '}{t('food.runner.cashOutstanding')}: {contextMoney(person.cash_outstanding_cents)}
                        {person.tier === 'independent' && person.bond_currency
                          ? ` · ${t('food.runner.rosterBondFree', { amount: moneyMinor(person.bond_free_cents ?? 0, person.bond_currency, i18n.language) })}`
                          : ''}
                        {person.tier === 'independent' && (person.independent_blockers || []).length > 0
                          ? ` · ${person.independent_blockers.map((b) => t(`food.runner.independentBlocker_${b}`)).join(' ')}`
                          : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>
        )}

        {/* Settlements (F05): approve / mark-paid / remittance UI for the
            settlement endpoints that were previously API-only. */}
        <SettlementsSection
          restaurantId={restaurantId}
          refreshSignal={settlementTick}
          defaultCurrency={defaultCurrency}
        />
        <LedgerSection restaurantId={restaurantId} refreshSignal={settlementTick} />
        <PoweredByOxSteed className="fd-device-credit" />
      </div>
    </PageShell>
  );
}
