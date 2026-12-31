import React, { useCallback, useEffect, useRef, useState } from 'react';
import PrintedCredit from '../components/credit/PrintedCredit';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { currentAuthEpoch } from '../api/authSessionEpoch';
import { exactMajorToMinor, exactMinorMoney, scopedCreditKey, sessionCurrent } from './creditQrSurface';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import './CreditCashbackStationsPage.css';
import '../styles/CreditCustomerExperience.css';
import './CreditQrSurface.css';
import QRCodeStyling from 'qr-code-styling';
import StationPinForm from '../components/pins/StationPinForm';
import SectionLoadError from '../components/SectionLoadError';
import { speechLangFor, pickVoice, creoleVoiceMissing } from './creditVoice';

// Credit cashback wallet + OxSteed Stations (approved spec 2026-12-15).
// Bonus Credit spends inside OxSteed only. Station flow: agent creates
// a live single-use code, customer confirms with agent code plus PIN.
// No SMS code in the loop. Assisted mode speaks the amount (Creole
// first in Haiti via the ht locale and speech language).
function toMinor(amount,currencyCode) {
 const value=exactMajorToMinor(amount,currencyCode);
 if(value==null){const err=new Error('invalid amount');err.code='station_amount_invalid';throw err;}
 return value;
}
const money=exactMinorMoney;

