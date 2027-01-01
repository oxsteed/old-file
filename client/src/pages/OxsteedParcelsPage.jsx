import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import {retailStationCopy} from './logistics/hub/retailStationCopy';
import SectionLoadError from '../components/SectionLoadError';
import OxsteedMailBox from './OxsteedMailBox';
import MailPhysicalDelivery from './oxsteed-mail/MailPhysicalDelivery';
import { useAuth } from '../context/AuthContext';
import { Package, MapPin, Search, Truck, ShieldCheck } from 'lucide-react';
import { stationReference, printStationReference, authorizedParcelRows, activeStationRows } from './parcelStationReference';
import { deliveryMoney } from '../api/delivery';
import { speechLangFor, pickVoice, creoleVoiceMissing } from './creditVoice';
import './OxsteedVerifyPage.css';
import '../styles/LogisticsExperience.css';
import '../styles/DriverParcelExperience.css';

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
const MailExpansionHub=React.lazy(()=>import("./oxsteed-mail/MailExpansionHub"));

export default function OxsteedParcelsPage({mailEntry=false}) {
  const { user } = useAuth();
  const requested=typeof window==='undefined'?null:new URLSearchParams(window.location.search).get('shipment');
  const focusShipmentId=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(requested||'')?requested:null;
  return <ParcelWorkspace key={`${user?.id||'none'}:${mailEntry}:${focusShipmentId||''}`} viewerId={user?.id} mailEntry={mailEntry} focusShipmentId={focusShipmentId} />;
}

