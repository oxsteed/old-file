import { ensureFullHomepageLocales } from '../i18n/homepageLocaleAccess.mjs';
import { lazy, Suspense, useState, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { UserRound, Users, Briefcase, ArrowRight, MapPin } from 'lucide-react';
import api from '../api/axios';
import { persistSessionPayload } from '../api/auth';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import Footer from '../components/Footer';
import AuthNavbar from '../components/AuthNavbar';
import PageMeta from '../components/PageMeta';
import { useAuth } from '../context/AuthContext';
import { useCapabilities } from '../hooks/useCapabilities';
import OTPInput from '../components/registration/OTPInput';
import PasswordField from '../components/registration/PasswordField';
import CountrySelect from '../components/CountrySelect';
import RegionInput from '../components/RegionInput';
import PostalCodeInput from '../components/PostalCodeInput';
import AddressAutocomplete from '../components/AddressAutocomplete';
import { detectCountryFromLocale, hasPostalCode, requiresPostalCode, hasRegions, getRegionLabel, SIGNUP_COUNTRY_ALLOWLIST } from '../lib/countries';
import { listMyInvitations, acceptInvitation, declineInvitation } from '../api/businesses';
import { normalizeSignupRegion, validateSignup, SIGNUP_FIELD_KEYS } from '../utils/signupValidation';
import { SIGNUP_INTENT_VALUES, signupEntryForParams } from '../utils/signupPersonas';
import { fetchAccessAreas } from '../api/accessControl';
import { isSectorKey, welcomeSector } from '../utils/accessAreas';
import { cleanOtp, hasPendingTeamHandoff } from '../utils/accountAuthExperience';
import '../styles/AccountExperience.css';
import '../styles/AccountAuthExperience.css';
import './JoinPage.css';

const DRAFT_KEY = 'oxsteed:join-draft:v1';

// G-3: an invitee who follows the team-invite email lands on /join with
// ?invite=<id>. After verification this panel surfaces the pending
// invitation (matched by id or invite email server-side) so joining works
// from the email + signup alone, with no Vortex code and no trip to
// BusinessHub. Invitations that are expired or already handled report
// that instead of a dead end.
function InvitationAcceptPanel({ inviteId }) {
  const { t } = useTranslation();
  const msg = (key, vars) => t(`signupUpgrade.${key}`, vars);
  const [state, setState] = useState({ status: 'loading', invitation: null });
  const [busy, setBusy] = useState(false);
  const [readVersion,setReadVersion]=useState(0);
  const lock=useRef(false);
  const mounted=useRef(false);
  useLayoutEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  useEffect(() => {
    let cancelled = false;
    const epoch=currentAuthEpoch();
    setState({status:'loading',invitation:null});
    listMyInvitations()
      .then((invitations) => {
        if (cancelled || !isCurrentAuthEpoch(epoch)) return;
        const found = (invitations || []).find((inv) => String(inv.id) === String(inviteId));
        setState(found ? { status: 'found', invitation: found } : { status: 'missing', invitation: null });
      })
      .catch(() => { if (!cancelled&&isCurrentAuthEpoch(epoch)) setState({ status: 'error', invitation: null }); });
    return () => { cancelled = true; };
  }, [inviteId,readVersion]);
  const decide = async (action) => {
    if (lock.current || state.status!=='found' || !state.invitation) return;
    lock.current=true;setBusy(true);
    const epoch=currentAuthEpoch();
    try {
      if (action === 'accept') await acceptInvitation(state.invitation.id);
      else await declineInvitation(state.invitation.id);
      if(mounted.current&&isCurrentAuthEpoch(epoch))setState({ status: action === 'accept' ? 'accepted' : 'declined', invitation: state.invitation });
    } catch {
      if(mounted.current&&isCurrentAuthEpoch(epoch))setState({status:'action_error',invitation:state.invitation});
    } finally {
      lock.current=false;if(mounted.current&&isCurrentAuthEpoch(epoch))setBusy(false);
    }
  };
  if (state.status === 'loading') return <p role="status" className="signup-help">{msg('inviteLoading')}</p>;
  if (state.status === 'missing' || state.status === 'error' || state.status === 'action_error') {
    return (
      <section className="signup-intent-confirmation" aria-labelledby="signup-invite-title">
        <h3 id="signup-invite-title">{msg('inviteTitle')}</h3>
        <p role={state.status==='missing'?undefined:'alert'}>{msg(state.status==='missing'?'inviteMissing':state.status==='error'?'inviteLoadFailed':'inviteActionFailed')}</p>
        {state.status!=='missing'&&<button type="button" className="signup-secondary" onClick={()=>setReadVersion(value=>value+1)} data-track="ui.663f47c956.18">{t('common.retry')}</button>}
        <Link className="signup-primary signup-primary-link" to="/settings/access">{msg('viewNextStep')}</Link>
      </section>
    );
  }
  if (state.status === 'accepted') {
    return (
      <section className="signup-intent-confirmation" aria-labelledby="signup-invite-title">
        <h3 id="signup-invite-title">{msg('inviteTitle')}</h3>
        <p>{msg('inviteAccepted')}</p>
        <Link className="signup-primary signup-primary-link" to="/business-hub">{msg('inviteOpenWorkspace')}</Link>
      </section>
    );
  }
  if (state.status === 'declined') {
    return (
      <section className="signup-intent-confirmation" aria-labelledby="signup-invite-title">
        <h3 id="signup-invite-title">{msg('inviteTitle')}</h3>
        <p>{msg('inviteDeclined')}</p>
        <Link className="signup-primary signup-primary-link" to="/dashboard">{msg('continueToAccount')}</Link>
      </section>
    );
  }
  const inv = state.invitation;
  return (
    <section className="signup-intent-confirmation" aria-labelledby="signup-invite-title">
      <h3 id="signup-invite-title">{msg('inviteTitle')}</h3>
      <p>{msg('inviteFound', { business: inv.business_name || '', role: ['owner','manager','representative','employee','support_agent'].includes(inv.role)?t(`vortex.roles.${inv.role}`):t('footer.vortexRoleUnavailable') })}</p>
      <div className="signup-invite-actions">
        <button type="button" className="signup-primary" disabled={busy} onClick={() => decide('accept')} data-track="ui.663f47c956.11">{msg('inviteAccept')}</button>
        <button type="button" className="signup-secondary" disabled={busy} onClick={() => decide('decline')} data-track="ui.663f47c956.12">{msg('inviteDecline')}</button>
      </div>
    </section>
  );
}
// Every account is created as a customer. A supported deep link can still
// carry a goal; admission and access remain server-owned.
const SignupApplication = lazy(() => import('../components/registration/SignupApplication'));
const EMPTY = { firstName: '', lastName: '', email: '', phone: '', country: '', addressLine1: '',
  city: '', state: '', zipCode: '', signupIntent: 'find_help', ageConfirmed: false, termsAccepted: false, password: '' };
const METADATA_KEYS = ['registrationExpiresAt', 'otpExpiresAt', 'resendAvailableAt', 'lockoutUntil'];
function loadDraft() {
  try {
    const draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null');
    if (!draft || typeof draft !== 'object') return null;
    const form = {};
    Object.keys(EMPTY).filter(key => key !== 'password').forEach(key => {
      if (typeof draft.form?.[key] === typeof EMPTY[key]) form[key] = draft.form[key];
    });
    return { form, registrationToken: typeof draft.registrationToken === 'string' ? draft.registrationToken : '',
      otpSent: draft.otpSent === true, metadata: draft.metadata || {}, scope:typeof draft.scope==='string'?draft.scope:null };
  } catch { return null; }
}
function milliseconds(value) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export default function JoinPage({ embedded = false, embeddedSearch, staticPreview = false } = {}) {
  const [pageParams] = useSearchParams();
  const params = embedded ? new URLSearchParams(embeddedSearch) : pageParams;
  // Carry only the referral identifier understood by the signup API. Other
  // query parameters (including forged approval-style flags) never become
  // signup authority or application state.
  const rawReferralRef = params.get('ref');
  const referralRef = rawReferralRef && /^[A-Za-z0-9_-]{1,50}$/.test(rawReferralRef)
    ? rawReferralRef
    : null;
  // Slice 6b (D-822): carry the referral-link code the same way. Only
  // the exact 12-character code format the server mints is carried; any
  // other value is dropped before it can reach the signup API.
  const rawReferralLinkCode = params.get('aff');
  const referralLinkCode = rawReferralLinkCode && /^[A-Za-z0-9]{12}$/.test(rawReferralLinkCode)
    ? rawReferralLinkCode
    : null;
  // G-3: team-invite email CTA (?invite=<id>). Only the invitation id is
  // carried; it grants nothing until the signed-in accept call matches it
  // to this account by member id or invite email.
  const { inviteId, intent: presetIntent } = signupEntryForParams(params);
  // Sector invite links (/join?sector=<key>) only pick which invited area to
  // welcome the person into. The invite itself unlocks on the server, and only
  // for the verified email it was sent to; the URL never grants anything.
  const invitedSector = isSectorKey(params.get('sector')) ? params.get('sector') : null;
  const scope=JSON.stringify([presetIntent||null,inviteId,invitedSector,referralRef,referralLinkCode]);
  return <JoinExperience key={scope} embedded={embedded} staticPreview={staticPreview} entryScope={scope} presetIntent={presetIntent} inviteId={inviteId}
    invitedSector={invitedSector} referralRef={referralRef} referralLinkCode={referralLinkCode}/>;
}

function JoinExperience({embedded,staticPreview,entryScope,presetIntent,inviteId,invitedSector,referralRef,referralLinkCode}) {
  useLayoutEffect(() => { if (!embedded) window.__oxFinishPreview?.(); }, [embedded]);
  const {t}=useTranslation();
  const {user,setUser}=useAuth();
  const {loading:capabilitiesLoading}=useCapabilities();
  const navigate=useNavigate();
  const [draft] = useState(loadDraft);
  const draftMatchesGoal = (!presetIntent || draft?.form?.signupIntent === presetIntent)
    && (draft?.scope === entryScope || (!draft?.scope && !presetIntent && !inviteId && !invitedSector && !referralRef && !referralLinkCode));
  const initialIntent = presetIntent || (draftMatchesGoal&&SIGNUP_INTENT_VALUES.includes(draft?.form?.signupIntent) ? draft.form.signupIntent : 'find_help');
  const [form,setForm]=useState(()=>{
    const initial={...EMPTY,country:staticPreview?'':detectCountryFromLocale(),...draft?.form,password:'',signupIntent:initialIntent};
    if(!staticPreview&&!SIGNUP_COUNTRY_ALLOWLIST.includes(initial.country))initial.country='US';
    if(draft&&!draftMatchesGoal){initial.ageConfirmed=false;initial.termsAccepted=false;}
    return initial;
  });
  const [errors,setErrors]=useState({});
  const [registrationToken, setRegistrationToken] = useState(draftMatchesGoal ? draft?.registrationToken || '' : '');
  const [otpSent, setOtpSent] = useState(Boolean(draftMatchesGoal && draft?.otpSent && draft?.registrationToken));
  const [continuation, setContinuation] = useState(null);
  const [metadata, setMetadata] = useState(draftMatchesGoal ? draft?.metadata || {} : {});
  const [otpDigits, setOtpDigits] = useState(Array(6).fill(''));
  const [otpError, setOtpError] = useState('');
  const [notice, setNotice] = useState('');
  const [expired, setExpired] = useState(false);
  // Slice 6b (D-819/D-821): when the visitor arrived through a managed
  // referral link, show who referred them and under which terms. A dead
  // link (archived, unknown) resolves to nothing and the block stays
  // hidden; signup itself never depends on this fetch.
  const [referralPreview, setReferralPreview] = useState(null);
  // PART-A1 (D-2319): a signed-in existing customer arriving through a
  // partner link is offered an explicit claim instead of being
  // redirected past it. Nothing is recorded without the tap.
  const [claimState, setClaimState] = useState('idle'); // idle|busy|done|already|error
  const [claimErrorKey, setClaimErrorKey] = useState('claimFailed');
  const [referralPreviewSettled,setReferralPreviewSettled]=useState(false);
  const [referralPreviewError,setReferralPreviewError]=useState(false);
  const [referralRead,setReferralRead]=useState(0);
  useEffect(() => {
    if (!referralLinkCode) return;
    let cancelled = false;
    setReferralPreviewSettled(false);setReferralPreviewError(false);setReferralPreview(null);
    api.get('/affiliate/referral-links/preview', { params: { code: referralLinkCode } })
      .then((r) => { if (!cancelled) { setReferralPreview(r.data.data || null); setReferralPreviewSettled(true); } })
      .catch(error=>{if(!cancelled){setReferralPreview(null);setReferralPreviewSettled(true);setReferralPreviewError(error?.response?.status!==404);}});
    return () => { cancelled = true; };
  }, [referralLinkCode,referralRead]);
  // G-31: resume a signup started on another device. The typed draft is
  // already server-side (pending_registrations); the emailed OTP code is
  // the proof that unlocks it here. The password is never restored.
  const [showResume, setShowResume] = useState(false);
  const [resumeEmail, setResumeEmail] = useState('');
  const [resumeCode, setResumeCode] = useState('');
  const [resumeError, setResumeError] = useState('');
  const [resumeBusy, setResumeBusy] = useState(false);
  const [busy, setBusy] = useState('');
  const [deferFooter,setDeferFooter]=useState(false);
  const navigating=useRef(false);
  const [now, setNow] = useState(Date.now);
  const operation = useRef(false);
  const mounted=useRef(false);
  const claimLock=useRef(false);
  const claimGeneration=useRef(0);
  useLayoutEffect(()=>{claimGeneration.current++;claimLock.current=false;setClaimState('idle');setClaimErrorKey('claimFailed');},[user?.id]);
  useLayoutEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const completed = useRef(false);
  const formRef = useRef(null);
  const restartFocus = useRef(false);
  // Restore focus only when the restarted form is committed, before the
  // next paint/user input. A late animation frame can steal focus from the
  // password field and send subsequent typing into a persisted name field.
  useLayoutEffect(() => {
    if (!restartFocus.current || otpSent) return;
    restartFocus.current = false;
    formRef.current?.querySelector('#firstName')?.focus();
  });

  const msg = (key, vars) => t(`signupUpgrade.${key}`,vars);
  const Layout = embedded ? 'div' : 'main';
  useEffect(() => {
    if (completed.current) return;
    try {
      if(user?.id){sessionStorage.removeItem(DRAFT_KEY);return;}
      const { password: omitted, ...safeForm } = form;
      if(!registrationToken&&!['firstName','lastName','email','phone','addressLine1','city','state','zipCode','ageConfirmed','termsAccepted'].some(key=>Boolean(safeForm[key]))){sessionStorage.removeItem(DRAFT_KEY);return;}
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ scope:entryScope,form:safeForm, registrationToken, otpSent, metadata }));
    } catch { /* Tab-scoped recovery is optional when storage is unavailable. */ }
  }, [form, registrationToken, otpSent, metadata,entryScope,user?.id]);
  useEffect(() => {
    if (user?.email_verified && referralLinkCode && !embedded
      && (!referralPreviewSettled || ((referralPreview||referralPreviewError) && claimState !== 'dismissed'))) return;
    if (user?.email_verified && !inviteId && (!completed.current || (continuation && !isCurrentAuthEpoch(continuation.epoch)))) {
      // WP-104: every account lands in the customer workspace; the intent
      // application (if any) is handled by the continuation panel, not by a
      // mode-specific landing route.
      navigate('/dashboard', { replace: true });
    }
  }, [user, navigate, continuation, inviteId, referralLinkCode, claimState, embedded, referralPreview, referralPreviewSettled,referralPreviewError]);
  useEffect(() => {
    if (!registrationToken) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [registrationToken]);

  const lockedUntil = milliseconds(metadata.lockoutUntil);
  const isLocked = lockedUntil > now;
  const resendAt = milliseconds(metadata.resendAvailableAt);
  const waitSeconds = Math.max(0, Math.ceil((Math.max(resendAt, lockedUntil) - now) / 1000));
  const registrationExpired = expired || Boolean(milliseconds(metadata.registrationExpiresAt) && milliseconds(metadata.registrationExpiresAt) <= now);
  const otpExpired = Boolean(milliseconds(metadata.otpExpiresAt) && milliseconds(metadata.otpExpiresAt) <= now);
  const focusField = field => {
    const control = formRef.current?.querySelector('[id="' + field + '"]');
    control?.focus();
    control?.scrollIntoView({ block: 'center', behavior: 'auto' });
  };
  const focusErrors = fields => requestAnimationFrame(() => focusField(Object.keys(fields)[0]));
  const set = useCallback((field, value) => {
    if(operation.current)return;
    setForm(previous => ({ ...previous, [field]: value }));
    setErrors(previous => ({ ...previous, [field]: undefined, general: undefined }));
    // A pending registration belongs to the submitted details, not later edits.
    setRegistrationToken('');
    setMetadata({});
    setExpired(false);
    setNotice('');
  }, []);

  const mergeMetadata = (data,{replace=false}={}) => {
    const values = {};
    for (const key of METADATA_KEYS) if (data&&Object.hasOwn(data,key)) values[key] = data[key];
    if (data?.retryAfterMs && data.code === 'resend_cooldown' && !values.resendAvailableAt) {
      values.resendAvailableAt = new Date(Date.now() + data.retryAfterMs).toISOString();
    }
    setMetadata(previous => ({ ...(replace?{}:previous), ...values }));
    setNow(Date.now());
  };
  const recoveryMessage = (error, { registrationAttempt = false } = {}) => {
    const data = error?.response?.data || {};
    mergeMetadata(data);
    if (data.code === 'email_already_registered' || error?.response?.status === 409) {
      // The server recognised a signed decoy token: this email already has
      // an account. Point at sign-in instead of the expired-registration
      // dead end. The submit path also maps 409 to the email field directly.
      return msg('emailTaken');
    }
    // Only the server's own registration_expired code means the registration
    // expired. A bare 404 (for example a proxy 404 while the server is
    // restarting mid-deploy) is not an expired registration and must not be
    // reported as one; it falls through to the generic request failure.
    if (data.code === 'terms_required') {
      setRegistrationToken(''); setOtpSent(false); setOtpDigits(Array(6).fill('')); setMetadata({}); setExpired(false);
      setForm(previous => ({ ...previous, termsAccepted: false }));
      return msg('termsError');
    }
    if (data.code === 'registration_expired') {
      // A stale tab or a transient expiry can happen before the OTP screen is
      // shown. Clear only the server token so the same form can immediately
      // start a fresh registration instead of leaving the user without a code
      // field or a path forward.
      if (registrationAttempt) {
        setRegistrationToken('');
        setOtpSent(false);
        setOtpDigits(Array(6).fill(''));
        setMetadata({});
        setExpired(false);
      } else {
        setExpired(true);
        setMetadata(previous => ({ ...previous, registrationExpiresAt: new Date().toISOString() }));
      }
      return msg('registrationExpired');
    }
    if (data.code === 'otp_locked' || /locked|too many/i.test(data.error || '')) {
      if (!data.lockoutUntil) setMetadata(previous => ({ ...previous, lockoutUntil: new Date(Date.now() + (data.retryAfterMs || 3600000)).toISOString() }));
      return msg('locked');
    }
    if (data.code === 'resend_cooldown' || error?.response?.status === 429) {
      if (!data.retryAfterMs && !data.resendAvailableAt) setMetadata(previous => ({ ...previous, resendAvailableAt: new Date(Date.now() + 60000).toISOString() }));
      return msg('cooldown');
    }
    if (data.code === 'otp_expired') {setMetadata(previous=>({...previous,otpExpiresAt:new Date().toISOString()}));return msg('otpExpired');}
    if (data.code === 'otp_invalid' || /invalid.*otp|invalid.*code/i.test(data.error || '')) return msg('invalidCode');
    return msg(error?.response ? 'requestFailed' : 'networkError');
  };
  const handleSubmit = async event => {
    event.preventDefault();
    if (operation.current || capabilitiesLoading || user?.email_verified) return;
    // A draft-restored token whose 30-minute window already passed can never
    // verify. Drop it and start a fresh registration below instead of
    // failing every submit with the same expired-token error.
    let staleToken = false;
    if (registrationExpired && registrationToken) {
      setRegistrationToken('');
      setMetadata({});
      setExpired(false);
      staleToken = true;
    }
    const invalid = validateSignup(form, SIGNUP_INTENT_VALUES);
    if (Object.keys(invalid).length) {
      setErrors(Object.fromEntries(Object.entries(invalid).map(([field, key]) => [field, msg(key)])));
      focusErrors(invalid); return;
    }
    operation.current = true; const epoch=currentAuthEpoch(); const current=()=>mounted.current&&isCurrentAuthEpoch(epoch); setBusy('submit'); setErrors({}); setNotice('');
    try {
      let token = staleToken ? '' : registrationToken;
      if (!token) {
        const { data } = await api.post('/auth/register/start', {
          email: form.email.trim().toLowerCase(), password: form.password, firstName: form.firstName.trim(),
          lastName: form.lastName.trim(), phone: form.phone.trim(), country: form.country,
          addressLine1: form.addressLine1.trim(), city: form.city.trim(), state: normalizeSignupRegion(form.country, form.state),
          zip: form.zipCode.trim(), ageConfirmed: form.ageConfirmed,
          // Interest is not authority. The server creates the customer
          // account first and turns this into an application on the progressive
          // path. Keep the wire field stable for older clients as well.
          signupIntent: form.signupIntent,
          ...(referralRef ? { ref: referralRef } : {}),
          ...(referralLinkCode ? { aff: referralLinkCode } : {}),
        });
        if(!current())return;
        if (!data?.token) throw new Error('Missing registration response');
        token = data.token; setRegistrationToken(token); mergeMetadata(data,{replace:true});
      }
      const { data } = await api.post('/auth/register/accept-terms', {
        token, email: form.email.trim().toLowerCase(), termsAccepted: form.termsAccepted, privacyAccepted: form.termsAccepted,
        electronicSignature: { firstName: form.firstName.trim(), lastName: form.lastName.trim(), date: new Date().toISOString() },
      });
      if(!current())return;
      mergeMetadata(data);
      if (!data?.resendAvailableAt) setMetadata(previous => ({ ...previous, resendAvailableAt: new Date(Date.now() + 60000).toISOString() }));
      setOtpSent(true); setOtpError(''); setNotice(msg('codeSent'));
    } catch (error) {
      if(!current())return;
      const data = error?.response?.data || {};
      if (error?.response?.status === 409) {
        setErrors({ email: msg('emailTaken') }); focusErrors({ email: true });
      } else if (data.fields && typeof data.fields === 'object') {
        const mapped = {};
        for (const wire of Object.keys(data.fields)) {
          const field = wire === 'zip' ? 'zipCode' : wire === 'default_mode' || wire === 'signup_intent' ? 'signupIntent' : wire === 'address_line1' ? 'addressLine1' : wire;
          if (SIGNUP_FIELD_KEYS[field]) mapped[field] = msg(SIGNUP_FIELD_KEYS[field]);
        }
        setErrors(Object.keys(mapped).length ? mapped : { general: msg('requestFailed') });
        if (Object.keys(mapped).length) focusErrors(mapped);
      } else setErrors({ general: recoveryMessage(error, { registrationAttempt: true }) });
    } finally { operation.current = false; if(mounted.current)setBusy(''); }
  };
  const handleOtpComplete = async code => {
    if (operation.current || user?.email_verified || !registrationToken || !/^\d{6}$/.test(code) || registrationExpired || otpExpired || lockedUntil > Date.now()) return;
    operation.current = true; setBusy('verify'); setOtpError(''); setNotice('');setDeferFooter(hasPendingTeamHandoff());
    const epoch=currentAuthEpoch();
    try {
      await ensureFullHomepageLocales();
      if(!mounted.current||!isCurrentAuthEpoch(epoch))return;
      const response = await api.post('/auth/register/verify-otp', { token: registrationToken, otp: code, email: form.email.trim().toLowerCase() });
      if(!mounted.current||(response.config?._authEpoch!=null&&!isCurrentAuthEpoch(response.config._authEpoch)))return;
      const {data}=response;
      if (!data?.user?.id) throw new Error('Missing verification response');
      persistSessionPayload(data); completed.current = true;
      try { sessionStorage.removeItem(DRAFT_KEY); } catch { /* storage unavailable */ }
      setUser(data.user);
      const establishedEpoch=currentAuthEpoch();
      // Progressive access (WP-001..003): with customer-first signup the server
      // returns access.nextStep; an owner/helper intent continues as an
      // application on the customer account instead of a role switch.
      if (inviteId) {
        setContinuation({ step: { type: 'invitation' }, accountId: data.user.id, epoch: currentAuthEpoch() });
        return;
      }
      const nextStep = data.access?.nextStep;
      if (nextStep?.type === 'application') {
        setContinuation({ step: nextStep, accountId: data.user.id, epoch: currentAuthEpoch() });
        return;
      }
      if (nextStep?.type === 'none' && nextStep.intent && nextStep.intent !== 'find_help') {
        setContinuation({ step: nextStep, accountId: data.user.id, epoch: currentAuthEpoch() });
        return;
      }
      // Every account starts as a customer. An invite tied to this verified
      // email opens its area straight away: welcome them into it. Anything
      // else lands on the customer home. A slow or failed check never blocks
      // the account; it just skips the welcome.
      let welcome = null;
      try {
        const areas = await Promise.race([
          fetchAccessAreas(),
          new Promise((resolve) => { window.setTimeout(() => resolve(null), 4000); }),
        ]);
        welcome = welcomeSector(areas, invitedSector);
      } catch { welcome = null; }
      if(mounted.current&&isCurrentAuthEpoch(establishedEpoch)){navigating.current=true;navigate(welcome ? `/access/welcome/${welcome}` : '/dashboard', { replace: true });}
    } catch (error) { if(mounted.current&&(error?.config?._authEpoch==null||isCurrentAuthEpoch(error.config._authEpoch))){setOtpError(recoveryMessage(error));setOtpDigits(Array(6).fill(''));} }
    finally { operation.current=false;if(mounted.current){setBusy('');if(!navigating.current)setDeferFooter(false);} }
  };
  const handleClaimPartner = async () => {
    if (!user?.email_verified||!referralLinkCode||claimLock.current||claimState==='busy') return;
    claimLock.current=true;const epoch=currentAuthEpoch();const generation=claimGeneration.current;const current=()=>mounted.current&&isCurrentAuthEpoch(epoch)&&generation===claimGeneration.current;setClaimState('busy');
    try {
      const { data } = await api.post('/affiliate/referral-attributions/claim', { code: referralLinkCode });
      if(current())setClaimState(data?.data?.alreadyClaimed ? 'already' : 'done');
    } catch (error) {
      if(!current())return;
      const code = error?.response?.data?.code;
      setClaimErrorKey(code === 'attribution_already_active' || code === 'attribution_already_recorded'
        ? 'claimConflict'
        : code === 'self_attribution' || code === 'same_device_attribution'
          ? 'claimSelf'
          : 'claimFailed');
      setClaimState('error');
    } finally {if(generation===claimGeneration.current)claimLock.current=false;}
  };
  const handleResend = async () => {
    if (operation.current || user?.email_verified || !registrationToken || registrationExpired || waitSeconds > 0) return;
    operation.current=true;const epoch=currentAuthEpoch();const current=()=>mounted.current&&isCurrentAuthEpoch(epoch);setBusy('resend'); setOtpError(''); setNotice('');
    try {
      const { data } = await api.post('/auth/register/resend-otp', { token: registrationToken, email: form.email.trim().toLowerCase() });
      if(!current())return;
      mergeMetadata(data);
      if (!data?.resendAvailableAt) setMetadata(previous => ({ ...previous, resendAvailableAt: new Date(Date.now() + 60000).toISOString() }));
      setOtpDigits(Array(6).fill('')); setNotice(msg('codeSent'));
    } catch (error) { if(current())setOtpError(recoveryMessage(error)); }
    finally { operation.current=false;if(mounted.current)setBusy(''); }
  };
  const handleResume = async (event) => {
    event.preventDefault();
    const email=resumeEmail.trim().toLowerCase();
    const otp=cleanOtp(resumeCode);
    if(operation.current||resumeBusy||user?.email_verified||!email.includes('@')||otp.length!==6)return;
    operation.current=true;setBusy('resume');setResumeBusy(true);setResumeError('');
    const epoch=currentAuthEpoch();
    const current=()=>mounted.current&&isCurrentAuthEpoch(epoch);
    try{
      const {data}=await api.post('/auth/register/resume',{email,otp});
      if(!current())return;
      if(!data?.token||!data?.draft)throw new Error('Missing resume response');
      // The API intentionally omits email/password; bind the recovered
      // registration to the email explicitly proved by the resume OTP.
      const safeDraft={};
      Object.keys(EMPTY).filter(key=>!['password','email','termsAccepted'].includes(key)).forEach(key=>{
        if(typeof data.draft[key]===typeof EMPTY[key])safeDraft[key]=data.draft[key];
      });
      setForm({...EMPTY,...safeDraft,email,password:'',termsAccepted:false});
      setRegistrationToken(data.token);mergeMetadata(data,{replace:true});
      setExpired(false);setOtpSent(true);setOtpDigits(Array(6).fill(''));setOtpError('');
      setResumeCode('');setResumeEmail('');setShowResume(false);
      setNotice(msg('resumeRestored'));
    }catch(error){
      if(current())setResumeError(error?.response?.data?.code==='otp_locked'?msg('locked'):msg('resumeFailed'));
    }finally{operation.current=false;if(mounted.current){setResumeBusy(false);setBusy('');}}
  };
  const editDetails = () => {
    if (operation.current) return;
    restartFocus.current = true;
    setOtpSent(false); setOtpDigits(Array(6).fill('')); setOtpError(''); setErrors({}); setNotice('');
    setRegistrationToken(''); setMetadata({}); setExpired(false);
    // Ordinary edits retain in-memory input. Expiry requires fresh credentials
    // and consent; neither password nor OTP is ever restored from a draft.
    if (registrationExpired) setForm(previous => ({ ...previous, password: '', ageConfirmed: false, termsAccepted:false }));
  };
  const aria = field => ({ 'aria-invalid': Boolean(errors[field]) || undefined,
    'aria-describedby': errors[field] ? 'error-' + field : undefined });
  const fieldError = field => errors[field] ? <p id={'error-' + field} className="signup-field-error">{errors[field]}</p> : null;
  const input = (field, label, type = 'text', maxLength = 100, autoComplete) => <div className="signup-field">
    <label htmlFor={field}>{label}</label><input id={field} name={field} type={type} value={form[field]}
      onChange={event => set(field, event.target.value)} maxLength={maxLength} autoComplete={autoComplete}
      className="signup-input" required {...aria(field)} />{fieldError(field)}
  </div>;
  const entries = Object.entries(errors).filter(([, value]) => value);
  return <div className={'signup-page' + (embedded ? ' signup-embedded media-auth-content' : '')}>
    {!embedded && <><PageMeta title={msg('title')} description={msg('intro')} url="https://oxsteed.com/join" />
      <AuthNavbar links={[{ to: '/how-it-works', label: t('nav.howItWorks'), hideOnSmall: true }]}
        cta={continuation ? null : { to: '/login', label: t('nav.signIn') }} /></>}
    <Layout className="signup-layout ox-account-container">
      {!embedded && <aside className="signup-intro">
        <h2>{msg('headline')} <span>{msg('headlineAccent')}</span></h2>
        <p className="signup-intro-copy">{msg('intro')}</p>
        <p className="signup-mobile-intro">{msg('mobileIntro')}</p>
        <div className="signup-benefits">{[[Users, 'benefitHelp', 'benefitHelpText'], [UserRound, 'benefitSkills', 'benefitSkillsText'],
          [Briefcase, 'benefitBusiness', 'benefitBusinessText']].map(([Icon, title, description]) => <div className="signup-benefit" key={title}>
          <span><Icon size={26} aria-hidden="true" /></span><div><h2>{msg(title)}</h2><p>{msg(description)}</p></div>
        </div>)}</div>
      </aside>}
      <section className="signup-card ox-account-panel" aria-labelledby={embedded ? 'media-link-title' : 'signup-title'}>
        <header className="signup-card-header">
          {!embedded && <h1 id="signup-title" className="ox-account-heading">{msg('title')}</h1>}
          <p>{msg('subtitle')}</p>
        </header>
        {referralLinkCode&&!referralPreviewSettled&&<p role="status" className="signup-help">{t('common.loading')}</p>}
        {referralLinkCode&&referralPreviewError&&<section className="signup-referral-terms">
          <p role="alert">{msg('referralPreviewFailed')}</p>
          <button type="button" className="signup-secondary" onClick={()=>setReferralRead(value=>value+1)} data-track="ui.663f47c956.19">{t('common.retry')}</button>
          {user?.email_verified&&<button type="button" className="signup-secondary" onClick={()=>{setClaimState('dismissed');navigate('/dashboard',{replace:true});}} data-track="ui.663f47c956.20">{msg('continueToAccount')}</button>}
        </section>}
        {referralPreview && (
          <section className="signup-referral-terms" aria-label={msg('referralLink.termsTitle')}>
            <p>{msg('referralLink.referredBy', { name: referralPreview.referrerFirstName || '' })}</p>
            <p>{msg('referralLink.termsLine', { rate: referralPreview.commissionRate ?? '—', version: referralPreview.termsVersion || '' })}</p>
          </section>
        )}
        {user?.email_verified && referralLinkCode && referralPreview && !embedded && (
          <section className="signup-referral-terms" aria-label={msg('referralLink.claimTitle')}>
            <p>{msg('referralLink.claimTitle')}</p>
            <p>{msg('referralLink.claimBody', { name: referralPreview.referrerFirstName || '' })}</p>
            {claimState === 'done' && <p role="status">{msg('referralLink.claimDone')}</p>}
            {claimState === 'already' && <p role="status">{msg('referralLink.claimAlready')}</p>}
            {claimState === 'error' && <p role="alert">{msg(`referralLink.${claimErrorKey}`)}</p>}
            {(claimState === 'idle' || claimState === 'busy' || claimState === 'error') && (
              <button type="button" className="signup-primary" disabled={claimState === 'busy'} onClick={handleClaimPartner} data-track="ui.663f47c956.16">
                {msg('referralLink.claimButton')}
              </button>
            )}
            <button type="button" className="signup-secondary" disabled={claimState==='busy'} onClick={() => { setClaimState('dismissed'); navigate('/dashboard', { replace: true }); }} data-track="ui.663f47c956.17">
              {msg('referralLink.claimDecline')}
            </button>
          </section>
        )}
        {continuation && isCurrentAuthEpoch(continuation.epoch) && (!user?.id||String(user.id)===String(continuation.accountId)) && continuation.step?.type === 'application' && (
          <Suspense fallback={<p role="status">{t('common.loading')}</p>}>
            <SignupApplication continuation={continuation} serviceArea={{
              country: form.country, region: normalizeSignupRegion(form.country, form.state),
              city: form.city, postalCode: form.zipCode,
            }} />
          </Suspense>
        )}
        {continuation && isCurrentAuthEpoch(continuation.epoch) && (!user?.id||String(user.id)===String(continuation.accountId)) && continuation.step?.type === 'none' && (
          <section className="signup-intent-confirmation" aria-labelledby="signup-intent-confirmation-title">
            <h3 id="signup-intent-confirmation-title">{msg('intentConfirmed')}</h3>
            <p>{msg(`admission.${continuation.step.kind}`)}</p>
            <p className="signup-help">{msg('intentConfirmationNote')}</p>
            <Link className="signup-primary signup-primary-link" to={continuation.step.statusPath || '/dashboard'}>{msg('viewNextStep')}</Link>
          </section>
        )}
        {inviteId && (user?.email_verified || (continuation && isCurrentAuthEpoch(continuation.epoch))) && (
          <InvitationAcceptPanel key={`${user?.id || continuation?.accountId}:${currentAuthEpoch()}:${inviteId}`} inviteId={inviteId} />
        )}
        {!continuation && !user?.email_verified && (!otpSent ? <form ref={formRef} onSubmit={handleSubmit} noValidate aria-busy={busy === 'submit'} data-track="ui.663f47c956.1" data-track-private>
          {entries.length > 0 && <div className="signup-error-summary" role="alert"><p>{msg('errorSummary')}</p><ul>{entries.map(([field, value]) => <li key={field}>
            {field === 'general' ? value : <button type="button" onClick={() => focusField(field)} data-track="ui.663f47c956.2">{value}</button>}
          </li>)}</ul>{errors.email === msg('emailTaken') && <Link to="/login">{t('nav.signIn')}</Link>}</div>}
          {registrationExpired && <button type="button" className="signup-secondary" onClick={editDetails} data-track="ui.663f47c956.3">{msg('restart')}</button>}
          {/* No goal picker: every account is created as a customer. A goal
              from a deep link still rides along as signupIntent so the server
              can open that application after sign-up. */}
          <input type="hidden" id="signupIntent" name="signupIntent" value={form.signupIntent} />
          {inviteId && <div className="signup-invited-note" role="note">
            <strong>{msg('invitedGoal')}</strong>
            <p className="signup-help">{msg('invitedGoalHelp')}</p>
          </div>}
          <fieldset disabled={Boolean(busy)} className="signup-section"><legend>{msg('personalTitle')}</legend>
            <p className="signup-help">{msg('contactHelp')} <Link to="/privacy" target="_blank" rel="noopener noreferrer">{t('footer.privacy')}</Link></p>
            <div className="signup-pair">{input('firstName', t('register.firstName'), 'text', 100, 'given-name')}{input('lastName', t('register.lastName'), 'text', 100, 'family-name')}</div>
            <div className="signup-pair">{input('email', t('register.emailAddress'), 'email', 254, 'email')}{input('phone', t('register.phone'), 'tel', 20, 'tel')}</div>
          </fieldset>
          <fieldset disabled={Boolean(busy)} className="signup-section"><legend>{msg('addressTitle')}</legend><p className="signup-help">{msg('locationHelp')}</p>
            <div className="signup-field"><label htmlFor="country">{t('register.country')}</label><CountrySelect id="country" value={form.country} options={SIGNUP_COUNTRY_ALLOWLIST}
              onChange={value => { set('country', value); set('state', ''); set('zipCode', ''); }}
              className="signup-input" required {...aria('country')} />{fieldError('country')}</div>
            <div className="signup-field"><label htmlFor="addressLine1">{t('register.streetAddress')}</label><AddressAutocomplete
              id="addressLine1" name="addressLine1" value={form.addressLine1} onChange={value => set('addressLine1', value)}
              onSelect={place=>{
                if(operation.current)return;
                if(place.country&&!SIGNUP_COUNTRY_ALLOWLIST.includes(place.country)){setErrors(previous=>({...previous,country:msg('countryError')}));return;}
                setForm(previous=>{
                  const country=SIGNUP_COUNTRY_ALLOWLIST.includes(place.country)?place.country:previous.country;
                  const same=country===previous.country;
                  return {...previous,addressLine1:place.addressLine1||place.display,city:place.city||(same?previous.city:''),state:place.state||(same?previous.state:''),zipCode:place.zip||(same?previous.zipCode:''),country};
                });
                setRegistrationToken('');setMetadata({});setExpired(false);setNotice('');setErrors({});
              }}
              inputClassName="signup-input signup-address-input" ariaLabel={t('register.streetAddress')} required maxLength={255}
              ariaInvalid={Boolean(errors.addressLine1)} ariaDescribedBy={errors.addressLine1 ? 'error-addressLine1' : undefined}
              leading={<MapPin size={18} aria-hidden="true" />} />{fieldError('addressLine1')}</div>
            <div className="signup-pair">{input('city', t('register.city'), 'text', 100, 'address-level2')}
              <div className="signup-field"><label htmlFor="state">{hasRegions(form.country) ? msg(getRegionLabel(form.country).toLowerCase() + 'Label') : msg('optionalRegion')}</label>
                <RegionInput id="state" country={form.country} value={form.state} onChange={value => set('state', value)}
                  placeholder={hasRegions(form.country) ? msg(getRegionLabel(form.country).toLowerCase() + 'Label') : msg('optionalRegion')}
                  required={hasRegions(form.country)} maxLength={100} className="signup-input" {...aria('state')} />{fieldError('state')}</div>
            </div>
            {hasPostalCode(form.country) && <div className="signup-field"><label htmlFor="zipCode">{msg(!requiresPostalCode(form.country) ? 'optionalPostal' : form.country === 'US' ? 'zipLabel' : 'postalLabel')}</label>
              <PostalCodeInput id="zipCode" country={form.country} value={form.zipCode} onChange={value => set('zipCode', value)}
                required={requiresPostalCode(form.country)} maxLength={20} className="signup-input" {...aria('zipCode')} />{fieldError('zipCode')}</div>}
          </fieldset>
          <fieldset disabled={Boolean(busy)} className="signup-section"><legend>{msg('securityTitle')}</legend>
            <PasswordField value={form.password} onChange={value => set('password', value)} error={errors.password}
              signupPolicy inputClassName="signup-input signup-password-input" labelClassName="signup-label" />
            <label className="signup-consent" htmlFor="ageConfirmed"><input id="ageConfirmed" type="checkbox" checked={form.ageConfirmed}
              onChange={event => set('ageConfirmed', event.target.checked)} {...aria('ageConfirmed')} data-track="ui.663f47c956.5" /><span>{msg('ageLabel')}</span></label>{fieldError('ageConfirmed')}
            <label className="signup-consent" htmlFor="termsAccepted"><input id="termsAccepted" type="checkbox" checked={form.termsAccepted}
              onChange={event => set('termsAccepted', event.target.checked)} {...aria('termsAccepted')} data-track="ui.663f47c956.6" />
              <span>{msg('agreePrefix')} <Link to="/terms" target="_blank" rel="noopener noreferrer">{t('footer.terms')}</Link>
                {' '}{msg('and')}{' '}<Link to="/privacy" target="_blank" rel="noopener noreferrer">{t('footer.privacy')}</Link>.</span>
            </label>{fieldError('termsAccepted')}
          </fieldset>
          <button type="submit" className="signup-primary" disabled={capabilitiesLoading || Boolean(busy) || (Boolean(registrationToken) && waitSeconds > 0) || registrationExpired} data-track="ui.663f47c956.7">
            {busy === 'submit' ? msg('submitting') : waitSeconds > 0 && registrationToken ? t('signupUpgrade.resendWait', { seconds: waitSeconds }) : t('join.submit')}
            {!busy && <ArrowRight size={18} aria-hidden="true" />}
          </button>
        </form> : <section className="signup-verification" aria-busy={Boolean(busy)} aria-labelledby="signup-otp-title">
          <h3 id="signup-otp-title">{t('join.otpTitle')}</h3><p id="signup-otp-help">{t('join.otpHint', { email: form.email })}</p>
          {(otpError || registrationExpired || otpExpired || isLocked) && <p id="signup-otp-error" className="signup-error-summary" role="alert">
            {registrationExpired ? msg('registrationExpired') : isLocked ? msg('locked') : otpError || msg('otpExpired')}</p>}
          <OTPInput value={otpDigits} onChange={setOtpDigits} onComplete={handleOtpComplete}
            disabled={Boolean(busy) || registrationExpired || otpExpired || isLocked}
            normalizeDigits={cleanOtp}
            className="signup-input signup-otp-input" describedBy={'signup-otp-help' + (otpError || registrationExpired || otpExpired || isLocked ? ' signup-otp-error' : '')}
            invalid={Boolean(otpError || registrationExpired || otpExpired || isLocked)} />
          {notice && <p className="signup-notice" role="status">{notice}</p>}
          {busy && <p role="status">{msg(busy === 'verify' ? 'verifying' : 'sending')}</p>}
          {registrationExpired ? <button type="button" className="signup-primary" onClick={editDetails} disabled={Boolean(busy)} data-track="ui.663f47c956.8">{msg('restart')}</button>
            : <><button type="button" className="signup-secondary" onClick={handleResend} disabled={Boolean(busy) || waitSeconds > 0} data-track="ui.663f47c956.9">
              {waitSeconds > 0 ? t('signupUpgrade.resendWait', { seconds: waitSeconds }) : t('join.resend')}</button>
              <button type="button" className="signup-text-button" onClick={editDetails} disabled={Boolean(busy)} data-track="ui.663f47c956.10">{t('join.editDetails')}</button></>}
        </section>)}
        {!continuation&&!user?.email_verified && <p className="signup-signin">{msg('alreadyMember')} <Link to="/login">{t('nav.signIn')}</Link></p>}
        {!continuation && !otpSent && !user?.email_verified && (
          <section className="signup-resume" aria-labelledby="signup-resume-title">
            <button id="signup-resume-title" type="button" className="signup-text-button" aria-expanded={showResume} disabled={Boolean(busy)} onClick={() => setShowResume((v) => !v)} data-track="ui.663f47c956.13">
              {msg('resumeTitle')}
            </button>
            {showResume && (
              <form onSubmit={handleResume} noValidate aria-busy={resumeBusy} data-track="ui.663f47c956.15" data-track-private>
                <p className="signup-help">{msg('resumeHelp')}</p>
                <div className="signup-field">
                  <label htmlFor="resumeEmail">{t('register.emailAddress')}</label>
                  <input id="resumeEmail" name="resumeEmail" type="email" value={resumeEmail} onChange={(event) => setResumeEmail(event.target.value)} className="signup-input" required disabled={Boolean(busy)} autoComplete="email" dir="ltr" />
                </div>
                <div className="signup-field">
                  <label htmlFor="resumeCode">{msg('resumeCode')}</label>
                  <input id="resumeCode" name="resumeCode" type="text" inputMode="numeric" value={resumeCode} onChange={(event) => setResumeCode(cleanOtp(event.target.value))} className="signup-input" required disabled={Boolean(busy)} autoComplete="one-time-code" dir="ltr" />
                </div>
                {resumeError && <p className="signup-field-error" role="alert">{resumeError}</p>}
                <button type="submit" className="signup-secondary" disabled={Boolean(busy) || resumeCode.length !== 6 || !resumeEmail.includes('@')} data-track="ui.663f47c956.14">
                  {resumeBusy ? msg('verifying') : msg('resumeSubmit')}
                </button>
              </form>
            )}
          </section>
        )}
      </section>
    </Layout>
    {!embedded && !deferFooter && <Footer />}
  </div>;
}
