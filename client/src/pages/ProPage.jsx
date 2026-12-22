import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import FmAccordion from '../components/FmAccordion';
import './FooterMissingPages.css';

// D-2487: Pro is invite-only under control-state, so this page shows
// no price and no purchase path. Invited helpers see the exact price
// in their invite flow; the registry omits Pro from public pricing.
const PRO_FEATURES = ['proF1', 'proF2', 'proF3', 'proF4', 'proF5', 'proF6', 'proF7', 'proF8', 'proF9', 'proF10'];
const SECTIONS = ['who', 'billing', 'cancel'];

export default function ProPage() {
  const { t } = useTranslation();
  return (
    <PageShell>
      <PageMeta title={t('pro.metaTitle')} description={t('pro.metaDesc')} />
      <div className="fm-page">
        <div className="fm-wrap">
          <div className="fm-hero">
            <h1>{t('pro.title')}</h1>
            <p className="fm-lead">{t('pro.lead')}</p>
          </div>

          <div className="fm-card">
            <h2>{t('pro.pricingTitle')}</h2>
            <p>{t('pro.billingBody')}</p>
            <p className="fm-muted">{t('pro.comingSoon')}</p>
          </div>

          <div className="fm-card">
            <h2>{t('pro.featuresTitle')}</h2>
            <ul className="fm-feature-list">
              {PRO_FEATURES.map((f) => (
                <li key={f}><span className="fm-feature-check" aria-hidden="true">✓</span><span>{t(`upgrade.${f}`)}</span></li>
              ))}
            </ul>
          </div>

          <FmAccordion sections={SECTIONS} ns="pro" />
        </div>
      </div>
    </PageShell>
  );
}
