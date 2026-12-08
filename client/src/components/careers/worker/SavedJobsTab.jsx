import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getCareerTracker, setSavedCareerJobStatus, unsaveCareerJob } from '../../../api/careers';
import { ActionButton, Loading, LoadError, useLoad } from '../ui';
import { formatDate, formatPayRange } from '../../../features/careers/careersModel';
import DashboardEmptyState from './DashboardEmptyState';

// Slice E (D-1733): the Saved Jobs tab. It reads getCareerTracker, the
// same source the old tracker tab used for saved jobs, so no new endpoint
// exists: saved rows plus archived rows, with the same actions (apply now,
// archive/restore, unsave).
export default function SavedJobsTab() {
  const { t, i18n } = useTranslation();
  const data = useLoad(() => getCareerTracker(), []);
  if (data.loading && !data.data) return <Loading />;
  if (data.error) return <LoadError error={data.error} onRetry={data.reload} />;
  const { saved = [], archived = [] } = data.data || {};
  if (!saved.length && !archived.length) {
    return (
      <DashboardEmptyState title={t('careers.my.empty.noSavedTitle')} body={t('careers.my.empty.noSavedBody')} />
    );
  }
  const savedRow = (s, isArchived) => (
    <article key={s.opening_id} className="ox-careers-panel">
      <div className="ox-careers-row">
        <div>
          <Link to={`/careers/${s.opening_id}`}><strong>{s.title}</strong></Link>
          <p className="ox-careers-subtle">{s.employer_name} · {formatPayRange(s, i18n.language)} {t(`careers.period.${s.compensation_period}`)} · {t('careers.mk.tracker.savedOn', { date: formatDate(s.saved_at, i18n.language) })}</p>
        </div>
        {s.applied ? <span className="ox-careers-chip ok">{t('careers.mk.tracker.applied')}</span> : null}
        {s.opening_status !== 'open' ? <span className="ox-careers-chip warn">{t(`careers.openingStatus.${s.opening_status}`)}</span> : null}
      </div>
      <div className="ox-careers-actions">
        {!s.applied && s.opening_status === 'open' ? <Link className="ox-careers-btn primary" to={`/careers/${s.opening_id}`}>{t('careers.mk.tracker.applyNow')}</Link> : null}
        <ActionButton onClick={async () => { await setSavedCareerJobStatus(s.opening_id, isArchived ? 'saved' : 'archived'); data.reload(); }}>
          {isArchived ? t('careers.mk.tracker.restore') : t('careers.mk.tracker.archive')}
        </ActionButton>
        <ActionButton danger onClick={async () => { await unsaveCareerJob(s.opening_id); data.reload(); }}>{t('careers.mk.actions.unsave')}</ActionButton>
      </div>
    </article>
  );
  return (
    <div className="ox-careers-grid">
      <section className="ox-careers-section">
        <h2>{t('careers.mk.tracker.savedTitle')}</h2>
        {saved.map((s) => savedRow(s, false))}
      </section>
      {archived.length ? (
        <details className="ox-careers-section">
          <summary>{t('careers.mk.tracker.archivedTitle', { count: archived.length })}</summary>
          {archived.map((s) => savedRow(s, true))}
        </details>
      ) : null}
    </div>
  );
}
