import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, MapPin, Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getCommunity, joinCommunity, leaveCommunity } from '../../api/media';
import { useAuth } from '../../context/AuthContext';
import MediaPostCard from './MediaPostCard';
import { useMediaGuestGate } from './MediaGuestGate';

export default function MediaCommunityPage() {
  const { t } = useTranslation();
  const { slug } = useParams();
  const { user } = useAuth();
  const { requireLogin } = useMediaGuestGate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  const generation = useRef(0);
  const membershipLock = useRef(false);
  const [membershipError, setMembershipError] = useState('');
  const load = useCallback(async () => {
    const request = ++generation.current;
    setLoading(true);
    setData(null); setError(null); setMembershipError('');
    try {
      const next = await getCommunity(slug);
      if (request !== generation.current) return;
      setData(next);
      setError(null);
    } catch (err) {
      if (request === generation.current) setError(err.response?.data?.error || t('media.spaces.loadError'));
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, [slug, t, user?.id]);

  useEffect(() => { void load(); return () => { generation.current += 1; }; }, [load]);

  const toggleMembership = async () => {
    if (!data?.community || !user || membershipLock.current) return;
    membershipLock.current = true; setMembershipError('');
    const request = generation.current;
    setSaving(true);
    try {
      const result = data.community.joined
        ? await leaveCommunity(data.community.id)
        : await joinCommunity(data.community.id);
      if (request !== generation.current) return;
      setData((current) => ({
        ...current,
        community: {
          ...current.community,
          joined: result.joined,
          ...(Number.isFinite(Number(result.member_count)) ? { member_count: Number(result.member_count) } : {}),
        },
      }));
    } catch (err) {
      if (request === generation.current) setMembershipError(err.response?.data?.error || t('media.spaces.membershipError'));
    } finally {
      membershipLock.current = false; setSaving(false);
    }
  };

  if (loading) return <div className="media-empty-state"><p>{t('media.spaces.loading')}</p></div>;
  if (error || !data?.community) {
    return <div className="media-error"><p>{error || t('media.spaces.notFound')}</p><button type="button" onClick={load} data-track="ui.5a48e55b16.1">{t('media.feed.refresh')}</button></div>;
  }

  const { community, posts } = data;
  return (
    <div className="media-community-page">
      <header className="media-community-detail-header">
        <Link to="/media/communities" className="media-back-link"><ArrowLeft size={16} aria-hidden="true" />{t('media.spaces.back')}</Link>
        <div className="media-community-detail-title">
          <span className="media-community-detail-icon"><Users size={22} aria-hidden="true" /></span>
          <div>
            <p className="media-page-kicker"><MapPin size={14} aria-hidden="true" />{t('media.spaces.kicker')}</p>
            <h1>{community.title}</h1>
            <p>{[community.geo_scope, community.category, t('media.spaces.members', { count: community.member_count || 0 })].filter(Boolean).join(' · ')}</p>
          </div>
        </div>
        {user ? (
          <button type="button" className={community.joined ? 'media-secondary-button' : 'media-primary-button'} aria-pressed={Boolean(community.joined)} onClick={toggleMembership} disabled={saving} data-track="ui.5a48e55b16.2">
            {community.joined ? t('media.spaces.leave') : t('media.spaces.join')}
          </button>
        ) : (
          <button type="button" className="media-text-button" onClick={() => requireLogin(`/media/communities/${slug}`)} data-track="ui.5a48e55b16.3">
            {t('media.spaces.signInToJoin')}
          </button>
        )}
      </header>
      {membershipError && <p className="media-error" role="alert">{membershipError}</p>}
      <div className="media-community-posts">
        {posts?.length ? posts.map((post) => <MediaPostCard key={post.id} post={post} />) : (
          <div className="media-empty-state"><h2>{t('media.spaces.emptyHeading')}</h2><p>{t('media.spaces.emptyDescription')}</p></div>
        )}
      </div>
    </div>
  );
}