function ParcelWorkspace({ viewerId,mailEntry,focusShipmentId }) {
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
  const [stationsLoaded, setStationsLoaded] = useState(false);
  const [stationsLoading, setStationsLoading] = useState(true);
  const [mineLoading, setMineLoading] = useState(true);
  const [offerState, setOfferState] = useState('loading');
  const [offerLoading, setOfferLoading] = useState(true);
  const mounted = useRef(true);
  const bondEdited = useRef(false);
  const draftRevision = useRef(0);
  const readRevision = useRef({});
  const busyRef = useRef(false);
  const trackRevision = useRef(0);
  const [busyKind, setBusyKind] = useState('');
  const markSectionError = (section) => setSectionErrors((prev) => ({ ...prev, [section]: true }));
  const clearSectionError = (section) => setSectionErrors((prev) => ({ ...prev, [section]: false }));
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [quote, setQuote] = useState(null);
  const [created, setCreated] = useState(null);
  const [deskCode, setDeskCode] = useState('');
  const [trackCode, setTrackCode] = useState('');
  const [tracked, setTracked] = useState(null);
  const [pickupCodes, setPickupCodes] = useState({});
  const [assisted, setAssisted] = useState(false);
  const [voiceMissing, setVoiceMissing] = useState(false);
  const language = i18n.language;
  const voiceContext = useRef({ assisted, language });
  voiceContext.current = { assisted, language };
  const [busy, setBusy] = useState(false);
  const [myCode, setMyCode] = useState({});
  const [actualWeights, setActualWeights] = useState({});
  const [sealedChecks,setSealedChecks]=useState({});
  const [exceptionNote, setExceptionNote] = useState('');
  const [recoveryOptions,setRecoveryOptions]=useState({});
  const [recoverySelection,setRecoverySelection]=useState({});
  const [bond, setBond] = useState({ amount: '', currency: 'USD' });
  const idempotencyRef = useRef(null);
  const bondIdempotencyRef = useRef(null);
  const [mailFilter,setMailFilter]=useState(mailEntry?'mail':'all');
  const mailFilterRef=useRef(mailEntry?'mail':'all');
  const [nextMailCursor,setNextMailCursor]=useState(null);
  const [mailCapabilities,setMailCapabilities]=useState([]);
  const [form, setForm] = useState({
    mailMode:mailEntry, mailBoxCode:'',mailProduct:'parcel',mailDeliveryMode:'station',sealedAttested:false,
    recipientName: '', recipientPhone: '', originStationId: '',
    destStationId: '', weightKg: '1', declaredValue: '0',
    serviceType: 'station_station', paymentMode: 'credit_escrow',
    contentsCategory: 'general', urgency: 'standard', attested: false,
    recipientUserId: '', partnerReference: '', currency: 'USD',
    feeHandlingDest: true, feeInsurance: false,
  });

  const capability=key=>mailCapabilities.some(c=>c.key===key&&c.enabled===true);
  useEffect(()=>{
    if(!form.mailMode)return;
    let live=true;
    api.get('/parcels/mail/capabilities').then(r=>{if(live&&Array.isArray(r.data?.capabilities))setMailCapabilities(r.data.capabilities);}).catch(()=>{if(live)setMailCapabilities([]);});
    return()=>{live=false;};
  },[form.mailMode]);
  const windowLabel=window=>window?new Intl.DateTimeFormat(i18n.language,{dateStyle:'medium',timeStyle:'short',timeZone:'America/Port-au-Prince'}).format(new Date(window.startsAt))+' – '+new Intl.DateTimeFormat(i18n.language,{dateStyle:'medium',timeStyle:'short',timeZone:'America/Port-au-Prince'}).format(new Date(window.endsAt))+' (HT)':'';
  const loadStations = useCallback(async () => {
    const revision = (readRevision.current.stations || 0) + 1;
    readRevision.current.stations = revision;
    setStationsLoading(true);
    try {
      const res = await api.get('/parcels/stations');
      if (!mounted.current || readRevision.current.stations !== revision) return;
      setStations(activeStationRows(res.data)); setStationsLoaded(true); clearSectionError('stations');
    } catch { if (mounted.current && readRevision.current.stations === revision) markSectionError('stations'); }
    finally { if (mounted.current && readRevision.current.stations === revision) setStationsLoading(false); }
  }, []);
  const loadMine = useCallback(async ({filter=mailFilterRef.current,cursor=null,append=false}={}) => {
    const revision = (readRevision.current.mine || 0) + 1;
    readRevision.current.mine = revision;
    setMineLoading(true);
    try {
      const res = focusShipmentId?await api.get('/parcels/shipments/'+encodeURIComponent(focusShipmentId)):await api.get('/parcels/shipments/mine', {params:filter==='all'?{}:{mailRole:filter,...(cursor?{cursor}:{})}});
      if (!mounted.current || readRevision.current.mine !== revision) return;
      const shipments = focusShipmentId?authorizedParcelRows({userId:res.data?.userId,shipments:res.data?.shipment?.id===focusShipmentId?[{...res.data.shipment,roles:res.data.roles}]:null},viewerId):authorizedParcelRows(res.data, viewerId);
      setMine(previous=>append?[...previous,...shipments.filter(s=>!previous.some(p=>p.id===s.id))]:shipments);
      setNextMailCursor(typeof res.data?.nextMailCursor==='string'?res.data.nextMailCursor:null);setMineLoaded(true); clearSectionError('mine');
      // A code remains visible only while this account still has the
      // recipient role on that parcel and it is not terminal.
      const allowed = new Set(shipments.filter(s => (s.roles || []).includes('recipient') && !['delivered','returned','cancelled','lost'].includes(s.status)).map(s => String(s.id)));
      setMyCode(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => allowed.has(String(key)))));
    } catch { if (mounted.current && readRevision.current.mine === revision) markSectionError('mine'); }
    finally { if (mounted.current && readRevision.current.mine === revision) setMineLoading(false); }
  }, [viewerId,focusShipmentId]);
  const loadOffers = useCallback(async () => {
    const revision = (readRevision.current.offers || 0) + 1;
    readRevision.current.offers = revision;
    setOfferLoading(true);
    try {
      const res = await api.get('/parcels/driver/offers');
      if (!mounted.current || readRevision.current.offers !== revision) return;
      if (!Array.isArray(res.data?.offers) || res.data?.bondMinor == null || !Number.isSafeInteger(Number(res.data.bondMinor)) || !CURRENCIES.includes(res.data.bondCurrency)) throw new Error('Missing authorized bond');
      setOffers(res.data.offers); setDriverBond(res.data);
      setOfferState('registered'); clearSectionError('offers');
      if (!bondEdited.current && res.data?.bondMinor != null && CURRENCIES.includes(res.data?.bondCurrency)) {
        setBond({ amount: String(Number(res.data.bondMinor) / 100), currency: res.data.bondCurrency });
      }
    } catch (failure) {
      if (!mounted.current || readRevision.current.offers !== revision) return;
      if (failure?.response?.status === 403 && failure?.response?.data?.code === 'parcel_driver_required') {
        setOfferState('required'); clearSectionError('offers');
      } else { setOfferState('error'); markSectionError('offers'); }
    } finally { if (mounted.current && readRevision.current.offers === revision) setOfferLoading(false); }
  }, []);
  const load = useCallback(async () => {
    if (!mounted.current) return;
    await Promise.all([loadStations(), loadMine(), loadOffers()]);
  }, [loadStations, loadMine, loadOffers]);
  useEffect(() => { mounted.current = true; load(); return () => { mounted.current = false; }; }, [load]);

  useEffect(() => {
    if (!assisted || speechLangFor(language) !== 'ht-HT') {
      setVoiceMissing(false); return undefined;
    }
    const synth = window.speechSynthesis;
    const check = () => {
      try {
        setVoiceMissing(!synth || typeof window.SpeechSynthesisUtterance !== 'function'
          || creoleVoiceMissing(synth.getVoices?.(), language));
      } catch { setVoiceMissing(true); }
    };
    check();
    synth?.addEventListener?.('voiceschanged', check);
    return () => synth?.removeEventListener?.('voiceschanged', check);
  }, [assisted, language]);

  const speak = (text) => {
    // A mutation may finish after switching language or turning assistance off.
    // Do not speak stale translated text, or treat unavailable audio as a failed mutation.
    if (!assisted || !voiceContext.current.assisted || voiceContext.current.language !== language) return;
    const synth = window.speechSynthesis;
    const creole = speechLangFor(language) === 'ht-HT';
    try {
      if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') {
        if (creole) setVoiceMissing(true);
        return;
      }
      const voices = synth.getVoices?.() || [];
      if (creoleVoiceMissing(voices, language)) { setVoiceMissing(true); return; }
      const u = new window.SpeechSynthesisUtterance(text);
      u.lang = speechLangFor(language);
      const voice = pickVoice(voices, language);
      if (voice) u.voice = voice;
      if (creole) u.onerror = () => {
        if (mounted.current && voiceContext.current.assisted && voiceContext.current.language === language)
          setVoiceMissing(true);
      };
      synth.cancel();
      synth.speak(u);
      if (creole) setVoiceMissing(false);
    } catch { if (creole) setVoiceMissing(true); }
  };
  // One action at a time: a double click cannot double-create,
  // double-pay, or double-deliver.
  const run = async (fn, spoken, kind = 'mutation') => {
    if (busyRef.current || !mounted.current) return null;
    busyRef.current = true;
    setBusyKind(kind);
    setBusy(true);
    setError(''); setNotice('');
    try {
      const out = await fn();
      if (!mounted.current) return null;
      if (kind === 'mutation') { setSealedChecks({});setNotice(t('oxsteedParcels.success')); if (spoken) speak(spoken); await load(); }
      return out;
    } catch (err) {
      if (mounted.current) {
        if (form.mailMode && ['mail_quote_changed','mail_box_changed','mail_box_unavailable','mail_station_unavailable','mail_disabled','parcel_disabled','parcel_service_disabled','mail_capability_unavailable','mail_route_unavailable','mail_route_full','mail_preference_changed'].includes(err?.response?.data?.code)) {
          setQuote(null);idempotencyRef.current=null;setError(t('oxsteedMail.quoteChanged'));
        } else setError(t('oxsteedParcels.error'));
      }
      return null;
    } finally { busyRef.current = false; if (mounted.current) { setBusy(false); setBusyKind(''); } }
  };
  const payload = () => ({
    ...(form.mailMode?{mailBoxCode:form.mailBoxCode.trim(),mailProduct:form.mailProduct,mailDeliveryMode:form.mailDeliveryMode,sealedAttested:form.sealedAttested,...(form.mailProduct==='letter'?{insurance:false}:{})}:{}),
    recipientName: form.mailMode?'':form.recipientName,
    recipientPhone: form.mailMode?null:form.recipientPhone || null,
    originStationId: form.originStationId || null,
    destStationId: form.mailMode?null:form.destStationId || null,
    weightGrams: Math.max(1, Math.round(Number(form.weightKg || 0) * 1000)),
    declaredValueMinor: form.mailMode&&form.mailProduct==='letter'?0:Math.max(0, Math.round(Number(form.declaredValue || 0) * 100)),
    serviceType: form.mailMode?'station_station':form.serviceType,
    paymentMode: form.paymentMode,
    contentsCategory: form.mailMode&&form.mailProduct==='letter'?'documents':form.contentsCategory,
    urgency: form.urgency,
    prohibitedAttested: form.attested,
    recipientUserId: form.mailMode?null:form.recipientUserId || null,
    partnerReference: form.mailMode?null:form.partnerReference || null,
    recipientFeeKeys: form.paymentMode === 'recipient_credit' ? [
      ...(form.feeHandlingDest ? ['handling_dest'] : []),
      ...(form.feeInsurance ? ['insurance'] : []),
    ] : [],
    currency: form.currency,
  });
  const money = (minor, currency) => currency && minor != null ? deliveryMoney(minor, i18n.language, currency) : '—';
  const set = (key) => (e) => {
    draftRevision.current += 1;
    idempotencyRef.current = null;
    setQuote(null);
    setCreated(null);
    setForm((f) => ({
      ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value,
      ...(key==='mailMode'&&e.target.checked?{paymentMode:'credit_escrow',serviceType:'station_station',contentsCategory:'general',originStationId:'',mailProduct:'parcel',mailDeliveryMode:'station',urgency:'standard',sealedAttested:false}:{}),
      ...(key==='mailProduct'?(e.target.value==='letter'?{weightKg:'0.05',contentsCategory:'documents',declaredValue:'0',feeInsurance:false,sealedAttested:false}:{weightKg:'1',contentsCategory:'general',sealedAttested:false}):{}),
    }));
  };

  const quoteCurrent = quote && quote.draftRevision === draftRevision.current && quote.currency === form.currency;
  const canSend = Boolean(quoteCurrent && quote.distanceKnown === true && quote.totalMinor != null && Number.isFinite(Number(quote.totalMinor)) && form.attested && form.originStationId && (form.mailMode?Boolean(quote.mailBox&&form.mailBoxCode.trim()&&(form.mailProduct!=='letter'||form.sealedAttested)):Boolean(form.destStationId && form.recipientName.trim() && form.recipientUserId.trim())) && !stationsLoading && !sectionErrors.stations);
  const mineActionDisabled = busy || mineLoading || sectionErrors.mine;
  const deskQuery = deskCode.trim().toUpperCase();
  const showDesk = deskCode || mine.some(s => s.roles?.includes('dest_station'));
  const referenceAvailable = mineLoaded && stationsLoaded && !mineLoading && !stationsLoading && !sectionErrors.mine && !sectionErrors.stations;
  const references = new Map(mine.map(s => [s.id, referenceAvailable ? stationReference(s, stations) : null]));
  const filteredMine=mailFilter==='all'?mine:mine.filter(s=>s.mail_box_shipment&&(mailFilter==='mail'||(mailFilter==='station'?s.roles?.some(r=>r==='origin_station'||r==='dest_station'):s.roles?.includes(mailFilter))));
  const records = deskQuery ? mine.filter(s => s.roles?.includes('dest_station')
    && references.get(s.id)?.code === deskQuery) : filteredMine;
  const driverActionDisabled = busy || offerLoading || !['registered','required'].includes(offerState);
  const bondTargetValid = bond.amount.trim() !== '' && Number.isFinite(Number(bond.amount)) && Number(bond.amount) >= 0 && CURRENCIES.includes(bond.currency);
  const statusTone = status => status === 'delivered' ? 'ok' : ['cancelled','lost','exception','returned'].includes(status) ? 'error' : ['created','dropped_off','at_dest_station'].includes(status) ? 'pending' : 'info';
  return (
    <main dir={i18n.dir()} className={`logistics-experience dpx-page dpx-parcels oxsteed-verify-page${assisted ? ' assisted' : ''}`}>
      <header className="dpx-parcels-hero"><div><p className="logistics-kicker">OxSteed Logistics</p><h1 className="logistics-heading">{t(mailEntry?'oxsteedMail.title':'oxsteedParcels.title')}</h1><p className="logistics-muted">{t('oxsteedParcels.subtitle')}</p></div><div className="dpx-parcel-trust"><ShieldCheck size={22} aria-hidden="true" /><p>{t('oxsteedParcels.noCash')}</p><p>{t('oxsteedParcels.recipientCodeOnly')}</p></div></header>
      <nav className="logistics-toolbar dpx-parcel-nav" aria-label={t('oxsteedParcels.title')}><a href="#mail-box">{t('oxsteedMail.title')}</a><a href="#parcel-send"><Package size={18} aria-hidden="true" /> {t('oxsteedParcels.sendTitle')}</a><a href="#parcel-track"><Search size={18} aria-hidden="true" /> {t('oxsteedParcels.trackTitle')}</a><a href="#parcel-mine"><MapPin size={18} aria-hidden="true" /> {t('oxsteedParcels.mineTitle')}</a><a href="#parcel-driver"><Truck size={18} aria-hidden="true" /> {t('oxsteedParcels.driverTitle')}</a></nav>
      <label className="dpx-check">
        <input type="checkbox" checked={assisted}
          onChange={(e) => setAssisted(e.target.checked)} />
        {' '}{t('oxsteedParcels.assisted')}
      </label>
      {assisted && voiceMissing && <p role="status">{t('oxsteedParcels.voiceNoCreole')}</p>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}

      <OxsteedMailBox />
      <MailPhysicalDelivery enabled={form.mailMode}/>
      {mailEntry&&<React.Suspense fallback={<p role="status">{t("common.loading")}</p>}><MailExpansionHub/></React.Suspense>}
      <div className="dpx-parcel-layout"><section className="verify-card logistics-panel dpx-parcel-send" id="parcel-send">
        <h2 className="logistics-section">{t('oxsteedParcels.sendTitle')}</h2>
        {sectionErrors.stations && <SectionLoadError onRetry={loadStations} />}
        {stationsLoading && <p role="status">{t('common.loading')}</p>}
        <fieldset className="verify-form dpx-parcel-form" disabled={busy && busyKind !== 'quote'}>
          <label className="dpx-check dpx-span-two"><input type="checkbox" checked={form.mailMode} onChange={set('mailMode')}/> {t('oxsteedMail.sendToBox')}</label>
          {form.mailMode?<label data-track-private>{t('oxsteedMail.address')}<input aria-label={t('oxsteedMail.address')} autoComplete="off" dir="ltr" maxLength={36} value={form.mailBoxCode} onChange={set('mailBoxCode')}/></label>:<>
          <label>{t('oxsteedParcels.recipientName')}
            <input autoComplete="name" value={form.recipientName} onChange={set('recipientName')} /></label>
          <label>{t('oxsteedParcels.recipientPhone')}
            <input type="tel" autoComplete="tel" value={form.recipientPhone} onChange={set('recipientPhone')} /></label>
          <label>{t('oxsteedParcels.recipientAccountId')}
            <input value={form.recipientUserId} onChange={set('recipientUserId')} /></label></>}
          {form.mailMode&&<>
            <label>{t('oxsteedMail.mailProduct')}<select value={form.mailProduct} onChange={set('mailProduct')}><option value="parcel">{t('oxsteedMail.productParcel')}</option><option value="letter" disabled={!capability('letters')}>{t('oxsteedMail.productLetter')}</option></select></label>
            <label>{t('oxsteedMail.deliveryMode')}<select value={form.mailDeliveryMode} onChange={set('mailDeliveryMode')}><option value="station">{t('oxsteedMail.deliveryStation')}</option><option value="home" disabled={!capability('home')}>{t('oxsteedMail.delivery_home')}</option><option value="community" disabled={!capability('community')}>{t('oxsteedMail.delivery_community')}</option></select></label>
            {form.mailDeliveryMode!=='station'&&<p>{t('oxsteedMail.deliveryOptInRequired')}</p>}
            {form.mailProduct==='letter'&&<label className="dpx-check dpx-span-two"><input type="checkbox" checked={form.sealedAttested} onChange={set('sealedAttested')}/>{t('oxsteedMail.sealedAttestation')}</label>}
          </>}
          <label>{t('oxsteedParcels.originStation')}
            <select aria-label={t('oxsteedParcels.originStation')} value={form.originStationId} onChange={set('originStationId')}>
              <option value="">{t('oxsteedParcels.chooseStation')}</option>
              {stations.filter(s=>!form.mailMode||s.country_code==='HT').map((s) => (
                <option key={s.id} value={s.id}>{s.name} ({s.country_code})</option>))}
            </select></label>
          {!form.mailMode&&<label>{t('oxsteedParcels.destStation')}
            <select aria-label={t('oxsteedParcels.destStation')} value={form.destStationId} onChange={set('destStationId')}>
              <option value="">{t('oxsteedParcels.chooseStation')}</option>
              {stations.map((s) => (
                <option key={s.id} value={s.id}>{s.name} ({s.country_code})</option>))}
            </select></label>}
          <label>{t('oxsteedParcels.weightKg')}
            <input type="number" min={form.mailMode&&form.mailProduct==='letter'?0.001:0.1} max={form.mailMode&&form.mailProduct==='letter'?0.5:500} step={form.mailMode&&form.mailProduct==='letter'?0.001:0.1}
              value={form.weightKg} onChange={set('weightKg')} /></label>
          <label>{t('oxsteedParcels.currency')}
            <select value={form.currency} onChange={set('currency')}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select></label>
          {!(form.mailMode&&form.mailProduct==='letter')&&<><label>{t('oxsteedParcels.declaredValue', { currency: form.currency })}
            <input type="number" min="0" step="1"
              value={form.declaredValue} onChange={set('declaredValue')} /></label>
          <label>{t('oxsteedParcels.contentsCategory')}
            <select value={form.contentsCategory} onChange={set('contentsCategory')}>
              {CATEGORIES.filter(c=>!form.mailMode||c!=='documents').map((c) => (
                <option key={c} value={c}>{t(`oxsteedParcels.category_${c}`)}</option>))}
            </select></label></>}
          {!form.mailMode&&<label>{t('oxsteedParcels.serviceType')}
            <select value={form.serviceType} onChange={set('serviceType')}>
              <option value="station_station">{t('oxsteedParcels.serviceStation')}</option>
              <option value="last_mile">{t('oxsteedParcels.serviceLastMile')}</option>
              <option value="diaspora_barrel">{t('oxsteedParcels.serviceDiaspora')}</option>
              <option value="merchant">{t('oxsteedParcels.serviceMerchant')}</option>
              <option value="document">{t('oxsteedParcels.serviceDocument')}</option>
              <option value="cold_chain">{t('oxsteedParcels.serviceColdChain')}</option>
            </select></label>}
          <label>{t('oxsteedParcels.paymentMode')}
            <select value={form.paymentMode} onChange={set('paymentMode')}>
              <option value="credit_escrow">{t('oxsteedParcels.payEscrow')}</option>
              <option value="recipient_credit">{t('oxsteedParcels.payRecipient')}</option>
              {!form.mailMode&&<option value="prepaid_partner">{t('oxsteedParcels.payPrepaid')}</option>}
            </select></label>
          {form.paymentMode === 'recipient_credit' && (
            <fieldset className="dpx-span-two dpx-inner-fieldset">
              <legend>{t('oxsteedParcels.namedFeesTitle')}</legend>
              <label className="dpx-check">
                <input type="checkbox" checked={form.feeHandlingDest}
                  onChange={set('feeHandlingDest')} />
                {' '}{t('oxsteedParcels.feeHandlingDest')}</label>
              <label className="dpx-check">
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
              <option value="urgent" disabled={form.mailMode&&!capability('express')}>{t('oxsteedParcels.urgencyUrgent')}</option>
            </select></label>
          <label className="dpx-check dpx-span-two">
            <input type="checkbox" checked={form.attested} onChange={set('attested')} />
            {' '}{t('oxsteedParcels.attestation')}
          </label>
        </fieldset>
        <div className="verify-actions dpx-quote-actions">
          <button type="button" className="logistics-button logistics-button--secondary" disabled={busy || stationsLoading || sectionErrors.stations} onClick={() => run(async () => {
            const revision = draftRevision.current;
            const draft = payload();
            setQuote(null);
            const res = await api.post('/parcels/quote', draft);
            if (mounted.current && revision === draftRevision.current) setQuote(res.data.quote ? { ...res.data.quote, draftRevision: revision } : null);
          }, null, 'quote')}>{busyKind === 'quote' ? t('common.loading') : t('oxsteedParcels.getQuote')}</button>
        </div>
        {!canSend && <p className="dpx-quote-hint">{t('oxsteedParcels.quoteRequired')}</p>}
        {quoteCurrent && (
          <div className="dpx-quote-summary">
            {quote.mailBox&&<p><strong>{t('oxsteedMail.pickupStation')}:</strong> {quote.mailBox.station.name} ({quote.mailBox.station.country_code})</p>}
            {quote.mailDelivery&&<p>{t('oxsteedMail.deliveryWindow')}: {windowLabel(quote.mailDelivery)} · {t('oxsteedMail.routeFee')}: {money(quote.mailDeliveryMinor,quote.currency)}</p>}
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
          <p className="dpx-quote-total">{t('oxsteedParcels.quoteEstimate', { total: money(quote.totalMinor, quote.currency) })}
            {' '}{t('oxsteedParcels.storageTerms', {
              days: quote.storageFreeDays,
              fee: money(quote.storageFeePerDayMinor, quote.currency),
            })}</p>
          </div>
        )}
        <div className="verify-actions dpx-send-actions">
          <button type="button" className="logistics-button logistics-button--primary" disabled={busy || !canSend} onClick={() => run(async () => {
            if (!canSend) return;
            if (!idempotencyRef.current) {
              idempotencyRef.current = `web-${Date.now()}-${Math.random().toString(36).slice(2)}`;
            }
            const res = await api.post('/parcels/shipments', {
              ...payload(), ...(form.mailMode?{mailBoxRevision:quote.mailBox.revision,mailQuoteHash:quote.mailBox.quoteHash}:{}), idempotencyKey: idempotencyRef.current,
            });
            if (!mounted.current) return;
            idempotencyRef.current = null;
            setCreated(res.data);
            setQuote(null);
            speak(t('oxsteedParcels.createdSpoken'));
          })}>{t('oxsteedParcels.sendButton')}</button>
        </div>
        {created?.shipment && (
          <p className="dpx-created" role="status">{t('oxsteedParcels.trackingCode')}: <strong>{created.shipment.tracking_code}</strong>{created.shipment.total_minor != null && <> · {money(created.shipment.total_minor, created.shipment.currency)} {created.shipment.currency}</>}
            {' '}{t('oxsteedParcels.recipientCodeOnly')}</p>
        )}
      </section>

      <section className="verify-card logistics-panel dpx-parcel-track" id="parcel-track">
        <h2 className="logistics-section">{t('oxsteedParcels.trackTitle')}</h2>
        <div className="verify-form">
          <label>{t('oxsteedParcels.trackingCode')}
            <input value={trackCode} onChange={(e) => { trackRevision.current += 1; setTracked(null); setTrackCode(e.target.value); }} /></label>
        </div>
        <div className="verify-actions">
          <button type="button" disabled={busy || !trackCode.trim()} className="logistics-button logistics-button--primary" onClick={() => run(async () => {
            const revision = trackRevision.current;
            setTracked(null);
            const res = await api.get(`/parcels/track/${encodeURIComponent(trackCode.trim())}`);
            if (mounted.current && trackRevision.current === revision) setTracked(res.data);
          }, null, 'track')}>{t('oxsteedParcels.trackButton')}</button>
        </div>
        {tracked?.shipment && (
          <div>
            <div className="logistics-toolbar"><strong>{tracked.shipment.tracking_code}</strong><span className="logistics-status" data-tone={statusTone(tracked.shipment.status)}>{t(`oxsteedParcels.status_${tracked.shipment.status}`)}</span></div>
            <ul className="verify-list">
              {(tracked.custody || []).map((c, i) => (
                <li key={i}><span>{c.event_type}</span>
                  <span>{new Date(c.created_at).toLocaleString(i18n.language)}</span></li>
              ))}
            </ul>
          </div>
        )}
      </section></div>

      <section className="verify-card logistics-panel" id="parcel-mine">
        <h2 className="logistics-section">{t('oxsteedParcels.mineTitle')}</h2>
        <label>{t('oxsteedMail.mailbox')}<select aria-label={t('oxsteedMail.mailbox')} value={mailFilter} onChange={e=>{const filter=e.target.value;setDeskCode('');mailFilterRef.current=filter;setMailFilter(filter);setNextMailCursor(null);loadMine({filter});}}>
          <option value="all">{t('oxsteedMail.all')}</option><option value="mail">{t('oxsteedMail.title')}</option><option value="recipient">{t('oxsteedMail.inbound')}</option><option value="sender">{t('oxsteedMail.outbound')}</option><option value="station">{t('oxsteedMail.stationDesk')}</option>
        </select></label>
        {showDesk && (
          <div className="verify-form dpx-station-lookup" data-track-private>
            <label>{t('oxsteedParcels.deskLookup')}
              <input type="search" autoComplete="off" dir="ltr" value={deskCode} maxLength={32}
                onChange={e => setDeskCode(e.target.value)} aria-describedby="parcel-desk-help" />
            </label>
            <p className="logistics-muted" id="parcel-desk-help">{t('oxsteedParcels.deskHelp')}</p>
            <div className="verify-actions">
              <button type="button" disabled={busy || mineLoading || stationsLoading}
                onClick={() => Promise.all([loadMine(), loadStations()])}>{t('common.refresh')}</button>
              {deskCode && <button type="button" onClick={() => setDeskCode('')}>{t('oxsteedParcels.clearLookup')}</button>}
            </div>
            {deskQuery && referenceAvailable && records.length === 0 && (
              <p role="status">{t('oxsteedParcels.deskNoMatch')}</p>
            )}
          </div>
        )}
        <label>{t('oxsteedParcels.exceptionNote')}
          <input value={exceptionNote}
            onChange={(e) => setExceptionNote(e.target.value)} /></label>
        {focusShipmentId&&<a href={mailEntry?'/parcels/mail':'/parcels'} data-track-private>{retailStationCopy(language).allParcels}</a>}
        {sectionErrors.mine && <SectionLoadError onRetry={loadMine} />}
        {mineLoading && <p role="status">{t('common.loading')}</p>}
        {!mineLoading && mineLoaded && records.length === 0 && !sectionErrors.mine && <p>{t('oxsteedParcels.mineEmpty')}</p>}
        <ul className="verify-list">
          {records.map((s) => (
            <li key={s.id} className="dpx-parcel-record">
              <div className="dpx-parcel-record-summary"><strong><bdi>{s.tracking_code}</bdi></strong> {s.mail_box_shipment&&<span>{t('oxsteedMail.title')}</span>} <span className="logistics-status" data-tone={statusTone(s.status)}>{t(`oxsteedParcels.status_${s.status}`)}</span>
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
              </div>
              {s.mail_delivery_window&&<p>{t('oxsteedMail.deliveryWindow')}: {windowLabel(s.mail_delivery_window)}</p>}
              {s.mail_destination&&<div data-track-private><p>{t('oxsteedMail.landmark')}: {s.mail_destination.landmark}</p><p>{s.mail_destination.latitude}, {s.mail_destination.longitude}</p></div>}
              {s.mail_box_shipment&&s.dest_station_name&&<p>{t('oxsteedMail.pickupStation')}: <bdi>{s.dest_station_name}</bdi></p>}
              {references.get(s.id) && (
                <div className="dpx-station-reference" data-track-private>
                  <span>{t('oxsteedParcels.destStation')} · <bdi>{references.get(s.id).location}</bdi></span>
                  <p className="logistics-muted">{t('oxsteedParcels.referenceHelp')}</p>
                  <button type="button" className="logistics-button logistics-button--secondary" disabled={busy}
                    onClick={() => {
                      try { printStationReference(references.get(s.id), t, i18n); }
                      catch { setError(t('oxsteedParcels.printUnavailable')); }
                    }}>{t('oxsteedParcels.printReference')}</button>
                </div>
              )}
              <span className="verify-actions dpx-parcel-record-actions">
                {(() => {
                  const roles = s.roles || [];
                  const has = (...r) => r.some((x) => roles.includes(x));
                  const terminal = ['delivered', 'returned', 'cancelled', 'lost'].includes(s.status);
                  return (<>
                {has('recipient') && s.payment_mode === 'recipient_credit'
                  && !s.recipient_consent_at && !terminal && (
                  <button type="button" disabled={mineActionDisabled} onClick={() => run(
                    () => api.post(`/parcels/shipments/${s.id}/recipient-consent`,
                      { expectedAmountMinor: s.recipient_fee_minor }))}>
                    {t('oxsteedParcels.actionConsent', {
                      fee: money(s.recipient_fee_minor, s.currency) })}</button>)}
                {has('sender') && s.sender_reweigh_due_minor > 0 && !terminal && (
                  <button type="button" disabled={mineActionDisabled} onClick={() => run(
                    () => api.post(`/parcels/shipments/${s.id}/sender-consent`,
                      { expectedAmountMinor: s.sender_reweigh_due_minor }))}>
                    {t('oxsteedParcels.actionSenderConsent', {
                      fee: money(s.sender_reweigh_due_minor, s.currency) })}</button>)}
                {has('recipient') && !terminal && (
                  <button type="button" disabled={mineActionDisabled} onClick={() => run(async () => {
                    const res = await api.post(`/parcels/shipments/${s.id}/pickup-code`, {});
                    setMyCode((p) => ({ ...p, [s.id]: res.data.pickupCode }));
                  })}>{t('oxsteedParcels.actionPickupCode')}</button>)}
                {has('recipient') && !terminal && !mineLoading && !sectionErrors.mine && myCode[s.id] && (
                  <strong>{t('oxsteedParcels.yourPickupCode')}: {myCode[s.id]}</strong>)}
                {s.mail_product==='letter'&&!terminal&&has('origin_station','dest_station','driver')&&<label className="dpx-check"><input type="checkbox" checked={sealedChecks[s.id]===true} onChange={e=>setSealedChecks(v=>({...v,[s.id]:e.target.checked}))}/>{t('oxsteedMail.sealExteriorCheck')}</label>}
                {has('origin_station') && s.status === 'created' && (
                  <>
                    <input aria-label={t('oxsteedParcels.actualWeightKg')}
                      type="number" min={s.mail_product==='letter'?0.001:0.1} step={s.mail_product==='letter'?0.001:0.1}
                      placeholder={t('oxsteedParcels.actualWeightKg')}
                      value={actualWeights[s.id] || ''}
                      onChange={(e) => setActualWeights(
                        (p) => ({ ...p, [s.id]: e.target.value }))} />
                    <button type="button" disabled={mineActionDisabled} onClick={() => run(
                      () => api.post(`/parcels/shipments/${s.id}/intake`, {
                        sealedIntact:sealedChecks[s.id]===true,
                        actualWeightGrams: actualWeights[s.id]
                          ? Math.round(Number(actualWeights[s.id]) * 1000) : null,
                      }))}>{t('oxsteedParcels.actionIntake')}</button>
                  </>)}
                {s.pending_handoff && !s.pending_handoff_by_me
                  && has('driver', 'origin_station', 'dest_station') && (
                  <button type="button" disabled={mineActionDisabled} onClick={() => run(
                    () => api.post(`/parcels/shipments/${s.id}/confirm-handoff`, {sealedIntact:sealedChecks[s.id]===true}))}>
                    {t('oxsteedParcels.actionConfirmHandoff')}</button>)}
                {s.pending_handoff && s.pending_handoff_by_me && (
                  <span>{t('oxsteedParcels.pendingHandoffSelfRemedy')}</span>)}
                {s.pending_handoff && !s.pending_handoff_by_me && (
                  <span>{t('oxsteedParcels.pendingHandoff')}</span>)}
                {has('driver') && (s.status === 'in_transit' || (s.mail_box_shipment && s.status==='exception' && s.exception_from_status==='out_for_delivery') || (s.station_pickup_only===true&&s.status==='out_for_delivery')) && !s.pending_handoff && (
                  <button type="button" disabled={mineActionDisabled} onClick={() => run(
                    () => api.post(`/parcels/shipments/${s.id}/arrive`, {}))}>
                    {s.status!=='in_transit'?t('oxsteedMail.returnToStation'):t('oxsteedParcels.actionArrive')}</button>)}
                {has('driver', 'dest_station') && s.status === 'at_dest_station'
                  && !s.pending_handoff && s.station_pickup_only!==true && (!s.mail_box_shipment||s.mail_delivery_mode!=='station') && (
                  <button type="button" disabled={mineActionDisabled} onClick={() => run(
                    () => api.post(`/parcels/shipments/${s.id}/out-for-delivery`, {}))}>
                    {t('oxsteedParcels.actionOutForDelivery')}</button>)}
                {has('sender', 'recipient') && s.storage_fee_due_minor > 0 && (
                  <button type="button" disabled={mineActionDisabled} onClick={() => run(
                    () => api.post(`/parcels/shipments/${s.id}/pay-storage`, {}))}>
                    {t('oxsteedParcels.actionPayStorage')}</button>)}
                {has('driver', 'dest_station')
                  && ['at_dest_station', 'out_for_delivery'].includes(s.status)
                  && (s.station_pickup_only!==true||(has('dest_station')&&s.status==='at_dest_station'))
                  && (!s.mail_box_shipment||s.mail_delivery_mode==='station'||(has('driver')&&s.status==='out_for_delivery'))
                  && !s.pending_handoff && (
                  <>
                    <input aria-label={t('oxsteedParcels.pickupCode')}
                      value={pickupCodes[s.id] || ''}
                      onChange={(e) => setPickupCodes(
                        (p) => ({ ...p, [s.id]: e.target.value }))} />
                    <button type="button" disabled={mineActionDisabled} onClick={() => run(
                      () => api.post(`/parcels/shipments/${s.id}/deliver`,
                        { pickupCode: pickupCodes[s.id] || '',sealedIntact:sealedChecks[s.id]===true }))}>
                      {t('oxsteedParcels.actionDeliver')}</button>
                  </>)}
                {s.mail_driver_release_token&&has('driver','origin_station','dest_station')&&(
                  <>
                    {s.mail_driver_split_preview&&<p>{t('oxsteedMail.driverSplitTerms',{
                      linehaul:money(s.mail_driver_split_preview.linehaulPayMinor,s.currency),
                      lastMile:money(s.mail_driver_split_preview.lastMilePayMinor,s.currency)
                    })}</p>}
                    <button type="button" disabled={mineActionDisabled} onClick={()=>run(()=>api.post(
                      `/parcels/shipments/${s.id}/mail-release-driver`,{
                        expectedAssignment:s.mail_driver_release_token,
                        ...(s.mail_driver_split_preview?{confirmSplit:true,
                          expectedLinehaulMinor:s.mail_driver_split_preview.linehaulPayMinor,
                          expectedLastMileMinor:s.mail_driver_split_preview.lastMilePayMinor}:{})
                      }
                    ))}>{t(s.mail_driver_release_stage==='split'?'oxsteedMail.releaseDriverSplit':s.mail_driver_release_stage==='replacement'?'oxsteedMail.releaseLastMileDriver':'oxsteedMail.releaseDriver')}</button>
                  </>)}
                {has('recipient')&&s.mail_rebook_available&&(
                  <div data-track-private>
                    <button type="button" disabled={mineActionDisabled} onClick={async()=>{
                      const result=await run(()=>api.get(`/parcels/mail/delivery/shipments/${s.id}/recovery-options`),null,'recovery-read');
                      if(!result||!mounted.current)return;
                      setRecoveryOptions(p=>({...p,[s.id]:{source:s.mail_current_route_id,routes:result.data.routes||[]}}));
                      setRecoverySelection(p=>({...p,[s.id]:''}));
                    }}>{t('oxsteedMail.rebookWindow')}</button>
                    {recoveryOptions[s.id]?.source===s.mail_current_route_id&&(
                      recoveryOptions[s.id].routes.length? <>
                        <select aria-label={t('oxsteedMail.rebookWindow')} value={recoverySelection[s.id]||''}
                          disabled={mineActionDisabled} onChange={e=>setRecoverySelection(p=>({...p,[s.id]:e.target.value}))}>
                          <option value="">{t('oxsteedMail.rebookWindow')}</option>
                          {recoveryOptions[s.id].routes.map(route=><option key={route.id} value={route.id}>
                            {windowLabel(route)}{route.communityPoint?' · '+route.communityPoint.landmark:''}
                          </option>)}
                        </select>
                        <button type="button" disabled={mineActionDisabled||!recoverySelection[s.id]} onClick={()=>run(
                          ()=>api.post(`/parcels/mail/delivery/shipments/${s.id}/rebook`,{
                            routeId:recoverySelection[s.id],expectedRouteId:s.mail_current_route_id,consent:true
                          })
                        )}>{t('oxsteedMail.rebookConfirm')}</button>
                      </>:<p>{t('oxsteedMail.rebookNoRoutes')}</p>)}
                  </div>)}
                {has('driver', 'origin_station', 'dest_station')
                  && ['dropped_off', 'in_transit', 'at_dest_station', 'out_for_delivery']
                    .includes(s.status) && (
                  <button type="button" disabled={mineActionDisabled} onClick={() => run(
                    () => api.post(`/parcels/shipments/${s.id}/exception`,
                      { note: exceptionNote }))}>
                    {t('oxsteedParcels.actionException')}</button>)}
                {has('driver', 'origin_station', 'dest_station')
                  && s.status === 'exception' && (
                  <>
                    <button type="button" disabled={mineActionDisabled || (s.mail_delivery_window&&Date.parse(s.mail_delivery_window.endsAt)<=Date.now())} onClick={() => run(
                      () => api.post(`/parcels/shipments/${s.id}/resume-exception`, {}))}>
                      {t('oxsteedParcels.actionResume')}</button>
                    <button type="button" disabled={mineActionDisabled} onClick={() => run(
                      () => api.post(`/parcels/shipments/${s.id}/return`,
                        { note: exceptionNote }))}>
                      {t('oxsteedParcels.actionReturn')}</button>
                  </>)}
                {has('sender') && (s.status === 'created'
                  || (s.status === 'dropped_off'
                    && (s.sender_reweigh_due_minor > 0
                      || (s.payment_mode === 'prepaid_partner'
                        && s.prepaid_funded_minor < s.total_minor)))) && (
                  <button type="button" disabled={mineActionDisabled} onClick={() => run(
                    () => api.post(`/parcels/shipments/${s.id}/cancel`, {}))}>
                    {t('oxsteedParcels.actionCancel')}</button>)}
                  </>);
                })()}
              </span>
            </li>
          ))}
        </ul>
      {nextMailCursor&&!deskQuery&&<button type="button" disabled={mineLoading||Boolean(sectionErrors.mine)} onClick={()=>loadMine({cursor:nextMailCursor,append:true})}>{t('common.loadMore')}</button>}
      </section>

      <section className="verify-card logistics-panel" id="parcel-driver">
        <div className="logistics-toolbar dpx-driver-heading"><h2 className="logistics-section">{t('oxsteedParcels.driverTitle')}</h2><button type="button" className="logistics-button logistics-button--secondary" disabled={busy || offerLoading} onClick={loadOffers} data-track-private>{t('common.refresh')}</button></div>
        {sectionErrors.offers && <SectionLoadError onRetry={loadOffers} />}
        <p>{t('oxsteedParcels.driverBody')}</p>
        <p>{t('oxsteedParcels.stationOwnerDriverNote')}</p>
        <p>{t('oxsteedParcels.bondHeldNote')}</p>
        <p>{t('oxsteedParcels.bondSlashNote')}</p>
        {offerLoading && <p role="status">{t('common.loading')}</p>}
        {!offerLoading && offerState === 'required' && <p>{t('oxsteedParcels.driverNotRegistered')}</p>}
        {!offerLoading && offerState === 'registered' && driverBond && driverBond.bondMinor != null && (
          <p>{t('oxsteedParcels.bondStatusLine', {
            bond: money(driverBond.bondMinor, driverBond.bondCurrency),
            reserved: money(driverBond.bondReservedMinor,
              driverBond.bondCurrency),
            available: money(driverBond.bondAvailableMinor,
              driverBond.bondCurrency),
          })}</p>)}
        {offerState === 'registered' && driverBond?.bondReductionBlocked && (
          <p role="alert">{t('oxsteedParcels.bondReductionBlocked')}</p>)}
        {offerState === 'registered' && (driverBond?.recentBondSlashes || []).length > 0 && (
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
            <input type="number" min="0" step="0.01" value={bond.amount}
              disabled={driverActionDisabled} onChange={(e) => { bondEdited.current = true; bondIdempotencyRef.current = null; setBond((b) => ({ ...b, amount: e.target.value })); }} /></label>
          <label>{t('oxsteedParcels.bondCurrency')}
            <select aria-label={t('oxsteedParcels.bondCurrency')} value={bond.currency}
              disabled={driverActionDisabled} onChange={(e) => { bondEdited.current = true; bondIdempotencyRef.current = null; setBond((b) => ({ ...b, currency: e.target.value })); }}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select></label>
        </div>
        <div className="verify-actions">
          <button type="button" className="logistics-button logistics-button--primary" disabled={driverActionDisabled || !bondTargetValid} onClick={() => run(async () => {
            if (driverActionDisabled || !bondTargetValid) return;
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
            bondEdited.current = false;
          })}>
            {t((offerState === 'registered' || (offerState === 'error' && driverBond)) ? 'oxsteedParcels.updateDriverBond' : 'oxsteedParcels.driverRegister')}</button>
        </div>
        {!offerLoading && offerState === 'registered' && !offers.length && <p className="dpx-empty">{t('oxsteedParcels.offersEmpty')}</p>}
        <ul className="verify-list">
          {offerState === 'registered' && offers.map((o) => (
            <li key={o.id}>
              <span>{o.tracking_code} · {o.origin_station_name || ''}
                {' → '}{o.mail_last_mile_only?t('oxsteedMail.lastMileOnly'):o.dest_station_name || ''}
                {' '}· {t('oxsteedParcels.driverPay', {
                  pay: money(o.driver_pay_minor, o.currency) })}
                {o.mail_delivery_window&&<> · {t('oxsteedMail.deliveryWindow')}: {windowLabel(o.mail_delivery_window)}</>}
                {o.required_bond_minor > 0 && (
                  <> · {t('oxsteedParcels.requiredBond', {
                    bond: money(o.required_bond_minor, o.currency) })}</>)}</span>
              <button type="button" disabled={driverActionDisabled} onClick={() => run(
                () => api.post(`/parcels/shipments/${o.id}/driver-accept`, {}))}>
                {t('oxsteedParcels.driverAccept')}</button>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
