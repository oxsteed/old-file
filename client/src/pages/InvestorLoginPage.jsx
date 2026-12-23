import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { TrendingUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useAuth';

export default function InvestorLoginPage() {
  const { t } = useTranslation();
  const { login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [agreementName, setAgreementName] = useState('');
  const [termsAgreed, setTermsAgreed] = useState(false);
  const [loading, setLoading] = useState(false);

  const canSubmit = email.trim() && password && termsAgreed && agreementName.trim().split(/\s+/).length >= 2;

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!canSubmit || loading) return;
    setLoading(true);
    try {
      const result = await login({
        email: email.trim(),
        password,
        termsAgreed: true,
        agreementName: agreementName.trim(),
      });
      const user = result?.user;
      navigate('/investor/dashboard', { replace: true });
    } catch (err) {
      toast.error(err?.response?.data?.error || t('investorLogin.toast.signInFailed'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-surf-gray-950 text-fg-white flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-line-gray-800 bg-surf-gray-900 p-6 shadow-2xl">
        <div className="flex items-center gap-3 mb-5">
          <div className="h-10 w-10 rounded-lg bg-emerald-500/20 border border-line-emerald-500/75 flex items-center justify-center">
            <TrendingUp size={18} className="text-fg-emerald" />
          </div>
          <div>
            <h1 className="text-xl font-bold">{t('investorLogin.title')}</h1>
            <p className="text-xs text-fg-gray-muted">{t('investorLogin.subtitle')}</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs text-fg-gray-muted mb-1">{t('investorLogin.fields.email')}</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="w-full rounded-lg border border-line-gray-700 bg-surf-gray-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-fg-gray-muted mb-1">{t('investorLogin.fields.password')}</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="w-full rounded-lg border border-line-gray-700 bg-surf-gray-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-fg-gray-muted mb-1">{t('investorLogin.fields.signature')}</label>
            <input
              type="text"
              value={agreementName}
              onChange={(e) => setAgreementName(e.target.value)}
              required
              className="w-full rounded-lg border border-line-gray-700 bg-surf-gray-950 px-3 py-2 text-sm"
            />
          </div>
          <label className="flex items-start gap-2 text-xs text-fg-gray">
            <input type="checkbox" checked={termsAgreed} onChange={(e) => setTermsAgreed(e.target.checked)} className="mt-0.5" />
            <span>{t('investorLogin.fields.termsAgree')}</span>
          </label>

          <button
            type="submit"
            disabled={!canSubmit || loading}
            className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-85 px-3 py-2 text-sm font-semibold"
          >
            {loading ? t('investorLogin.actions.signingIn') : t('investorLogin.actions.enterDashboard')}
          </button>
        </form>

        <div className="mt-4 text-xs text-fg-gray-muted flex justify-between">
          <Link to="/join" className="hover:text-fg-white">{t('investorLogin.actions.standardLogin')}</Link>
          <Link to="/login" className="hover:text-fg-white">{t('investorLogin.actions.standardLogin')}</Link>
        </div>
      </div>
    </div>
  );
}
