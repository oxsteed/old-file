import { useTranslation } from 'react-i18next';
import { STRENGTH_ITEMS, profileStrength } from '../../../features/careers/careersModel';

const RADIUS = 34;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

// Slice E (D-1731): the Profile Strength ring. The percent comes from
// profileStrength() over the profile the page already loads, never a
// hardcoded value; the ring is an SVG circle whose stroke follows it.
export default function ProfileStrength({ profile, facts, onCompleteProfile }) {
  const { t } = useTranslation();
  const strength = profileStrength(profile || {}, facts || []);
  const offset = CIRCUMFERENCE * (1 - strength.percent / 100);
  return (
    <section className="ox-careers-panel" aria-label={t('careers.my.strength.title')}>
      <h2>{t('careers.my.strength.title')}</h2>
      <div className="ox-careers-ring">
        <svg viewBox="0 0 84 84" width="84" height="84" role="img" aria-label={`${strength.percent}%`}>
          <circle cx="42" cy="42" r={RADIUS} fill="none" strokeWidth="8" className="ox-careers-ring-track" />
          <circle
            cx="42" cy="42" r={RADIUS} fill="none" strokeWidth="8" strokeLinecap="round"
            className="ox-careers-ring-progress"
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={offset}
            transform="rotate(-90 42 42)"
          />
          <text x="42" y="47" textAnchor="middle" className="ox-careers-ring-text">{strength.percent}%</text>
        </svg>
        <ul className="ox-careers-check-list">
          {STRENGTH_ITEMS.map((item) => (
            <li key={item} className={strength.items[item] ? 'done' : ''}>
              {t(`careers.my.strength.${item}`)}
            </li>
          ))}
        </ul>
      </div>
      <div className="ox-careers-actions">
        <button type="button" className="ox-careers-link" onClick={onCompleteProfile} data-track="ui.66cdec8764.1">{t('careers.my.strength.completeProfile')}</button>
      </div>
    </section>
  );
}
