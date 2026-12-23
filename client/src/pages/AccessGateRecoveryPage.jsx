import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';

/**
 * Recovery landing page. Email sent by /api/auth/internal-access/recovery/request
 * links here with ?token=<raw>. We POST it to /recovery/use which:
 *   - validates the token (unused, unexpired)
 *   - lifts any active lockouts for the user's bound IP + name
 *
 * Always runs once per mount; subsequent token reuse fails with 409.
 */
export default function AccessGateRecoveryPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [status, setStatus] = useState('working'); // working | ok | error
  const [message, setMessage] = useState(t('accessGateRecovery.validating'));
  const [liftedCount, setLiftedCount] = useState(0);

  useEffect(() => {
    const token = params.get('token');
    if (!token) {
      setStatus('error');
      setMessage(t('accessGateRecovery.missingToken'));
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const { data } = await api.post('/auth/internal-access/recovery/use', { token });
        if (cancelled) return;
        setStatus('ok');
        setLiftedCount(data.liftedCount || 0);
        setMessage(
          data.liftedCount
            ? t('accessGateRecovery.lifted', { count: data.liftedCount })
            : t('accessGateRecovery.consumed')
        );
      } catch (err) {
        if (cancelled) return;
        setStatus('error');
        const status = err.response?.status;
        if (status === 409) setMessage(t('accessGateRecovery.errors.alreadyUsed'));
        else if (status === 410) setMessage(t('accessGateRecovery.errors.expired'));
        else setMessage(err.response?.data?.error || t('accessGateRecovery.errors.failed'));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [params, t]);

  return (
    <div className="min-h-screen bg-surf-gray-950 text-fg-gray-strong flex items-center justify-center px-4">
      <div className="max-w-md w-full bg-surf-gray-900/80 border border-line-gray-800 rounded-xl p-6 shadow-xl">
        <h1 className="text-xl font-semibold mb-3">{t('accessGateRecovery.title')}</h1>
        <div
          className={`px-3 py-2 rounded mb-4 text-sm ${
            status === 'ok'
              ? 'bg-emerald-500/14 border border-emerald-700 text-fg-emerald-strong'
              : status === 'error'
              ? 'bg-rose-500/14 border border-rose-700 text-fg-rose-strong'
              : 'bg-surf-gray-800/60 border border-line-gray-700 text-fg-gray-strong'
          }`}
        >
          {message}
        </div>
        {status === 'ok' && liftedCount > 0 && (
          <p className="text-xs text-fg-gray-muted mb-4">
            {t('accessGateRecovery.postClearHelp')}
          </p>
        )}
        <div className="flex gap-2">
          <button
            type="button"
          onClick={() => navigate('/admin/login')}
          className="flex-1 bg-solid-orange hover:bg-solid-orange-hover text-on-solid font-semibold py-2 rounded-lg" data-track="ui.7c1f1ce816.1"
        >
          {t('accessGateRecovery.cta.adminLogin')}
          </button>
          <button
            type="button"
            onClick={() => navigate('/logistics')}
            className="flex-1 bg-surf-gray-700 hover:bg-surf-gray-600 text-fg-gray-strong font-semibold py-2 rounded-lg" data-track="ui.7c1f1ce816.2"
          >
            {t('accessGateRecovery.cta.logisticsHome')}
          </button>
        </div>
      </div>
    </div>
  );
}
