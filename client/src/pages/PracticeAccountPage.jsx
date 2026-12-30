import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, FlaskConical } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';

export default function PracticeAccountPage() {
  const { t } = useTranslation(['common', 'translation']);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [statusError, setStatusError] = useState(false);
  const [statusAttempt, setStatusAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setStatusError(false);
    api.get('/practice/status').then((response) => {
      if (live) setStatus(response.data || {});
    }).catch(() => {
      if (live) setStatusError(true);
    });
    return () => { live = false; };
  }, [statusAttempt]);

  const start = async () => {
    setBusy(true);
    setError('');
    try {
      const response = await api.post('/practice/start');
      if (!response.data?.practiceUrl) throw new Error('missing_url');
      window.location.assign(response.data.practiceUrl);
    } catch (requestError) {
      const code = requestError.response?.data?.error;
      setError(code === 'practice_not_configured' ? t('practiceAccount.notAvailable') : t('practiceAccount.actionFailed'));
      setBusy(false);
    }
  };

  return (
    <main className="max-w-3xl mx-auto px-4 py-8 sm:py-12">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 sm:p-8 shadow-sm">
        <div className="flex items-center gap-3 mb-5">
          <span className="grid place-items-center w-11 h-11 rounded-xl bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"><FlaskConical size={22} aria-hidden="true" /></span>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">{t('practiceAccount.title')}</h1>
        </div>
        <p className="text-slate-700 dark:text-slate-200 leading-relaxed">{t('practiceAccount.description')}</p>
        <p className="mt-4 text-sm text-fg-slate">{t('practiceAccount.privacy')}</p>
        {status?.practiceMode ? (
          <Link to="/practice/home" className="inline-flex items-center gap-2 mt-7 rounded-lg bg-solid-indigo px-4 py-2.5 font-semibold text-on-solid hover:bg-solid-indigo-hover">{t('practiceAccount.openPractice')}<ArrowRight size={16} /></Link>
        ) : (
          <button type="button" onClick={start} disabled={!status?.enabled || busy} className="mt-7 inline-flex items-center gap-2 rounded-lg bg-solid-indigo px-4 py-2.5 font-semibold text-on-solid hover:bg-solid-indigo-hover disabled:cursor-not-allowed disabled:opacity-85">
            {busy ? t('practiceAccount.working') : t('practiceAccount.start')}<ArrowRight size={16} />
          </button>
        )}
        {!statusError && !status?.enabled && status && <p className="mt-3 text-sm text-fg-slate">{t('practiceAccount.notAvailable')}</p>}
        {statusError && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{t('practiceAccount.actionFailed')} <button type="button" className="underline" onClick={() => setStatusAttempt(n => n + 1)}>{t('translation:common.retry')}</button></p>}
        {error && <p className="mt-3 text-sm text-red-700 dark:text-red-300" role="alert">{error}</p>}
      </div>
    </main>
  );
}
