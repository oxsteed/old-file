import { useCallback, useEffect, useRef, useState } from 'react';
import useLiveRefresh from '../hooks/useLiveRefresh';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import { useAuth } from '../context/AuthContext';
import { canAccessOperationsWorkspace } from '../utils/logisticsWorkspaces';
import {
  assignInternalDelivery, listDeliveryDrivers, listDeliveryVehicles, listInternalDeliveryQueue,
  releaseDeliveryToMarketplace, transferInternalDelivery, getInternalDelivery, getInternalDeliveryHandoffs, listInternalDriverHandoffs,
  createDeliveryVehicle, saveDeliveryDriver,
  reviewDeliveryReschedule, reviewDeliveryReturn, resolveDeliveryIssue,
  refundDeliveryPayment, uploadDeliveryProof, deliveryDate, deliveryUnit, deliveryError, deliveryMoney,
  listInternalExceptions, listInternalDisputes, resolveInternalDispute,
  listInternalDriverDocuments, verifyInternalDriverDocument,
  listInternalDriverPayouts, adjustInternalDriverPayout,
  listDeviceStrands, reconcileDeviceStrand,
} from '../api/delivery';
import '../styles/DeliveryPage.css';
import '../styles/LogisticsExperience.css';
import '../styles/DeliveryOperatorExperience.css';

const HANDLING = ['stairs', 'loadingHelp', 'dolly', 'liftgate', 'parkingRequired', 'temperatureControl'];
const emptyResource = () => ({
  userId: '', label: '', vehicleType: 'van', maxPayloadLbs: '', cargoLengthIn: '', cargoWidthIn: '',
  cargoHeightIn: '', maxPieces: '1', fragileSupported: false, perishableSupported: false,
  insuranceAcknowledged: false, insuranceExpiresAt: '', availableFrom: '', availableUntil: '',
  states: '', equipment: {},
});
const localInput = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

function ResourceForm({ kind, drivers, busy, run, t }) {
  const [form, setForm] = useState(emptyResource);
  const driver = kind === 'driver';
  const set = (key, value) => setForm((previous) => ({ ...previous, [key]: value }));
  const edit = (id) => {
    const item = drivers.find((entry) => String(entry.user_id) === id);
    if (!item) { setForm(emptyResource()); return; }
    setForm({
      userId: item.user_id, label: '', vehicleType: item.vehicle_type || 'van',
      maxPayloadLbs: item.max_payload_lbs || '', cargoLengthIn: item.cargo_length_in || '',
      cargoWidthIn: item.cargo_width_in || '', cargoHeightIn: item.cargo_height_in || '',
      maxPieces: item.max_pieces || 1, fragileSupported: item.fragile_supported === true,
      perishableSupported: item.perishable_supported === true, insuranceAcknowledged: item.insurance_acknowledged === true,
      insuranceExpiresAt: localInput(item.insurance_expires_at), availableFrom: localInput(item.available_from),
      availableUntil: localInput(item.available_until), states: (item.service_area?.states || []).join(', '), equipment: item.equipment || {},
    });
  };
  const submit = (event) => {
    event.preventDefault();
    const payload = {
      ...(driver ? { userId: form.userId } : { label: form.label }), vehicleType: form.vehicleType,
      maxPayloadLbs: Number(form.maxPayloadLbs), cargoLengthIn: Number(form.cargoLengthIn),
      cargoWidthIn: Number(form.cargoWidthIn), cargoHeightIn: Number(form.cargoHeightIn),
      maxPieces: Number(form.maxPieces), fragileSupported: form.fragileSupported,
      perishableSupported: form.perishableSupported, insuranceAcknowledged: form.insuranceAcknowledged,
      insuranceExpiresAt: form.insuranceExpiresAt ? new Date(form.insuranceExpiresAt).toISOString() : null,
      availableFrom: form.availableFrom ? new Date(form.availableFrom).toISOString() : null,
      availableUntil: form.availableUntil ? new Date(form.availableUntil).toISOString() : null,
      serviceArea: form.states.trim() ? { states: form.states.split(',').map((value) => value.trim().toUpperCase()).filter(Boolean) } : {},
      equipment: form.equipment,
    };
    run(async () => {
      const saved = await (driver ? saveDeliveryDriver(payload) : createDeliveryVehicle(payload));
      setForm(emptyResource());
      return saved;
    });
  };
  return <form onSubmit={submit} data-track="ui.49bdb74b31.1"><fieldset className="delivery-form-fields" disabled={busy}>
    <h3>{t(driver ? 'delivery.ui.saveDriver' : 'delivery.ui.addVehicle')}</h3>
    {driver && <label className="delivery-field">{t('delivery.ui.editDriver')}<select className="delivery-input" onChange={(event) => edit(event.target.value)} value={drivers.some((item) => String(item.user_id) === String(form.userId)) ? form.userId : ''}>
      <option value="">{t('delivery.ui.newDriver')}</option>{drivers.map((item) => <option key={item.user_id} value={item.user_id}>{[item.first_name, item.last_name].filter(Boolean).join(' ') || item.email || item.user_id}{item.approved === true ? '' : ` · ${t('delivery.ui.driverAwaitingApproval')}`}</option>)}
    </select></label>}
    <label className="delivery-field">{t(driver ? 'delivery.ui.userId' : 'delivery.ui.vehicleLabel')}<input className="delivery-input" value={driver ? form.userId : form.label} onChange={(event) => set(driver ? 'userId' : 'label', event.target.value)} required maxLength={120} /></label>
    <label className="delivery-field">{t('delivery.ui.vehicleType')}<select className="delivery-input" value={form.vehicleType} onChange={(event) => set('vehicleType', event.target.value)}>{['car', 'van', 'pickup', 'box_truck', 'cargo_bike'].map((type) => <option key={type} value={type}>{t(`delivery.ui.vehicleTypes.${type}`)}</option>)}</select></label>
    <div className="delivery-options-grid">{['maxPayloadLbs', 'cargoLengthIn', 'cargoWidthIn', 'cargoHeightIn', 'maxPieces'].map((key) => <label className="delivery-field" key={key}>{t(`delivery.ui.${key}`)}<input className="delivery-input" type="number" required min={key === 'maxPieces' ? '1' : '0.1'} step={key === 'maxPieces' ? '1' : '0.1'} value={form[key]} onChange={(event) => set(key, event.target.value)} /></label>)}</div>
    <label className="delivery-field">{t('delivery.ui.serviceStates')}<input className="delivery-input" value={form.states} onChange={(event) => set('states', event.target.value)} placeholder="NY, NJ" /></label>
    <div className="delivery-stop-grid">{['insuranceExpiresAt', 'availableFrom', 'availableUntil'].map((key) => <label className="delivery-field" key={key}>{t(`delivery.ui.${key}`)}<input className="delivery-input" type="datetime-local" value={form[key]} min={key === 'availableUntil' ? form.availableFrom || undefined : undefined} onChange={(event) => set(key, event.target.value)} /></label>)}</div>
    <div className="delivery-checkbox-row">{['fragileSupported', 'perishableSupported', 'insuranceAcknowledged'].map((key) => <label key={key}><input type="checkbox" checked={form[key]} onChange={(event) => set(key, event.target.checked)} data-track="ui.49bdb74b31.2" /> {t(`delivery.ui.${key}`)}</label>)}</div>
    <fieldset className="delivery-fieldset"><legend>{t('delivery.operations.handling')}</legend><div className="delivery-checkbox-row">{HANDLING.map((key) => <label key={key}><input type="checkbox" checked={form.equipment[key] === true} onChange={(event) => set('equipment', { ...form.equipment, [key]: event.target.checked })} data-track="ui.49bdb74b31.3" /> {t(`delivery.operations.${key}`)}</label>)}</div></fieldset>
    <button className="delivery-button delivery-button--primary" data-track="ui.49bdb74b31.4">{t(driver ? 'delivery.ui.saveDriver' : 'delivery.ui.addVehicle')}</button>
  </fieldset></form>;
}

