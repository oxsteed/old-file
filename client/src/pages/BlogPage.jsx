import { useState } from 'react';
import { ArrowRight, ChevronRight, Layers, UsersRound, Utensils } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import CompanyPage, { CompanyImage } from '../components/company/CompanyPage';
import '../styles/CompanyEditorial.css';

const neighborsImage = '/company-media/blog-neighbors-v1.webp';
const truckImage = '/company-media/blog-food-truck-v1.webp';
const hiringImage = '/company-media/blog-local-hiring-v1.webp';

const STORIES = [
  { key: 'neighbors', cta: '/about', image: neighborsImage, width: 578, height: 350 },
  { key: 'trucks', cta: '/food-trucks', image: truckImage, width: 323, height: 255 },
  { key: 'hiring', cta: '/careers', image: hiringImage, width: 323, height: 276 },
];

function BlogStory({ story, featured = false, expanded, onToggle, t }) {
  const { key, cta, image, width, height } = story;
  const title = t(`blog.stories.${key}.title`);
  const toggleLabel = expanded ? t('common.close') : t('blog.readStory');
  return (
    <article className={`company-story${featured ? ' company-story--featured' : ''}`} aria-labelledby={`blog-story-title-${key}`}>
      <CompanyImage className="company-story__image" src={image} width={width} height={height} loading={featured ? 'eager' : 'lazy'} />
      <div className="company-story__copy">
        <h2 className="company-story__title" id={`blog-story-title-${key}`}>{title}</h2>
        <p className="company-story__meta">{t(`blog.stories.${key}.meta`)}</p>
        <p className="company-copy">{t(`blog.stories.${key}.p1`)}</p>
        <button
          type="button"
          className="company-text-link company-story__toggle"
          aria-expanded={expanded}
          aria-controls={`blog-story-body-${key}`}
          aria-label={`${toggleLabel}: ${title}`}
          onClick={onToggle}
        >
          {toggleLabel} <ArrowRight size={20} aria-hidden="true" className="company-icon-rtl" />
        </button>
        <div className="company-story__detail" id={`blog-story-body-${key}`} hidden={!expanded}>
          <p className="company-copy">{t(`blog.stories.${key}.p2`)}</p>
          <div className="company-actions">
            <Link className="company-button" to={cta}>{t(`blog.stories.${key}.cta`)}</Link>
          </div>
        </div>
      </div>
    </article>
  );
}

/** Existing editorial stories (D-1782), with the original translations,
 * metadata, full copy and working CTAs. There are no invented article routes.
 */
export default function BlogPage() {
  const { t } = useTranslation();
  const [openId, setOpenId] = useState(null);
  const renderStory = (story, featured = false) => (
    <BlogStory
      key={story.key}
      story={story}
      featured={featured}
      expanded={openId === story.key}
      onToggle={() => setOpenId((previous) => previous === story.key ? null : story.key)}
      t={t}
    />
  );

  return (
    <PageShell>
      <PageMeta title={t('blog.metaTitle')} description={t('blog.metaDesc')} />
      <CompanyPage className="company-blog">
        <header className="company-title-block">
          <h1 className="company-heading">{t('blog.title')}</h1>
          <p className="company-lead">{t('blog.lead')}</p>
        </header>

        <div className="company-blog__editorial">
          <div className="company-blog__stories">
            {renderStory(STORIES[0], true)}
            <div className="company-blog__secondary">
              {STORIES.slice(1).map((story) => renderStory(story))}
            </div>
          </div>

          <div className="company-related company-blog__related">
            <Link className="company-surface" to="/food">
              <Utensils className="company-accent-icon" size={28} aria-hidden="true" />
              <span>{t('blog.browseFood')}</span>
              <ChevronRight className="company-icon-rtl" size={20} aria-hidden="true" />
            </Link>
            <Link className="company-surface" to="/discover">
              <UsersRound className="company-accent-icon" size={28} aria-hidden="true" />
              <span>{t('blog.findHelp')}</span>
              <ChevronRight className="company-icon-rtl" size={20} aria-hidden="true" />
            </Link>
            <Link className="company-surface" to="/about">
              <Layers className="company-accent-icon" size={28} aria-hidden="true" />
              <span>{t('blog.aboutOxsteed')}</span>
              <ChevronRight className="company-icon-rtl" size={20} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </CompanyPage>
    </PageShell>
  );
}
