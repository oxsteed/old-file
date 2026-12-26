import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getCareerWorkSummary } from '../../api/careers';
import SectionLoadError from '../SectionLoadError';

/**
 * "Your verified work profile is helping you get hired". Shows only what the
 * worker already shares with employers (the server drops hidden facts), and
 * stays out of the way when there is nothing to show; a failed call
 * is named with retry (D-3141), never rendered as no profile.
 */
export default function WorkProfileBanner({ user, profilePath = "/careers/me" }) {
  const { t } = useTranslation();
  const [summary, setSummary] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let alive = true;
    if (!user) { setSummary(null); return undefined; }
    getCareerWorkSummary().then((s) => { if (alive) { setSummary(s); setLoadError(false); } }).catch(() => { if (alive) setLoadError(true); });
    return () => { alive = false; };
  }, [user, retry]);

  if (loadError && !summary) return <section className="ox-careers-panel ox-profile-banner" aria-label={t('careers.hub.profile.title')}><SectionLoadError compact onRetry={() => setRetry((n) => n + 1)} /></section>;
  if (!summary) return null;
  const chips = [];
  if (summary.completed_jobs > 0) chips.push(t('careers.hub.profile.completedJobs', { count: summary.completed_jobs }));
  if (summary.rating) chips.push(t('careers.hub.profile.rating', { avg: summary.rating.average.toFixed(1) }));
  if (summary.on_time_pct != null) chips.push(t('careers.hub.profile.onTime', { pct: summary.on_time_pct }));
  (summary.certificates || []).forEach((c) => chips.push(c.title));
  if (summary.id_verified) chips.push(t('careers.hub.profile.idVerified'));
  if (!chips.length) return null;

  return (
    <section className="ox-careers-panel ox-profile-banner" aria-label={t('careers.hub.profile.title')}>
      <div>
        <h2>{t('careers.hub.profile.title')}</h2>
        <p className="ox-careers-subtle">{t('careers.hub.profile.body')}</p>
        <ul className="ox-profile-chips">
          {chips.map((c) => <li key={c} className="ox-careers-chip ok">{c}</li>)}
        </ul>
      </div>
      <Link className="ox-careers-btn" to={profilePath}>{t('careers.hub.profile.open')}</Link>
    </section>
  );
}
