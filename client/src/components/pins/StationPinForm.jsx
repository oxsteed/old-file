import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import './PinSettings.css';

// Station PIN set/change form (D-2283), shared by the Your PINs
// surface on /verify and the inline remedy in the station confirm
// flow. The station PIN moves cash at a station; it is separate from
// the recovery PIN and neither satisfies the other job. Step-up
// (current password, plus authenticator code when enabled) is
// enforced by the server; a session alone can never set this PIN.
// Secrets are cleared on success, on error, and on unmount, and
// never enter URLs, storage, logs, or speech.

// Localized copy by server error code, never the server's English
// string. Shared with the recovery PIN form.
export function pinErrorMessage(t, err) {
  const code = err?.response?.data?.code;
  const status = err?.response?.status;
  if (status === 429) return t('oxsteedVerify.pinErrorRateLimited');
  switch (code) {
    case 'reauth_password_required': return t('oxsteedVerify.pinErrorPasswordRequired');
    case 'reauth_totp_required': return t('oxsteedVerify.pinErrorTotpRequired');
    case 'reauth_invalid': return t('oxsteedVerify.pinErrorReauthInvalid');
    case 'reauth_unavailable': return t('oxsteedVerify.pinErrorReauthUnavailable');
    case 'pin_invalid': return t('oxsteedVerify.pinErrorPinInvalid');
    case 'verify_pin_invalid': return t('oxsteedVerify.pinErrorPinInvalid');
    case 'verify_identity_missing': return t('oxsteedVerify.pinErrorIdentityMissing');
    default: return t('oxsteedVerify.error');
  }
}

export default function StationPinForm({ pinSet = false, onSaved }) {
  const { t } = useTranslation();
  const [form, setForm] = useState({
    pin: '', repeatPin: '', currentPassword: '', totpCode: '',
  });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const submitLock=useRef(false);

  const clearSecrets = () => setForm({
    pin: '', repeatPin: '', currentPassword: '', totpCode: '',
  });
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; clearSecrets(); };
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    if(submitLock.current||!mounted.current)return;
    setError(''); setNotice('');
    if (form.pin !== form.repeatPin) {
      clearSecrets();
      setError(t('oxsteedVerify.pinRepeatMismatch'));
      return;
    }
    const newPin = form.pin;
    submitLock.current=true;setBusy(true);
    try {
      // The repeat value is never sent to the server.
      await api.post('/credit-cashback/pin', {
        pin: newPin,
        currentPassword: form.currentPassword,
        totpCode: form.totpCode,
      });
      clearSecrets();
      if (mounted.current) setNotice(t('oxsteedVerify.stationPinSaved'));
      // The confirm flow uses the just-set PIN for its single retry,
      // then drops it. The settings surface ignores the value.
      if (mounted.current && onSaved) await onSaved(newPin);
    } catch (err) {
      clearSecrets();
      if (mounted.current) setError(pinErrorMessage(t, err));
    } finally {
      submitLock.current=false;
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <form className="pin-form" onSubmit={submit}>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <label>{t('oxsteedVerify.stationPinLabel')}
        <input type="password" inputMode="numeric" autoComplete="off" maxLength={8}
          required value={form.pin}
          onChange={(e) => setForm({ ...form, pin: e.target.value.replace(/\D/g, '') })} />
      </label>
      <label>{t('oxsteedVerify.stationPinRepeatLabel')}
        <input type="password" inputMode="numeric" autoComplete="off" maxLength={8}
          required value={form.repeatPin}
          onChange={(e) => setForm({ ...form, repeatPin: e.target.value.replace(/\D/g, '') })} />
      </label>
      <label>{t('oxsteedVerify.currentPassword')}
        <input type="password" autoComplete="current-password" required
          value={form.currentPassword}
          onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} />
      </label>
      <label>{t('oxsteedVerify.totpCode')}
        <input inputMode="numeric" autoComplete="one-time-code"
          value={form.totpCode}
          onChange={(e) => setForm({ ...form, totpCode: e.target.value })} />
      </label>
      <button type="submit" disabled={busy}>
        {pinSet ? t('oxsteedVerify.changeStationPin') : t('oxsteedVerify.setStationPin')}
      </button>
    </form>
  );
}
