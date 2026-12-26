import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  Building2,
  CalendarDays,
  ChevronRight,
  Layers3,
  Mail,
  MessageSquare,
  ShieldCheck,
  UsersRound,
  UserRound,
  Wrench,
} from 'lucide-react';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import CompanyPage, { CompanyImage } from '../components/company/CompanyPage';
import OxsteedAnimatedLogo from '../components/OxsteedAnimatedLogo';
import './about.css';

const neighborhood = '/company-media/about-neighborhood-v1.webp';

const PILLARS = [
  { key: 'people', icon: UsersRound },
  { key: 'clarity', icon: Layers3 },
  { key: 'ownership', icon: ShieldCheck },
];

const JOURNEY = ['start', 'coordinate', 'followThrough'] as const;

const ROLES = [
  { key: 'customer', icon: UserRound, to: '/post-job' },
  { key: 'helper', icon: Wrench, to: '/jobs' },
  { key: 'business', icon: Building2, to: '/business-hub' },
];

export default function AboutPage() {
  const { t } = useTranslation();

  return (
    <PageShell>
      <PageMeta
        title={t('aboutPage.title')}
        description={t('aboutPage.experience.metaDescription')}
      />
      <CompanyPage className="company-about">
        <section className="company-hero about-hero" aria-labelledby="about-title">
          <div className="company-hero__copy">
            <p className="about-kicker">{t('aboutPage.experience.eyebrow')}</p>
            <h1 className="company-heading" id="about-title">{t('aboutPage.experience.title')}</h1>
            <p className="company-lead">{t('aboutPage.experience.intro')}</p>
            <div className="company-actions">
              <Link className="company-button company-button--primary about-primary" to="/how-it-works">
                {t('aboutPage.experience.primaryCta')}
              </Link>
              <Link className="company-button about-outline" to="/join">
                {t('aboutPage.experience.secondaryCta')}
              </Link>
            </div>
          </div>
          <CompanyImage src={neighborhood} width={665} height={322} loading="eager" fetchPriority="high" />
        </section>

        <div className="about-editorial">
          <section className="about-pillars" aria-labelledby="about-pillars-title">
            <p className="about-kicker">{t('aboutPage.experience.pillarsKicker')}</p>
            <h2 className="company-section-title" id="about-pillars-title">{t('aboutPage.experience.pillarsTitle')}</h2>
            <div className="company-three about-pillar-grid">
              {PILLARS.map(({ key, icon: Icon }) => (
                <article className="company-column company-pair" key={key}>
                  <Icon className="company-accent-icon" size={36} strokeWidth={1.7} aria-hidden="true" />
                  <div className="about-column-copy">
                    <h3>{t(`aboutPage.experience.pillars.${key}.title`)}</h3>
                    <p>{t(`aboutPage.experience.pillars.${key}.body`)}</p>
                  </div>
                </article>
              ))}
            </div>
          </section>

          <section className="company-section about-journey" aria-labelledby="about-journey-title">
            <p className="about-kicker">{t('aboutPage.experience.journeyKicker')}</p>
            <h2 className="company-section-title" id="about-journey-title">{t('aboutPage.experience.journeyTitle')}</h2>
            <p className="company-copy about-section-intro">{t('aboutPage.experience.journeyDescription')}</p>
            <ol className="company-three about-journey-grid">
              {JOURNEY.map((key, index) => (
                <li className="company-pair about-journey-step" key={key}>
                  <span className="company-number" aria-hidden="true">{index + 1}</span>
                  <div className="about-column-copy">
                    <h3 className="company-card-title">{t(`aboutPage.experience.journey.${key}.label`)}</h3>
                    <p className="about-step-title">{t(`aboutPage.experience.journey.${key}.title`)}</p>
                    <p className="company-copy">{t(`aboutPage.experience.journey.${key}.body`)}</p>
                  </div>
                  {index < JOURNEY.length - 1 && (
                    <ArrowRight className="about-step-arrow company-icon-rtl" size={20} aria-hidden="true" />
                  )}
                </li>
              ))}
            </ol>
          </section>

          <section className="about-roles" aria-labelledby="about-roles-title">
            <p className="about-kicker">{t('aboutPage.experience.offerKicker')}</p>
            <h2 className="company-section-title" id="about-roles-title">{t('aboutPage.experience.offerTitle')}</h2>
            <p className="company-copy about-section-intro">{t('aboutPage.experience.offerDescription')}</p>
            <div className="company-three about-role-grid">
              {ROLES.map(({ key, icon: Icon, to }) => (
                <Link className="company-surface about-role-card" to={to} key={key}>
                  <Icon className="company-accent-icon" size={34} strokeWidth={1.7} aria-hidden="true" />
                  <div className="about-column-copy">
                    <h3 className="company-card-title">{t(`aboutPage.experience.roles.${key}.title`)}</h3>
                    <p className="company-copy">{t(`aboutPage.experience.roles.${key}.body`)}</p>
                    <span className="about-role-card__link">{t(`aboutPage.experience.roles.${key}.cta`)}</span>
                  </div>
                  <ChevronRight className="company-icon-rtl" size={22} aria-hidden="true" />
                </Link>
              ))}
            </div>
          </section>

          <section className="company-section about-trust" aria-labelledby="about-trust-title">
            <p className="about-kicker">{t('aboutPage.experience.trustKicker')}</p>
            <h2 className="company-section-title" id="about-trust-title">{t('aboutPage.experience.trustTitle')}</h2>
            <div className="about-trust-rule" aria-hidden="true" />
            <p className="company-copy">{t('aboutPage.experience.trustBody')}</p>
            <p className="company-copy about-trust-note">{t('aboutPage.experience.trustNote')}</p>
          </section>
        </div>

        <div className="company-surface about-connection" role="group" aria-label={t('aboutPage.experience.visualAria')}>
          <div className="about-connection-main">
            <OxsteedAnimatedLogo size={40} variant="full" />
            <div>
              <h2 className="company-card-title">{t('aboutPage.experience.visualTitle')}</h2>
              <p className="company-copy">{t('aboutPage.experience.visualDetail')}</p>
            </div>
          </div>
          <div className="about-connection-badges">
            <span><CalendarDays size={17} aria-hidden="true" />{t('aboutPage.experience.visualBadgeOne')}</span>
            <span><MessageSquare size={17} aria-hidden="true" />{t('aboutPage.experience.visualBadgeTwo')}</span>
          </div>
        </div>

        <section className="company-section about-contact" aria-labelledby="about-contact-title">
          <div>
            <p className="about-kicker">{t('aboutPage.experience.contactKicker')}</p>
            <h2 className="company-section-title" id="about-contact-title">{t('aboutPage.experience.contactTitle')}</h2>
            <p className="company-copy">{t('aboutPage.experience.contactBody')}</p>
          </div>
          <div className="about-contact-links">
            <a className="company-text-link" href="mailto:support@oxsteed.com" data-track="ui.1b4935bebe.1"><Mail size={17} aria-hidden="true" /> <bdi>support@oxsteed.com</bdi></a>
            <a className="company-text-link" href="https://oxsteed.com" data-track="ui.1b4935bebe.2"><ArrowRight className="company-icon-rtl" size={17} aria-hidden="true" /> <bdi>oxsteed.com</bdi></a>
            <p className="company-copy">{t('aboutPage.experience.legalNote')}</p>
          </div>
        </section>
      </CompanyPage>
    </PageShell>
  );
}
