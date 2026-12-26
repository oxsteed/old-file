import { FileText } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import CompanyPage, { CompanyImage } from '../components/company/CompanyPage';
import OxSteedIcon from '../components/OxSteedIcon';
import '../styles/CompanyEditorial.css';

const mainStreetImage = '/company-media/press-main-street-v1.webp';

/** Press & Newsroom (D-1783): company facts, a direct press contact, genuine
 * brand identity, and an honest empty state until releases are published.
 */
export default function PressPage() {
  const { t } = useTranslation();
  return (
    <PageShell>
      <PageMeta title={t('press.metaTitle')} description={t('press.metaDesc')} />
      <CompanyPage className="company-press">
        <header className="company-title-block">
          <h1 className="company-heading">{t('press.title')}</h1>
          <p className="company-lead">{t('press.lead')}</p>
        </header>

        <div className="company-press__grid">
          <section className="company-surface company-press__about" aria-labelledby="press-about-heading">
            <h2 className="company-section-title" id="press-about-heading">{t('press.sections.about.title')}</h2>
            <p className="company-copy">{t('press.sections.about.body')}</p>
            <CompanyImage
              className="company-press__image"
              src={mainStreetImage}
              width={721}
              height={309}
              loading="eager"
            />
          </section>

          <div className="company-press__side">
            <section className="company-surface" aria-labelledby="press-contact-heading">
              <h2 className="company-section-title" id="press-contact-heading">{t('press.sections.contact.title')}</h2>
              <p className="company-copy">{t('press.sections.contact.body')}</p>
              <a className="company-text-link company-press__email" href="mailto:support@oxsteed.com">
                <bdi>support@oxsteed.com</bdi>
              </a>
              <div className="company-actions">
                <a className="company-button company-button--primary" href="mailto:support@oxsteed.com">
                  {t('press.contactPress')}
                </a>
              </div>
            </section>

            <section className="company-surface" aria-labelledby="press-brand-heading">
              <h2 className="company-section-title" id="press-brand-heading">{t('press.sections.brand.title')}</h2>
              <div className="company-press__brand">
                <OxSteedIcon size={80} />
                <span>OxSteed</span>
              </div>
              <p className="company-copy">{t('press.sections.brand.body')}</p>
            </section>
          </div>
        </div>

        <section className="company-section company-press__releases" aria-labelledby="press-releases-heading">
          <h2 className="company-section-title" id="press-releases-heading">{t('press.sections.releases.title')}</h2>
          <div className="company-surface company-empty company-press__empty">
            <FileText className="company-accent-icon" size={48} strokeWidth={1.6} aria-hidden="true" />
            <h3 className="company-press__empty-title">{t('press.sections.releases.empty')}</h3>
            <p className="company-copy">{t('press.sections.releases.body')}</p>
            <div className="company-actions">
              <Link className="company-button" to="/about">{t('press.aboutOxsteed')}</Link>
            </div>
          </div>
        </section>
      </CompanyPage>
    </PageShell>
  );
}
