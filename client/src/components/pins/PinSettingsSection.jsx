import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import StationPinForm, { pinErrorMessage } from './StationPinForm';
import './PinSettings.css';

// Your PINs (D-2283): one settings surface for both PINs on /verify.
// The station PIN moves cash at a station. The recovery PIN helps
// restore the account with face plus PIN. They stay separate, with
// no sync and no cross-fallback, and both sit behind step-up. The
// station card renders for every signed-in user, with or without a
// Verify identity; the recovery form renders only when an identity
// exists, so no form is shown whose submit is guaranteed to fail.
// Status is honest and current, never optimistic.

function RecoveryPinForm({ recoveryPinSet, onSaved }) {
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
    submitLock.current=true;setBusy(true);
    try {
      // The repeat value is never sent to the server.
      await api.post('/verify/recovery-pin', {
        pin: form.pin,
        currentPassword: form.currentPassword,
        totpCode: form.totpCode,
      });
      clearSecrets();
      if (mounted.current) setNotice(t('oxsteedVerify.recoveryPinSaved'));
      if (mounted.current && onSaved) await onSaved();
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
      <label>{t('oxsteedVerify.recoveryPinNewLabel')}
        <input type="password" inputMode="numeric" autoComplete="off" maxLength={8}
          required value={form.pin}
          onChange={(e) => setForm({ ...form, pin: e.target.value.replace(/\D/g, '') })} />
      </label>
      <label>{t('oxsteedVerify.recoveryPinRepeatLabel')}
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
        {recoveryPinSet ? t('oxsteedVerify.changeRecoveryPin') : t('oxsteedVerify.setPin')}
      </button>
    </form>
  );
}

export default function PinSettingsSection({
  identity = null, identityKnown = false, identityError = false, onReload, onAnnounce,
}) {
  const { t } = useTranslation();
  // null: not checked yet. 'unknown': check failed, say so honestly.
  const [stationStatus, setStationStatus] = useState(null);
  const readGeneration=useRef(0);

  const loadStationStatus = useCallback(async () => {
    const seq=++readGeneration.current;
    setStationStatus(null);
    try {
      const res = await api.get('/credit-cashback/pin');
      if(typeof res.data?.pinSet!=='boolean'||typeof res.data?.pinLocked!=='boolean')throw Error('Unrecognized PIN status');
      if(seq===readGeneration.current)setStationStatus({pinSet:res.data.pinSet,pinLocked:res.data.pinLocked});
    } catch { if(seq===readGeneration.current)setStationStatus('unknown'); }
  }, []);
  useEffect(() => { loadStationStatus();return ()=>{readGeneration.current++;}; }, [loadStationStatus]);

  const stationStatusText = () => {
    if (stationStatus === null) return t('oxsteedVerify.loading');
    if (stationStatus === 'unknown') return t('oxsteedVerify.stationPinUnknownStatus');
    if (stationStatus.pinLocked) return t('oxsteedVerify.stationPinLockedStatus');
    return stationStatus.pinSet
      ? t('oxsteedVerify.stationPinSetStatus')
      : t('oxsteedVerify.stationPinNotSetStatus');
  };

  return (
    <section className="pin-settings" aria-label={t('oxsteedVerify.pinsTitle')}>
      <h2>{t('oxsteedVerify.pinsTitle')}</h2>
      <p>{t('oxsteedVerify.pinsIntro')}</p>
      <div className="pin-cards">
        <div className="pin-card">
          <h3>{t('oxsteedVerify.stationPinTitle')}</h3>
          <p>{t('oxsteedVerify.stationPinBody')}</p>
          <p className="pin-status" role="status">{stationStatusText()}</p>
          {stationStatus==='unknown'&&<button type="button" onClick={loadStationStatus}>{t('common.retry')}</button>}
          {stationStatus&&stationStatus!=='unknown'&&<StationPinForm
            pinSet={Boolean(stationStatus && stationStatus !== 'unknown' && stationStatus.pinSet)}
            onSaved={async () => {
              if (onAnnounce) onAnnounce(t('oxsteedVerify.stationPinSaved'));
              await loadStationStatus();
            }}
          />}
        </div>
        <div className="pin-card">
          <h3>{t('oxsteedVerify.pinTitle')}</h3>
          <p>{t('oxsteedVerify.pinBody')}</p>
          {!identityKnown && <p className="pin-status" role={identityError?'alert':'status'}>{t(identityError?'oxsteedVerify.error':'oxsteedVerify.loading')}</p>}
          {identityKnown && !identity && (
            <p className="pin-status" role="status">{t('oxsteedVerify.recoveryPinNeedsVerify')}</p>
          )}
          {identityKnown && identity && (
            <>
              <p className="pin-status" role="status">
                {identity.recoveryPinSet
                  ? t('oxsteedVerify.recoveryPinSetStatus')
                  : t('oxsteedVerify.recoveryPinNotSetStatus')}
              </p>
              <RecoveryPinForm
                recoveryPinSet={Boolean(identity.recoveryPinSet)}
                onSaved={async () => {
                  if (onAnnounce) onAnnounce(t('oxsteedVerify.recoveryPinSaved'));
                  if (onReload) await onReload();
                }}
              />
            </>
          )}
        </div>
      </div>
    </section>
  );
}
