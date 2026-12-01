import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import api from '../api/axios';
import './PublicBookingStatusPage.css';

// Group 16 Slice 8h (839): public token page for an application
// result link. Token-gated, no sign-in. Shows the live stage, the
// opening, the employer, and the date the stage was last reached —
// never the learner's identity. An expired, revoked, or unknown
// token reads as the same not-found state as a missing link.
export default function PublicApplicationResultPage() {
  const { token } = useParams();
  const { t } = useTranslation();
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api.get(`/learn/application-result/${token}`)
      .then(({ data }) => {
        if (cancelled) return;
        setResult(data?.result || null);
        setNotFound(!data?.result);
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
      <PageMeta title={t('learn.transitionToWork.resultTitle')} />
      {loading && <p>{t('learn.transitionToWork.resultLoading')}</p>}
      {!loading && notFound && (
        <p role="alert">{t('learn.transitionToWork.resultNotFound')}</p>
      )}
      {!loading && !notFound && result && (
        <section aria-label={t('learn.transitionToWork.resultTitle')}>
          <h1>{t('learn.transitionToWork.resultTitle')}</h1>
          <p>{result.openingTitle}</p>
          {result.employerName && <p>{result.employerName}</p>}
          <p>{t('learn.transitionToWork.resultStage', { stage: result.stage })}</p>
          <p>{t('learn.transitionToWork.resultApplied', { date: new Date(result.appliedAt).toLocaleDateString() })}</p>
          {result.stageReachedAt && (
            <p>{t('learn.transitionToWork.resultStageReached', { date: new Date(result.stageReachedAt).toLocaleDateString() })}</p>
          )}
          <p>{result.isFinal ? t('learn.transitionToWork.resultFinal') : t('learn.transitionToWork.resultActive')}</p>
        </section>
      )}
    </main>
  );
}