export default function CreditCashbackStationsPage(){
 const {user}=useAuth();
 return <CashbackStationsBody key={scopedCreditKey(user)} user={user}/>;
}
function CashbackStationsBody({user}) {
 const signedIn=Boolean(user?.id);
 const epoch=useRef(currentAuthEpoch()).current;
 const alive=useRef(true),mutationLock=useRef(false),confirmLock=useRef(false),readSequence=useRef({});
 const [running,setRunning]=useState(false);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;if(window.speechSynthesis)window.speechSynthesis.cancel();};},[]);
 const current=()=>alive.current&&sessionCurrent(epoch);
  const { t, i18n } = useTranslation('credit');
  const [wallet, setWallet] = useState(null);
  const [stations, setStations] = useState([]);
  const [mine, setMine] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [assisted, setAssisted] = useState(false);
  const [session, setSession] = useState(null);
  const [form, setForm] = useState({ name: '', countryCode: 'HT', amount: '', currencyCode: 'HTG', kind: 'cash_in', spreadBps: '0', masterStationId: '' });
  const [fxRates, setFxRates] = useState([]);
  const [repay, setRepay] = useState({ amount: '', currencyCode: 'HTG' });
  const [wholesale, setWholesale] = useState({ amount: '', currencyCode: 'HTG' });
  const [circles, setCircles] = useState([]);
  const [circleDetail, setCircleDetail] = useState(null);
  const [circleDetailRead,setCircleDetailRead]=useState({id:null,loading:false,error:false});
  const circleDetailSeq=useRef(0),circleDetailId=useRef(null);
  const [circleForm, setCircleForm] = useState({ name: '', amount: '', currencyCode: 'HTG', cycleDays: '30' });
  const [memberQuery, setMemberQuery] = useState('');
  const [memberResults, setMemberResults] = useState([]);
  const [memberSearchRetry, setMemberSearchRetry] = useState(0);
  const memberResultsQueryRef = useRef('');
  const [selectedMembers, setSelectedMembers] = useState([]);
  const [circleCreateKey, setCircleCreateKey] = useState(null);
  const stationEntry=useRef(!signedIn||window.location.pathname.endsWith('/station-confirm')||new URLSearchParams(window.location.search).has('t')).current;
  const [confirm, setConfirm] = useState(() => ({
    token: new URLSearchParams(window.location.search).get('t') || '',
    agentCode: '', pin: '', phone: '',
  }));
  // Station PIN state (D-2283): null is unknown (still loading, fetch
  // failed, or signed out for the provisional flow) and never blocks
  // confirm; the error-code path below is the fallback. Known not
  // set shows the inline set-PIN remedy first, burning zero of the
  // three session attempts.
  const [pinStatus, setPinStatus] = useState(null);
  const [pinRemedy, setPinRemedy] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [voiceMissing, setVoiceMissing] = useState(false);
  const [claimsData, setClaims] = useState([]);
  const [issuedCode, setIssuedCode] = useState('');
  const [claimForm, setClaimForm] = useState({ amount: '', currencyCode: 'HTG' });
  const [redeem, setRedeem] = useState({ code: '', pin: '' });
  const [retrying, setRetrying] = useState(false);
  // Selected-station workspace + signed consent preview state.
  const [selectedStationId, setSelectedStationId] = useState('');
  const [workspaceData, setWorkspace] = useState(null);
  const [myTx, setMyTx] = useState([]);
  const [preview, setPreview] = useState(null);
  const [previewing, setPreviewing] = useState(false);
  const [inventoryForm, setInventoryForm] = useState({ amount: '', currencyCode: 'HTG' });
  const [feedback, setFeedback] = useState({});
  const autoRetriedRef = useRef(false);
  // Section honesty (D-3040..D-3041): every secondary read settles
  // independently. A failure is named with SectionLoadError (common
  // keys) and a retry that reruns the exact fetch; stale rows for the
  // same context stay, and no section renders false-empty, absent, or
  // zero because a fetch failed. Money movement is unchanged.
  const [sectionErrors, setSectionErrors] = useState({});
  const [sectionReady,setSectionReady]=useState({});
  const startSection=useCallback(section=>{
    const sequence=(readSequence.current[section]||0)+1;readSequence.current[section]=sequence;
    setSectionReady(r=>({...r,[section]:false}));return sequence;
  },[]);
  const validSection=(section,seq)=>current()&&readSequence.current[section]===seq;
  const confirmSection=section=>setSectionReady(r=>({...r,[section]:true}));
  const expectArray=value=>{if(!Array.isArray(value))throw new Error('read unavailable');return value;};
  const markSectionError = useCallback((section) => {
    setSectionErrors((current) => (current[section] ? current : { ...current, [section]: true }));
  }, []);
  const clearSectionError = useCallback((section) => {
    setSectionErrors((current) => {
      if (!current[section]) return current;
      const next = { ...current };
      delete next[section];
      return next;
    });
  }, []);
  const loadWallet = useCallback(async () => {
    if(!signedIn)return;
    const seq=startSection('wallet');
    try {
      const r=await api.get('/credit-cashback/wallet');
      if(!validSection('wallet',seq))return;
      if(!Array.isArray(r.data?.balances)||!Array.isArray(r.data?.history))throw new Error('read unavailable');setWallet(r.data); clearSectionError('wallet');confirmSection('wallet');
    } catch { if(validSection('wallet',seq))markSectionError('wallet'); }
  }, [signedIn, startSection, clearSectionError, markSectionError]);
  const loadFinder = useCallback(async () => {

    const seq=startSection('finder');
    try {
      const r=await api.get('/credit-cashback/stations/finder');
      if(!validSection('finder',seq))return;
      setStations(expectArray(r.data?.stations)); clearSectionError('finder');confirmSection('finder');
    } catch { if(validSection('finder',seq))markSectionError('finder'); }
  }, [signedIn, startSection, clearSectionError, markSectionError]);
  const loadMine = useCallback(async () => {
    if(!signedIn)return;
    const seq=startSection('mine');
    try {
      const r=await api.get('/credit-cashback/stations/mine');
      if(!validSection('mine',seq))return;
      const m=expectArray(r.data?.stations);setMine(m);setSelectedStationId(previous=>m.some(st=>String(st.id)===String(previous))?previous:(m[0]?.id??'')); clearSectionError('mine');confirmSection('mine');
    } catch { if(validSection('mine',seq))markSectionError('mine'); }
  }, [signedIn, startSection, clearSectionError, markSectionError]);
  const loadFxRates = useCallback(async () => {

    const seq=startSection('fxRates');
    try {
      const r=await api.get('/credit-cashback/stations/fx-rates');
      if(!validSection('fxRates',seq))return;
      setFxRates(expectArray(r.data?.rates)); clearSectionError('fxRates');confirmSection('fxRates');
    } catch { if(validSection('fxRates',seq))markSectionError('fxRates'); }
  }, [signedIn, startSection, clearSectionError, markSectionError]);
  const loadCircles = useCallback(async () => {
    if(!signedIn)return;
    const seq=startSection('circles');
    try {
      const r=await api.get('/credit-cashback/circles');
      if(!validSection('circles',seq))return;
      setCircles(expectArray(r.data?.circles)); clearSectionError('circles');confirmSection('circles');
    } catch { if(validSection('circles',seq))markSectionError('circles'); }
  }, [signedIn, startSection, clearSectionError, markSectionError]);
  const loadMyTx = useCallback(async () => {
    if(!signedIn)return;
    const seq=startSection('myTx');
    try {
      const r=await api.get('/credit-cashback/stations/my-transactions');
      if(!validSection('myTx',seq))return;
      setMyTx(expectArray(r.data?.transactions)); clearSectionError('myTx');confirmSection('myTx');
    } catch { if(validSection('myTx',seq))markSectionError('myTx'); }
  }, [signedIn, startSection, clearSectionError, markSectionError]);
  const load = useCallback(async () => {
    await Promise.all([loadFinder(),loadFxRates(),...(signedIn?[loadWallet(),loadMine(),loadCircles(),loadMyTx()]:[])]);
  }, [signedIn,loadWallet, loadFinder, loadMine, loadFxRates, loadCircles, loadMyTx]);
  useEffect(() => { load(); }, [load]);
  const selectedStation = mine.find((st) => String(st.id) === String(selectedStationId)) || null;
  // Workspace and claims belong to one station: rows for another
  // station are not stale, they are wrong, so a station switch clears
  // them; a same-station refresh failure keeps them and is named.
  const workspaceStationRef = useRef('');
  const selectionRef=useRef(selectedStationId);selectionRef.current=selectedStationId;
  const workspace=String(workspaceStationRef.current)===String(selectedStationId)?workspaceData:null;
  const claims=String(workspaceStationRef.current)===String(selectedStationId)?claimsData:[];
  const loadStationWorkspace = useCallback(async (stationId) => {
    if (!signedIn||!stationId) return;
    const seq=startSection('workspace');
    try {
      const r = await api.get(`/credit-cashback/stations/${stationId}/workspace`);
      if (workspaceStationRef.current !== stationId || !validSection('workspace',seq)) return;
      if(!r.data?.station||!Array.isArray(r.data?.inventory)||!Array.isArray(r.data?.openSessions)||!Array.isArray(r.data?.transactions)||!Array.isArray(r.data?.complaints))throw new Error('workspace unavailable');
      setWorkspace(r.data); clearSectionError('workspace'); confirmSection('workspace');
    } catch {
      if (workspaceStationRef.current === stationId&&validSection('workspace',seq)) markSectionError('workspace');
    }
  }, [signedIn,startSection,clearSectionError, markSectionError]);
  const loadClaims = useCallback(async (stationId) => {
    if (!signedIn||!stationId) return;
    const seq=startSection('claims');
    try {
      const r = await api.get(`/credit-cashback/stations/${stationId}/claim-codes`);
      if (workspaceStationRef.current !== stationId||!validSection('claims',seq)) return;
      setClaims(expectArray(r.data?.claims)); clearSectionError('claims');confirmSection('claims');
    } catch {
      if (workspaceStationRef.current === stationId&&validSection('claims',seq)) markSectionError('claims');
    }
  }, [signedIn,startSection,clearSectionError, markSectionError]);
  const loadWorkspace = useCallback(async (stationId) => {
    if (!signedIn||!stationId) {
      workspaceStationRef.current = '';
      setWorkspace(null); setClaims([]);setSession(null);setIssuedCode('');
      clearSectionError('workspace'); clearSectionError('claims');
      return;
    }
    if (workspaceStationRef.current !== stationId) {
      workspaceStationRef.current = stationId;
      setWorkspace(null); setClaims([]);setSession(null);setIssuedCode('');
      clearSectionError('workspace'); clearSectionError('claims');
    }
    await Promise.all([loadStationWorkspace(stationId), loadClaims(stationId)]);
  }, [signedIn,clearSectionError, loadStationWorkspace, loadClaims]);
  useEffect(() => { loadWorkspace(selectedStationId); }, [loadWorkspace, selectedStationId]);
  const loadPinStatus = useCallback(async () => {
    if(!signedIn)return;const seq=startSection('pin');
    try {
      const r = await api.get('/credit-cashback/pin');
      if(!validSection('pin',seq))return;
      if(typeof r.data?.pinSet!=='boolean'||typeof r.data?.pinLocked!=='boolean')throw new Error('pin unavailable');
      setPinStatus({pinSet:r.data.pinSet,pinLocked:r.data.pinLocked});
      clearSectionError('pin');confirmSection('pin');
    } catch { if(validSection('pin',seq))markSectionError('pin'); }
  }, [signedIn,startSection,clearSectionError, markSectionError]);
  useEffect(() => { loadPinStatus(); }, [loadPinStatus]);

  // Creole voice (D-2374): ht-HT with a matching device voice, or an
  // honest no-voice note. Never Creole text through a French voice.
  const speak = (text) => {
    if (!assisted || !window.speechSynthesis) return;
    const voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
    if (creoleVoiceMissing(voices, i18n.language)) { setVoiceMissing(true); return; }
    setVoiceMissing(false);
    const u = new SpeechSynthesisUtterance(text);
    u.lang = speechLangFor(i18n.language);
    const voice = pickVoice(voices, i18n.language);
    if (voice) u.voice = voice;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  };
  useEffect(() => {
    if (!assisted || !window.speechSynthesis) { setVoiceMissing(false); return undefined; }
    const check = () => setVoiceMissing(
      creoleVoiceMissing(window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [], i18n.language));
    check();
    window.speechSynthesis.addEventListener?.('voiceschanged', check);
    return () => window.speechSynthesis.removeEventListener?.('voiceschanged', check);
  }, [assisted, i18n.language]);
  const run = async (fn) => {
    if(!signedIn||!current()||mutationLock.current||confirmLock.current)return;
    mutationLock.current=true;setRunning(true);setError('');setNotice('');
    try {await fn();if(!current())return;setNotice(t('cashback.success'));await load();if(current())await loadWorkspace(selectionRef.current);}
    catch(err){if(current())setError(t(err.code==='station_amount_invalid'?'cashback.invalidExactAmount':'cashback.error'));}
    finally {mutationLock.current=false;setRunning(false);}
  };

  const knownPinNotSet = Boolean(pinStatus && !pinStatus.pinSet);
  const showPinRemedy = pinRemedy
    || (knownPinNotSet ? 'not_set' : (pinStatus?.pinLocked ? 'locked' : null));

  // Confirm with localized errors by code (D-2283). pin_not_set and
  // pin_locked open the inline step-up remedy, preserving token and
  // agent code and clearing the confirm PIN field; the typed PIN is
  // never reused as the new PIN. pin_incorrect does not auto-open
  // the reset form. A retry that returns pin_not_set again stops
  // with the manage-PINs link instead of looping.
  // Consent preview: facts first, PIN fields only after. The
  // signed consent token from preview is what confirm accepts.
  const previewSeq=useRef(0),previewToken=useRef(''),tokenRef=useRef(confirm.token);
  tokenRef.current=confirm.token;
  const doPreview = useCallback(async (tokenValue) => {
    const token = String(tokenValue || '').trim();
    if (!token) return false;
    const sequence=++previewSeq.current;previewToken.current='';setPreview(null);
    setError(''); setPreviewing(true);
    try {
      const params = new URLSearchParams(window.location.search);
      const r = await api.post('/credit-cashback/stations/sessions/preview', {
        token,
        sessionId: token === params.get('t') ? (params.get('s') || null) : null,
      });
      if(!current()||sequence!==previewSeq.current||token!==String(tokenRef.current).trim())return false;
      if(!r.data?.consent||!r.data?.consentToken)throw new Error('consent unavailable');
      previewToken.current=token;setPreview(r.data);
      return true;
    } catch {
      if(current()&&sequence===previewSeq.current){setPreview(null);setError(t('cashback.error'));}
      return false;
    } finally { if(current()&&sequence===previewSeq.current)setPreviewing(false); }
  }, [t]);
  const initialTokenRef = useRef(confirm.token);
  useEffect(() => {
    if (initialTokenRef.current) doPreview(initialTokenRef.current);
    // QR landing only: preview once for the token in the URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const doConfirm = async (pinValue, isRetry) => {
    if(confirmLock.current||mutationLock.current||!current())return false;
    if (!preview?.consentToken||previewToken.current!==String(confirm.token).trim()) { setError(t('cashback.consentReviewFirst')); return false; }
    confirmLock.current=true;setError(''); setNotice(''); setConfirming(true);
    try {
      await api.post('/credit-cashback/stations/sessions/confirm', {
        ...confirm,token:previewToken.current, pin: pinValue, consentToken: preview.consentToken,
      });
      if(!current())return false;
      previewToken.current='';setPreview(null);
      setConfirm((c) => ({ ...c, pin: '' }));
      setPinRemedy(null);
      autoRetriedRef.current = false;
      setNotice(t('cashback.success'));
      await load();
      return true;
    } catch (e) {
      const code = e?.response?.data?.code;
      setConfirm((c) => ({ ...c, pin: '' }));
      if (code === 'pin_not_set' && isRetry) {
        setPinRemedy(null);
        setError(t('cashback.pinNotSetAgain'));
      } else if (code === 'pin_not_set') {
        setPinStatus({ pinSet: false, pinLocked: false });
        setPinRemedy('not_set');
        setError(t('cashback.pinNotSet'));
      } else if (code === 'pin_locked') {
        setPinStatus({ pinSet: true, pinLocked: true });
        setPinRemedy('locked');
        setError(t('cashback.pinLocked'));
      } else if (code === 'pin_incorrect') {
        setError(t('cashback.pinIncorrect'));
      } else if (code === 'station_consent_required' || code === 'station_consent_invalid'
        || code === 'station_kind_unavailable' || code === 'station_session_expired') {
        setPreview(null);
        setError(t('cashback.consentChanged'));
      } else {
        setError(t('cashback.error'));
      }
      return false;
    } finally {confirmLock.current=false; setConfirming(false); }
  };

  // After a successful inline set, retry the same session once with
  // the PIN just set, then drop it. Without a token and agent code
  // there is nothing to retry yet: the PIN is dropped and the user
  // enters it in the confirm field. The guard flag caps automatic
  // retries at one per session token.
  const handlePinSaved = async (newPin) => {
    setPinStatus({ pinSet: true, pinLocked: false });
    setPinRemedy(null);
    if (confirm.token && confirm.agentCode && previewToken.current===String(confirm.token).trim() && !autoRetriedRef.current) {
      autoRetriedRef.current = true;
      setRetrying(true);
      try { await doConfirm(newPin, true); } finally { setRetrying(false); }
    }
  };

  const bondLabel = (s) => t(`cashback.bond${{ collected: 'Collected', pending: 'Pending', released: 'Released', forfeited: 'Forfeited' }[s.bond_state] || 'Pending'}`);
  const idem = () => (window.crypto?.randomUUID ? window.crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

  // Savings circles: invite, accept or decline, then contribute in
  // roster order with the creator last. Terms are immutable once
  // invitations are sent, so the detail view is the contract.
  const circleStatusLabel = (status) => t(`cashback.circleStatus${{ forming: 'Forming', active: 'Active', paused: 'Paused', closed: 'Closed' }[status] || 'Forming'}`);
  const circleMemberLabel = (status) => t(`cashback.circleMember${{ invited: 'Invited', active: 'Active', declined: 'Declined', left: 'Left' }[status] || 'Invited'}`);
  const loadCircleDetail = async (circleId) => {
    const seq=++circleDetailSeq.current;
    if(String(circleDetailId.current)!==String(circleId))setCircleDetail(null);
    circleDetailId.current=circleId;setCircleDetailRead({id:circleId,loading:true,error:false});
    try{
      const r=await api.get(`/credit-cashback/circles/${circleId}`);
      if(!current()||seq!==circleDetailSeq.current)return;
      if(!r.data?.circle||String(r.data.circle.id)!==String(circleId)||!Array.isArray(r.data.members)||!r.data.terms)throw new Error('detail unavailable');
      setCircleDetail(r.data);setCircleDetailRead({id:circleId,loading:false,error:false});
    }catch{if(current()&&seq===circleDetailSeq.current)setCircleDetailRead({id:circleId,loading:false,error:true});}
  };
  const circleAction = (circleId, fn) => run(async () => {
    await fn();
    if (String(circleDetailId.current) === String(circleId)) await loadCircleDetail(circleId);
  });
  useEffect(() => {
    const q = memberQuery.trim();
    if(!signedIn)return undefined;
    let cancelled=false;
    if (q.length < 2) {
      memberResultsQueryRef.current = '';
      setMemberResults([]); clearSectionError('memberSearch');
      return undefined;
    }
    const seq=startSection('memberSearch');
    if(memberResultsQueryRef.current!==q)setMemberResults([]);
    const timer = setTimeout(() => {
      api.get('/credit-cashback/circles/member-search', { params: { q } })
        .then((r) => {
          if(cancelled||!validSection('memberSearch',seq))return;
          memberResultsQueryRef.current = q;
          setMemberResults(expectArray(r.data?.members)
            .filter((m) => !selectedMembers.some((sel) => sel.id === m.id)));
          clearSectionError('memberSearch');confirmSection('memberSearch');
        })
        .catch(() => {
          if(cancelled||!validSection('memberSearch',seq))return;
          // Results for a different query are wrong, not stale.
          if (memberResultsQueryRef.current !== q) setMemberResults([]);
          markSectionError('memberSearch');
        });
    }, 300);
    return () => {cancelled=true;clearTimeout(timer);};
  }, [signedIn,startSection,memberQuery, selectedMembers, memberSearchRetry, clearSectionError, markSectionError]);
  const invitedCircles = circles.filter((c) => c.my_status === 'invited' && c.status === 'forming');
  const detailFirstRecipient = circleDetail
    ? circleDetail.members.find((m) => String(m.user_id) === String(circleDetail.terms.firstRecipientUserId))
    : null;

  const consentPanel=(
      <section id="cashback-confirm" aria-label={t('cashback.consentTitle')} className="cashback-consent-panel">
        {signedIn && showPinRemedy && (
          <div className="pin-remedy">
            <p>{showPinRemedy === 'locked'
              ? t('cashback.pinLockedRemedy')
              : (showPinRemedy === 'forgot'
                ? t('cashback.pinChangeRemedy') : t('cashback.pinSetFirst'))}</p>
            <StationPinForm
              pinSet={pinStatus ? pinStatus.pinSet : showPinRemedy !== 'not_set'}
              onSaved={handlePinSaved}
            />
          </div>
        )}
        {retrying && <p role="status">{t('cashback.pinRetrying')}</p>}
        <div className="station-consent">
          <h3>{t('cashback.consentTitle')}</h3>
          <label>{t('cashback.sessionCode')}
            <input value={confirm.token} disabled={confirming||retrying} onChange={(e) => {
              autoRetriedRef.current = false;
              ++previewSeq.current;previewToken.current='';tokenRef.current=e.target.value;setPreviewing(false);setPreview(null);
              setConfirm({ ...confirm, token: e.target.value, agentCode:'', pin:'' });
            }} required />
          </label>
          <button type="button" disabled={previewing || confirming || retrying || !confirm.token}
            onClick={() => doPreview(confirm.token)}>
            {previewing ? t('cashback.consentReviewing') : t('cashback.consentReview')}
          </button>
          {!preview && <p>{t('cashback.consentReviewFirst')}</p>}
          {preview?.consent && (
            <div role="status">
              <p><strong>{preview.consent.stationName}</strong>
                {' · '}{preview.consent.kind === 'cash_in' ? t('cashback.cashIn') : t('cashback.cashOut')}</p>
              <p>{preview.consent.kind === 'cash_in'
                ? t('cashback.consentGiveCash', { amount: money(preview.consent.cashMinor, preview.consent.currencyCode, i18n.language) })
                : t('cashback.consentReceiveCash', { amount: money(preview.consent.cashMinor, preview.consent.currencyCode, i18n.language) })}</p>
              <p>{preview.consent.kind === 'cash_in'
                ? t('cashback.consentReceiveCredit', { amount: money(preview.consent.amountMinor, preview.consent.currencyCode, i18n.language) })
                : t('cashback.consentGiveCredit', { amount: money(preview.consent.amountMinor, preview.consent.currencyCode, i18n.language) })}</p>
              <p>{t('cashback.consentFee')}: {money(preview.consent.feeMinor, preview.consent.currencyCode, i18n.language)}
                {' · '}{t('cashback.consentExactCash')}: {money(preview.consent.cashMinor, preview.consent.currencyCode, i18n.language)}
                {' · '}{t('cashback.consentExpires', { time: new Date(preview.consent.expiresAt).toLocaleTimeString(i18n.language) })}</p>
              <button type="button" onClick={() => speak(
                `${money(preview.consent.amountMinor, preview.consent.currencyCode, i18n.language)} ${money(preview.consent.cashMinor, preview.consent.currencyCode, i18n.language)}`)}>
                {t('cashback.speakAmount')}
              </button>
            </div>
          )}
        </div>
        {preview?.consent && (
        <form onSubmit={(e) => {
          e.preventDefault();
          if (knownPinNotSet || confirming || (!signedIn&&!confirm.phone.trim())) return;
          doConfirm(confirm.pin, false);
        }}>
          <label>{t('cashback.phone')}
            <input value={confirm.phone} required={!signedIn} inputMode="tel" autoComplete="tel" onChange={(e) => setConfirm({ ...confirm, phone: e.target.value })} />
          </label>
          <label>{t('cashback.enterAgentCode')}
            <input value={confirm.agentCode} inputMode="numeric" onChange={(e) => setConfirm({ ...confirm, agentCode: e.target.value })} required />
          </label>
          <label>{t('cashback.pin')}
            <input type="password" inputMode="numeric" autoComplete="off" maxLength={8} value={confirm.pin} onChange={(e) => setConfirm({ ...confirm, pin: e.target.value })} required />
          </label>
          {signedIn&&<button type="button" className="pin-forgot-link"
            onClick={() => setPinRemedy('forgot')}>
            {t('cashback.pinForgot')}
          </button>}
          <p>{t('cashback.pinWarning')}</p>
          <button type="submit" disabled={knownPinNotSet || confirming}>{t('cashback.confirm')}</button>
        </form>
        )}
        <p><Link to="/verify">{t('cashback.pinManage')}</Link></p>

      </section>
  );

  return (
    <main className={`ox-page cashback-stations-page credit-customer-experience credit-qr-surface${assisted ? ' assisted' : ''}`}>
      <h1>{t('cashback.title')}</h1>
      {!confirm.token && <PrintedCredit initial="station"/>}
      <p>{t('cashback.stationSubtitle')}</p>
      <label>
        <input type="checkbox" checked={assisted} onChange={(e) => setAssisted(e.target.checked)} />
        {' '}{t('cashback.assisted')}
      </label>
      {assisted && voiceMissing && <p role="status">{t('cashback.voiceNoCreole')}</p>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}

      <nav className="cashback-quicknav" aria-label={t('cashback.title')}>
        <a href="#cashback-confirm" className="credit-experience-primary">{t('cashback.consentTitle')}</a>
        <a href="#cashback-finder" className="credit-experience-secondary">{t('cashback.finder')}</a>
        {signedIn&&<><Link to="/parcels/mail" className="credit-experience-secondary">{t('oxsteedMail.title')}</Link><a href="#cashback-wallet" className="credit-experience-secondary">{t('cashback.bonusBalance')}</a><a href="#cashback-history" className="credit-experience-secondary">{t('cashback.myStationTx')}</a><a href="#cashback-circles" className="credit-experience-secondary">{t('cashback.circles')}</a></>}
      </nav>
      {stationEntry&&consentPanel}
      {signedIn&&<>
      <section id="cashback-wallet" aria-label={t('cashback.bonusBalance')}>
        <h2>{t('cashback.bonusBalance')}</h2>
        {!sectionReady.wallet && !sectionErrors.wallet && <p className="credit-experience-muted" role="status">{t('loading')}</p>}
        {sectionErrors.wallet && <SectionLoadError compact onRetry={loadWallet} />}
        {!wallet?.balances?.length && !sectionErrors.wallet && sectionReady.wallet && <p>{t('cashback.emptyBonus')}</p>}
        {wallet?.balances?.map((b) => (
          <div key={b.currencyCode}>
            <strong>{money(b.spendableMinor, b.currencyCode, i18n.language)}</strong>
            {' '}{t('cashback.spendable')} · {t('cashback.pending')}: {money(b.pendingMinor, b.currencyCode, i18n.language)}
            {Number(b.negativeOffsetMinor) > 0 ? (
              <div>{t('cashback.negativeOffset', { amount: money(b.negativeOffsetMinor, b.currencyCode, i18n.language) })}</div>
            ) : null}
            <div>{b.expiryAt
              ? t('cashback.expiryOn', { date: new Date(b.expiryAt).toLocaleDateString(i18n.language) })
              : t('cashback.expiry')}</div>
          </div>
        ))}
        <h3>{t('cashback.history')}</h3>
        <ul>
          {(wallet?.history || []).map((h) => (
            <li key={h.id}>
              {t(`cashback.source.${h.source}`, { defaultValue: t('cashback.source.cashback') })}
              {' · '}{money(h.amount_minor, h.currency_code, i18n.language)}
              {' · '}{t(`cashback.status.${h.status}`, { defaultValue: t('cashback.status.pending') })}
              {' · '}{t('cashback.remainingLine', { remaining: money(h.remaining_minor, h.currency_code, i18n.language) })}
              {h.status === 'pending' && h.vest_at
                ? ` · ${t('cashback.vestsOn', { date: new Date(h.vest_at).toLocaleDateString(i18n.language) })}`
                : ''}
            </li>
          ))}
        </ul>
      </section>

      <section aria-label={t('cashback.pin')}>
        <h2>{t('cashback.pin')}</h2>
        {pinStatus == null && !sectionErrors.pin && <p>{t('cashback.pinStatusUnknown')}</p>}
        {pinStatus != null && (
          <p>{pinStatus.pinLocked ? t('cashback.pinLockedStatus')
            : pinStatus.pinSet ? t('cashback.pinSetStatus') : t('cashback.pinNotSetStatus')}</p>
        )}
        {!sectionReady.pin && !sectionErrors.pin && <p className="credit-experience-muted" role="status">{t('loading')}</p>}
        {sectionErrors.pin && <SectionLoadError compact onRetry={loadPinStatus} />}
      </section>

      </>}
      {!stationEntry&&consentPanel}
      <section id="cashback-finder" aria-label={t('cashback.stations')}>
        <h2>{t('cashback.finder')}</h2>
        <p>{t('cashback.parNote')} {t('cashback.receiptNote')}</p>
        <h3>{t('cashback.postedRates')}</h3>
        {!sectionReady.fxRates && !sectionErrors.fxRates && <p className="credit-experience-muted" role="status">{t('loading')}</p>}
        {sectionErrors.fxRates && <SectionLoadError compact onRetry={loadFxRates} />}
        {!fxRates.length && !sectionErrors.fxRates && sectionReady.fxRates && <p>{t('cashback.noPostedRates')}</p>}
        <ul>
          {fxRates.map((r) => (
            <li key={`${r.baseCurrency}-${r.quoteCurrency}`}>
              {t('cashback.fxRateLine', { base: r.baseCurrency, quote: r.quoteCurrency, rate: r.rateMicros / 1000000, spread: r.spreadBps })}
            </li>
          ))}
        </ul>
        {!sectionReady.finder && !sectionErrors.finder && <p className="credit-experience-muted" role="status">{t('loading')}</p>}
        {sectionErrors.finder && <SectionLoadError compact onRetry={loadFinder} />}
        {sectionReady.finder&&!sectionErrors.finder&&!stations.length&&<p>{t('cashback.noStationsFound')}</p>}
        <ul>
          {stations.map((s) => (
            <li key={s.id}>
              <strong>{s.name}</strong> {s.address || ''}
              {' · '}{t('cashback.cashIn')}: {s.cashInAvailable ? t('cashback.available') : t('cashback.unavailable')}
              {' · '}{t('cashback.cashOut')}: {s.cashOutAvailable ? t('cashback.available') : t('cashback.unavailable')}
              {s.distanceKm != null && ` · ${s.distanceKm} km`}
              {s.rating != null && ` · ${s.rating}/5`}
            </li>
          ))}
        </ul>

        {signedIn&&<fieldset className="cashback-owner-controls" disabled={running||confirming}>
        <h3>{t('cashback.myStations')}</h3>
        {!sectionReady.mine && !sectionErrors.mine && <p className="credit-experience-muted" role="status">{t('loading')}</p>}
        {sectionErrors.mine && <SectionLoadError compact onRetry={loadMine} />}
        <ul>
          {mine.map((s) => (
            <li key={s.id}>
              {s.name} · {s.tier} · {s.status} · {bondLabel(s)}
              {Number(s.bond_collected_minor) > 0
                ? ` · ${money(s.bond_collected_minor, s.bond_currency, i18n.language)}` : ''}
              {s.master_station_id && s.master_consent_state === 'pending'
                ? ` · ${t('cashback.consentPending')}` : ''}
              {(s.float_lines || []).length > 0 && (
                <div>{t('cashback.floatLines')}: {(s.float_lines || []).map((line) => (
                  <span key={line.id}>
                    {line.currency_code} {t('cashback.floatDrawn', {
                      drawn: money(line.drawn_minor, line.currency_code, i18n.language),
                      limit: money(line.limit_minor, line.currency_code, i18n.language),
                    })}{' '}
                  </span>
                ))}</div>
              )}
              {(s.sub_agents || []).length > 0 && (
                <div>
                  {t('cashback.subAgents')}:
                  <ul>
                    {(s.sub_agents || []).map((sub) => (
                      <li key={sub.id}>
                        {sub.name} · {sub.master_consent_state}
                        {sub.master_consent_state === 'pending' && (
                          <>
                            {' '}<button type="button" onClick={() => run(async () => {
                              await api.post(`/credit-cashback/stations/${sub.id}/master-consent`, { approve: true });
                            })}>{t('cashback.approveSub')}</button>
                            {' '}<button type="button" onClick={() => run(async () => {
                              await api.post(`/credit-cashback/stations/${sub.id}/master-consent`, { approve: false });
                            })}>{t('cashback.rejectSub')}</button>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </li>
          ))}
        </ul>
        <form onSubmit={(e) => { e.preventDefault(); run(async () => {
          await api.post('/credit-cashback/stations', {
            name: form.name, countryCode: form.countryCode,
            masterStationId: form.masterStationId || null,
          });
        }); }}>
          <label>{t('cashback.stationName')}
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </label>
          <label>{t('cashback.country')}
            <input value={form.countryCode} maxLength={2} onChange={(e) => setForm({ ...form, countryCode: e.target.value.toUpperCase() })} required />
          </label>
          <label>{t('cashback.masterStation')}
            <select value={form.masterStationId} onChange={(e) => setForm({ ...form, masterStationId: e.target.value })}>
              <option value="">{t('cashback.noMaster')}</option>
              {stations.filter((s) => s.tier === 'master').map((s) => (
                <option key={s.id} value={s.id}>{s.name} · {s.country_code}</option>
              ))}
            </select>
          </label>
          <button type="submit">{t('cashback.registerStation')}</button>
        </form>

        {mine.length > 0 && (
          <div className="station-workspace">
            <h3>{t('cashback.workspace')}</h3>
            <label>{t('cashback.selectStation')}
              <select value={selectedStationId} disabled={running||confirming||!sectionReady.mine} onChange={(e) => {selectionRef.current=e.target.value;workspaceStationRef.current=e.target.value;setSelectedStationId(e.target.value);setWorkspace(null);setClaims([]);setSession(null);setIssuedCode('');setSectionReady(r=>({...r,workspace:false,claims:false}));}}>
                {mine.map((st) => (
                  <option key={st.id} value={st.id}>{st.name} · {st.tier} · {st.status}</option>
                ))}
              </select>
            </label>
            {selectedStation && !sectionReady.workspace && !sectionErrors.workspace && <p className="credit-experience-muted" role="status">{t('loading')}</p>}
        {sectionErrors.workspace && (
              <SectionLoadError compact onRetry={() => loadStationWorkspace(selectedStationId)} />
            )}
            {selectedStation && (
              <>
                <div>
                  <label>
                    <input type="checkbox" disabled={!sectionReady.mine||!sectionReady.workspace||!workspace} checked={Boolean(workspace?.station?.cash_in_available ?? selectedStation.cash_in_available)}
                      onChange={(e) => run(async () => {
                        await api.patch(`/credit-cashback/stations/${selectedStation.id}/availability`, { cashInAvailable: e.target.checked });
                      })} />
                    {' '}{t('cashback.cashIn')}: {(workspace?.station?.cash_in_available ?? selectedStation.cash_in_available) ? t('cashback.available') : t('cashback.unavailable')}
                  </label>
                  <label>
                    <input type="checkbox" disabled={!sectionReady.mine||!sectionReady.workspace||!workspace} checked={Boolean(workspace?.station?.cash_out_available ?? selectedStation.cash_out_available)}
                      onChange={(e) => run(async () => {
                        await api.patch(`/credit-cashback/stations/${selectedStation.id}/availability`, { cashOutAvailable: e.target.checked });
                      })} />
                    {' '}{t('cashback.cashOut')}: {(workspace?.station?.cash_out_available ?? selectedStation.cash_out_available) ? t('cashback.available') : t('cashback.unavailable')}
                  </label>
                  {workspace?.station?.rating != null && (
                    <span>{' · '}{workspace.station.rating}/5 ({workspace.station.rating_count})</span>
                  )}
                </div>
                <h4>{t('cashback.inventoryTitle')}</h4>
                {!workspace?.inventory?.length && !sectionErrors.workspace && sectionReady.workspace && <p>{t('cashback.inventoryEmpty')}</p>}
                <ul>
                  {(workspace?.inventory || []).map((i) => (
                    <li key={i.currencyCode}>
                      {i.currencyCode}: {t('cashback.inventoryAvailable')} {money(i.availableMinor, i.currencyCode, i18n.language)}
                      {' · '}{t('cashback.inventoryReserved')} {money(i.reservedMinor, i.currencyCode, i18n.language)}
                      {' · '}{t('cashback.inventoryBalance')} {money(i.balanceMinor, i.currencyCode, i18n.language)}
                    </li>
                  ))}
                </ul>
                <form onSubmit={(e) => { e.preventDefault(); run(async () => {
                  await api.post(`/credit-cashback/stations/${selectedStation.id}/inventory`, {
                    amountMinor: toMinor(inventoryForm.amount, inventoryForm.currencyCode, i18n.language),
                    currencyCode: inventoryForm.currencyCode, idempotencyKey: idem(),
                  });
                }); }}>
                  <label>{t('cashback.amount')}
                    <input inputMode="decimal" value={inventoryForm.amount} onChange={(e) => setInventoryForm({ ...inventoryForm, amount: e.target.value })} required />
                  </label>
                  <label>{t('cashback.currency')}
                    <input value={inventoryForm.currencyCode} maxLength={3} onChange={(e) => setInventoryForm({ ...inventoryForm, currencyCode: e.target.value.toUpperCase() })} required />
                  </label>
                  <button type="submit" disabled={!sectionReady.mine||!sectionReady.workspace||!workspace}>{t('cashback.buyInventory')}</button>
                </form>
                <form onSubmit={(e) => { e.preventDefault(); run(async () => {
                  const r = await api.post(`/credit-cashback/stations/${selectedStation.id}/sessions`, {
                    kind: form.kind,
                    amountMinor: toMinor(form.amount, form.currencyCode, i18n.language),
                    currencyCode: form.currencyCode,
                    spreadBps: form.kind === 'cash_out' ? Number(form.spreadBps || 0) : 0,
                  });
                  if(current()&&String(selectionRef.current)===String(selectedStation.id))setSession(r.data);
                  speak(`${form.amount} ${form.currencyCode}`);
                }); }}>
                  <label>{t('cashback.sessionKind')}
                    <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                      <option value="cash_in">{t('cashback.cashIn')}</option>
                      <option value="cash_out">{t('cashback.cashOut')}</option>
                    </select>
                  </label>
                  <label>{t('cashback.amount')}
                    <input inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} required />
                  </label>
                  <label>{t('cashback.currency')}
                    <input value={form.currencyCode} maxLength={3} onChange={(e) => setForm({ ...form, currencyCode: e.target.value.toUpperCase() })} required />
                  </label>
                  {form.kind === 'cash_out' && (
                    <label>{t('cashback.spreadBps')}
                      <input inputMode="numeric" value={form.spreadBps} onChange={(e) => setForm({ ...form, spreadBps: e.target.value })} required />
                    </label>
                  )}
                  <button type="button" onClick={() => speak(`${form.amount} ${form.currencyCode}`)}>{t('cashback.speakAmount')}</button>
                  <button type="submit" disabled={!sectionReady.mine||!sectionReady.workspace||!workspace}>{t('cashback.createSession')}</button>
                </form>
                <form onSubmit={(e) => { e.preventDefault(); run(async () => {
                  await api.post(`/credit-cashback/stations/${selectedStation.id}/float/repay`, {
                    amountMinor: toMinor(repay.amount, repay.currencyCode, i18n.language),
                    currencyCode: repay.currencyCode, idempotencyKey: idem(),
                  });
                }); }}>
                  <label>{t('cashback.amount')}
                    <input inputMode="decimal" value={repay.amount} onChange={(e) => setRepay({ ...repay, amount: e.target.value })} required />
                  </label>
                  <label>{t('cashback.currency')}
                    <input value={repay.currencyCode} maxLength={3} onChange={(e) => setRepay({ ...repay, currencyCode: e.target.value.toUpperCase() })} required />
                  </label>
                  <button type="submit" disabled={!sectionReady.mine||!sectionReady.workspace||!workspace}>{t('cashback.floatRepay')}</button>
                </form>
                {selectedStation.master_station_id && selectedStation.master_consent_state === 'approved' && (
                  <form onSubmit={(e) => { e.preventDefault(); run(async () => {
                    await api.post(`/credit-cashback/stations/${selectedStation.id}/master-wholesale`, {
                      amountMinor: toMinor(wholesale.amount, wholesale.currencyCode, i18n.language),
                      currencyCode: wholesale.currencyCode, idempotencyKey: idem(),
                    });
                  }); }}>
                    <label>{t('cashback.amount')}
                      <input inputMode="decimal" value={wholesale.amount} onChange={(e) => setWholesale({ ...wholesale, amount: e.target.value })} required />
                    </label>
                    <label>{t('cashback.currency')}
                      <input value={wholesale.currencyCode} maxLength={3} onChange={(e) => setWholesale({ ...wholesale, currencyCode: e.target.value.toUpperCase() })} required />
                    </label>
                    <button type="submit" disabled={!sectionReady.mine||!sectionReady.workspace||!workspace}>{t('cashback.masterWholesale')}</button>
                  </form>
                )}
                <h4>{t('cashback.openSessions')}</h4>
                {!workspace?.openSessions?.length && !sectionErrors.workspace && sectionReady.workspace && <p>{t('cashback.noOpenSessions')}</p>}
                <ul>
                  {(workspace?.openSessions || []).map((os) => (
                    <li key={os.id}>
                      {os.kind === 'cash_in' ? t('cashback.cashIn') : t('cashback.cashOut')}
                      {' · '}{money(os.amount_minor, os.currency_code, i18n.language)}
                      {' · '}{t('cashback.consentExpires', { time: new Date(os.expires_at).toLocaleTimeString(i18n.language) })}
                    </li>
                  ))}
                </ul>
                <h4>{t('cashback.stationHistory')}</h4>
                {(workspace?.earnings || []).map((e) => (
                  <p key={e.currency_code}>{t('cashback.earnings')}: {money(e.spread_and_discount, e.currency_code, i18n.language)}</p>
                ))}
                {!workspace?.transactions?.length && !sectionErrors.workspace && sectionReady.workspace && <p>{t('cashback.noStationTx')}</p>}
                <ul>
                  {(workspace?.transactions || []).map((tx) => (
                    <li key={tx.id}>
                      {tx.kind} · {money(tx.amount_minor, tx.currency_code, i18n.language)}
                      {' · '}{t('cashback.consentFee')}: {money(tx.fee_minor, tx.currency_code, i18n.language)}
                      {' · '}{tx.status === 'reversed' ? t('cashback.txReversed') : t('cashback.txCompleted')}
                      {' · '}{new Date(tx.created_at).toLocaleString(i18n.language)}
                      {['cash_in', 'cash_out'].includes(tx.kind) && tx.status === 'completed'
                        && new Date(tx.created_at).toDateString() === new Date().toDateString() && (
                        <>{' '}<button type="button" disabled={running||!sectionReady.mine||!sectionReady.workspace||Boolean(tx.reversal_confirmed_by_owner)}
                          onClick={() => run(async () => {
                            await api.post(`/credit-cashback/stations/transactions/${tx.id}/reverse`, {});
                          })}>
                          {tx.reversal_confirmed_by_owner ? t('cashback.reversalWaitingCustomer') : t('cashback.reverseTx')}
                        </button></>
                      )}
                    </li>
                  ))}
                </ul>
                <h4>{t('cashback.complaintsTitle')}</h4>
                {!workspace?.complaints?.length && !sectionErrors.workspace && sectionReady.workspace && <p>{t('cashback.noComplaints')}</p>}
                <ul>
                  {(workspace?.complaints || []).map((c) => (
                    <li key={c.id}>{c.category} · {c.status}{c.body ? ` · ${c.body}` : ''}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
        {session && (
          <div>
            <div key={session.sessionId} ref={(el) => { if (el && !el.firstChild) { new QRCodeStyling({ width: 220, height: 220, data: session.qrPayload }).append(el); } }} />
            <p>{t('cashback.agentCode')}: <strong>{session.agentCode}</strong></p>
            <p>{session.kind === 'cash_in' ? t('cashback.cashIn') : t('cashback.cashOut')}
              {' · '}{money(session.amountMinor, session.currencyCode, i18n.language)}
              {' · '}{t('cashback.consentFee')}: {money(session.feeMinor, session.currencyCode, i18n.language)}
              {' · '}{t('cashback.consentExactCash')}: {money(session.cashMinor, session.currencyCode, i18n.language)}
              {' · '}{t('cashback.consentExpires', { time: new Date(session.expiresAt).toLocaleTimeString(i18n.language) })}</p>
            <p><a href={session.qrPayload}>{session.qrPayload}</a></p>
          </div>
        )}

        <h3>{t('cashback.claimTitle')}</h3>
        <p>{t('cashback.claimNote')}</p>
        {selectedStation && (
          <form onSubmit={(e) => { e.preventDefault(); run(async () => {
            const r = await api.post(`/credit-cashback/stations/${selectedStation.id}/claim-codes`, {
              amountMinor: toMinor(claimForm.amount, claimForm.currencyCode, i18n.language),
              currencyCode: claimForm.currencyCode, idempotencyKey: idem(),
            });
            if(current()&&String(selectionRef.current)===String(selectedStation.id))setIssuedCode(r.data.code || '');
            speak(`${claimForm.amount} ${claimForm.currencyCode}`);
          }); }}>
            <label>{t('cashback.amount')}
              <input inputMode="decimal" value={claimForm.amount}
                onChange={(e) => setClaimForm({ ...claimForm, amount: e.target.value })} required />
            </label>
            <label>{t('cashback.currency')}
              <input value={claimForm.currencyCode} maxLength={3}
                onChange={(e) => setClaimForm({ ...claimForm, currencyCode: e.target.value.toUpperCase() })} required />
            </label>
            <button type="submit" disabled={!sectionReady.mine||!sectionReady.workspace||!workspace}>{t('cashback.claimIssue')}</button>
          </form>
        )}
        {issuedCode && (
          <p role="status">{t('cashback.claimCodeOnce')} <strong>{issuedCode}</strong></p>
        )}
        {selectedStation && !sectionReady.claims && !sectionErrors.claims && <p className="credit-experience-muted" role="status">{t('loading')}</p>}
        {sectionErrors.claims && selectedStation && (
          <SectionLoadError compact onRetry={() => loadClaims(selectedStationId)} />
        )}
        {!claims.length && selectedStation && !sectionErrors.claims && sectionReady.claims && <p>{t('cashback.claimEmpty')}</p>}
        <ul>
          {claims.map((c) => (
            <li key={c.id}>
              {money(c.amountMinor, c.currencyCode, i18n.language)}
              {' · '}{t(`cashback.claimStatus${{ issued: 'Issued', redeemed: 'Redeemed', cancelled: 'Cancelled', expired: 'Expired' }[c.status] || 'Issued'}`)}
              {' · '}{t('cashback.claimExpiresOn', { date: new Date(c.expiresAt).toLocaleDateString(i18n.language) })}
              {c.status === 'issued' && (
                <>{' '}<button type="button" disabled={!sectionReady.claims||!sectionReady.mine} onClick={() => run(async () => {
                  await api.post(`/credit-cashback/stations/claim-codes/${c.id}/cancel`, {});
                })}>{t('cashback.claimCancel')}</button></>
              )}
            </li>
          ))}
        </ul>
        <form onSubmit={(e) => { e.preventDefault(); run(async () => {
          await api.post('/credit-cashback/stations/claim-codes/redeem', {
            code: redeem.code, pin: redeem.pin,
          });
          setRedeem({ code: '', pin: '' });
        }); }}>
          <h4>{t('cashback.claimRedeem')}</h4>
          <label>{t('cashback.claimCodeLabel')}
            <input value={redeem.code} autoComplete="off"
              onChange={(e) => setRedeem({ ...redeem, code: e.target.value })} required />
          </label>
          <label>{t('cashback.pin')}
            <input type="password" inputMode="numeric" autoComplete="off" maxLength={8}
              value={redeem.pin} onChange={(e) => setRedeem({ ...redeem, pin: e.target.value })} required />
          </label>
          <button type="submit">{t('cashback.claimRedeem')}</button>
        </form>
        </fieldset>}
      </section>
      {signedIn&&<>
      <section id="cashback-history" aria-label={t('cashback.myStationTx')}>
        <h2>{t('cashback.myStationTx')}</h2>
        {!sectionReady.myTx && !sectionErrors.myTx && <p className="credit-experience-muted" role="status">{t('loading')}</p>}
        {sectionErrors.myTx && <SectionLoadError compact onRetry={loadMyTx} />}
        {!myTx.length && !sectionErrors.myTx && sectionReady.myTx && <p>{t('cashback.noStationTx')}</p>}
        <ul>
          {myTx.map((tx) => {
            const fb = feedback[tx.id] || {};
            const setFb = (patch) => setFeedback({ ...feedback, [tx.id]: { ...fb, ...patch } });
            return (
              <li key={tx.id}>
                <strong>{tx.station_name}</strong>
                {' · '}{tx.kind === 'cash_in' ? t('cashback.cashIn') : t('cashback.cashOut')}
                {' · '}{money(tx.amount_minor, tx.currency_code, i18n.language)}
                {' · '}{t('cashback.consentFee')}: {money(tx.fee_minor, tx.currency_code, i18n.language)}
                {' · '}{t('cashback.consentExactCash')}: {money(tx.cash_minor, tx.currency_code, i18n.language)}
                {' · '}{tx.status === 'reversed' ? t('cashback.txReversed') : t('cashback.txCompleted')}
                {' · '}{new Date(tx.created_at).toLocaleString(i18n.language)}
                {tx.reversible && (
                  <>{' '}<button type="button" disabled={running||!sectionReady.myTx||Boolean(tx.reversal_confirmed_by_customer)}
                    onClick={() => run(async () => {
                      await api.post(`/credit-cashback/stations/transactions/${tx.id}/reverse`, {});
                    })}>
                    {tx.reversal_confirmed_by_customer ? t('cashback.reversalWaitingOwner') : t('cashback.reverseTx')}
                  </button></>
                )}
                {tx.my_rating ? (
                  <div>{t('cashback.alreadyRated', { rating: tx.my_rating })}</div>
                ) : (
                  <div>
                    <label>{t('cashback.ratingLabel')}
                      <select value={fb.rating || '5'} onChange={(e) => setFb({ rating: e.target.value })}>
                        {[5, 4, 3, 2, 1].map((r) => <option key={r} value={r}>{r}/5</option>)}
                      </select>
                    </label>
                    <button type="button" disabled={running||!sectionReady.myTx} onClick={() => run(async () => {
                      await api.post(`/credit-cashback/stations/${tx.station_id}/rate`, {
                        transactionId: tx.id, rating: Number(fb.rating || 5),
                      });
                    })}>{t('cashback.rateTx')}</button>
                  </div>
                )}
                {tx.has_open_complaint ? (
                  <div>{t('cashback.openComplaint')}</div>
                ) : (
                  <div>
                    <label>{t('cashback.complaintCategory')}
                      <select value={fb.category || 'other'} onChange={(e) => setFb({ category: e.target.value })}>
                        <option value="cash_short">{t('cashback.cashShort')}</option>
                        <option value="fee_dispute">{t('cashback.feeDispute')}</option>
                        <option value="counterfeit">{t('cashback.counterfeit')}</option>
                        <option value="service">{t('cashback.serviceIssue')}</option>
                        <option value="safety">{t('cashback.safetyIssue')}</option>
                        <option value="other">{t('cashback.otherIssue')}</option>
                      </select>
                    </label>
                    <label>{t('cashback.complaintBody')}
                      <input value={fb.body || ''} onChange={(e) => setFb({ body: e.target.value })} />
                    </label>
                    <button type="button" disabled={running||!sectionReady.myTx} onClick={() => run(async () => {
                      await api.post(`/credit-cashback/stations/${tx.station_id}/complaints`, {
                        transactionId: tx.id, category: fb.category || 'other', body: fb.body || null,
                      });
                    })}>{t('cashback.complaintSubmit')}</button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
      <section id="cashback-circles" aria-label={t('cashback.circles')} className="circle-section">
        <h2>{t('cashback.circles')}</h2>
        <p>{t('cashback.circleSubtitle')}</p>
        {!sectionReady.circles && !sectionErrors.circles && <p className="credit-experience-muted" role="status">{t('loading')}</p>}
        {sectionErrors.circles && <SectionLoadError compact onRetry={loadCircles} />}

        {invitedCircles.length > 0 && (
          <>
            <h3>{t('cashback.circleInvites')}</h3>
            <ul className="circle-list">
              {invitedCircles.map((c) => (
                <li key={c.id} className="circle-card">
                  <strong>{c.name}</strong>
                  {' · '}{t('cashback.circleTermsLine', {
                    amount: money(c.contribution_minor, c.currency_code, i18n.language),
                    days: c.cycle_days,
                  })}
                  {' · '}{t('cashback.circlePosition', { position: c.my_payout_order })}
                  {c.invite_expires_at && (
                    <div>{t('cashback.circleInviteExpires', {
                      date: new Date(c.invite_expires_at).toLocaleDateString(i18n.language),
                    })}</div>
                  )}
                  <div className="circle-actions">
                    <button type="button" onClick={() => loadCircleDetail(c.id)}>
                      {t('cashback.circleView')}
                    </button>
                    <button type="button" onClick={() => circleAction(c.id, () => api.post(`/credit-cashback/circles/${c.id}/accept`, {}))}>
                      {t('cashback.circleAccept')}
                    </button>
                    <button type="button" onClick={() => circleAction(c.id, () => api.post(`/credit-cashback/circles/${c.id}/decline`, {}))}>
                      {t('cashback.circleDecline')}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}

        <h3>{t('cashback.circleMyCircles')}</h3>
        {!circles.length && !sectionErrors.circles && sectionReady.circles && <p>{t('cashback.circleEmpty')}</p>}
        <ul className="circle-list">
          {circles.map((c) => (
            <li key={c.id} className="circle-card">
              <strong>{c.name}</strong>
              {' · '}{circleStatusLabel(c.status)}
              {' · '}{circleMemberLabel(c.my_status)}
              {' · '}{t('cashback.circlePosition', { position: c.my_payout_order })}
              {' · '}{t('cashback.circleCurrentCycle', { cycle: c.current_cycle })}
              {' · '}{money(c.contribution_minor, c.currency_code, i18n.language)}
              {' '}
              <button type="button" onClick={() => loadCircleDetail(c.id)}>
                {t('cashback.circleView')}
              </button>
            </li>
          ))}
        </ul>

        {circleDetailRead.loading&&<p role="status" className="credit-experience-muted">{t('loading')}</p>}
        {circleDetailRead.error&&<SectionLoadError compact onRetry={()=>loadCircleDetail(circleDetailRead.id)}/>}
        {circleDetail && (
          <div className="circle-card circle-detail">
            <h3>{circleDetail.circle.name}</h3>
            <p>{circleStatusLabel(circleDetail.circle.status)}
              {' · '}{t('cashback.circleCurrentCycle', { cycle: circleDetail.circle.current_cycle })}</p>
            <h4>{t('cashback.circleTermsTitle')}</h4>
            <ul>
              <li>{t('cashback.circleTermsLine', {
                amount: money(circleDetail.terms.contributionMinor, circleDetail.terms.currencyCode, i18n.language),
                days: circleDetail.terms.cycleDays,
              })}</li>
              <li>{t('cashback.circlePot', {
                amount: money(circleDetail.terms.potMinor, circleDetail.terms.currencyCode, i18n.language),
              })}</li>
              <li>{t('cashback.circleTotalCommitment', {
                amount: money(circleDetail.terms.totalCommitmentMinor, circleDetail.terms.currencyCode, i18n.language),
              })}</li>
              {detailFirstRecipient && (
                <li>{t('cashback.circleFirstRecipient', { name: detailFirstRecipient.display_name })}</li>
              )}
              <li>{t('cashback.circleCreatorLast')}</li>
              <li>{t('cashback.circleDefaultRisk')}</li>
              <li>{t('cashback.circleExitRules')}</li>
              <li>{t('cashback.circleCloseRules')}</li>
            </ul>
            <h4>{t('cashback.circleRoster')}</h4>
            <ol className="circle-roster">
              {circleDetail.members.map((m) => (
                <li key={m.user_id}>
                  {m.display_name}
                  {String(m.user_id) === String(circleDetail.circle.created_by)
                    ? ` · ${t('cashback.circleCreator')}` : ''}
                  {' · '}{circleMemberLabel(m.status)}
                  {circleDetail.circle.status === 'active' && (
                    <> {' · '}{m.contributed_current_cycle
                      ? t('cashback.circleContributed')
                      : t('cashback.circleNotContributed')}</>
                  )}
                </li>
              ))}
            </ol>
            <fieldset className="circle-actions" disabled={running||circleDetailRead.loading||circleDetailRead.error}>
              {circleDetail.myStatus === 'invited' && circleDetail.circle.status === 'forming' && (
                <>
                  <button type="button" onClick={() => circleAction(circleDetail.circle.id, () => api.post(`/credit-cashback/circles/${circleDetail.circle.id}/accept`, {}))}>
                    {t('cashback.circleAccept')}
                  </button>
                  <button type="button" onClick={() => circleAction(circleDetail.circle.id, () => api.post(`/credit-cashback/circles/${circleDetail.circle.id}/decline`, {}))}>
                    {t('cashback.circleDecline')}
                  </button>
                </>
              )}
              {circleDetail.circle.status === 'active' && circleDetail.myStatus === 'active' && (
                <>
                  <button type="button" onClick={() => circleAction(circleDetail.circle.id, () => api.post(`/credit-cashback/circles/${circleDetail.circle.id}/contribute`, {
                    idempotencyKey: idem(),
                    expectedCycle: circleDetail.circle.current_cycle,
                    expectedAmountMinor: Number(circleDetail.circle.contribution_minor),
                  }))}>
                    {t('cashback.circleContribute', {
                      amount: money(circleDetail.circle.contribution_minor, circleDetail.circle.currency_code, i18n.language),
                    })}
                  </button>
                  <button type="button" onClick={() => circleAction(circleDetail.circle.id, () => api.post(`/credit-cashback/circles/${circleDetail.circle.id}/payout`, {
                    expectedCycle: circleDetail.circle.current_cycle,
                  }))}>
                    {t('cashback.circlePayout')}
                  </button>
                </>
              )}
              {circleDetail.circle.status !== 'closed' && circleDetail.myStatus === 'active' && (
                <button type="button" onClick={() => {
                  if (!window.confirm(t('cashback.circleCloseConfirm'))) return;
                  circleAction(circleDetail.circle.id, () => api.post(`/credit-cashback/circles/${circleDetail.circle.id}/close`, {}));
                }}>
                  {circleDetail.circle.status === 'forming'
                    ? t('cashback.circleCancelForming')
                    : t('cashback.circleClose')}
                </button>
              )}
            </fieldset>
          </div>
        )}

        <h3>{t('cashback.circleCreate')}</h3>
        <form onSubmit={(e) => { e.preventDefault(); run(async () => {
          const key = circleCreateKey || idem();
          setCircleCreateKey(key);
          await api.post('/credit-cashback/circles', {
            name: circleForm.name,
            contributionMinor: toMinor(circleForm.amount, circleForm.currencyCode, i18n.language),
            currencyCode: circleForm.currencyCode,
            cycleDays: Number(circleForm.cycleDays),
            memberUserIds: selectedMembers.map((m) => m.id),
            idempotencyKey: key,
          });
          setCircleCreateKey(null);
          setSelectedMembers([]);
          setMemberQuery('');
          setCircleForm({ name: '', amount: '', currencyCode: circleForm.currencyCode, cycleDays: '30' });
        }); }}>
          <label>{t('cashback.circleName')}
            <input value={circleForm.name} onChange={(e) => setCircleForm({ ...circleForm, name: e.target.value })} required />
          </label>
          <label>{t('cashback.circleContribution')}
            <input inputMode="decimal" value={circleForm.amount} onChange={(e) => setCircleForm({ ...circleForm, amount: e.target.value })} required />
          </label>
          <label>{t('cashback.currency')}
            <input value={circleForm.currencyCode} maxLength={3} onChange={(e) => setCircleForm({ ...circleForm, currencyCode: e.target.value.toUpperCase() })} required />
          </label>
          <label>{t('cashback.circleCycleDays')}
            <input inputMode="numeric" value={circleForm.cycleDays} onChange={(e) => setCircleForm({ ...circleForm, cycleDays: e.target.value })} required />
          </label>
          <label>{t('cashback.circleMemberSearch')}
            <input value={memberQuery} onChange={(e) => {setMemberResults([]);setSectionReady(r=>({...r,memberSearch:false}));setMemberQuery(e.target.value);}} />
          </label>
          <p>{t('cashback.circleMemberSearchHint')}</p>
          {memberQuery.trim().length>=2 && !sectionReady.memberSearch && !sectionErrors.memberSearch && <p className="credit-experience-muted" role="status">{t('loading')}</p>}
        {sectionErrors.memberSearch && (
            <SectionLoadError compact onRetry={() => setMemberSearchRetry((n) => n + 1)} />
          )}
          {memberQuery.trim().length >= 2 && !memberResults.length && !sectionErrors.memberSearch && sectionReady.memberSearch && (
            <p>{t('cashback.circleSearchNoResults')}</p>
          )}
          <ul className="circle-list">
            {memberResults.map((m) => (
              <li key={m.id}>
                {m.displayName}{' '}
                <button type="button" onClick={() => {
                  setSelectedMembers([...selectedMembers, m]);
                  setMemberResults(memberResults.filter((r) => r.id !== m.id));
                }}>{t('cashback.circleAddMember')}</button>
              </li>
            ))}
          </ul>
          <h4>{t('cashback.circleSelectedMembers')}</h4>
          {!selectedMembers.length && <p>{t('cashback.circleNeedMembers')}</p>}
          <ol className="circle-roster">
            {selectedMembers.map((m) => (
              <li key={m.id}>
                {m.displayName}{' '}
                <button type="button" onClick={() => setSelectedMembers(selectedMembers.filter((sel) => sel.id !== m.id))}>
                  {t('cashback.circleRemoveMember')}
                </button>
              </li>
            ))}
          </ol>
          <p>{t('cashback.circleCreatorLast')} {t('cashback.circleExitRules')}</p>
          <button type="submit" disabled={!selectedMembers.length}>
            {t('cashback.circleCreateSubmit')}
          </button>
        </form>
      </section>
      </>}
    </main>
  );
}
