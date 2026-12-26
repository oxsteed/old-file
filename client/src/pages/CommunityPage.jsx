import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Briefcase, ClipboardCheck, Flag, HeartHandshake, Layers3, LockKeyhole, UsersRound } from 'lucide-react';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import ResourcesPage from '../components/resources/ResourcesPage';
import './CommunityPage.css';

const RESOURCE_CARDS = [
  { key: 'helpers', icon: UsersRound, to: '/helpers', cta: 'community.resources.helpersCta' },
  { key: 'offer', icon: ClipboardCheck, to: '/post-job', cta: 'community.postJob' },
  { key: 'careers', icon: Briefcase, to: '/careers', cta: 'community.resources.careersCta' },
  { key: 'learn', icon: Layers3, to: '/learn', cta: 'community.resources.learnCta' },
];

/** A local resource hub, not an invented board, feed, or post composer.
    Every entry point links to an existing OxSteed surface. */
export default function CommunityPage() {
  const { t } = useTranslation();
  return (
    <PageShell>
      <PageMeta title={t('community.metaTitle')} description={t('community.metaDesc')} />
      <ResourcesPage className="community-resources">
        <section className="company-hero community-hero" aria-labelledby="community-title">
          <div className="company-hero__copy">
            <p className="community-kicker">{t('community.resources.kicker')}</p>
            <h1 className="company-heading" id="community-title">{t('community.resources.headline')}</h1>
            <p className="company-lead">{t('community.resources.lead')}</p>
          </div>
          <img className="company-image community-hero-image" src="/resources-media/community-neighborhood.webp" width="627" height="255" alt="" decoding="async" loading="eager" fetchPriority="high" />
        </section>

        <section className="community-resource-grid" aria-label={t('community.resources.kicker')}>
          {RESOURCE_CARDS.map(({ key, icon: Icon, to, cta }) => (
            <article className="company-surface community-resource-card" key={key}>
              <Icon className="company-accent-icon" size={45} strokeWidth={1.7} aria-hidden="true" />
              <div className="community-card-copy">
                <h2 className="company-section-title">{t(`community.resources.${key}Title`)}</h2>
                <p className="company-copy">{t(`community.resources.${key}Body`)}</p>
                {key === 'offer' ? (
                  <Link className="company-button company-button--primary" to="/post-job">{t(cta)}</Link>
                ) : (
                  <Link className="company-button company-button--primary" to={to}>{t(cta)}</Link>
                )}
              </div>
            </article>
          ))}
        </section>

        <section className="company-surface community-stories" aria-labelledby="community-stories-title">
          <h2 className="company-section-title" id="community-stories-title">{t('community.resources.storiesTitle')}</h2>
          <p className="company-copy">{t('community.resources.storiesBody')}</p>
          <Link className="company-button" to="/blog">{t('community.resources.storiesCta')}</Link>
        </section>

        <section className="company-surface community-welcome" aria-labelledby="community-welcome-title">
          <h2 className="company-section-title" id="community-welcome-title">{t('community.resources.welcomeTitle')}</h2>
          <div className="community-welcome-pair">
            <LockKeyhole className="company-accent-icon" size={30} strokeWidth={1.7} aria-hidden="true" />
            <div>
              <Link className="community-welcome-link" to="/privacy">{t('community.resources.privacyTitle')}</Link>
              <p className="company-copy">{t('community.resources.privacyBody')}</p>
            </div>
          </div>
          <div className="community-welcome-pair">
            <HeartHandshake className="company-accent-icon" size={30} strokeWidth={1.7} aria-hidden="true" />
            <div>
              <a className="community-welcome-link" href="#community-guidelines">{t('community.resources.respectTitle')}</a>
              <p className="company-copy">{t('community.resources.respectBody')}</p>
            </div>
          </div>
          <div className="community-welcome-pair">
            <Flag className="company-accent-icon" size={30} strokeWidth={1.7} aria-hidden="true" />
            <div>
              <Link className="community-welcome-link" to="/support/report">{t('community.resources.reportTitle')}</Link>
              <p className="company-copy">{t('community.resources.reportBody')}</p>
            </div>
          </div>
        </section>

        <section className="company-section community-about-resources" aria-labelledby="community-about-title">
          <h2 className="company-section-title" id="community-about-title">{t('community.resources.aboutTitle')}</h2>
          <p className="company-copy">{t('community.resources.aboutBody')}</p>
          <Link className="company-text-link" to="/discover">{t('community.findHelp')} <ArrowRight size={18} className="company-icon-rtl" aria-hidden="true" /></Link>
        </section>

        <section className="company-section community-guidelines" id="community-guidelines" aria-labelledby="community-guidelines-title">
          <h2 className="company-section-title" id="community-guidelines-title">{t('community.sections.guidelines.title')}</h2>
          <ul>
            {[1, 2, 3].map((n) => <li key={n}>{t(`community.sections.guidelines.item${n}`)}</li>)}
          </ul>
        </section>
      </ResourcesPage>
    </PageShell>
  );
}
