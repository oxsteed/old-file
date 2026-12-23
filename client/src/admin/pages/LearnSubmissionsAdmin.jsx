/**
 * LearnSubmissionsAdmin.jsx
 * Admin review queue for user-generated guide submissions.
 * Route: /admin/learn/submissions
 */

import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BookOpen, CheckCircle, XCircle, Clock, ChevronDown, ChevronUp,
  RefreshCw, Filter, ExternalLink, MessageSquare,
} from 'lucide-react';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';

/** Parse a value that may be an array, a JSON-encoded array string, or garbage. */
function safeList(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || !value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// ── Constants ──────────────────────────────────────────────────────────────────

const STATUS_OPTIONS = ['pending', 'approved', 'rejected', 'all'];

const STATUS_COLORS = {
  pending:  { bg: 'bg-yellow-100 text-yellow-800', dark: 'dark:bg-yellow-900/30 dark:text-yellow-300' },
  approved: { bg: 'bg-green-100  text-green-800',  dark: 'dark:bg-green-900/30  dark:text-green-300'  },
  rejected: { bg: 'bg-red-100    text-red-800',    dark: 'dark:bg-red-900/30    dark:text-red-300'    },
};

const DIFFICULTY_COLORS = {
  Easy:   'text-green-600  dark:text-green-400',
  Medium: 'text-yellow-600 dark:text-yellow-400',
  Hard:   'text-red-600    dark:text-red-400',
};

const getCategoryLabels = (t) => ({
  plumbing:    t('adminLearnSubmissions.categoryPlumbing'),
  electrical:  t('adminLearnSubmissions.categoryElectrical'),
  carpentry:   t('adminLearnSubmissions.categoryCarpentry'),
  hvac:        t('adminLearnSubmissions.categoryHvac'),
  painting:    t('adminLearnSubmissions.categoryPainting'),
  'car-care':  t('adminLearnSubmissions.categoryCarCare'),
  landscaping: t('adminLearnSubmissions.categoryLandscaping'),
  maintenance: t('adminLearnSubmissions.categoryMaintenance'),
});

// ── Helper components ──────────────────────────────────────────────────────────

/**
 * VideoPublishCountdown — pending community videos go live automatically
 * 24 hours after submission unless blocked. Shows the remaining time so
 * admins can see at a glance which submissions need a decision soon.
 */
function VideoPublishCountdown({ createdAt }) {
  const { t } = useTranslation();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(id);
  }, []);

  if (!createdAt) return null;
  const remaining = new Date(createdAt).getTime() + 24 * 3600 * 1000 - now;
  if (remaining <= 0) {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-700 text-red-600 dark:text-red-400">
        <Clock size={11} />
        {t('adminLearnSubmissions.videoGoesLiveNow')}
      </span>
    );
  }
  const hours = Math.floor(remaining / 3600000);
  const minutes = Math.floor((remaining % 3600000) / 60000);
  const time = hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
  const urgent = remaining < 2 * 3600000;
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-700 ${
      urgent ? 'text-amber-600 dark:text-amber-400' : 'text-fg-gray-muted dark:text-gray-400'
    }`}>
      <Clock size={11} />
      {t('adminLearnSubmissions.videoGoesLiveIn', { time })}
    </span>
  );
}

function StatusBadge({ status }) {
  const { t } = useTranslation();
  const c = STATUS_COLORS[status] ?? STATUS_COLORS.pending;
  const label =
    status === 'pending' ? t('adminLearnSubmissions.statusPending') :
    status === 'approved' ? t('adminLearnSubmissions.statusApproved') :
    status === 'rejected' ? t('adminLearnSubmissions.statusRejected') :
    status.charAt(0).toUpperCase() + status.slice(1);
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-700 ${c.bg} ${c.dark}`}>
      {status === 'pending'  && <Clock      size={11} />}
      {status === 'approved' && <CheckCircle size={11} />}
      {status === 'rejected' && <XCircle    size={11} />}
      {label}
    </span>
  );
}

