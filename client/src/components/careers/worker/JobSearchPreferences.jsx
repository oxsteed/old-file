import { useTranslation } from 'react-i18next';

// Slice E (D-1736): the Job Search Preferences rail card. It reads the
// career profile, not the preferences endpoint (which only carries
// available-now/SMS): location is the profile place name or postal code,
// job types are the desired roles plus desired employment, status is the
// open-to-work flag. Nothing is shown when the profile has not loaded.
export default function JobSearchPreferences({ profile, onEdit }) {
  const { t } = useTranslation();
  if (!profile) return null;
  const roles = [...(profile.desired_roles || []), ...(profile.desired_employment || []).map((c) => t(`careers.path.${c}`))];
  return (
    <section className="ox-careers-panel" aria-label={t('careers.my.prefs.title')}>
      <h2>{t('careers.my.prefs.title')}</h2>
      <dl className="ox-careers-facts-list">
        <div>
          <dt>{t('careers.my.prefs.location')}</dt>
          <dd>{profile.place_name || profile.postal_code || t('careers.my.prefs.notSet')}</dd>
        </div>
        <div>
          <dt>{t('careers.my.prefs.jobTypes')}</dt>
          <dd>{roles.length ? roles.join(' · ') : t('careers.my.prefs.notSet')}</dd>
        </div>
        <div>
          <dt>{t('careers.my.prefs.status')}</dt>
          <dd>{profile.open_to_work ? t('careers.profile.openToWork') : t('careers.my.prefs.notOpen')}</dd>
        </div>
      </dl>
      <div className="ox-careers-actions">
        <button type="button" className="ox-careers-btn" onClick={onEdit} data-track="ui.351a0d8635.1">{t('careers.my.prefs.edit')}</button>
      </div>
    </section>
  );
}
