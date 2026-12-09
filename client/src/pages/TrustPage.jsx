import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import FmAccordion from '../components/FmAccordion';
import { useAuth } from '../hooks/useAuth';
import './FooterMissingPages.css';

// D-1791: one page serves both footer links (/trust and Trust &
// Verification). Verification is described only as the site actually runs
// it: a Didit identity check (POST /api/didit/session, status on the auth
// user as didit_status / id_verified) plus background-check eligibility
// through Pro (upgrade.proF5). Per D-1230, a Didit review shows the verdict
// and match summary only, never document numbers, national IDs, addresses,
// or document images. The signed-in view shows the visitor's own stored
// verification state, nothing inferred.
const SECTIONS = ['identity', 'background', 'reviews'];

export default function TrustPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const didit = user?.didit_status || 'pending';
  const verified = didit === 'verified' || !!user?.id_verified;
  return (
    <PageShell>
      <PageMeta title={t('trust.metaTitle')} description={t('trust.metaDesc')} />
      <div className="fm-page">
        <div className="fm-wrap">
          <div className="fm-hero">
            <h1>{t('trust.title')}</h1>
            <p className="fm-lead">{t('trust.lead')}</p>
          </div>

          {user ? (
            <div className="fm-card">
              <h2>{t('trust.yourStatusTitle')}</h2>
              <p>
                <span className={`fm-chip ${verified ? 'fm-chip-good' : 'fm-chip-warn'}`}>
                  {verified ? t('trust.verifiedBadge') : t('trust.notVerifiedBadge')}
                </span>
                <span className={`fm-chip ${user?.background_check_passed ? 'fm-chip-good' : ''}`}>
                  {user?.background_check_passed ? t('trust.backgroundPassed') : t('trust.backgroundNotPassed')}
                </span>
              </p>
              <p>{t('trust.yourStatusBody')}</p>
              <div className="fm-actions">
                <Link className="ox-btn ox-btn-primary" to="/upgrade">{t('trust.upgradeCta')}</Link>
              </div>
            </div>
          ) : null}

          <div className="fm-grid fm-grid-3">
            <div className="fm-card">
              <h2>{t('trust.pillarIdentityTitle')}</h2>
              <p>{t('trust.pillarIdentityBody')}</p>
            </div>
            <div className="fm-card">
              <h2>{t('trust.pillarReviewsTitle')}</h2>
              <p>{t('trust.pillarReviewsBody')}</p>
            </div>
            <div className="fm-card">
              <h2>{t('trust.pillarSupportTitle')}</h2>
              <p>{t('trust.pillarSupportBody')}</p>
            </div>
          </div>

          <FmAccordion sections={SECTIONS} ns="trust" />

          <div className="fm-card">
            <h2>{t('trust.reportTitle')}</h2>
            <p>{t('trust.reportBody')}</p>
            <div className="fm-actions">
              <Link className="ox-btn ox-btn-primary" to="/support/report">{t('trust.reportCta')}</Link>
              <Link className="ox-btn ox-btn-secondary" to="/safety">{t('trust.safetyCta')}</Link>
            </div>
          </div>
        </div>
      </div>
    </PageShell>
  );
}
