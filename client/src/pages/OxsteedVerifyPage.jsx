import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import '../styles/ExploreExperience.css';
import './OxsteedVerifyPage.css';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch.js';
import { normalizeCurrency } from '../shared/money.js';
import { moneyMinor } from '../lib/moneyExact.js';
import { pinErrorMessage } from '../components/pins/StationPinForm';
import QRCodeStyling from 'qr-code-styling';
import PinSettingsSection from '../components/pins/PinSettingsSection';
import { Link } from 'react-router-dom';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';

// OxSteed Verify identity center (approved spec 2026-12-15).
// Tier, credential, consent receipts, revoke and delete, trusted
// person, recovery. Plainly not government identification, stated
// on the page and in every credential claim. Assisted mode speaks
// the summary before confirming, Creole first via the ht locale.
export default function OxsteedVerifyPage() {
  const {user}=useAuth();
  const epoch=currentAuthEpoch();
  return <VerifyWorkspace key={`${user?.id??'none'}:${epoch}`} accountId={user?.id} epoch={epoch}/>;
}

function CredentialQr({token}) {
  const target=useRef(null);
  useEffect(()=>{
    const node=target.current;
    if(!node||!token)return undefined;
    node.replaceChildren();
    new QRCodeStyling({width:220,height:220,data:token}).append(node);
    return ()=>node.replaceChildren();
  },[token]);
  return <div className="verify-qr" ref={target}/>;
}

const listPayload=(response,key)=> {
  if(!Array.isArray(response?.data?.[key])||response.data[key].some(row=>!row||typeof row!=='object'||!row.id))throw Error('Unrecognized verification list');
  return response.data[key];
};
const queuePayload=(response,key)=>{
  const stations=listPayload(response,'stations'),items=listPayload(response,key);
  if(stations.some(station=>!station?.id||typeof station.name!=='string')||items.some(item=>!item?.id))throw Error('Unrecognized station queue');
  return {stations,[key]:items};
};
const knownMoney=(value,currency)=>Number.isSafeInteger(value)&&value>=0&&!!normalizeCurrency(currency);

