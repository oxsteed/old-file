import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Gift } from 'lucide-react';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import CompanyPage, { CompanyImage } from '../components/company/CompanyPage';
import ReferralPanel from '../components/ReferralPanel';
import { useAuth } from '../hooks/useAuth';
import './ReferralsPage.css';

const neighbors = '/company-media/referral-neighbors-v1.webp';

// The signed-in view reuses ReferralPanel, which reads GET /api/referrals/me.
// Guest actions remain real sign-in / account creation links.
const STEPS = ['step1', 'step2', 'step3'];

export default function ReferralsPage() {
  const { t } = useTranslation();
  const { user } = useAuth();

  return (
    <PageShell>
      <PageMeta title={t('referrals.metaTitle')} description={t('referrals.metaDesc')} />
      <CompanyPage className="company-referrals">
        <section className="company-hero referral-hero" aria-labelledby="referrals-title">
          <div className="company-hero__copy">
            <p className="referral-page-label">{t('referrals.title')}</p>
            <h1 className="company-heading" id="referrals-title">{t('referrals.heroHeadline')}</h1>
            <p className="company-lead">{t('referrals.lead')}</p>
            {!user && (
              <>
                <div className="company-actions referral-hero-actions">
                  <Link className="company-button company-button--primary" to="/login">{t('referrals.signInCta')}</Link>
                  <Link className="company-button referral-outline" to="/join">{t('referrals.joinCta')}</Link>
                </div>
                <p className="referral-hero-note">{t('referrals.signInTitle')}</p>
                <p className="company-copy referral-hero-detail">{t('referrals.signInBody')}</p>
              </>
            )}
          </div>
          <CompanyImage src={neighbors} width={686} height={403} loading="eager" fetchPriority="high" />
        </section>

        <section className="company-section referral-how" aria-labelledby="referral-how-title">
          <h2 className="company-section-title" id="referral-how-title">{t('referrals.howTitle')}</h2>
          <ol className="company-three referral-steps">
            {STEPS.map((step, index) => (
              <li className="company-pair referral-step" key={step}>
                <span className="company-number" aria-hidden="true">{index + 1}</span>
                <div className="referral-step-copy">
                  <h3 className="company-card-title">{t(`referrals.${step}Title`)}</h3>
                  <p className="company-copy">{t(`referrals.${step}Body`)}</p>
                </div>
                {index < STEPS.length - 1 && (
                  <ArrowRight className="referral-step-arrow company-icon-rtl" size={22} aria-hidden="true" />
                )}
              </li>
            ))}
          </ol>
        </section>

        <section className="referral-reward" aria-labelledby="referral-reward-title">
          <div className="referral-reward-icon">
            <Gift className="company-accent-icon" size={64} strokeWidth={1.5} aria-hidden="true" />
          </div>
          <div className="referral-reward-copy">
            <h2 className="company-section-title" id="referral-reward-title">{t('referrals.rewardTitle')}</h2>
            <p className="company-copy">{t('referrals.rewardBody')}</p>
          </div>
        </section>
        <div className="company-actions referral-bottom-actions">
          <Link className="company-button company-button--primary" to="/careers">{t('referrals.browseJobsCta')}</Link>
          <Link className="company-button referral-outline" to="/how-it-works">{t('referrals.howItWorksCta')}</Link>
        </div>

        {user && (
          <section className="company-surface referral-account" aria-labelledby="referral-account-title">
            <h2 className="company-section-title" id="referral-account-title">{t('referrals.yourReferralsTitle')}</h2>
            <p className="company-copy">{t('referrals.yourReferralsBody')}</p>
            <ReferralPanel />
          </section>
        )}
      </CompanyPage>
    </PageShell>
  );
}
