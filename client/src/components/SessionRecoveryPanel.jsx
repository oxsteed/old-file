import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import './PageLoadingState.css';

// Shared session-recovery surface (D-2767). Every guard that can render on
// a direct load or reload (consumer ProtectedRoute, admin, grant, internal
// workspace, logistics operator, device/staff, support) shows this instead
// of bouncing to a login page when verification is temporarily unavailable:
// guest vs signed-in is unknown, and a login redirect reads as a logout.
// No stored profile is treated as authenticated; retry re-verifies through
// /auth/me and the current destination (and its draft) stays mounted.
export default function SessionRecoveryPanel() {
  const { refreshUser } = useAuth();
  const [retrying, setRetrying] = useState(false);
  const { t } = useTranslation('common');
  const retry = async () => {
    setRetrying(true);
    try { await refreshUser(); } catch { /* Keep the recovery action available. */ }
    finally { setRetrying(false); }
  };
  return (
    <section className="ox-loading-state" aria-labelledby="session-recovery-title">
      <h1 id="session-recovery-title">{t('sessionRecovery.title')}</h1>
      <p role="status">{t('sessionRecovery.description')}</p>
      <button type="button" className="ox-loading-state__retry" disabled={retrying} onClick={retry} data-track-private>
        {retrying ? t('actions.loading') : t('sessionRecovery.retry')}
      </button>
    </section>
  );
}
