import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getJobsForYou } from '../../api/careers';
import OpeningCard from './OpeningCard';
import SectionLoadError from '../SectionLoadError';

/**
 * Top three matches for a signed-in worker (same scoring as the My careers
 * Growth tab). Promoted roles never enter this list; the server guarantees it.
 */
export default function JobsForYouStrip({ user, applied, onQuickApply }) {
  const { t } = useTranslation();
  const [state, setState] = useState({ rows: [], needsPostal: false });
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let alive = true;
    if (!user) { setState({ rows: [], needsPostal: false }); return undefined; }
    getJobsForYou()
      .then((d) => { if (alive) { setState({ rows: (d.openings || []).slice(0, 3), needsPostal: Boolean(d.needs_postal_code) }); setLoadError(false); } })
      .catch(() => { if (alive) setLoadError(true); });
    return () => { alive = false; };
  }, [user, retry]);

  if (!user) return null;
  if (loadError) return <section className="ox-careers-section ox-hub-section" aria-label={t('careers.jobsForYou.title')}><SectionLoadError compact onRetry={() => setRetry((n) => n + 1)} /></section>;
  if (!state.rows.length && !state.needsPostal) return null;
  return (
    <section className="ox-careers-section ox-hub-section" aria-label={t('careers.jobsForYou.title')}>
      <div className="ox-careers-row ox-section-head">
        <h2>{t('careers.jobsForYou.title')}</h2>
        <p className="ox-careers-subtle">{t('careers.jobsForYou.intro')}</p>
      </div>
      {state.needsPostal ? (
        <p className="ox-careers-panel">
          {t('careers.jobsForYou.needsPostal')}{' '}
          <Link className="ox-careers-btn" to="/careers/me">{t('careers.jobsForYou.editProfile')}</Link>
        </p>
      ) : (
        <div className="ox-careers-grid ox-careers-grid-3">
          {state.rows.map((row) => (
            <OpeningCard key={row.id} opening={row} match={row.match} applied={applied.has(row.id)} onQuickApply={onQuickApply} />
          ))}
        </div>
      )}
    </section>
  );
}
