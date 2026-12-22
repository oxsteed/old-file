import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { subscribeNewsletter } from '../api/newsletter';
import './NewsletterSignup.css';

// Footer newsletter signup. Owns its state: idle -> submitting -> success
// (form replaced by the confirmation) or error (inline message, form kept
// so the visitor can retry). The server endpoint lands separately; this
// codes against the POST /api/newsletter/subscribe contract in
// api/newsletter.js.
export default function NewsletterSignup() {
  const { t, i18n } = useTranslation();
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState('idle'); // idle | submitting | success | error
  const [errorMessage, setErrorMessage] = useState('');

  async function handleSubmit(event) {
    event.preventDefault();
    const address = email.trim();
    if (!address || status === 'submitting') return;
    setStatus('submitting');
    setErrorMessage('');
    try {
      const locale = String(i18n?.language || 'en').split(/[-_]/)[0] || 'en';
      await subscribeNewsletter(address, { locale, source: 'footer' });
      setStatus('success');
    } catch (error) {
      const serverMessage = error?.response?.data?.error;
      setErrorMessage(
        typeof serverMessage === 'string' && serverMessage.trim()
          ? serverMessage.trim()
          : t('newsletter.errorGeneric'),
      );
      setStatus('error');
    }
  }

  if (status === 'success') {
    return (
      <div className="newsletter-signup">
        <h2 className="newsletter-signup__heading">{t('newsletter.title')}</h2>
        <p className="newsletter-signup__success" role="status">{t('newsletter.success')}</p>
      </div>
    );
  }

  return (
    <div className="newsletter-signup">
      <h2 className="newsletter-signup__heading">{t('newsletter.title')}</h2>
      <p className="newsletter-signup__description">{t('newsletter.description')}</p>
      <form className="newsletter-signup__form" onSubmit={handleSubmit} data-track="ui.b4e4d19af0.1">
        <label className="newsletter-signup__label" htmlFor="newsletter-signup-email">
          {t('newsletter.emailLabel')}
        </label>
        <input
          id="newsletter-signup-email"
          className="newsletter-signup__input"
          type="email"
          required
          autoComplete="email"
          placeholder={t('newsletter.emailPlaceholder')}
          aria-label={t('newsletter.emailLabel')}
          value={email}
          onChange={(event) => { setEmail(event.target.value); setErrorMessage(''); }}
          disabled={status === 'submitting'}
        />
        <button
          type="submit"
          className="newsletter-signup__button"
          disabled={status === 'submitting'}
          data-track="ui.618acf1427.15"
        >
          {status === 'submitting' ? t('newsletter.subscribing') : t('newsletter.subscribe')}
        </button>
      </form>
      {status === 'error' && errorMessage && (
        <p className="newsletter-signup__error" role="alert">{errorMessage}</p>
      )}
      <p className="newsletter-signup__fineprint">
        {t('newsletter.noSpam')}{' '}
        <Link to="/privacy" className="newsletter-signup__privacy-link">{t('newsletter.privacyLink')}</Link>
      </p>
    </div>
  );
}
