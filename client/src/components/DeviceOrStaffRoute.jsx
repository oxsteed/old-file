import { Navigate, useLocation, useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import PageLoadingState from './PageLoadingState';
import SessionRecoveryPanel from './SessionRecoveryPanel';

// Kitchen route guard (Track B): a paired display needs no staff login.
// Renders children when a staff user is signed in, OR when this restaurant
// has a stored display pairing token (same key as DisplayPairingCode).
// Otherwise redirects to sign-in, like ProtectedRoute.
const tokenKey = (restaurantId) => `oxsteed:display:token:${restaurantId}`;

function hasDisplayToken(restaurantId) {
  try {
    return Boolean(restaurantId && localStorage.getItem(tokenKey(restaurantId)));
  } catch (_) {
    return false;
  }
}

export default function DeviceOrStaffRoute({ children }) {
  const { user, loading, verificationUnavailable } = useAuth();
  const location = useLocation();
  const { restaurantId } = useParams();

  if (loading) {
    return <PageLoadingState />;
  }

  if (user || hasDisplayToken(restaurantId)) {
    return children;
  }
  if (verificationUnavailable) {
    return <div className="min-h-screen p-6"><SessionRecoveryPanel /></div>;
  }

  return <Navigate to="/login" state={{ from: location }} replace />;
}
