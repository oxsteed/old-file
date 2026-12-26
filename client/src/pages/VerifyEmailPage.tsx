// client/src/pages/VerifyEmailPage.tsx
// Email verification gate for authenticated users without verified email.
// Shown when a logged-in user has email_verified=false.

import { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useAuth';
import api from '../api/axios';
import toast from 'react-hot-toast';
import { Mail, CheckCircle } from 'lucide-react';
import Footer from '../components/Footer';

export default function VerifyEmailPage() {
  const navigate = useNavigate();
  const { user, refreshUser } = useAuth();
  const { t } = useTranslation();

  const [step, setStep] = useState<'request' | 'verify'>('request');
  const [otp, setOtp] = useState('');
  const [loading, setLoading] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  // Resend cooldown: rapid re-taps must not re-POST /auth/otp/request
  // (each resend is a real email cost). The button shows the countdown.
  const RESEND_COOLDOWN_SECONDS = 60;
  const [resendCooldown, setResendCooldown] = useState(0);

  useEffect(() => {
    if (resendCooldown <= 0) return undefined;
    const timer = setTimeout(() => setResendCooldown((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendCooldown]);

  const handleRequestOTP = async () => {
    if (!user?.email) {
      toast.error(t('errors.emailNotFound'));
      return;
    }
    if (loading || resendCooldown > 0) return;

    setLoading(true);
    try {
      await api.post('/auth/otp/request', {
        email: user.email,
        type: 'email_verification'
      });
      setOtpSent(true);
      setStep('verify');
      setResendCooldown(RESEND_COOLDOWN_SECONDS);
      toast.success(t('auth.otpSent'));
    } catch (err) {
      toast.error(err.response?.data?.error || t('errors.otpRequestFailed'));
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOTP = async () => {
    if (!otp.trim()) {
      toast.error(t('errors.enterOtp'));
      return;
    }

    setLoading(true);
    try {
      await api.post('/auth/otp/verify', {
        email: user?.email,
        otp: otp.trim(),
        type: 'email_verification'
      });

      // Refresh user to get updated email_verified status
      await refreshUser();
      toast.success(t('auth.emailVerified'));
      navigate('/dashboard', { replace: true });
    } catch (err) {
      toast.error(err.response?.data?.error || t('errors.invalidOtp'));
    } finally {
      setLoading(false);
    }
  };

  // Navigate to dashboard if already verified
  if (user?.email_verified) {
    navigate('/dashboard', { replace: true });
    return null;
  }

  return (
    <div className="min-h-screen bg-surf-gray-950 text-fg-white flex flex-col">
      <nav className="border-b border-line-gray-800">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between">
          <Link to="/" className="text-2xl font-bold text-fg-orange-muted">OxSteed</Link>
        </div>
      </nav>

      <div className="flex-1 flex flex-col items-center px-4 py-8 md:py-12">
        <div className="w-full max-w-[480px]">
          <div className="bg-surf-gray-900 border border-line-gray-800 rounded-xl shadow-lg shadow-black/30 overflow-hidden">
            <div className="p-8">
              {/* Header */}
              <div className="flex items-center justify-center mb-6">
                <Mail className="w-12 h-12 text-fg-orange-muted" />
              </div>
              <h1 className="text-2xl font-bold text-center mb-2">
                {t('verifyEmail.title')}
              </h1>
              <p className="text-fg-gray-muted text-center text-sm mb-6">
                {t('verifyEmail.description')}
              </p>

              {step === 'request' ? (
                <div className="space-y-4">
                  <p className="text-sm text-fg-gray bg-surf-gray-800/50 p-3 rounded">
                    {t('verifyEmail.sentTo', { email: user?.email })}
                  </p>

                  <button
                    onClick={handleRequestOTP}
                    disabled={loading || resendCooldown > 0}
                    className="w-full px-4 py-3 bg-solid-orange text-on-solid font-medium rounded-lg hover:bg-solid-orange-hover disabled:opacity-85 transition-colors" data-track="ui.36142490d2.1"
                  >
                    {loading ? (
                      <span className="flex items-center justify-center gap-2">
                        <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" />
                        {t('common.loading')}
                      </span>
                    ) : resendCooldown > 0 ? (
                      t('verifyEmail.resendIn', { seconds: resendCooldown })
                    ) : (
                      t('verifyEmail.sendOtp')
                    )}
                  </button>

                  <p className="text-xs text-fg-gray-muted text-center">
                    {t('verifyEmail.didntReceive')}{' '}
                    <button
                      onClick={handleRequestOTP}
                      disabled={loading || resendCooldown > 0}
                      className="text-fg-orange-muted hover:text-fg-orange disabled:opacity-85" data-track="ui.36142490d2.2"
                    >
                      {resendCooldown > 0
                        ? t('verifyEmail.resendIn', { seconds: resendCooldown })
                        : t('common.tryAgain')}
                    </button>
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-fg-gray mb-2">
                      {t('auth.otpCode')}
                    </label>
                    <input
                      type="text"
                      value={otp}
                      onChange={(e) => setOtp(e.target.value.toUpperCase())}
                      placeholder={t('verifyEmail.otpPlaceholder')}
                      maxLength={6}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      className="w-full px-4 py-3 bg-surf-gray-800 border border-line-gray-700 rounded-lg text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-orange-500 transition"
                      disabled={loading}
                    />
                  </div>

                  <button
                    onClick={handleVerifyOTP}
                    disabled={loading || !otp.trim()}
                    className="w-full px-4 py-3 bg-solid-orange text-on-solid font-medium rounded-lg hover:bg-solid-orange-hover disabled:opacity-85 transition-colors flex items-center justify-center gap-2" data-track="ui.36142490d2.3"
                  >
                    {loading ? (
                      <>
                        <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" />
                        {t('common.verifying')}
                      </>
                    ) : (
                      <>
                        <CheckCircle className="w-4 h-4" />
                        {t('verifyEmail.verify')}
                      </>
                    )}
                  </button>

                  <button
                    onClick={() => {
                      setStep('request');
                      setOtp('');
                    }}
                    disabled={loading}
                    className="w-full text-sm text-fg-gray-muted hover:text-fg-gray disabled:opacity-85" data-track="ui.36142490d2.4"
                  >
                    {t('common.back')}
                  </button>
                </div>
              )}
            </div>
          </div>

          <p className="text-xs text-fg-gray-muted text-center mt-6">
            {t('verifyEmail.help')}{' '}
            <Link to="/support/escalation" className="text-fg-orange-muted hover:text-fg-orange">
              {t('common.contactSupport')}
            </Link>
          </p>
        </div>
      </div>

      <Footer />
    </div>
  );
}
