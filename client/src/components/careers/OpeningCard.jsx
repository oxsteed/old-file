import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { formatPayRange, localizedOpening } from '../../features/careers/careersModel';
import { initials, logoTone, postedAgo } from '../../features/careers/marketplaceModel';

/** Employer logo, or coloured initials when the employer has none. */
export function EmployerLogo({ name, url }) {
  if (url) return <img className="ox-job-logo" src={url} alt="" loading="lazy" />;
  return <span className={`ox-job-logo ox-job-logo-c${logoTone(name)}`} aria-hidden="true">{initials(name)}</span>;
}

/** One line of context: why it matched, else the schedule, else the opening text. */
function summaryLine(o, match, t) {
  if (match?.reasons?.length) return match.reasons.map((r) => t(`careers.match.${r}`)).join(' · ');
  if (o.schedule_summary) return o.schedule_summary;
  const first = String(o.description || '').split('\n').find((l) => l.trim());
  return first ? first.trim().slice(0, 140) : '';
}

export default function OpeningCard({
  opening, promoted = false, match = null, applied = false, onQuickApply = null,
}) {
  const { t, i18n } = useTranslation();
  const o = localizedOpening(opening, i18n.language);
  const pay = formatPayRange(o, i18n.language);
  const km = match?.distance_km ?? o.distance_km;
  const place = o.city || o.country_code || t('careers.remoteWorldwide');
  const line = summaryLine(o, match, t);
  const canQuick = Boolean(onQuickApply) && o.quick_apply_eligible !== false;
  const foot = match
    ? t('careers.hub.bestMatch')
    : t('careers.hub.posted', { when: postedAgo(o.published_at || o.created_at, i18n.language) });

  return (
    <article className="ox-careers-card ox-job" data-career-opening-id={o.id}>
      <div className="ox-job-top">
        <header className="ox-job-head">
          <EmployerLogo name={o.employer_name} url={o.employer_logo_url} />
          <div>
            <p className="ox-careers-kicker ox-job-employer">
              {o.employer_name}
              {o.employer_verified ? <> · <span className="ox-job-verified">{t('careers.verifiedEmployer')}</span></> : null}
            </p>
            <h2 className="ox-careers-card-title ox-job-title">
              <Link to={`/careers/${o.id}`}>{o.title}</Link>
            </h2>
          </div>
        </header>

        {pay ? (
          <p className="ox-job-pay">
            {pay} <span>{t(`careers.period.${o.compensation_period}`)}</span>
          </p>
        ) : null}
      </div>

      <p className="ox-careers-subtle ox-job-where">
        {km != null ? <><strong>{t('careers.hub.km', { km })}</strong> · </> : null}
        {place}
      </p>
      {line ? <p className="ox-job-line">{line}</p> : null}

      <div className="ox-careers-meta ox-job-chips">
        {promoted ? <span className="ox-careers-chip warn">{t('careers.promoted')}</span> : null}
        {o.same_day_hire ? <span className="ox-careers-chip ok">{t('careers.mk.badges.sameDay')}</span> : null}
        {o.urgently_hiring ? <span className="ox-careers-chip warn">{t('careers.mk.badges.urgent')}</span> : null}
        <span className="ox-careers-chip">{t(`careers.workplace.${o.workplace_type}`)}</span>
        {o.path_stage ? <span className="ox-careers-chip">{t(`careers.path.${o.path_stage}`)}</span> : null}
        {o.sponsorship_available ? <span className="ox-careers-chip">{t('careers.mk.search.flags.sponsorship')}</span> : null}
        {o.allow_guest_applications ? <span className="ox-careers-chip">{t('careers.hub.guestApply')}</span> : null}
        {o.via_agency ? <span className="ox-careers-chip">{t('careers.mk.badges.viaAgency')}</span> : null}
        {o.background_check_required ? <span className="ox-careers-chip">{t('careers.hub.bgAfterOffer')}</span> : null}
        {o.employer_model === 'oxsteed_eor' ? <span className="ox-careers-chip">{t('careers.eorBadge')}</span> : null}
        {o.reviews_blind ? <span className="ox-careers-chip">{t('careers.hub.blindReview')}</span> : null}
        {o.employer_response_days ? <span className="ox-careers-chip">{t('careers.mk.badges.responds', { count: o.employer_response_days })}</span> : null}
      </div>

      <footer className="ox-job-foot">
        <span className="ox-careers-subtle">{foot}</span>
        {applied ? (
          <span className="ox-job-action done" role="status">{t('careers.hub.appliedCheck')}</span>
        ) : canQuick ? (
          <button type="button" className="ox-job-action" onClick={() => onQuickApply(o)} data-track="ui.ebe115b876.1">
            {t('careers.hub.quickApply')}
          </button>
        ) : (
          <Link className="ox-job-action" to={`/careers/${o.id}`}>{t('careers.viewRole')}</Link>
        )}
      </footer>
    </article>
  );
}
