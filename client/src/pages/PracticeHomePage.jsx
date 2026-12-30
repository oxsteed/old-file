import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Inbox, RotateCcw, Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import api from '../api/axios';

export default function PracticeHomePage() {
  const { t } = useTranslation('common');
  const { refreshUser } = useAuth();
  const navigate = useNavigate();
  const [practice, setPractice] = useState(null);
  const [busyPersona, setBusyPersona] = useState('');
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState('');
  const actionLock = useRef(false);

  const load = useCallback(async () => {
    const response = await api.get('/practice/current');
    setPractice(response.data);
  }, []);

  useEffect(() => {
    load().catch(() => setError(t('practiceAccount.actionFailed')));
  }, [load, t]);

  const choose = async (persona) => {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusyPersona(persona);
    setError('');
    try {
      await api.post('/practice/persona', { persona });
      await refreshUser();
      navigate('/');
    } catch {
      await Promise.allSettled([refreshUser(), load()]);
      setError(t('practiceAccount.actionFailed'));
    } finally {
      actionLock.current = false;
      setBusyPersona('');
    }
  };

  const reset = async () => {
    if (actionLock.current || !window.confirm(t('practiceAccount.resetConfirm'))) return;
    actionLock.current = true;
    setResetting(true);
    setError('');
    try {
      await api.post('/practice/reset');
      await refreshUser();
      await load();
    } catch {
      await Promise.allSettled([refreshUser(), load()]);
      setError(t('practiceAccount.actionFailed'));
    } finally {
      actionLock.current = false;
      setResetting(false);
    }
  };

  return (
    <main className="max-w-4xl mx-auto px-4 py-8 sm:py-12">
      <header className="mb-7">
        <p className="text-sm font-semibold uppercase tracking-wide text-indigo-700 dark:text-indigo-300">{t('practiceAccount.banner')}</p>
        <h1 className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">{t('practiceAccount.choosePersona')}</h1>
        {practice?.world?.displayName && <p className="mt-2 text-fg-slate">{practice.world.displayName}</p>}
      </header>
      <div className="grid gap-4 sm:grid-cols-2">
        {(practice?.personas || []).map((persona) => (
          <button key={persona.persona} type="button" disabled={!!busyPersona || resetting} onClick={() => choose(persona.persona)} className="group rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 text-left shadow-sm transition hover:border-indigo-400 hover:shadow-md disabled:opacity-85">
            <Users className="mb-4 text-indigo-600 dark:text-indigo-300" size={24} aria-hidden="true" />
            <span className="block text-lg font-semibold text-slate-900 dark:text-white">{t(`practiceAccount.personas.${persona.persona}`, { defaultValue: persona.persona })}</span>
            <span className="mt-2 block text-sm text-fg-slate">{t('practiceAccount.sampleIdentity')}</span>
            {busyPersona === persona.persona && <span className="mt-3 block text-sm text-indigo-700 dark:text-indigo-300">{t('practiceAccount.working')}</span>}
          </button>
        ))}
      </div>
      <div className="mt-7 flex flex-wrap gap-3">
        <Link to="/practice/inbox" className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2.5 font-semibold text-slate-800 dark:text-slate-100"><Inbox size={17} aria-hidden="true" />{t('practiceAccount.inbox')}</Link>
        <button type="button" onClick={reset} disabled={resetting || !!busyPersona} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2.5 font-semibold text-slate-800 dark:text-slate-100 disabled:opacity-85"><RotateCcw size={16} aria-hidden="true" />{resetting ? t('practiceAccount.working') : t('practiceAccount.reset')}</button>
      </div>
      {error && <p className="mt-4 text-sm text-red-700 dark:text-red-300" role="alert">{error}</p>}
    </main>
  );
}
