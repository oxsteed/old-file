import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useAuth';
import { FranchiseSession,useFranchiseApi,franchiseList } from './FranchiseExperience';
import TenantIdentity, { PoweredByOxSteed } from '../components/TenantIdentity';
import './FranchiseApplicationDetail.css';

const HEALTH_STATUS_KEYS = {
  healthy: 'healthStatus_healthy',
  attention: 'healthStatus_attention',
  at_risk: 'healthStatus_atRisk',
};

const HEALTH_REASON_KEYS = {
  blocked_milestone: 'healthReason_blockedMilestone',
  open_urgent_exception: 'healthReason_openUrgentException',
  not_launched: 'healthReason_notLaunched',
  no_manager: 'healthReason_noManager',
  open_exception: 'healthReason_openException',
  unavailable_service: 'healthReason_unavailableService',
};

// G12-B9 (D-1329): the member-scoped read-only page — the locations
// where the signed-in user is manager of record, each with its health
// and its open support requests. Own locations only; the endpoint is
// the membership proof, so nothing outside them ever reaches this page.
export default function FranchiseMyLocations() {
  return <FranchiseSession Component={FranchiseLocationsContent}/>;
}
function FranchiseLocationsContent() {
  const {user}=useAuth();
  const api=useFranchiseApi(user?.id??null,!!user);
  const { t } = useTranslation();
  const copy = (key, options) => t(`dashboards.franchise.${key}`, options);
  const [locations, setLocations] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reload,setReload]=useState(0);

  useEffect(() => {
    let cancelled = false;
    setLocations(null);setLoadFailed(false);
    api.get('/franchise/my-locations')
      .then((res) => {
        if (!cancelled) setLocations(franchiseList(res.data?.locations));
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => { cancelled = true; };
  }, [api,reload]);

  const loading = locations === null && !loadFailed;

  return (
    <div className="franchise-experience fr-my-locations-page min-h-screen flex flex-col">
      <main className="flex-1 mx-auto w-full max-w-5xl px-4 py-8">
        <section className="fr-detail-card">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <TenantIdentity workspaceLabel={copy('myLocationsTitle')} size="lg">
              <p className="fr-detail-subtitle">{copy('myLocationsSubtitle')}</p>
            </TenantIdentity>
            <Link to="/" className="text-sm font-semibold">{t('tenantIdentity.exitHome')}</Link>
          </div>

          {loading ? (
            <p role="status" className="fr-detail-empty">{copy('myLocationsLoading')}</p>
          ) : loadFailed ? (
            <div role="alert" className="fr-detail-error">{copy('myLocationsLoadFailed')} <button type="button" className="fr-secondary" onClick={()=>setReload(n=>n+1)}>{copy('sharedRetry')}</button></div>
          ) : locations.length === 0 ? (
            <p className="fr-detail-empty">{copy('myLocationsEmpty')}</p>
          ) : (
            <ul className="fr-doc-files">
              {locations.map((location) => (
                <li key={location.id} className="fr-doc-file">
                  <div>
                    <TenantIdentity name={location.name} size="sm" headingLevel={null} />
                    <div className="fr-doc-file-meta">
                      {[location.city, location.region].filter(Boolean).join(', ') || '—'}
                      {' · '}
                      {HEALTH_STATUS_KEYS[location.health] ? copy(HEALTH_STATUS_KEYS[location.health]) : '—'}
                      {' · '}
                      {copy('healthMilestones', {
                        done: location.milestones?.done ?? '—',
                        total: location.milestones?.total ?? '—',
                      })}
                      {' · '}
                      {copy('healthServices', {
                        available: location.services?.available ?? '—',
                        total: location.services?.total ?? '—',
                      })}
                      {' · '}
                      {location.launch_complete === true ? copy('healthLaunchComplete') : location.launch_complete === false ? copy('healthLaunchPending') : '—'}
                      {' · '}
                      {copy('healthExceptions', { count: location.exceptions?.open ?? '—' })}
                    </div>
                    {(location.reasons || []).length > 0 && (
                      <div className="fr-doc-file-meta">
                        {(location.reasons || []).map((reason) => copy(HEALTH_REASON_KEYS[reason])).join(' · ')}
                      </div>
                    )}
                    <div className="fr-doc-file-meta mt-2">
                      <span className="font-semibold">{copy('myLocationsTicketsTitle')}</span>
                    </div>
                    {!Array.isArray(location.open_tickets) ? <p className="fr-detail-empty">{copy('sharedLoadFailed')}</p> : location.open_tickets.length === 0 ? (
                      <p className="fr-doc-file-meta">{copy('myLocationsTicketsEmpty')}</p>
                    ) : (
                      <ul className="mt-1">
                        {(location.open_tickets || []).map((ticket) => (
                          <li key={ticket.id} className="fr-doc-file-meta">
                            #{ticket.ticket_number} — {ticket.subject}
                            {' · '}
                            {ticket.status}
                            {' · '}
                            {ticket.priority}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
      <PoweredByOxSteed />
    </div>
  );
}
