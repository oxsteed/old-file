import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FlaskConical } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import api from '../api/axios';

export default function PracticeEnterPage() {
  const { t } = useTranslation('common');
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { refreshUser } = useAuth();
  const started = useRef(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (started.current) return undefined;
    started.current = true;
    const code = searchParams.get('code') || '';
    window.history.replaceState({}, '', '/practice/enter');
    if (!code) {
      setMessage(t('practiceAccount.handoffInvalid'));
      return undefined;
    }
    let live = true;
    api.post('/practice/enter', { code }).then(async (response) => {
      if (!response.data?.success) throw new Error('handoff_failed');
      await refreshUser();
      if (live) navigate('/practice/home', { replace: true });
    }).catch((error) => {
      if (!live) return;
      const codeValue = error.response?.data?.error;
      setMessage(codeValue === 'practice_handoff_expired_or_used'
        ? t('practiceAccount.handoffExpired')
        : t('practiceAccount.handoffInvalid'));
    });
    return () => { live = false; };
  }, [navigate, refreshUser, searchParams, t]);

  return (
    <main className="min-h-[60vh] grid place-items-center px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-8 text-center shadow-sm">
        <FlaskConical className="mx-auto mb-4 text-indigo-600 dark:text-indigo-300" size={34} aria-hidden="true" />
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">{t('practiceAccount.entering')}</h1>
        {!message && <p className="mt-3 text-slate-600 dark:text-slate-300" aria-live="polite">{t('practiceAccount.working')}</p>}
        {message && <p className="mt-3 text-red-700 dark:text-red-300" role="alert">{message}</p>}
      </div>
    </main>
  );
}
