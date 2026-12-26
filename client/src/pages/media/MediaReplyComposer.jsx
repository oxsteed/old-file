import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/AuthContext';
import { createPost, publishPost } from '../../api/media';
import { useMediaGuestGate } from './MediaGuestGate';

export default function MediaReplyComposer({ parentId, onReply }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { requireLogin } = useMediaGuestGate();
  const [body, setBody] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const lock = useRef(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!body.trim() || lock.current) return;
    if (!user) {
      requireLogin(`${window.location.pathname}${window.location.search}`);
      return;
    }
    lock.current = true; setSubmitting(true);
    setError(null);
    try {
      // Dec 2 audit batch (A7): createPost always inserts an unlisted
      // draft; a reply only appears once publishPost flips it public.
      const data = await createPost({ body: body.trim(), parent_id: parentId });
      const published = await publishPost(data.post.id);
      setBody('');
      if (onReply) onReply(published.post || data.post);
    } catch (err) {
      setError(err.response?.data?.error || t('media.reply.error'));
    } finally {
      lock.current = false; setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="media-reply-composer" data-track="ui.e195f9af98.1">
      <textarea
        value={body}
        onChange={e => setBody(e.target.value)}
        aria-label={t('media.reply.placeholder')}
        placeholder={t('media.reply.placeholder')}
        maxLength={2000}
        rows={2}
      />
      {error && <p className="media-error" role="alert">{error}</p>}
      <button type="submit" disabled={submitting || !body.trim()} data-track="ui.e195f9af98.2">
        {submitting ? t('media.reply.posting') : t('media.reply.submit')}
      </button>
    </form>
  );
}
