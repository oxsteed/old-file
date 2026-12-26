import { useState, useRef, useLayoutEffect, type FormEvent } from 'react';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import LegalPageLayout from '../components/LegalPageLayout';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useAuth';
import api from '../api/axios';
import { useCookieConsentContext } from '../context/CookieConsentContext';

function DoNotSellForm() {
  const { user, loading } = useAuth();
  return <OptOutRequestForm key={JSON.stringify([user?.id ?? null, currentAuthEpoch()])} user={user} authLoading={Boolean(loading)} />;
}
function OptOutRequestForm({ user, authLoading }: { user: { id?: string | number; email?: string } | null; authLoading: boolean }) {
  const { t } = useTranslation();
  const { preferences, savePreferences, policyReady } = useCookieConsentContext();
  const [email, setEmail] = useState(user?.email || '');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');
  const [browserApplied, setBrowserApplied] = useState(false);
  const [accountApplied, setAccountApplied] = useState(false);
  const lock = useRef(false), mounted = useRef(true);
  const epoch = useRef(currentAuthEpoch()).current;
  const current = () => mounted.current && isCurrentAuthEpoch(epoch);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (lock.current || !current() || authLoading || policyReady === false) return;
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError(t('doNotSellPage.errorRequired'));
      return;
    }
    lock.current = true;
    setSubmitting(true);
    setError('');
    // Apply the browser opt-out immediately even if the request service fails.
    try {
      savePreferences({ ...preferences, marketing: false });
      setBrowserApplied(true);
      if (user) {
        const { data: config } = await api.get('/activity/config');
        if (!current()) return;
        if (config.sale_share_control) {
          await api.post('/consent/tracking', { purpose:'sale_share_optout', granted:true,
            source:'do_not_sell_page', consent_text_version:config.policy_version });
          if (!current()) return;
          setAccountApplied(true);
        }
        window.dispatchEvent(new Event('growth-consent-changed'));
      }
      if (!current()) return;
      await api.post('/legal/ccpa-requests', {
        requestType: 'opt_out',
        email: trimmedEmail,
        requestNotes: notes.trim() || undefined,
      });
      if (current()) setSuccess(true);
    } catch {
      if (current()) setError(t('doNotSellPage.errorFailed'));
    } finally {
      lock.current = false;
      if (current()) setSubmitting(false);
    }
  };

  if (success) {
    return (
      <div className="legal-reading__request-success" role="status">
        <h3 className="legal-reading__request-heading">
          {t('doNotSellPage.successTitle')}
        </h3>
        <p>{t('doNotSellPage.successMessage')}</p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="legal-reading__request" aria-busy={submitting} data-track="ui.2b5995935a.1">
      <div>
        <label htmlFor="dns-email" className="block text-sm font-semibold mb-1">
          {t('doNotSellPage.emailLabel')}
        </label>
        <input
          id="dns-email"
          type="email"
          required
          maxLength={254}
          disabled={submitting}
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={t('doNotSellPage.emailPlaceholder')}
          className="legal-reading__input"
        />
      </div>
      <div>
        <label htmlFor="dns-notes" className="block text-sm font-semibold mb-1">
          {t('doNotSellPage.notesLabel')}
        </label>
        <textarea
          id="dns-notes"
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={t('doNotSellPage.notesPlaceholder')}
          maxLength={1000}
          disabled={submitting}
          className="legal-reading__input"
        />
      </div>
      {(authLoading || policyReady === false) && <p role="status">{t('common.loading')}</p>}
      {error && <div className="legal-reading__request-error" role="alert">
        <p>{error}</p>
        {browserApplied && <p>{t('doNotSellPage.localOptOutApplied')}</p>}
        {accountApplied && <p>{t('doNotSellPage.accountOptOutApplied')}</p>}
      </div>}
      <button
        type="submit"
        disabled={submitting || authLoading || policyReady === false}
        className="legal-reading__primary" data-track="ui.2b5995935a.2"
      >
        {submitting ? t('doNotSellPage.submittingButton') : t('doNotSellPage.submitButton')}
      </button>
    </form>
  );
}

export default function DoNotSell({ embedded = false }: { embedded?: boolean }) {
  const { t } = useTranslation();
  const { openSettings } = useCookieConsentContext();

  return (
    <LegalPageLayout
      title={t('doNotSellPage.title')}
      description={t('doNotSellPage.doesNotSellText1')}
      effectiveDate="2026-10-13"
      embedded={embedded}
      sections={[{ id: 'donotsell-1', label: t('doNotSellPage.doesNotSellYourDataTitle') }, { id: 'donotsell-2', label: t('doNotSellPage.rightsTitle') }, { id: 'donotsell-3', label: t('doNotSellPage.otherStateLawsTitle') }, { id: 'donotsell-4', label: t('doNotSellPage.formTitle') }, { id: 'donotsell-5', label: t('doNotSellPage.contactTitle') }]}
    >
      <section id="donotsell-1" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('doNotSellPage.doesNotSellYourDataTitle')}
        </h2>
        <p className="mb-3">
          {t('doNotSellPage.doesNotSellText1')}
        </p>
        <p className="mb-3">
          {t('doNotSellPage.doesNotSellText2')}
        </p>
        <button type="button" className="legal-reading__secondary" onClick={openSettings} data-track="ui.2b5995935a.3">{t('footer.manageCookies')}</button>
      </section>

      <section id="donotsell-2" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('doNotSellPage.rightsTitle')}
        </h2>
        <p className="mb-3">
          {t('doNotSellPage.rightsIntro')}
        </p>
        <ul className="list-disc ms-5 space-y-2 mb-3">
          <li>{t('doNotSellPage.rightsItem1')}</li>
          <li>{t('doNotSellPage.rightsItem2')}</li>
          <li>{t('doNotSellPage.rightsItem3')}</li>
          <li>{t('doNotSellPage.rightsItem4')}</li>
        </ul>
      </section>

      <section id="donotsell-3" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('doNotSellPage.otherStateLawsTitle')}
        </h2>
        <p className="mb-3">
          {t('doNotSellPage.otherStateLawsText')}
        </p>
      </section>

      <section id="donotsell-4" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('doNotSellPage.formTitle')}
        </h2>
        <p className="mb-3">
          {t('doNotSellPage.formIntro')}
        </p>
        <DoNotSellForm />
      </section>

      <section id="donotsell-5" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('doNotSellPage.contactTitle')}
        </h2>
        <p className="mb-3">
          {t('doNotSellPage.contactIntro')}
        </p>
        <p className="mb-3">
          <strong>{t('doNotSellPage.contactEmailLabel')}</strong> <a href="mailto:privacy@oxsteed.com" data-track-private>privacy@oxsteed.com</a><br />
          <strong>{t('doNotSellPage.contactMailLabel')}</strong> OxSteed LLC, Springfield, OH 45503
        </p>
      </section>
    </LegalPageLayout>
  );
}
