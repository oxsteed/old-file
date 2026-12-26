import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import { isSignupPasswordValid } from '../utils/signupValidation';
import '../styles/InvestorExperience.css';

const inputClass = 'w-full rounded-lg border border-line-gray-700 bg-surf-gray-950 px-3 py-2 text-sm text-fg-white';
const labelClass = 'block text-sm font-medium text-fg-gray-strong';

// INV-04 (2026-12-15 sector audit): an invited person who already has
// an account used to be stuck. The proof and verification code lived
// only in React state, the sign-in link dropped them, the form
// required new-account fields, and the signed-in accept-existing
// endpoint had no caller. The pending proof now survives the sign-in
// round trip in sessionStorage (tab-scoped, dropped at the server verification expiry (15 minutes),
// inside the 30-minute proof lifetime), the sign-in link returns here
// through the login next parameter, and a signed-in invited account
// finishes through accept-existing with no new-account fields.
const PENDING_KEY = 'oxsteed.investorInvite.pending';
const PENDING_TTL_MS = 15 * 60 * 1000;

function readPending() {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    const pending = JSON.parse(raw);
    if (!pending?.proof || !pending?.email || Date.now() - Number(pending.savedAt || 0) > PENDING_TTL_MS || !(Date.parse(pending.expiresAt)>Date.now())) {
      sessionStorage.removeItem(PENDING_KEY);
      return null;
    }
    return pending;
  } catch {
    return null;
  }
}

function savePending(pending) {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  } catch {
    // Storage can be unavailable (private mode); the in-page flow
    // still works without the sign-in round trip.
  }
}

function clearPending() {
  try {
    sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // Nothing to clear.
  }
}

export default function InvestorInvitePage() {
  const [params] = useSearchParams();
  const invitationId = params.get('id') || '';
  return <InvitationWorkspace key={invitationId} invitationId={invitationId}/>;
}

