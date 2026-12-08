import { useTranslation } from 'react-i18next';
import { Empty, Loading, LoadError, Notice } from '../ui';
import OpeningCard from '../OpeningCard';

// Slice E (D-1734): the Recommended Roles dashboard section. It uses the
// same getJobsForYou data as the jobs tab, passed in from the page load so
// the dashboard and the tab never disagree; the heading carries no
// location literal, and the "Based on" line only appears when the profile
// has a place name.
export default function RecommendedRoles({ jobs, placeName, onEditProfile }) {
  const { t } = useTranslation();
  return (
    <section className="ox-careers-section" aria-label={t('careers.my.recommended.title')}>
      <h2>{t('careers.my.recommended.title')}</h2>
      {placeName ? <p className="ox-careers-subtle">{t('careers.my.recommended.basedOn', { place: placeName })}</p> : null}
      {jobs.loading && !jobs.data ? <Loading /> : null}
      <LoadError error={jobs.error} onRetry={jobs.reload} />
      {jobs.data?.needs_postal_code ? (
        <Notice>
          {t('careers.jobsForYou.needsPostal')}{' '}
          <button type="button" className="ox-careers-btn" onClick={onEditProfile} data-track="ui.27f4b74626.1">{t('careers.jobsForYou.editProfile')}</button>
        </Notice>
      ) : null}
      {jobs.data && !jobs.data.needs_postal_code && !jobs.data.openings?.length ? <Empty>{t('careers.jobsForYou.empty')}</Empty> : null}
      <div className="ox-careers-grid">
        {(jobs.data?.openings || []).map((o) => <OpeningCard key={o.id} opening={o} match={o.match} />)}
      </div>
    </section>
  );
}
