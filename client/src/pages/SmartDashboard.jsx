// client/src/pages/SmartDashboard.jsx
//
// The dashboard uses customer Home unless the server has disabled the access projection.

import { Suspense, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { dashboardKeyForMode } from '../utils/modeAccess';
import { LAUNCH_VISIBILITY, normalizeLaunchDashboardMode } from '../utils/launchScope';
import useAccessProjection from '../hooks/useAccessProjection';
import PersonaWorkspaceNotice from '../components/PersonaWorkspaceNotice';
import OfferCard from '../growth/OfferCard';
import PageLoadingState from '../components/PageLoadingState.jsx';
import { currentAuthEpoch } from '../api/authSessionEpoch';
import { AccountDashboardIntroProvider } from '../components/AccountDashboardIntro';
import '../styles/AccountExperience.css';
import '../styles/AccountDashboardExperience.css';

// Download only the active mode's dashboard. Other modes stay available
// without adding their screens and dependencies to every dashboard visit.
const Dashboard = lazyWithRetry(() => import('./Dashboard'));
const HelperDashboard = lazyWithRetry(() => import('./HelperDashboard'));
const LifeDashboard = lazyWithRetry(() => import('./LifeDashboard'));
const ToolOwnerDashboard = lazyWithRetry(() => import('./ToolOwnerDashboard'));
const FranchiseApplicantDashboard = lazyWithRetry(() => import('./FranchiseApplicantDashboard'));
const BusinessOwnerDashboard = lazyWithRetry(() => import('./BusinessOwnerDashboard'));
const ConsultantContractorDashboard = lazyWithRetry(() => import('./ConsultantContractorDashboard'));
const BusinessManagerDashboard = lazyWithRetry(() => import('./BusinessManagerDashboard'));
const BusinessRepresentativeDashboard = lazyWithRetry(() => import('./BusinessRepresentativeDashboard'));
const BusinessEmployeeDashboard = lazyWithRetry(() => import('./BusinessEmployeeDashboard'));

function Spinner() { return <PageLoadingState />; }

export default function SmartDashboard() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const projection = useAccessProjection(user);
  const preferredMode = normalizeLaunchDashboardMode(user?.default_mode || user?.role, user?.role);
  const actorScope = JSON.stringify([user?.id ?? null, user?.role ?? null, preferredMode, currentAuthEpoch()]);
  const legacy = projection?.flags?.accessProjection === false;
  const routePending = !projection || ['loading','refreshing'].includes(projection.status);
  const pending = useRef(null);
  // A previous explicit rollback can refresh on focus. Hide and suspend its
  // visible interaction while the result is unknown, preserving its draft
  // only for the same account/session/route. No legacy branch is selected
  // for a new account before that account's explicit rollback response.
  const requestedKey = dashboardKeyForMode(legacy ? preferredMode : 'customer');
  const wantToolEditor = requestedKey === 'tool_owner'
    && new URLSearchParams(location.search).get('tab') === 'skills'
    && LAUNCH_VISIBILITY?.personalLifeDashboard === true;
  const confirmedKey = wantToolEditor ? 'tool_editor' : requestedKey;
  if (pending.current?.actorScope !== actorScope) pending.current = null;
  if (!routePending && user) pending.current = {actorScope, key:confirmedKey};
  const key = routePending ? pending.current?.key : confirmedKey;

  useEffect(() => {
    if (loading || !user || routePending) return;
    if (key === 'support_agent') {
      navigate('/support/agent', { replace: true });
    } else if (key === 'logistics') {
      navigate('/logistics', { replace: true });
    } else if (key === 'admin') {
      navigate('/admin', { replace: true });
    }
  }, [user, loading, navigate, key, routePending]);

  if (loading || !user || !key) return <Spinner />;

  let dashboard;
  switch (key) {
    case 'helper': dashboard=<HelperDashboard />; break;
    case 'business_owner': dashboard=<BusinessOwnerDashboard />; break;
    case 'consultant': dashboard=<ConsultantContractorDashboard />; break;
    case 'tool_owner': dashboard=<ToolOwnerDashboard />; break;
    // The explicit pre-existing /profile/tool-rentals link targets the
    // Dashboard skills editor. Legacy tool owners must reach that editor
    // instead of bouncing back to their overview. Server grants remain
    // authoritative for listing creation and management.
    case 'tool_editor': dashboard=<Dashboard />; break;
    case 'franchise_applicant': dashboard=<FranchiseApplicantDashboard />; break;
    case 'life': dashboard=<LifeDashboard />; break;
    case 'business_manager': dashboard=<BusinessManagerDashboard />; break;
    case 'business_representative': dashboard=<BusinessRepresentativeDashboard />; break;
    case 'business_employee': dashboard=<BusinessEmployeeDashboard />; break;
    case 'logistics':
    case 'support_agent':
    case 'admin':
      return <Spinner />;
    // Investor mode has no separate home; render the customer dashboard.
    case 'investor':
    case 'customer':
    default: dashboard=<Dashboard />; break;
  }
  const customerHome = key === 'customer' || key === 'investor';
  return (
    <>
      {routePending && <Spinner />}
      <div hidden={routePending} inert={routePending || undefined} aria-hidden={routePending || undefined}>
        <AccountDashboardIntroProvider key={actorScope+':'+key} value={<>
          {customerHome && <PersonaWorkspaceNotice preferredMode={preferredMode} projection={projection} showUnavailable />}
          <OfferCard />
        </>}>
          <Suspense fallback={<Spinner />}>{dashboard}</Suspense>
        </AccountDashboardIntroProvider>
      </div>
    </>
  );
}
