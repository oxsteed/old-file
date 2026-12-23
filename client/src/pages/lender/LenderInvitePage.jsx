import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import PageShell from '../../components/PageShell';

const inputClass = 'w-full rounded-lg border border-line-gray-700 bg-surf-gray-950 px-3 py-2 text-sm text-fg-white';

export default function LenderInvitePage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [proof, setProof] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [account, setAccount] = useState({
    firstName: '',
    lastName: '',
    password: '',
    ageConfirmed: false,
    termsAccepted: false,
    lenderAgreementAccepted: false,
  });
  const [step, setStep] = useState('invite');
  const [message, setMessage] = useState('');
  const [signInRequired, setSignInRequired] = useState(false);
  const [busy, setBusy] = useState(false);

  async function verify(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage('');
    setSignInRequired(false);
    try {
      const { data } = await api.post('/lender-invitations/verify', {
        id: params.get('id') || undefined,
        email: email.trim(),
        inviteCode: inviteCode.trim(),
      });
      setProof(data.proof);
      setStep('email');
    } catch (error) {
      setMessage(error?.response?.data?.error || t('lender.invite.errors.verify'));
    } finally {
      setBusy(false);
    }
  }

  async function complete(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage('');
    setSignInRequired(false);
    try {
      await api.post('/lender-invitations/accept', {
        email: email.trim(),
        proof,
        verificationCode: verificationCode.trim(),
        ...account,
      });
      setStep('done');
    } catch (error) {
      setSignInRequired(error?.response?.data?.code === 'sign_in_required');
      setMessage(error?.response?.data?.error || t('lender.invite.errors.verify'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageShell>
      <div className="mx-auto w-full max-w-lg rounded-2xl border border-line-gray-800 bg-surf-gray-900 p-6 text-fg-white shadow-2xl">
        <p className="text-xs uppercase tracking-widest text-fg-orange-muted">{t('lender.invite.eyebrow')}</p>
        <h1 className="mt-2 text-2xl font-bold">{t('lender.invite.title')}</h1>
        {step === 'invite' && (
          <form onSubmit={verify} className="mt-6 space-y-4">
            <p className="text-sm text-fg-gray-muted">{t('lender.invite.inviteStepIntro')}</p>
            <label className="block text-sm text-fg-gray" htmlFor="lender-invite-email">
              {t('lender.invite.emailLabel')}
              <input id="lender-invite-email" className={`${inputClass} mt-1`} type="email" required autoComplete="email" placeholder={t('lender.invite.emailPlaceholder')} value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label className="block text-sm text-fg-gray" htmlFor="lender-invite-code">
              {t('lender.invite.codeLabel')}
              <input id="lender-invite-code" className={`${inputClass} mt-1`} inputMode="numeric" required placeholder={t('lender.invite.codePlaceholder')} value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} />
            </label>
            <button className="w-full rounded-lg bg-orange-500 px-4 py-2 font-semibold text-gray-950" disabled={busy}>
              {busy ? t('lender.invite.checking') : t('lender.invite.continue')}
            </button>
          </form>
        )}
        {step === 'email' && (
          <form onSubmit={complete} className="mt-6 space-y-4">
            <p className="text-sm text-fg-gray-muted">{t('lender.invite.verifyStepIntro', { email })}</p>
            <label className="block text-sm text-fg-gray" htmlFor="lender-invite-otp">
              {t('lender.invite.verificationLabel')}
              <input id="lender-invite-otp" className={`${inputClass} mt-1`} inputMode="numeric" required placeholder={t('lender.invite.verificationPlaceholder')} value={verificationCode} onChange={(e) => setVerificationCode(e.target.value)} />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm text-fg-gray" htmlFor="lender-invite-first">
                {t('lender.invite.firstName')}
                <input id="lender-invite-first" className={`${inputClass} mt-1`} required autoComplete="given-name" value={account.firstName} onChange={(e) => setAccount({ ...account, firstName: e.target.value })} />
              </label>
              <label className="block text-sm text-fg-gray" htmlFor="lender-invite-last">
                {t('lender.invite.lastName')}
                <input id="lender-invite-last" className={`${inputClass} mt-1`} required autoComplete="family-name" value={account.lastName} onChange={(e) => setAccount({ ...account, lastName: e.target.value })} />
              </label>
            </div>
            <label className="block text-sm text-fg-gray" htmlFor="lender-invite-password">
              {t('lender.invite.passwordLabel')}
              <input id="lender-invite-password" className={`${inputClass} mt-1`} type="password" minLength="8" required autoComplete="new-password" placeholder={t('lender.invite.passwordPlaceholder')} value={account.password} onChange={(e) => setAccount({ ...account, password: e.target.value })} />
            </label>
            <label className="flex items-start gap-2 text-sm text-fg-gray">
              <input type="checkbox" required checked={account.ageConfirmed} onChange={(e) => setAccount({ ...account, ageConfirmed: e.target.checked })} />
              {t('lender.invite.ageConfirm')}
            </label>
            <label className="flex items-start gap-2 text-sm text-fg-gray">
              <input type="checkbox" required checked={account.termsAccepted} onChange={(e) => setAccount({ ...account, termsAccepted: e.target.checked })} />
              {t('lender.invite.termsConfirm')}
            </label>
            <label className="flex items-start gap-2 text-sm text-fg-gray">
              <input type="checkbox" required checked={account.lenderAgreementAccepted} onChange={(e) => setAccount({ ...account, lenderAgreementAccepted: e.target.checked })} />
              {t('lender.invite.lenderAgreementConfirm')}
            </label>
            <button className="w-full rounded-lg bg-orange-500 px-4 py-2 font-semibold text-gray-950" disabled={busy}>
              {busy ? t('lender.invite.creating') : t('lender.invite.createAccount')}
            </button>
          </form>
        )}
        {step === 'done' && (
          <div className="mt-6 space-y-3">
            <p className="text-sm text-fg-gray">{t('lender.invite.doneIntro')}</p>
            <Link className="inline-block rounded-lg border border-line-orange-500 px-4 py-2 text-fg-orange" to="/login">
              {t('lender.invite.signIn')}
            </Link>
          </div>
        )}
        {message && <p role="alert" className="mt-4 text-sm text-fg-red">{message}</p>}
        {signInRequired && (
          <Link className="mt-3 inline-block text-sm text-fg-orange underline" to="/login">
            {t('lender.invite.signInToFinish')}
          </Link>
        )}
        <p className="mt-6 text-xs text-fg-gray-muted">
          {t('lender.invite.noInvite')}{' '}
          <Link className="text-fg-orange" to="/join">
            {t('lender.invite.createCustomer')}
          </Link>
          .
        </p>
      </div>
    </PageShell>
  );
}