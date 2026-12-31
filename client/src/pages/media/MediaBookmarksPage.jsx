import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getBookmarks } from '../../api/media';
import MediaPostCard from './MediaPostCard';

export default function MediaBookmarksPage() {
  const { t } = useTranslation();
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [cursor,setCursor]=useState(null);
  const [nextCursor,setNextCursor]=useState(null);

  const handleBookmarkChange = (postId, bookmarked) => {
    if (bookmarked) return;
    setPosts((current) => current.filter((post) => String(post.id) !== String(postId)));
  };

  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError(null); if(!cursor)setPosts([]);
    getBookmarks({limit:50,...(cursor?{cursor}:{})})
      .then((data) => { if (!cancelled) {setPosts(current=>cursor?[...new Map([...current,...(data.posts||[])].map(post=>[String(post.id),post])).values()]:data.posts||[]);setNextCursor(data.has_more?data.next_cursor:null);} })
      .catch(() => { if (!cancelled) setError(t('media.bookmarks.loadError')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [t, revision,cursor]);

  return (
    <section className="media-feed media-bookmarks-page">
      <header className="media-timeline-header">
        <h1>{t('media.bookmarks.title')}</h1>
      </header>
      {loading && <div className="media-skeleton" role="status" aria-label={t('media.landing.loadingFeed')}><div className="skeleton-line" /><div className="skeleton-line" /></div>}
      {error && <div className="media-error" role="alert"><p>{error}</p><button type="button" onClick={() => setRevision(v => v + 1)} data-track="ui.c134f8d117.1">{t('common.retry')}</button></div>}
      {posts.map((post) => (
        <MediaPostCard key={post.id} post={post} onBookmarkChange={handleBookmarkChange} />
      ))}
      {!loading && !error && nextCursor && <button type="button" data-track-private onClick={()=>setCursor(nextCursor)}>{t('media.feed.loadMore')}</button>}
      {!loading && !error && !posts.length && <p className="media-empty">{t('media.bookmarks.empty')}</p>}
    </section>
  );
}
