import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import FmAccordion from '../components/FmAccordion';
import './FooterMissingPages.css';

// D-1790: content-only Safety Center. No new backend: every action routes
// to a live surface (Report an Issue posts to the existing support intake;
// Trust explains verification; the safety guidance lives in the accordion).
const SECTIONS = ['before', 'during', 'payments', 'after', 'wrong'];

export default function SafetyPage() {
  const { t } = useTranslation();
  return (
    <PageShell>
      <PageMeta title={t('safety.metaTitle')} description={t('safety.metaDesc')} />
      <div className="fm-page">
        <div className="fm-wrap">
          <div className="fm-hero">
            <h1>{t('safety.title')}</h1>
            <p className="fm-lead">{t('safety.lead')}</p>
          </div>

          <div className="fm-card">
            <h2>{t('safety.quickTitle')}</h2>
            <p>{t('safety.quickBody')}</p>
            <div className="fm-actions">
              <Link className="ox-btn ox-btn-primary" to="/support/report">{t('safety.reportCta')}</Link>
              <Link className="ox-btn ox-btn-secondary" to="/trust">{t('safety.trustCta')}</Link>
              <Link className="ox-btn ox-btn-secondary" to="/support/escalation">{t('safety.supportCta')}</Link>
            </div>
          </div>

          <FmAccordion sections={SECTIONS} ns="safety" />
        </div>
      </div>
    </PageShell>
  );
}
