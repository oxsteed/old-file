import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { CheckCircle2, Mail, ShieldAlert } from 'lucide-react';
import Footer from '../components/Footer';

// Dec 2 audit batch (A4/D-1100): the email-change confirmation page. Each
// emailed link confirms one side (old or new address); the change applies
// once both sides are confirmed. The confirm endpoint is behind
// `authenticate`, so a signed-out visitor is sent to login and returned
// here via ?next= (the same mechanism the login page already supports).
export default function ConfirmEmailChangePage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, initialized } = useAuth();
  const { t } = useTranslation();
  const [status, setStatus] = useState('idle'); // idle | confirming | confirmed | changed | error
  const [detail, setDetail] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const pendingAttempt = useRef(null);

  const token = searchParams.get('token') || '';
  const type = searchParams.get('type') || '';
  const returnUrl = `/confirm-email-change?token=${encodeURIComponent(token)}&type=${encodeURIComponent(type)}`;

  useEffect(() => {
    if (!initialized || !user) return;
    if (!token || (type !== 'old' && type !== 'new')) {
      setStatus('error');
      setDetail({ message: t('confirmEmailChange.errorInvalidLink') });
      return;
    }
    let active = true;
    let timer;
    setStatus('confirming');
    const key = JSON.stringify([user.id, token, type, attempt]);
    if (pendingAttempt.current?.key !== key) pendingAttempt.current = { key, promise: api.post('/auth/confirm-email-change', { token, type }) };
    pendingAttempt.current.promise
      .then(({ data }) => {
        if (!active) return;
        if (data?.emailChanged) {
          setStatus('changed');
          setDetail(data);
          toast.success(t('confirmEmailChange.successToast'));
          timer = setTimeout(() => navigate('/settings'), 4000);
        } else {
          setStatus('confirmed');
          setDetail(data);
        }
      })
      .catch((err) => {
        if (!active) return;
        setStatus('error');
        setDetail({ message: err.response?.data?.error || t('confirmEmailChange.errorInvalidLink') });
      });
    return () => { active = false; clearTimeout(timer); };
    // Identity and token changes start a new attempt; translation changes do not resend.
  }, [initialized, user?.id, token, type, attempt, navigate]);

  if (initialized && !user) {
    return <Navigate to={`/login?next=${encodeURIComponent(returnUrl)}`} replace />;
  }

  const heading = status === 'changed'
    ? t('confirmEmailChange.changedTitle')
    : status === 'confirmed'
      ? t('confirmEmailChange.confirmedTitle')
      : status === 'error'
        ? t('confirmEmailChange.errorTitle')
        : t('confirmEmailChange.title');
  const subtitle = status === 'changed'
    ? t('confirmEmailChange.changedSubtitle')
    : status === 'confirmed'
      ? (detail?.awaiting === 'new'
        ? t('confirmEmailChange.confirmedAwaitingNew')
        : t('confirmEmailChange.confirmedAwaitingOld'))
      : status === 'error'
        ? (detail?.message || t('confirmEmailChange.errorInvalidLink'))
        : status === 'confirming'
          ? t('confirmEmailChange.confirming')
          : t('confirmEmailChange.subtitle');

  return (
    <div className="min-h-screen bg-[var(--color-bg)] text-[var(--color-text)] flex flex-col">
      <main className="flex-1 flex items-center justify-center px-4">
        <div className="w-full max-w-md space-y-6">
          <div className="text-center">
            <Link to="/" className="text-3xl font-bold text-fg-orange-muted">OxSteed</Link>
            <div className="mt-6 flex justify-center">
              {status === 'error'
                ? <ShieldAlert className="h-12 w-12 text-fg-red-muted" />
                : status === 'changed' || status === 'confirmed'
                  ? <CheckCircle2 className="h-12 w-12 text-fg-green-muted" />
                  : <Mail className="h-12 w-12 text-fg-orange-muted" />}
            </div>
            <h2 className="mt-4 text-2xl font-bold text-[var(--color-text)]">{heading}</h2>
            <p className="mt-2 text-[var(--color-text-muted)] text-sm">{subtitle}</p>
          </div>

          {status === 'confirmed' && (
            <p className="text-center text-sm text-[var(--color-text-muted)]">
              {t('confirmEmailChange.confirmedHint')}
            </p>
          )}
          {status === 'changed' && (
            <p className="text-center text-sm">
              <Link to="/settings" className="text-fg-orange-muted font-semibold hover:underline">
                {t('confirmEmailChange.goToSettings')}
              </Link>
            </p>
          )}
          {status === 'error' && (
            <p className="text-center text-sm">
              <Link to="/settings" className="text-fg-orange-muted font-semibold hover:underline">
                {t('confirmEmailChange.goToSettings')}
              </Link>
              <button type="button" className="ml-3 underline" onClick={() => setAttempt(n => n + 1)}>{t('sessions.retry')}</button>
            </p>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}
