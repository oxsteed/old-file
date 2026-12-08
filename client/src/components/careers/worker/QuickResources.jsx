import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

// Slice E (D-1736): Quick Resources. Only links to real pages: How OxSteed
// Hiring Works and the Interview Prep Guide. The picture's third row,
// Verified History FAQ, has no page behind it, so it is omitted rather
// than linked to a destination it does not describe.
export default function QuickResources() {
  const { t } = useTranslation();
  return (
    <section className="ox-careers-panel" aria-label={t('careers.my.resources.title')}>
      <h2>{t('careers.my.resources.title')}</h2>
      <ul className="ox-careers-list">
        <li><Link className="ox-careers-link" to="/how-it-works">{t('careers.my.resources.howItWorks')}</Link></li>
        <li><Link className="ox-careers-link" to="/careers/interview-tips">{t('careers.my.resources.interviewPrep')}</Link></li>
      </ul>
    </section>
  );
}
