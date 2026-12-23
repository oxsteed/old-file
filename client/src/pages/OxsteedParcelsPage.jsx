import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import SectionLoadError from '../components/SectionLoadError';
import './OxsteedVerifyPage.css';

// OxSteed Logistics parcels (approved spec 2026-12-15, section 17;
// fix round D-2280). Price is posted before confirm in the chosen
// currency at the posted FX rate. Drivers never carry cash. The
// pickup code is issued only to the recipient account; the sender
// never sees it. Recipient-pays covers named fees only, consented
// to by the recipient. Prepaid parcels move only after verified
// funding. Custody handoffs are confirmed by the receiver.
const CURRENCIES = ['USD', 'HTG', 'EUR'];
const CATEGORIES = ['general', 'documents', 'clothing', 'electronics',
  'food_nonperishable', 'merchant_stock', 'other'];
export default function OxsteedParcelsPage() {
  const { t, i18n } = useTranslation();
  const [stations, setStations] = useState([]);
  const [mine, setMine] = useState([]);
  const [offers, setOffers] = useState([]);
  const [driverBond, setDriverBond] = useState(null);
  // Section honesty (D-3050): each read settles on its own. A failed
  // section is named through SectionLoadError with retry, stale rows
  // stay, and no failure renders as an empty list or missing bond.
  const [sectionErrors, setSectionErrors] = useState({});
  const [mineLoaded, setMineLoaded] = useState(false);
  const markSectionError = (section) => setSectionErrors((prev) => ({ ...prev, [section]: true }));
  const clearSectionError = (section) => setSectionErrors((prev) => ({ ...prev, [section]: false }));
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [quote, setQuote] = useState(null);
  const [created, setCreated] = useState(null);
  const [trackCode, setTrackCode] = useState('');
  const [tracked, setTracked] = useState(null);
  const [pickupCodes, setPickupCodes] = useState({});
  const [assisted, setAssisted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [myCode, setMyCode] = useState({});
  const [actualWeights, setActualWeights] = useState({});
  const [exceptionNote, setExceptionNote] = useState('');
  const [bond, setBond] = useState({ amount: '0', currency: 'USD' });
  const idempotencyRef = useRef(null);
  const bondIdempotencyRef = useRef(null);
  const [form, setForm] = useState({
    recipientName: '', recipientPhone: '', originStationId: '',
    destStationId: '', weightKg: '1', declaredValue: '0',
    serviceType: 'station_station', paymentMode: 'credit_escrow',
    contentsCategory: 'general', urgency: 'standard', attested: false,
    recipientUserId: '', partnerReference: '', currency: 'USD',
    feeHandlingDest: true, feeInsurance: false,
  });

  const loadStations = useCallback(async () => {
    try {
      const res = await api.get('/parcels/stations');
      setStations(res.data.stations || []); clearSectionError('stations');
    } catch { markSectionError('stations'); }
  }, []);
  const loadMine = useCallback(async () => {
    try {
      const res = await api.get('/parcels/shipments/mine');
      setMine(res.data.shipments || []); setMineLoaded(true); clearSectionError('mine');
    } catch { markSectionError('mine'); }
  }, []);
  const loadOffers = useCallback(async () => {
    try {
      const res = await api.get('/parcels/driver/offers');
      setOffers(res.data.offers || []); setDriverBond(res.data || null);
      clearSectionError('offers');
    } catch { markSectionError('offers'); }
  }, []);
  const load = useCallback(async () => {
    await Promise.all([loadStations(), loadMine(), loadOffers()]);
  }, [loadStations, loadMine, loadOffers]);
  useEffect(() => { load(); }, [load]);

  const speak = (text) => {
    if (!assisted || !window.speechSynthesis) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = i18n.language === 'ht' ? 'fr-HT' : i18n.language;
    window.speechSynthesis.speak(u);
  };
  // One action at a time: a double click cannot double-create,
  // double-pay, or double-deliver.
  const run = async (fn, spoken) => {
    if (busy) return null;
    setBusy(true);
    setError(''); setNotice('');
    try {
      const out = await fn();
      setNotice(t('oxsteedParcels.success'));
      if (spoken) speak(spoken);
      await load();
      return out;
    } catch {
      setError(t('oxsteedParcels.error'));
      return null;
    } finally { setBusy(false); }
  };
  const payload = () => ({
    recipientName: form.recipientName,
    recipientPhone: form.recipientPhone || null,
    originStationId: form.originStationId || null,
    destStationId: form.destStationId || null,
    weightGrams: Math.max(1, Math.round(Number(form.weightKg || 0) * 1000)),
    declaredValueMinor: Math.max(0, Math.round(Number(form.declaredValue || 0) * 100)),
    serviceType: form.serviceType,
    paymentMode: form.paymentMode,
    contentsCategory: form.contentsCategory,
    urgency: form.urgency,
    prohibitedAttested: form.attested,
    recipientUserId: form.recipientUserId || null,
    partnerReference: form.partnerReference || null,
    recipientFeeKeys: form.paymentMode === 'recipient_credit' ? [
      ...(form.feeHandlingDest ? ['handling_dest'] : []),
      ...(form.feeInsurance ? ['insurance'] : []),
    ] : [],
    currency: form.currency,
  });
  const money = (minor, currency = 'USD') => new Intl.NumberFormat(
    i18n.language, { style: 'currency', currency }).format((minor || 0) / 100);
  const set = (key) => (e) => {
    idempotencyRef.current = null;
    setQuote(null);
    setForm((f) => ({
      ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value,
    }));
  };

  return (
    <main className={`oxsteed-verify-page${assisted ? ' assisted' : ''}`}>
      <h1>{t('oxsteedParcels.title')}</h1>
      <p>{t('oxsteedParcels.subtitle')}</p>
      <p>{t('oxsteedParcels.noCash')}</p>
      <p>{t('oxsteedParcels.recipientCodeOnly')}</p>
      <label>
        <input type="checkbox" checked={assisted}
          onChange={(e) => setAssisted(e.target.checked)} />
        {' '}{t('oxsteedParcels.assisted')}
      </label>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}

      <section className="verify-card">
        <h2>{t('oxsteedParcels.sendTitle')}</h2>
        {sectionErrors.stations && <SectionLoadError onRetry={loadStations} />}
        <div className="verify-form">
          <label>{t('oxsteedParcels.recipientName')}
            <input value={form.recipientName} onChange={set('recipientName')} /></label>
          <label>{t('oxsteedParcels.recipientPhone')}
            <input value={form.recipientPhone} onChange={set('recipientPhone')} /></label>
          <label>{t('oxsteedParcels.recipientAccountId')}
            <input value={form.recipientUserId} onChange={set('recipientUserId')} /></label>
          <label>{t('oxsteedParcels.originStation')}
            <select value={form.originStationId} onChange={set('originStationId')}>
              <option value="">{t('oxsteedParcels.chooseStation')}</option>
              {stations.map((s) => (
                <option key={s.id} value={s.id}>{s.name} ({s.country_code})</option>))}
            </select></label>
          <label>{t('oxsteedParcels.destStation')}
            <select value={form.destStationId} onChange={set('destStationId')}>
              <option value="">{t('oxsteedParcels.chooseStation')}</option>
              {stations.map((s) => (
                <option key={s.id} value={s.id}>{s.name} ({s.country_code})</option>))}
            </select></label>
          <label>{t('oxsteedParcels.weightKg')}
            <input type="number" min="0.1" step="0.1"
              value={form.weightKg} onChange={set('weightKg')} /></label>
          <label>{t('oxsteedParcels.currency')}
            <select value={form.currency} onChange={set('currency')}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select></label>
          <label>{t('oxsteedParcels.declaredValue', { currency: form.currency })}
            <input type="number" min="0" step="1"
              value={form.declaredValue} onChange={set('declaredValue')} /></label>
          <label>{t('oxsteedParcels.contentsCategory')}
            <select value={form.contentsCategory} onChange={set('contentsCategory')}>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>{t(`oxsteedParcels.category_${c}`)}</option>))}
            </select></label>
          <label>{t('oxsteedParcels.serviceType')}
            <select value={form.serviceType} onChange={set('serviceType')}>
              <option value="station_station">{t('oxsteedParcels.serviceStation')}</option>
              <option value="last_mile">{t('oxsteedParcels.serviceLastMile')}</option>
              <option value="diaspora_barrel">{t('oxsteedParcels.serviceDiaspora')}</option>
              <option value="merchant">{t('oxsteedParcels.serviceMerchant')}</option>
              <option value="document">{t('oxsteedParcels.serviceDocument')}</option>
              <option value="cold_chain">{t('oxsteedParcels.serviceColdChain')}</option>
            </select></label>
          <label>{t('oxsteedParcels.paymentMode')}
            <select value={form.paymentMode} onChange={set('paymentMode')}>
              <option value="credit_escrow">{t('oxsteedParcels.payEscrow')}</option>
              <option value="recipient_credit">{t('oxsteedParcels.payRecipient')}</option>
              <option value="prepaid_partner">{t('oxsteedParcels.payPrepaid')}</option>
            </select></label>
          {form.paymentMode === 'recipient_credit' && (
            <fieldset>
              <legend>{t('oxsteedParcels.namedFeesTitle')}</legend>
              <label>
                <input type="checkbox" checked={form.feeHandlingDest}
                  onChange={set('feeHandlingDest')} />
                {' '}{t('oxsteedParcels.feeHandlingDest')}</label>
              <label>
                <input type="checkbox" checked={form.feeInsurance}
                  onChange={set('feeInsurance')} />
                {' '}{t('oxsteedParcels.feeInsurance')}</label>
              <p>{t('oxsteedParcels.recipientConsentNote')}</p>
            </fieldset>)}
          {form.paymentMode === 'prepaid_partner' && (
            <>
              <label>{t('oxsteedParcels.partnerReference')}
                <input value={form.partnerReference} onChange={set('partnerReference')} /></label>
              <p>{t('oxsteedParcels.prepaidNote')}</p>
            </>)}
          <label>{t('oxsteedParcels.urgency')}
            <select value={form.urgency} onChange={set('urgency')}>
              <option value="standard">{t('oxsteedParcels.urgencyStandard')}</option>
              <option value="urgent">{t('oxsteedParcels.urgencyUrgent')}</option>
            </select></label>
          <label>
            <input type="checkbox" checked={form.attested} onChange={set('attested')} />
            {' '}{t('oxsteedParcels.attestation')}
          </label>
        </div>
        <div className="verify-actions">
          <button type="button" disabled={busy} onClick={() => run(async () => {
            const res = await api.post('/parcels/quote', payload());
            setQuote(res.data.quote);
          })}>{t('oxsteedParcels.getQuote')}</button>
          <button type="button" disabled={busy} onClick={() => run(async () => {
            if (!idempotencyRef.current) {
              idempotencyRef.current = `web-${Date.now()}-${Math.random().toString(36).slice(2)}`;
            }
            const res = await api.post('/parcels/shipments', {
              ...payload(), idempotencyKey: idempotencyRef.current,
            });
            idempotencyRef.current = null;
            setCreated(res.data);
            speak(t('oxsteedParcels.createdSpoken'));
          })}>{t('oxsteedParcels.sendButton')}</button>
        </div>
        {quote && (
          <div>
            {!quote.distanceKnown && <p>{t('oxsteedParcels.distanceUnknown')}</p>}
            <ul className="verify-list">
              <li><span>{t('oxsteedParcels.breakdownTransport')}</span>
                <span>{money(quote.baseMinor + quote.distanceMinor
                  + quote.weightMinor + quote.urgencyMinor, quote.currency)}</span></li>
              <li><span>{t('oxsteedParcels.breakdownHandling')}</span>
                <span>{money(quote.handlingOriginMinor
                  + quote.handlingDestMinor, quote.currency)}</span></li>
              <li><span>{t('oxsteedParcels.breakdownInsurance')}</span>
                <span>{money(quote.insuranceMinor, quote.currency)}</span></li>
            </ul>
          <p>{t('oxsteedParcels.quoteTotal', { total: money(quote.totalMinor, quote.currency) })}
            {' '}{t('oxsteedParcels.storageTerms', {
              days: quote.storageFreeDays,
              fee: money(quote.storageFeePerDayMinor, quote.currency),
            })}</p>
          </div>
        )}
        {created?.shipment && (
          <p>{t('oxsteedParcels.trackingCode')}: <strong>{created.shipment.tracking_code}</strong>
            {' '}{t('oxsteedParcels.recipientCodeOnly')}</p>
        )}
      </section>

      <section className="verify-card">
        <h2>{t('oxsteedParcels.trackTitle')}</h2>
        <div className="verify-form">
          <label>{t('oxsteedParcels.trackingCode')}
            <input value={trackCode} onChange={(e) => setTrackCode(e.target.value)} /></label>
        </div>
        <div className="verify-actions">
          <button type="button" disabled={busy} onClick={() => run(async () => {
            const res = await api.get(`/parcels/track/${encodeURIComponent(trackCode.trim())}`);
            setTracked(res.data);
          })}>{t('oxsteedParcels.trackButton')}</button>
        </div>
        {tracked?.shipment && (
          <div>
            <p>{tracked.shipment.tracking_code}: {t(`oxsteedParcels.status_${tracked.shipment.status}`)}</p>
            <ul className="verify-list">
              {tracked.custody.map((c, i) => (
                <li key={i}><span>{c.event_type}</span>
                  <span>{new Date(c.created_at).toLocaleString(i18n.language)}</span></li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className="verify-card">
        <h2>{t('oxsteedParcels.mineTitle')}</h2>
        <label>{t('oxsteedParcels.exceptionNote')}
          <input value={exceptionNote}
            onChange={(e) => setExceptionNote(e.target.value)} /></label>
        {sectionErrors.mine && <SectionLoadError onRetry={loadMine} />}
        {mineLoaded && mine.length === 0 && !sectionErrors.mine && <p>{t('oxsteedParcels.mineEmpty')}</p>}
        <ul className="verify-list">
          {mine.map((s) => (
            <li key={s.id}>
              <span>{s.tracking_code} · {t(`oxsteedParcels.status_${s.status}`)}
                {s.total_minor != null && (<>{' '}· {money(s.total_minor, s.currency)}</>)}
                {s.sender_reweigh_due_minor > 0 && (
                  <> · {t('oxsteedParcels.reweighDue', {
                    fee: money(s.sender_reweigh_due_minor, s.currency) })}</>)}
                {s.recipient_fee_minor > 0 && (
                  <> · {t('oxsteedParcels.recipientFeeDue', {
                    fee: money(s.recipient_fee_minor, s.currency) })}</>)}
                {s.payment_mode === 'prepaid_partner'
                  && s.prepaid_funded_minor < s.total_minor && (
                  <> · {t('oxsteedParcels.prepaidAwaiting')}</>)}
                {s.storage_fee_due_minor > 0 && (
                  <> · {t('oxsteedParcels.storageDue', {
                    fee: money(s.storage_fee_due_minor, s.currency) })}</>)}
              </span>
              <span className="verify-actions">
                {(() => {
                  const roles = s.roles || [];
                  const has = (...r) => r.some((x) => roles.includes(x));
                  const terminal = ['delivered', 'returned', 'cancelled', 'lost'].includes(s.status);
                  return (<>
                {has('recipient') && s.payment_mode === 'recipient_credit'
                  && !s.recipient_consent_at && !terminal && (
                  <button type="button" disabled={busy} onClick={() => run(
                    () => api.post(`/parcels/shipments/${s.id}/recipient-consent`,
                      { expectedAmountMinor: s.recipient_fee_minor }))}>
                    {t('oxsteedParcels.actionConsent', {
                      fee: money(s.recipient_fee_minor, s.currency) })}</button>)}
                {has('sender') && s.sender_reweigh_due_minor > 0 && !terminal && (
                  <button type="button" disabled={busy} onClick={() => run(
                    () => api.post(`/parcels/shipments/${s.id}/sender-consent`,
                      { expectedAmountMinor: s.sender_reweigh_due_minor }))}>
                    {t('oxsteedParcels.actionSenderConsent', {
                      fee: money(s.sender_reweigh_due_minor, s.currency) })}</button>)}
                {has('recipient') && !terminal && (
                  <button type="button" disabled={busy} onClick={() => run(async () => {
                    const res = await api.post(`/parcels/shipments/${s.id}/pickup-code`, {});
                    setMyCode((p) => ({ ...p, [s.id]: res.data.pickupCode }));
                  })}>{t('oxsteedParcels.actionPickupCode')}</button>)}
                {myCode[s.id] && (
                  <strong>{t('oxsteedParcels.yourPickupCode')}: {myCode[s.id]}</strong>)}
                {has('origin_station') && s.status === 'created' && (
                  <>
                    <input aria-label={t('oxsteedParcels.actualWeightKg')}
                      type="number" min="0.1" step="0.1"
                      placeholder={t('oxsteedParcels.actualWeightKg')}
                      value={actualWeights[s.id] || ''}
                      onChange={(e) => setActualWeights(
                        (p) => ({ ...p, [s.id]: e.target.value }))} />
                    <button type="button" disabled={busy} onClick={() => run(
                      () => api.post(`/parcels/shipments/${s.id}/intake`, {
                        actualWeightGrams: actualWeights[s.id]
                          ? Math.round(Number(actualWeights[s.id]) * 1000) : null,
                      }))}>{t('oxsteedParcels.actionIntake')}</button>
                  </>)}
                {s.pending_handoff && !s.pending_handoff_by_me
                  && has('driver', 'origin_station', 'dest_station') && (
                  <button type="button" disabled={busy} onClick={() => run(
                    () => api.post(`/parcels/shipments/${s.id}/confirm-handoff`, {}))}>
                    {t('oxsteedParcels.actionConfirmHandoff')}</button>)}
                {s.pending_handoff && s.pending_handoff_by_me && (
                  <span>{t('oxsteedParcels.pendingHandoffSelfRemedy')}</span>)}
                {s.pending_handoff && !s.pending_handoff_by_me && (
                  <span>{t('oxsteedParcels.pendingHandoff')}</span>)}
                {has('driver') && s.status === 'in_transit' && !s.pending_handoff && (
                  <button type="button" disabled={busy} onClick={() => run(
                    () => api.post(`/parcels/shipments/${s.id}/arrive`, {}))}>
                    {t('oxsteedParcels.actionArrive')}</button>)}
                {has('driver', 'dest_station') && s.status === 'at_dest_station'
                  && !s.pending_handoff && (
                  <button type="button" disabled={busy} onClick={() => run(
                    () => api.post(`/parcels/shipments/${s.id}/out-for-delivery`, {}))}>
                    {t('oxsteedParcels.actionOutForDelivery')}</button>)}
                {has('sender', 'recipient') && s.storage_fee_due_minor > 0 && (
                  <button type="button" disabled={busy} onClick={() => run(
                    () => api.post(`/parcels/shipments/${s.id}/pay-storage`, {}))}>
                    {t('oxsteedParcels.actionPayStorage')}</button>)}
                {has('driver', 'dest_station')
                  && ['at_dest_station', 'out_for_delivery'].includes(s.status)
                  && !s.pending_handoff && (
                  <>
                    <input aria-label={t('oxsteedParcels.pickupCode')}
                      value={pickupCodes[s.id] || ''}
                      onChange={(e) => setPickupCodes(
                        (p) => ({ ...p, [s.id]: e.target.value }))} />
                    <button type="button" disabled={busy} onClick={() => run(
                      () => api.post(`/parcels/shipments/${s.id}/deliver`,
                        { pickupCode: pickupCodes[s.id] || '' }))}>
                      {t('oxsteedParcels.actionDeliver')}</button>
                  </>)}
                {has('driver', 'origin_station', 'dest_station')
                  && ['dropped_off', 'in_transit', 'at_dest_station', 'out_for_delivery']
                    .includes(s.status) && (
                  <button type="button" disabled={busy} onClick={() => run(
                    () => api.post(`/parcels/shipments/${s.id}/exception`,
                      { note: exceptionNote }))}>
                    {t('oxsteedParcels.actionException')}</button>)}
                {has('driver', 'origin_station', 'dest_station')
                  && s.status === 'exception' && (
                  <>
                    <button type="button" disabled={busy} onClick={() => run(
                      () => api.post(`/parcels/shipments/${s.id}/resume-exception`, {}))}>
                      {t('oxsteedParcels.actionResume')}</button>
                    <button type="button" disabled={busy} onClick={() => run(
                      () => api.post(`/parcels/shipments/${s.id}/return`,
                        { note: exceptionNote }))}>
                      {t('oxsteedParcels.actionReturn')}</button>
                  </>)}
                {has('sender') && (s.status === 'created'
                  || (s.status === 'dropped_off'
                    && (s.sender_reweigh_due_minor > 0
                      || (s.payment_mode === 'prepaid_partner'
                        && s.prepaid_funded_minor < s.total_minor)))) && (
                  <button type="button" disabled={busy} onClick={() => run(
                    () => api.post(`/parcels/shipments/${s.id}/cancel`, {}))}>
                    {t('oxsteedParcels.actionCancel')}</button>)}
                  </>);
                })()}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="verify-card">
        <h2>{t('oxsteedParcels.driverTitle')}</h2>
        {sectionErrors.offers && <SectionLoadError onRetry={loadOffers} />}
        <p>{t('oxsteedParcels.driverBody')}</p>
        <p>{t('oxsteedParcels.stationOwnerDriverNote')}</p>
        <p>{t('oxsteedParcels.bondHeldNote')}</p>
        <p>{t('oxsteedParcels.bondSlashNote')}</p>
        {driverBond && driverBond.bondMinor != null && (
          <p>{t('oxsteedParcels.bondStatusLine', {
            bond: money(driverBond.bondMinor, driverBond.bondCurrency),
            reserved: money(driverBond.bondReservedMinor || 0,
              driverBond.bondCurrency),
            available: money(driverBond.bondAvailableMinor || 0,
              driverBond.bondCurrency),
          })}</p>)}
        {driverBond?.bondReductionBlocked && (
          <p role="alert">{t('oxsteedParcels.bondReductionBlocked')}</p>)}
        {(driverBond?.recentBondSlashes || []).length > 0 && (
          <>
            <h3>{t('oxsteedParcels.bondSlashedTitle')}</h3>
            <ul className="verify-list">
              {driverBond.recentBondSlashes.map((slash) => (
                <li key={slash.claim_id}><span>
                  {t('oxsteedParcels.bondSlashedLine', {
                    amount: money(slash.amount_minor, slash.currency),
                    tracking: slash.tracking_code,
                  })}</span></li>
              ))}
            </ul>
          </>)}
        <div className="verify-form">
          <label>{t('oxsteedParcels.bondAmount')}
            <input type="number" min="0" step="1" value={bond.amount}
              onChange={(e) => { bondIdempotencyRef.current = null; setBond((b) => ({ ...b, amount: e.target.value })); }} /></label>
          <label>{t('oxsteedParcels.bondCurrency')}
            <select value={bond.currency}
              onChange={(e) => { bondIdempotencyRef.current = null; setBond((b) => ({ ...b, currency: e.target.value })); }}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select></label>
        </div>
        <div className="verify-actions">
          <button type="button" disabled={busy} onClick={() => run(async () => {
            if (!bondIdempotencyRef.current) {
              bondIdempotencyRef.current = window.crypto?.randomUUID
                ? window.crypto.randomUUID() : `bond-${Date.now()}`;
            }
            await api.post('/parcels/driver/register', {
              vehicleType: 'moto',
              bondMinor: Math.max(0, Math.round(Number(bond.amount || 0) * 100)),
              bondCurrency: bond.currency,
              idempotencyKey: bondIdempotencyRef.current,
            });
            bondIdempotencyRef.current = null;
          })}>
            {t('oxsteedParcels.driverRegister')}</button>
        </div>
        <ul className="verify-list">
          {offers.map((o) => (
            <li key={o.id}>
              <span>{o.tracking_code} · {o.origin_station_name || ''}
                {' → '}{o.dest_station_name || ''}
                {' '}· {t('oxsteedParcels.driverPay', {
                  pay: money(o.driver_pay_minor, o.currency) })}
                {o.required_bond_minor > 0 && (
                  <> · {t('oxsteedParcels.requiredBond', {
                    bond: money(o.required_bond_minor, o.currency) })}</>)}</span>
              <button type="button" disabled={busy} onClick={() => run(
                () => api.post(`/parcels/shipments/${o.id}/driver-accept`, {}))}>
                {t('oxsteedParcels.driverAccept')}</button>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
