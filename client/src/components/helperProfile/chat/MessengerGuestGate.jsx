import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../../../api/axios';
import {
  canContinueAsGuest,
  isValidGuestEmail,
  writeGuestContact,
  writeGuestVerifiedSession,
  readGuestVerifiedSession,
  readGuestPendingChallenge,
  writeGuestPendingChallenge,
  clearGuestPendingChallenge,
} from './messengerDockState.js';
import './MessengerDock.css';

/**
 * In-dock guest gate with email OTP verification (parity with support guest rigor).
 * Steps: contact (name+email) → otp → onVerified(session).
 */
export default function MessengerGuestGate({
  displayName = '',
  helperId,
  businessId,
  onContinue,
  onVerified,
  initialName = '',
  initialEmail = '',
  entityKind = 'helper',
}) {
  const { t, i18n } = useTranslation();
  const [pending] = useState(() => readGuestPendingChallenge(helperId, businessId));
  const [step, setStep] = useState(pending ? 'otp' : 'contact'); // contact | otp
  const [name, setName] = useState(initialName);
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState('');
  const [accessCode, setAccessCode] = useState('');
  const [sessionId, setSessionId] = useState(pending?.sessionId || null);
  const [emailMasked, setEmailMasked] = useState(pending?.emailMasked || '');
  const [accessCodeRequired, setAccessCodeRequired] = useState(Boolean(pending?.accessCodeRequired));
  const [historyExpired, setHistoryExpired] = useState(Boolean(pending?.historyExpired));
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [resendAt, setResendAt] = useState(pending?.resendAt || 0);
  const [now, setNow] = useState(Date.now());
  const requestRef = useRef(null);
  const mountedRef = useRef(true);
  const codeInputRef = useRef(null);
  const resendSeconds = Math.max(0, Math.ceil((resendAt - now) / 1000));

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestRef.current?.abort();
      requestRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!resendSeconds || step !== 'otp') return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [resendSeconds, step]);

  const beginRequest = () => {
    if (requestRef.current) return null;
    const controller = new AbortController();
    requestRef.current = controller;
    setBusy(true);
    setError('');
    setNotice('');
    return controller;
  };
  const isCurrent = controller => mountedRef.current && requestRef.current === controller && !controller.signal.aborted;
  const finishRequest = controller => {
    if (requestRef.current !== controller) return;
    requestRef.current = null;
    if (mountedRef.current) setBusy(false);
  };
  const beginCooldown = () => {
    const time = Date.now();
    setNow(time);
    setResendAt(time + 60_000);
    return time + 60_000;
  };
  const scopeMatches = data => Boolean(data?.helperId)
    && (helperId == null || String(data.helperId) === String(helperId))
    && String(data.businessId ?? '') === String(businessId ?? '');


  const ready = useMemo(
    () => canContinueAsGuest({ name, email }),
    [name, email],
  );

  const emailError =
    touched && email.trim() && !isValidGuestEmail(email)
      ? t('helperProfile.messenger.guestInvalidEmail')
      : null;

  const entityLabel =
    entityKind === 'business'
      ? t('helperProfile.messenger.entityBusiness')
      : t('helperProfile.messenger.entityHelper');

  const startVerification = async (event) => {
    event.preventDefault();
    setTouched(true);
    if (!ready) return;
    const controller = beginRequest();
    if (!controller) return;
    try {
      const payload = { name: name.trim(), email: email.trim() };
      const { data } = await api.post('/chat/sessions/guest/verify/start', {
        helperId,
        ...(businessId ? { businessId } : {}),
        guestName: payload.name,
        guestEmail: payload.email,
        language: i18n.language,
      }, { signal: controller.signal });
      if (!isCurrent(controller)) return;
      if (!data?.success || data.verificationRequired !== true || !scopeMatches(data)
        || typeof data.sessionId !== 'string' || !data.sessionId.trim()) {
        throw new Error('guest_start_not_confirmed');
      }
      if (!writeGuestContact(helperId, businessId, payload)) throw new Error('guest_contact_storage_failed');
      setSessionId(data.sessionId);
      setEmailMasked(data.emailMasked || payload.email);
      setAccessCodeRequired(Boolean(data.accessCodeRequired));
      setHistoryExpired(Boolean(data.previousHistoryExpired));
      setCode('');
      setAccessCode('');
      const resendAt = beginCooldown();
      writeGuestPendingChallenge(helperId, businessId, { sessionId: data.sessionId, email: payload.email,
        emailMasked: data.emailMasked || payload.email, accessCodeRequired: Boolean(data.accessCodeRequired),
        historyExpired: Boolean(data.previousHistoryExpired), resendAt, expiresInSeconds: data.expiresInSeconds });
      setStep('otp');
      onContinue?.(payload);
    } catch (err) {
      if (isCurrent(controller)) setError(t(err?.response?.status === 429
        ? 'signupUpgrade.cooldown' : 'helperProfile.messenger.guestVerifyStartError'));
    } finally {
      finishRequest(controller);
    }
  };

  const submitCode = async (event) => {
    event.preventDefault();
    const otp = code.trim();
    if (!/^\d{6}$/.test(otp) || !sessionId || (accessCodeRequired && accessCode.trim().length < 8)) {
      setError(t('helperProfile.messenger.guestOtpInvalid'));
      return;
    }
    const controller = beginRequest();
    if (!controller) return;
    try {
      const { data } = await api.post('/chat/sessions/guest/verify', {
        sessionId,
        guestEmail: email.trim(),
        code: otp,
        ...(accessCode.trim() ? { accessCode: accessCode.trim() } : {}),
      }, { signal: controller.signal });
      if (!isCurrent(controller)) return;
      if (!data?.success || !scopeMatches(data) || data.sessionId !== sessionId
        || !/^[a-f0-9]{64}$/i.test(data.guestToken || '')
        || !Number.isFinite(Number(data.expiresInSeconds)) || Number(data.expiresInSeconds) <= 0) {
        throw new Error('guest_verify_not_confirmed');
      }
      const verified = {
        guestToken: data.guestToken,
        sessionId: data.sessionId,
        email: email.trim(),
        name: name.trim(),
        helperId: data.helperId,
        businessId: data.businessId ?? null,
        providerOnline: Boolean(data.providerOnline),
        expiresInSeconds: data.expiresInSeconds,
        historyAccessExpiresAt: data.historyAccessExpiresAt || null,
      };
      if (!writeGuestVerifiedSession(helperId, businessId, verified)
        || readGuestVerifiedSession(helperId, businessId)?.guestToken !== verified.guestToken) {
        throw new Error('guest_verification_storage_failed');
      }
      clearGuestPendingChallenge(helperId, businessId);
      onVerified?.(verified);
    } catch (err) {
      if (!isCurrent(controller)) return;
      const errorCode = err?.response?.data?.code || '';
      setError(t(errorCode === 'invalid_access_code'
        ? 'helperProfile.messenger.guestAccessCodeInvalid'
        : /expired/i.test(errorCode) ? 'helperProfile.messenger.guestOtpExpired'
          : err?.response?.status === 429 ? 'signupUpgrade.cooldown' : 'helperProfile.messenger.guestOtpInvalid'));
    } finally {
      finishRequest(controller);
    }
  };

  const resendCode = async () => {
    if (!sessionId || resendSeconds > 0) return;
    const controller = beginRequest();
    if (!controller) return;
    try {
      const { data } = await api.post('/chat/sessions/guest/verify/resend', {
        sessionId,
        guestEmail: email.trim(),
        language: i18n.language,
      }, { signal: controller.signal });
      if (!isCurrent(controller)) return;
      if (!data?.success || data.sessionId !== sessionId) throw new Error('guest_resend_not_confirmed');
      // The server rotates both emailed secrets, so old input is not a
      // valid retry. Clear only after confirmed delivery; a failure keeps
      // the prior challenge and the guest's existing entered values.
      setCode('');
      setAccessCode('');
      setNotice(t('register.newCodeSent'));
      const resendAt = beginCooldown();
      writeGuestPendingChallenge(helperId, businessId, { sessionId, email: email.trim(), emailMasked,
        accessCodeRequired, historyExpired, resendAt, expiresInSeconds: data.expiresInSeconds });
      codeInputRef.current?.focus();
    } catch (err) {
      if (isCurrent(controller)) setError(t(err?.response?.status === 429
        ? 'signupUpgrade.cooldown' : 'helperProfile.messenger.guestOtpResendError'));
    } finally {
      finishRequest(controller);
    }
  };

  if (step === 'otp') {
    return (
      <form className="messenger-guest-gate" onSubmit={submitCode} noValidate data-track-private>
        <p className="messenger-guest-gate__eyebrow">
          {t('helperProfile.messenger.guestOtpEyebrow')}
        </p>
        <h3 className="messenger-guest-gate__title">
          {t('helperProfile.messenger.guestOtpTitle')}
        </h3>
        <p className="messenger-guest-gate__body">
          {t('helperProfile.messenger.guestOtpBody', {
            email: emailMasked || email,
            name: displayName,
          })}
        </p>
        {historyExpired ? (
          <p className="messenger-guest-gate__notice" role="status">
            {t('helperProfile.messenger.guestHistoryExpired')}{' '}
            <Link to="/join">{t('helperProfile.messenger.createAccountToRecover')}</Link>
          </p>
        ) : null}

        <div className="messenger-guest-gate__fields">
          <label>
            <span className="messenger-guest-gate__label">
              {t('helperProfile.messenger.guestOtpLabel')}
            </span>
            <input
              type="text"
              inputMode="numeric"
              ref={codeInputRef}
              pattern="[0-9]*"
              maxLength={6}
              className="messenger-guest-gate__input"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder={t('helperProfile.messenger.guestOtpPlaceholder')}
              autoComplete="one-time-code"
              autoFocus
              required
            />
          </label>
          <label>
            <span className="messenger-guest-gate__label">
              {t('helperProfile.messenger.guestAccessCodeLabel')}
              {!accessCodeRequired ? ` (${t('common.optional') || 'optional'})` : ''}
            </span>
            <input
              type="text"
              inputMode="text"
              maxLength={32}
              className="messenger-guest-gate__input"
              value={accessCode}
              onChange={(e) => setAccessCode(e.target.value.replace(/[^a-z0-9]/gi, '').slice(0, 32).toUpperCase())}
              placeholder={t('helperProfile.messenger.guestAccessCodePlaceholder')}
              autoComplete="one-time-code"
              required={accessCodeRequired}
            />
            <small className="messenger-guest-gate__help">{t('helperProfile.messenger.guestAccessCodeHelp')}</small>
          </label>
          {error ? (
            <p className="messenger-guest-gate__error" role="alert">{error}</p>
          ) : null}
          {notice ? <p className="messenger-guest-gate__notice" role="status">{notice}</p> : null}
        </div>

        <div className="messenger-guest-gate__actions">
          <button
            type="submit"
            className="messenger-guest-gate__primary"
            disabled={busy || code.trim().length !== 6 || (accessCodeRequired && accessCode.trim().length < 8)} data-track-private
          >
            {busy
              ? t('helperProfile.messenger.guestOtpVerifying')
              : t('helperProfile.messenger.guestOtpSubmit')}
          </button>
          <button
            type="button"
            className="messenger-guest-gate__secondary"
            onClick={resendCode}
            disabled={busy || resendSeconds > 0} data-track-private
          >
            {resendSeconds > 0 ? t('signupUpgrade.resendWait', { seconds: resendSeconds }) : t('helperProfile.messenger.guestOtpResend')}
          </button>
          <button
            type="button"
            className="messenger-guest-gate__secondary"
            onClick={() => { clearGuestPendingChallenge(helperId, businessId); setStep('contact'); setSessionId(null); setCode(''); setAccessCode(''); setNotice(''); setError(''); }}
            disabled={busy} data-track-private
          >
            {t('helperProfile.messenger.guestOtpBack')}
          </button>
        </div>
      </form>
    );
  }

  return (
    <form className="messenger-guest-gate" onSubmit={startVerification} noValidate data-track-private>
      <p className="messenger-guest-gate__eyebrow">
        {t('helperProfile.messenger.guestEyebrow')}
      </p>
      <h3 className="messenger-guest-gate__title">
        {t('helperProfile.messenger.guestTitle', { name: displayName })}
      </h3>
      <p className="messenger-guest-gate__body">
        {t('helperProfile.messenger.guestBody', {
          name: displayName,
          entity: entityLabel,
        })}
      </p>

      <div className="messenger-guest-gate__fields">
        <label>
          <span className="messenger-guest-gate__label">
            {t('helperProfile.messenger.guestNameLabel')}
          </span>
          <input
            type="text"
            className="messenger-guest-gate__input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('helperProfile.messenger.guestNamePlaceholder')}
            autoComplete="name"
            autoFocus
            required
          />
        </label>
        <label>
          <span className="messenger-guest-gate__label">
            {t('helperProfile.messenger.guestEmailLabel')}
          </span>
          <input
            type="email"
            className="messenger-guest-gate__input"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onBlur={() => setTouched(true)}
            placeholder={t('helperProfile.messenger.guestEmailPlaceholder')}
            autoComplete="email"
            required
          />
        </label>
        {emailError ? (
          <p className="messenger-guest-gate__error" role="alert">{emailError}</p>
        ) : null}
        {error ? (
          <p className="messenger-guest-gate__error" role="alert">{error}</p>
        ) : null}
      </div>

      <div className="messenger-guest-gate__actions">
        <button
          type="submit"
          className="messenger-guest-gate__primary"
          disabled={!ready || busy} data-track-private
        >
          {busy
            ? t('helperProfile.messenger.guestVerifySending')
            : t('helperProfile.messenger.continueAsGuest')}
        </button>
        <Link to="/login" className="messenger-guest-gate__secondary">
          {t('helperProfile.messenger.signInInstead')}
        </Link>
      </div>
    </form>
  );
}
