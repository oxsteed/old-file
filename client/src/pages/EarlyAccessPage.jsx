import React, { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Sparkles, KeyRound, Send, CheckCircle2 } from 'lucide-react';
import PageShell from '../components/PageShell';
import PageLoadingState from '../components/PageLoadingState';
import { useAuth } from '../hooks/useAuth';
import { useFeatureAccess } from '../components/featureAccess/FeatureAccessContext';
import { fetchFeatureStatus, redeemFeatureInvite, requestFeatureInvite } from '../api/accessControl';
import { normalizeInviteCode } from '../utils/featureAccess';

// Plain early-access / private-invite page. It never says why a feature is
// invitation-only: invited people get the normal product, others can ask for
// an invite or enter the code they received.
export default function EarlyAccessPage({ featureKey: keyProp, embedded = false }) {
  const params = useParams();
  const featureKey = keyProp || params.featureKey;
  const { t } = useTranslation();
  const { pathname, search } = useLocation();
  const { user } = useAuth();
  const access = useFeatureAccess();
  const [status, setStatus] = useState(null);
  const [code, setCode] = useState(() => normalizeInviteCode(new URLSearchParams(search).get('code') || ''));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(null);
  const [message, setMessage] = useState(null);

  const load = useCallback(async () => {
    try {
      setStatus(await fetchFeatureStatus(featureKey));
    } catch (err) {
      setStatus(err?.response?.status === 404 ? { missing: true } : { error: true });
    }
  }, [featureKey]);

  useEffect(() => { load(); }, [load, user?.id, access?.previewAs]);

  const name = t(`accessControl.features.${featureKey}`, { defaultValue: t('accessControl.early.genericName') });
  const here = embedded ? `${pathname}${search}` : `/early-access/${featureKey}`;
  const signInHref = `/login?next=${encodeURIComponent(here)}`;

  async function redeem(event) {
    event.preventDefault();
    setBusy('redeem');
    setMessage(null);
    try {
      await redeemFeatureInvite(featureKey, code);
      setMessage({ tone: 'ok', text: t('accessControl.early.redeemed') });
      await access?.refresh?.();
      await load();
    } catch {
      setMessage({ tone: 'error', text: t('accessControl.early.invalidCode') });
    } finally {
      setBusy(null);
    }
  }

  async function ask() {
    setBusy('request');
    setMessage(null);
    try {
      await requestFeatureInvite(featureKey, note);
      await load();
    } catch {
      setMessage({ tone: 'error', text: t('accessControl.early.requestFailed') });
    } finally {
      setBusy(null);
    }
  }

  if (!status) return <PageShell><PageLoadingState /></PageShell>;
  if (status.missing) return <Navigate to="/" replace />;
  if (status.allowed && !embedded) {
    return (
      <PageShell>
        <section className="mx-auto max-w-xl px-4 py-16 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-green-600 dark:text-green-400" aria-hidden="true" />
          <h1 className="mt-4 text-2xl font-bold text-gray-900 dark:text-white">{t('accessControl.early.youreIn', { name })}</h1>
          <Link to="/" className="mt-6 inline-block rounded-lg bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover">
            {t('accessControl.early.continue')}
          </Link>
        </section>
      </PageShell>
    );
  }
  if (status.allowed && embedded) {
    // Access just granted on a gated route: the gate re-renders the product.
    return <PageShell><PageLoadingState /></PageShell>;
  }

  const pending = status.request?.status === 'pending';
  const denied = status.request?.status === 'denied';
  const field = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none focus:ring-2 focus:ring-line-orange-500/65 dark:border-gray-700 dark:bg-gray-900 dark:text-white';

  return (
    <PageShell>
      <section className="mx-auto max-w-2xl px-4 py-12 sm:py-16" data-testid="early-access-page">
        <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-800 dark:bg-[#111318] sm:p-10">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-orange-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-orange-700 dark:text-orange-300">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            {t('accessControl.early.badge')}
          </span>
          <h1 className="mt-4 text-3xl font-bold text-gray-900 dark:text-white">{name}</h1>
          <p className="mt-3 text-base text-fg-gray dark:text-gray-300">{t('accessControl.early.lead', { name })}</p>

          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-gray-200 p-5 dark:border-gray-800">
              <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900 dark:text-white">
                <Send className="h-4 w-4 text-orange-600 dark:text-orange-400" aria-hidden="true" />
                {t('accessControl.early.requestTitle')}
              </h2>
              {!user ? (
                <>
                  <p className="mt-2 text-sm text-fg-gray dark:text-gray-400">{t('accessControl.early.requestSignedOut')}</p>
                  <Link to={signInHref} className="mt-4 inline-block rounded-lg bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover">
                    {t('accessControl.early.signIn')}
                  </Link>
                </>
              ) : pending ? (
                <p className="mt-2 rounded-lg bg-green-500/10 p-3 text-sm text-green-800 dark:text-green-300" role="status">{t('accessControl.early.requestPending')}</p>
              ) : (
                <>
                  <p className="mt-2 text-sm text-fg-gray dark:text-gray-400">
                    {denied ? t('accessControl.early.requestDenied') : t('accessControl.early.requestBody')}
                  </p>
                  <label className="mt-3 block text-xs font-medium text-gray-700 dark:text-gray-300" htmlFor="early-access-note">
                    {t('accessControl.early.noteLabel')}
                  </label>
                  <textarea id="early-access-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={`mt-1 ${field}`} />
                  <button type="button" onClick={ask} disabled={busy === 'request'} className="mt-3 rounded-lg bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover disabled:opacity-85">
                    {t('accessControl.early.requestCta')}
                  </button>
                </>
              )}
            </div>

            <form onSubmit={redeem} className="rounded-xl border border-gray-200 p-5 dark:border-gray-800">
              <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900 dark:text-white">
                <KeyRound className="h-4 w-4 text-orange-600 dark:text-orange-400" aria-hidden="true" />
                {t('accessControl.early.codeTitle')}
              </h2>
              <p className="mt-2 text-sm text-fg-gray dark:text-gray-400">{t('accessControl.early.codeBody')}</p>
              {!user ? (
                <Link to={signInHref} className="mt-4 inline-block rounded-lg border border-orange-600 px-4 py-2 text-sm font-semibold text-orange-700 hover:bg-orange-500/10 dark:text-orange-300">
                  {t('accessControl.early.signInToRedeem')}
                </Link>
              ) : (
                <>
                  <label className="mt-3 block text-xs font-medium text-gray-700 dark:text-gray-300" htmlFor="early-access-code">
                    {t('accessControl.early.codeLabel')}
                  </label>
                  <input
                    id="early-access-code"
                    dir="ltr"
                    autoComplete="one-time-code"
                    value={code}
                    onChange={(e) => setCode(normalizeInviteCode(e.target.value))}
                    placeholder="XXXXX-XXXXX"
                    className={`mt-1 font-mono tracking-widest ${field}`}
                  />
                  <button type="submit" disabled={busy === 'redeem' || code.replace('-', '').length < 10} className="mt-3 rounded-lg border border-orange-600 px-4 py-2 text-sm font-semibold text-orange-700 hover:bg-orange-500/10 disabled:opacity-85 dark:text-orange-300">
                    {t('accessControl.early.codeCta')}
                  </button>
                </>
              )}
            </form>
          </div>

          {message ? (
            <p role="alert" className={`mt-6 rounded-lg p-3 text-sm ${message.tone === 'ok' ? 'bg-green-500/10 text-green-800 dark:text-green-300' : 'bg-red-500/10 text-red-700 dark:text-red-300'}`}>
              {message.text}
            </p>
          ) : null}
          <p className="mt-8 text-xs text-fg-gray-muted">{t('accessControl.early.footnote')}</p>
        </div>
      </section>
    </PageShell>
  );
}
