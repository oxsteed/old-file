import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import InfoAccordion from '../components/InfoAccordion';
import '../styles/FooterPages.css';

const STORIES = [
  { key: 'neighbors', cta: '/about' },
  { key: 'trucks', cta: '/food-trucks' },
  { key: 'hiring', cta: '/careers' },
];

/** Blog & Local Stories: no blog system exists in the repo (D-1782), so this
    page carries real editorial stories written for it — no invented authors,
    no invented dates beyond the current month, no CMS behind it — with
    working CTAs to the live surfaces each story is about. */
export default function BlogPage() {
  const { t } = useTranslation();
  const items = STORIES.map(({ key, cta }) => ({
    id: key,
    title: t(`blog.stories.${key}.title`),
    body: (
      <>
        <span className="ox-info-acc-meta">{t(`blog.stories.${key}.meta`)}</span>
        <p>{t(`blog.stories.${key}.p1`)}</p>
        <p>{t(`blog.stories.${key}.p2`)}</p>
        <div className="ox-info-actions">
          <Link className="ox-info-btn" to={cta}>{t(`blog.stories.${key}.cta`)}</Link>
        </div>
      </>
    ),
  }));

  return (
    <PageShell>
      <PageMeta title={t('blog.metaTitle')} description={t('blog.metaDesc')} />
      <div className="ox-info">
        <p className="ox-info-eyebrow">{t('blog.kicker')}</p>
        <h1>{t('blog.title')}</h1>
        <p className="ox-info-lead">{t('blog.lead')}</p>
        <InfoAccordion items={items} ariaLabel={t('blog.title')} />
        <div className="ox-info-actions">
          <Link className="ox-info-btn primary" to="/food">{t('blog.browseFood')}</Link>
          <Link className="ox-info-btn" to="/discover">{t('blog.findHelp')}</Link>
          <Link className="ox-info-btn" to="/about">{t('blog.aboutOxsteed')}</Link>
        </div>
      </div>
    </PageShell>
  );
}
