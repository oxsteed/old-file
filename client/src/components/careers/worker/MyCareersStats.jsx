import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ACTIVE_STAGES, applicationStageStep } from '../../../features/careers/careersModel';

const TERMINAL_STAGES = ['hired', 'rejected', 'withdrawn', 'offer_declined', 'closed_unfilled'];
const STEP_LABELS = ['stepApplied', 'stepScreening', 'stepInterview', 'stepOffer'];

function isPending(inv) {
  return ['sent', 'viewed'].includes(inv.status) && new Date(inv.expires_at) > new Date();
}

// Slice E (D-1732): the dashboard stat cards row. Every number comes from
// a page-level load; a card whose data failed to load renders without its
// value line rather than showing a zero it cannot prove.
export default function MyCareersStats({ apps, invitations, tracker, alerts, facts }) {
  const { t } = useTranslation();
  const applications = Array.isArray(apps) ? apps : null;
  const invites = Array.isArray(invitations) ? invitations : null;
  const saved = tracker && Array.isArray(tracker.saved) ? tracker.saved.length : null;
  const alertCount = Array.isArray(alerts) ? alerts.length : null;
  const factCount = Array.isArray(facts) ? facts.length : null;

  const active = applications ? applications.filter((a) => ACTIVE_STAGES.includes(a.stage)).length : null;
  const completed = applications ? applications.filter((a) => TERMINAL_STAGES.includes(a.stage)).length : null;
  const step = applications ? applicationStageStep(applications) : -1;
  const pending = invites ? invites.filter(isPending).length : null;
  const archived = invites && pending != null ? invites.length - pending : null;

  return (
    <div className="ox-careers-stats" aria-label={t('careers.my.title')}>
      <article className="ox-careers-panel ox-careers-stat">
        <h2>{t('careers.my.stats.applications')}</h2>
        {active != null ? (
          <p className="ox-careers-stat-value">
            {active === 0 && completed === 0
              ? t('careers.my.stats.applicationsValueNone')
              : t('careers.my.stats.applicationsValue', { active, completed })}
          </p>
        ) : <p className="ox-careers-stat-value">—</p>}
        {applications && applications.length > 0 ? <ol className="ox-careers-stepper">
          {STEP_LABELS.map((key, i) => (
            <li key={key} className={`ox-careers-step${step >= i ? ' reached' : ''}`}>
              <span className="ox-careers-step-dot" aria-hidden="true" />
              <span>{t(`careers.my.stats.${key}`)}</span>
            </li>
          ))}
        </ol> : null}
        <p className="ox-careers-subtle">
          {t('careers.my.stats.readyToApply')}{' '}
          <Link className="ox-careers-link" to="/careers">{t('careers.browseRoles')}</Link>
        </p>
      </article>

      <article className="ox-careers-panel ox-careers-stat">
        <h2>{t('careers.my.stats.invitations')}</h2>
        {pending != null ? (
          <p className="ox-careers-stat-value">{t('careers.my.stats.invitationsValue', { pending, archived })}</p>
        ) : <p className="ox-careers-stat-value">—</p>}
        <p className="ox-careers-subtle">{t('careers.my.stats.invitationsHint')}</p>
      </article>

      <article className="ox-careers-panel ox-careers-stat">
        <h2>{t('careers.my.stats.saved')}</h2>
        {saved != null && alertCount != null ? (
          <p className="ox-careers-stat-value">{t('careers.my.stats.savedValue', { saved, alerts: alertCount })}</p>
        ) : <p className="ox-careers-stat-value">—</p>}
      </article>

      <article className="ox-careers-panel ox-careers-stat">
        <h2>{t('careers.my.stats.history')}</h2>
        {factCount != null ? (
          <p className="ox-careers-stat-value">
            {factCount === 0
              ? t('careers.my.stats.historyEmpty')
              : t('careers.my.stats.historyValue', { count: factCount })}
          </p>
        ) : <p className="ox-careers-stat-value">—</p>}
        <p className="ox-careers-subtle">{t('careers.my.stats.historyHint')}</p>
      </article>
    </div>
  );
}
