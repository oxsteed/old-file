import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import InfoAccordion from '../components/InfoAccordion';
import '../styles/FooterPages.css';

const SECTIONS = ['about', 'contact', 'brand', 'releases'];

/** Press & Newsroom (D-1783): what OxSteed is, the press contact, and an
    honest empty state for releases — no release is invented, and the
    releases section says plainly that none have been published yet. */
export default function PressPage() {
  const { t } = useTranslation();
  const items = SECTIONS.map((key) => ({
    id: key,
    title: t(`press.sections.${key}.title`),
    body: (
      <>
        <p>{t(`press.sections.${key}.body`)}</p>
        {key === 'contact' && (
          <p>
            <a href="mailto:support@oxsteed.com">support@oxsteed.com</a>
          </p>
        )}
        {key === 'releases' && (
          <div className="ox-info-empty">
            <p>{t('press.sections.releases.empty')}</p>
          </div>
        )}
      </>
    ),
  }));

  return (
    <PageShell>
      <PageMeta title={t('press.metaTitle')} description={t('press.metaDesc')} />
      <div className="ox-info">
        <p className="ox-info-eyebrow">{t('press.kicker')}</p>
        <h1>{t('press.title')}</h1>
        <p className="ox-info-lead">{t('press.lead')}</p>
        <InfoAccordion items={items} ariaLabel={t('press.title')} />
        <div className="ox-info-actions">
          <Link className="ox-info-btn primary" to="/about">{t('press.aboutOxsteed')}</Link>
          <a className="ox-info-btn" href="mailto:support@oxsteed.com">{t('press.contactPress')}</a>
        </div>
      </div>
    </PageShell>
  );
}
