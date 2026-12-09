import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import InfoAccordion from '../components/InfoAccordion';
import '../styles/FooterPages.css';

const SECTIONS = ['about', 'participate', 'belongs', 'guidelines'];

/** Community Board: no board data model exists in the repo (D-1781), so this
    is a real content page — what the board is, how to take part through the
    live surfaces today, what belongs here — with working CTAs throughout. */
export default function CommunityPage() {
  const { t } = useTranslation();
  const items = SECTIONS.map((key) => ({
    id: key,
    title: t(`community.sections.${key}.title`),
    body: (
      <>
        <p>{t(`community.sections.${key}.body`)}</p>
        {key === 'participate' && (
          <div className="ox-info-actions">
            <Link className="ox-info-btn primary" to="/post-job">{t('community.sections.participate.postJob')}</Link>
            <Link className="ox-info-btn" to="/discover">{t('community.sections.participate.findHelp')}</Link>
            <Link className="ox-info-btn" to="/learn">{t('community.sections.participate.learn')}</Link>
          </div>
        )}
        {key === 'belongs' && (
          <ul>
            {[1, 2, 3, 4].map((n) => <li key={n}>{t(`community.sections.belongs.item${n}`)}</li>)}
          </ul>
        )}
        {key === 'guidelines' && (
          <ul>
            {[1, 2, 3].map((n) => <li key={n}>{t(`community.sections.guidelines.item${n}`)}</li>)}
          </ul>
        )}
      </>
    ),
  }));

  return (
    <PageShell>
      <PageMeta title={t('community.metaTitle')} description={t('community.metaDesc')} />
      <div className="ox-info">
        <p className="ox-info-eyebrow">{t('community.kicker')}</p>
        <h1>{t('community.title')}</h1>
        <p className="ox-info-lead">{t('community.lead')}</p>
        <div>
          <InfoAccordion items={items} ariaLabel={t('community.title')} />
        </div>
        <div className="ox-info-actions">
          <Link className="ox-info-btn primary" to="/discover">{t('community.findHelp')}</Link>
          <Link className="ox-info-btn" to="/post-job">{t('community.postJob')}</Link>
          <Link className="ox-info-btn" to="/learn">{t('community.learn')}</Link>
        </div>
      </div>
    </PageShell>
  );
}
