import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Video, Phone, Users, ShieldCheck } from 'lucide-react';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import ResourcesPage from '../components/resources/ResourcesPage';
import { INTERVIEW_TIP_SECTIONS } from '../features/careers/marketplaceModel';
import '../styles/CareerSystem.css';
import '../styles/ResourceCareers.css';

const POINTS = 4;
const STAR_LETTERS = ['S', 'T', 'A', 'R'];
const CHECKLIST_ITEMS = ['item1', 'item2', 'item3', 'item4'];
const FORMAT_SECTIONS = [ ['video', Video], ['phone', Phone], ['inPerson', Users] ];

/** Split a "Label: rest" string into its label and body. Falls back to the
    whole string as the label when there is no colon, so a future copy edit
    never renders an empty box. */
function splitLabel(text) {
  const at = String(text).indexOf(':');
  if (at === -1) return { label: text, body: '' };
  return { label: text.slice(0, at).trim(), body: text.slice(at + 1).trim() };
}

/** Interview tips: preparation, common questions, STAR, formats, and the candidate's rights. */
export default function CareerInterviewTipsPage() {
  const { t } = useTranslation();
  const [checked, setChecked] = useState({});
  return (
    <PageShell>
      <PageMeta title={t('careers.mk.tips.metaTitle')} description={t('careers.mk.tips.metaDesc')} />
      <ResourcesPage className="resource-careers resource-tips">
        <header className="company-hero resource-tips-hero">
          <div className="company-hero__copy">
            <p className="resource-career-kicker">{t('careers.mk.resourcesKicker')}</p>
            <h1 className="company-heading">{t('careers.mk.tips.title')}</h1>
            <p className="company-lead">{t('careers.mk.tips.lead')}</p>
            <div className="company-actions">
              <Link className="company-button company-button--primary" to="/careers/me?tab=resume">{t('careers.mk.tips.buildResume')}</Link>
              <Link className="company-button" to="/careers">{t('careers.browseRoles')}</Link>
            </div>
          </div>
          <img className="company-image" src="/resources-media/interview-prep.webp" width="671" height="236" alt="" decoding="async" />
        </header>

        <div className="ox-careers resource-tips-layout">
          <nav className="ox-careers-jump" aria-label={t('careers.mk.tips.contents')}>
            <h2>{t('careers.mk.tips.contents')}</h2>
            <ul>
              {INTERVIEW_TIP_SECTIONS.map((s) => <li key={s}><a href={`#tips-${s}`} data-track="ui.335246ab7f.1">{t(`careers.mk.tips.sections.${s}.title`)}</a></li>)}
            </ul>
          </nav>
          <div className="ox-careers-tips-grid">
            <section id="tips-before" className="ox-careers-panel ox-careers-tip-card ox-careers-tips-before">
              <h2 className="company-section-title">{t('careers.mk.tips.sections.before.title')}</h2>
              <ul className="ox-careers-tick-list">
                {Array.from({ length: POINTS }, (_, i) => <li key={i}>{t(`careers.mk.tips.sections.before.p${i + 1}`)}</li>)}
              </ul>
              <div className="ox-careers-checklist resource-tips-checklist" aria-labelledby="tips-checklist-title">
                <h3 id="tips-checklist-title">{t('careers.mk.tips.checklist.title')}</h3>
                <ul>
                  {CHECKLIST_ITEMS.map((item) => <li key={item}><label><input type="checkbox" checked={Boolean(checked[item])} onChange={(event) => { const next = event.target.checked; setChecked((old) => ({ ...old, [item]: next })); }} data-track="ui.335246ab7f.2" /><span>{t(`careers.mk.tips.checklist.${item}`)}</span></label></li>)}
                </ul>
              </div>
            </section>
            <section id="tips-questions" className="ox-careers-panel ox-careers-tip-card ox-careers-tips-questions">
              <h2 className="company-section-title">{t('careers.mk.tips.sections.questions.title')}</h2>
              {Array.from({ length: POINTS }, (_, i) => (
                <details key={i} className="ox-careers-qa">
                  <summary>{t(`careers.mk.tips.sections.questions.q${i + 1}`)}</summary>
                  <p>{t(`careers.mk.tips.sections.questions.p${i + 1}`)}</p>
                </details>
              ))}
            </section>
            <section id="tips-star" className="ox-careers-panel ox-careers-tip-card ox-careers-tips-star">
              <h2 className="company-section-title">{t('careers.mk.tips.sections.star.title')}</h2>
              <div className="ox-careers-star">
                {Array.from({ length: POINTS }, (_, i) => {
                  const { label, body } = splitLabel(t(`careers.mk.tips.sections.star.p${i + 1}`));
                  return (
                    <div key={i} className="ox-careers-star-box">
                      <h3><span className="ox-careers-star-letter" aria-hidden="true">{STAR_LETTERS[i]}</span>{label}</h3>
                      <p>{body}</p>
                    </div>
                  );
                })}
              </div>
            </section>
            {FORMAT_SECTIONS.map(([s, Icon]) => (
              <section key={s} id={`tips-${s}`} className="ox-careers-panel ox-careers-tip-card ox-careers-tips-format">
                <h2 className="company-section-title"><Icon className="company-accent-icon" aria-hidden="true" size={26} />{t(`careers.mk.tips.sections.${s}.title`)}</h2>
                <ul>
                  {Array.from({ length: POINTS }, (_, i) => <li key={i}>{t(`careers.mk.tips.sections.${s}.p${i + 1}`)}</li>)}
                </ul>
              </section>
            ))}
            <section id="tips-after" className="ox-careers-panel ox-careers-tip-card ox-careers-tips-after">
              <h2 className="company-section-title">{t('careers.mk.tips.sections.after.title')}</h2>
              <ul>
                {Array.from({ length: POINTS }, (_, i) => <li key={i}>{t(`careers.mk.tips.sections.after.p${i + 1}`)}</li>)}
              </ul>
            </section>
            <section id="tips-rights" className="ox-careers-panel ox-careers-tip-card ox-careers-tips-rights">
              <h2 className="company-section-title"><ShieldCheck className="company-accent-icon" aria-hidden="true" size={28} />{t('careers.mk.tips.sections.rights.title')}</h2>
              <ul>
                {Array.from({ length: POINTS }, (_, i) => <li key={i}>{t(`careers.mk.tips.sections.rights.p${i + 1}`)}</li>)}
              </ul>
            </section>
            <div className="company-actions resource-tips-bottom">
              <Link className="company-button company-button--primary" to="/careers/me?tab=resume">{t('careers.mk.tips.buildResume')}</Link>
              <Link className="company-button" to="/careers">{t('careers.browseRoles')}</Link>
            </div>
          </div>
        </div>
      </ResourcesPage>
    </PageShell>
  );
}
