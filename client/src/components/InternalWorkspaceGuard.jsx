import { Navigate, useLocation, useParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { canAccessInternalWorkspace } from '../utils/internalWorkspaces';
import SessionRecoveryPanel from './SessionRecoveryPanel';

export default function InternalWorkspaceGuard({ children }) {
  const { user, loading, verificationUnavailable } = useAuth();
  const location = useLocation();
  const { workspace } = useParams();

  if (loading) {
    return (
      <div className="min-h-screen bg-surf-slate-950 text-fg-white flex items-center justify-center px-6">
        <div className="rounded-3xl border border-veil/10 bg-veil/5 px-6 py-5 text-sm text-fg-slate">
          Loading internal workspace…
        </div>
      </div>
    );
  }

  if (!user && verificationUnavailable) {
    return <div className="min-h-screen p-6"><SessionRecoveryPanel /></div>;
  }
  if (!user) {
    return <Navigate to={`/internal/${workspace}/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  }

  if (!canAccessInternalWorkspace(user, workspace)) {
    return <Navigate to={`/internal/${workspace}/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  }

  return children;
}
