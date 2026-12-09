import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import ReferralPanel from '../components/ReferralPanel';
import { useAuth } from '../hooks/useAuth';
import './FooterMissingPages.css';

// D-1788: the signed-in view reuses ReferralPanel, which reads
// GET /api/referrals/me (referralController.getMyReferral): referral_code,
// share_url, reward_type, stats and referred_users. Guests get the explainer
// plus a sign-in CTA instead of an empty panel.
const STEPS = ['step1', 'step2', 'step3'];

export default function ReferralsPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  return (
    <PageShell>
      <PageMeta title={t('referrals.metaTitle')} description={t('referrals.metaDesc')} />
      <div className="fm-page">
        <div className="fm-wrap">
          <div className="fm-hero">
            <h1>{t('referrals.title')}</h1>
            <p className="fm-lead">{t('referrals.lead')}</p>
          </div>

          <div className="fm-grid fm-grid-3" aria-label={t('referrals.howTitle')}>
            {STEPS.map((s, i) => (
              <div key={s} className="fm-card">
                <span className="fm-step-num" aria-hidden="true">{i + 1}</span>
                <h2>{t(`referrals.${s}Title`)}</h2>
                <p>{t(`referrals.${s}Body`)}</p>
              </div>
            ))}
          </div>

          <div className="fm-card">
            <h2>{t('referrals.rewardTitle')}</h2>
            <p>{t('referrals.rewardBody')}</p>
            <div className="fm-actions">
              <Link className="ox-btn ox-btn-primary" to="/careers">{t('referrals.browseJobsCta')}</Link>
              <Link className="ox-btn ox-btn-secondary" to="/how-it-works">{t('referrals.howItWorksCta')}</Link>
            </div>
          </div>

          {user ? (
            <div className="fm-card">
              <h2>{t('referrals.yourReferralsTitle')}</h2>
              <p>{t('referrals.yourReferralsBody')}</p>
              <ReferralPanel />
            </div>
          ) : (
            <div className="fm-card">
              <h2>{t('referrals.signInTitle')}</h2>
              <p>{t('referrals.signInBody')}</p>
              <div className="fm-actions">
                <Link className="ox-btn ox-btn-primary" to="/login">{t('referrals.signInCta')}</Link>
                <Link className="ox-btn ox-btn-secondary" to="/join">{t('referrals.joinCta')}</Link>
              </div>
            </div>
          )}
        </div>
      </div>
    </PageShell>
  );
}
