import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/AuthContext';
import useDestructiveConfirm from '../../admin/hooks/useDestructiveConfirm';
import { createPost, deletePost, getPost, getQuotes, getReplies, publishPost, recordView, replacePostLinks, searchMediaEntities, updatePost } from '../../api/media';
import './MediaStyles.css';
import MediaPostCard from './MediaPostCard';
import MediaReplyComposer from './MediaReplyComposer';
import MediaModerationPanel from './MediaModerationPanel';
import PageMeta from '../../components/PageMeta';
import { useMediaGuestGate } from './MediaGuestGate';

export default function MediaPostDetailPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  // Dec 2 audit batch (B15, P2-11): post delete goes through the app's
  // confirmDestructive dialog, not a native browser confirm.
  const { confirmDestructive, dialog: destructiveDialog } = useDestructiveConfirm();
  const [moderationUnavailable, setModerationUnavailable] = useState(false);
  const markModerationUnavailable = useCallback(() => setModerationUnavailable(true), []);
  useEffect(() => { setModerationUnavailable(false); }, [id]);
  const { requireLogin } = useMediaGuestGate();
  const [post, setPost] = useState(null);
  const [replies, setReplies] = useState([]);
  const [repliesError, setRepliesError] = useState(false);
  const [quotes, setQuotes] = useState([]);
  const [quotesOpen, setQuotesOpen] = useState(false);
  const [replySort, setReplySort] = useState('latest');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [quoteBody, setQuoteBody] = useState('');
  const [quoting, setQuoting] = useState(false);
  const [editingLinks, setEditingLinks] = useState(false);
  const [draftLinks, setDraftLinks] = useState([]);
  const [linkType, setLinkType] = useState('restaurant');
  const [linkTarget, setLinkTarget] = useState('');
  const [linkName, setLinkName] = useState('');
  const [selectedEntity, setSelectedEntity] = useState(null);
  const [savingLinks, setSavingLinks] = useState(false);
  const [editingBody, setEditingBody] = useState(false);
  const [bodyDraft, setBodyDraft] = useState('');
  const [savingBody, setSavingBody] = useState(false);
  const [entitySuggestions, setEntitySuggestions] = useState([]);
  const [searchingEntities, setSearchingEntities] = useState(false);
  const generation = useRef(0);

  const load = useCallback(async () => {
    const request = ++generation.current;
    setLoading(true);
    setError(null); setRepliesError(false);
    try {
      const [postResult, repliesResult] = await Promise.allSettled([
        getPost(id),
        getReplies(id, replySort),
      ]);
      if (request !== generation.current) return;
      if (postResult.status === 'rejected') {
        // The owner-only moderation endpoint is consulted only for a missing
        // public post. A service outage must not masquerade as takedown.
        if (postResult.reason?.response?.status === 404) { setPost(null); return; }
        throw postResult.reason;
      }
      const next = postResult.value.post;
      if (!next) { setPost(null); return; }
      setPost(next);
      setBodyDraft(next.body || '');
      setDraftLinks(next.links || []);
      setReplies(repliesResult.status === 'fulfilled' ? repliesResult.value.replies || [] : []);
      setRepliesError(repliesResult.status === 'rejected');
      recordView(id).catch(() => {});
    } catch (err) {
      if (request === generation.current) setError(err.response?.data?.error || t('media.post.loadError'));
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, [id, replySort, t, user?.id]);

  useEffect(() => {
    setPost(null); setReplies([]); setQuotes([]); setQuotesOpen(false);
    setEditingBody(false); setEditingLinks(false); setQuoteBody('');
    load();
    return () => { generation.current += 1; };
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    const query = linkName.trim();
    if (!editingLinks || !query) {
      setEntitySuggestions([]);
      return undefined;
    }
    const timer = setTimeout(() => {
      setSearchingEntities(true);
      searchMediaEntities({ type: linkType, q: query })
        .then((data) => { if (!cancelled) setEntitySuggestions(data.entities || []); })
        .catch(() => { if (!cancelled) setEntitySuggestions([]); })
        .finally(() => { if (!cancelled) setSearchingEntities(false); });
    }, 220);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [editingLinks, linkName, linkType]);

  const handleNewReply = async (reply) => {
    if (replySort === 'latest') setReplies(r => [reply, ...r]);
    else {
      try {
        const data = await getReplies(id, replySort);
        setReplies(data.replies || []);
      } catch { /* keep the existing ranked list if refresh fails */ }
    }
    setPost(p => p ? { ...p, reply_count: p.reply_count + 1 } : p);
  };

  const handleQuote = async (event) => {
    event.preventDefault();
    if (!quoteBody.trim()) return;
    if (!user) {
      requireLogin(window.location.pathname);
      return;
    }
    setQuoting(true);
    try {
      // Dec 2 audit batch (A7): createPost always inserts an unlisted
      // draft; the quote only appears once publishPost flips it public.
      const data = await createPost({ body: quoteBody.trim(), quoted_post_id: id });
      await publishPost(data.post.id);
      setQuoteBody('');
    } catch (err) {
      setError(err.response?.data?.error || t('media.post.quoteError'));
    } finally {
      setQuoting(false);
    }
  };

  const loadQuotes = async () => {
    if (quotesOpen) return setQuotesOpen(false);
    try {
      const data = await getQuotes(id);
      setQuotes(data.quotes || []);
      setQuotesOpen(true);
    } catch (err) {
      setError(err.response?.data?.error || t('media.post.quoteError'));
    }
  };

  const addDraftLink = (event) => {
    event.preventDefault();
    if (draftLinks.length >= 5) {
      setError(t('media.compose.maxLinks'));
      return;
    }
    if (!selectedEntity || !linkTarget.trim()) {
      setError(t('media.compose.entityRequired'));
      return;
    }
    setDraftLinks((current) => [...current, {
      link_type: linkType,
      target_id: linkTarget.trim(),
      name_snapshot: linkName.trim(),
    }]);
    setLinkTarget('');
    setLinkName('');
    setSelectedEntity(null);
    setEntitySuggestions([]);
  };

  const chooseEntity = (entity) => {
    setLinkTarget(entity.target_id);
    setLinkName(entity.name);
    setSelectedEntity(entity);
    setEntitySuggestions([]);
  };

  const saveLinks = async () => {
    setSavingLinks(true);
    try {
      const data = await replacePostLinks(id, draftLinks.map((link) => ({
        link_type: link.link_type,
        target_id: link.target_id,
        name_snapshot: link.name_snapshot || link.name,
        label: link.label || null,
        price_snapshot_cents: link.price_snapshot_cents,
      })));
      setPost(data.post);
      setDraftLinks(data.post.links || []);
      setEditingLinks(false);
    } catch (err) {
      setError(err.response?.data?.error || t('media.post.linksError'));
    } finally {
      setSavingLinks(false);
    }
  };

  const saveBody = async (event) => {
    event.preventDefault();
    setSavingBody(true);
    try {
      const data = await updatePost(id, { body: bodyDraft });
      setPost(data.post);
      setEditingBody(false);
    } catch (err) {
      setError(err.response?.data?.error || t('media.post.editError'));
    } finally {
      setSavingBody(false);
    }
  };

  const handleDelete = async () => {
    const confirmed = await confirmDestructive({
      title: t('media.post.deleteTitle'),
      description: t('media.post.deleteConfirm'),
      confirmLabel: t('media.post.deleteConfirmLabel'),
    });
    if (!confirmed) return;
    try {
      await deletePost(id);
      navigate('/media');
    } catch (err) {
      setError(err.response?.data?.error || t('media.post.deleteError'));
    }
  };

  return (
      <div className="media-post-detail">
        {destructiveDialog}
        <PageMeta
          title={post?.body ? `${post.display_name}: ${post.body.slice(0, 70)}` : t('media.post.metaTitle')}
          description={post?.body || t('media.post.metaDescription')}
          image={post?.assets?.find((asset) => asset.thumbnail_url || asset.url)?.thumbnail_url || post?.assets?.find((asset) => asset.url)?.url}
          type="article"
        />
        {loading && (
          <div className="media-skeleton" role="status" aria-label={t('media.landing.loadingFeed')}>
            <div className="skeleton-line" />
            <div className="skeleton-line" />
            <div className="skeleton-line" />
          </div>
        )}
        {error && !loading && (
          <div className="media-error" role="alert">
            <p>{error}</p>
            <button type="button" onClick={load} data-track="ui.1f8d65c440.1">{t('common.retry', 'Retry')}</button>
          </div>
        )}
        {!loading && !error && !post && user?.id && !moderationUnavailable && (
          <MediaModerationPanel postId={id} onUnavailable={markModerationUnavailable} />
        )}
        {!loading && !error && !post && (!user?.id || moderationUnavailable) && (
          <div className="media-empty-state">
            <p>{t('media.post.notFound')}</p>
          </div>
        )}
        {post && !loading && (
          <>
            <MediaPostCard post={post} onUpdate={setPost} showAbsoluteTimestamp truncateBody />
            {user?.id && String(post.owner_user_id) === String(user.id) && (
              <section className="media-owner-controls">
                <div className="media-owner-actions">
                  <button type="button" className="media-text-button" onClick={() => setEditingBody((value) => !value)} data-track="ui.1f8d65c440.2">
                    {editingBody ? t('media.post.cancelEdit') : t('media.post.edit')}
                  </button>
                  <button type="button" className="media-text-button media-danger-button" onClick={handleDelete} data-track="ui.1f8d65c440.3">
                    {t('media.post.delete')}
                  </button>
                </div>
                {editingBody && (
                  <form className="media-links-editor-panel" onSubmit={saveBody} data-track="ui.1f8d65c440.4">
                    <label htmlFor="media-edit-body">{t('media.post.editLabel')}</label>
                    <textarea id="media-edit-body" value={bodyDraft} onChange={(event) => setBodyDraft(event.target.value)} maxLength={2000} rows={4} />
                    <button type="submit" className="media-primary-button" disabled={savingBody || !bodyDraft.trim()} data-track="ui.1f8d65c440.5">
                      {savingBody ? t('media.post.saving') : t('media.post.save')}
                    </button>
                  </form>
                )}
                <div className="media-links-editor">
                <button type="button" className="media-text-button" onClick={() => setEditingLinks((value) => !value)} data-track="ui.1f8d65c440.6">
                  {editingLinks ? t('media.post.cancelLinks') : t('media.post.editLinks')}
                </button>
                {editingLinks && (
                  <div className="media-links-editor-panel">
                    <div className="media-links-editor-list">
                      {draftLinks.map((link, index) => (
                        <div className="media-compose-link" key={`${link.id || link.target_id}-${index}`}>
                          <span>{link.name || link.name_snapshot}</span>
                          <button type="button" onClick={() => setDraftLinks((current) => current.filter((_, i) => i !== index))} data-track="ui.1f8d65c440.7">{t('media.compose.remove')}</button>
                        </div>
                      ))}
                    </div>
                    <form className="media-link-picker" onSubmit={addDraftLink} data-track="ui.1f8d65c440.8">
                      <select aria-label={t('media.compose.linkTypeLabel')} value={linkType} onChange={(event) => {
                        setLinkType(event.target.value);
                        setLinkName('');
                        setLinkTarget('');
                        setSelectedEntity(null);
                      }}>
                      {['restaurant', 'food_item', 'helper', 'business', 'job', 'tool_rental', 'direct_catalog', 'logistics_campaign'].map((type) => <option key={type} value={type}>{t(`media.compose.linkTypes.${type}`, { defaultValue: type })}</option>)}
                      </select>
                      <input
                        aria-label={t('media.compose.entitySearchPlaceholder')}
                        value={linkName}
                        onChange={(event) => {
                          setLinkName(event.target.value);
                          setSelectedEntity(null);
                          setLinkTarget('');
                        }}
                        placeholder={t('media.compose.entitySearchPlaceholder')}
                      />
                      <button type="submit" disabled={draftLinks.length >= 5} data-track="ui.1f8d65c440.9">{t('media.compose.addLink')}</button>
                    </form>
                    {selectedEntity && (
                      <p className="media-selected-entity" role="status">
                        {t('media.compose.selectedEntity', { name: selectedEntity.name })}
                      </p>
                    )}
                    {(searchingEntities || entitySuggestions.length > 0) && (
                      <div className="media-entity-suggestions" role="group" aria-label={t('media.compose.entitySearchHint')}>
                        {searchingEntities && <span className="media-entity-suggestion-status">{t('media.compose.searchingEntities')}</span>}
                        {entitySuggestions.map((entity) => (
                          <button type="button" key={entity.target_id} className="media-entity-suggestion" onClick={() => chooseEntity(entity)} data-track="ui.1f8d65c440.10">
                            <span>{entity.name}</span>
                            {entity.price_snapshot_cents != null && <small>${(Number(entity.price_snapshot_cents) / 100).toFixed(2)}</small>}
                          </button>
                        ))}
                      </div>
                    )}
                    <button type="button" className="media-primary-button" onClick={saveLinks} disabled={savingLinks} data-track="ui.1f8d65c440.11">
                      {savingLinks ? t('media.post.savingLinks') : t('media.post.saveLinks')}
                    </button>
                  </div>
                )}
                </div>
              </section>
            )}
            <button type="button" className="media-view-quotes" onClick={loadQuotes} data-track="ui.1f8d65c440.12">
              {quotesOpen ? t('media.post.hideQuotes') : t('media.post.viewQuotes')} ({post.quote_count || 0})
            </button>
            {quotesOpen && (
              <div className="media-quotes-list">
                {quotes.map((quote) => <MediaPostCard key={quote.id} post={quote} />)}
                {!quotes.length && <p className="media-empty">{t('media.post.noQuotes')}</p>}
              </div>
            )}
            <form className="media-quote-composer" onSubmit={handleQuote} data-track="ui.1f8d65c440.13">
              <label htmlFor="media-quote-body">{t('media.post.quoteLabel')}</label>
              <textarea
                id="media-quote-body"
                value={quoteBody}
                onChange={(event) => setQuoteBody(event.target.value)}
                placeholder={t('media.post.quotePlaceholder')}
                maxLength={2000}
                rows={3}
              />
              <button type="submit" disabled={quoting || !quoteBody.trim()} data-track="ui.1f8d65c440.14">
                {quoting ? t('media.post.quotePosting') : t('media.post.quote')}
              </button>
            </form>
            <MediaReplyComposer parentId={id} onReply={handleNewReply} />
            <div className="media-replies-section">
              <div className="media-replies-heading">
                <h2>{t('media.post.replies')} ({post.reply_count})</h2>
                <label className="media-reply-sort">
                  <span className="sr-only">{t('media.post.replySort')}</span>
                  <select
                    value={replySort}
                    onChange={(event) => setReplySort(event.target.value)}
                    aria-label={t('media.post.replySort')}
                  >
                    <option value="latest">{t('media.post.latest')}</option>
                    <option value="relevant">{t('media.post.relevant')}</option>
                  </select>
                </label>
              </div>
              {replies.map(reply => (
                <MediaPostCard key={reply.id} post={reply} truncateBody showAbsoluteTimestamp />
              ))}
              {repliesError && <div className="media-error" role="alert"><p>{t('common.sectionLoadFailed')}</p><button type="button" onClick={load} data-track="ui.1f8d65c440.15">{t('common.retry')}</button></div>}
              {!repliesError && !replies.length && <p className="media-empty">{t('media.post.noReplies')}</p>}
            </div>
          </>
        )}
      </div>
  );
}