function JobReview({ detail, handoffs, busy, run, t, language }) {
  const [resolution, setResolution] = useState({});
  const [refund, setRefund] = useState({});
  const label = (group, value) => t(`delivery.${group}.${value}`, { defaultValue: t('delivery.ui.unknown') });
  const date = (value) => deliveryDate(value, language);
  const requests = detail.rescheduleRequests;
  const returns = detail.returns;
  const issues = detail.issues;
  const decisions = (item, allowed, callback) => <div className="delivery-dispatch-actions">{allowed.map((decision) => <button key={decision} className="delivery-button delivery-button--secondary" disabled={busy} onClick={() => run(() => callback(item.id, decision))} data-track="ui.49bdb74b31.5">{t(`delivery.ui.decisions.${decision}`)}</button>)}</div>;
  return <section className="delivery-panel delivery-review"><h2>{detail.job.reference} · {t('delivery.ui.review')}</h2>
    <p>{detail.job.origin_address} → {detail.job.destination_address}</p>
    {Array.isArray(detail.stops) && <section aria-label={t('delivery.driver.stopsTitle')}><h3>{t('delivery.driver.stopsTitle')}</h3><ol>{detail.stops.map(stop=><li key={stop.id}>{t(`delivery.driver.stopTypes.${stop.stop_type}`)} · {stop.status==='completed'?t('delivery.driver.stopCompleted'):stop.status==='skipped'?t('delivery.driver.stopSkipped'):t('delivery.offline.states.pending')}</li>)}</ol></section>}
    <h3>{t('delivery.ui.requests')}</h3>
    {(!Array.isArray(requests) || !Array.isArray(returns) || !Array.isArray(issues)) && <p role="status">{t('delivery.ui.reviewUnavailable')}</p>}
    {requests?.map((item) => <article key={item.id} className="delivery-review-item"><h4>{t('delivery.detail.requestReschedule')} · {label('ui.requestStates', item.status)}</h4><p>{item.reason}</p>
      {['pickup', 'delivery'].map((kind) => item[`${kind}_window_start`] && <p key={kind}>{t(kind === 'pickup' ? 'delivery.customer.pickup' : 'delivery.customer.dropoff')}: {date(item[`${kind}_window_start`])} – {date(item[`${kind}_window_end`])}</p>)}
      {item.status === 'pending' && decisions(item, ['approved', 'rejected'], reviewDeliveryReschedule)}
    </article>)}
    {returns?.map((item) => <article key={item.id} className="delivery-review-item"><h4>{t('delivery.detail.requestReturn')} · {label('ui.requestStates', item.status)}</h4><p>{item.reason}</p>
      {item.status === 'requested' && decisions(item, ['approved', 'rejected'], reviewDeliveryReturn)}
      {item.status === 'approved' && decisions(item, ['in_transit'], reviewDeliveryReturn)}
      {['approved', 'in_transit'].includes(item.status) && <ReturnProof item={item} job={detail.job} busy={busy} run={run} t={t} />}
    </article>)}
    {issues?.map((item) => <article key={item.id} className="delivery-review-item"><h4>{label('ui.issueCodes', item.code)} · {label('ui.requestStates', item.status)}</h4><p>{item.description}</p>
      {/* Group 9 Slice D (items 470/475): the structured metadata, so
        dispatch sees the wrong-item pair and the unavailable reason
        without parsing the free text. */}
      {item.metadata?.received && <p>{t('delivery.detail.issueReceived', { value: item.metadata.received })} · {t('delivery.detail.issueExpected', { value: item.metadata.expected })}</p>}
      {item.metadata?.unavailableReason && <p>{t(`delivery.ui.unavailableReasons.${item.metadata.unavailableReason}`)}</p>}
      {/* Group 9 Slice E (item 476): the closed-site structure, and the
        failed drop-off flag — an open closed-site report is a failed
        drop-off candidate for dispatch to review (return/reschedule). */}
      {item.metadata?.closedWhat && <p>{t(`delivery.ui.closedSiteWhats.${item.metadata.closedWhat}`)}{item.metadata.noticeSeen ? ` · ${t('delivery.detail.closedSiteNotice')}` : ''}{item.metadata.contactAttempted ? ` · ${t('delivery.detail.closedSiteContact')}` : ''}</p>}
      {item.code === 'closed_site' && item.status === 'open' && <p>{t('delivery.detail.closedSiteFailedDropoff')}</p>}
      <p>{item.resolution}</p>
      {item.status === 'open' && <form onSubmit={(event) => { event.preventDefault(); run(() => resolveDeliveryIssue(item.id, resolution[item.id])); }} data-track="ui.49bdb74b31.6">
        <label className="delivery-field">{t('delivery.ui.resolution')}<textarea className="delivery-input" maxLength={2000} required disabled={busy} value={resolution[item.id] || ''} onChange={(event) => setResolution({ ...resolution, [item.id]: event.target.value })} /></label>
        <button className="delivery-button delivery-button--primary" disabled={busy || !resolution[item.id]?.trim()} data-track="ui.49bdb74b31.7">{t('delivery.ui.resolve')}</button>
      </form>}
    </article>)}
    {requests?.length === 0 && returns?.length === 0 && issues?.length === 0 && <p>{t('delivery.ui.noReviews')}</p>}
    <h3>{t('delivery.ui.audit')}</h3>
    <ol className="delivery-timeline">{(detail.activity || []).map((event) => <li key={event.id}><div><strong>{label('events', event.event_type)}</strong><time>{date(event.created_at)}</time>{event.actor_user_id && <small>{t('delivery.ui.actor', { id: event.actor_user_id })}</small>}</div></li>)}</ol>
    <h3>{t('delivery.ui.attempts')}</h3>
    {(detail.dispatchAttempts || []).map((attempt) => <p key={attempt.id}>{label('ui.attemptActions', attempt.action)} · {date(attempt.created_at)} {attempt.reason || ''}</p>)}
    {!detail.activity?.length && !detail.dispatchAttempts?.length && <p>{t('delivery.ui.noActivity')}</p>}
    <h3>{t('delivery.dispatch.declinesTitle')}</h3>
    {detail.job.offer_expired_at && <p>{t('delivery.dispatch.offerExpired')}</p>}
    {detail.job.offer_expires_at && !detail.job.offer_expired_at && <p>{t('delivery.dispatch.offerExpiresAt', { date: date(detail.job.offer_expires_at) })}</p>}
    {(detail.declines || []).map((decline) => <p key={decline.id}>{[decline.first_name, decline.last_name].filter(Boolean).join(' ') || decline.driver_email || decline.driver_user_id} · {t(`delivery.driver.declineReasons.${decline.reason_code}`)} · {date(decline.created_at)}{decline.note ? ` · ${decline.note}` : ''}</p>)}
    {(!detail.declines || detail.declines.length === 0) && <p>{t('delivery.dispatch.declinesEmpty')}</p>}
    {/* Group 9 Slice E (item 484): the handoff state record — every
      tracking assignment for this job (who held it, when, how it ended)
      plus the handoff scans. Read from the existing lifecycle records;
      there is no second assignment table. */}
    <h3>{t('delivery.dispatch.handoffsTitle')}</h3>
    {!handoffs && <p role="status">{t('delivery.helper.loading')}</p>}
    {handoffs && handoffs.assignments?.length === 0 && handoffs.handoffScans?.length === 0 && <p>{t('delivery.dispatch.handoffsEmpty')}</p>}
    {(handoffs?.assignments || []).map((assignment) => <article key={assignment.id} className="delivery-review-item">
      <h4>{[assignment.first_name, assignment.last_name].filter(Boolean).join(' ') || assignment.driver_email || assignment.driver_user_id}</h4>
      <p>{assignment.status} · {date(assignment.started_at)}{assignment.ended_at ? ` – ${date(assignment.ended_at)}` : ` · ${t('delivery.dispatch.handoffOpen')}`}</p>
      {assignment.ended_reason && <p>{t('delivery.dispatch.handoffReason')}: {assignment.ended_reason}</p>}
      {assignment.device_label && <p>{t('delivery.dispatch.handoffDevice')}: {assignment.device_label}</p>}
    </article>)}
    {(handoffs?.handoffScans || []).map((scan) => <p key={`scan-${scan.id}`}>{t('delivery.dispatch.handoffScans')}: {date(scan.scanned_at)} · {[scan.first_name, scan.last_name].filter(Boolean).join(' ') || scan.scanned_by_email || scan.scanned_by_user_id}</p>)}
    <h3>{t('delivery.detail.payments')}</h3>
    {(detail.payments || []).map((payment) => <article key={payment.id} className="delivery-review-item">
      <p>{deliveryMoney(payment.amount_cents, language, payment.currency)} · {label('ui.paymentStates', payment.status)}</p>
      <p>{t('delivery.ui.refundedAmount', { amount: deliveryMoney(payment.refunded_amount_cents || 0, language, payment.currency) })}</p>
      {['paid', 'partially_refunded'].includes(payment.status) && <form onSubmit={(event) => { event.preventDefault(); run(() => refundDeliveryPayment(payment.id, { targetRefundedAmountCents: Math.round(Number(refund[payment.id]?.amount) * 100), reason: refund[payment.id]?.reason })); }} data-track="ui.49bdb74b31.8">
        <p>{t('delivery.ui.refundHint')}</p>
        <label className="delivery-field">{t('delivery.ui.refundTarget')}<input className="delivery-input" disabled={busy} required type="number" min={(Number(payment.refunded_amount_cents || 0) + 1) / 100} max={Number(payment.amount_cents) / 100} step="0.01" value={refund[payment.id]?.amount || ''} onChange={(event) => setRefund({ ...refund, [payment.id]: { ...refund[payment.id], amount: event.target.value } })} /></label>
        <label className="delivery-field">{t('delivery.ui.reason')}<input className="delivery-input" disabled={busy} required maxLength={500} value={refund[payment.id]?.reason || ''} onChange={(event) => setRefund({ ...refund, [payment.id]: { ...refund[payment.id], reason: event.target.value } })} /></label>
        <button className="delivery-button delivery-button--danger" disabled={busy} data-track="ui.49bdb74b31.9">{t('delivery.ui.refund')}</button>
      </form>}
    </article>)}
  </section>;
}

