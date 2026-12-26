import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import { safeCreditErrorMessage } from '../../lib/creditErrors';
import '../../styles/FoodExperience.css';
import '../../styles/FoodFinanceExperience.css';
import './AuditFinanceExperience.css';

// Group 14 Slice 5i (741, D-784): the invited accountant accepts an
// audit invitation. The page is public like /investor/invite: the
// verify step needs no account (id + email + code is the secret), and
// the accept step needs a signed-in account that owns the invited
// email. Accepting mints the time-limited share grant, so the request
// then appears in the accountant's audit-request list.
export default function AcceptAuditInvitationPage() {
  const { t, i18n } = useTranslation('credit');
  const text = (key, options = {}) => t(`statements.auditRequests.${key}`, options);
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [verified, setVerified] = useState(null);
  const [step, setStep] = useState('verify');
  const [message, setMessage] = useState('');
  const [messageError, setMessageError] = useState(false);
  const [signInRequired, setSignInRequired] = useState(false);
  const [busy, setBusy] = useState(false);

  const formatDate = (value) => {
    if (!value) return '';
    try {
      return new Intl.DateTimeFormat(i18n.language || 'en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
    } catch {
      return String(value);
    }
  };

  async function verify(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage('');
    setMessageError(false);
    setSignInRequired(false);
    try {
      const { data } = await api.post('/audit-requests/invitations/verify', {
        invitationId: params.get('id') || undefined,
        email: email.trim(),
        code: code.trim(),
      });
      setVerified(data);
      setStep('accept');
      setMessage(text('inviteAcceptVerifiedNotice'));
    } catch (error) {
      setMessageError(true);
      setMessage(safeCreditErrorMessage(error, text('loadError')));
    } finally {
      setBusy(false);
    }
  }

  async function accept(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage('');
    setMessageError(false);
    setSignInRequired(false);
    try {
      await api.post('/audit-requests/invitations/accept', {
        invitationId: verified?.invitationId || params.get('id') || undefined,
        email: email.trim(),
        code: code.trim(),
      });
      setStep('done');
      setCode('');
      setMessage(text('inviteAcceptAcceptedNotice'));
    } catch (error) {
      if (error?.response?.status === 401) setSignInRequired(true);
      setMessageError(true);
      setMessage(safeCreditErrorMessage(error, text('loadError')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="food-experience food-experience--finance food-audit-experience food-audit-invite mx-auto w-full max-w-lg px-4 py-10" dir={i18n.dir()}>
      <section className="food-finance-panel" aria-labelledby="audit-invite-title">
      <p className="audit-finance-kicker text-xs font-semibold uppercase tracking-widest">{text('eyebrow')}</p>
      <h1 id="audit-invite-title" className="food-finance-heading mt-2">{text('inviteAcceptTitle')}</h1>
      <p className="food-finance-muted mt-2">{text('inviteAcceptDescription')}</p>
      {step === 'verify' && <form onSubmit={verify} className="audit-finance-form mt-6 space-y-4" data-track-private>
        <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">{text('inviteAcceptEmailLabel')}
          <input className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-900" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
        </label>
        <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">{text('inviteAcceptCodeLabel')}
          <input className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-900" inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(event) => setCode(event.target.value)} />
        </label>
        <button type="submit" className="food-button food-button--primary w-full" disabled={busy}>{busy ? text('loading') : text('inviteAcceptVerify')}</button>
      </form>}
      {step === 'accept' && <form onSubmit={accept} className="audit-finance-form mt-6 space-y-4" data-track-private>
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
          {text('invitationExpiresAt', { date: formatDate(verified?.expiresAt) })}
        </p>
        <p className="text-sm text-fg-gray dark:text-gray-400">{text('inviteAcceptSignInPrompt')}</p>
        <button type="submit" className="food-button food-button--primary w-full" disabled={busy}>{busy ? text('loading') : text('inviteAcceptAccept')}</button>
      </form>}
      {step === 'done' && <div className="mt-6 space-y-3">
        <p className="text-sm text-fg-gray dark:text-gray-400">{text('inviteAcceptAcceptedNotice')}</p>
        <Link className="food-button food-button--primary" to="/statements/audit-requests">{text('inviteAcceptViewRequests')}</Link>
      </div>}
      {message && <p role={messageError ? 'alert' : 'status'} className={`audit-finance-message ${messageError ? 'audit-finance-message-error' : ''}`}>{message}</p>}
      {signInRequired && <Link className="food-button food-button--secondary mt-3" to="/login">{text('inviteAcceptSignInPrompt')}</Link>}
      </section>
    </main>
  );
}
