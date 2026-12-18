import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import api from '../api/axios';
import './PublicBookingStatusPage.css';

// Group 16 Slice 8e (825): public token page for an expiring
// portfolio link. Token-gated, no sign-in. Shows only the items the
// learner selected for the link: work sample titles with their
// practice text, and verified skill names with their outcome. An
// expired, revoked, unknown, or draft-portfolio link reads as the
// same not-found state as a missing link. No learner identity
// beyond the display name, no edit surface.
export default function PublicPortfolioPage() {
  const { token } = useParams();
  const { t } = useTranslation();
  const [portfolio, setPortfolio] = useState(null);
  const [expiresAt, setExpiresAt] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api.get(`/learn/portfolio/${token}`)
      .then(({ data }) => {
        if (cancelled) return;
        setPortfolio(data?.portfolio || null);
        setExpiresAt(data?.expiresAt || null);
        setNotFound(!data?.portfolio);
      })
      .catch(() => {
        if (cancelled) return;
        setNotFound(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [token]);

  return (
    <main className="public-status-page">
      <PageMeta title={t('learn.recordExperience.publicTitle')} />
      {loading && <p>{t('common.loading')}</p>}
      {!loading && notFound && (
        <p role="alert">{t('learn.recordExperience.publicNotFound')}</p>
      )}
      {!loading && !notFound && portfolio && (
        <section aria-label={t('learn.recordExperience.publicTitle')}>
          <h1>{portfolio.title}</h1>
          {portfolio.learnerDisplayName && <p>{portfolio.learnerDisplayName}</p>}
          {portfolio.summary && <p>{portfolio.summary}</p>}
          {expiresAt && (
            <p>{t('learn.recordExperience.publicExpires', { date: new Date(expiresAt).toLocaleDateString() })}</p>
          )}
          <ul>
            {(portfolio.items || []).map((item) => (
              <li key={item.id}>
                {item.kind === 'work_sample' ? (
                  <>
                    <strong>{item.title}</strong>
                    {item.caption && <p>{item.caption}</p>}
                    {item.guideTitle && <p>{item.guideTitle}</p>}
                    {item.body && <p>{item.body}</p>}
                    {item.linkUrl && <p><a href={item.linkUrl} target="_blank" rel="noreferrer">{item.linkUrl}</a></p>}
                  </>
                ) : (
                  <>
                    <strong>{item.skillName}</strong>
                    <span>
                      {` · ${t(`learn.assessSkills.outcome.${item.outcome}`)} · ${t('learn.recordExperience.verifiedBadge')}`}
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
