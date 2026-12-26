// Portal Phase 1 shift ledger (D-2385..D-2388): the employee's own
// append-only shift record inside the tenant-branded portal shell.
// Server truth only: events come from GET shift-ledger/mine scoped to
// the picked store; a failed load shows error + retry, never an empty
// history. Disputing a record opens a manager-reviewed dispute; it
// never edits the record or moves pay by itself.
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import { formatInTimeZone } from './RestaurantEmployeePortalShared';
import { Clock3, ClipboardList } from 'lucide-react';
import './RestaurantScheduleExperience.css';

const EVENT_TYPES = [
  'shift_published', 'clock_in', 'clock_out', 'break_start', 'break_end',
  'attestation', 'correction_requested', 'correction_approved',
  'correction_rejected', 'manager_edit', 'void', 'dispute_opened',
  'dispute_resolved',
];
const CATEGORIES = ['wrong_time', 'missing_punch', 'break', 'schedule', 'other'];
const PAGE_SIZE = 10;

export default function RestaurantShiftLedgerPanel({ restaurant }) {
  const { t, i18n } = useTranslation();
  const businessId = restaurant?.business_id;
  const locationId = restaurant?.selected_location_id ?? null;
  const timeZone = restaurant?.timezone || null;
  const [events, setEvents] = useState([]);
  const [nextBeforeId, setNextBeforeId] = useState(null);
  const [disputes, setDisputes] = useState([]);
  const [disputesError, setDisputesError] = useState(false);
  const [state, setState] = useState('loading');
  const [showAll, setShowAll] = useState(false);
  const [disputeFor, setDisputeFor] = useState(null);
  const [category, setCategory] = useState('wrong_time');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const load = useCallback(async () => {
    if (!businessId) return;
    setState('loading');
    const params = locationId ? { location_id: locationId } : {};
    const [ledgerResult, disputeResult] = await Promise.allSettled([
      api.get(`/businesses/${businessId}/staff/shift-ledger/mine`, { params }),
      api.get(`/businesses/${businessId}/staff/shift-ledger-disputes`),
    ]);
    if (ledgerResult.status !== 'fulfilled') {
      setState('error');
      return;
    }
    setEvents(Array.isArray(ledgerResult.value.data?.events)
      ? ledgerResult.value.data.events : []);
    setNextBeforeId(ledgerResult.value.data?.next_before_id ?? null);
    setDisputesError(disputeResult.status !== 'fulfilled');
    if (disputeResult.status === 'fulfilled') setDisputes(Array.isArray(disputeResult.value.data?.disputes) ? disputeResult.value.data.disputes : []);
    setState('ready');
  }, [businessId, locationId]);

  useEffect(() => { load(); }, [load]);

  const loadMore = async () => {
    if (!nextBeforeId || busy) return;
    setBusy(true);
    try {
      const params = { before_id: nextBeforeId };
      if (locationId) params.location_id = locationId;
      const res = await api.get(`/businesses/${businessId}/staff/shift-ledger/mine`, { params });
      const more = Array.isArray(res.data?.events) ? res.data.events : [];
      setEvents((prev) => [...prev, ...more]);
      setNextBeforeId(res.data?.next_before_id ?? null);
      setShowAll(true);
    } catch {
      setFormError(true);
    } finally {
      setBusy(false);
    }
  };

  const submitDispute = async (eventId) => {
    if (busy || disputesError || !reason.trim()) {
      setFormError(true);
      return;
    }
    setBusy(true);
    setFormError(false);
    try {
      await api.post(
        `/businesses/${businessId}/staff/shift-ledger/${eventId}/disputes`,
        { category, reason: reason.trim() }
      );
      setDisputeFor(null);
      setReason('');
      setSubmitted(true);
      await load();
    } catch {
      setFormError(true);
    } finally {
      setBusy(false);
    }
  };

  const fmt = (value) => formatInTimeZone(value, i18n.language, timeZone, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
  const visible = showAll ? events : events.slice(0, PAGE_SIZE);
  const openDisputeEventIds = new Set(
    disputes.filter((d) => d.status === 'open').map((d) => d.ledger_event_id)
  );

  return (
    <section className="ep-section ep-ledger ep-scheduling" aria-label={t('food.employeePortal.ledger.title')}>
      <h2 className="ep-ledger-heading"><ClipboardList size={22} aria-hidden="true"/>{t('food.employeePortal.ledger.title')}</h2>
      <p className="ep-note">{t('food.employeePortal.ledger.note')}</p>
      {state === 'loading' && (
        <p className="ep-empty" role="status">{t('food.common.loading')}</p>
      )}
      {state === 'error' && (
        <p className="ep-empty" role="alert">
          {t('food.employeePortal.ledger.loadError')}{' '}
          <button type="button" className="fd-btn fd-btn-sm fd-btn-secondary" onClick={load}>
            {t('food.common.retry')}
          </button>
        </p>
      )}
      {state === 'ready' && events.length === 0 && (
        <p className="ep-empty">{t('food.employeePortal.ledger.empty')}</p>
      )}
      {state === 'ready' && disputesError && <div className="ep-empty" role="alert">{t('food.employeePortal.scheduleRedesign.disputesLoadError')} <button type="button" className="fd-btn fd-btn-secondary" onClick={load}>{t('food.common.retry')}</button></div>}
      {submitted && (
        <p className="ep-note" role="status">{t('food.employeePortal.ledger.disputeSubmitted')}</p>
      )}
      {formError && (
        <p className="ep-empty" role="alert">{t('food.employeePortal.ledger.actionError')}</p>
      )}
      {state === 'ready' && events.length > 0 && (
        <>
          <ul className="ep-list">
            {visible.map((event) => (
              <li key={event.id} className="ep-list-row">
                <span className="ep-ledger-detail">
                  <strong><Clock3 size={16} aria-hidden="true"/>
                    {t(`food.employeePortal.ledger.events.${EVENT_TYPES.includes(event.event_type) ? event.event_type : 'generic'}`)}
                  </strong>
                  {' · '}
                  <bdi dir="ltr">{fmt(event.occurred_at)}</bdi>
                  {event.actor_role === 'manager' && event.actor_name ? (
                    <span className="ep-note">
                      {' · '}{t('food.employeePortal.ledger.byManager', { name: event.actor_name })}
                    </span>
                  ) : null}
                  {event.actor_role === 'system' ? (
                    <span className="ep-note">
                      {' · '}{t('food.employeePortal.ledger.bySystem')}
                    </span>
                  ) : null}
                  {event.source === 'offline_sync' ? (
                    <span className="ep-note">
                      {' · '}{t('food.employeePortal.ledger.offlineSynced')}
                    </span>
                  ) : null}
                </span>
                {openDisputeEventIds.has(event.id) ? (
                  <span className="ep-note">{t('food.employeePortal.ledger.disputeOpen')}</span>
                ) : disputeFor === event.id ? null : (
                  <button
                    type="button"
                    className="fd-btn fd-btn-sm fd-btn-secondary"
                    disabled={disputesError}
                    onClick={() => { setDisputeFor(event.id); setSubmitted(false); }}
                  >
                    {t('food.employeePortal.ledger.disputeButton')}
                  </button>
                )}
                {disputeFor === event.id && (
                  <span className="ep-ledger-dispute-form">
                    <label className="ep-field">
                      <span>{t('food.employeePortal.ledger.categoryLabel')}</span>
                      <select value={category} onChange={(e) => setCategory(e.target.value)}>
                        {CATEGORIES.map((value) => (
                          <option key={value} value={value}>
                            {t(`food.employeePortal.ledger.categories.${value}`)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="ep-field">
                      <span>{t('food.employeePortal.ledger.reasonLabel')}</span>
                      <input
                        type="text"
                        value={reason}
                        maxLength={1000}
                        onChange={(e) => setReason(e.target.value)}
                      />
                    </label>
                    <button
                      type="button"
                      className="fd-btn fd-btn-sm"
                      disabled={busy || disputesError || !reason.trim()}
                      onClick={() => submitDispute(event.id)}
                    >
                      {t('food.employeePortal.ledger.submitDispute')}
                    </button>
                    <button
                      type="button"
                      className="fd-btn fd-btn-sm fd-btn-secondary"
                      disabled={busy}
                      onClick={() => setDisputeFor(null)}
                    >
                      {t('food.common.cancel')}
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
          {(events.length > PAGE_SIZE || nextBeforeId) && (
            <div>
              {!showAll ? (
                <button
                  type="button"
                  className="fd-btn fd-btn-sm fd-btn-secondary"
                  onClick={() => setShowAll(true)}
                >
                  {t('food.employeePortal.shared.showAll', { count: events.length })}
                </button>
              ) : nextBeforeId ? (
                <button
                  type="button"
                  className="fd-btn fd-btn-sm fd-btn-secondary"
                  disabled={busy}
                  onClick={loadMore}
                >
                  {t('food.employeePortal.ledger.loadOlder')}
                </button>
              ) : null}
            </div>
          )}
        </>
      )}
      {state === 'ready' && !disputesError && disputes.length > 0 && (
        <>
          <h3>{t('food.employeePortal.ledger.myDisputes')}</h3>
          <ul className="ep-list">
            {disputes.map((dispute) => (
              <li key={dispute.id} className="ep-list-row">
                <span>
                  <strong>{t(`food.employeePortal.ledger.categories.${CATEGORIES.includes(dispute.category) ? dispute.category : 'other'}`)}</strong>
                  {' · '}{dispute.reason}
                  {' · '}<span className="food-workforce-status" data-tone={dispute.status==='resolved'?'ok':dispute.status==='rejected'?'error':'warn'}>{t(`food.employeePortal.ledger.disputeStatus.${['open', 'resolved', 'rejected'].includes(dispute.status) ? dispute.status : 'open'}`)}</span>
                  {dispute.resolution_note ? (
                    <span className="ep-note"> · {dispute.resolution_note}</span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
