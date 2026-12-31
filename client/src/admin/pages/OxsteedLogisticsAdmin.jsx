import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import '../../pages/OxsteedVerifyPage.css';
import '../../styles/logistics/LogisticsAdminExperience.css';
import { useAuth } from '../../hooks/useAuth';
import { parseMinorAmount } from '../../pages/logistics/logisticsFinanceDisplay';
import { getCreditMinorUnits } from '../../lib/creditCurrency';
import ConfirmDialog from '../lib/ConfirmDialog';
import LogisticsStatusPill from '../../components/logistics/LogisticsStatusPill';
import MailOperationsAdmin from '../../pages/oxsteed-mail/MailOperationsAdmin';

// OxSteed Logistics admin (approved spec 2026-12-15, section 17):
// custody exceptions, claims queue, insurance pool, escrow held,
// pricing and kill switches without deploy. Switches ship ON.
function parcelAmount(value,currency,locale){
  const cents=parseMinorAmount(value);
  if(cents===null||typeof currency!=='string'||!/^[A-Z]{3}$/.test(currency))return '—';
  const decimals=getCreditMinorUnits(currency),scale=10n**BigInt(decimals),magnitude=cents<0n?-cents:cents;
  const integer=magnitude/scale, fraction=magnitude%scale;
  const fmt=new Intl.NumberFormat(locale,{style:'currency',currency,currencyDisplay:'code',minimumFractionDigits:decimals,maximumFractionDigits:decimals});
  const digits=decimals?new Intl.NumberFormat(locale,{useGrouping:false,minimumIntegerDigits:decimals}).format(Number(fraction)):'';
  return fmt.formatToParts(cents<0n?(integer===0n?-0:-integer):integer).map(part=>part.type==='fraction'?digits:part.value).join('');
}
export default function OxsteedLogisticsAdmin() {
  const {user}=useAuth();return <ParcelAdminWorkspace key={JSON.stringify([user?.id,user?.role])}/>;
}
function ParcelAdminWorkspace() {
  const { t,i18n } = useTranslation();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading,setLoading]=useState(true);
  const [confirmation,setConfirmation]=useState(null);
  const [attributions, setAttributions] = useState({});
  const epoch=useRef(0),live=useRef(true),lock=useRef(false),currentData=useRef(null);
  const money=(value,currency)=>parcelAmount(value,currency,i18n.language);
  const load = useCallback(async () => {
    if(!live.current)return;
    const token=++epoch.current;setLoading(true);setError('');currentData.current=null;setData(null);setAttributions({});
    try {
      const res = await api.get('/parcels/admin/overview');
      if(!live.current||token!==epoch.current)return;
      const d=res?.data;
      if(!d?.config||!['byStatus','escrowHeld','insurancePool','exceptions','openClaims'].every(k=>Array.isArray(d[k])))throw Error('Unavailable overview');
      currentData.current=d;setData(d);
    } catch {if(live.current&&token===epoch.current)setError(t('oxsteedParcels.error'));}
    finally{if(live.current&&token===epoch.current)setLoading(false);}
  }, [t]);
  useEffect(() => {live.current=true;load();return()=>{live.current=false;epoch.current++;currentData.current=null;};}, [load]);
  const run = async (fn,label,detail) => {
    if(lock.current||!currentData.current||loading)return;
    setConfirmation({fn,label,detail,source:currentData.current});
  };
  const confirm=async()=>{
    if(lock.current||!confirmation||confirmation.source!==currentData.current)return;
    const {fn}=confirmation;setConfirmation(null);lock.current=true;setBusy(true);setError('');setNotice('');
    try { await fn();if(live.current){setNotice(t('oxsteedParcels.success'));await load();} }
    catch {if(live.current){setError(t('oxsteedParcels.error'));currentData.current=null;setData(null);}}
    finally {lock.current=false;if(live.current)setBusy(false);}
  };
  const switches = ['enabled', 'station_parcels_enabled', 'last_mile_enabled',
    'diaspora_enabled', 'merchant_enabled', 'mail_boxes_enabled'];

  return (
    <main className="oxsteed-verify-admin logistics-experience logistics-operator logistics-admin-experience parcel-admin-experience">
      <h1>{t('oxsteedParcels.adminTitle')}</h1>
      <p>{t('oxsteedParcels.noCash')}</p>
      {loading&&<p className="lx-loading" role="status">{t('logistics.modal.loading')}</p>}
      {error && <div role="alert" className="lx-data-error-banner"><p>{error}</p><button type="button" className="lx-btn-secondary" disabled={busy} onClick={load}>{t('logistics.workspace.dataError.retry')}</button></div>}
      {notice && <p role="status">{notice}</p>}
      {data && (
        <>
          <section className="verify-card">
            <h2>{t('oxsteedParcels.adminSwitches')}</h2>
            <ul className="verify-list">
              {switches.map((key) => (
                <li key={key}><span>{t(key==='mail_boxes_enabled'?'oxsteedMail.title':`oxsteedParcels.adminSwitchLabel.${key}`)}: <LogisticsStatusPill status={data.config[key]===true?'active':data.config[key]===false?'paused':null}/></span>
                  <button type="button" className="lx-btn-secondary" disabled={busy||typeof data.config[key]!=='boolean'} onClick={() => run(() => api.put(
                    '/parcels/admin/config', { key, value: !data.config[key] }),t(data.config[key]?'oxsteedParcels.adminDisable':'oxsteedParcels.adminEnable'),t(key==='mail_boxes_enabled'?'oxsteedMail.title':`oxsteedParcels.adminSwitchLabel.${key}`)+' → '+t(data.config[key]?'logistics.adminControl.pricing.inactive':'logistics.adminControl.pricing.active'))}>
                    {t(data.config[key]?'oxsteedParcels.adminDisable':'oxsteedParcels.adminEnable')}</button></li>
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
                  <span>{money(r.held_minor,r.currency)} ({r.count??'—'})</span></li>
              ))}
            </ul>
            <h3>{t('oxsteedParcels.adminInsurancePool')}</h3>
            <ul className="verify-list">
              {data.insurancePool.map((r) => (
                <li key={r.currency}><span>{r.currency}</span>
                  <span>{t('oxsteedParcels.adminPoolLine', {
                    premiums: money(r.premiumsMinor,r.currency), payouts: money(r.payoutsMinor,r.currency),
                    forfeitures: money(r.bondForfeituresMinor,r.currency),
                    balance: money(r.balanceMinor,r.currency), cap: money(r.capMinor,r.currency),
                    partnerRefunds: money(r.partnerRefundsOwedMinor,r.currency),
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
                    {' '}· {money(s.shortfall_minor,s.currency)}</span>
                  <button type="button" className="lx-btn-secondary" disabled={busy||!Number.isSafeInteger(Number(s.shortfall_minor))||Number(s.shortfall_minor)<=0||!s.partner_reference} onClick={() => run(
                    () => api.post(
                      `/parcels/admin/shipments/${s.id}/confirm-prepaid`, {
                        partnerReference: s.partner_reference,
                        amountMinor: s.shortfall_minor,
                      }),t('oxsteedParcels.adminConfirmPrepaid'),s.tracking_code+' · '+money(s.shortfall_minor,s.currency))}>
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
                    {' '}· {money(s.refundable_minor,s.currency)}</span>
                  <button type="button" className="lx-btn-secondary" disabled={busy} onClick={() => run(
                    () => api.post(
                      `/parcels/admin/shipments/${s.id}/resolve-escrow`, {}),t('oxsteedParcels.adminResolveEscrow'),s.tracking_code+' · '+money(s.refundable_minor,s.currency))}>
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
                  <span>{c.tracking_code} · {c.kind} · {money(c.amount_minor,c.currency)}
                    {c.kind === 'loss' && (
                      <> · {t('oxsteedParcels.adminBondEvidence', {
                        custodian: t(`oxsteedParcels.bondCustodian_${c.bond_evidence?.custodian || 'unknown'}`),
                        reserved: money(c.driver_bond_hold_minor,c.currency),
                        slash: money(c.bond_slash_preview_minor,c.currency),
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
                    <button type="button" className="lx-btn-primary"
                      disabled={busy || (c.kind === 'loss' && (!attribution||(attribution==='driver_custody'&&!driverSupported)))}
                      onClick={() => run(() => api.post(
                        `/parcels/admin/claims/${c.id}/decide`,
                        { approve: true, attribution: attribution || null }),t('oxsteedParcels.adminApproveClaim'),c.tracking_code+' · '+money(c.amount_minor,c.currency)+' · '+(attribution||'—'))}>
                      {t('oxsteedParcels.adminApproveClaim')}</button>
                    <button type="button" className="lx-btn-secondary" disabled={busy} onClick={() => run(() => api.post(
                      `/parcels/admin/claims/${c.id}/decide`,
                      { approve: false, attribution: attribution || null }),t('oxsteedParcels.adminDenyClaim'),c.tracking_code+' · '+money(c.amount_minor,c.currency))}>
                      {t('oxsteedParcels.adminDenyClaim')}</button>
                  </span>
                </li>
                );
              })}
            </ul>
          </section>
        </>
      )}
      <MailOperationsAdmin />
      <ConfirmDialog open={!!confirmation} title={confirmation?.label} message={confirmation?.detail} confirmLabel={confirmation?.label} onConfirm={confirm} onClose={()=>setConfirmation(null)} danger/>
    </main>
  );
}
