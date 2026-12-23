import { useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/axios';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { ArrowLeft, Mail } from 'lucide-react';
import Footer from '../components/Footer';
import AuthBrandPanel from '../components/AuthBrandPanel';

export default function ForgotPasswordPage({ embedded = false } = {}) {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const { t } = useTranslation();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      await api.post('/auth/forgot-password', { email });
      setSent(true);
      toast.success(t('forgotPassword.successToast'));
    } catch (err) {
      toast.error(err.response?.data?.error || t('forgotPassword.errorGeneric'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={`${embedded ? 'media-auth-content' : 'min-h-screen'} bg-[var(--color-bg)] text-[var(--color-text)] flex flex-col`}>
      <div className="flex flex-1">
      <AuthBrandPanel />
      <main className="auth-form-panel flex-1 flex items-center justify-center px-6 py-10">
      <div className="w-full max-w-[520px] space-y-6">
        <div className="text-center">
          <Link to="/" className="lg:hidden text-3xl font-bold text-fg-orange-muted">OxSteed</Link>
          <h2 className="mt-6 text-2xl font-bold text-[var(--color-text)]">{t('forgotPassword.title')}</h2>
          <p className="mt-2 text-[var(--color-text-muted)] text-[15px] leading-relaxed">
            {sent
              ? t('forgotPassword.sentSubtitle')
              : t('forgotPassword.subtitle')}
          </p>
        </div>

        {!sent ? (
          <form onSubmit={handleSubmit} className="space-y-4" data-track-private>
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-[var(--color-text-muted)] mb-1.5">
                {t('auth.email')}
              </label>
              <input
                id="email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-4 py-3 bg-[var(--color-surface)] border border-[var(--color-border-strong)] rounded-xl text-[var(--color-text)] placeholder-[var(--color-text-faint)] focus:outline-none focus:ring-2 focus:ring-line-orange-500 focus:border-transparent transition"
                placeholder="you@example.com"
                autoComplete="email"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 py-3 px-4 bg-solid-orange hover:bg-solid-orange-hover text-on-solid font-semibold rounded-xl shadow-lg shadow-orange-500/25 disabled:opacity-85 transition" data-track-private
            >
              {loading ? t('forgotPassword.sending') : (<><Mail size={18} /> {t('forgotPassword.sendButton')}</>)}
            </button>
          </form>
        ) : (
          <div className="text-center space-y-4">
            <div className="w-16 h-16 mx-auto bg-orange-500/10 rounded-full flex items-center justify-center">
              <Mail className="w-8 h-8 text-fg-orange-muted" />
            </div>
            <p className="text-[var(--color-text-muted)] text-[15px] leading-relaxed">{t('forgotPassword.checkSpam')}</p>
            <button
              onClick={() => setSent(false)}
              className="text-fg-orange-muted hover:text-fg-orange-muted text-sm font-medium transition" data-track-private
            >
              {t('forgotPassword.tryAgain')}
            </button>
          </div>
        )}

        <div className="text-center">
          <Link to="/login" className="inline-flex items-center gap-1 text-sm text-[var(--color-text-muted)] hover:text-[var(--color-text)] transition">
            <ArrowLeft size={16} /> {t('forgotPassword.backToSignIn')}
          </Link>
        </div>
      </div>
      </main>
      </div>
      {!embedded && <Footer />}
    </div>
  );
}