function VerifyWorkspace({accountId,epoch}) {
  const { t, i18n } = useTranslation();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading,setLoading]=useState(true),[loadError,setLoadError]=useState(false),[busy,setBusy]=useState(false);
  const [stationPrinted,setStationPrinted]=useState(null);
  const active=useRef(true), generation=useRef(0), lock=useRef(false), lookupGeneration=useRef(0);
  const stationLookupRef=useRef('');
  const current=useCallback(()=>active.current&&!!accountId&&isCurrentAuthEpoch(epoch),[accountId,epoch]);
  const safePost=async(url,body)=>{
    if(!current())throw Error('Session changed');
    const result=await api.post(url,body);
    if(!current())throw Error('Session changed');
    return result;
  };
  const [assisted, setAssisted] = useState(false);
  // D-2968: no false country default; the person states their own.
  const [form, setForm] = useState({ dateOfBirth: '', displayName: '', countryCode: '' });
  const [issued, setIssued] = useState(null);
  const [verifyToken, setVerifyToken] = useState('');
  const [verifyResult, setVerifyResult] = useState(null);
  const [trustedId, setTrustedId] = useState('');
  const [recovery, setRecovery] = useState({ oxsteedId: '', method: 'station_procedure', pin: '' });
  const [decideCred, setDecideCred] = useState({ currentPassword: '', totpCode: '' });
  const [recoveryRequests, setRecoveryRequests] = useState([]);
  const [secondaryError, setSecondaryError] = useState(false);
  const [stationQueue, setStationQueue] = useState({ stations: [], requests: [] });
  const [stationLookupId, setStationLookupId] = useState('');
  const [stationSearched, setStationSearched] = useState(false);
  const [stationLoading,setStationLoading]=useState(false);
  const [stationError,setStationError]=useState(false);
  const [stationDecide, setStationDecide] = useState({
    stationId: '', note: '', currentPassword: '', totpCode: '',
  });
  const [printStationId, setPrintStationId] = useState('');
  const [printJobs, setPrintJobs] = useState([]);
  const [printQueue, setPrintQueue] = useState({ stations: [], jobs: [] });
  const [printCred, setPrintCred] = useState({ currentPassword: '', totpCode: '' });
  const [paymentCollected, setPaymentCollected] = useState({});
  const [assistedSettle, setAssistedSettle] = useState({
    sessionId: '', referralCode: '', oxsteedId: '',
  });
  const [tier3, setTier3] = useState({
    kind: 'business', evidenceRef: '', stationId: '',
    bondAttested: false, trainingAttested: false,
  });

  const load = useCallback(async () => {
    if(!current())return;
    const seq=++generation.current;
    lookupGeneration.current++;
    setLoading(true);setLoadError(false);setSecondaryError(false);
    setStationPrinted(null);setStationQueue(prev=>({...prev,requests:[]}));
    setStationSearched(false);setStationLoading(false);setStationError(false);
    setPaymentCollected({});setStationDecide(p=>({...p,stationId:'',currentPassword:'',totpCode:''}));
    setPrintCred({currentPassword:'',totpCode:''});setDecideCred({currentPassword:'',totpCode:''});
    const done=()=>current()&&generation.current===seq;
    const primary=api.get('/verify/me').then(res=>{
      const value=res.data;
      if(!value||!Object.hasOwn(value,'identity')||!value.capabilities||typeof value.capabilities!=='object'||Array.isArray(value.capabilities)
        || (value.identity!==null&&(!value.identity.id||!value.identity.oxsteedId||typeof value.identity.recoveryPinSet!=='boolean'||!Array.isArray(value.consents)||!Array.isArray(value.credentials)||!Array.isArray(value.trustedPersons))))throw Error('Unrecognized identity');
      return value;
    });
    const results=await Promise.allSettled([
      primary,
      api.get('/verify/recovery').then(res=>listPayload(res,'requests')),
      api.get('/verify/print-jobs').then(res=>listPayload(res,'jobs')),
      api.get('/verify/print-jobs/station-queue').then(res=>queuePayload(res,'jobs')),
      api.get('/verify/recovery/station-pending').then(res=>queuePayload(res,'requests')),
    ]);
    if(!done())return;
    const [identityRead,rec,jobs,queue,station]=results;
    if(identityRead.status==='fulfilled')setData(identityRead.value);
    else {setData(null);setLoadError(true);setIssued(null);setStationPrinted(null);}
    setRecoveryRequests(rec.status==='fulfilled'?rec.value:[]);
    setPrintJobs(jobs.status==='fulfilled'?jobs.value:[]);
    setPrintQueue(queue.status==='fulfilled'?queue.value:{stations:[],jobs:[]});
    if(station.status==='fulfilled'){
      // Discovery endpoint without an ID authorizes stations only. Never
      // expose an unexpected browsable list of other people's requests.
      setStationQueue({stations:station.value.stations,requests:[]});
      setStationDecide(prev=>({...prev,stationId:station.value.stations[0]?.id||''}));
    }else setStationQueue({stations:[],requests:[]});
    setSecondaryError(results.slice(1).some(r=>r.status==='rejected'));
    setLoading(false);
  },[current]);
  useEffect(()=>{
    active.current=true;load();
    return ()=>{active.current=false;generation.current++;lookupGeneration.current++;};
  },[load]);

  const speak = (text) => {
    if (!assisted || !window.speechSynthesis) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = i18n.language === 'ht' ? 'fr-HT' : i18n.language;
    window.speechSynthesis.speak(u);
  };
  const run = async (fn, spoken) => {
    if(!current()||lock.current||loading)return null;
    lock.current=true;setBusy(true);setError('');setNotice('');
    try {
      const out=await fn();
      if(!current())return null;
      setNotice(t('oxsteedVerify.success'));
      if(spoken)speak(spoken);
      await load();
      return current()?out:null;
    } catch(e) {
      if(current()){
        const code=e?.response?.data?.code||e?.response?.data?.error?.code;
        const detail=e?.response?.data?.error;
        setError(e?.response?.status===429||(typeof code==='string'&&/reauth|password|totp|rate_limit/i.test(code))?pinErrorMessage(t,e):typeof detail==='string'?detail:t('oxsteedVerify.error'));
        // A multi-step consent or write may have partly succeeded: refresh
        // current authoritative records instead of leaving stale controls.
        await load();
      }
      return null;
    } finally {lock.current=false;if(current())setBusy(false);}
  };

  const identity = data?.identity;
  // D-2968: enrollment validates age on the client exactly as the server
  // age gate does (adults only, plausible date), and the submit stays
  // disabled until the form can actually complete.
  const dobDate = form.dateOfBirth ? new Date(`${form.dateOfBirth}T00:00:00Z`) : null;
  const dobAge = dobDate && !Number.isNaN(dobDate.getTime()) ? (() => {
    const now = new Date();
    let age = now.getUTCFullYear() - dobDate.getUTCFullYear();
    const monthDelta = now.getUTCMonth() - dobDate.getUTCMonth();
    if (monthDelta < 0 || (monthDelta === 0 && now.getUTCDate() < dobDate.getUTCDate())) age -= 1;
    return age;
  })() : null;
  const dobInvalid = form.dateOfBirth !== '' && (dobAge === null || dobAge < 18 || dobAge > 130);
  const enrollReady = dobAge !== null && dobAge >= 18 && dobAge <= 130
    && /^[A-Za-z]{2}$/.test(form.countryCode) && data?.capabilities?.enrollmentEnabled===true;
  const tierLabel = [0, 1, 2, 3].includes(identity?.tier)
    ? t(`oxsteedVerify.tier${identity.tier}`) : t('oxsteedVerify.tierUnknown');
  const capabilities = data?.capabilities || {};
  const priceMinor=capabilities.printedCardNextPriceMinor;
  const printCurrency=capabilities.printedCardCurrency;
  const printPriceKnown=knownMoney(priceMinor,printCurrency)&&typeof capabilities.printedCardNextFree==='boolean'&&(!capabilities.printedCardNextFree||priceMinor===0);
  const printPaid=printPriceKnown&&priceMinor>0;
  const money=(value,currency)=>knownMoney(value,currency)?moneyMinor(value,currency,i18n.language):t('supportInfo.priceUnknown');
  const paymentLabel=payment=>t(({due:'oxsteedVerify.paymentDue',paid_at_station:'oxsteedVerify.paymentPaid',free:'oxsteedVerify.paymentFree',waived:'oxsteedVerify.paymentFree'})[payment]||'supportInfo.statusUnknown');
  const credentialEnabled=capabilities.credentialConfigured===true&&capabilities.printedCardAvailable===true;
  const consentFor=purpose=>(data?.consents||[]).some(c=>c?.purpose===purpose&&!c.revoked_at&&(!c.expires_at||Date.parse(c.expires_at)>Date.now()));
  const dedupConsent=consentFor('face_dedup'),matchConsent=consentFor('face_match');
  const faceConsent=dedupConsent||matchConsent;

  return (
    <PageShell>
    <PageMeta title={t('oxsteedVerify.title')} description={t('oxsteedVerify.subtitle')} />
    <div className={`oxsteed-verify-page ox-explore-container${assisted ? ' assisted' : ''}`} data-track-private>
      <header className="ox-explore-hero verify-hero">
        <div><p className="verify-kicker"><ShieldCheck size={20} aria-hidden="true"/>{t('oxsteedVerify.title')}</p><h1 className="ox-explore-title">{t('oxsteedVerify.title')}</h1>
          <p className="ox-explore-subtitle">{t('oxsteedVerify.subtitle')}</p>
          <p className="verify-not-gov"><ShieldCheck size={18} aria-hidden="true"/>{t('oxsteedVerify.notGov')}</p>
          <Link className="ox-explore-action ox-explore-action--secondary" to="/verify/products">{t('oxsteedVerify.viewProducts')}</Link>
        </div>
        <div className="verify-hero-summary"><h2 className="ox-explore-section-title">{t('supportInfo.identityOverview')}</h2>
          {identity?<><strong>{tierLabel}</strong><span className="verify-id-number"><bdi>{identity.oxsteedId}</bdi></span><span>{['active','suspended','revoked'].includes(identity.status)?t(`oxsteedVerify.adminIdentityStatus_${identity.status}`):t('supportInfo.statusUnknown')}</span></>:<p>{loading?t('oxsteedVerify.loading'):loadError?t('oxsteedVerify.error'):t('supportInfo.noIdentity')}</p>}
          {identity&&identity.status!=='active'&&<p role="alert">{t('oxsteedVerify.identityDegradedWarning')}</p>}
          <label className="verify-check"><input type="checkbox" checked={assisted} onChange={(e)=>setAssisted(e.target.checked)}/><span>{t('oxsteedVerify.assistedMode')}</span></label>
        </div>
      </header>
      {loadError&&<div className="ox-explore-state" role="alert"><p>{t('oxsteedVerify.error')}</p><button type="button" onClick={load} disabled={loading||busy}>{t('common.retry')}</button></div>}
      {error && (
        <div role="alert" className="verify-actions">
          <p>{error}</p>

        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {secondaryError && (
        <div role="alert" className="verify-actions">
          <p>{t('oxsteedVerify.secondaryLoadError')}</p>
          <button type="button" onClick={load} disabled={busy||loading}>{t('common.retry')}</button>
        </div>
      )}
      {loading&&<div className="ox-explore-state" role="status">{t('oxsteedVerify.loading')}</div>}
      {busy&&<p role="status">{t('supportInfo.working')}</p>}
      <nav className="verify-jumps" aria-label={t('supportInfo.verifySections')}>
        <a className="ox-explore-filter" href="#verify-pins">{t('oxsteedVerify.pinsTitle')}</a>
        {identity&&<><a className="ox-explore-filter" href="#verify-consent">{t('oxsteedVerify.consentTitle')}</a><a className="ox-explore-filter" href="#verify-credentials">{t('oxsteedVerify.credentialsTitle')}</a></>}
        <a className="ox-explore-filter" href="#verify-recovery">{t('oxsteedVerify.recoveryTitle')}</a>
        <a className="ox-explore-filter" href="#verify-check">{t('oxsteedVerify.verifyTitle')}</a>
        {!!stationQueue.stations.length&&<a className="ox-explore-filter" href="#verify-station-recovery">{t('oxsteedVerify.stationRecoveryTitle')}</a>}
        {!!printQueue.stations.length&&<a className="ox-explore-filter" href="#verify-station-print">{t('oxsteedVerify.stationPrintTitle')}</a>}
      </nav>
      <fieldset className="verify-workspace" disabled={busy||loading}>

      {data && !identity && (
        <section className="verify-card">
          <h2>{t('oxsteedVerify.enrollTitle')}</h2>
          <p>{t('oxsteedVerify.enrollBody')}</p>
          {capabilities.enrollmentEnabled!==true&&<p role="status">{t('supportInfo.enrollmentUnavailable')}</p>}
          <form className="verify-form" onSubmit={(e) => {
            e.preventDefault();
            run(() => safePost('/verify/enroll', form), t('oxsteedVerify.enrollTitle'));
          }}
          >
            <label>{t('oxsteedVerify.dob')}
              <input type="date" required value={form.dateOfBirth} aria-invalid={dobInvalid || undefined}
                onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })} />
            </label>
            {dobInvalid && <p role="alert">{t('oxsteedVerify.enrollAgeError')}</p>}
            <p>{t('oxsteedVerify.enrollAgeHint')}</p>
            <label>{t('oxsteedVerify.displayName')}
              <input value={form.displayName}
                onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
            </label>
            <label>{t('oxsteedVerify.country')}
              <input value={form.countryCode} maxLength={2} minLength={2} pattern="[A-Za-z]{2}" required autoComplete="country" placeholder={t('oxsteedVerify.countryPlaceholder')} 
                onChange={(e) => setForm({ ...form, countryCode: e.target.value.toUpperCase() })} />
            </label>
            <button type="submit" disabled={!enrollReady}>{t('oxsteedVerify.enrollButton')}</button>
          </form>
        </section>
      )}

      <div className="verify-pins-wrap" id="verify-pins">
      <PinSettingsSection
        identity={identity || null}
        identityKnown={Boolean(data)}
        identityError={loadError}
        onReload={load}
        onAnnounce={speak}
      />
      </div>

      {identity && (
        <>


          <section className="verify-card" id="verify-consent">
            <h2>{t('oxsteedVerify.consentTitle')}</h2>
            <p>{t('oxsteedVerify.consentBody')}</p>
            <div className="verify-actions">
              {(!dedupConsent||!matchConsent) && (
                <button type="button" onClick={() => run(async () => {
                  if(!dedupConsent)await safePost('/verify/consent', { purpose: 'face_dedup', locale: i18n.language });
                  if(!matchConsent)await safePost('/verify/consent', { purpose: 'face_match', locale: i18n.language });
                }, t('oxsteedVerify.consentTitle'))}>
                  {t('oxsteedVerify.grant')}
                </button>
              )}
              {faceConsent && (
                <>
                  <button type="button" onClick={() => run(
                    () => safePost('/verify/consent/revoke', { purpose: 'face_dedup' }))}>
                    {t('oxsteedVerify.revoke')}
                  </button>
                  <button type="button" onClick={() => run(
                    () => safePost('/verify/embeddings/delete', {}))}>
                    {t('oxsteedVerify.deleteFace')}
                  </button>
                </>
              )}
            </div>
            <h3>{t('oxsteedVerify.faceTitle')}</h3>
            <p>{capabilities.faceEnrollmentAvailable
              ? t('oxsteedVerify.faceBody') : t('oxsteedVerify.faceUnavailable')}</p>
            <h3>{t('oxsteedVerify.documentTitle')}</h3>
            <p>{t('oxsteedVerify.documentBody')}</p>
            <div className="verify-actions">
              <button type="button" disabled={identity.status!=='active'||identity.tier<1} onClick={() => run(async () => {
                await safePost('/verify/consent', { purpose: 'document_check', locale: i18n.language });
                await safePost('/verify/document-tier', {});
              })}>
                {t('oxsteedVerify.documentButton')}
              </button>
            </div>
          </section>

          <section className="verify-card" id="verify-credentials">
            <h2>{t('oxsteedVerify.credentialsTitle')}</h2>
            {!credentialEnabled&&<p role="status">{t('supportInfo.credentialUnavailable')}</p>}
            <p>{!printPriceKnown?t('supportInfo.priceUnknown'):capabilities.printedCardNextFree
              ? t('oxsteedVerify.printedFree')
              : (printPaid
                ? t('supportInfo.paidPrintPrice', { amount:moneyMinor(priceMinor,printCurrency,i18n.language) })
                : t('oxsteedVerify.printedReissueFree'))}</p>
            {printPaid && (
              <div className="verify-form">
                <label>{t('oxsteedVerify.printedStationId')}
                  <input value={printStationId} required
                    onChange={(e) => setPrintStationId(e.target.value)} />
                </label>
              </div>
            )}
            <div className="verify-actions">
              {[['qr', 'issueQr'],
                ...(capabilities.walletAppleAvailable
                  ? [['wallet_apple', 'issueWalletApple']] : []),
                ...(capabilities.walletGoogleAvailable
                  ? [['wallet_google', 'issueWalletGoogle']] : []),
                ...(capabilities.printedCardAvailable
                  ? [['printed_card', 'issuePrinted']] : [])]
                .map(([kind, label]) => (
                  <button key={kind} type="button" disabled={!credentialEnabled||identity.status!=='active'||(kind==='printed_card'&&(!printPriceKnown||(printPaid&&!printStationId.trim())))} onClick={async () => {
                    setIssued(null);
                    const out = await run(async () => {
                      const res = await safePost('/verify/credentials', {
                        kind,
                        stationId: kind === 'printed_card' && printStationId
                          ? printStationId : null,
                      });
                      if(!res.data?.credential?.id||res.data.credential.claims?.sub!==identity.oxsteedId||res.data.credential.kind!==kind)throw Error('Unexpected credential result');
                      return res.data;
                    }, identity.oxsteedId);
                    if (!out || !current()) return;
                    if (out.walletPass?.passBase64) {
                      const bytes = Uint8Array.from(
                        atob(out.walletPass.passBase64), (c) => c.charCodeAt(0));
                      const url = URL.createObjectURL(new Blob([bytes], {
                        type: out.walletPass.contentType,
                      }));
                      const a = document.createElement('a');
                      a.href = url; a.download = out.walletPass.fileName;
                      a.click(); URL.revokeObjectURL(url);
                      setNotice(t('oxsteedVerify.walletDownloaded'));
                    } else if (out.walletPass?.saveUrl) {
                      window.open(out.walletPass.saveUrl, '_blank', 'noopener');
                      setNotice(t('oxsteedVerify.walletDownloaded'));
                    } else if (out.printJob?.paymentStatus === 'due') {
                      setNotice(t('oxsteedVerify.printedOrdered'));
                    } else if (out.token) {
                      setIssued(out);
                    }
                  }}>
                    {t(`oxsteedVerify.${label}`)}
                  </button>
                ))}
            </div>
            {issued?.token && identity.status==='active' && (data.credentials||[]).some(c=>c.id===issued.credential?.id&&!c.revoked_at) && (
              <div className="verify-issued" data-track-private>
                <CredentialQr token={issued.token}/>
                <p className="verify-id-number"><bdi>{issued.credential?.claims?.sub||identity.oxsteedId}</bdi></p>
                <p>{tierLabel} · {t('oxsteedVerify.notGov')}</p>
                <p className="verify-token">{issued.token}</p>
                <button type="button" onClick={()=>setIssued(null)}>{t('common.close')}</button>
              </div>
            )}
            {printJobs.length > 0 && (
              <>
                <h3>{t('oxsteedVerify.printJobsTitle')}</h3>
                <ul className="verify-list">
                  {printJobs.map((job) => (
                    <li key={job.id}>
                      <span>
                        {t(({queued:'oxsteedVerify.printJobQueued',printed:'oxsteedVerify.printJobPrinted',cancelled:'oxsteedVerify.printJobCancelled'})[job.status]||'supportInfo.statusUnknown')}
                        {' · '}{paymentLabel(job.paymentStatus)}
                        {' · '}{money(job.priceMinor,job.currencyCode)}
                      </span>
                      {job.status === 'queued' && (
                        <button type="button" onClick={() => run(
                          async () => {const out=await safePost(`/verify/print-jobs/${job.id}/cancel`, {});setIssued(null);return out;})}>
                          {t('oxsteedVerify.cancelPrintJob')}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
            <ul className="verify-list">
              {(data.credentials || []).map((c) => (
                <li key={c.id}>
                  <span>{t(({qr:'oxsteedVerify.issueQr',wallet_apple:'oxsteedVerify.issueWalletApple',wallet_google:'oxsteedVerify.issueWalletGoogle',printed_card:'oxsteedVerify.issuePrinted'})[c.kind]||'supportInfo.statusUnknown')} · {t('oxsteedVerify.expires', {
                    date: new Date(c.expires_at).toLocaleDateString(i18n.language),
                  })}{c.revoked_at ? ` · ${t('supportInfo.credentialRevoked')}` : ''}</span>
                  {!c.revoked_at && (
                    <button type="button" onClick={() => run(
                      async () => {const out=await safePost(`/verify/credentials/${c.id}/revoke`, {});setIssued(null);return out;})}>
                      {t('oxsteedVerify.revokeCredential')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>

          {identity.tier === 2 && (
            <section className="verify-card">
              <h2>{t('oxsteedVerify.tier3Title')}</h2>
              <p>{t('oxsteedVerify.tier3Body')}</p>
              <form className="verify-form" onSubmit={(e) => {
                e.preventDefault();
                run(async()=>{const res=await safePost('/verify/tier3/request',{evidence:tier3});if(!res.data?.reviewId&&!res.data?.alreadyTier3)throw Error('Missing review result');return res.data;}).then(out=>{if(current()&&out?.reviewId)setNotice(t('supportInfo.tier3ReviewPending'));});
              }}
              >
                <label>{t('oxsteedVerify.evidenceKind')}
                  <select value={tier3.kind}
                    onChange={(e) => setTier3({ ...tier3, kind: e.target.value })}>
                    <option value="business">{t('oxsteedVerify.evidenceBusiness')}</option>
                    <option value="station">{t('oxsteedVerify.evidenceStation')}</option>
                  </select>
                </label>
                <label>{t('oxsteedVerify.evidenceRef')}
                  <input required value={tier3.evidenceRef}
                    onChange={(e) => setTier3({ ...tier3, evidenceRef: e.target.value })} />
                </label>
                {tier3.kind === 'station' && (
                  <label>{t('oxsteedVerify.stationId')}
                    <input required value={tier3.stationId}
                      onChange={(e) => setTier3({ ...tier3, stationId: e.target.value })} />
                  </label>
                )}
                <label className="verify-check">
                  <input type="checkbox" checked={tier3.bondAttested}
                    onChange={(e) => setTier3({ ...tier3, bondAttested: e.target.checked })} />
                  {' '}{t('oxsteedVerify.bondAttested')}
                </label>
                <label className="verify-check">
                  <input type="checkbox" checked={tier3.trainingAttested}
                    onChange={(e) => setTier3({ ...tier3, trainingAttested: e.target.checked })} />
                  {' '}{t('oxsteedVerify.trainingAttested')}
                </label>
                <button type="submit" disabled={identity.status!=='active'||tier3.evidenceRef.trim().length<3||!tier3.bondAttested||!tier3.trainingAttested||(tier3.kind==='station'&&!tier3.stationId.trim())}>{t('oxsteedVerify.requestTier3')}</button>
              </form>
            </section>
          )}

          <section className="verify-card">
            <h2>{t('oxsteedVerify.trustedTitle')}</h2>
            <p>{t('oxsteedVerify.trustedBody')}</p>
            {(data.trustedPersons||[]).length>0&&<ul className="verify-list">{data.trustedPersons.map(person=><li key={person.oxsteed_id}><bdi>{person.oxsteed_id}</bdi></li>)}</ul>}
            <form className="verify-form" onSubmit={(e) => {
              e.preventDefault();
              run(() => safePost('/verify/trusted-persons', { trustedOxsteedId: trustedId }));
            }}
            >
              <label>{t('oxsteedVerify.trustedTitle')}
                <input value={trustedId} placeholder={t('oxsteedVerify.trustedPlaceholder')}
                  onChange={(e) => setTrustedId(e.target.value)} required />
              </label>
              <button type="submit">{t('oxsteedVerify.addTrusted')}</button>
            </form>
          </section>
        </>
      )}

      <section className="verify-card" id="verify-recovery">
        <h2>{t('oxsteedVerify.recoveryTitle')}</h2>
        <p>{t('oxsteedVerify.recoveryBody')}</p>
        <form className="verify-form" onSubmit={(e) => {
          e.preventDefault();
          run(() => safePost('/verify/recovery', {
            oxsteedId: recovery.oxsteedId, method: recovery.method,
            pin: recovery.method === 'face_pin' ? recovery.pin : null,
          }));
        }}
        >
          <label>{t('oxsteedVerify.yourId')}
            <input value={recovery.oxsteedId} placeholder={t('oxsteedVerify.trustedPlaceholder')}
              onChange={(e) => setRecovery({ ...recovery, oxsteedId: e.target.value })} required />
          </label>
          <label>{t('oxsteedVerify.recoveryTitle')}
            <select value={recovery.method}
              onChange={(e) => setRecovery({ ...recovery, method: e.target.value })}>
              <option value="station_procedure">{t('oxsteedVerify.methodStation')}</option>
            </select>
          </label>
          {recovery.method === 'face_pin' && (
            <label>{t('oxsteedVerify.pinLabel')}
              <input type="password" inputMode="numeric" required value={recovery.pin}
                onChange={(e) => setRecovery({ ...recovery, pin: e.target.value })} />
            </label>
          )}
          <p>{t('oxsteedVerify.recoveryWebNote')}</p>
          <button type="submit">{t('oxsteedVerify.requestRecovery')}</button>
        </form>
      </section>

      {recoveryRequests.length > 0 && (
        <section className="verify-card">
          <h2>{t('oxsteedVerify.myRecovery')}</h2>
          {recoveryRequests.some((r) => r.awaiting_me && r.status === 'pending') && (
            <div className="verify-form">
              <label>{t('oxsteedVerify.currentPassword')}
                <input type="password" autoComplete="current-password" required value={decideCred.currentPassword}
                  onChange={(e) => setDecideCred({ ...decideCred, currentPassword: e.target.value })} />
              </label>
              <label>{t('oxsteedVerify.totpCode')}
                <input inputMode="numeric" autoComplete="one-time-code" value={decideCred.totpCode}
                  onChange={(e) => setDecideCred({ ...decideCred, totpCode: e.target.value })} />
              </label>
            </div>
          )}
          <ul className="verify-list">
            {recoveryRequests.map((r) => (
              <li key={r.id}>
                <span>{t({ face_pin: 'oxsteedVerify.methodFacePin', trusted_person: 'oxsteedVerify.methodTrusted', station_procedure: 'oxsteedVerify.methodStation' }[r.method] || 'oxsteedVerify.methodTrusted')} · {['pending', 'approved', 'rejected', 'expired'].includes(r.status) ? t(`oxsteedVerify.recoveryStatus_${r.status}`) : t('supportInfo.statusUnknown')}
                  {r.awaiting_me ? ` · ${t('oxsteedVerify.awaitingYou')}` : ''}</span>
                {r.awaiting_me && r.status === 'pending' && (
                  <span className="verify-actions">
                    <button type="button" disabled={r.requested_by_me||!decideCred.currentPassword} onClick={() => run(() => safePost(
                      `/verify/recovery/${r.id}/trusted-decide`,
                      { approve: true, currentPassword: decideCred.currentPassword, totpCode: decideCred.totpCode }))}>
                      {t('oxsteedVerify.adminApprove')}
                    </button>
                    <button type="button" disabled={r.requested_by_me||!decideCred.currentPassword} onClick={() => run(() => safePost(
                      `/verify/recovery/${r.id}/trusted-decide`,
                      { approve: false, currentPassword: decideCred.currentPassword, totpCode: decideCred.totpCode }))}>
                      {t('oxsteedVerify.adminReject')}
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {stationQueue.stations.length > 0 && (
        <section className="verify-card" id="verify-station-recovery">
          <h2>{t('oxsteedVerify.stationRecoveryTitle')}</h2>
          <p>{t('oxsteedVerify.stationRecoveryBody')}</p>
          <form className="verify-form" onSubmit={async (e) => {
            e.preventDefault();
            if(!current()||stationLoading||lock.current)return;
            const id=stationLookupId.trim(), seq=++lookupGeneration.current;
            setError('');setNotice('');setStationError(false);setStationSearched(false);setStationLoading(true);
            setStationQueue(prev=>({...prev,requests:[]}));
            setStationDecide(prev=>({...prev,note:'',currentPassword:'',totpCode:''}));
            try{
              const res=await api.get('/verify/recovery/station-pending',{params:{oxsteedId:id}});
              const q=queuePayload(res,'requests');
              if(!current()||seq!==lookupGeneration.current||stationLookupRef.current.trim()!==id)return;
              if(q.requests.some(r=>String(r.oxsteedId).toUpperCase().replace(/[\s-]/g,'')!==id.toUpperCase().replace(/[\s-]/g,'')))throw Error('Unexpected recovery identity');
              setStationQueue(q);
              setStationDecide(prev=>({...prev,stationId:q.stations.some(st=>st.id===prev.stationId)?prev.stationId:q.stations[0]?.id||''}));
              setStationSearched(true);
            }catch{if(current()&&seq===lookupGeneration.current)setStationError(true);}
            finally{if(current()&&seq===lookupGeneration.current)setStationLoading(false);}
          }}>
            <label>{t('supportInfo.stationLookupSubject')}
              <input value={stationLookupId} placeholder={t('oxsteedVerify.trustedPlaceholder')}
                onChange={(e) => {const value=e.target.value;stationLookupRef.current=value;lookupGeneration.current++;setStationLookupId(value);setStationSearched(false);setStationLoading(false);setStationError(false);setStationQueue(prev=>({...prev,requests:[]}));}} required />
            </label>
            <button type="submit" disabled={stationLoading||!stationLookupId.trim()}>{t('oxsteedVerify.stationFindButton')}</button>
          </form>
          {stationLoading&&<p role="status">{t('oxsteedVerify.loading')}</p>}
          {stationError&&<p role="alert">{t('oxsteedVerify.error')}</p>}
          {stationSearched && stationQueue.requests.length === 0 && (
            <p>{t('oxsteedVerify.stationNoPending')}</p>
          )}
          {stationQueue.requests.length > 0 && (
            <>
              <div className="verify-form">
                <label>{t('oxsteedVerify.stationId')}
                  <select value={stationDecide.stationId}
                    onChange={(e) => setStationDecide({ ...stationDecide, stationId: e.target.value })}>
                    {stationQueue.stations.map((station) => (
                      <option key={station.id} value={station.id}>{station.name}</option>
                    ))}
                  </select>
                </label>
                <label>{t('oxsteedVerify.decisionNote')}
                  <input value={stationDecide.note}
                    onChange={(e) => setStationDecide({ ...stationDecide, note: e.target.value })} />
                </label>
                <label>{t('oxsteedVerify.currentPassword')}
                  <input type="password" autoComplete="current-password" required value={stationDecide.currentPassword}
                    onChange={(e) => setStationDecide({ ...stationDecide, currentPassword: e.target.value })} />
                </label>
                <label>{t('oxsteedVerify.totpCode')}
                  <input inputMode="numeric" autoComplete="one-time-code" value={stationDecide.totpCode}
                    onChange={(e) => setStationDecide({ ...stationDecide, totpCode: e.target.value })} />
                </label>
              </div>
              <ul className="verify-list">
                {stationQueue.requests.map((r) => (
                  <li key={r.id}>
                    <span>{r.oxsteedId} · {t({ face_pin: 'oxsteedVerify.methodFacePin', trusted_person: 'oxsteedVerify.methodTrusted', station_procedure: 'oxsteedVerify.methodStation' }[r.method] || 'oxsteedVerify.methodStation')} · {['pending', 'approved', 'rejected', 'expired'].includes(r.status) ? t(`oxsteedVerify.recoveryStatus_${r.status}`) : t('supportInfo.statusUnknown')}
                      {r.requesterEmailMasked
                        ? ` · ${t('oxsteedVerify.stationRequester', { email: r.requesterEmailMasked })}` : ''}
                      {r.requestedByMe ? ` · ${t('oxsteedVerify.stationSelfRequest')}` : ''}</span>
                    <span className="verify-actions">
                      <button type="button" disabled={r.requestedByMe||r.status!=='pending'||!stationDecide.currentPassword||!stationQueue.stations.some(st=>st.id===stationDecide.stationId)} onClick={() => run(async () => {
                        await safePost(`/verify/recovery/${r.id}/station-decide`, {
                          approve: true, stationId: stationDecide.stationId,
                          note: stationDecide.note,
                          currentPassword: stationDecide.currentPassword,
                          totpCode: stationDecide.totpCode,
                        });
                        setStationQueue((prev) => ({
                          ...prev,
                          requests: prev.requests.filter((item) => item.id !== r.id),
                        }));
                      })}>
                        {t('oxsteedVerify.adminApprove')}
                      </button>
                      <button type="button" disabled={r.requestedByMe||r.status!=='pending'||!stationDecide.currentPassword||!stationQueue.stations.some(st=>st.id===stationDecide.stationId)} onClick={() => run(async () => {
                        await safePost(`/verify/recovery/${r.id}/station-decide`, {
                          approve: false, stationId: stationDecide.stationId,
                          note: stationDecide.note,
                          currentPassword: stationDecide.currentPassword,
                          totpCode: stationDecide.totpCode,
                        });
                        setStationQueue((prev) => ({
                          ...prev,
                          requests: prev.requests.filter((item) => item.id !== r.id),
                        }));
                      })}>
                        {t('oxsteedVerify.adminReject')}
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      {printQueue.stations.length > 0 && (
        <section className="verify-card" id="verify-station-print">
          <h2>{t('oxsteedVerify.stationPrintTitle')}</h2>
          <p>{t('oxsteedVerify.stationPrintBody')}</p>
          {!printQueue.jobs.length&&<p role="status">{t('supportInfo.noPrintJobs')}</p>}
          <div className="verify-form">
            <label>{t('oxsteedVerify.currentPassword')}
              <input type="password" autoComplete="current-password" required value={printCred.currentPassword}
                onChange={(e) => setPrintCred({ ...printCred, currentPassword: e.target.value })} />
            </label>
            <label>{t('oxsteedVerify.totpCode')}
              <input inputMode="numeric" autoComplete="one-time-code" value={printCred.totpCode}
                onChange={(e) => setPrintCred({ ...printCred, totpCode: e.target.value })} />
            </label>
          </div>
          <ul className="verify-list">
            {printQueue.jobs.map((job) => (
              <li key={job.id}>
                <span><bdi>{job.oxsteedId}</bdi> · {t(`oxsteedVerify.tier${job.tier}`)} · {printQueue.stations.find(st=>st.id===job.stationId)?.name||t('supportInfo.statusUnknown')}
                  {' · '}{money(job.priceMinor,job.currencyCode)} · {paymentLabel(job.paymentStatus)}</span>
                <span className="verify-actions">
                  {job.paymentStatus === 'due' && (
                    <label className="verify-check">
                      <input type="checkbox"
                        checked={Boolean(paymentCollected[job.id])}
                        onChange={(e) => setPaymentCollected({
                          ...paymentCollected, [job.id]: e.target.checked,
                        })} />
                      {' '}{t('oxsteedVerify.paymentCollected')}
                    </label>
                  )}
                  <button type="button" disabled={!printCred.currentPassword||!knownMoney(job.priceMinor,job.currencyCode)||!['due','free','waived','paid_at_station'].includes(job.paymentStatus)||(job.paymentStatus==='due'&&!paymentCollected[job.id])} onClick={async () => {
                    setStationPrinted(null);
                    const out = await run(async () => {
                      const res = await safePost(`/verify/print-jobs/${job.id}/printed`, {
                        paymentCollected: Boolean(paymentCollected[job.id]),
                        currentPassword: printCred.currentPassword,
                        totpCode: printCred.totpCode,
                      });
                      const printed=res.data;
                      if(printed?.job?.id!==job.id||printed?.job?.status!=='printed'||printed?.printedCard?.oxsteedId!==job.oxsteedId||![0,1,2,3].includes(printed?.printedCard?.tier)||!printed?.printedCard?.qrToken)throw Error('Unexpected printed card result');
                      return printed;
                    });
                    if(current()&&out?.printedCard?.qrToken)setStationPrinted(out.printedCard);
                  }}>
                    {t('oxsteedVerify.markPrinted')}
                  </button>
                </span>
              </li>
            ))}
          </ul>
          <h3>{t('oxsteedVerify.assistedSettleTitle')}</h3>
          {capabilities.assistedSettlementAvailable !== true ? (
            <p role="status" id="verify-assisted-settlement-unavailable">{t('oxsteedVerify.availabilityDisabled')}</p>
          ) : (
          <form className="verify-form" onSubmit={(e) => e.preventDefault()}>
            <label>{t('supportInfo.assistedSessionId')}
              <input value={assistedSettle.sessionId} required
                onChange={(e) => setAssistedSettle({
                  ...assistedSettle, sessionId: e.target.value,
                })} />
            </label>
            <label>{t('oxsteedVerify.referralCode')}
              <input value={assistedSettle.referralCode} required
                onChange={(e) => setAssistedSettle({
                  ...assistedSettle, referralCode: e.target.value,
                })} />
            </label>
            <label>{t('oxsteedVerify.yourId')}
              <input value={assistedSettle.oxsteedId}
                onChange={(e) => setAssistedSettle({
                  ...assistedSettle, oxsteedId: e.target.value,
                })} />
            </label>
            <div className="verify-actions">
              {[['pass', 'settlePass'], ['fail', 'settleFail'], ['review', 'settleReview']]
                .map(([verdict, label]) => (
                  <button key={verdict} type="button" disabled={!assistedSettle.sessionId.trim()||!assistedSettle.referralCode.trim()||!printCred.currentPassword} onClick={() => run(
                    () => safePost(
                      `/verify/assisted-sessions/${assistedSettle.sessionId}/settle`, {
                        referralCode: assistedSettle.referralCode,
                        verdict,
                        oxsteedId: assistedSettle.oxsteedId || null,
                        currentPassword: printCred.currentPassword,
                        totpCode: printCred.totpCode,
                      }))}>
                    {t(`oxsteedVerify.${label}`)}
                  </button>
                ))}
            </div>
          </form>
          )}
        </section>
      )}

      {stationPrinted&&<section className="verify-card verify-issued" data-track-private><h2>{t('supportInfo.stationPrintedCard')}</h2>
        <CredentialQr token={stationPrinted.qrToken}/><p className="verify-id-number"><bdi>{stationPrinted.oxsteedId}</bdi></p>
        <p>{[0,1,2,3].includes(stationPrinted.tier)?t(`oxsteedVerify.tier${stationPrinted.tier}`):t('oxsteedVerify.tierUnknown')} · {t('oxsteedVerify.notGov')}</p>
        <p className="verify-token">{stationPrinted.qrToken}</p><button type="button" onClick={()=>setStationPrinted(null)}>{t('common.close')}</button>
      </section>}
      <section className="verify-card" id="verify-check">
        <h2>{t('oxsteedVerify.verifyTitle')}</h2>
        <p>{t('oxsteedVerify.verifyBody')}</p>
        <form className="verify-form" onSubmit={async (e) => {
          e.preventDefault();if(lock.current||!current())return;lock.current=true;setBusy(true);setError('');setVerifyResult(null);
          try{
            const res=await safePost('/verify/credentials/verify',{token:verifyToken});
            if(!current())return;
            if(typeof res.data?.valid!=='boolean'||(res.data.valid&&(!res.data.claims?.sub||![0,1,2,3].includes(res.data.currentTier))))throw Error('Unexpected verify result');
            setVerifyResult(res.data);
          }catch{if(current())setError(t('oxsteedVerify.error'));}
          finally{lock.current=false;if(current())setBusy(false);}
        }}>
          <label>{t('oxsteedVerify.verifyTitle')}
            <textarea value={verifyToken} placeholder={t('oxsteedVerify.tokenPlaceholder')}
              onChange={(e) => {setVerifyToken(e.target.value);setVerifyResult(null);}} required />
          </label>
          <button type="submit">{t('oxsteedVerify.verifyButton')}</button>
        </form>
        {verifyResult && (
          <p role="status">{verifyResult.valid
            ? `${t('oxsteedVerify.valid')} · ${verifyResult.claims.sub} · ${t('oxsteedVerify.tierLabel', { tier: verifyResult.currentTier })}`
            : t('supportInfo.credentialInvalid')}</p>
        )}
      </section>
      </fieldset>
    </div>
    </PageShell>
  );
}