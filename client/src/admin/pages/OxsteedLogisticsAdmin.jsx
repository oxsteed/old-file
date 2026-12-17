import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import '../../pages/OxsteedVerifyPage.css';

// OxSteed Logistics admin (approved spec 2026-12-15, section 17):
// custody exceptions, claims queue, insurance pool, escrow held,
// pricing and kill switches without deploy. Switches ship ON.
export default function OxsteedLogisticsAdmin() {
  const { t } = useTranslation();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [attributions, setAttributions] = useState({});

  const load = useCallback(async () => {
    try {
      const res = await api.get('/parcels/admin/overview');
      setData(res.data);
    } catch { setError(t('oxsteedParcels.error')); }
  }, [t]);
  useEffect(() => { load(); }, [load]);
  const run = async (fn) => {
    if (busy) return;
    setBusy(true);
    setError(''); setNotice('');
    try { await fn(); setNotice(t('oxsteedParcels.success')); await load(); }
    catch (e) { setError(e?.response?.data?.error || t('oxsteedParcels.error')); }
    finally { setBusy(false); }
  };
  const switches = ['enabled', 'station_parcels_enabled', 'last_mile_enabled',
    'diaspora_enabled', 'merchant_enabled'];

  return (
    <main className="oxsteed-verify-admin">
      <h1>{t('oxsteedParcels.adminTitle')}</h1>
      <p>{t('oxsteedParcels.noCash')}</p>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {data && (
        <>
          <section className="verify-card">
            <h2>{t('oxsteedParcels.adminSwitches')}</h2>
            <ul className="verify-list">
              {switches.map((key) => (
                <li key={key}><span>{key}: {String(Boolean(data.config[key]))}</span>
                  <button type="button" disabled={busy} onClick={() => run(() => api.put(
                    '/parcels/admin/config', { key, value: !data.config[key] }))}>
                    {t('oxsteedParcels.adminToggle')}</button></li>
              ))}
            </ul>
          </section>
          <section className="verify-card">
            <h2>{t('oxsteedParcels.adminByStatus')}</h2>
            <ul className="verify-list">
              {data.byStatus.map((r) => (
                <li key={r.status}><span>{t(`oxsteedParcels.status_${r.status}`)}</span>
                  <span>{r.count}</span></li>
              ))}
            </ul>
            <h3>{t('oxsteedParcels.adminEscrowHeld')}</h3>
            <ul className="verify-list">
              {data.escrowHeld.map((r) => (
                <li key={r.currency}><span>{r.currency}</span>
                  <span>{r.held_minor} ({r.count})</span></li>
              ))}
            </ul>
            <h3>{t('oxsteedParcels.adminInsurancePool')}</h3>
            <ul className="verify-list">
              {data.insurancePool.map((r) => (
                <li key={r.currency}><span>{r.currency}</span>
                  <span>{t('oxsteedParcels.adminPoolLine', {
                    premiums: r.premiumsMinor, payouts: r.payoutsMinor,
                    forfeitures: r.bondForfeituresMinor || 0,
                    balance: r.balanceMinor, cap: r.capMinor,
                    partnerRefunds: r.partnerRefundsOwedMinor,
                  })}</span></li>
              ))}
            </ul>
          </section>
          <section className="verify-card">
            <h2>{t('oxsteedParcels.adminPrepaidTitle')}</h2>
            {(data.awaitingPrepaidFunding || []).length === 0
              && <p>{t('oxsteedParcels.adminNone')}</p>}
            <ul className="verify-list">
              {(data.awaitingPrepaidFunding || []).map((s) => (
                <li key={s.id}>
                  <span>{s.tracking_code} · {s.partner_reference}
                    {' '}· {s.shortfall_minor} {s.currency}</span>
                  <button type="button" disabled={busy} onClick={() => run(
                    () => api.post(
                      `/parcels/admin/shipments/${s.id}/confirm-prepaid`, {
                        partnerReference: s.partner_reference,
                        amountMinor: s.shortfall_minor,
                      }))}>
                    {t('oxsteedParcels.adminConfirmPrepaid')}</button>
                </li>
              ))}
            </ul>
          </section>
          <section className="verify-card">
            <h2>{t('oxsteedParcels.adminEscrowExitTitle')}</h2>
            {(data.escrowExitQueue || []).length === 0
              && <p>{t('oxsteedParcels.adminNone')}</p>}
            <ul className="verify-list">
              {(data.escrowExitQueue || []).map((s) => (
                <li key={s.id}>
                  <span>{s.tracking_code} · {t(`oxsteedParcels.status_${s.status}`)}
                    {' '}· {s.refundable_minor} {s.currency}</span>
                  <button type="button" disabled={busy} onClick={() => run(
                    () => api.post(
                      `/parcels/admin/shipments/${s.id}/resolve-escrow`, {}))}>
                    {t('oxsteedParcels.adminResolveEscrow')}</button>
                </li>
              ))}
            </ul>
          </section>
          <section className="verify-card">
            <h2>{t('oxsteedParcels.adminExceptions')}</h2>
            {data.exceptions.length === 0 && <p>{t('oxsteedParcels.adminNone')}</p>}
            <ul className="verify-list">
              {data.exceptions.map((s) => (
                <li key={s.id}><span>{s.tracking_code}</span>
                  <span>{s.service_type}</span></li>
              ))}
            </ul>
          </section>
          <section className="verify-card">
            <h2>{t('oxsteedParcels.adminClaims')}</h2>
            {data.openClaims.length === 0 && <p>{t('oxsteedParcels.adminNone')}</p>}
            <ul className="verify-list">
              {data.openClaims.map((c) => {
                const attribution = attributions[c.id] || '';
                const driverSupported = Boolean(c.bond_evidence
                  && c.bond_evidence.driverCustodySupported
                  && !c.bond_currency_mismatch);
                return (
                <li key={c.id}>
                  <span>{c.tracking_code} · {c.kind} · {c.amount_minor} {c.currency}
                    {c.kind === 'loss' && (
                      <> · {t('oxsteedParcels.adminBondEvidence', {
                        custodian: t(`oxsteedParcels.bondCustodian_${c.bond_evidence?.custodian || 'unknown'}`),
                        reserved: c.driver_bond_hold_minor || 0,
                        currency: c.currency,
                        slash: c.bond_slash_preview_minor || 0,
                      })}</>)}
                  </span>
                  {c.kind === 'loss' && (
                    <label>{t('oxsteedParcels.adminAttribution')}
                      <select value={attribution}
                        onChange={(e) => setAttributions((a) => ({
                          ...a, [c.id]: e.target.value }))}>
                        <option value="">{t('oxsteedParcels.adminAttributionChoose')}</option>
                        <option value="driver_custody" disabled={!driverSupported}>
                          {t('oxsteedParcels.attribution_driver_custody')}</option>
                        <option value="station_custody">
                          {t('oxsteedParcels.attribution_station_custody')}</option>
                        <option value="unattributed">
                          {t('oxsteedParcels.attribution_unattributed')}</option>
                        <option value="exculpated">
                          {t('oxsteedParcels.attribution_exculpated')}</option>
                      </select></label>)}
                  <span className="verify-actions">
                    <button type="button"
                      disabled={busy || (c.kind === 'loss' && !attribution)}
                      onClick={() => run(() => api.post(
                        `/parcels/admin/claims/${c.id}/decide`,
                        { approve: true, attribution: attribution || null }))}>
                      {t('oxsteedParcels.adminApproveClaim')}</button>
                    <button type="button" disabled={busy} onClick={() => run(() => api.post(
                      `/parcels/admin/claims/${c.id}/decide`,
                      { approve: false, attribution: attribution || null }))}>
                      {t('oxsteedParcels.adminDenyClaim')}</button>
                  </span>
                </li>
                );
              })}
            </ul>
          </section>
        </>
      )}
    </main>
  );
}
