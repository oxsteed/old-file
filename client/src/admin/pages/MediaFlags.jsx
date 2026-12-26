import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import { getCsrfToken } from '../../api/csrfToken';

// Pentest fix: this page posts through raw axios, bypassing the shared
// instance's CSRF interceptor, so every mutation below attaches the
// token itself for cookie sessions.
function csrfHeaders() {
  const token = getCsrfToken();
  return token ? { 'X-CSRF-Token': token } : {};
}
import { getMediaCreatorWorkReviews, resolveMediaCreatorWorkReview } from '../../api/media';
import ConfirmDialog from '../lib/ConfirmDialog';
import { useAuth } from '../../context/AuthContext';
import './MediaFlagsExperience.css';
import { trapDialogFocus } from '../../utils/dialogFocus';

// ADM-028: flag decisions (dismiss / remove / DMCA takedown) are destructive
// one-click actions with no confirmation and — for DMCA — no restore path.
// They now go through a confirmation dialog (reason required for remove/DMCA,
// recorded server-side as moderation_reason), and removed/DMCA posts get a
// restore button wired to the new DMCA-aware restore endpoint.
// Dec 2 audit batch (B15, P2-12): the dialog copy lives on media.admin.flags
// (five shipped locales) instead of hardcoded English. The config is built
// inside the component because it needs t().
export default function MediaFlagsPage() {
  const { user } = useAuth();
  return <MediaFlagsWorkspace key={user?.id || 'anonymous'} />;
}
function MediaFlagsWorkspace() {
  const { t } = useTranslation();
  const REVIEW_DIALOG_CONFIG = {
    dismiss: { title: t('media.admin.flags.reviewDismissTitle'), confirm: t('media.admin.flags.reviewDismissConfirm'), danger: false, requireReason: false },
    remove: { title: t('media.admin.flags.reviewRemoveTitle'), confirm: t('media.admin.flags.reviewRemoveConfirm'), danger: true, requireReason: true },
    dmca: { title: t('media.admin.flags.reviewDmcaTitle'), confirm: t('media.admin.flags.reviewDmcaConfirm'), danger: true, requireReason: true },
  };
  const [flags, setFlags] = useState([]);
  const [pendingPosts, setPendingPosts] = useState([]);
  const [approvalReasons, setApprovalReasons] = useState({});
  const [verificationRequests, setVerificationRequests] = useState([]);
  const [verificationNotes, setVerificationNotes] = useState({});
  const [verificationError, setVerificationError] = useState('');
  const [verificationNotice, setVerificationNotice] = useState('');
  const [status, setStatus] = useState('open');
  const [loading, setLoading] = useState(true);
  const [workReviews, setWorkReviews] = useState([]);
  const [workReviewReasons, setWorkReviewReasons] = useState({});
  const [workReviewError, setWorkReviewError] = useState('');
  const [workReviewPending, setWorkReviewPending] = useState(null);
  const workLock = useRef(false);
  const [csamTakedownUrl, setCsamTakedownUrl] = useState('');
  const [csamTakedownNote, setCsamTakedownNote] = useState('');
  const [csamTakedownMessage, setCsamTakedownMessage] = useState('');
  const [csamTakedownPending, setCsamTakedownPending] = useState(false);
  const [communitySuggestions, setCommunitySuggestions] = useState([]);
  const [communitySuggestionNotes, setCommunitySuggestionNotes] = useState({});
  const [reviewDialog, setReviewDialog] = useState(null); // { flag, action }
  const [restoreDialog, setRestoreDialog] = useState(null); // { flag }
  const [restoreReason, setRestoreReason] = useState('');
  const [restoreCounterNotice, setRestoreCounterNotice] = useState('');
  const [restoreError, setRestoreError] = useState('');
  const [restorePending, setRestorePending] = useState(false);
  // Dec 2 audit batch (B12): restores queue for a second admin, and a DMCA
  // restore needs a counter-notice recorded for the post first.
  const [restoreNotices, setRestoreNotices] = useState([]);
  const [restoreNoticesLoading, setRestoreNoticesLoading] = useState(false);
  const [restoreQueued, setRestoreQueued] = useState(() => new Set());
  const [restoreNotice, setRestoreNotice] = useState('');
  const [recordRef, setRecordRef] = useState('');
  const [recordStatement, setRecordStatement] = useState('');
  const [recordPending, setRecordPending] = useState(false);

  const generation = useRef(0);
  const [decisionBusy, setDecisionBusy] = useState(false);
  const [decisionError, setDecisionError] = useState('');
  const decisionLock = useRef(false);
  const restoreLock = useRef(false);
  const restoreRequest = useRef(0);
  const restoreFocus = useRef(null);
  const restorePanel = useRef(null);
  const activeStatus = useRef(status);
  activeStatus.current = status;
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const beginDecision = () => {
    if (decisionLock.current || loading) return false;
    decisionLock.current = true; setDecisionBusy(true); setDecisionError(''); return true;
  };
  const endDecision = () => { decisionLock.current = false; setDecisionBusy(false); };
  const closeRestore = () => {
    if (restoreLock.current) return;
    restoreRequest.current += 1; setRestoreDialog(null);
  };
  useEffect(() => {
    if (!restoreDialog) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const key = event => { if (event.key === 'Escape') closeRestore(); trapDialogFocus(event, restorePanel.current); };
    document.addEventListener('keydown', key);
    const frame = requestAnimationFrame(() => restorePanel.current?.querySelector('textarea')?.focus());
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', key); cancelAnimationFrame(frame);
      requestAnimationFrame(() => restoreFocus.current?.focus?.());
    };
  }, [restoreDialog]);
  const [sectionErrors, setSectionErrors] = useState({});
  const load = async () => {
    if (!active.current) return;
    const request = ++generation.current;
    const requestedStatus = activeStatus.current;
    setLoading(true); setSectionErrors({});
    setFlags([]); setPendingPosts([]); setVerificationRequests([]); setCommunitySuggestions([]); setWorkReviews([]);
    setWorkReviewError(''); setVerificationError('');
    const tasks = [
      ['flags', () => axios.get('/api/admin/media/flags', { params: { status: requestedStatus } }), result => setFlags(result.data.flags || [])],
      ['pending', () => axios.get('/api/admin/media/posts/pending'), result => setPendingPosts(result.data.posts || [])],
      ['work', () => getMediaCreatorWorkReviews({ status: 'open' }), result => setWorkReviews(result.workReviews || [])],
      ['verification', () => axios.get('/api/admin/media/verification-requests', { params: { status: 'submitted' } }), result => setVerificationRequests(result.data.requests || [])],
      ['suggestions', () => axios.get('/api/admin/media/community-suggestions', { params: { status: 'pending' } }), result => setCommunitySuggestions(result.data.suggestions || [])],
    ];
    await Promise.allSettled(tasks.map(async ([name, requestData, accept]) => {
      try {
        const result = await requestData();
        if (request === generation.current && active.current) accept(result);
      } catch (err) {
        if (request !== generation.current || !active.current) return;
        setSectionErrors(current => ({ ...current, [name]: true }));
        if (name === 'work') setWorkReviewError(t('media.creator.reviewQueueError'));
        if (name === 'verification') setVerificationError(err.response?.data?.error || t('media.admin.flags.verificationPermissionError'));
      }
    }));
    if (request === generation.current && active.current) setLoading(false);
  };
  const failure = name => sectionErrors[name] ? <div className="media-admin-error" role="alert">{t('common.sectionLoadFailed')} <button type="button" onClick={load}>{t('common.retry')}</button></div> : null;

  const resolveWork = async (review, decision) => {
    const reason = String(workReviewReasons[review.id] || '').trim();
    if (reason.length < 3 || workLock.current || loading) return;
    workLock.current = true;
    setWorkReviewPending(review.id); setWorkReviewError('');
    try {
      const data = await resolveMediaCreatorWorkReview(review.id, { decision, reason });
      // Dec 2 audit batch (A5): a release queues for a distinct second
      // admin instead of moving money now. Keep the review listed, marked
      // queued, so the requester can see it is waiting on a checker.
      if (data?.pendingAction) {
        setWorkReviews(items => items.map(item => (item.id === review.id ? { ...item, pendingApproval: true } : item)));
        setWorkReviewReasons(items => ({ ...items, [review.id]: '' }));
      } else {
        setWorkReviews(items => items.filter(item => item.id !== review.id));
        setWorkReviewReasons(items => ({ ...items, [review.id]: '' }));
      }
    } catch { setWorkReviewError(t('media.creator.reviewResolveError')); }
    finally { workLock.current = false; setWorkReviewPending(null); }
  };

  const handleVerificationReview = async (id, status) => {
    const note = String(verificationNotes[id] || '').trim();
    if ((status === 'needs_changes' || status === 'rejected') && note.length < 3) return;
    if (!beginDecision()) return;
    try {
      const res = await axios.post(`/api/admin/media/verification-requests/${id}/review`, { status, note }, { headers: csrfHeaders() });
      setVerificationNotes((current) => ({ ...current, [id]: '' }));
      // Dec 2 audit batch (A10, D-1103): an approval queues for a second
      // admin instead of applying immediately; say so, so the first admin
      // does not mistake a queued approval for a decided one.
      setVerificationNotice(res.status === 202 || res.data?.pendingAction
        ? t('media.admin.verificationApprovalQueued')
        : '');
      load();
    } catch (err) {
      setVerificationNotice('');
      setDecisionError(err.response?.data?.error || t('common.failedToUpdate'));
    } finally { endDecision(); }
  };

  const handleApprove = async (id) => {
    const reason = String(approvalReasons[id] || '').trim();
    if (reason.length < 3) return;
    if (!beginDecision()) return;
    try {
      await axios.post(`/api/admin/media/posts/${id}/approve`, { reason }, { headers: csrfHeaders() });
      setApprovalReasons((current) => ({ ...current, [id]: '' }));
      load();
    } catch (err) {
      setDecisionError(err.response?.data?.error || t('common.failedToUpdate'));
    } finally { endDecision(); }
  };

  useEffect(() => { load(); return () => { generation.current += 1; }; }, [status]);

  const handleCsamTakedown = async (event) => {
    event.preventDefault();
    const url = csamTakedownUrl.trim();
    if (!url || csamTakedownPending) return;
    setCsamTakedownPending(true);
    setCsamTakedownMessage('');
    try {
      await axios.post('/api/admin/media/takedowns/by-url', {
        public_url: url,
        note: csamTakedownNote.trim() || undefined,
      }, { headers: csrfHeaders() });
      setCsamTakedownUrl('');
      setCsamTakedownNote('');
      setCsamTakedownMessage(t('media.admin.csamTakedownSuccess'));
      load();
    } catch (err) {
      setCsamTakedownMessage(err.response?.data?.error || t('media.admin.csamTakedownError'));
    } finally {
      setCsamTakedownPending(false);
    }
  };

  // ADM-028: destructive flag decisions require confirmation + a recorded
  // reason. The reason is persisted server-side as the post's
  // moderation_reason.
  const handleReviewConfirm = async (reason) => {
    const { flag, action } = reviewDialog;
    try {
      await axios.post(`/api/admin/media/flags/${flag.id}/review`, {
        action,
        takedownReason: reason || undefined,
      }, { headers: csrfHeaders() });
      setReviewDialog(null);
      load();
    } catch (err) {
      // Rethrow so ConfirmDialog keeps the dialog open and shows the error
      // instead of the decision looking like it landed.
      throw new Error(err.response?.data?.error || err.message);
    }
  };

  // ADM-028: restore path for removed posts, including DMCA takedowns. A DMCA
  // restore requires a counter-notice reference recorded for the post (the
  // server 400s on an unrecorded one) so a legal takedown is never lifted
  // on a typed-in string.
  // Dec 2 audit batch (B12): the restore itself is a second-admin
  // oversight action — this request only queues it (202), and the post
  // stays removed until another administrator approves it.
  const openRestoreDialog = (flag, event) => {
    const requested = ++restoreRequest.current;
    restoreFocus.current = event?.currentTarget;
    setRestoreNoticesLoading(false);
    setRestoreDialog({ flag });
    setRestoreReason('');
    setRestoreCounterNotice('');
    setRestoreError('');
    setRestoreNotices([]);
    setRecordRef('');
    setRecordStatement('');
    if (flag.status === 'dmca') {
      setRestoreNoticesLoading(true);
      axios.get(`/api/admin/media/posts/${flag.post_id}/counter-notices`)
        .then((res) => { if (requested === restoreRequest.current) setRestoreNotices(res.data?.notices || []); })
        .catch(() => { if (requested === restoreRequest.current) setRestoreError(t('common.errorLoading')); })
        .finally(() => { if (requested === restoreRequest.current) setRestoreNoticesLoading(false); });
    }
  };

  const handleRecordCounterNotice = async () => {
    const reference = recordRef.trim();
    if (reference.length < 3) {
      setRestoreError(t('media.admin.flags.recordNoticeRefRequired'));
      return;
    }
    if (restoreLock.current || restoreNoticesLoading) return;
    restoreLock.current = true; setRecordPending(true);
    setRestoreError('');
    try {
      const res = await axios.post(`/api/admin/media/posts/${restoreDialog.flag.post_id}/counter-notices`, { reference, statement: recordStatement.trim() }, { headers: csrfHeaders() });
      const notice = res.data?.notice;
      if (notice) {
        setRestoreNotices((current) => [...current, notice]);
        setRestoreCounterNotice(notice.reference);
        setRecordRef('');
        setRecordStatement('');
      }
    } catch (err) {
      setRestoreError(err.response?.data?.error || err.message);
    } finally {
      restoreLock.current = false; setRecordPending(false);
    }
  };

  const handleRestore = async () => {
    const { flag } = restoreDialog;
    const reason = restoreReason.trim();
    const isDmca = flag.status === 'dmca';
    if (reason.length < 3) {
      setRestoreError(t('media.admin.flags.restoreReasonRequired'));
      return;
    }
    if (isDmca && (restoreCounterNotice.trim().length < 10 || !restoreNotices.some(notice => notice.reference === restoreCounterNotice))) {
      setRestoreError(t('media.admin.flags.restoreCounterNoticeRequired'));
      return;
    }
    if (restoreLock.current || restoreNoticesLoading) return;
    restoreLock.current = true; setRestorePending(true);
    setRestoreError('');
    try {
      const res = await axios.post(`/api/admin/media/posts/${flag.post_id}/restore`, {
        reason,
        counterNoticeRef: isDmca ? restoreCounterNotice.trim() : undefined,
      }, { headers: csrfHeaders() });
      if (res.status === 202) {
        setRestoreQueued((current) => new Set(current).add(flag.post_id));
        setRestoreNotice(t('media.admin.postRestoreQueued'));
      }
      setRestoreDialog(null);
      load();
    } catch (err) {
      setRestoreError(err.response?.data?.error || err.message);
    } finally {
      restoreLock.current = false; setRestorePending(false);
    }
  };

  const handleCommunitySuggestionReview = async (id, decision) => {
    const note = String(communitySuggestionNotes[id] || '').trim();
    if (note.length < 3) return;
    if (!beginDecision()) return;
    try {
      await axios.post(`/api/admin/media/community-suggestions/${id}/review`, { status: decision, note }, { headers: csrfHeaders() });
      setCommunitySuggestionNotes((current) => ({ ...current, [id]: '' }));
      load();
    } catch (err) {
      setDecisionError(err.response?.data?.error || t('common.failedToUpdate'));
    } finally { endDecision(); }
  };

  return (
    <div className="admin-page media-admin-workspace">
      <h1>{t('media.admin.flags.pageTitle')}</h1>
      {decisionError && <p role="alert" className="media-admin-error">{decisionError}</p>}
      {loading && <p role="status">{t('media.admin.flags.loading')}</p>}
      {/* Track D (finding 21): the restaurant media-flag queue lives on its
          own dedicated page; this link wires the two queues together. */}
      <p>
        <a href="/admin/restaurants/media-flags">{t('adminRestaurantMediaFlags.linkFromGeneral')}</a>
      </p>
      <section aria-labelledby="media-admin-flags-title"><h2 id="media-admin-flags-title">{t('media.admin.flags.pageTitle')}</h2>
      <div className="admin-filters">
        {['open', 'dismissed', 'removed', 'dmca'].map(s => (
          <button
            key={s}
            disabled={decisionBusy || Boolean(reviewDialog) || Boolean(restoreDialog)}
            onClick={() => { if (s !== status) { setFlags([]); setLoading(true); setStatus(s); } }}
            aria-pressed={status === s}
            className={status === s ? 'active' : ''}
          >
            {t(`media.admin.flags.filter${s.charAt(0).toUpperCase()}${s.slice(1)}`)}
          </button>
        ))}
      </div>
      {restoreNotice && <p role="status">{restoreNotice}</p>}
      {failure('flags')}
      {loading ? <p role="status">{t('media.admin.flags.loading')}</p> : (
        <div className="media-admin-table-wrap" tabIndex={0} role="region" aria-label={t('media.admin.flags.pageTitle')}><table className="admin-table">
          <thead>
            <tr>
              <th>{t('media.admin.flags.tablePost')}</th>
              <th>{t('media.admin.flags.tableActor')}</th>
              <th>{t('media.admin.flags.tableReason')}</th>
              <th>{t('media.admin.flags.tableNote')}</th>
              <th>{t('media.admin.flags.tableCreated')}</th>
              <th>{t('media.admin.flags.tableActions')}</th>
            </tr>
          </thead>
          <tbody>
            {flags.map(f => (
              <tr key={f.id}>
                <td>{f.post_body?.slice(0, 80)}...</td>
                <td>@{f.actor_handle}</td>
                <td>{f.reason}</td>
                <td>{f.note}</td>
                <td>{new Date(f.created_at).toLocaleString()}</td>
                <td>
                  {f.status === 'open' && (
                    <>
                      <button disabled={loading || decisionBusy} onClick={() => setReviewDialog({ flag: f, action: 'dismiss' })}>{t('media.admin.flags.dismiss')}</button>
                      <button disabled={loading || decisionBusy} onClick={() => setReviewDialog({ flag: f, action: 'remove' })}>{t('media.admin.flags.remove')}</button>
                      <button disabled={loading || decisionBusy} onClick={() => setReviewDialog({ flag: f, action: 'dmca' })}>{t('media.admin.flags.dmca')}</button>
                    </>
                  )}
                  {(f.status === 'removed' || f.status === 'dmca') && (
                    <button onClick={(event) => openRestoreDialog(f, event)} disabled={restoreQueued.has(f.post_id)}>{t('media.admin.flags.restore')}</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      {!loading && !sectionErrors.flags && !flags.length && <p>{t('media.admin.flags.noFlags')}</p>}

      </section>
      <section aria-labelledby="media-admin-csam-takedown-title">
        <h2 id="media-admin-csam-takedown-title">{t('media.admin.csamTakedownTitle')}</h2>
        <p>{t('media.admin.csamTakedownHint')}</p>
        <form className="admin-card" onSubmit={handleCsamTakedown}>
          <label htmlFor="media-csam-takedown-url">{t('media.admin.csamTakedownUrl')}</label>
          <input id="media-csam-takedown-url" type="url" required value={csamTakedownUrl} onChange={(event) => setCsamTakedownUrl(event.target.value)} />
          <label htmlFor="media-csam-takedown-note">{t('media.admin.csamTakedownNote')}</label>
          <textarea id="media-csam-takedown-note" rows={2} value={csamTakedownNote} onChange={(event) => setCsamTakedownNote(event.target.value)} />
          <button type="submit" disabled={csamTakedownPending || !csamTakedownUrl.trim()}>{t('media.admin.csamTakedownSubmit')}</button>
          {csamTakedownMessage && <p role="status">{csamTakedownMessage}</p>}
        </form>
      </section>
      <section aria-labelledby="media-admin-work-reviews-title">
        <h2 id="media-admin-work-reviews-title">{t('media.creator.workReviews')}</h2>
        <p>{t('media.creator.adminReviewHint')}</p>
        {workReviewError && <p role="alert">{workReviewError}</p>}
        {!loading && !workReviewError && !workReviews.length && <p>{t('media.creator.noWorkReviews')}</p>}
        {workReviews.map(review => <article key={review.id} className="admin-card">
          <h3>{t(`media.creator.reviewKinds.${review.kind}`)} · {review.reference_id}</h3>
          <p>{review.reason}</p>
          {review.pendingApproval && <p role="status">{t('media.creator.workReviewQueued')}</p>}
          <label htmlFor={`media-review-reason-${review.id}`}>{t('media.creator.reviewDecisionReason')}</label>
          <textarea id={`media-review-reason-${review.id}`} maxLength={4000} value={workReviewReasons[review.id] || ''} onChange={event => setWorkReviewReasons(items => ({ ...items, [review.id]: event.target.value }))} disabled={Boolean(review.pendingApproval)} />
          <div className="admin-actions">
            <button type="button" onClick={() => resolveWork(review, 'resume')} disabled={loading || Boolean(workReviewPending) || Boolean(review.pendingApproval) || (workReviewReasons[review.id] || '').trim().length < 3}>{t('media.creator.resumeWork')}</button>
            <button type="button" onClick={() => resolveWork(review, 'release')} disabled={loading || Boolean(workReviewPending) || Boolean(review.pendingApproval) || (workReviewReasons[review.id] || '').trim().length < 3}>{t('media.creator.releaseWork')}</button>
          </div>
        </article>)}
      </section>
      <section>
        <h2>{t('media.admin.flags.verificationTitle')}</h2>
        {verificationError && <p>{verificationError}</p>}
        {verificationNotice && <p role="status">{verificationNotice}</p>}
        {!loading && !verificationError && !verificationRequests.length ? <p>{t('media.admin.flags.verificationEmpty')}</p> : (
          <div className="media-admin-table-wrap" tabIndex={0} role="region" aria-label={t('media.admin.flags.pageTitle')}><table className="admin-table">
            <thead><tr><th>{t('media.admin.flags.tableEntity')}</th><th>{t('media.admin.flags.tableRequester')}</th><th>{t('media.admin.flags.tableDetails')}</th><th>{t('media.admin.flags.tableReviewNote')}</th><th>{t('media.admin.flags.tableActions')}</th></tr></thead>
            <tbody>
              {verificationRequests.map((request) => (
                <tr key={request.id}>
                  <td>{request.entity_type}: {request.entity_name || request.entity_id}</td>
                  <td>{request.requester_name || request.requester_email}</td>
                  <td>{request.details?.notes || '—'}</td>
                  <td><input value={verificationNotes[request.id] || ''} onChange={(event) => setVerificationNotes((current) => ({ ...current, [request.id]: event.target.value }))} placeholder={t('media.admin.flags.verificationNotePlaceholder')} /></td>
                  <td>
                    <button type="button" disabled={decisionBusy || loading} onClick={() => handleVerificationReview(request.id, 'approved')}>{t('media.admin.flags.verificationApprove')}</button>
                    <button type="button" onClick={() => handleVerificationReview(request.id, 'needs_changes')} disabled={decisionBusy || loading || (verificationNotes[request.id] || '').trim().length < 3}>{t('media.admin.flags.verificationNeedsChanges')}</button>
                    <button type="button" onClick={() => handleVerificationReview(request.id, 'rejected')} disabled={decisionBusy || loading || (verificationNotes[request.id] || '').trim().length < 3}>{t('media.admin.flags.verificationReject')}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </section>
      <section>
        <h2>{t('media.admin.flags.suggestionsTitle')}</h2>
        {failure('suggestions')}
        {!loading && !sectionErrors.suggestions && !communitySuggestions.length ? <p>{t('media.admin.flags.suggestionsEmpty')}</p> : (
          communitySuggestions.map((item) => (
            <article key={item.id} className="admin-card">
              <h3>{item.title}</h3>
              <p><strong>{item.geo_scope}</strong> · {item.category} · requested by {item.requester_name || item.requester_email}</p>
              {item.description && <p>{item.description}</p>}
              <label htmlFor={`media-space-suggestion-note-${item.id}`}>{t('media.admin.flags.suggestionReviewNote')}</label>
              <textarea id={`media-space-suggestion-note-${item.id}`} rows={2} maxLength={2000} value={communitySuggestionNotes[item.id] || ''} onChange={(event) => setCommunitySuggestionNotes((current) => ({ ...current, [item.id]: event.target.value }))} placeholder={t('media.admin.flags.suggestionNotePlaceholder')} />
              <div className="admin-actions">
                <button type="button" onClick={() => handleCommunitySuggestionReview(item.id, 'approved')} disabled={decisionBusy || loading || (communitySuggestionNotes[item.id] || '').trim().length < 3}>{t('media.admin.flags.suggestionApprove')}</button>
                <button type="button" onClick={() => handleCommunitySuggestionReview(item.id, 'rejected')} disabled={decisionBusy || loading || (communitySuggestionNotes[item.id] || '').trim().length < 3}>{t('media.admin.flags.suggestionReject')}</button>
              </div>
            </article>
          ))
        )}
      </section>
      <section>
        <h2>{t('media.admin.flags.pendingTitle')}</h2>
        {failure('pending')}
        {!loading && !sectionErrors.pending && !pendingPosts.length ? <p>{t('media.admin.flags.pendingEmpty')}</p> : (
          <div className="media-admin-table-wrap" tabIndex={0} role="region" aria-label={t('media.admin.flags.pageTitle')}><table className="admin-table">
            <thead><tr><th>{t('media.admin.flags.tablePost')}</th><th>{t('media.admin.flags.tableActor')}</th><th>{t('media.admin.flags.tableSafetyState')}</th><th>{t('media.admin.flags.tableApprovalReason')}</th><th>{t('media.admin.flags.tableAction')}</th></tr></thead>
            <tbody>
              {pendingPosts.map((post) => (
                <tr key={post.id}>
                  <td>{post.body?.slice(0, 80)}...</td>
                  <td>@{post.actor_handle}</td>
                  <td>{post.processing_status} / {post.csam_status}</td>
                  <td>
                    <input
                      value={approvalReasons[post.id] || ''}
                      onChange={(event) => setApprovalReasons((current) => ({ ...current, [post.id]: event.target.value }))}
                      placeholder={t('media.admin.flags.pendingApproveReasonPlaceholder')}
                    />
                  </td>
                  <td><button type="button" disabled={decisionBusy || loading || (approvalReasons[post.id] || '').trim().length < 3} onClick={() => handleApprove(post.id)}>{t('media.admin.flags.pendingApprove')}</button></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </section>

      {reviewDialog && (
        <ConfirmDialog
          open
          title={REVIEW_DIALOG_CONFIG[reviewDialog.action].title}
          message={
            <>
              <p>@{reviewDialog.flag.actor_handle}: {reviewDialog.flag.post_body?.slice(0, 140)}{reviewDialog.flag.post_body?.length > 140 ? '…' : ''}</p>
              <p className="mt-1 text-fg-gray dark:text-gray-400">{t('media.admin.flags.reviewReasonReported')} {reviewDialog.flag.reason}</p>
            </>
          }
          confirmLabel={REVIEW_DIALOG_CONFIG[reviewDialog.action].confirm}
          danger={REVIEW_DIALOG_CONFIG[reviewDialog.action].danger}
          requireReason={REVIEW_DIALOG_CONFIG[reviewDialog.action].requireReason}
          reasonLabel={t('media.admin.flags.reviewReasonLabel')}
          reasonPlaceholder={reviewDialog.action === 'dmca'
            ? t('media.admin.flags.reviewReasonPlaceholderDmca')
            : t('media.admin.flags.reviewReasonPlaceholderRemove')}
          onConfirm={handleReviewConfirm}
          onClose={() => setReviewDialog(null)}
        />
      )}

      {restoreDialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="media-admin-restore-title"
          onClick={closeRestore}
        >
          <div
            ref={restorePanel}
            className="media-admin-restore-panel w-full max-w-md rounded-lg bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="media-admin-restore-title" className="text-lg font-semibold text-gray-900 dark:text-white">
              {restoreDialog.flag.status === 'dmca' ? t('media.admin.flags.restoreDmcaTitle') : t('media.admin.flags.restoreTitle')}
            </h2>
            <p className="mt-2 text-sm text-gray-700 dark:text-gray-300">
              @{restoreDialog.flag.actor_handle}: {restoreDialog.flag.post_body?.slice(0, 140)}{restoreDialog.flag.post_body?.length > 140 ? '…' : ''}
            </p>
            <div className="mt-4">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                {t('media.admin.flags.restoreReasonLabel')} <span className="text-fg-red-muted">*</span>
              </label>
              <textarea
                value={restoreReason}
                onChange={(e) => setRestoreReason(e.target.value)}
                rows={3}
                placeholder={t('media.admin.flags.restoreReasonPlaceholder')}
                className="w-full rounded-md bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white text-sm p-2 focus:outline-none focus:border-line-blue-500"
              />
            </div>
            {restoreDialog.flag.status === 'dmca' && (
              <div className="mt-4">
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  {t('media.admin.flags.restoreCounterNoticeLabel')} <span className="text-fg-red-muted">*</span>
                </label>
                {restoreNoticesLoading ? (
                  <p className="text-sm text-fg-gray dark:text-gray-400">{t('media.admin.flags.restoreNoticesLoading')}</p>
                ) : restoreNotices.length ? (
                  <select
                    value={restoreCounterNotice}
                    onChange={(e) => setRestoreCounterNotice(e.target.value)}
                    className="w-full rounded-md bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white text-sm p-2 focus:outline-none focus:border-line-blue-500"
                  >
                    <option value="">{t('media.admin.flags.restoreCounterNoticeSelect')}</option>
                    {restoreNotices.map((notice) => (
                      <option key={notice.id} value={notice.reference}>
                        {notice.reference}{notice.recorded_by_name ? ` — ${notice.recorded_by_name}` : ''}
                      </option>
                    ))}
                  </select>
                ) : (
                  <p className="text-sm text-fg-gray dark:text-gray-400">{t('media.admin.flags.restoreNoNotices')}</p>
                )}
                <p className="mt-1 text-xs text-fg-gray dark:text-gray-400">
                  {t('media.admin.flags.restoreCounterNoticeHint')}
                </p>
                <div className="mt-3 rounded-md border border-gray-300 dark:border-gray-700 p-3">
                  <p className="text-sm font-medium text-gray-700 dark:text-gray-300">{t('media.admin.flags.recordNoticeTitle')}</p>
                  <input
                    type="text"
                    value={recordRef}
                    onChange={(e) => setRecordRef(e.target.value)}
                    placeholder={t('media.admin.flags.recordNoticeRefPlaceholder')}
                    className="mt-2 w-full rounded-md bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white text-sm p-2 focus:outline-none focus:border-line-blue-500"
                  />
                  <textarea
                    value={recordStatement}
                    onChange={(e) => setRecordStatement(e.target.value)}
                    rows={2}
                    placeholder={t('media.admin.flags.recordNoticeStatementPlaceholder')}
                    className="mt-2 w-full rounded-md bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white text-sm p-2 focus:outline-none focus:border-line-blue-500"
                  />
                  <button
                    type="button"
                    onClick={handleRecordCounterNotice}
                    disabled={recordPending || restorePending || restoreNoticesLoading}
                    className="mt-2 px-3 py-1.5 rounded-md text-sm font-medium text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-85"
                  >
                    {recordPending ? t('media.admin.flags.recordNoticeSubmitting') : t('media.admin.flags.recordNoticeSubmit')}
                  </button>
                </div>
              </div>
            )}
            {restoreError && (
              <div className="mt-3 text-sm text-fg-red-muted" role="alert">{restoreError}</div>
            )}
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={closeRestore}
                disabled={restorePending || recordPending}
                className="px-4 py-2 rounded-md text-sm font-medium text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-85"
              >
                {t('media.admin.flags.restoreCancel')}
              </button>
              <button
                type="button"
                onClick={handleRestore}
                disabled={restorePending || recordPending || restoreNoticesLoading}
                className="px-4 py-2 rounded-md text-sm font-medium text-on-solid bg-solid-blue hover:bg-solid-blue-hover disabled:opacity-85"
              >
                {restorePending ? t('media.admin.flags.restoreSubmitting') : t('media.admin.flags.restoreSubmit')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