function InvitationWorkspace({invitationId}) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const [email, setEmail] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [proof, setProof] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [account, setAccount] = useState({ firstName: '', lastName: '', password: '', ageConfirmed: false, termsAccepted: false });
  const [step, setStep] = useState('invite');
  const [mode, setMode] = useState('new');
  const [created, setCreated] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const proofTime = useRef(null);
  const generation = useRef(0);
  const running = useRef(false);
  useEffect(()=>()=>{++generation.current;},[]);

  // Restore a pending invitation after the sign-in round trip.
  useEffect(() => {
    const pending = readPending();
    if (!pending) return;
    if ((pending.invitationId || '') !== invitationId) return;
    proofTime.current={savedAt:pending.savedAt,expiresAt:pending.expiresAt};
    setEmail(pending.email);
    setProof(pending.proof);
    setVerificationCode(pending.verificationCode || '');
    setMode(pending.mode === 'existing' ? 'existing' : 'new');
    setStep('email');
  }, [invitationId]);

  const signedInEmail = String(user?.email || '').trim().toLowerCase();
  const invitedEmail = email.trim().toLowerCase();
  const signedInAsInvited = !!signedInEmail && signedInEmail === invitedEmail;
  const signedInAsOther = !!signedInEmail && !!invitedEmail && signedInEmail !== invitedEmail;
  const existingMode = signedInAsInvited || signedInAsOther || mode === 'existing';

  const returnPath = useMemo(
    () => `/investor/invite${invitationId ? `?id=${encodeURIComponent(invitationId)}` : ''}`,
    [invitationId],
  );
  const signInHref = `/login?next=${encodeURIComponent(returnPath)}`;

  function persist(next = {}) {
    savePending({
      email: invitedEmail,
      proof,
      verificationCode,
      invitationId,
      mode,
      ...proofTime.current,
      ...next,
    });
  }

  function errorMessage(error) {
    const code = error?.response?.data?.code;
    if (code === 'sign_in_required') return t('investorInvite.errorSignInRequired');
    if (code === 'investor_invitation_rate_limited') return t('investorInvite.errorRateLimited');
    return t('investorInvite.errorGeneric');
  }

  async function verify(event) {
    event.preventDefault();
    if (running.current || !invitedEmail || !/^\d{8}$/.test(inviteCode.trim())) return;
    running.current=true; const mine=++generation.current,epoch=currentAuthEpoch();
    const current=()=>mine===generation.current && isCurrentAuthEpoch(epoch);
    setBusy(true); setMessage('');
    try {
      const { data } = await api.post('/investor-invitations/verify', {
        id: invitationId || undefined,
        email: invitedEmail,
        inviteCode: inviteCode.trim(),
        language: i18n.language,
      });
      if (!current()) return;
      if (!data?.proof || !(Date.parse(data.verificationExpiresAt)>Date.now()) || String(data.email||'').toLowerCase()!==invitedEmail) throw Error('Invalid verification result');
      proofTime.current={savedAt:Date.now(),expiresAt:data.verificationExpiresAt};
      setProof(data.proof);
      setStep('email');
      savePending({
        email: invitedEmail,
        proof: data.proof,
        verificationCode: '',
        invitationId,
        mode: signedInEmail === invitedEmail ? 'existing' : mode,
        ...proofTime.current,
      });
      if (signedInEmail === invitedEmail) setMode('existing');
    } catch (error) {
      if(current())setMessage(errorMessage(error));
    } finally { if(mine===generation.current){running.current=false;setBusy(false);} }
  }

  async function complete(event) {
    event.preventDefault();
    if (running.current || signedInAsOther || !proof || !/^\d{8}$/.test(verificationCode.trim())) return;
    if (!(Date.parse(proofTime.current?.expiresAt)>Date.now())) { setMessage(t('investorInvite.errorGeneric'));return; }
    if (existingMode&&!signedInAsInvited) return;
    if (!signedInAsInvited && (!account.firstName.trim() || !account.lastName.trim() || !isSignupPasswordValid(account.password) || !account.ageConfirmed || !account.termsAccepted)) return;
    running.current=true; const mine=++generation.current,epoch=currentAuthEpoch();
    const current=()=>mine===generation.current && isCurrentAuthEpoch(epoch);
    setBusy(true); setMessage('');
    try {
      if (signedInAsInvited) {
        const {data}=await api.post('/investor-invitations/accept-existing', {
          email: invitedEmail, proof, verificationCode: verificationCode.trim(),
        });
        if(!current())return;
        if(data?.status!=='approved')throw Error('Admission not approved');
        setCreated(false);
      } else {
        const { data } = await api.post('/investor-invitations/accept', {
          email: invitedEmail, proof, verificationCode: verificationCode.trim(), ...account,
        });
        if(!current())return;
        if(data?.status!=='approved'||typeof data.created!=='boolean')throw Error('Admission not confirmed');
        setCreated(data.created);
      }
      clearPending();
      setStep('done');
    } catch (error) {
      if(!current())return;
      if (error?.response?.data?.code === 'sign_in_required') {
        // Existing account: keep the proof, switch to the existing
        // account path, and send them to sign in and back.
        setMode('existing');
        persist({ mode: 'existing' });
      }
      setMessage(errorMessage(error));
    } finally { if(mine===generation.current){running.current=false;setBusy(false);} }
  }

  function startOver() {
    ++generation.current;running.current=false;setBusy(false);proofTime.current=null;
    clearPending();
    setProof('');
    setVerificationCode('');
    setInviteCode('');
    setMode('new');
    setMessage('');
    setStep('invite');
  }

  return (
    <main className="investor-experience investor-auth investor-invite">
      <div className="investor-auth-card investor-invite-card">
        <Link to="/" className="inline-flex items-center gap-2" aria-label={t('investorInvite.homeLabel')}>
          <img src="/icons/icon.svg" alt="" width="36" height="36" className="rounded-lg" />
          <span className="text-lg font-extrabold tracking-tight">OxSteed</span>
        </Link>
        <p className="mt-5 text-xs uppercase tracking-widest text-fg-orange-muted">{t('investorInvite.eyebrow')}</p>
        <h1 className="mt-2 text-2xl font-bold">{t('investorInvite.title')}</h1>

        {step === 'invite' && (
          <form onSubmit={verify} className="mt-6 space-y-4" data-track-private>
            <p className="text-sm text-fg-gray-muted">{t('investorInvite.intro')}</p>
            <div>
              <label htmlFor="investor-invite-email" className={labelClass}>{t('investorInvite.emailLabel')}</label>
              <input
                id="investor-invite-email"
                className={`${inputClass} mt-1`}
                type="email"
                autoComplete="email"
                dir="ltr"
                required
                placeholder={t('investorInvite.emailPlaceholder')}
                value={email}
                disabled={busy}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="investor-invite-code" className={labelClass}>{t('investorInvite.inviteCodeLabel')}</label>
              <input
                id="investor-invite-code"
                className={`${inputClass} mt-1`}
                inputMode="numeric"
                autoComplete="one-time-code"
                dir="ltr"
                required
                placeholder={t('investorInvite.inviteCodePlaceholder')}
                value={inviteCode}
                disabled={busy}
                onChange={(e) => setInviteCode(e.target.value)}
              />
            </div>
            <button type="submit" className="investor-primary w-full" disabled={busy || !invitedEmail || !/^\d{8}$/.test(inviteCode.trim())}>
              {busy ? t('investorInvite.checking') : t('investorInvite.continue')}
            </button>
          </form>
        )}

        {step === 'email' && (
          <form onSubmit={complete} className="mt-6 space-y-4" data-track-private>
            <p className="text-sm text-fg-gray-muted">{t('investorInvite.verificationIntro', { email: invitedEmail })}</p>
            <div>
              <label htmlFor="investor-invite-verification" className={labelClass}>{t('investorInvite.verificationCodeLabel')}</label>
              <input
                id="investor-invite-verification"
                className={`${inputClass} mt-1`}
                inputMode="numeric"
                autoComplete="one-time-code"
                dir="ltr"
                required
                placeholder={t('investorInvite.verificationCodePlaceholder')}
                value={verificationCode}
                onChange={(e) => {
                  setVerificationCode(e.target.value);
                  if (proof) persist({ verificationCode: e.target.value });
                }}
              />
            </div>

            {signedInAsOther && (
              <p className="rounded-lg border border-line-amber-500/75 bg-amber-500/10 p-3 text-sm text-fg-amber-strong" role="note">
                {t('investorInvite.signedInAsOther', { email: signedInEmail, invitedEmail })}
              </p>
            )}

            {existingMode ? (
              <>
                {signedInAsInvited ? (
                  <button type="submit" className="investor-primary w-full" disabled={busy || !/^\d{8}$/.test(verificationCode.trim())}>
                    {busy ? t('investorInvite.finishing') : t('investorInvite.finishExisting')}
                  </button>
                ) : (
                  <Link
                    to={signInHref}
                    onClick={() => persist({ mode: 'existing' })}
                    className="investor-primary w-full"
                  >
                    {t('investorInvite.signInToFinish')}
                  </Link>
                )}
                {!signedInAsInvited && !signedInAsOther && (
                  <button
                    type="button"
                    className="investor-secondary w-full"
                    disabled={busy} onClick={() => { setMode('new'); persist({ mode: 'new' }); }}
                  >
                    {t('investorInvite.createAccountInstead')}
                  </button>
                )}
              </>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="investor-invite-first-name" className={labelClass}>{t('investorInvite.firstNameLabel')}</label>
                    <input
                      id="investor-invite-first-name"
                      className={`${inputClass} mt-1`}
                      autoComplete="given-name"
                      required
                      value={account.firstName}
                      onChange={(e) => setAccount({ ...account, firstName: e.target.value })}
                    />
                  </div>
                  <div>
                    <label htmlFor="investor-invite-last-name" className={labelClass}>{t('investorInvite.lastNameLabel')}</label>
                    <input
                      id="investor-invite-last-name"
                      className={`${inputClass} mt-1`}
                      autoComplete="family-name"
                      required
                      value={account.lastName}
                      onChange={(e) => setAccount({ ...account, lastName: e.target.value })}
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="investor-invite-password" className={labelClass}>{t('investorInvite.passwordLabel')}</label>
                  <input
                    id="investor-invite-password"
                    className={`${inputClass} mt-1`}
                    type="password"
                    autoComplete="new-password"
                    minLength="8"
                    required
                    placeholder={t('investorInvite.passwordPlaceholder')}
                    value={account.password}
                    onChange={(e) => setAccount({ ...account, password: e.target.value })}
                  />
                </div>
                <div className="flex items-start gap-2 text-sm text-fg-gray">
                  <input
                    id="investor-invite-age"
                    type="checkbox"
                    required
                    checked={account.ageConfirmed}
                    onChange={(e) => setAccount({ ...account, ageConfirmed: e.target.checked })}
                  />
                  <label htmlFor="investor-invite-age">{t('investorInvite.ageConfirm')}</label>
                </div>
                <div className="flex items-start gap-2 text-sm text-fg-gray">
                  <input
                    id="investor-invite-terms"
                    type="checkbox"
                    required
                    checked={account.termsAccepted}
                    onChange={(e) => setAccount({ ...account, termsAccepted: e.target.checked })}
                  />
                  <label htmlFor="investor-invite-terms">{t('login.termsAgreeLabel')}{' '}<Link to="/terms" target="_blank" rel="noopener noreferrer">{t('login.termsLink')}</Link>{' '}{t('login.termsAgreeAnd')}{' '}<Link to="/privacy" target="_blank" rel="noopener noreferrer">{t('login.privacyLink')}</Link></label>
                </div>
                <button type="submit" className="investor-primary w-full" disabled={busy || !/^\d{8}$/.test(verificationCode.trim()) || !account.firstName.trim() || !account.lastName.trim() || !isSignupPasswordValid(account.password) || !account.ageConfirmed || !account.termsAccepted}>
                  {busy ? t('investorInvite.creating') : t('investorInvite.createAccount')}
                </button>
                <button
                  type="button"
                  className="investor-secondary w-full"
                  disabled={busy} onClick={() => { setMode('existing'); persist({ mode: 'existing' }); }}
                >
                  {t('investorInvite.alreadyHaveAccount')}
                </button>
              </>
            )}
          </form>
        )}

        {step === 'done' && (
          <div className="mt-6 space-y-3">
            <p className="text-sm text-fg-gray">
              {created ? t('investorInvite.doneCreated') : t('investorInvite.doneExisting')}
            </p>
            <Link
              className="inline-block rounded-lg border border-line-orange-500 px-4 py-2 text-fg-orange"
              to={created ? '/login' : '/investments'}
            >
              {created ? t('investorInvite.signIn') : t('investorInvite.openWorkspace')}
            </Link>
          </div>
        )}

        {message && (
          <div className="mt-4">
            <p role="alert" className="text-sm text-fg-red">{message}</p>
            {step === 'email' && (
              <button type="button" className="mt-2 text-sm text-fg-orange underline" disabled={busy} onClick={startOver}>
                {t('investorInvite.startOver')}
              </button>
            )}
          </div>
        )}
        <p className="mt-6 text-xs text-fg-gray-muted">
          {t('investorInvite.noInvitation')}{' '}
          <Link className="text-fg-orange" to="/join">{t('investorInvite.createCustomerAccount')}</Link>
        </p>
      </div>
    </main>
  );
}
