import { Link } from 'react-router-dom';
import { ArrowDown, FileWarning, ShieldCheck, LifeBuoy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import FmAccordion from '../components/FmAccordion';
import './FooterMissingPages.css';
import '../styles/ExploreExperience.css';
import './SupportInformation.css';

// Content-only safety center. Original guidance, emergency direction and
// supported actions remain translated and unchanged.
const SECTIONS = ['before', 'during', 'payments', 'after', 'wrong'];
export default function SafetyPage() {
  const { t } = useTranslation();
  return <PageShell>
    <PageMeta title={t('safety.metaTitle')} description={t('safety.metaDesc')} />
    <div className="support-info ox-explore-container">
      <header className="ox-explore-hero support-info__hero">
        <div>
          <p className="support-info__eyebrow"><ShieldCheck size={20} aria-hidden="true"/>{t('safety.title')}</p>
          <h1 className="ox-explore-title">{t('safety.title')}</h1>
          <p className="ox-explore-subtitle">{t('safety.lead')}</p>
          <a href="#safety-guidance" className="ox-explore-action ox-explore-action--secondary">{t('supportInfo.safetyGuidance')}<ArrowDown size={18} aria-hidden="true"/></a>
        </div>
        <aside className="support-info__hero-panel">
          <LifeBuoy size={30} aria-hidden="true"/>
          <h2 className="ox-explore-section-title">{t('safety.quickTitle')}</h2>
          <p>{t('safety.quickBody')}</p>
          <p className="support-info__emergency">{t('supportInfo.emergencyFirst')}</p>
          <Link className="ox-explore-action ox-explore-action--primary" to="/support/report"><FileWarning size={19} aria-hidden="true"/>{t('safety.reportCta')}</Link>
          <Link className="ox-explore-action ox-explore-action--secondary" to="/support/escalation">{t('safety.supportCta')}</Link>
        </aside>
      </header>
      <section className="ox-explore-panel support-info__guidance" id="safety-guidance" aria-labelledby="safety-guidance-title">
        <h2 id="safety-guidance-title" className="ox-explore-section-title">{t('supportInfo.safetyGuidance')}</h2>
        <p className="support-info__intro">{t('supportInfo.expandGuidance')}</p>
        <FmAccordion sections={SECTIONS} ns="safety" />
      </section>
      <section className="ox-explore-panel support-info__end">
        <ShieldCheck size={28} aria-hidden="true"/>
        <div><h2 className="ox-explore-section-title">{t('safety.trustCta')}</h2><p>{t('supportInfo.trustSummary')}</p></div>
        <Link className="ox-explore-action ox-explore-action--secondary" to="/trust">{t('safety.trustCta')}</Link>
      </section>
    </div>
  </PageShell>;
}
