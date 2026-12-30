import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { FlaskConical, RotateCcw, Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import '../styles/practice.css';

export default function PracticeBanner({ returnUrl = null }) {
  const { t } = useTranslation('common');
  const location = useLocation();
  const [session, setSession] = useState(null);
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    let live = true;
    setSession(null);
    // The shell loads this chunk only after the server confirms practice
    // mode; this separate world request still requires the active session.
    api.get('/practice/current').then(({ data }) => {
      if (live && data?.success) setSession({ ...data, returnUrl });
    }).catch(() => {});
    return () => { live = false; };
  }, [location.pathname, returnUrl]);

  const reset = async () => {
    if (!window.confirm(t('practiceAccount.resetConfirm'))) return;
    setResetting(true);
    try {
      const response = await api.post('/practice/reset');
      setSession((current) => current ? { ...current, world: { ...current.world, id: response.data.worldId }, personas: response.data.personas } : current);
      window.location.assign('/practice/home');
    } catch {
      window.alert(t('practiceAccount.actionFailed'));
    } finally {
      setResetting(false);
    }
  };

  if (!session) return null;
  return (
    <div className="practice-banner" role="region" aria-label={t('practiceAccount.banner')}>
      <div className="practice-banner__label"><FlaskConical size={17} aria-hidden="true" /><strong>{t('practiceAccount.banner')}</strong></div>
      <nav className="practice-banner__actions" aria-label={t('practiceAccount.actions')}>
        <Link to="/practice/home"><Users size={15} aria-hidden="true" />{t('practiceAccount.switchPersona')}</Link>
        <Link to="/practice/inbox">{t('practiceAccount.inbox')}</Link>
        <button type="button" onClick={reset} disabled={resetting}>
          <RotateCcw size={14} aria-hidden="true" />{resetting ? t('practiceAccount.working') : t('practiceAccount.reset')}
        </button>
        {session.returnUrl && <a href={session.returnUrl}>{t('practiceAccount.backToOxsteed')}</a>}
      </nav>
    </div>
  );
}