function ExpandedSubmission({ sub, onReview }) {
  const { t } = useTranslation();
  const [note, setNote]         = useState('');
  const [loading, setLoading]   = useState(false);
  const [localErr, setLocalErr] = useState('');

  const submit = async (action) => {
    setLoading(true);
    setLocalErr('');
    try {
      await onReview(sub.id, action, note.trim() || undefined);
    } catch (e) {
      setLocalErr(e?.response?.data?.message ?? t('adminLearnSubmissions.actionFailed'));
    } finally {
      setLoading(false);
    }
  };

  const steps  = safeList(sub.steps);
  const skills = safeList(sub.skills);
  const tools  = safeList(sub.tools);
  const CATEGORY_LABELS = getCategoryLabels(t);
  const difficultyLabels = {
    Easy:   t('adminLearnSubmissions.difficultyEasy'),
    Medium: t('adminLearnSubmissions.difficultyMedium'),
    Hard:   t('adminLearnSubmissions.difficultyHard'),
  };

  return (
    <div className="border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 px-5 py-4 space-y-4">

      {/* Meta row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
        <div>
          <p className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400 mb-0.5">{t('adminLearnSubmissions.labelCategory')}</p>
          <p className="font-600 text-gray-800 dark:text-gray-200">{CATEGORY_LABELS[sub.category] ?? sub.category}</p>
        </div>
        <div>
          <p className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400 mb-0.5">{t('adminLearnSubmissions.labelDifficulty')}</p>
          <p className={`font-700 ${DIFFICULTY_COLORS[sub.difficulty] ?? ''}`}>{difficultyLabels[sub.difficulty] ?? sub.difficulty}</p>
        </div>
        <div>
          <p className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400 mb-0.5">{t('adminLearnSubmissions.labelEstTime')}</p>
          <p className="font-600 text-gray-800 dark:text-gray-200">{t('adminLearnSubmissions.estMinutes', { minutes: sub.estimated_minutes })}</p>
        </div>
        <div>
          <p className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400 mb-0.5">{t('adminLearnSubmissions.labelSubmitted')}</p>
          <p className="font-600 text-gray-800 dark:text-gray-200">
            {new Date(sub.submitted_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
          </p>
        </div>
      </div>

      {/* Intro */}
      <div>
        <p className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400 mb-1">{t('adminLearnSubmissions.labelIntro')}</p>
        <p className="text-sm text-gray-700 dark:text-gray-300 leading-relaxed">{sub.intro}</p>
      </div>

      {/* Steps */}
      <div>
        <p className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400 mb-2">
          {t('adminLearnSubmissions.stepsCount', { count: steps.length })}
        </p>
        <ol className="space-y-1.5">
          {steps.map((s, i) => (
            <li key={i} className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
              <span className="flex-shrink-0 w-5 h-5 rounded bg-orange-100 dark:bg-orange-900/30 text-orange-600 dark:text-orange-400 text-xs font-800 flex items-center justify-center mt-0.5">
                {i + 1}
              </span>
              {s}
            </li>
          ))}
        </ol>
      </div>

      {/* Skills */}
      <div>
        <p className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400 mb-2">{t('adminLearnSubmissions.labelSkills')}</p>
        <div className="flex flex-wrap gap-1.5">
          {skills.map((sk, i) => (
            <span key={i} className="px-2 py-0.5 rounded-full bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300 text-xs font-600">
              {sk}
            </span>
          ))}
        </div>
      </div>

      {/* Tools (if any) */}
      {tools.length > 0 && (
        <div>
          <p className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400 mb-2">{t('adminLearnSubmissions.labelTools')}</p>
          <div className="space-y-1">
            {tools.map((t, i) => (
              <div key={i} className="flex items-center gap-2 text-sm">
                <span className="text-gray-700 dark:text-gray-300 flex-1">{t.name}</span>
                {t.buy_url && (
                  <a href={t.buy_url} target="_blank" rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-700 text-orange-600 dark:text-orange-400 hover:underline">
                    {t('adminLearnSubmissions.buy')} <ExternalLink size={10} />
                  </a>
                )}
                {t.rent_url && (
                  <a href={t.rent_url} target="_blank" rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-700 text-sky-600 dark:text-sky-400 hover:underline">
                    {t('adminLearnSubmissions.rent')} <ExternalLink size={10} />
                  </a>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Video */}
      {sub.video_url && (
        <div>
          <p className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400 mb-1">{t('adminLearnSubmissions.labelVideo')}</p>
          <a href={sub.video_url} target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-sm text-blue-600 dark:text-blue-400 hover:underline">
            {sub.video_url.slice(0, 60)}{sub.video_url.length > 60 ? '…' : ''}
            <ExternalLink size={12} />
          </a>
        </div>
      )}

      {/* License note */}
      {sub.license_note && (
        <div>
          <p className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400 mb-1">{t('adminLearnSubmissions.labelLicenseNote')}</p>
          <p className="text-sm text-yellow-800 dark:text-yellow-300 bg-yellow-50 dark:bg-yellow-900/20 border border-line-yellow-200 dark:border-yellow-700 rounded-lg px-3 py-2">
            {sub.license_note}
          </p>
        </div>
      )}

      {/* Existing reviewer note */}
      {sub.reviewer_note && (
        <div>
          <p className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400 mb-1">{t('adminLearnSubmissions.labelPriorReviewerNote')}</p>
          <p className="text-sm text-fg-gray dark:text-gray-400 italic">{sub.reviewer_note}</p>
        </div>
      )}

      {/* Review actions (only when pending) */}
      {sub.status === 'pending' && (
        <div className="border-t border-gray-200 dark:border-gray-700 pt-4 space-y-3">
          <p className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400 flex items-center gap-1">
            <MessageSquare size={12} /> {t('adminLearnSubmissions.labelReviewNote')}
          </p>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            placeholder={t('adminLearnSubmissions.reviewNotePlaceholder')}
            className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600
              bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-200
              text-sm resize-none focus:outline-none focus:border-line-orange-500"
          />
          {localErr && (
            <p className="text-sm text-red-600 dark:text-red-400 font-600">{localErr}</p>
          )}
          <div className="flex items-center gap-2">
            <button
              disabled={loading}
              onClick={() => submit('approve')}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-green-600
                hover:bg-surf-green-700 text-fg-white text-sm font-700 transition-colors disabled:opacity-85">
              <CheckCircle size={14} />
              {loading ? t('adminLearnSubmissions.saving') : t('adminLearnSubmissions.approve')}
            </button>
            <button
              disabled={loading}
              onClick={() => submit('reject')}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-red-600
                hover:bg-surf-red-700 text-fg-white text-sm font-700 transition-colors disabled:opacity-85">
              <XCircle size={14} />
              {loading ? t('adminLearnSubmissions.saving') : t('adminLearnSubmissions.reject')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Main page ──────────────────────────────────────────────────────────────────

function QueuePagination({ page, onPrevious, onNext, hasNext, loading }) {
  const { t } = useTranslation();
  return <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 px-5 py-3 dark:border-gray-700">
    <button type="button" onClick={onPrevious} disabled={!page || loading}
      className="min-h-11 rounded-lg px-3 text-sm disabled:opacity-85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-line-orange-500">
      {t('reviewW11Learn.previousPage')}
    </button>
    <span aria-live="polite" className="text-sm">{t('reviewW11Learn.pageNumber', { page: page + 1 })}</span>
    <button type="button" onClick={onNext} disabled={!hasNext || loading}
      className="min-h-11 rounded-lg px-3 text-sm disabled:opacity-85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-line-orange-500">
      {t('reviewW11Learn.nextPage')}
    </button>
  </div>;
}

export default function LearnSubmissionsAdmin() {
  const { t } = useTranslation();
  const [submissions, setSubmissions] = useState([]);
  const [total,       setTotal]       = useState(0);
  const [status,      setStatus]      = useState('pending');
  const [expanded,    setExpanded]    = useState(null);   // submission id
  const [page,        setPage]        = useState(0);

  const PAGE_SIZE = 25;
  const CATEGORY_LABELS = getCategoryLabels(t);
  const difficultyLabels = {
    Easy:   t('adminLearnSubmissions.difficultyEasy'),
    Medium: t('adminLearnSubmissions.difficultyMedium'),
    Hard:   t('adminLearnSubmissions.difficultyHard'),
  };
  const statusLabels = {
    pending:  t('adminLearnSubmissions.statusPending'),
    approved: t('adminLearnSubmissions.statusApproved'),
    rejected: t('adminLearnSubmissions.statusRejected'),
    all:      t('adminLearnSubmissions.statusAll'),
  };

  // Abortable submissions load. A failed refetch keeps the previous list on
  // screen and surfaces a retryable error instead of clearing it.
  const { data: submissionsData, error, loading, reload } = useAbortableFetch(async (signal) => {
    const { data } = await adminApi.get('/learn/admin/submissions', {
      params: { status, limit: PAGE_SIZE, offset: page * PAGE_SIZE },
      signal,
    });
    return { submissions: data.submissions ?? [], total: data.total ?? 0 };
  }, [status, page]);

  useEffect(() => {
    if (submissionsData) {
      setSubmissions(submissionsData.submissions);
      setTotal(submissionsData.total);
    }
  }, [submissionsData]);

  const load = reload;

  const handleReview = async (id, action, reviewer_note) => {
    await adminApi.patch(`/learn/admin/submissions/${id}`, { action, reviewer_note });
    // Refresh to reflect new status
    reload();
    setExpanded(null);
  };

  // ── Community video submissions (24h auto-publish unless blocked) ──
  const [videoStatus, setVideoStatus] = useState('pending');
  const [videoActionError, setVideoActionError] = useState('');
  const [videoDecisionBusy, setVideoDecisionBusy] = useState(false);
  const [videoPage, setVideoPage] = useState(0);
  const [videoCursors, setVideoCursors] = useState([null]);
  const videoCursor = videoCursors[videoPage];
  const { data: videosData, error: videosError, loading: videosLoading, reload: reloadVideos } =
    useAbortableFetch(async (signal) => {
      const { data } = await adminApi.get('/learn/admin/video-submissions', {
        params: { status: videoStatus, cursor: videoCursor || undefined },
        signal,
      });
      return { ...data, submissions: data.submissions ?? [], request_cursor: videoCursor || null, request_status: videoStatus };
    }, [videoStatus, videoCursor]);

  const videos = videosData?.submissions || [];
  const videosCurrent = videosData?.request_cursor === (videoCursor || null) && videosData?.request_status === videoStatus;

  const handleVideoDecision = async (id, decision) => {
    if (videoDecisionBusy) return;
    setVideoActionError(''); setVideoDecisionBusy(true);
    try {
      await adminApi.post(`/learn/admin/video-submissions/${id}/${decision}`);
      reloadVideos();
    } catch (error) {
      setVideoActionError(t(error.response?.data?.code === 'video_moderated'
        ? 'reviewW11Learn.videoModerated' : 'reviewW11Learn.moderationActionFailed'));
    } finally { setVideoDecisionBusy(false); }
  };

  // ── Flagged community videos (dismiss / move to the right guide / delete) ──
  const [flagStatus, setFlagStatus] = useState('open');
  const [flagActionError, setFlagActionError] = useState('');
  const [flagDecisionBusy, setFlagDecisionBusy] = useState(false);
  const [flagPage, setFlagPage] = useState(0);
  const [flagCursors, setFlagCursors] = useState([null]);
  const flagCursor = flagCursors[flagPage];
  const [moveTarget, setMoveTarget] = useState({});
  const [guideOptions, setGuideOptions] = useState([]);
  const { data: flagsData, error: flagsError, loading: flagsLoading, reload: reloadFlags } =
    useAbortableFetch(async (signal) => {
      const { data } = await adminApi.get('/learn/admin/video-flags', {
        params: { status: flagStatus, cursor: flagCursor || undefined },
        signal,
      });
      return { ...data, flags: data.flags ?? [], request_cursor: flagCursor || null, request_status: flagStatus };
    }, [flagStatus, flagCursor]);

  const flags = flagsData?.flags || [];
  const flagsCurrent = flagsData?.request_cursor === (flagCursor || null) && flagsData?.request_status === flagStatus;

  // Guide options for the "move to the right guide" picker — loaded once.
  useEffect(() => {
    let cancelled = false;
    adminApi.get('/learn/admin/guides')
      .then(({ data }) => {
        if (!cancelled) setGuideOptions((data.guides ?? []).map((g) => ({ id: g.id, title: g.title })));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const handleFlagDecision = async (id, action, body) => {
    if (flagDecisionBusy) return;
    setFlagActionError(''); setFlagDecisionBusy(true);
    try {
      await adminApi.post(`/learn/admin/video-flags/${id}/${action}`, body);
      reloadFlags();
    } catch (error) {
      setFlagActionError(t(error.response?.data?.code === 'video_moderated'
        ? 'reviewW11Learn.videoModerated' : 'reviewW11Learn.moderationActionFailed'));
    } finally { setFlagDecisionBusy(false); }
  };

  const flagStatusLabels = {
    open:      t('adminLearnSubmissions.flagStatusOpen'),
    resolved:  t('adminLearnSubmissions.flagStatusResolved'),
    dismissed: t('adminLearnSubmissions.flagStatusDismissed'),
  };

  const flagReasonLabels = {
    unrelated:    t('adminLearnSubmissions.flagReasonUnrelated'),
    spam:         t('adminLearnSubmissions.flagReasonSpam'),
    broken:       t('adminLearnSubmissions.flagReasonBroken'),
    inappropriate:t('adminLearnSubmissions.flagReasonInappropriate'),
  };

  const videoStatusLabels = {
    pending:    t('adminLearnSubmissions.videoStatusPending'),
    live:       t('adminLearnSubmissions.videoStatusLive'),
    blocked:    t('adminLearnSubmissions.videoStatusBlocked'),
    superseded: t('adminLearnSubmissions.videoStatusSuperseded'),
  };

  const totalPages = Math.ceil(total / PAGE_SIZE);

  // ── D-1303 (26): practice file attachments — the existing review
  // queue. Files stay private until an admin approves them; a rejection
  // needs a note and hides the file from the mentor.
  const [attachmentStatus, setAttachmentStatus] = useState('pending');
  const [attachmentNote, setAttachmentNote] = useState({});
  const [attachmentBusy, setAttachmentBusy] = useState(null);
  const [attachmentError, setAttachmentError] = useState('');
  const { data: attachmentsData, error: attachmentsError, loading: attachmentsLoading, reload: reloadAttachments } =
    useAbortableFetch(async (signal) => {
      const { data } = await adminApi.get('/learn/admin/practice-attachments', {
        params: { status: attachmentStatus },
        signal,
      });
      return { attachments: data.attachments ?? [], request_status: attachmentStatus };
    }, [attachmentStatus]);

  const attachments = attachmentsData?.attachments || [];
  const attachmentsCurrent = attachmentsData?.request_status === attachmentStatus;

  const handleAttachmentReview = async (id, decision) => {
    if (attachmentBusy) return;
    const note = (attachmentNote[id] || '').trim();
    if (decision === 'reject' && !note) {
      setAttachmentError(t('adminLearnSubmissions.attachmentNoteRequired'));
      return;
    }
    setAttachmentError('');
    setAttachmentBusy(id);
    try {
      await adminApi.patch(`/learn/admin/practice-attachments/${id}`, { decision, note: note || undefined });
      setAttachmentNote((prev) => ({ ...prev, [id]: '' }));
      reloadAttachments();
    } catch {
      setAttachmentError(t('adminLearnSubmissions.attachmentReviewError'));
    } finally {
      setAttachmentBusy(null);
    }
  };

  const handleAttachmentDownload = async (id) => {
    try {
      const { data } = await adminApi.get(`/learn/admin/practice-attachments/${id}/file`);
      if (data?.downloadUrl) window.open(data.downloadUrl, '_blank', 'noopener');
    } catch {
      setAttachmentError(t('adminLearnSubmissions.attachmentDownloadError'));
    }
  };

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">

      {/* Header */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-900 text-gray-900 dark:text-white flex items-center gap-2">
            <BookOpen size={22} className="text-fg-orange-muted" />
            {t('adminLearnSubmissions.title')}
          </h1>
          <p className="text-sm text-fg-gray-muted dark:text-gray-400 mt-0.5">
            {t('adminLearnSubmissions.description')}
          </p>
        </div>

        <button
          onClick={load}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-300
            dark:border-gray-600 bg-white dark:bg-gray-800 text-fg-gray dark:text-gray-400
            text-sm font-600 hover:bg-gray-50 dark:hover:bg-gray-750 transition-colors disabled:opacity-85">
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          {t('common.refresh')}
        </button>
      </div>

      {/* Community video submissions — 24h auto-publish unless blocked */}
      <section className="rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
        <div className="px-5 py-4 bg-gray-50 dark:bg-gray-800/50 border-b border-gray-200 dark:border-gray-700">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h2 className="text-base font-800 text-gray-900 dark:text-white">
                {t('adminLearnSubmissions.videoSectionTitle')}
              </h2>
              <p className="text-xs text-fg-gray-muted dark:text-gray-400 mt-0.5">
                {t('adminLearnSubmissions.videoSectionDesc')}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {['pending', 'live', 'blocked', 'superseded'].map((s) => (
                <button
                  key={s}
                  onClick={() => { setVideoStatus(s); setVideoPage(0); setVideoCursors([null]); }}
                  className={`px-2.5 py-1 rounded-full text-xs font-700 capitalize transition-colors ${
                    videoStatus === s
                      ? 'bg-solid-orange text-on-solid'
                      : 'bg-gray-100 dark:bg-gray-800 text-fg-gray dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700'
                  }`}>
                  {videoStatusLabels[s] ?? s}
                </button>
              ))}
            </div>
          </div>
        </div>
        {videoActionError && <p role="alert" className="px-5 py-3 text-red-700 dark:text-red-300">{videoActionError}</p>}
        {videosError ? (
          <div className="px-5 py-4"><AdminErrorState onRetry={reloadVideos} /></div>
        ) : videosLoading || !videosCurrent ? (
          <div className="flex items-center justify-center py-8 text-fg-gray-muted">
            <RefreshCw size={16} className="animate-spin mr-2" />
            {t('adminLearnSubmissions.loading')}
          </div>
        ) : videos.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-fg-gray-muted">
            {t('adminLearnSubmissions.videoEmpty')}
          </p>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {videos.map((v) => (
              <li key={v.id} className="px-5 py-3 flex items-center gap-4 flex-wrap">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-700 text-gray-900 dark:text-white truncate">
                    {v.guide_title || v.guide_id}
                  </p>
                  <a
                    href={v.video_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline break-all"
                  >
                    <ExternalLink size={12} />
                    {v.video_url.length > 70 ? `${v.video_url.slice(0, 70)}…` : v.video_url}
                  </a>
                  <p className="text-xs text-fg-gray-muted mt-0.5">
                    {v.submitted_by_email || t('adminLearnSubmissions.videoAnonymous')}
                    {' · '}
                    {v.created_at ? new Date(v.created_at).toLocaleString() : ''}
                    {videoStatus === 'pending' && v.created_at && (
                      <>
                        {' · '}
                        <VideoPublishCountdown createdAt={v.created_at} />
                      </>
                    )}
                  </p>
                </div>
                {videoStatus === 'pending' ? (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleVideoDecision(v.id, 'approve')}
                      disabled={videoDecisionBusy}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-solid-green text-on-solid text-xs font-700 hover:bg-solid-green-hover"
                    >
                      <CheckCircle size={13} />
                      {t('adminLearnSubmissions.videoApprove')}
                    </button>
                    <button
                      onClick={() => handleVideoDecision(v.id, 'block')}
                      disabled={videoDecisionBusy}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-solid-red text-on-solid text-xs font-700 hover:bg-solid-red-hover"
                    >
                      <XCircle size={13} />
                      {t('adminLearnSubmissions.videoBlock')}
                    </button>
                  </div>
                ) : (
                  <span className="text-xs font-700 capitalize text-fg-gray-muted dark:text-gray-400">
                    {videoStatusLabels[videoStatus] ?? videoStatus}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        <QueuePagination page={videoPage} loading={videosLoading || !videosCurrent || !!videosError}
          hasNext={!!videosData?.has_more && !!videosData?.next_cursor}
          onPrevious={() => setVideoPage(p => Math.max(0, p - 1))}
          onNext={() => { setVideoCursors(previous => [...previous.slice(0, videoPage + 1), videosData.next_cursor]); setVideoPage(videoPage + 1); }} />
      </section>

      {/* Flagged community videos — dismiss, move, or delete */}
      <section className="rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
        <div className="px-5 py-4 bg-gray-50 dark:bg-gray-800/50 border-b border-gray-200 dark:border-gray-700">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h2 className="text-base font-800 text-gray-900 dark:text-white">
                {t('adminLearnSubmissions.flagSectionTitle')}
              </h2>
              <p className="text-xs text-fg-gray-muted dark:text-gray-400 mt-0.5">
                {t('adminLearnSubmissions.flagSectionDesc')}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {['open', 'resolved', 'dismissed'].map((s) => (
                <button
                  key={s}
                  onClick={() => { setFlagStatus(s); setFlagPage(0); setFlagCursors([null]); }}
                  className={`px-2.5 py-1 rounded-full text-xs font-700 capitalize transition-colors ${
                    flagStatus === s
                      ? 'bg-solid-orange text-on-solid'
                      : 'bg-gray-100 dark:bg-gray-800 text-fg-gray dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700'
                  }`}>
                  {flagStatusLabels[s] ?? s}
                </button>
              ))}
            </div>
          </div>
        </div>
        {flagActionError && <p role="alert" className="px-5 py-3 text-red-700 dark:text-red-300">{flagActionError}</p>}
        {flagsError ? (
          <div className="px-5 py-4"><AdminErrorState onRetry={reloadFlags} /></div>
        ) : flagsLoading || !flagsCurrent ? (
          <div className="flex items-center justify-center py-8 text-fg-gray-muted">
            <RefreshCw size={16} className="animate-spin mr-2" />
            {t('adminLearnSubmissions.loading')}
          </div>
        ) : flags.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-fg-gray-muted">
            {t('adminLearnSubmissions.flagEmpty')}
          </p>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {flags.map((f) => (
              <li key={f.id} className="px-5 py-3 flex items-start gap-4 flex-wrap">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-700 text-gray-900 dark:text-white">
                    {t('adminLearnSubmissions.flagReasonLabel')}: {flagReasonLabels[f.reason] ?? f.reason}
                    {f.open_flags > 1 && (
                      <span className="ml-2 text-xs font-600 text-fg-gray-muted">
                        {t('adminLearnSubmissions.flagCount', { count: f.open_flags })}
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-fg-gray-muted dark:text-gray-400 mt-0.5">
                    {f.guide_title || f.guide_id}
                  </p>
                  <a
                    href={f.video_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline break-all"
                  >
                    <ExternalLink size={12} />
                    {f.video_url.length > 70 ? `${f.video_url.slice(0, 70)}…` : f.video_url}
                  </a>
                  {f.note && (
                    <p className="text-xs text-fg-gray-muted dark:text-gray-400 mt-0.5 italic">
                      {f.note}
                    </p>
                  )}
                  <p className="text-xs text-fg-gray-muted mt-0.5">
                    {f.flagged_by_email || t('adminLearnSubmissions.videoAnonymous')}
                    {' · '}
                    {f.created_at ? new Date(f.created_at).toLocaleString() : ''}
                  </p>
                </div>
                {flagStatus === 'open' ? (
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      onClick={() => handleFlagDecision(f.id, 'dismiss')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 text-xs font-700 hover:bg-gray-300 dark:hover:bg-gray-600"
                    >
                      {t('adminLearnSubmissions.flagDismiss')}
                    </button>
                    <select
                      value={moveTarget[f.id] || ''}
                      onChange={(e) => setMoveTarget((p) => ({ ...p, [f.id]: e.target.value }))}
                      className="px-2 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-xs text-gray-700 dark:text-gray-200 max-w-44"
                      aria-label={t('adminLearnSubmissions.flagMoveTo')}
                    >
                      <option value="">{t('adminLearnSubmissions.flagMoveTo')}</option>
                      {guideOptions.filter((g) => g.id !== f.guide_id).map((g) => (
                        <option key={g.id} value={g.id}>{g.title}</option>
                      ))}
                    </select>
                    <button
                      onClick={() => moveTarget[f.id] && handleFlagDecision(f.id, 'move', { guide_id: moveTarget[f.id] })}
                      disabled={!moveTarget[f.id]}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-solid-blue text-on-solid text-xs font-700 hover:bg-solid-blue-hover disabled:opacity-85"
                    >
                      {t('adminLearnSubmissions.flagMove')}
                    </button>
                    <button
                      onClick={() => handleFlagDecision(f.id, 'delete')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-solid-red text-on-solid text-xs font-700 hover:bg-solid-red-hover"
                    >
                      <XCircle size={13} />
                      {t('adminLearnSubmissions.flagDelete')}
                    </button>
                  </div>
                ) : (
                  <span className="text-xs font-700 capitalize text-fg-gray-muted dark:text-gray-400">
                    {flagStatusLabels[flagStatus] ?? flagStatus}
                    {f.decided_by_email ? ` · ${f.decided_by_email}` : ''}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        <QueuePagination page={flagPage} loading={flagsLoading || !flagsCurrent || !!flagsError}
          hasNext={!!flagsData?.has_more && !!flagsData?.next_cursor}
          onPrevious={() => setFlagPage(p => Math.max(0, p - 1))}
          onNext={() => { setFlagCursors(previous => [...previous.slice(0, flagPage + 1), flagsData.next_cursor]); setFlagPage(flagPage + 1); }} />
      </section>

      {/* Filter bar */}
      <div className="flex items-center gap-2 flex-wrap">
        <Filter size={14} className="text-fg-gray-muted" />
        {STATUS_OPTIONS.map((s) => (
          <button
            key={s}
            onClick={() => { setStatus(s); setPage(0); setExpanded(null); }}
            className={`px-3 py-1 rounded-full text-xs font-700 capitalize transition-colors ${
              status === s
                ? 'bg-solid-orange text-on-solid'
                : 'bg-gray-100 dark:bg-gray-800 text-fg-gray dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700'
            }`}>
            {statusLabels[s] ?? s}
            {s === 'pending' && total > 0 && status !== 'pending' && (
              <span className="ml-1 opacity-70">·</span>
            )}
          </button>
        ))}
        <span className="ml-auto text-xs text-fg-gray-muted">
          {t('adminLearnSubmissions.totalCount', { count: total })}
        </span>
      </div>

      {/* Error */}
      {error && (
        <div className="rounded-lg">
          <AdminErrorState onRetry={reload} />
        </div>
      )}

      {/* Submissions list */}
      {loading && submissions.length === 0 ? (
        <div className="flex items-center justify-center py-12 text-fg-gray-muted">
          <RefreshCw size={18} className="animate-spin mr-2" />
          {t('adminLearnSubmissions.loading')}
        </div>
      ) : !error && submissions.length === 0 ? (
        <div className="text-center py-14 text-fg-gray-muted">
          <BookOpen size={36} className="mx-auto mb-3 opacity-40" />
          <p className="font-600">{status === 'all' ? t('adminLearnSubmissions.emptyAll') : t('adminLearnSubmissions.emptyFiltered', { status: statusLabels[status] ?? status })}</p>
          <p className="text-sm mt-1">{t('adminLearnSubmissions.emptyHint')}</p>
        </div>
      ) : submissions.length > 0 ? (
        <div className="rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
          {/* Table header */}
          <div className="grid grid-cols-[2fr_1fr_1fr_1fr_auto] gap-x-4 px-5 py-2.5
            bg-gray-50 dark:bg-gray-800/50 border-b border-gray-200 dark:border-gray-700
            text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400">
            <span>{t('adminLearnSubmissions.colTitleSubmitter')}</span>
            <span>{t('adminLearnSubmissions.colCategory')}</span>
            <span>{t('adminLearnSubmissions.colDifficulty')}</span>
            <span>{t('adminLearnSubmissions.colStatus')}</span>
            <span />
          </div>

          {/* Rows */}
          {submissions.map((sub) => {
            const isOpen = expanded === sub.id;
            return (
              <div key={sub.id} className="border-b border-gray-200 dark:border-gray-700 last:border-0">
                <button
                  onClick={() => setExpanded(isOpen ? null : sub.id)}
                  aria-expanded={isOpen}
                  aria-controls={`submission-detail-${sub.id}`}
                  className="w-full grid grid-cols-[2fr_1fr_1fr_1fr_auto] gap-x-4 items-center
                    px-5 py-3.5 text-left bg-white dark:bg-gray-900 hover:bg-gray-50
                    dark:hover:bg-gray-800/60 transition-colors">

                  {/* Title + submitter */}
                  <div className="min-w-0">
                    <p className="text-sm font-700 text-gray-900 dark:text-white truncate">{sub.title}</p>
                    <p className="text-xs text-fg-gray-muted dark:text-gray-400 truncate">
                      {sub.submitter_name ?? t('adminLearnSubmissions.unknownSubmitter')} · {sub.submitter_email ?? ''}
                    </p>
                  </div>

                  {/* Category */}
                  <span className="text-sm text-gray-700 dark:text-gray-300 capitalize">
                    {CATEGORY_LABELS[sub.category] ?? sub.category}
                  </span>

                  {/* Difficulty */}
                  <span className={`text-sm font-700 ${DIFFICULTY_COLORS[sub.difficulty] ?? ''}`}>
                    {difficultyLabels[sub.difficulty] ?? sub.difficulty}
                  </span>

                  {/* Status */}
                  <StatusBadge status={sub.status} />

                  {/* Chevron */}
                  <span className="text-fg-gray-muted">
                    {isOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                  </span>
                </button>

                {/* Expanded detail */}
                {isOpen && (
                  <div id={`submission-detail-${sub.id}`}>
                    <ExpandedSubmission sub={sub} onReview={handleReview} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-2">
          <button
            disabled={page === 0}
            onClick={() => setPage((p) => p - 1)}
            className="px-3 py-1 rounded-lg border border-gray-300 dark:border-gray-600
              text-sm font-600 text-fg-gray dark:text-gray-400 disabled:opacity-85
              hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
            {t('adminLearnSubmissions.prev')}
          </button>
          <span className="text-sm text-fg-gray-muted dark:text-gray-400">
            {t('adminLearnSubmissions.pageOf', { page: page + 1, pages: totalPages })}
          </span>
          <button
            disabled={page >= totalPages - 1}
            onClick={() => setPage((p) => p + 1)}
            className="px-3 py-1 rounded-lg border border-gray-300 dark:border-gray-600
              text-sm font-600 text-fg-gray dark:text-gray-400 disabled:opacity-85
              hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
            {t('adminLearnSubmissions.next')}
          </button>
        </div>
      )}

      {/* D-1303 (26): practice file attachments — moderation queue */}
      <section className="rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
        <div className="px-5 py-4 bg-gray-50 dark:bg-gray-800/50 border-b border-gray-200 dark:border-gray-700">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h2 className="text-base font-800 text-gray-900 dark:text-white">
                {t('adminLearnSubmissions.attachmentsTitle')}
              </h2>
              <p className="text-xs text-fg-gray-muted dark:text-gray-400 mt-0.5">
                {t('adminLearnSubmissions.attachmentsDesc')}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {['pending', 'approved', 'rejected', 'all'].map((s) => (
                <button
                  key={s}
                  onClick={() => setAttachmentStatus(s)}
                  className={`px-2.5 py-1 rounded-full text-xs font-700 capitalize transition-colors ${
                    attachmentStatus === s
                      ? 'bg-solid-orange text-on-solid'
                      : 'bg-gray-100 dark:bg-gray-800 text-fg-gray dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700'
                  }`}>
                  {statusLabels[s] ?? s}
                </button>
              ))}
            </div>
          </div>
        </div>
        {attachmentError && <p role="alert" className="px-5 py-3 text-red-700 dark:text-red-300">{attachmentError}</p>}
        {attachmentsError ? (
          <div className="px-5 py-4"><AdminErrorState onRetry={reloadAttachments} /></div>
        ) : attachmentsLoading || !attachmentsCurrent ? (
          <div className="flex items-center justify-center py-8 text-fg-gray-muted">
            <RefreshCw size={16} className="animate-spin mr-2" />
            {t('adminLearnSubmissions.loading')}
          </div>
        ) : attachments.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-fg-gray-muted">
            {t('adminLearnSubmissions.attachmentsEmpty')}
          </p>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {attachments.map((a) => (
              <li key={a.id} className="px-5 py-4 space-y-2">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <p className="text-sm font-700 text-gray-900 dark:text-white truncate">
                      {a.attachment?.name || t('adminLearnSubmissions.attachmentsUnnamed')}
                    </p>
                    <p className="text-xs text-fg-gray-muted dark:text-gray-400">
                      {a.guideTitle || a.guideId}
                      {' · '}
                      {a.learnerName || a.learnerEmail || ''}
                      {' · '}
                      {a.submittedAt ? new Date(a.submittedAt).toLocaleString() : ''}
                    </p>
                    {a.moderationNote && (
                      <p className="text-xs text-fg-gray-muted dark:text-gray-400 italic">{a.moderationNote}</p>
                    )}
                  </div>
                  <StatusBadge status={a.attachment?.moderationStatus || 'pending'} />
                </div>
                <p className="text-sm text-gray-700 dark:text-gray-300">{a.body}</p>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    onClick={() => handleAttachmentDownload(a.id)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 text-xs font-700 hover:bg-gray-300 dark:hover:bg-gray-600"
                  >
                    <ExternalLink size={13} />
                    {t('adminLearnSubmissions.attachmentsDownload')}
                  </button>
                  {a.attachment?.moderationStatus === 'pending' && (
                    <>
                      <input
                        value={attachmentNote[a.id] || ''}
                        onChange={(e) => setAttachmentNote((prev) => ({ ...prev, [a.id]: e.target.value }))}
                        placeholder={t('adminLearnSubmissions.attachmentNotePlaceholder')}
                        className="px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-xs text-gray-700 dark:text-gray-200 min-w-44"
                      />
                      <button
                        disabled={attachmentBusy === a.id}
                        onClick={() => handleAttachmentReview(a.id, 'approve')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-solid-green hover:bg-solid-green-hover text-on-solid text-xs font-700 disabled:opacity-85"
                      >
                        <CheckCircle size={13} />
                        {t('adminLearnSubmissions.approve')}
                      </button>
                      <button
                        disabled={attachmentBusy === a.id || !(attachmentNote[a.id] || '').trim()}
                        onClick={() => handleAttachmentReview(a.id, 'reject')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-solid-red hover:bg-solid-red-hover text-on-solid text-xs font-700 disabled:opacity-85"
                      >
                        <XCircle size={13} />
                        {t('adminLearnSubmissions.reject')}
                      </button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
