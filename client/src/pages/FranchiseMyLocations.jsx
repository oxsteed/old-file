import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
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
  const { t } = useTranslation();
  const copy = (key, options) => t(`dashboards.franchise.${key}`, options);
  const [locations, setLocations] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.get('/franchise/my-locations')
      .then((res) => {
        if (!cancelled) setLocations(res.data?.locations || []);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => { cancelled = true; };
  }, []);

  const loading = locations === null && !loadFailed;

  return (
    <div className="fr-my-locations-page min-h-screen flex flex-col">
      <main className="flex-1 mx-auto w-full max-w-5xl px-4 py-8">
        <section className="fr-detail-card">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <TenantIdentity workspaceLabel={copy('myLocationsTitle')} size="lg">
              <p className="fr-detail-subtitle">{copy('myLocationsSubtitle')}</p>
            </TenantIdentity>
            <Link to="/" className="text-sm font-semibold">{t('tenantIdentity.exitHome')}</Link>
          </div>

          {loading ? (
            <p className="fr-detail-empty">{copy('myLocationsLoading')}</p>
          ) : loadFailed ? (
            <p className="fr-detail-empty">{copy('myLocationsLoadFailed')}</p>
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
                      {copy(HEALTH_STATUS_KEYS[location.health] || 'healthStatus_attention')}
                      {' · '}
                      {copy('healthMilestones', {
                        done: location.milestones?.done ?? 0,
                        total: location.milestones?.total ?? 0,
                      })}
                      {' · '}
                      {copy('healthServices', {
                        available: location.services?.available ?? 0,
                        total: location.services?.total ?? 0,
                      })}
                      {' · '}
                      {location.launch_complete ? copy('healthLaunchComplete') : copy('healthLaunchPending')}
                      {' · '}
                      {copy('healthExceptions', { count: location.exceptions?.open ?? 0 })}
                    </div>
                    {(location.reasons || []).length > 0 && (
                      <div className="fr-doc-file-meta">
                        {(location.reasons || []).map((reason) => copy(HEALTH_REASON_KEYS[reason])).join(' · ')}
                      </div>
                    )}
                    <div className="fr-doc-file-meta mt-2">
                      <span className="font-semibold">{copy('myLocationsTicketsTitle')}</span>
                    </div>
                    {(location.open_tickets || []).length === 0 ? (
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