function ReturnProof({ item, job, busy, run, t }) {
  const [proof, setProof] = useState({ proofValue: '', recipientName: '', recipientContact: '', confirmed: false });
  const [file, setFile] = useState(null);
  const uploaded = useRef(null);
  const type = job.proof_preference;
  return <form onSubmit={(event) => {
    event.preventDefault();
    run(async () => {
      const details = { proofType: type };
      if (type === 'pin') details.proofValue = proof.proofValue;
      if (type === 'recipient_confirmation') Object.assign(details, { recipientName: proof.recipientName, recipientContact: proof.recipientContact, confirmed: proof.confirmed });
      if (['photo', 'signature'].includes(type)) {
        if (!uploaded.current) uploaded.current = await uploadDeliveryProof(job.id, file, type);
        details.uploadId = uploaded.current.uploadId;
      }
      await reviewDeliveryReturn(item.id, 'completed', details);
    });
  }} data-track="ui.49bdb74b31.10"><fieldset className="delivery-form-fields" disabled={busy}>
    <p>{t('delivery.ui.returnProofHint')}</p>
    {type === 'pin' && <label className="delivery-field">{t('delivery.detail.pin')}<input className="delivery-input" required pattern="[0-9]{6}" maxLength={6} inputMode="numeric" value={proof.proofValue} onChange={(event) => setProof({ ...proof, proofValue: event.target.value })} /></label>}
    {type === 'recipient_confirmation' && <>
      {['recipientName', 'recipientContact'].map((key) => <label className="delivery-field" key={key}>{t(key === 'recipientName' ? 'delivery.detail.recipientName' : 'delivery.ui.recipientContact')}<input className="delivery-input" required value={proof[key]} onChange={(event) => setProof({ ...proof, [key]: event.target.value })} /></label>)}
      <label><input type="checkbox" required checked={proof.confirmed} onChange={(event) => setProof({ ...proof, confirmed: event.target.checked })} data-track="ui.49bdb74b31.11" /> {t('delivery.ui.recipientConfirmed')}</label>
    </>}
    {['photo', 'signature'].includes(type) && <label className="delivery-field">{t('delivery.detail.proofFile')}<input type="file" required accept={type === 'signature' ? 'image/jpeg,image/png,image/webp,application/pdf' : 'image/jpeg,image/png,image/webp'} onChange={(event) => { setFile(event.target.files?.[0]); uploaded.current = null; }} /></label>}
    <button className="delivery-button delivery-button--primary" disabled={!['pin', 'recipient_confirmation', 'photo', 'signature'].includes(type)} data-track="ui.49bdb74b31.12">{t('delivery.ui.decisions.completed')}</button>
  </fieldset></form>;
}

// Group 9 Slice E (item 483): the dispatcher capacity overview.
// Read-only: per driver, active jobs, pieces/payload committed vs
// capacity, availability window, service area, and the profile-level
// readiness state from GET /delivery/internal/drivers. Assignment stays
// on the board cards above; this table only shows who can take work.
// Each driver row can open that driver's handoff ledger (item 484).
function CapacityOverview({ drivers, t, language }) {
  const [driverId, setDriverId] = useState('');
  const [ledger, setLedger] = useState(null);
  const [ledgerError, setLedgerError] = useState(false);
  const sequence = useRef(0);
  const loadLedger = async (id) => {
    const request = ++sequence.current;
    setDriverId(id); setLedger(null); setLedgerError(false);
    if (!id) return;
    try { const response = await listInternalDriverHandoffs(id); if (request === sequence.current) setLedger(response); }
    catch { if (request === sequence.current) setLedgerError(true); }
  };
  const area = (driver) => {
    const serviceArea = driver.service_area || {};
    return [...(serviceArea.states || []), ...(serviceArea.cities || []), ...(serviceArea.postalCodes || [])].join(', ') || t('delivery.dispatch.capacityNoArea');
  };
  const availability = (driver) => (driver.available_from || driver.available_until)
    ? `${driver.available_from ? deliveryDate(driver.available_from, language) : '…'} – ${driver.available_until ? deliveryDate(driver.available_until, language) : '…'}`
    : t('delivery.dispatch.capacityNoWindow');
  return <section className="delivery-panel"><h2>{t('delivery.dispatch.capacityTitle')}</h2><p>{t('delivery.dispatch.capacitySubtitle')}</p>
    {!drivers.length && <p>{t('delivery.dispatch.capacityEmpty')}</p>}
    {drivers.map((driver) => {
      const name = [driver.first_name, driver.last_name].filter(Boolean).join(' ') || driver.email || driver.user_id;
      const readiness = driver.readiness || null;
      // G9-N5: the Didit column. The server list carries didit_status;
      // the label reuses the driver diditStatuses keys so ops and the
      // driver read the same words for the same state.
      const diditStatus = driver.didit_status;
      const diditLabelKey = ['verified', 'pending', 'skipped', 'failed', 'duplicate', 'expired'].includes(diditStatus) ? diditStatus : null;
      return <article key={driver.user_id} className="delivery-review-item">
        <h4>{name} · {!readiness ? t('delivery.ui.unknown') : readiness.state === 'ready' ? t('delivery.dispatch.capacityReady') : t('delivery.dispatch.capacityNotReady')}</h4>
        <p>{t('delivery.dispatch.capacityActiveJobs', { count: driver.activeJobs ?? '—' })} · {t('delivery.dispatch.capacityPieces', { committed: driver.committedPieces ?? '—', max: driver.max_pieces ?? '—' })} · {t('delivery.dispatch.capacityPayload', { committed: driver.committedPayloadLbs ?? '—', max: driver.max_payload_lbs ?? '—' })}</p>
        <p>{t('delivery.dispatch.capacityDidit')}: {diditLabelKey ? t(`delivery.driver.diditStatuses.${diditLabelKey}`) : t('delivery.ui.unknown')}</p>
        <p>{t('delivery.dispatch.capacityAvailability')}: {availability(driver)}</p>
        <p>{t('delivery.dispatch.capacityServiceArea')}: {area(driver)}</p>
        {readiness?.reasons?.length > 0 && <p>{readiness.reasons.map((reason) => t(`delivery.ui.readinessReasons.${reason}`)).join(' · ')}</p>}
        <button className="delivery-button delivery-button--secondary" onClick={() => loadLedger(driver.user_id)} data-track="ui.49bdb74b31.22">{t('delivery.dispatch.handoffsView')}</button>
      </article>;
    })}
    {driverId && drivers.some(driver => String(driver.user_id) === String(driverId)) && <div className="delivery-operator-detail">
      <h3>{t('delivery.dispatch.handoffsTitle')}</h3>
      {ledgerError && <OperatorLoadError t={t} retry={() => loadLedger(driverId)} />}
      {!ledgerError && !ledger && <p role="status">{t('delivery.helper.loading')}</p>}
      {ledger && (!ledger.assignments || ledger.assignments.length === 0) && <p>{t('delivery.dispatch.handoffsEmpty')}</p>}
      {(ledger?.assignments || []).map((assignment) => <p key={assignment.id}>{assignment.job_reference} · {assignment.job_status} · {assignment.status} · {deliveryDate(assignment.started_at, language)}{assignment.ended_at ? ` – ${deliveryDate(assignment.ended_at, language)}` : ''}{assignment.ended_reason ? ` · ${assignment.ended_reason}` : ''}</p>)}
    </div>}
  </section>;
}

