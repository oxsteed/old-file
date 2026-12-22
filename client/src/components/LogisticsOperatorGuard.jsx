import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  canAccessAdminControlWorkspace,
  canAccessComplianceWorkspace,
  canAccessOperationsWorkspace,
} from '../utils/logisticsWorkspaces';
import PageLoadingState from './PageLoadingState';

function loginRouteForPath(pathname) {
  if (pathname.startsWith('/logistics/compliance-workspace')) {
    return '/logistics/login?mode=compliance';
  }
  if (pathname.startsWith('/logistics/admin-control')) {
    return '/logistics/login?mode=admin_control';
  }
  return '/logistics/login?mode=operations';
}

export default function LogisticsOperatorGuard({ children }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return <PageLoadingState />;
  }

  if (!user) {
    const next = encodeURIComponent(`${location.pathname}${location.search}${location.hash}`);
    return <Navigate to={`${loginRouteForPath(location.pathname)}&next=${next}`} replace />;
  }

  const pathname = location.pathname;
  const hasAccess = pathname.startsWith('/logistics/compliance-workspace')
    ? canAccessComplianceWorkspace(user)
    : pathname.startsWith('/logistics/admin-control')
      ? canAccessAdminControlWorkspace(user)
      : canAccessOperationsWorkspace(user);

  if (!hasAccess) {
    return <Navigate to={loginRouteForPath(location.pathname)} replace />;
  }

  return children;
}
