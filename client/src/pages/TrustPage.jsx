import { ClipboardCheck, Layers, MessageSquare, Shield, ShieldCheck, UserRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import ResourcesPage from '../components/resources/ResourcesPage';
import { useAuth } from '../hooks/useAuth';
import './TrustPage.css';

// D-1791: describe only verification the site actually runs. The current
// signed-in visitor's badges reflect the auth record; identity checks are
// not a guarantee of future conduct and a passed background check is only
// a signal at the time it ran. Never expose identity-document details.
const SIGNALS = [
  { key: 'identity', title: 'trust.identityLabel', body: 'trust.identityBody', icon: UserRound },
  { key: 'background', title: 'trust.backgroundTitle', body: 'trust.backgroundBody', detail: 'trust.backgroundBody2', icon: Layers },
  { key: 'reviews', title: 'trust.reviewsTitle', body: 'trust.pillarReviewsBody', icon: MessageSquare },
];

export default function TrustPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const didit = user?.didit_status || 'pending';
  const verified = didit === 'verified' || user?.id_verified === true;
  const backgroundPassed = user?.background_check_passed === true;

  return (
    <PageShell>
      <PageMeta title={t('trust.metaTitle')} description={t('trust.metaDesc')} />
      <ResourcesPage className="trust-resource">
        <header className="company-hero trust-resource__hero">
          <div className="company-hero__copy">
            <p className="trust-resource__kicker">{t('footer.trustVerification')}</p>
            <h1 className="company-heading">{t('trust.headline')}</h1>
            <p className="company-lead">{t('trust.redesignLead')}</p>
          </div>
          <img className="company-image" src="/resources-media/trust-neighbors.webp" width={626} height={237} alt="" decoding="async" fetchPriority="high" />
        </header>

        <section className="company-surface trust-resource__status" aria-labelledby="trust-status-heading">
          <h2 className="company-section-title" id="trust-status-heading">{t('trust.yourStatusTitle')}</h2>
          {user ? (
            <>
              <div className="trust-resource__status-content">
                {verified ? (
                  <ShieldCheck className="trust-resource__status-icon" size={44} strokeWidth={1.7} aria-hidden="true" />
                ) : (
                  <Shield className="trust-resource__status-icon" size={44} strokeWidth={1.7} aria-hidden="true" />
                )}
                <div className="trust-resource__status-details">
                  <div className="trust-resource__badges">
                    <span className={`trust-resource__badge${verified ? ' trust-resource__badge--success' : ''}`}>
                      {t(verified ? 'trust.verifiedBadge' : 'trust.notVerifiedBadge')}
                    </span>
                    <span className={`trust-resource__badge${backgroundPassed ? ' trust-resource__badge--success' : ''}`}>
                      {t(backgroundPassed ? 'trust.backgroundPassed' : 'trust.backgroundNotPassed')}
                    </span>
                  </div>
                  <p className="company-copy">{t('trust.yourStatusBody')}</p>
                </div>
              </div>
              <Link className="company-button company-button--primary trust-resource__status-action" to="/upgrade">
                {t('trust.upgradeCta')}
              </Link>
            </>
          ) : (
            <>
              <div className="trust-resource__status-content">
                <Shield className="trust-resource__status-icon" size={44} strokeWidth={1.7} aria-hidden="true" />
                <p className="trust-resource__guest-status">{t('trust.guestStatus')}</p>
              </div>
              <Link className="company-button company-button--primary trust-resource__status-action" to="/login?next=%2Ftrust">
                {t('nav.signIn')}
              </Link>
            </>
          )}
        </section>

        <section className="company-surface trust-resource__signals" aria-label={t('footer.trustVerification')}>
          <div className="company-three">
            {SIGNALS.map(({ key, title, body, detail, icon: Icon }) => (
              <article className="company-column company-pair trust-resource__signal" key={key}>
                <Icon className="company-accent-icon" size={34} strokeWidth={1.8} aria-hidden="true" />
                <div>
                  <h2 className="company-card-title">{t(title)}</h2>
                  <p className="company-copy">{t(body)}</p>
                  {detail && <p className="company-copy trust-resource__additional">{t(detail)}</p>}
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="company-surface trust-resource__look-for" aria-labelledby="trust-look-heading">
          <h2 className="company-section-title" id="trust-look-heading">{t('trust.knowWhatTitle')}</h2>
          <div className="trust-resource__checks">
            <article className="company-column company-pair trust-resource__signal">
              <ShieldCheck className="company-accent-icon" size={38} strokeWidth={1.8} aria-hidden="true" />
              <div>
                <h3 className="company-card-title">{t('trust.pillarIdentityTitle')}</h3>
                <p className="company-copy">{t('trust.pillarIdentityBody')}</p>
                <p className="company-copy trust-resource__additional">{t('trust.identityBody2')}</p>
              </div>
            </article>
            <article className="company-column company-pair trust-resource__signal">
              <ClipboardCheck className="company-accent-icon" size={38} strokeWidth={1.8} aria-hidden="true" />
              <div>
                <h3 className="company-card-title">{t('trust.workLabel')}</h3>
                <p className="company-copy">{t('trust.reviewsBody')}</p>
                <p className="company-copy trust-resource__additional">{t('trust.reviewsBody2')}</p>
              </div>
            </article>
          </div>
        </section>

        <section className="company-surface trust-resource__safety" aria-labelledby="trust-safety-heading">
          <h2 className="company-section-title" id="trust-safety-heading">{t('trust.safetyPrompt')}</h2>
          <div className="trust-resource__safety-copy">
            <p className="company-copy">{t('trust.safetySummary')}</p>
            <p className="company-copy trust-resource__additional">{t('trust.pillarSupportBody')}</p>
          </div>
          <div className="company-actions trust-resource__safety-actions">
            <Link className="company-button company-button--primary" to="/safety">{t('trust.safetyCta')}</Link>
            <Link className="company-button" to="/support/report">{t('trust.reportCta')}</Link>
          </div>
        </section>
      </ResourcesPage>
    </PageShell>
  );
}
