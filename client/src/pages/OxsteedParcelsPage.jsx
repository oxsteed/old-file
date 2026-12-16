import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import './OxsteedVerifyPage.css';

// OxSteed Logistics parcels (approved spec 2026-12-15, section 17).
// Station plus person is the address. Price is posted before
// confirm. Drivers never carry cash: Credit escrow, Credit at
// pickup, or prepaid. Pickup needs the single-use code.
export default function OxsteedParcelsPage() {
  const { t, i18n } = useTranslation();
  const [stations, setStations] = useState([]);
  const [mine, setMine] = useState([]);
  const [offers, setOffers] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [quote, setQuote] = useState(null);
  const [created, setCreated] = useState(null);
  const [trackCode, setTrackCode] = useState('');
  const [tracked, setTracked] = useState(null);
  const [pickupCodes, setPickupCodes] = useState({});
  const [assisted, setAssisted] = useState(false);
  const [form, setForm] = useState({
    recipientName: '', recipientPhone: '', originStationId: '',
    destStationId: '', weightKg: '1', declaredValue: '0',
    serviceType: 'station_station', paymentMode: 'credit_escrow',
    contentsCategory: 'general', urgency: 'standard', attested: false,
    recipientUserId: '', partnerReference: '',
  });

  const load = useCallback(async () => {
    try {
      const [st, my] = await Promise.all([
        api.get('/parcels/stations').then((r) => r.data.stations || []),
        api.get('/parcels/shipments/mine').then((r) => r.data.shipments || []),
      ]);
      setStations(st); setMine(my);
      const off = await api.get('/parcels/driver/offers').catch(() => null);
      setOffers(off?.data?.offers || []);
    } catch { setError(t('oxsteedParcels.error')); }
  }, [t]);
  useEffect(() => { load(); }, [load]);

  const speak = (text) => {
    if (!assisted || !window.speechSynthesis) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = i18n.language === 'ht' ? 'fr-HT' : i18n.language;
    window.speechSynthesis.speak(u);
  };
  const run = async (fn, spoken) => {
    setError(''); setNotice('');
    try {
      const out = await fn();
      setNotice(t('oxsteedParcels.success'));
      if (spoken) speak(spoken);
      await load();
      return out;
    } catch (e) {
      setError(e?.response?.data?.error || t('oxsteedParcels.error'));
      return null;
    }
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
    currency: 'USD',
  });
  const money = (minor, currency = 'USD') => new Intl.NumberFormat(
    i18n.language, { style: 'currency', currency }).format((minor || 0) / 100);
  const set = (key) => (e) => setForm((f) => ({
    ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value,
  }));

  return (
    <main className={`oxsteed-verify-page${assisted ? ' assisted' : ''}`}>
      <h1>{t('oxsteedParcels.title')}</h1>
      <p>{t('oxsteedParcels.subtitle')}</p>
      <p>{t('oxsteedParcels.noCash')}</p>
      <label>
        <input type="checkbox" checked={assisted}
          onChange={(e) => setAssisted(e.target.checked)} />
        {' '}{t('oxsteedParcels.assisted')}
      </label>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}

      <section className="verify-card">
        <h2>{t('oxsteedParcels.sendTitle')}</h2>
        <div className="verify-form">
          <label>{t('oxsteedParcels.recipientName')}
            <input value={form.recipientName} onChange={set('recipientName')} /></label>
          <label>{t('oxsteedParcels.recipientPhone')}
            <input value={form.recipientPhone} onChange={set('recipientPhone')} /></label>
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
          <label>{t('oxsteedParcels.declaredValue')}
            <input type="number" min="0" step="1"
              value={form.declaredValue} onChange={set('declaredValue')} /></label>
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
            <label>{t('oxsteedParcels.recipientAccountId')}
              <input value={form.recipientUserId} onChange={set('recipientUserId')} /></label>)}
          {form.paymentMode === 'prepaid_partner' && (
            <label>{t('oxsteedParcels.partnerReference')}
              <input value={form.partnerReference} onChange={set('partnerReference')} /></label>)}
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
          <button type="button" onClick={() => run(async () => {
            const res = await api.post('/parcels/quote', payload());
            setQuote(res.data.quote);
          })}>{t('oxsteedParcels.getQuote')}</button>
          <button type="button" onClick={() => run(async () => {
            const res = await api.post('/parcels/shipments', {
              ...payload(),
              idempotencyKey: `web-${Date.now()}-${Math.random().toString(36).slice(2)}`,
            });
            setCreated(res.data);
            speak(t('oxsteedParcels.createdSpoken'));
          })}>{t('oxsteedParcels.sendButton')}</button>
        </div>
        {quote && (
          <p>{t('oxsteedParcels.quoteTotal', { total: money(quote.totalMinor, quote.currency) })}
            {' '}{t('oxsteedParcels.storageTerms', {
              days: quote.storageFreeDays,
              fee: money(quote.storageFeePerDayMinor, quote.currency),
            })}</p>
        )}
        {created?.shipment && (
          <p>{t('oxsteedParcels.trackingCode')}: <strong>{created.shipment.tracking_code}</strong>
            {created.pickupCode && (
              <> {t('oxsteedParcels.pickupCodeOnce')}: <strong>{created.pickupCode}</strong></>)}
          </p>
        )}
      </section>

      <section className="verify-card">
        <h2>{t('oxsteedParcels.trackTitle')}</h2>
        <div className="verify-form">
          <label>{t('oxsteedParcels.trackingCode')}
            <input value={trackCode} onChange={(e) => setTrackCode(e.target.value)} /></label>
        </div>
        <div className="verify-actions">
          <button type="button" onClick={() => run(async () => {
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
        {mine.length === 0 && <p>{t('oxsteedParcels.mineEmpty')}</p>}
        <ul className="verify-list">
          {mine.map((s) => (
            <li key={s.id}>
              <span>{s.tracking_code} · {t(`oxsteedParcels.status_${s.status}`)}
                {' '}· {money(s.total_minor, s.currency)}
                {s.storage_fee_due_minor > 0 && (
                  <> · {t('oxsteedParcels.storageDue', {
                    fee: money(s.storage_fee_due_minor, s.currency) })}</>)}
              </span>
              <span className="verify-actions">
                {s.status === 'created' && (
                  <button type="button" onClick={() => run(
                    () => api.post(`/parcels/shipments/${s.id}/intake`, {}))}>
                    {t('oxsteedParcels.actionIntake')}</button>)}
                {s.status === 'in_transit' && (
                  <button type="button" onClick={() => run(
                    () => api.post(`/parcels/shipments/${s.id}/arrive`, {}))}>
                    {t('oxsteedParcels.actionArrive')}</button>)}
                {s.status === 'at_dest_station' && (
                  <button type="button" onClick={() => run(
                    () => api.post(`/parcels/shipments/${s.id}/out-for-delivery`, {}))}>
                    {t('oxsteedParcels.actionOutForDelivery')}</button>)}
                {s.storage_fee_due_minor > 0 && (
                  <button type="button" onClick={() => run(
                    () => api.post(`/parcels/shipments/${s.id}/pay-storage`, {}))}>
                    {t('oxsteedParcels.actionPayStorage')}</button>)}
                {['at_dest_station', 'out_for_delivery'].includes(s.status) && (
                  <>
                    <input aria-label={t('oxsteedParcels.pickupCode')}
                      value={pickupCodes[s.id] || ''}
                      onChange={(e) => setPickupCodes(
                        (p) => ({ ...p, [s.id]: e.target.value }))} />
                    <button type="button" onClick={() => run(
                      () => api.post(`/parcels/shipments/${s.id}/deliver`,
                        { pickupCode: pickupCodes[s.id] || '' }))}>
                      {t('oxsteedParcels.actionDeliver')}</button>
                  </>)}
                {s.status === 'created' && (
                  <button type="button" onClick={() => run(
                    () => api.post(`/parcels/shipments/${s.id}/cancel`, {}))}>
                    {t('oxsteedParcels.actionCancel')}</button>)}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="verify-card">
        <h2>{t('oxsteedParcels.driverTitle')}</h2>
        <p>{t('oxsteedParcels.driverBody')}</p>
        <div className="verify-actions">
          <button type="button" onClick={() => run(
            () => api.post('/parcels/driver/register', { vehicleType: 'moto' }))}>
            {t('oxsteedParcels.driverRegister')}</button>
        </div>
        <ul className="verify-list">
          {offers.map((o) => (
            <li key={o.id}>
              <span>{o.tracking_code} · {o.origin_station_name || ''}
                {' → '}{o.dest_station_name || ''}
                {' '}· {t('oxsteedParcels.driverPay', {
                  pay: money(o.driver_pay_minor, o.currency) })}</span>
              <button type="button" onClick={() => run(
                () => api.post(`/parcels/shipments/${o.id}/driver-accept`, {}))}>
                {t('oxsteedParcels.driverAccept')}</button>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
