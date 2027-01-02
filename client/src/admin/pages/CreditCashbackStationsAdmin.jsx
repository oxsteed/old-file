import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import { creditAdminScopeKey, creditAdminEpoch, creditAdminCurrent, parseExactMinor, parseUnsignedInteger, formatStationMoney, formatMicros, validCurrency } from '../lib/creditPolicySurface';
import '../../styles/CreditAdminExperience.css';
import '../../styles/CreditAdminPolicyPages.css';
import api from '../../api/axios';
import '../../pages/CreditCashbackStationsPage.css';
import SectionLoadError from '../../components/SectionLoadError';
import RetailSettlementReviewPanel from '../../components/businessHub/RetailSettlementReviewPanel';
import {sellerEvidenceText,sellerEvidenceComponents} from './retail/sellerEvidenceText';

// Admin: bonus liability, config/kill switch, stations, AML, complaints,
// bond escrow (collect on verify, release, forfeit), float lines,
// posted FX rates, and the monthly volume bonus run/report.
// Bond state shown is the honest escrow state, never just the
// required amount.
function toMinor(amount,currencyCode,allowZero=false){
  const parsed=parseExactMinor(amount,currencyCode,{allowZero,station:true});
  if(parsed===null){const e=new Error('invalid amount');e.code='invalid_amount';throw e;}
  return parsed;
}
const emptyVerification=()=>({bondAmount:'',bondCurrency:'',tier:'',trainingCompleted:false,identityVerified:false});
const emptyOutcome=()=>({parPricingHonored:null,receiptGiven:null,pinNotRequested:null,availabilityHonest:null});
export default function CreditCashbackStationsAdmin(){
 const {user}=useAuth();return <StationsAdminBody key={creditAdminScopeKey(user)} canReviewRetail={user?.role==='super_admin'}/>;
}
function StationsAdminBody({canReviewRetail}){
  const { t, i18n } = useTranslation('credit');
  const [report, setReport] = useState(null);
  const [stations, setStations] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [stationId, setStationId] = useState('');
  const [verify, setVerify] = useState(emptyVerification);
  const [suspendReason, setSuspendReason] = useState('');
  const [floatForm, setFloatForm] = useState({ amount: '', currencyCode: '' });
  const [forfeitReason, setForfeitReason] = useState('');
  const [fx, setFx] = useState({ baseCurrency: 'USD', quoteCurrency: 'HTG', rateMicros: '', spreadBps: '0' });
  const [periodMonth, setPeriodMonth] = useState('');
  const [liquidity, setLiquidity] = useState([]);
  const [mystery, setMystery] = useState([]);
  const [retailPayables, setRetailPayables] = useState([]);
  const [unattributedRetailOrders,setUnattributedRetailOrders]=useState(null);
  const sellerText=sellerEvidenceText(i18n.resolvedLanguage||i18n.language);
  const sellerParts=sellerEvidenceComponents(i18n.resolvedLanguage||i18n.language);
  const [mysteryOutcome,setMysteryOutcome]=useState(emptyOutcome);
  const [running,setRunning]=useState(false);
  const lock=useRef(false),alive=useRef(true),seqs=useRef({}),epoch=useRef(creditAdminEpoch()).current;
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;}},[]);
  const current=()=>alive.current&&creditAdminCurrent(epoch);
  const money=(v,c)=>formatStationMoney(v,c,i18n.language);
  // D-3131: each secondary read settles on its own; failure is named
  // with an exact retry, stale rows stay, never a false empty list.
  const [sectionErrors,setSectionErrors]=useState({});
  const [sectionReady,setSectionReady]=useState({});
  const markSectionError=name=>setSectionErrors(e=>({...e,[name]:true}));
  const clearSectionError=name=>setSectionErrors(e=>({...e,[name]:false}));
  const begin=name=>{const seq=(seqs.current[name]||0)+1;seqs.current[name]=seq;setSectionReady(r=>({...r,[name]:false}));return seq;};
  const matches=(name,seq)=>current()&&seqs.current[name]===seq;
  const done=name=>{clearSectionError(name);setSectionReady(r=>({...r,[name]:true}));};
  const readArray=v=>{if(!Array.isArray(v))throw new Error('read unavailable');return v;};
  const loadReport=useCallback(async()=>{
    const seq=begin('report');
    try{const {data}=await api.get('/credit-cashback/admin/report');if(!matches('report',seq))return;if(!data?.config)throw new Error('report unavailable');readArray(data.reconciliation);setReport(data);done('report');}
    catch{if(matches('report',seq))markSectionError('report');}
  },[]);
  const loadStations=useCallback(async()=>{
    const seq=begin('primary');
    try{const {data}=await api.get('/credit-cashback/admin/stations');if(!matches('primary',seq))return;for(const key of ['stations','floatLines','fxRates','volumeBonuses','amlFlags','complaints'])readArray(data?.[key]);setStations(data);done('primary');setStationId(id=>data.stations.some(s=>String(s.id)===String(id))?id:(data.stations[0]?.id??''));}
    catch{if(matches('primary',seq))markSectionError('primary');}
  },[]);
  const loadLiquidity=useCallback(async()=>{
    const seq=begin('liquidity');try{const x=await api.get('/credit-cashback/admin/liquidity-forecast');if(!matches('liquidity',seq))return;setLiquidity(readArray(x.data?.stations));done('liquidity');}catch{if(matches('liquidity',seq))markSectionError('liquidity');}
  },[]);
  const loadMystery=useCallback(async()=>{
    const seq=begin('mystery');try{const x=await api.get('/credit-cashback/admin/mystery-checks');if(!matches('mystery',seq))return;setMystery(readArray(x.data?.checks));done('mystery');}catch{if(matches('mystery',seq))markSectionError('mystery');}
  },[]);
  const loadRetailPayables=useCallback(async()=>{
    const seq=begin('retailPayables');try{const x=await api.get('/credit-cashback/admin/retail-seller-payables');if(!matches('retailPayables',seq))return;setRetailPayables(readArray(x.data?.sellers));setUnattributedRetailOrders(Number.isSafeInteger(x.data?.unattributedOrders)?x.data.unattributedOrders:null);done('retailPayables');}catch{if(matches('retailPayables',seq))markSectionError('retailPayables');}
  },[]);
  const load=useCallback(async()=>{await Promise.all([loadReport(),loadStations(),loadLiquidity(),loadMystery(),loadRetailPayables()]);},[loadReport,loadStations,loadLiquidity,loadMystery,loadRetailPayables]);
  useEffect(()=>{load();},[load]);
  const selectedStation=(stations?.stations||[]).find(s=>String(s.id)===String(stationId));
  const selectedReady=Boolean(selectedStation&&sectionReady.primary&&!sectionErrors.primary);
  const outcomeReady=Object.values(mysteryOutcome).every(value=>typeof value==='boolean');
  const [draftStationId,setDraftStationId]=useState('');
  useEffect(()=>{
    setVerify(emptyVerification());setFloatForm({amount:'',currencyCode:''});setForfeitReason('');setSuspendReason('');setMysteryOutcome(emptyOutcome());setDraftStationId(stationId);
  },[stationId]);
  const stationDraftReady=selectedReady&&String(draftStationId)===String(stationId);
  const run=async(fn)=>{
    if(lock.current||!current())return;
    lock.current=true;setRunning(true);setError('');setNotice('');
    try{await fn();if(current()){setNotice(t('cashback.success'));await load();}}
    catch(err){if(current())setError(t(err.code==='invalid_amount'?'cashback.invalidAdminExactAmount':'cashback.error'));}
    finally{lock.current=false;if(current())setRunning(false);}
  };
  const setEnabled=async enabled=>{
    if(!sectionReady.report||sectionErrors.report||typeof report?.config?.enabled!=='boolean')return;
    await run(()=>api.put('/credit-cashback/admin/config',{key:'enabled',value:enabled}));
  };
  const bondLabel = (s) => {const state={collected:'Collected',pending:'Pending',released:'Released',forfeited:'Forfeited'}[s.bond_state];return state?t(`cashback.bond${state}`):'—';};

  return (
    <main className="cashback-stations-admin credit-admin-experience ca-policy-page ca-station-admin">
      <header><h1 className="ca-heading">{t('cashback.adminTitle')}</h1><p className="ca-muted">{t('cashback.adminStationScope')}</p><button type="button" className="ca-secondary" onClick={load} disabled={running} data-track-private>{t('adminRefresh')}</button></header>
      {error && <p role="alert">{error}</p>}
      {sectionErrors.primary && <SectionLoadError compact onRetry={loadStations} />}
      {sectionErrors.report && <SectionLoadError compact onRetry={loadReport} />}
      {!sectionReady.report&&!sectionErrors.report&&<p role="status" className="ca-loading">{t('adminLoading')}</p>}
      {!sectionReady.primary&&!sectionErrors.primary&&<p role="status" className="ca-loading">{t('adminLoading')}</p>}
      {notice && <p role="status">{notice}</p>}
      <label>
        <input type="checkbox" disabled={running || !sectionReady.report || sectionErrors.report || typeof report?.config?.enabled!=='boolean'} checked={Boolean(report?.config?.enabled)}
          onChange={(e) => setEnabled(e.target.checked)} />
        {' '}{t('cashback.killSwitch')}
      </label>
      <h2>{t('cashback.liability')}</h2>
      <ul className="ca-policy-list">
        {(report?.reconciliation || []).map((r) => (
          <li key={r.currencyCode}>
            {r.currencyCode}: {t('cashback.spendable')} {money(r.lotsVestedMinor,r.currencyCode)} · {t('cashback.pending')} {money(r.lotsPendingMinor,r.currencyCode)}
            {r.pendingMatches===false && ` · ${t('cashback.error')}`}
          </li>
        ))}
      </ul>

      <h2>{t('cashback.stations')}</h2>
      <ul className="ca-policy-list">
        {(stations?.stations || []).map((s) => (
          <li key={s.id}>
            {s.name} · {s.country_code} · {s.tier} · {s.status} · {bondLabel(s)}
            {Number(s.bond_collected_minor) > 0
              ? ` · ${money(s.bond_collected_minor,s.bond_currency)}` : ''}
            {s.master_consent_state && s.master_consent_state !== 'none'
              ? ` · ${s.master_consent_state}` : ''}
          </li>
        ))}
      </ul>
      <label>{t('cashback.stationId')}
        <select value={stationId} disabled={running||!sectionReady.primary} onChange={(e)=>setStationId(e.target.value)} className="ca-input">
          {(stations?.stations || []).map((s) => (
            <option key={s.id} value={s.id}>{s.name} · {s.country_code} · {s.status}</option>
          ))}
        </select>
      </label>

      {selectedStation&&<section className="ca-card"><h2>{selectedStation.name}</h2><p>{t('cashback.bondAmount')}: <strong>{money(selectedStation.bond_minor,selectedStation.bond_currency)}</strong> · {bondLabel(selectedStation)}: <strong>{money(selectedStation.bond_collected_minor,selectedStation.bond_currency)}</strong></p><p className="ca-muted">{t('cashback.bondLeaveUnchanged')}</p></section>}
      <form className="ca-policy-form" onSubmit={(e) => {e.preventDefault();if(!stationDraftReady)return;run(async()=>{
        const bondCurrency=verify.bondCurrency||selectedStation.bond_currency;
        const bondMinor=verify.bondAmount.trim()===''?undefined:toMinor(verify.bondAmount,bondCurrency,true);
        if(!validCurrency(bondCurrency))throw new Error('invalid currency');
        await api.post('/credit-cashback/admin/stations/'+stationId+'/verify',{
          trainingCompleted:verify.trainingCompleted,identityVerified:verify.identityVerified,tier:verify.tier,
          ...(bondMinor!==undefined?{bondMinor}:{}),...(verify.bondCurrency?{bondCurrency}:{}),
        });setVerify(emptyVerification());
      });}}>
        <h3>{t('cashback.verifyStation')}</h3>
        <label>{t('cashback.bondAmount')}
          <input inputMode="decimal" value={verify.bondAmount}
            onChange={(e) => setVerify({ ...verify, bondAmount: e.target.value })} />
        </label>
        <label>{t('cashback.bondCurrency')}
          <input value={verify.bondCurrency} placeholder={selectedStation?.bond_currency??'—'} maxLength={3}
            onChange={(e) => setVerify({ ...verify, bondCurrency: e.target.value.toUpperCase() })} />
        </label>
        <label>{t('cashback.tier')}
          <select value={verify.tier} onChange={(e) => setVerify({ ...verify, tier: e.target.value })}>
            <option value="">{t('cashback.tier')}</option>
            <option value="starter">starter</option>
            <option value="station">station</option>
            <option value="master">master</option>
          </select>
        </label>
        <label>
          <input type="checkbox" checked={verify.trainingCompleted}
            onChange={(e) => setVerify({ ...verify, trainingCompleted: e.target.checked })} />
          {' '}{t('cashback.trainingCompleted')}
        </label>
        <label>
          <input type="checkbox" checked={verify.identityVerified}
            onChange={(e) => setVerify({ ...verify, identityVerified: e.target.checked })} />
          {' '}{t('cashback.identityVerified')}
        </label>
        <button type="submit" disabled={running||!stationDraftReady}>{t('cashback.verifyStation')}</button>
      </form>

      <form className="ca-policy-form" onSubmit={(e) => { e.preventDefault();if(!stationDraftReady)return; run(async () => {
        await api.post(`/credit-cashback/admin/stations/${stationId}/float`, {
          currencyCode: floatForm.currencyCode,
          limitMinor: toMinor(floatForm.amount,floatForm.currencyCode),
        });
      }); }}>
        <h3>{t('cashback.floatLines')}</h3>
        <ul className="ca-policy-list">
          {(stations?.floatLines || []).map((line) => (
            <li key={line.id}>
              {(stations?.stations||[]).find(s=>String(s.id)===String(line.station_id))?.name||line.station_id} · {line.currency_code} · {t('cashback.floatDrawn', {
                drawn: money(line.drawn_minor,line.currency_code), limit: money(line.limit_minor,line.currency_code),
              })} · {line.status}
              {line.status === 'frozen' && (
                <button type="button" disabled={running||!sectionReady.primary||sectionErrors.primary} onClick={() => run(async () => {
                  await api.post(`/credit-cashback/admin/stations/${line.station_id}/float/unfreeze`, {});
                })}>{t('cashback.unfreezeFloatLines')}</button>
              )}
            </li>
          ))}
        </ul>
        <label>{t('cashback.floatLimit')}
          <input inputMode="decimal" value={floatForm.amount}
            onChange={(e) => setFloatForm({ ...floatForm, amount: e.target.value })} required />
        </label>
        <label>{t('cashback.currency')}
          <input value={floatForm.currencyCode} maxLength={3}
            onChange={(e) => setFloatForm({ ...floatForm, currencyCode: e.target.value.toUpperCase() })} required />
        </label>
        <button type="submit" disabled={running||!stationDraftReady}>{t('cashback.createFloatLine')}</button>
        <button type="button" disabled={running||!sectionReady.primary||sectionErrors.primary} onClick={() => run(async () => {
          await api.post('/credit-cashback/admin/float-liability-backfill', {});
        })}>{t('cashback.backfillFloatLiability')}</button>
      </form>

      <div>
        <button type="button" disabled={running||!stationDraftReady} onClick={() => run(async () => {
          await api.post(`/credit-cashback/admin/stations/${stationId}/bond/release`, {});
        })}>{t('cashback.releaseBond')}</button>
        <label>{t('cashback.forfeitReason')}
          <input value={forfeitReason} onChange={(e) => setForfeitReason(e.target.value)} />
        </label>
        <button type="button" disabled={running||!stationDraftReady} onClick={() => run(async () => {
          await api.post(`/credit-cashback/admin/stations/${stationId}/bond/forfeit`, { reason: forfeitReason });
        })}>{t('cashback.forfeitBond')}</button>
      </div>

      <form className="ca-policy-form" onSubmit={(e) => { e.preventDefault();if(!stationDraftReady)return; run(async () => {
        await api.post(`/credit-cashback/admin/stations/${stationId}/suspend`, { reason: suspendReason });
      }); }}>
        <label>{t('cashback.suspendReason')}
          <input value={suspendReason} onChange={(e) => setSuspendReason(e.target.value)} />
        </label>
        <button type="submit" disabled={running||!stationDraftReady}>{t('cashback.suspend')}</button>
      </form>

      <form className="ca-policy-form" onSubmit={(e) => { e.preventDefault();if(!sectionReady.primary||sectionErrors.primary)return; run(async () => {
        const rate=parseUnsignedInteger(fx.rateMicros,{min:1,max:1000000000000}),spread=parseUnsignedInteger(fx.spreadBps,{max:1000});
        if(!validCurrency(fx.baseCurrency)||!validCurrency(fx.quoteCurrency)||fx.baseCurrency===fx.quoteCurrency||rate===null||spread===null)throw new Error('invalid rate');
        await api.put('/credit-cashback/admin/fx-rates', {
          baseCurrency: fx.baseCurrency, quoteCurrency: fx.quoteCurrency,
          rateMicros:rate,spreadBps:spread,
        });
      }); }}>
        <h3>{t('cashback.postedRates')}</h3>
        {sectionReady.primary&&!sectionErrors.primary&&!stations?.fxRates?.length && <p>{t('cashback.noPostedRates')}</p>}
        <ul className="ca-policy-list">
          {(stations?.fxRates || []).map((r) => (
            <li key={`${r.baseCurrency}-${r.quoteCurrency}`}>
              {t('cashback.fxRateLine', {
                base: r.baseCurrency, quote: r.quoteCurrency,
                rate: formatMicros(r.rateMicros), spread: r.spreadBps,
              })}
            </li>
          ))}
        </ul>
        <label>{t('cashback.fxBase')}
          <input value={fx.baseCurrency} maxLength={3}
            onChange={(e) => setFx({ ...fx, baseCurrency: e.target.value.toUpperCase() })} required />
        </label>
        <label>{t('cashback.fxQuote')}
          <input value={fx.quoteCurrency} maxLength={3}
            onChange={(e) => setFx({ ...fx, quoteCurrency: e.target.value.toUpperCase() })} required />
        </label>
        <label>{t('cashback.fxRateMicros')}
          <input inputMode="numeric" value={fx.rateMicros}
            onChange={(e) => setFx({ ...fx, rateMicros: e.target.value })} required />
        </label>
        <label>{t('cashback.fxSpreadBps')}
          <input inputMode="numeric" value={fx.spreadBps}
            onChange={(e) => setFx({ ...fx, spreadBps: e.target.value })} required />
        </label>
        <button type="submit" disabled={running||!sectionReady.primary}>{t('cashback.saveFxRate')}</button>
      </form>

      <form className="ca-policy-form" onSubmit={(e) => { e.preventDefault();if(!sectionReady.primary||sectionErrors.primary)return; run(async () => {
        await api.post('/credit-cashback/admin/volume-bonuses/run', {
          periodMonth: periodMonth || null,
        });
      }); }}>
        <h3>{t('cashback.volumeBonus')}</h3>
        <ul className="ca-policy-list">
          {(stations?.volumeBonuses || []).map((b) => (
            <li key={b.id}>
              {b.station_name} · {String(b.period_month).slice(0, 7)} · {b.currency_code}
              {' '}{money(b.bonus_minor,b.currency_code)} / {money(b.volume_minor,b.currency_code)}
            </li>
          ))}
        </ul>
        <label>{t('cashback.periodMonth')}
          <input value={periodMonth} placeholder="YYYY-MM"
            onChange={(e) => setPeriodMonth(e.target.value)} />
        </label>
        <button type="submit" disabled={running||!sectionReady.primary}>{t('cashback.runVolumeBonus')}</button>
      </form>

      <h3>{t('cashback.liquidityTitle')}</h3>
      {!sectionReady.liquidity&&!sectionErrors.liquidity&&<p role="status" className="ca-loading">{t('adminLoading')}</p>}
      {sectionErrors.liquidity && <SectionLoadError compact onRetry={loadLiquidity} />}
      <ul className="ca-policy-list">
        {liquidity.map((l) => (
          <li key={`${l.stationId}-${l.currencyCode}`}>
            {l.name} · {l.countryCode} · {money(l.availableMinor,l.currencyCode)}
            {' · '}{t(`cashback.liquidityRisk${{ critical: 'Critical', low: 'Low', ok: 'Ok', unknown: 'Unknown', surplus: 'Surplus' }[l.risk] || 'Unknown'}`)}
            {l.daysOfCover != null ? ` · ${t('cashback.liquidityDaysCover', { days: l.daysOfCover })}` : ''}
          </li>
        ))}
      </ul>

      <h3>{t('cashback.mysteryTitle')}</h3>
      {!sectionReady.mystery&&!sectionErrors.mystery&&<p role="status" className="ca-loading">{t('adminLoading')}</p>}
      {sectionErrors.mystery && <SectionLoadError compact onRetry={loadMystery} />}
      <button type="button" disabled={running||!stationDraftReady} onClick={() => run(async () => {
        await api.post('/credit-cashback/admin/mystery-checks', { stationId, kind: 'cash_in' });
      })}>{t('cashback.mysterySchedule')}</button>
      <div>
        {[['parPricingHonored', 'mysteryPar'], ['receiptGiven', 'mysteryReceipt'],
          ['pinNotRequested', 'mysteryPin'], ['availabilityHonest', 'mysteryAvailability']].map(([field, label]) => (
          <label key={field}>
            {t('cashback.'+label)}
            <select value={mysteryOutcome[field]===null?'':String(mysteryOutcome[field])} disabled={running} onChange={e=>setMysteryOutcome({...mysteryOutcome,[field]:e.target.value===''?null:e.target.value==='true'})}>
              <option value="">{t('cashback.reviewOutcome')}</option><option value="true">{t('cashback.adminYes')}</option><option value="false">{t('cashback.adminNo')}</option>
            </select>
          </label>
        ))}
      </div>
      <ul className="ca-policy-list">
        {mystery.map((c) => (
          <li key={c.id}>
            {c.station_name} · {c.kind}
            {' · '}{t(`cashback.mysteryStatus${{ scheduled: 'Scheduled', passed: 'Passed', failed: 'Failed' }[c.status] || 'Scheduled'}`)}
            {c.status === 'scheduled' && (
              <>{' '}<button type="button" disabled={running||!sectionReady.mystery||sectionErrors.mystery||!outcomeReady} onClick={() => run(async () => {
                await api.post(`/credit-cashback/admin/mystery-checks/${c.id}/record`, { outcome: mysteryOutcome });setMysteryOutcome(emptyOutcome());
              })}>{t('cashback.mysteryRecord')}</button></>
            )}
          </li>
        ))}
      </ul>

      <h3>{sellerText[0]}</h3>
      {!sectionReady.retailPayables&&!sectionErrors.retailPayables&&<p role="status" className="ca-loading">{t('adminLoading')}</p>}
      {sectionErrors.retailPayables && <SectionLoadError compact onRetry={loadRetailPayables} />}
      <p>{sellerText[8]}</p>
      {sectionReady.retailPayables&&<p>{sellerText[9]}: {unattributedRetailOrders??sellerText[7]}</p>}
      <ul className="ca-policy-list">
        {retailPayables.map((r) => (
          <li key={`${r.businessId}-${r.currencyCode}`}>
            <strong>{r.businessName || r.businessId}</strong> · {t('cashback.retailPayableOrders', { count: r.orders })}
            <dl>{[['grossMinor',1],['refundShareMinor',2],['retainedGrossMinor',3],['creditLedgerMinor',4],['manualMinor',5]].map(([key,index])=><React.Fragment key={key}><dt>{sellerText[index]}</dt><dd>{r[key]==null||(key==='manualMinor'&&!r.manualEvidenceKnown)?sellerText[7]:money(r[key],r.currencyCode)}</dd></React.Fragment>)}
            <dt>{sellerParts[0]}</dt><dd>{r.taxMinor==null?sellerText[7]:money(r.taxMinor,r.currencyCode)}</dd>
            <dt>{sellerParts[1]}</dt><dd>{r.shippingMinor==null?sellerText[7]:money(r.shippingMinor,r.currencyCode)}</dd>
            <dt>{sellerParts[2]}</dt><dd>{r.discountMinor==null||!r.discountFundingKnown?sellerText[7]:money(r.discountMinor,r.currencyCode)}</dd>
            <dt>{sellerParts[3]}</dt><dd>{r.platformFeeKnown?money(0,r.currencyCode):sellerText[7]}</dd>
            <dt>{sellerText[6]}</dt><dd>{r.reviewOrders??sellerText[7]}</dd></dl>
          </li>
        ))}
      </ul>

      {canReviewRetail&&<RetailSettlementReviewPanel admin/>}
      <h3>AML</h3>
      <ul className="ca-policy-list">{(stations?.amlFlags || []).map((f) => <li key={f.id}>{f.reason_code}</li>)}</ul>
      <ul className="ca-policy-list">{(stations?.complaints || []).map((c) => <li key={c.id}>{c.category}: {c.body || ''}</li>)}</ul>
    </main>
  );
}
