import { useLayoutEffect, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ShieldCheck } from 'lucide-react';
import api from '../api/axios';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import { useAuth } from '../hooks/useAuth';
import PageShell from '../components/PageShell';
import SessionRecoveryPanel from '../components/SessionRecoveryPanel';

const CONFIRMATION = 'DELETE MY ACCOUNT';
const EMPTY = { requestId: '', confirmation: '', currentPassword: '', totpCode: '' };
const inputClass = 'w-full min-h-11 rounded-lg border border-gray-300 bg-white px-3 py-2 text-base text-gray-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-orange-600 dark:border-gray-700 dark:bg-gray-950 dark:text-white';
const isRequestId = (value) => /^[1-9][0-9]{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n;

function ProofForm({ actorId, epoch }) {
  const { t } = useTranslation();
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const mounted = useRef(false);
  const pending = useRef(false);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const current = () => mounted.current && !!actorId && isCurrentAuthEpoch(epoch);
  const update = (key, value) => {
    setForm((previous) => ({ ...previous, [key]: value }));
    setResult(null);
  };
  const ready = isRequestId(form.requestId) && form.confirmation === CONFIRMATION;

  const submit = async (event) => {
    event.preventDefault();
    if (pending.current || !ready || !current()) return;
    pending.current = true;
    setBusy(true);
    setResult(null);
    const submittedId = form.requestId;
    try {
      const response = await api.post('/legal/ccpa-requests/' + encodeURIComponent(submittedId) + '/verify-erasure', {
        confirmation: form.confirmation,
        currentPassword: form.currentPassword,
        totpCode: form.totpCode,
      });
      if (!current()) return;
      if (response.data?.success !== true || response.data?.verified !== true || String(response.data.requestId) !== submittedId) {
        setResult('failed');
      } else {
        setResult('verified');
        setForm(EMPTY);
      }
    } catch (error) {
      if (!current()) return;
      const code = error.response?.data?.code;
      if (['ccpa_subject_verification_required', 'not_found', 'forbidden', 'impersonation_blocked'].includes(code)) setResult('review');
      else if (typeof code === 'string' && code.startsWith('reauth_')) setResult('reauth');
      else setResult('failed');
    } finally {
      if (current()) {
        setForm((previous) => ({ ...previous, currentPassword: '', totpCode: '' }));
        setBusy(false);
      }
      pending.current = false;
    }
  };

  return (
    <section className="w-full max-w-xl rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-800 dark:bg-gray-900 sm:p-8">
      <ShieldCheck aria-hidden="true" className="mb-4 h-10 w-10 text-fg-orange" />
      <h1 className="text-xl font-bold text-gray-900 dark:text-white sm:text-2xl">{t('privacyErasureVerify.title')}</h1>
      <p className="mt-3 text-sm leading-relaxed text-gray-700 dark:text-gray-300">{t('privacyErasureVerify.intro')}</p>
      {result && (
        <p role={result === 'verified' ? 'status' : 'alert'} className={result === 'verified' ? 'mt-5 rounded-lg border border-green-500/50 p-3 text-fg-green' : 'mt-5 rounded-lg border border-red-500/50 p-3 text-fg-red'}>
          {t('privacyErasureVerify.' + result)}
        </p>
      )}
      {result !== 'verified' && (
        <form onSubmit={submit} data-track-private className="mt-6 space-y-4">
          <label className="block space-y-1">
            <span className="block text-sm font-semibold">{t('privacyErasureVerify.requestId')}</span>
            <input type="text" dir="ltr" inputMode="numeric" autoComplete="off" required maxLength={19} disabled={busy} className={inputClass} value={form.requestId} onChange={(event) => update('requestId', event.target.value.trim())} />
          </label>
          <label className="block space-y-1">
            <span className="block text-sm font-semibold">{t('settings.danger.currentPasswordLabel')}</span>
            <input type="password" dir="auto" autoComplete="current-password" disabled={busy} className={inputClass} value={form.currentPassword} onChange={(event) => update('currentPassword', event.target.value)} />
          </label>
          <label className="block space-y-1">
            <span className="block text-sm font-semibold">{t('settings.danger.totpCodeLabel')}</span>
            <input type="text" dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={10} disabled={busy} className={inputClass} value={form.totpCode} onChange={(event) => update('totpCode', event.target.value)} aria-describedby="erasure-verify-totp-hint" />
            <span id="erasure-verify-totp-hint" className="block text-xs text-gray-600 dark:text-gray-400">{t('settings.danger.totpCodeHint')}</span>
          </label>
          <label className="block space-y-1">
            <span className="block text-sm font-semibold">{t('privacyErasureVerify.confirm', { phrase: CONFIRMATION })}</span>
            <input dir="ltr" autoComplete="off" required maxLength={CONFIRMATION.length} disabled={busy} className={inputClass} value={form.confirmation} onChange={(event) => update('confirmation', event.target.value)} />
          </label>
          <button type="submit" disabled={busy || !ready} aria-busy={busy} className="min-h-11 w-full rounded-lg bg-[#C23E00] px-4 py-2 font-semibold text-white hover:bg-[#A83400] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600 disabled:opacity-50">
            {busy ? t('privacyErasureVerify.busy') : t('privacyErasureVerify.submit')}
          </button>
        </form>
      )}
      <Link to="/settings/privacy" className="mt-5 inline-flex min-h-11 items-center text-sm font-semibold text-orange-700 underline-offset-4 hover:underline dark:text-orange-300">{t('privacyDataDownload.backToPrivacy')}</Link>
    </section>
  );
}

export default function PrivacyErasureVerifyPage() {
  const { user, initialized, sessionRecovering, verificationUnavailable } = useAuth();
  const { t } = useTranslation();
  const epoch = currentAuthEpoch();
  const actorId = user?.id == null ? null : String(user.id);
  if (initialized && !user && !sessionRecovering && !verificationUnavailable) {
    return <Navigate to="/login?next=%2Fprivacy%2Fverify-erasure" replace />;
  }
  return (
    <PageShell>
      <div className="flex justify-center px-4 py-8 sm:py-12">
        {verificationUnavailable || sessionRecovering ? <SessionRecoveryPanel /> : !initialized || !actorId ? <p role="status">{t('common.loading')}</p> : <ProofForm key={JSON.stringify([actorId, epoch])} actorId={actorId} epoch={epoch} />}
      </div>
    </PageShell>
  );
}
