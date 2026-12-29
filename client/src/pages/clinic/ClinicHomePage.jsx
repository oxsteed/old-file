import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Building2 } from 'lucide-react';
import PageShell from '../../components/PageShell';
import { listMyClinics } from '../../api/clinic';
import './ClinicWorkspace.css';

// Clinic entry point: pick one of my approved, existing clinics. The clinic
// name leads (tenant identity); OxSteed stays a small footer line inside
// the workspace itself.
export default function ClinicHomePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [clinics, setClinics] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let alive = true;
    listMyClinics()
      .then((rows) => { if (alive) { if (!Array.isArray(rows)) throw Error('Invalid clinic list'); setClinics(rows); } })
      .catch(() => { if (alive) setError(t('clinic.loadError')); });
    return () => { alive = false; };
  }, [t]);

  return (
    <PageShell>
      <div className="clinic-home ox-density-operator" data-track-private>
        <header className="clinic-home__head">
          <Building2 size={26} aria-hidden />
          <div>
            <h1>{t('clinic.home.title')}</h1>
            <p>{t('clinic.launch.homeSubtitle')}</p>
          </div>
        </header>

        {error ? <p className="clinic-alert" role="alert">{error}</p> : null}

        {clinics === null && !error ? (
          <p className="clinic-muted">{t('clinic.loading')}</p>
        ) : (
          <>
            {clinics?.length > 0 ? (
              <ul className="clinic-picker">
                {clinics.map((clinic) => (
                  <li key={clinic.id}>
                    <button
                      type="button"
                      className="clinic-picker__row"
                      onClick={() => navigate(`/clinic/${clinic.id}`)}
                    >
                      <span className="clinic-picker__main">
                        <strong>{clinic.name}</strong>
                        <span className="clinic-muted">
                          {[clinic.commune, clinic.department].filter(Boolean).join(', ')}
                        </span>
                      </span>
                      <span className="clinic-chip">{t(`clinic.roles.${clinic.role}`)}</span>
                      <span className="clinic-picker__open">{t('clinic.home.open')}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : clinics !== null ? (
              <p className="clinic-muted">{t('clinic.launch.noMembership')}</p>
            ) : null}

            <p className="clinic-muted">{t('clinic.launch.provisioningUnavailable')}</p>
          </>
        )}
      </div>
      <footer className="clinic-powered" data-track-private>{t('clinic.poweredBy')}</footer>
    </PageShell>
  );
}
