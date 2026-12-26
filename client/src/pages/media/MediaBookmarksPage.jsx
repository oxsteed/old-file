import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getBookmarks } from '../../api/media';
import MediaPostCard from './MediaPostCard';

export default function MediaBookmarksPage() {
  const { t } = useTranslation();
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const handleBookmarkChange = (postId, bookmarked) => {
    if (bookmarked) return;
    setPosts((current) => current.filter((post) => String(post.id) !== String(postId)));
  };

  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError(null); setPosts([]);
    getBookmarks()
      .then((data) => { if (!cancelled) setPosts(data.posts || []); })
      .catch(() => { if (!cancelled) setError(t('media.bookmarks.loadError')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [t, revision]);

  return (
    <section className="media-feed media-bookmarks-page">
      <header className="media-timeline-header">
        <h1>{t('media.bookmarks.title')}</h1>
      </header>
      {loading && <div className="media-skeleton" role="status" aria-label={t('media.landing.loadingFeed')}><div className="skeleton-line" /><div className="skeleton-line" /></div>}
      {error && <div className="media-error" role="alert"><p>{error}</p><button type="button" onClick={() => setRevision(v => v + 1)} data-track="ui.c134f8d117.1">{t('common.retry')}</button></div>}
      {!loading && !error && posts.map((post) => (
        <MediaPostCard key={post.id} post={post} onBookmarkChange={handleBookmarkChange} />
      ))}
      {!loading && !error && !posts.length && <p className="media-empty">{t('media.bookmarks.empty')}</p>}
    </section>
  );
}
