/**
 * LearnMentorsAdmin.jsx
 * Admin surface for the approved-calls Slice B Learn work:
 *  - mentor directory approval (D-1301): unapproved profiles stay out of
 *    the directory until an admin approves them;
 *  - curated skill-goal mappings (D-1302): the admin-maintained table a
 *    `skill` goal derives its path from (exact match, never substring);
 *  - per-guide human translations (D-1294): one translated field set per
 *    locale, written by a person, never auto-filled.
 * Route: /admin/learn/mentors
 */

import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Users, CheckCircle, XCircle, Clock, RefreshCw, BookOpen, Languages, Map, GitBranch,
} from 'lucide-react';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';

const MENTOR_STATUSES = ['pending_approval', 'approved', 'rejected', 'all'];
const LOCALES = ['es', 'fr', 'ht', 'ar'];

function StatusBadge({ status }) {
  const { t } = useTranslation();
  const label =
    status === 'pending_approval' ? t('adminLearnMentors.statusPending') :
    status === 'approved' ? t('adminLearnMentors.statusApproved') :
    status === 'rejected' ? t('adminLearnMentors.statusRejected') :
    status;
  const color =
    status === 'approved' ? 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300' :
    status === 'rejected' ? 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300' :
    'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300';
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-700 ${color}`}>
      {status === 'pending_approval' && <Clock size={11} />}
      {status === 'approved' && <CheckCircle size={11} />}
      {status === 'rejected' && <XCircle size={11} />}
      {label}
    </span>
  );
}

export default function LearnMentorsAdmin() {
  const { t } = useTranslation();

  // ── Shared guide catalog (pickers for mappings + translations) ──
  const [guideOptions, setGuideOptions] = useState([]);
  useEffect(() => {
    let cancelled = false;
    adminApi.get('/learn/admin/guides')
      .then(({ data }) => {
        // G16-A17: keep each guide's status; the prerequisite editor
        // below may only offer published guides (the server refuses
        // a draft on either side of the relation).
        if (!cancelled) setGuideOptions((data.guides ?? []).map((g) => ({ id: g.id, title: g.title, status: g.status })));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // ── D-1301: mentor approval queue ──
  const [mentorStatus, setMentorStatus] = useState('pending_approval');
  const [reviewNote, setReviewNote] = useState({});
  const [reviewBusy, setReviewBusy] = useState(null);
  const [reviewError, setReviewError] = useState('');
  const { data: mentorsData, error: mentorsError, loading: mentorsLoading, reload: reloadMentors } =
    useAbortableFetch(async (signal) => {
      const { data } = await adminApi.get('/learn/admin/learn-mentors', {
        params: { status: mentorStatus },
        signal,
      });
      return { mentors: data.mentors ?? [], request_status: mentorStatus };
    }, [mentorStatus]);

  const mentors = mentorsData?.mentors || [];
  const mentorsCurrent = mentorsData?.request_status === mentorStatus;

  const handleMentorReview = async (mentorId, decision) => {
    if (reviewBusy) return;
    setReviewError('');
    setReviewBusy(mentorId);
    try {
      await adminApi.post(`/learn/admin/learn-mentors/${mentorId}/review`, {
        decision,
        note: (reviewNote[mentorId] || '').trim() || undefined,
      });
      setReviewNote((prev) => ({ ...prev, [mentorId]: '' }));
      reloadMentors();
    } catch (err) {
      // G16-A15: a self-review refusal is shown honestly instead of
      // as a generic save failure.
      setReviewError(
        err?.response?.data?.code === 'mentor_profile_self_review'
          ? t('adminLearnMentors.reviewSelfError')
          : t('adminLearnMentors.reviewError'),
      );
    } finally {
      setReviewBusy(null);
    }
  };

  // ── D-1302: curated skill-goal mappings ──
  const [mappingSkill, setMappingSkill] = useState('');
  const [mappingGuides, setMappingGuides] = useState([]);
  const [mappingBusy, setMappingBusy] = useState(false);
  const [mappingError, setMappingError] = useState('');
  const { data: mappingsData, error: mappingsError, loading: mappingsLoading, reload: reloadMappings } =
    useAbortableFetch(async (signal) => {
      const { data } = await adminApi.get('/learn/admin/skill-goal-mappings', { signal });
      return { mappings: data.mappings ?? [] };
    }, []);

  const mappings = mappingsData?.mappings || [];

  const handleMappingSave = async (e) => {
    e.preventDefault();
    if (!mappingSkill.trim() || mappingGuides.length === 0 || mappingBusy) return;
    setMappingBusy(true);
    setMappingError('');
    try {
      await adminApi.post('/learn/admin/skill-goal-mappings', {
        skill: mappingSkill.trim(),
        guide_ids: mappingGuides,
      });
      setMappingSkill('');
      setMappingGuides([]);
      reloadMappings();
    } catch (err) {
      setMappingError(err?.response?.data?.error || t('adminLearnMentors.mappingError'));
    } finally {
      setMappingBusy(false);
    }
  };

  const handleMappingDelete = async (id) => {
    try {
      await adminApi.delete(`/learn/admin/skill-goal-mappings/${id}`);
      reloadMappings();
    } catch {
      setMappingError(t('adminLearnMentors.mappingError'));
    }
  };

  // ── D-1294: per-guide human translations ──
  const [translationGuide, setTranslationGuide] = useState('');
  const [translationLocale, setTranslationLocale] = useState('es');
  const [translationTitle, setTranslationTitle] = useState('');
  const [translationIntro, setTranslationIntro] = useState('');
  const [translationSteps, setTranslationSteps] = useState('');
  const [translationSkills, setTranslationSkills] = useState('');
  const [translationBusy, setTranslationBusy] = useState(false);
  const [translationError, setTranslationError] = useState('');
  const [translationSaved, setTranslationSaved] = useState(false);
  // D-2384: coverage is unknown (null) until the server answers;
  // a failed load shows unavailable, never invented zeros.
  const [translationCoverage, setTranslationCoverage] = useState(null);
  const [translationCoverageFailed, setTranslationCoverageFailed] = useState(false);
  const loadTranslationCoverage = useCallback(async () => {
    try {
      const { data } = await adminApi.get('/learn/admin/guides/translations/coverage');
      setTranslationCoverage(data);
      setTranslationCoverageFailed(false);
    } catch {
      setTranslationCoverage(null);
      setTranslationCoverageFailed(true);
    }
  }, []);
  useEffect(() => { loadTranslationCoverage(); }, [loadTranslationCoverage]);

  const loadTranslation = useCallback(async (guideId, locale) => {
    if (!guideId) return;
    setTranslationError('');
    setTranslationSaved(false);
    try {
      const { data } = await adminApi.get(`/learn/admin/guides/${guideId}/translations`);
      const row = (data.translations ?? []).find((row) => row.locale === locale) || null;
      setTranslationTitle(row?.title || '');
      setTranslationIntro(row?.intro || '');
      setTranslationSteps((row?.steps || []).join('\n'));
      setTranslationSkills((row?.skills || []).join('\n'));
    } catch {
      setTranslationError(t('adminLearnMentors.translationError'));
    }
  }, [t]);

  useEffect(() => {
    if (translationGuide) loadTranslation(translationGuide, translationLocale);
  }, [translationGuide, translationLocale, loadTranslation]);

  const handleTranslationSave = async (e) => {
    e.preventDefault();
    if (!translationGuide || !translationTitle.trim() || translationBusy) return;
    setTranslationBusy(true);
    setTranslationError('');
    setTranslationSaved(false);
    try {
      const splitLines = (value) => value.split('\n').map((s) => s.trim()).filter(Boolean);
      await adminApi.put(`/learn/admin/guides/${translationGuide}/translations/${translationLocale}`, {
        title: translationTitle.trim(),
        intro: translationIntro.trim() || undefined,
        steps: splitLines(translationSteps),
        skills: splitLines(translationSkills),
      });
      setTranslationSaved(true);
      loadTranslationCoverage();
    } catch (err) {
      setTranslationError(err?.response?.data?.error || t('adminLearnMentors.translationError'));
    } finally {
      setTranslationBusy(false);
    }
  };

  const handleTranslationDelete = async () => {
    if (!translationGuide || translationBusy) return;
    setTranslationBusy(true);
    setTranslationError('');
    try {
      await adminApi.delete(`/learn/admin/guides/${translationGuide}/translations/${translationLocale}`);
      setTranslationTitle('');
      setTranslationIntro('');
      setTranslationSteps('');
      setTranslationSkills('');
      setTranslationSaved(false);
      loadTranslationCoverage();
    } catch {
      setTranslationError(t('adminLearnMentors.translationError'));
    } finally {
      setTranslationBusy(false);
    }
  };

  // ── G16-A5: lesson prerequisites (804) ──
  // The gate (409 prerequisites_unmet) can never fire while the table
  // stays empty, so the relations are editable here: pick a guide,
  // see its current prerequisites, add one, remove one. The server
  // refuses a cycle (409 prerequisite_cycle) and a draft or unknown
  // guide; the refusal text is shown as-is.
  const [prereqGuide, setPrereqGuide] = useState('');
  const [prereqList, setPrereqList] = useState([]);
  const [prereqLoading, setPrereqLoading] = useState(false);
  const [prereqError, setPrereqError] = useState('');
  const [prereqAdd, setPrereqAdd] = useState('');
  const [prereqBusy, setPrereqBusy] = useState(false);

  const loadPrerequisites = useCallback(async (guideId) => {
    if (!guideId) {
      setPrereqList([]);
      return;
    }
    setPrereqLoading(true);
    setPrereqError('');
    try {
      const { data } = await adminApi.get(`/learn/admin/guides/${guideId}/prerequisites`);
      setPrereqList(data.prerequisites ?? []);
    } catch {
      setPrereqError(t('adminLearnMentors.prerequisitesError'));
    } finally {
      setPrereqLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (prereqGuide) loadPrerequisites(prereqGuide);
    else setPrereqList([]);
  }, [prereqGuide, loadPrerequisites]);

  const handlePrereqAdd = async (e) => {
    e.preventDefault();
    if (!prereqGuide || !prereqAdd || prereqBusy) return;
    setPrereqBusy(true);
    setPrereqError('');
    try {
      await adminApi.post(`/learn/admin/guides/${prereqGuide}/prerequisites`, {
        prerequisite_guide_id: prereqAdd,
      });
      setPrereqAdd('');
      await loadPrerequisites(prereqGuide);
    } catch (err) {
      setPrereqError(err?.response?.data?.error || t('adminLearnMentors.prerequisitesError'));
    } finally {
      setPrereqBusy(false);
    }
  };

  const handlePrereqDelete = async (prerequisiteId) => {
    if (!prereqGuide || prereqBusy) return;
    setPrereqBusy(true);
    setPrereqError('');
    try {
      await adminApi.delete(`/learn/admin/guides/${prereqGuide}/prerequisites/${prerequisiteId}`);
      await loadPrerequisites(prereqGuide);
    } catch {
      setPrereqError(t('adminLearnMentors.prerequisitesError'));
    } finally {
      setPrereqBusy(false);
    }
  };

  // G16-A17: both prerequisite pickers offer published guides only;
  // a draft guide can neither carry nor be a prerequisite (the
  // server refuses it), so offering one only dead-ends the admin.
  const publishedGuideOptions = guideOptions.filter((g) => g.status === 'published');
  const prereqAddOptions = publishedGuideOptions.filter(
    (g) => g.id !== prereqGuide && !prereqList.some((p) => p.id === g.id),
  );

  const statusLabels = {
    pending_approval: t('adminLearnMentors.statusPending'),
    approved: t('adminLearnMentors.statusApproved'),
    rejected: t('adminLearnMentors.statusRejected'),
    all: t('adminLearnMentors.statusAll'),
  };

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-900 text-gray-900 dark:text-white flex items-center gap-2">
          <Users size={22} className="text-fg-orange-muted" />
          {t('adminLearnMentors.title')}
        </h1>
        <p className="text-sm text-fg-gray-muted dark:text-gray-400 mt-0.5">
          {t('adminLearnMentors.description')}
        </p>
      </div>

      {/* D-1301: mentor approval queue */}
      <section className="rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
        <div className="px-5 py-4 bg-gray-50 dark:bg-gray-800/50 border-b border-gray-200 dark:border-gray-700">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h2 className="text-base font-800 text-gray-900 dark:text-white">
                {t('adminLearnMentors.queueTitle')}
              </h2>
              <p className="text-xs text-fg-gray-muted dark:text-gray-400 mt-0.5">
                {t('adminLearnMentors.queueDesc')}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {MENTOR_STATUSES.map((s) => (
                <button
                  key={s}
                  onClick={() => setMentorStatus(s)}
                  className={`px-2.5 py-1 rounded-full text-xs font-700 transition-colors ${
                    mentorStatus === s
                      ? 'bg-solid-orange text-on-solid'
                      : 'bg-gray-100 dark:bg-gray-800 text-fg-gray dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700'
                  }`}>
                  {statusLabels[s] ?? s}
                </button>
              ))}
            </div>
          </div>
        </div>
        {reviewError && <p role="alert" className="px-5 py-3 text-red-700 dark:text-red-300">{reviewError}</p>}
        {mentorsError ? (
          <div className="px-5 py-4"><AdminErrorState onRetry={reloadMentors} /></div>
        ) : mentorsLoading || !mentorsCurrent ? (
          <div className="flex items-center justify-center py-8 text-fg-gray-muted">
            <RefreshCw size={16} className="animate-spin mr-2" />
            {t('adminLearnMentors.loading')}
          </div>
        ) : mentors.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-fg-gray-muted">
            {t('adminLearnMentors.queueEmpty')}
          </p>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {mentors.map((m) => (
              <li key={m.mentorId} className="px-5 py-4 space-y-2">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <p className="text-sm font-700 text-gray-900 dark:text-white">{m.displayName}</p>
                    {m.bio && <p className="text-sm text-gray-700 dark:text-gray-300">{m.bio}</p>}
                    <p className="text-xs text-fg-gray-muted dark:text-gray-400">
                      {(m.skills || []).join(', ')}
                      {(m.categories || []).length > 0 ? ` · ${(m.categories || []).join(', ')}` : ''}
                      {(m.languages || []).length > 0 ? ` · ${(m.languages || []).join(', ')}` : ''}
                    </p>
                    {m.reviewNote && (
                      <p className="text-xs text-fg-gray-muted dark:text-gray-400 italic">{m.reviewNote}</p>
                    )}
                  </div>
                  <StatusBadge status={m.approvalStatus} />
                </div>
                {m.approvalStatus === 'pending_approval' && (
                  <div className="flex items-center gap-2 flex-wrap">
                    <input
                      value={reviewNote[m.mentorId] || ''}
                      onChange={(e) => setReviewNote((prev) => ({ ...prev, [m.mentorId]: e.target.value }))}
                      placeholder={t('adminLearnMentors.reviewNotePlaceholder')}
                      className="px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-xs text-gray-700 dark:text-gray-200 min-w-44"
                    />
                    <button
                      disabled={reviewBusy === m.mentorId}
                      onClick={() => handleMentorReview(m.mentorId, 'approve')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-solid-green hover:bg-solid-green-hover text-on-solid text-xs font-700 disabled:opacity-85"
                    >
                      <CheckCircle size={13} />
                      {t('adminLearnMentors.approve')}
                    </button>
                    <button
                      disabled={reviewBusy === m.mentorId}
                      onClick={() => handleMentorReview(m.mentorId, 'reject')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-solid-red hover:bg-solid-red-hover text-on-solid text-xs font-700 disabled:opacity-85"
                    >
                      <XCircle size={13} />
                      {t('adminLearnMentors.reject')}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* D-1302: skill-goal mappings */}
      <section className="rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
        <div className="px-5 py-4 bg-gray-50 dark:bg-gray-800/50 border-b border-gray-200 dark:border-gray-700">
          <h2 className="text-base font-800 text-gray-900 dark:text-white flex items-center gap-2">
            <Map size={16} />
            {t('adminLearnMentors.mappingsTitle')}
          </h2>
          <p className="text-xs text-fg-gray-muted dark:text-gray-400 mt-0.5">
            {t('adminLearnMentors.mappingsDesc')}
          </p>
        </div>
        <div className="px-5 py-4 space-y-3">
          {mappingError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{mappingError}</p>}
          {mappingsError ? (
            <AdminErrorState onRetry={reloadMappings} />
          ) : mappingsLoading ? (
            <div className="flex items-center justify-center py-8 text-fg-gray-muted">
              <RefreshCw size={16} className="animate-spin mr-2" />
              {t('adminLearnMentors.loading')}
            </div>
          ) : mappings.length === 0 ? (
            <p className="text-sm text-fg-gray-muted">{t('adminLearnMentors.mappingsEmpty')}</p>
          ) : (
            <ul className="divide-y divide-gray-200 dark:divide-gray-700">
              {mappings.map((m) => (
                <li key={m.id} className="py-3 flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-700 text-gray-900 dark:text-white">{m.skill}</p>
                    <p className="text-xs text-fg-gray-muted dark:text-gray-400">
                      {(m.guideIds || []).map((id) => guideOptions.find((g) => g.id === id)?.title || id).join(', ')}
                    </p>
                  </div>
                  <button
                    onClick={() => handleMappingDelete(m.id)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-solid-red hover:bg-solid-red-hover text-on-solid text-xs font-700"
                  >
                    <XCircle size={13} />
                    {t('adminLearnMentors.delete')}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form onSubmit={handleMappingSave} className="space-y-3 border-t border-gray-200 dark:border-gray-700 pt-4">
            <div>
              <label className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400" htmlFor="lrn-mapping-skill">
                {t('adminLearnMentors.mappingSkillLabel')}
              </label>
              <input
                id="lrn-mapping-skill"
                value={mappingSkill}
                onChange={(e) => setMappingSkill(e.target.value)}
                placeholder={t('adminLearnMentors.mappingSkillPlaceholder')}
                className="mt-1 w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-800 dark:text-gray-200"
              />
            </div>
            <div>
              <label className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400" htmlFor="lrn-mapping-guides">
                {t('adminLearnMentors.mappingGuidesLabel')}
              </label>
              <select
                id="lrn-mapping-guides"
                multiple
                size={6}
                value={mappingGuides}
                onChange={(e) => setMappingGuides(Array.from(e.target.selectedOptions).map((o) => o.value))}
                className="mt-1 w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-800 dark:text-gray-200"
              >
                {guideOptions.map((g) => (
                  <option key={g.id} value={g.id}>{g.title}</option>
                ))}
              </select>
              <p className="text-xs text-fg-gray-muted dark:text-gray-400 mt-1">{t('adminLearnMentors.mappingGuidesHint')}</p>
            </div>
            <button
              type="submit"
              disabled={mappingBusy || !mappingSkill.trim() || mappingGuides.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-sm font-700 disabled:opacity-85"
            >
              {t('adminLearnMentors.mappingSave')}
            </button>
          </form>
        </div>
      </section>

      {/* D-1294: guide translations */}
      <section className="rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
        <div className="px-5 py-4 bg-gray-50 dark:bg-gray-800/50 border-b border-gray-200 dark:border-gray-700">
          <h2 className="text-base font-800 text-gray-900 dark:text-white flex items-center gap-2">
            <Languages size={16} />
            {t('adminLearnMentors.translationsTitle')}
          </h2>
          <p className="text-xs text-fg-gray-muted dark:text-gray-400 mt-0.5">
            {t('adminLearnMentors.translationsDesc')}
          </p>
        </div>
        <div className="px-5 py-4">
          {translationError && <p role="alert" className="text-sm text-red-600 dark:text-red-400 mb-3">{translationError}</p>}
          {translationSaved && <p className="text-sm text-green-700 dark:text-green-400 mb-3">{t('adminLearnMentors.translationSaved')}</p>}
          <div className="mb-3">
            <p className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400">
              {t('adminLearnMentors.translationCoverageTitle')}
            </p>
            {translationCoverageFailed && (
              <p className="text-sm text-fg-gray dark:text-gray-300">{t('adminLearnMentors.translationCoverageUnavailable')}</p>
            )}
            {translationCoverage && (
              <ul className="text-sm text-gray-700 dark:text-gray-200">
                {(translationCoverage.locales || []).map((row) => (
                  <li key={row.locale}>
                    {t('adminLearnMentors.translationCoverageLine', {
                      locale: row.locale,
                      translated: row.translated,
                      total: translationCoverage.publishedTotal,
                      missing: row.missing,
                    })}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <form onSubmit={handleTranslationSave} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400" htmlFor="lrn-translation-guide">
                  {t('adminLearnMentors.translationGuideLabel')}
                </label>
                <select
                  id="lrn-translation-guide"
                  value={translationGuide}
                  onChange={(e) => setTranslationGuide(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-800 dark:text-gray-200"
                >
                  <option value="">{t('adminLearnMentors.translationGuidePlaceholder')}</option>
                  {guideOptions.map((g) => (
                    <option key={g.id} value={g.id}>{g.title}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400" htmlFor="lrn-translation-locale">
                  {t('adminLearnMentors.translationLocaleLabel')}
                </label>
                <select
                  id="lrn-translation-locale"
                  value={translationLocale}
                  onChange={(e) => setTranslationLocale(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-800 dark:text-gray-200"
                >
                  {LOCALES.map((locale) => (
                    <option key={locale} value={locale}>{locale}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400" htmlFor="lrn-translation-title">
                {t('adminLearnMentors.translationTitleLabel')}
              </label>
              <input
                id="lrn-translation-title"
                value={translationTitle}
                onChange={(e) => setTranslationTitle(e.target.value)}
                maxLength={300}
                placeholder={t('adminLearnMentors.translationTitlePlaceholder')}
                className="mt-1 w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-800 dark:text-gray-200"
              />
            </div>
            <div>
              <label className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400" htmlFor="lrn-translation-intro">
                {t('adminLearnMentors.translationIntroLabel')}
              </label>
              <textarea
                id="lrn-translation-intro"
                value={translationIntro}
                onChange={(e) => setTranslationIntro(e.target.value)}
                rows={3}
                maxLength={4000}
                className="mt-1 w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-800 dark:text-gray-200 resize-none"
              />
            </div>
            <div>
              <label className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400" htmlFor="lrn-translation-steps">
                {t('adminLearnMentors.translationStepsLabel')}
              </label>
              <textarea
                id="lrn-translation-steps"
                value={translationSteps}
                onChange={(e) => setTranslationSteps(e.target.value)}
                rows={5}
                placeholder={t('adminLearnMentors.translationStepsPlaceholder')}
                className="mt-1 w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-800 dark:text-gray-200 resize-none"
              />
            </div>
            <div>
              <label className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400" htmlFor="lrn-translation-skills">
                {t('adminLearnMentors.translationSkillsLabel')}
              </label>
              <textarea
                id="lrn-translation-skills"
                value={translationSkills}
                onChange={(e) => setTranslationSkills(e.target.value)}
                rows={3}
                placeholder={t('adminLearnMentors.translationSkillsPlaceholder')}
                className="mt-1 w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-800 dark:text-gray-200 resize-none"
              />
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="submit"
                disabled={translationBusy || !translationGuide || !translationTitle.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-sm font-700 disabled:opacity-85"
              >
                <BookOpen size={14} />
                {t('adminLearnMentors.translationSave')}
              </button>
              <button
                type="button"
                disabled={translationBusy || !translationGuide}
                onClick={handleTranslationDelete}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-solid-red hover:bg-solid-red-hover text-on-solid text-xs font-700 disabled:opacity-85"
              >
                <XCircle size={13} />
                {t('adminLearnMentors.delete')}
              </button>
            </div>
          </form>
        </div>
      </section>

      {/* G16-A5: lesson prerequisites */}
      <section className="rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
        <div className="px-5 py-4 bg-gray-50 dark:bg-gray-800/50 border-b border-gray-200 dark:border-gray-700">
          <h2 className="text-base font-800 text-gray-900 dark:text-white flex items-center gap-2">
            <GitBranch size={16} />
            {t('adminLearnMentors.prerequisitesTitle')}
          </h2>
          <p className="text-xs text-fg-gray-muted dark:text-gray-400 mt-0.5">
            {t('adminLearnMentors.prerequisitesDesc')}
          </p>
        </div>
        <div className="px-5 py-4 space-y-3">
          {prereqError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{prereqError}</p>}
          <div>
            <label className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400" htmlFor="lrn-prereq-guide">
              {t('adminLearnMentors.prerequisitesGuideLabel')}
            </label>
            <select
              id="lrn-prereq-guide"
              value={prereqGuide}
              onChange={(e) => setPrereqGuide(e.target.value)}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-800 dark:text-gray-200"
            >
              <option value="">{t('adminLearnMentors.prerequisitesGuidePlaceholder')}</option>
              {publishedGuideOptions.map((g) => (
                <option key={g.id} value={g.id}>{g.title}</option>
              ))}
            </select>
          </div>
          {prereqGuide && (prereqLoading ? (
            <div className="flex items-center justify-center py-8 text-fg-gray-muted">
              <RefreshCw size={16} className="animate-spin mr-2" />
              {t('adminLearnMentors.loading')}
            </div>
          ) : prereqList.length === 0 ? (
            <p className="text-sm text-fg-gray-muted">{t('adminLearnMentors.prerequisitesEmpty')}</p>
          ) : (
            <ul className="divide-y divide-gray-200 dark:divide-gray-700">
              {prereqList.map((p) => (
                <li key={p.id} className="py-3 flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-700 text-gray-900 dark:text-white">{p.title}</p>
                    <p className="text-xs text-fg-gray-muted dark:text-gray-400">{p.id}</p>
                  </div>
                  <button
                    onClick={() => handlePrereqDelete(p.id)}
                    disabled={prereqBusy}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-solid-red hover:bg-solid-red-hover text-on-solid text-xs font-700 disabled:opacity-85"
                  >
                    <XCircle size={13} />
                    {t('adminLearnMentors.delete')}
                  </button>
                </li>
              ))}
            </ul>
          ))}
          {prereqGuide && (
            <form onSubmit={handlePrereqAdd} className="space-y-3 border-t border-gray-200 dark:border-gray-700 pt-4">
              <div>
                <label className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400" htmlFor="lrn-prereq-add">
                  {t('adminLearnMentors.prerequisitesAddLabel')}
                </label>
                <select
                  id="lrn-prereq-add"
                  value={prereqAdd}
                  onChange={(e) => setPrereqAdd(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-800 dark:text-gray-200"
                >
                  <option value="">{t('adminLearnMentors.prerequisitesAddPlaceholder')}</option>
                  {prereqAddOptions.map((g) => (
                    <option key={g.id} value={g.id}>{g.title}</option>
                  ))}
                </select>
                <p className="text-xs text-fg-gray-muted dark:text-gray-400 mt-1">{t('adminLearnMentors.prerequisitesHint')}</p>
              </div>
              <button
                type="submit"
                disabled={prereqBusy || !prereqAdd}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-sm font-700 disabled:opacity-85"
              >
                {t('adminLearnMentors.prerequisitesAdd')}
              </button>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}
