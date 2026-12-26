import { useAuth } from '../context/AuthContext';
import PageShell from './PageShell';
import SessionRecoveryPanel from './SessionRecoveryPanel';

export default function SessionRecoveryBoundary({ children, force = false }) {
  const { user, sessionRecovering } = useAuth();
  if (user || (!sessionRecovering && !force)) return children;
  return <PageShell><SessionRecoveryPanel /></PageShell>;
}
