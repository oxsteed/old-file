import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createMediaAppeal, getModerationStatus } from '../../api/media';

// P1-287: when the author's own post is hidden by moderation, show its
// status and an appeal form instead of a bare "not found". Renders nothing
// for anyone who doesn't own the post (the endpoint 404s for them).
export default function MediaModerationPanel({ postId, onUnavailable }) {
  const { t } = useTranslation();
  const [moderation, setModeration] = useState(null);
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const lock = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setModeration(null); setError(''); setLoading(true);
    getModerationStatus(postId)
      .then((data) => { if (!cancelled) setModeration(data?.moderation || null); })
      .catch(err => { if (!cancelled) { if (err?.response?.status === 404) onUnavailable?.(); else setError(t('common.errorLoading')); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [postId, onUnavailable, retry, t]);

  if (loading) return <div className="media-skeleton" role="status" aria-label={t('media.landing.loadingFeed')}><div className="skeleton-line" /><div className="skeleton-line" /></div>;
  if (!moderation) return error ? <div className="media-error" role="alert"><p>{error}</p><button type="button" onClick={() => setRetry(v => v + 1)} data-track="ui.23552ab6dc.3">{t('common.retry')}</button></div> : null;
  const appeal = moderation.appeal;
  const canAppeal = ['report_hold', 'admin_removed'].includes(moderation.moderation_state)
    && !(appeal && ['open', 'under_review'].includes(appeal.status));

  const submit = async (event) => {
    event.preventDefault();
    if (reason.trim().length < 3) { setError(t('media.moderation.reasonRequired')); return; }
    if (lock.current) return;
    lock.current = true; setSending(true); setError('');
    try {
      const data = await createMediaAppeal(postId, reason.trim());
      if (!data?.appeal) { setError(t('media.moderation.appealFailed')); return; }
      setModeration((m) => ({ ...m, appeal: data.appeal }));
      setReason('');
    } catch (err) {
      setError(err?.response?.data?.code === 'media_appeal_exists' ? t('media.moderation.appealExists') : t('media.moderation.appealFailed'));
    } finally {
      lock.current = false; setSending(false);
    }
  };

  const stateKey = moderation.moderation_state === 'admin_removed' ? 'removed' : moderation.moderation_state === 'report_hold' ? 'held' : 'other';

  return (
    <section className="media-empty-state" role="status" aria-live="polite">
      <h2>{t(`media.moderation.${stateKey}Title`)}</h2>
      <p>{t(`media.moderation.${stateKey}Body`)}</p>
      {appeal && <p>{t(`media.moderation.appealStatus.${appeal.status}`, { defaultValue: appeal.status })}</p>}
      {appeal?.review_note && <p>{appeal.review_note}</p>}
      {canAppeal && (
        <form onSubmit={submit} className="media-moderation-appeal" data-track="ui.23552ab6dc.1">
          <label htmlFor="media-appeal-reason">{t('media.moderation.appealLabel')}</label>
          <textarea id="media-appeal-reason" value={reason} maxLength={2000} rows={4}
            onChange={(e) => setReason(e.target.value)} />
          {error && <p role="alert">{error}</p>}
          <button type="submit" disabled={sending} data-track="ui.23552ab6dc.2">{t('media.moderation.appealSubmit')}</button>
        </form>
      )}
    </section>
  );
}
