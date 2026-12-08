import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { EmployerLogo } from './OpeningCard';

/** Employers in the current result set, with open roles and nearest distance. */
export default function HiringNear({ employers = [], postal = '' }) {
  const { t } = useTranslation();
  if (!employers.length) return null;
  return (
    <section className="ox-careers-section ox-hub-section" aria-label={t('careers.hub.hiringNear', { postal })}>
      <div className="ox-careers-row ox-section-head">
        <h2>{postal ? t('careers.hub.hiringNear', { postal }) : t('careers.hub.hiringNow')}</h2>
        <p className="ox-careers-subtle">{t('careers.hub.hiringNearSub')}</p>
      </div>
      <ul className="ox-hire-grid">
        {employers.map((e) => (
          <li key={e.slug}>
            <Link className="ox-careers-panel ox-hire-card" to={`/careers/employers/${e.slug}`}>
              <EmployerLogo name={e.name} url={e.logo_url} />
              <strong>{e.name}</strong>
              <span className="ox-careers-subtle">
                {t('careers.hub.openRoles', { count: e.open_roles })}
                {e.nearest_km != null ? ` · ${t('careers.hub.km', { km: e.nearest_km })}` : ''}
                {e.has_remote_or_hybrid ? ` · ${t('careers.hub.hybridRemote')}` : ''}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