// Group 9 Slice F (item 488): the aggregate exceptions view — open
// exceptions by type and age, each linked to its job review. Read-only
// over the existing issue store.
function ExceptionsOverview({ t, language, busy, onReview }) {
  const [summary, setSummary] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    setSummary(null); setLoadError(false);
    let cancelled = false;
    listInternalExceptions()
      .then((data) => { if (!cancelled) setSummary(data); })
      .catch(() => { if (!cancelled) setLoadError(true); });
    return () => { cancelled = true; };
  }, [retry]);
  const label = (group, value) => t(`delivery.${group}.${value}`, { defaultValue: t('delivery.ui.unknown') });
  return <section className="delivery-panel"><h2>{t('delivery.dispatch.exceptionsTitle')}</h2><p>{t('delivery.dispatch.exceptionsSubtitle')}</p>
    {loadError && <OperatorLoadError t={t} retry={() => setRetry(value => value + 1)} />}
    {!loadError && !summary && <p role="status">{t('delivery.helper.loading')}</p>}
    {summary && summary.byCode.length === 0 && summary.jobs.length === 0 && <p>{t('delivery.dispatch.exceptionsEmpty')}</p>}
    {summary && summary.byCode.length > 0 && <div className="delivery-extra-list">{summary.byCode.map((entry) => <div key={entry.code}>
      <span>{label('ui.issueCodes', entry.code)}</span>
      <strong>{t('delivery.dispatch.exceptionsOpenCount', { count: entry.openCount })}</strong>
      <small>{t('delivery.dispatch.exceptionsOldest', { date: deliveryDate(entry.oldestOpenAt, language) })}</small>
    </div>)}</div>}
    {summary && summary.delayedActiveCount > 0 && <p>{t('delivery.dispatch.exceptionsDelayed', { count: summary.delayedActiveCount })}</p>}
    {(summary?.jobs || []).map((job) => <article key={job.id} className="delivery-review-item">
      <h4>{job.reference} · {label('helper.status', job.status)}</h4>
      <p>{job.latestOpenIssueCode ? label('ui.issueCodes', job.latestOpenIssueCode) : ''}{job.openIssueCount ? ` · ${t('delivery.dispatch.exceptionsOpenCount', { count: job.openIssueCount })}` : ''}{job.oldestOpenIssueAt ? ` · ${deliveryDate(job.oldestOpenIssueAt, language)}` : ''}</p>
      <button type="button" className="delivery-button delivery-button--secondary" disabled={busy} onClick={() => onReview(job.id)} data-track="ui.49bdb74b31.23">{t('delivery.ui.review')}</button>
    </article>)}
  </section>;
}

