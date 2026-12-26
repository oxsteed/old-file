import React, { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Sparkles, KeyRound, CheckCircle2 } from 'lucide-react';
import PageShell from '../components/PageShell';
import PageLoadingState from '../components/PageLoadingState';
import { useAuth } from '../hooks/useAuth';
import { useFeatureAccess } from '../components/featureAccess/FeatureAccessContext';
import { fetchSectorStatus, redeemSectorInvite } from '../api/accessControl';
import { normalizeSectorCode } from '../utils/featureAccess';

// Early-access page for a whole sector (or the generic "enter your invite
// code" page when no sector is given). Plain wording only: it never says why
// a sector is invitation-only, and there is no request form; people get in
// with the code they were sent.
export default function SectorEarlyAccessPage({ sectorKey: keyProp, embedded = false }) {
  const params = useParams();
  const sectorKey = keyProp || params.sectorKey || null;
  const { t } = useTranslation();
  const { pathname, search } = useLocation();
  const { user } = useAuth();
  const access = useFeatureAccess();
  const [status, setStatus] = useState(sectorKey ? null : { generic: true });
  const [code, setCode] = useState(() => normalizeSectorCode(new URLSearchParams(search).get('code') || ''));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const load = useCallback(async () => {
    if (!sectorKey) return;
    try {
      setStatus(await fetchSectorStatus(sectorKey));
    } catch (err) {
      setStatus(err?.response?.status === 404 ? { missing: true } : { error: true });
    }
  }, [sectorKey]);
  useEffect(() => { load(); }, [load, user?.id, access?.previewAs]);

  const name = sectorKey ? t(`accessControl.sectors.${sectorKey}`, { defaultValue: t('accessControl.early.genericName') }) : null;
  const here = embedded ? `${pathname}${search}` : (sectorKey ? `/early-access/sector/${sectorKey}` : '/early-access/sectors');
  const signInHref = `/login?next=${encodeURIComponent(here)}`;

  async function redeem(event) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      await redeemSectorInvite(code);
      setMessage({ tone: 'ok', text: t('accessControl.early.redeemed') });
      await access?.refresh?.();
      await load();
      if (!sectorKey) setStatus({ generic: true, redeemed: true });
    } catch {
      setMessage({ tone: 'error', text: t('accessControl.early.invalidCode') });
    } finally {
      setBusy(false);
    }
  }

  if (!status) return <PageShell><PageLoadingState /></PageShell>;
  if (status.missing) return <Navigate to="/" replace />;
  if ((status.allowed || status.redeemed) && !embedded) {
    return (
      <PageShell>
        <section className="mx-auto max-w-xl px-4 py-16 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-green-600 dark:text-green-400" aria-hidden="true" />
          <h1 className="mt-4 text-2xl font-bold text-gray-900 dark:text-white">{name ? t('accessControl.early.youreIn', { name }) : t('accessControl.early.sectorYoureIn')}</h1>
          <Link to="/" className="mt-6 inline-block rounded-lg bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover">
            {t('accessControl.early.continue')}
          </Link>
        </section>
      </PageShell>
    );
  }
  if (status.allowed && embedded) return <PageShell><PageLoadingState /></PageShell>;

  const field = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none focus:ring-2 focus:ring-line-orange-500/65 dark:border-gray-700 dark:bg-gray-900 dark:text-white';

  return (
    <PageShell>
      <section className="mx-auto max-w-xl px-4 py-12 sm:py-16" data-testid="sector-early-access-page">
        <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-800 dark:bg-[#111318] sm:p-10">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-orange-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-orange-700 dark:text-orange-300">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            {t('accessControl.early.badge')}
          </span>
          <h1 className="mt-4 text-3xl font-bold text-gray-900 dark:text-white">{name || t('accessControl.early.sectorCodeTitle')}</h1>
          <p className="mt-3 text-base text-fg-gray dark:text-gray-300">{name ? t('accessControl.early.sectorLead', { name }) : t('accessControl.early.sectorCodeLead')}</p>

          <form onSubmit={redeem} className="mt-8 rounded-xl border border-gray-200 p-5 dark:border-gray-800">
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
                <label className="mt-3 block text-xs font-medium text-gray-700 dark:text-gray-300" htmlFor="sector-code">{t('accessControl.early.codeLabel')}</label>
                <input
                  id="sector-code"
                  dir="ltr"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(e) => setCode(normalizeSectorCode(e.target.value))}
                  placeholder="XXXX-XXXX-XXXX"
                  className={`mt-1 font-mono tracking-widest ${field}`}
                />
                <button type="submit" disabled={busy || code.replace(/-/g, '').length < 12} className="mt-3 rounded-lg bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover disabled:opacity-85">
                  {t('accessControl.early.codeCta')}
                </button>
              </>
            )}
          </form>
          {message ? (
            <p role="alert" className={`mt-6 rounded-lg p-3 text-sm ${message.tone === 'ok' ? 'bg-green-500/10 text-green-800 dark:text-green-300' : 'bg-red-500/10 text-red-700 dark:text-red-300'}`}>{message.text}</p>
          ) : null}
          <p className="mt-8 text-xs text-fg-gray-muted">{t('accessControl.early.footnote')}</p>
        </div>
      </section>
    </PageShell>
  );
}