// Group 9 Slice F (item 494): the ops dispute queue. Resolving
// records the outcome; it never adjusts the payout — that stays on
// the adjustment form below, with its own reason.
function DisputesQueue({ t, language, busy, run }) {
  const [disputes, setDisputes] = useState(null);
  const [form, setForm] = useState({});
  const [loadError, setLoadError] = useState(false);
  const load = useCallback(async () => {
    setDisputes(null); setLoadError(false);
    try { setDisputes(await listInternalDisputes()); } catch { setLoadError(true); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const open = (disputes?.disputes || []).filter((dispute) => dispute.status !== 'resolved');
  const set = (id, key, value) => setForm((previous) => ({ ...previous, [id]: { ...previous[id], [key]: value } }));
  return <section className="delivery-panel"><h2>{t('delivery.dispatch.disputesTitle')}</h2><p>{t('delivery.dispatch.disputesSubtitle')}</p>
    {loadError && <OperatorLoadError t={t} retry={load} />}
    {!loadError && !disputes && <p role="status">{t('delivery.helper.loading')}</p>}
    {disputes && open.length === 0 && <p>{t('delivery.dispatch.disputesEmpty')}</p>}
    {open.map((dispute) => {
      const entry = form[dispute.id] || {};
      const name = [dispute.first_name, dispute.last_name].filter(Boolean).join(' ') || dispute.driver_email || dispute.driver_user_id;
      return <article key={dispute.id} className="delivery-review-item">
        <h4>{dispute.job_reference} · {t(`delivery.detail.disputeSubjects.${dispute.subject}`)} · {t(`delivery.detail.disputeStatuses.${dispute.status}`)}</h4>
        <p>{name} · {deliveryDate(dispute.created_at, language)}</p>
        <p>{dispute.description}</p>
        <form onSubmit={(event) => { event.preventDefault(); run(async () => { await resolveInternalDispute(dispute.id, { status: entry.status || 'under_review', resolution: entry.resolution || '' }); await load(); }); }} data-track="ui.49bdb74b31.24"><fieldset className="delivery-form-fields" disabled={busy}>
          <label className="delivery-field">{t('delivery.dispatch.disputeStatus')}<select className="delivery-input" value={entry.status || 'under_review'} onChange={(event) => set(dispute.id, 'status', event.target.value)}><option value="under_review">{t('delivery.detail.disputeStatuses.under_review')}</option><option value="resolved">{t('delivery.detail.disputeStatuses.resolved')}</option></select></label>
          <label className="delivery-field">{t('delivery.dispatch.disputeResolution')}<textarea className="delivery-input" maxLength={2000} value={entry.resolution || ''} onChange={(event) => set(dispute.id, 'resolution', event.target.value)} placeholder={t('delivery.dispatch.disputeResolutionHint')} /></label>
          <button className="delivery-button delivery-button--primary" data-track="ui.49bdb74b31.25">{t('delivery.ui.resolve')}</button>
        </fieldset></form>
      </article>;
    })}
  </section>;
}

// D-56 (D-966): the ops document verification queue. New uploads wait
// here as pending; verifying or rejecting records the operator and an
// optional note. A rejected document tells the driver to upload a new
// one; it never rewrites the old row.
function DocumentVerificationQueue({ t, language, busy, run }) {
  const [documents, setDocuments] = useState(null);
  const [form, setForm] = useState({});
  const [loadError, setLoadError] = useState(false);
  const load = useCallback(async () => {
    setDocuments(null); setLoadError(false);
    try { setDocuments(await listInternalDriverDocuments('pending')); } catch { setLoadError(true); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const pending = documents?.documents || [];
  const set = (id, key, value) => setForm((previous) => ({ ...previous, [id]: { ...previous[id], [key]: value } }));
  return <section className="delivery-panel"><h2>{t('delivery.dispatch.docVerifyTitle')}</h2><p>{t('delivery.dispatch.docVerifySubtitle')}</p>
    {loadError && <OperatorLoadError t={t} retry={load} />}
    {!loadError && !documents && <p role="status">{t('delivery.helper.loading')}</p>}
    {documents && pending.length === 0 && <p>{t('delivery.dispatch.docVerifyEmpty')}</p>}
    {pending.map((doc) => {
      const entry = form[doc.id] || {};
      const name = [doc.driver_first_name, doc.driver_last_name].filter(Boolean).join(' ') || doc.driver_email || doc.driver_user_id;
      return <article key={doc.id} className="delivery-review-item">
        <h4>{doc.title} · {t(`delivery.driver.documentTypes.${doc.document_type}`)}</h4>
        <p>{name} · {deliveryDate(doc.created_at, language)}{doc.expires_at ? ` · ${t('delivery.driver.documentExpiresIn', { days: Math.ceil((new Date(doc.expires_at).getTime() - Date.now()) / 86400000) })}` : ` · ${t('delivery.driver.documentNoExpiry')}`}</p>
        {doc.notes && <p>{doc.notes}</p>}
        <form onSubmit={(event) => { event.preventDefault(); run(async () => { await verifyInternalDriverDocument(doc.id, { decision: 'verified', note: entry.note || '' }); await load(); }); }} data-track="ui.49bdb74b31.30"><fieldset className="delivery-form-fields" disabled={busy}>
          <label className="delivery-field">{t('delivery.dispatch.docVerifyNote')}<textarea className="delivery-input" maxLength={1000} value={entry.note || ''} onChange={(event) => set(doc.id, 'note', event.target.value)} /></label>
          <button className="delivery-button delivery-button--primary" data-track="ui.49bdb74b31.31">{t('delivery.dispatch.docVerifyApprove')}</button>
          {' '}<button type="button" className="delivery-button delivery-button--secondary" disabled={busy} onClick={() => run(async () => { await verifyInternalDriverDocument(doc.id, { decision: 'rejected', note: entry.note || '' }); await load(); })} data-track="ui.49bdb74b31.32">{t('delivery.dispatch.docVerifyReject')}</button>
        </fieldset></form>
      </article>;
    })}
  </section>;
}

// Group 9 Slice F (item 493): the ops payout adjustment form. The
// reason is persisted with the before/after amounts, and the driver
// sees the explanation on the payout history. Paid and voided payouts
// cannot be adjusted — the server 409s, and the form is not offered.
function PayoutAdjustments({ t, language, busy, run }) {
  const [rows, setRows] = useState(null);
  const [form, setForm] = useState({});
  const [loadError, setLoadError] = useState(false);
  const load = useCallback(async () => {
    setRows(null); setLoadError(false);
    try { setRows(await listInternalDriverPayouts(null, { limit: 50 })); } catch { setLoadError(true); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const payouts = rows?.payouts || [];
  const set = (id, key, value) => setForm((previous) => ({ ...previous, [id]: { ...previous[id], [key]: value } }));
  return <section className="delivery-panel"><h2>{t('delivery.dispatch.payoutAdjustTitle')}</h2><p>{t('delivery.dispatch.payoutAdjustSubtitle')}</p>
    {loadError && <OperatorLoadError t={t} retry={load} />}
    {!loadError && !rows && <p role="status">{t('delivery.helper.loading')}</p>}
    {rows && payouts.length === 0 && <p>{t('delivery.dispatch.payoutAdjustEmpty')}</p>}
    {payouts.map((payout) => {
      const entry = form[payout.id] || {};
      const adjustable = ['accrued', 'approved'].includes(payout.status);
      return <article key={payout.id} className="delivery-review-item">
        <h4>{payout.job_reference || payout.delivery_job_id} · {deliveryMoney(payout.payout_cents, language, 'USD')} · {payout.status}</h4>
        {(payout.adjustments || []).map((adjustment) => <p key={adjustment.id}>{deliveryMoney(adjustment.previous_payout_cents, language, 'USD')} → {deliveryMoney(adjustment.new_payout_cents, language, 'USD')} · {adjustment.reason}</p>)}
        {payout.status === 'approved' && <p role="note">{t('delivery.dispatch.payoutAdjustApprovalReset')}</p>}
        {adjustable && <form onSubmit={(event) => { event.preventDefault(); run(async () => { await adjustInternalDriverPayout(payout.id, { newPayoutCents: Math.round(Number(entry.amount) * 100), reason: entry.reason }); await load(); }); }} data-track="ui.49bdb74b31.26"><fieldset className="delivery-form-fields" disabled={busy}>
          <label className="delivery-field">{t('delivery.dispatch.payoutAdjustAmount')}<input className="delivery-input" type="number" min="0.01" step="0.01" required value={entry.amount || ''} onChange={(event) => set(payout.id, 'amount', event.target.value)} /></label>
          <label className="delivery-field">{t('delivery.dispatch.payoutAdjustReason')}<input className="delivery-input" required maxLength={1000} minLength={10} value={entry.reason || ''} onChange={(event) => set(payout.id, 'reason', event.target.value)} /></label>
          <button className="delivery-button delivery-button--primary" data-track="ui.49bdb74b31.27">{t('delivery.dispatch.payoutAdjustSubmit')}</button>
        </fieldset></form>}
      </article>;
    })}
  </section>;
}

// Group 9 partials Wave 2 Batch Q (499, G9-B7, D-562): the ops
// reconcile queue for queued offline work stranded on a device the
// driver left behind (transfer or lost phone). One row per job with
// the counts the driver's client reported; reconciling is explicit
// per row with a note naming what ops did about the stranded
// actions, and the row keeps the note as the record.
function DeviceStrands({ t, language, busy, run }) {
  const [rows, setRows] = useState(null);
  const [form, setForm] = useState({});
  const [loadError, setLoadError] = useState(false);
  const load = useCallback(async () => {
    setRows(null); setLoadError(false);
    try { setRows(await listDeviceStrands('pending', 1, 25)); } catch { setLoadError(true); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const strands = rows?.strands || [];
  const set = (id, key, value) => setForm((previous) => ({ ...previous, [id]: { ...previous[id], [key]: value } }));
  return <section className="delivery-panel"><h2>{t('delivery.dispatch.deviceStrandsTitle')}</h2><p>{t('delivery.dispatch.deviceStrandsSubtitle')}</p>
    {loadError && <OperatorLoadError t={t} retry={load} />}
    {!loadError && !rows && <p role="status">{t('delivery.helper.loading')}</p>}
    {rows && strands.length === 0 && <p>{t('delivery.dispatch.deviceStrandsEmpty')}</p>}
    {strands.map((strand) => {
      const entry = form[strand.id] || {};
      const name = [strand.driver_first_name, strand.driver_last_name].filter(Boolean).join(' ') || strand.driver_email || strand.driver_user_id;
      return <article key={strand.id} className="delivery-review-item">
        <h4>{strand.job_reference || strand.delivery_job_id} · {t(`delivery.dispatch.deviceStrandsSource.${strand.source}`)}</h4>
        <p>{name} · {deliveryDate(strand.created_at, language)}</p>
        {/* G9-B17 (D-1911): a zero-count 'lost' row is the server's
          unaccounted-queue flag (the queue contents are unknown), never
          a client count of zero stranded actions. Say so plainly. */}
        {strand.source === 'lost' && Number(strand.queued_actions) === 0 && Number(strand.unsynced_points) === 0
          ? <p>{t('delivery.dispatch.deviceStrandsUnaccounted')}</p>
          : <p>{t('delivery.dispatch.deviceStrandsSummary', { actions: strand.queued_actions, points: strand.unsynced_points })}</p>}
        <form onSubmit={(event) => { event.preventDefault(); run(async () => { await reconcileDeviceStrand(strand.id, entry.note || ''); await load(); }); }} data-track="ui.49bdb74b31.31"><fieldset className="delivery-form-fields" disabled={busy}>
          <label className="delivery-field">{t('delivery.dispatch.deviceStrandsNote')}<input className="delivery-input" maxLength={2000} value={entry.note || ''} onChange={(event) => set(strand.id, 'note', event.target.value)} placeholder={t('delivery.dispatch.deviceStrandsNoteHint')} /></label>
          <button className="delivery-button delivery-button--primary" data-track="ui.49bdb74b31.32">{t('delivery.dispatch.deviceStrandsReconcile')}</button>
        </fieldset></form>
      </article>;
    })}
  </section>;
}

function OperatorLoadError({ t, retry }) {
  return <div className="delivery-alert delivery-alert--error" role="alert"><p>{t('delivery.dispatch.loadError')}</p><button type="button" className="delivery-button delivery-button--secondary" onClick={retry} data-track="ui.49bdb74b31.33">{t('delivery.helper.refresh')}</button></div>;
}

export default function DeliveryDispatchPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const allowed = canAccessOperationsWorkspace(user);
  if (!allowed) return <PageShell><div className="delivery-page logistics-experience logistics-operator delivery-operator-workspace" dir={i18n.dir()}><h1>{t('delivery.ui.permission')}</h1><p>{t('delivery.ui.permissionHint')}</p><Link className="delivery-button delivery-button--primary" to="/logistics/login?mode=operations&next=%2Fdelivery%2Foperations">{t('delivery.ui.operationsLogin')}</Link><Link to="/delivery">{t('delivery.detail.back')}</Link></div></PageShell>;
  return <DispatchWorkspace key={user?.id ?? user?.user_id} />;
}

function DispatchWorkspace() {
  const { t, i18n } = useTranslation();
  const [jobs, setJobs] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [selection, setSelection] = useState({});
  const [detail, setDetail] = useState(null);
  const [handoffs, setHandoffs] = useState(null);
  const [lookup, setLookup] = useState('');
  const [filter, setFilter] = useState('all');
  // Group 9 partials Wave 2 Batch P (481, G9-B5, D-553): the board is
  // paginated server-side; the page size lives here so the pager and
  // the fetch agree.
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const PAGE_LIMIT = 50;
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const lock = useRef(false);
  const reviewSequence = useRef(0);
  const reviewTrigger = useRef(null);
  const focusPendingReview = useRef(false);
  const reviewPanel = useRef(null);
  useEffect(() => {
    if (detail && focusPendingReview.current) {
      focusPendingReview.current = false;
      reviewPanel.current?.focus();
    }
  }, [detail]);
  const queueSequence = useRef(0);
  const [queueError, setQueueError] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [loadedPage, setLoadedPage] = useState(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; ++reviewSequence.current; }; }, []);

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!mounted.current) return;
    const sequence = ++queueSequence.current;
    if (!silent) setLoading(true);
    try {
      const [queue, driverList, vehicleList] = await Promise.all([listInternalDeliveryQueue(page, PAGE_LIMIT), listDeliveryDrivers(), listDeliveryVehicles()]);
      if (sequence !== queueSequence.current) return;
      setJobs(queue.jobs || []); setTotal(Number(queue.total || 0)); setDrivers(driverList.drivers || []); setVehicles(vehicleList.vehicles || []); setError(''); setQueueError(false); setAccessDenied(false); setLoadedPage(page);
    } catch (failure) {
      if (sequence !== queueSequence.current) return;
      setQueueError(true); setLoadedPage(null); setError(deliveryError(failure, t, 'delivery.dispatch.loadError'));
      if ([401, 403].includes(failure?.response?.status)) { setAccessDenied(true); ++reviewSequence.current; setJobs([]); setDrivers([]); setVehicles([]); setDetail(null); setHandoffs(null); }
    } finally { if (sequence === queueSequence.current) setLoading(false); }
  }, [t, page]);
  useEffect(() => { load(); return () => { queueSequence.current += 1; }; }, [load]);
  // D-4: the dispatch board follows claims, pickups, exceptions and drops
  // without a manual reload.
  useLiveRefresh(() => load({ silent: true }), { notificationTypes: ['delivery_*'], enabled: true });
  const totalPages = Math.max(1, Math.ceil(total / PAGE_LIMIT));

  const openReview = async (id) => {
    const sequence = ++reviewSequence.current;
    reviewTrigger.current = document.activeElement;
    focusPendingReview.current = true;
    setBusy(true); setError(''); setDetail(null); setHandoffs(null);
    try {
      const [response, handoffResponse] = await Promise.all([getInternalDelivery(id), getInternalDeliveryHandoffs(id)]);
      if (sequence === reviewSequence.current) { setDetail(response); setHandoffs(handoffResponse); }
    }
    catch (failure) { if (sequence === reviewSequence.current) setError(deliveryError(failure, t, 'delivery.errors.detail')); }
    finally { if (sequence === reviewSequence.current) setBusy(false); }
  };

  const run = async (operation) => {
    if (lock.current) return;
    if (busy || accessDenied) return;
    lock.current = true; setBusy(true); setError(''); setNotice('');
    try {
      const result = await operation();
      if (!mounted.current) return;
      setNotice(t(result?.pendingSecondApproval ? 'delivery.ui.driverApprovalPending' : 'delivery.ui.saved'));
      if (detail?.job?.id) { setDetail(await getInternalDelivery(detail.job.id)); setHandoffs(await getInternalDeliveryHandoffs(detail.job.id)); }
      if (mounted.current) await load();
    } catch (failure) { setError(deliveryError(failure, t)); }
    finally { lock.current = false; setBusy(false); }
  };
  const choiceFor = (id, key, value) => setSelection((previous) => ({ ...previous, [id]: { ...previous[id], [key]: value } }));
  const queueReady = loadedPage === page && !queueError && !loading;
  const shown = (queueReady ? jobs : []).filter((job) => filter === 'all' || (filter === 'exception' ? job.dispatch_state === 'exception' : filter === 'delayed' ? Boolean(job.delay_escalated_at) && ['assigned', 'picked_up', 'in_transit'].includes(job.status) : ['posted', 'assigned'].includes(job.status)));
  const label = (group, value) => t(`delivery.${group}.${value}`, { defaultValue: t('delivery.ui.unknown') });

  return <PageShell><PageMeta title={t('delivery.dispatch.metaTitle')} description={t('delivery.dispatch.subtitle')} />
    <div className="delivery-page delivery-dispatch-page logistics-experience logistics-operator delivery-operator-workspace" dir={i18n.dir()}>
      <header className="delivery-hero"><div><Link className="delivery-back-link" to="/delivery">{t('delivery.detail.back')}</Link><h1>{t('delivery.dispatch.title')}</h1><p>{t('delivery.dispatch.subtitle')}</p></div><button className="delivery-button delivery-button--secondary" disabled={loading || busy} onClick={load} data-track="ui.49bdb74b31.13">{t('delivery.helper.refresh')}</button></header>
      {error && <p className="delivery-alert delivery-alert--error" role="alert">{error}</p>}
      {notice && <p className="delivery-alert delivery-alert--success" role="status">{notice}</p>}
      {!accessDenied && <>
      <nav className="delivery-operator-nav" aria-label={t('delivery.dispatch.title')}>{[['queue','delivery.ui.queueFilter'],['capacity','delivery.dispatch.capacityTitle'],['exceptions','delivery.dispatch.exceptionsTitle'],['disputes','delivery.dispatch.disputesTitle'],['documents','delivery.dispatch.docVerifyTitle'],['payouts','delivery.dispatch.payoutAdjustTitle'],['devices','delivery.dispatch.deviceStrandsTitle'],['resources','delivery.ui.resources']].map(([id,key]) => <a key={id} href={`#dispatch-${id}`} data-track="ui.49bdb74b31.34">{t(key)}</a>)}</nav>
      <section id="dispatch-queue" className="delivery-panel delivery-operator-filter"><div className="delivery-stop-grid">
        <label className="delivery-field">{t('delivery.ui.queueFilter')}<select className="delivery-input" value={filter} onChange={(event) => setFilter(event.target.value)}>{['all', 'exception', 'dispatch', 'delayed'].map((value) => <option key={value} value={value}>{t(`delivery.ui.filters.${value}`)}</option>)}</select></label>
        <form className="delivery-form" onSubmit={(event) => { event.preventDefault(); openReview(lookup); }} data-track="ui.49bdb74b31.14"><label className="delivery-field">{t('delivery.ui.lookup')}<input className="delivery-input" value={lookup} onChange={(event) => setLookup(event.target.value)} required pattern="[1-9][0-9]*" /></label><button className="delivery-button delivery-button--secondary" disabled={busy} data-track="ui.49bdb74b31.15">{t('delivery.ui.review')}</button></form>
      </div></section>
      {(loading || (!queueError && loadedPage !== page)) && <p className="delivery-operator-state" role="status">{t('delivery.helper.loading')}</p>}
      {queueReady && !shown.length && <p className="delivery-operator-state">{t('delivery.dispatch.empty')}</p>}
      {queueReady && <p className="delivery-operator-queue-count" role="status">{t('delivery.dispatch.queueTotal', { count: total })}</p>}
      <div className={`delivery-operator-board ${detail ? 'delivery-operator-board--detail' : ''}`}><div><div className="delivery-dispatch-grid">{shown.map((job) => {
        const choice = selection[job.id] || {};
        const validDriver = drivers.some(item => item.active !== false && item.approved !== false && String(item.user_id) === String(choice.driverUserId));
        const validVehicle = vehicles.some(item => item.active !== false && String(item.id) === String(choice.vehicleId));
        // Group 9 partials Wave 2 Batch P (482, G9-B4, D-556): a
        // marketplace-claimed job (dispatch_state 'assigned') is
        // dispatchable before pickup: ops can reassign it to an
        // internal driver or pull it back to the marketplace. Picked-up
        // jobs are not dispatchable here; they move via transfer below.
        const dispatchable = ['posted', 'assigned'].includes(job.status) && ['internal_review', 'internal_assignment_attempt', 'internal_assigned', 'exception', 'assigned'].includes(job.dispatch_state) && !job.exception_code;
        const transferable = ['picked_up', 'in_transit'].includes(job.status);
        const claimedDriverName = [job.helper_first_name, job.helper_last_name].filter(Boolean).join(' ') || job.helper_email || job.helper_user_id;
        return <article className="delivery-panel" key={job.id}>
          <div className="delivery-job-card__topline"><h2>{job.reference}</h2><span className="delivery-status logistics-status" data-tone={job.dispatch_state === 'exception' ? 'error' : job.dispatch_state === 'completed' ? 'ok' : job.dispatch_state === 'internal_review' ? 'pending' : 'info'}>{label('dispatchStates', job.dispatch_state)}</span></div>
          <p>{label('helper.status',job.status)}</p>
          <p>{job.origin_city} → {job.destination_city}</p><p>{deliveryUnit(job.weight_lbs, 'pound', i18n.language)} · {deliveryUnit(job.distance_miles, 'mile', i18n.language)}</p>
          <p>{deliveryDate(job.pickup_window_start, i18n.language)} – {deliveryDate(job.delivery_window_end, i18n.language)}</p>
          {/* Group 9 partials Wave 2 Batch P (481, G9-B5, D-553): a
            marketplace-claimed job no longer vanishes from the board;
            it is marked as claimed, with the claiming driver. */}
          {job.dispatch_state === 'assigned' && job.helper_user_id && <p>{t('delivery.dispatch.marketplaceClaimed', { driver: claimedDriverName })}</p>}
          {job.offer_expired_at && <p>{t('delivery.dispatch.offerExpired')}</p>}
          {/* Group 9 Slice E (item 485): the automated delay escalation
            flag — the job is past its ETA and dispatch has the issue. */}
          {job.delay_escalated_at && <p>{t('delivery.dispatch.delayed')}</p>}
          {Number(job.decline_count) > 0 && <p>{t('delivery.dispatch.declinesCount', { count: Number(job.decline_count) })}</p>}
          {Number(job.open_issue_count) > 0 && <p>{t('delivery.detail.exceptionsOpenCount', { count: Number(job.open_issue_count) })}</p>}
          {dispatchable && <fieldset className="delivery-form-fields" disabled={busy || loading}>
            <div className="delivery-stop-grid"><label className="delivery-field">{t('delivery.dispatch.driver')}<select className="delivery-input" value={validDriver ? choice.driverUserId : ''} onChange={(event) => choiceFor(job.id, 'driverUserId', event.target.value)}><option value="">{t('delivery.dispatch.chooseDriver')}</option>{drivers.filter((item) => item.active !== false && item.approved !== false).map((item) => <option key={item.user_id} value={item.user_id}>{[item.first_name, item.last_name].filter(Boolean).join(' ') || item.email || item.user_id}{item.approved === true ? '' : ` · ${t('delivery.ui.driverAwaitingApproval')}`}</option>)}</select></label>
              <label className="delivery-field">{t('delivery.dispatch.vehicle')}<select className="delivery-input" value={validVehicle ? choice.vehicleId : ''} onChange={(event) => choiceFor(job.id, 'vehicleId', event.target.value)}><option value="">{t('delivery.dispatch.chooseVehicle')}</option>{vehicles.filter((item) => item.active !== false).map((item) => <option key={item.id} value={item.id}>{item.label} · {deliveryUnit(item.max_payload_lbs, 'pound', i18n.language)}</option>)}</select></label></div>
            <p>{t('delivery.ui.capacityHint')}</p>
            <button className="delivery-button delivery-button--primary" disabled={!validDriver || !validVehicle} onClick={() => run(() => assignInternalDelivery(job.id, { driverUserId: choice.driverUserId, vehicleId: choice.vehicleId }))} data-track="ui.49bdb74b31.16">{t('delivery.dispatch.assign')}</button>
            {/* Batch P (D-556): the release form is offered for claimed
              jobs too — releasing one pulls the claim back and re-posts
              it to the marketplace with a fresh offer deadline. */}
            <form onSubmit={(event) => { event.preventDefault(); run(() => releaseDeliveryToMarketplace(job.id, choice.reason, choice.offerDeadlineHours ? Number(choice.offerDeadlineHours) : undefined)); }} data-track="ui.49bdb74b31.17"><label className="delivery-field">{t('delivery.ui.releaseReason')}<input className="delivery-input" required maxLength={500} value={choice.reason || ''} onChange={(event) => choiceFor(job.id, 'reason', event.target.value)} /></label><label className="delivery-field">{t('delivery.dispatch.offerDeadlineHours')}<input className="delivery-input" type="number" min="1" max="168" step="1" value={choice.offerDeadlineHours || '24'} onChange={(event) => choiceFor(job.id, 'offerDeadlineHours', event.target.value)} /></label><button className="delivery-button delivery-button--secondary" data-track="ui.49bdb74b31.18">{t('delivery.dispatch.release')}</button></form>
          </fieldset>}
          {/* Group 9 partials Wave 2 Batch P (482, G9-B4, D-555):
            mid-route transfer for a picked-up job. The new driver
            passes the same capability gate server-side; the pickup
            proof and custody record stay with the job. */}
          {transferable && <fieldset className="delivery-form-fields" disabled={busy || loading}>
            <h3>{t('delivery.dispatch.transferTitle')}</h3>
            <p>{t('delivery.dispatch.transferHint')}</p>
            <label className="delivery-field">{t('delivery.dispatch.transferTarget')}<select className="delivery-input" value={choice.transferTarget || 'internal'} onChange={(event) => choiceFor(job.id, 'transferTarget', event.target.value)}><option value="internal">{t('delivery.dispatch.transferTargetInternal')}</option><option value="marketplace">{t('delivery.dispatch.transferTargetMarketplace')}</option></select></label>
            <div className="delivery-stop-grid"><label className="delivery-field">{t('delivery.dispatch.driver')}<select className="delivery-input" value={validDriver ? choice.driverUserId : ''} onChange={(event) => choiceFor(job.id, 'driverUserId', event.target.value)}><option value="">{t('delivery.dispatch.chooseDriver')}</option>{drivers.filter((item) => item.active !== false && item.approved !== false).map((item) => <option key={item.user_id} value={item.user_id}>{[item.first_name, item.last_name].filter(Boolean).join(' ') || item.email || item.user_id}{item.approved === true ? '' : ` · ${t('delivery.ui.driverAwaitingApproval')}`}</option>)}</select></label>
              {(choice.transferTarget || 'internal') === 'internal' && <label className="delivery-field">{t('delivery.dispatch.vehicle')}<select className="delivery-input" value={validVehicle ? choice.vehicleId : ''} onChange={(event) => choiceFor(job.id, 'vehicleId', event.target.value)}><option value="">{t('delivery.dispatch.chooseVehicle')}</option>{vehicles.filter((item) => item.active !== false).map((item) => <option key={item.id} value={item.id}>{item.label} · {deliveryUnit(item.max_payload_lbs, 'pound', i18n.language)}</option>)}</select></label>}</div>
            {(choice.transferTarget || 'internal') === 'marketplace' && <p>{t('delivery.dispatch.transferMarketplaceHint')}</p>}
            <label className="delivery-field">{t('delivery.dispatch.transferReason')}<input className="delivery-input" maxLength={1000} value={choice.transferReason || ''} onChange={(event) => choiceFor(job.id, 'transferReason', event.target.value)} /></label>
            <button className="delivery-button delivery-button--primary" disabled={!validDriver || ((choice.transferTarget || 'internal') === 'internal' && !validVehicle)} onClick={() => run(() => transferInternalDelivery(job.id, { driverUserId: choice.driverUserId, vehicleId: (choice.transferTarget || 'internal') === 'internal' ? choice.vehicleId : undefined, targetSource: choice.transferTarget || 'internal', reason: choice.transferReason || '' }))} data-track="ui.49bdb74b31.30">{t('delivery.dispatch.transferSubmit')}</button>
          </fieldset>}
          {/* Group 9 Slice B (item 457): an expired offer is back with
            dispatch. Re-offering stamps a fresh deadline (default 24h)
            and clears the expired marker; the job itself is untouched. */}
          {job.offer_expired_at && <form onSubmit={(event) => { event.preventDefault(); run(() => releaseDeliveryToMarketplace(job.id, choice.reason, choice.offerDeadlineHours ? Number(choice.offerDeadlineHours) : undefined)); }} data-track="ui.49bdb74b31.20"><label className="delivery-field">{t('delivery.ui.releaseReason')}<input className="delivery-input" required maxLength={500} value={choice.reason || ''} onChange={(event) => choiceFor(job.id, 'reason', event.target.value)} /></label><label className="delivery-field">{t('delivery.dispatch.offerDeadlineHours')}<input className="delivery-input" type="number" min="1" max="168" step="1" value={choice.offerDeadlineHours || '24'} onChange={(event) => choiceFor(job.id, 'offerDeadlineHours', event.target.value)} /></label><button className="delivery-button delivery-button--secondary" data-track="ui.49bdb74b31.21">{t('delivery.dispatch.reoffer')}</button></form>}
          <div className="delivery-dispatch-actions">
            <button className="delivery-button delivery-button--secondary" disabled={busy} onClick={() => openReview(job.id)} data-track="ui.49bdb74b31.19">{t('delivery.ui.review')}</button>
            <Link className="delivery-button delivery-button--secondary" to={`/delivery/operations/tracking/${job.id}`}>{t('delivery.tracking.ops.openTracking')}</Link>
          </div>
        </article>;
      })}</div>
      {/* Group 9 partials Wave 2 Batch P (481, G9-B5, D-553): the
        board pager — the 200-row silent drop is gone; every queued
        job is reachable page by page. */}
      {queueReady && total > PAGE_LIMIT && <div className="delivery-dispatch-actions">
        <button className="delivery-button delivery-button--secondary" disabled={busy || page <= 1} onClick={() => setPage(page - 1)} data-track="ui.49bdb74b31.28">{t('delivery.dispatch.queuePrev')}</button>
        <span>{t('delivery.dispatch.queuePage', { page, pages: totalPages })} · {t('delivery.dispatch.queueTotal', { count: total })}</span>
        <button className="delivery-button delivery-button--secondary" disabled={busy || page >= totalPages} onClick={() => setPage(page + 1)} data-track="ui.49bdb74b31.29">{t('delivery.dispatch.queueNext')}</button>
      </div>}
      </div>
      {detail && !queueError && <aside className="delivery-operator-detail" id="dispatch-review" ref={reviewPanel} tabIndex={-1} aria-label={t('delivery.ui.review')}><div className="delivery-operator-detail-toolbar"><button type="button" className="delivery-button delivery-button--secondary" disabled={busy} onClick={() => { ++reviewSequence.current; setDetail(null); setHandoffs(null); requestAnimationFrame(() => reviewTrigger.current?.focus()); }} data-track="ui.49bdb74b31.35">{t('delivery.tracking.ops.common.close')}</button></div><JobReview key={detail.job.id} detail={detail} handoffs={handoffs} busy={busy} run={run} t={t} language={i18n.language} /></aside>}
      </div>
      {/* Group 9 Slice F (item 483): the dispatcher capacity overview —
        read-only; assignment stays on the board cards above. */}
      <div id="dispatch-capacity">{queueReady ? <CapacityOverview drivers={drivers} t={t} language={i18n.language} /> : <section className="delivery-panel"><h2>{t('delivery.dispatch.capacityTitle')}</h2>{queueError ? <OperatorLoadError t={t} retry={load} /> : <p role="status">{t('delivery.helper.loading')}</p>}</section>}</div>
      {/* Group 9 Slice F (items 488/493/494): the aggregate exceptions
        view, the driver dispute queue, and the payout adjustment form.
        All three read the stores the board already used; none creates
        a second issue or payout system. */}
      <div id="dispatch-exceptions"><ExceptionsOverview t={t} language={i18n.language} busy={busy} onReview={openReview} /></div>
      <div id="dispatch-disputes"><DisputesQueue t={t} language={i18n.language} busy={busy} run={run} /></div>
      <div id="dispatch-documents"><DocumentVerificationQueue t={t} language={i18n.language} busy={busy} run={run} /></div>
      <div id="dispatch-payouts"><PayoutAdjustments t={t} language={i18n.language} busy={busy} run={run} /></div>
      <div id="dispatch-devices"><DeviceStrands t={t} language={i18n.language} busy={busy} run={run} /></div>
      <section id="dispatch-resources" className="delivery-panel"><h2>{t('delivery.ui.resources')}</h2><p>{t('delivery.ui.resourceHint')}</p>
        <div className="delivery-detail-grid"><ResourceForm kind="driver" drivers={queueReady ? drivers : []} busy={busy || !queueReady} run={run} t={t} /><ResourceForm kind="vehicle" drivers={queueReady ? drivers : []} busy={busy || !queueReady} run={run} t={t} /></div>
        <h3>{t('delivery.ui.vehicles')}</h3><ul>{queueReady && vehicles.map((item) => <li key={item.id}>{item.label} · {deliveryUnit(item.max_payload_lbs, 'pound', i18n.language)}</li>)}</ul>
      </section>
      </>}
    </div>
  </PageShell>;
}
