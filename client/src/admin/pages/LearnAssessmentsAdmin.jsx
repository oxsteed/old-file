/**
 * LearnAssessmentsAdmin.jsx
 * Admin management for skill-assessment rubrics and the appeal queue.
 * Route: /admin/learn/assessments
 */

import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshCw, Trash2, Pencil, Plus } from 'lucide-react';
import adminApi from '../../lib/adminApi';
import { useAuth } from '../../hooks/useAuth';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';

function emptyCriterion() {
  return { name: '', description: '', levels: '' };
}

function criteriaToForm(criteria) {
  return (criteria || []).map((c) => ({
    name: c.name || '',
    description: c.description || '',
    levels: (c.levels || []).map((l) => l.label).join(', '),
  }));
}

function formToCriteria(form) {
  return form.map((c, i) => ({
    name: c.name.trim(),
    description: c.description.trim() || null,
    position: i + 1,
    levels: c.levels.split(',').map((s) => s.trim()).filter(Boolean).map((label) => ({ label })),
  }));
}

export default function LearnAssessmentsAdmin() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [rubrics, setRubrics] = useState([]);
  const [appeals, setAppeals] = useState([]);
  const [skill, setSkill] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [criteria, setCriteria] = useState([emptyCriterion()]);
  const [formError, setFormError] = useState('');
  const [formOk, setFormOk] = useState('');
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [appealNotes, setAppealNotes] = useState({});
  const [appealBusy, setAppealBusy] = useState(null);
  const [appealError, setAppealError] = useState('');
  const [appealOk, setAppealOk] = useState('');

  const { data: rubricsData, error: rubricsError, loading: rubricsLoading, reload: reloadRubrics } =
    useAbortableFetch(async (signal) => {
      const { data } = await adminApi.get('/learn/admin/assessments/rubrics', { signal });
      return { rubrics: data.rubrics ?? [] };
    }, []);

  const { data: appealsData, error: appealsError, loading: appealsLoading, reload: reloadAppeals } =
    useAbortableFetch(async (signal) => {
      const { data } = await adminApi.get('/learn/admin/assessments/appeals', { signal });
      return { appeals: data.appeals ?? [] };
    }, []);

  useEffect(() => {
    if (rubricsData) setRubrics(rubricsData.rubrics);
  }, [rubricsData]);

  useEffect(() => {
    if (appealsData) setAppeals(appealsData.appeals);
  }, [appealsData]);

  const resetForm = () => {
    setSkill('');
    setEditingId(null);
    setCriteria([emptyCriterion()]);
    setFormError('');
    setFormOk('');
  };

  const startEdit = (rubric) => {
    setSkill(rubric.skillName);
    setEditingId(rubric.id);
    setCriteria(criteriaToForm(rubric.criteria));
    setFormError('');
    setFormOk('');
  };

  const updateCriterion = (index, field, value) => {
    setCriteria((prev) => prev.map((c, i) => (i === index ? { ...c, [field]: value } : c)));
  };

  const handleSave = async () => {
    setFormError('');
    setFormOk('');
    if (!skill.trim()) return;
    const payloadCriteria = formToCriteria(criteria);
    if (payloadCriteria.some((c) => !c.name || c.levels.length < 2 || c.levels.length > 6)) return;
    setSaving(true);
    try {
      if (editingId) {
        await adminApi.put(`/learn/admin/assessments/rubrics/${editingId}`, { criteria: payloadCriteria });
      } else {
        await adminApi.post('/learn/admin/assessments/rubrics', {
          skill_name: skill.trim(),
          criteria: payloadCriteria,
        });
      }
      setFormOk(t('adminLearnAssessments.rubricSaved'));
      resetForm();
      reloadRubrics();
    } catch (e) {
      const code = e?.response?.data?.error;
      setFormError(code === 'rubric_in_use'
        ? t('adminLearnAssessments.rubricInUse')
        : (code || t('adminLearnAssessments.saveError')));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (rubric) => {
    setDeletingId(rubric.id);
    setFormError('');
    try {
      await adminApi.delete(`/learn/admin/assessments/rubrics/${rubric.id}`);
      if (editingId === rubric.id) resetForm();
      reloadRubrics();
    } catch (e) {
      const code = e?.response?.data?.error;
      setFormError(code === 'rubric_in_use'
        ? t('adminLearnAssessments.rubricInUse')
        : (code || t('adminLearnAssessments.deleteError')));
    } finally {
      setDeletingId(null);
    }
  };

  const handleDecide = async (appealId, decision) => {
    const note = (appealNotes[appealId] || '').trim();
    if (!note) return;
    setAppealBusy(appealId);
    setAppealError('');
    setAppealOk('');
    try {
      await adminApi.post(`/learn/admin/assessments/appeals/${appealId}/decide`, { decision, note });
      setAppealOk(decision === 'upheld'
        ? t('adminLearnAssessments.decidedUpheld')
        : t('adminLearnAssessments.decidedOverturned'));
      setAppealNotes((prev) => ({ ...prev, [appealId]: '' }));
      reloadAppeals();
    } catch (e) {
      setAppealError(e?.response?.data?.error || t('adminLearnAssessments.decideError'));
    } finally {
      setAppealBusy(null);
    }
  };

  const formValid = skill.trim()
    && criteria.length >= 1
    && criteria.every((c) => {
      const levels = c.levels.split(',').map((s) => s.trim()).filter(Boolean);
      return c.name.trim() && levels.length >= 2 && levels.length <= 6;
    });

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-800 text-gray-900 dark:text-white">{t('adminLearnAssessments.title')}</h1>
          <p className="text-sm text-fg-gray-muted dark:text-gray-400 mt-1">{t('adminLearnAssessments.subtitle')}</p>
        </div>
        <button
          type="button"
          onClick={() => { reloadRubrics(); reloadAppeals(); }}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-700 text-gray-700 dark:text-gray-200 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700"
        >
          <RefreshCw size={14} />
        </button>
      </div>

      {(rubricsError || appealsError) && (
        <AdminErrorState onRetry={() => { reloadRubrics(); reloadAppeals(); }} />
      )}

      {/* Rubrics */}
      <section className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700">
        <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-700">
          <h2 className="text-base font-800 text-gray-900 dark:text-white">{t('adminLearnAssessments.rubricsTitle')}</h2>
        </div>
        <div className="px-5 py-4 space-y-4">
          {rubricsLoading && <p className="text-sm text-fg-gray-muted dark:text-gray-400">…</p>}
          {rubrics.length === 0 && !rubricsLoading && (
            <p className="text-sm text-fg-gray-muted dark:text-gray-400">{t('adminLearnAssessments.rubricsEmpty')}</p>
          )}
          <ul className="space-y-2">
            {rubrics.map((rubric) => (
              <li key={rubric.id} className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-gray-50 dark:bg-gray-900/40">
                <div>
                  <p className="text-sm font-700 text-gray-800 dark:text-gray-200">{rubric.skillName}</p>
                  <p className="text-xs text-fg-gray-muted dark:text-gray-400">
                    {(rubric.criteria || []).map((c) => c.name).join(' · ')}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => startEdit(rubric)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-700 text-gray-700 dark:text-gray-200 bg-gray-200 dark:bg-gray-700 hover:bg-gray-300 dark:hover:bg-gray-600"
                  >
                    <Pencil size={12} />
                  </button>
                  <button
                    type="button"
                    disabled={deletingId === rubric.id}
                    onClick={() => handleDelete(rubric)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-700 text-red-700 dark:text-red-300 bg-red-100 dark:bg-red-900/30 hover:bg-red-200 dark:hover:bg-red-900/50 disabled:opacity-85"
                  >
                    <Trash2 size={12} />
                    {t('adminLearnAssessments.deleteRubric')}
                  </button>
                </div>
              </li>
            ))}
          </ul>

          {/* Rubric form */}
          <div className="border-t border-gray-200 dark:border-gray-700 pt-4 space-y-3">
            <p className="text-sm font-700 text-gray-800 dark:text-gray-200">
              {editingId
                ? t('adminLearnAssessments.editingRubric', { skill })
                : t('adminLearnAssessments.newRubric')}
            </p>
            <div>
              <label htmlFor="ala-skill" className="block text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400 mb-1">
                {t('adminLearnAssessments.skillLabel')}
              </label>
              <input
                id="ala-skill"
                className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-white"
                value={skill}
                disabled={!!editingId}
                onChange={(e) => setSkill(e.target.value)}
                placeholder={t('adminLearnAssessments.skillPlaceholder')}
              />
            </div>
            <p className="text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400">
              {t('adminLearnAssessments.criteriaTitle')}
            </p>
            {criteria.map((c, i) => (
              <div key={i} className="space-y-2 rounded-lg border border-gray-200 dark:border-gray-700 px-3 py-3">
                <div>
                  <label htmlFor={`ala-criterion-${i}`} className="block text-xs font-600 text-fg-gray-muted dark:text-gray-400 mb-1">
                    {t('adminLearnAssessments.criterionName')}
                  </label>
                  <input
                    id={`ala-criterion-${i}`}
                    className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-white"
                    value={c.name}
                    onChange={(e) => updateCriterion(i, 'name', e.target.value)}
                    placeholder={t('adminLearnAssessments.criterionNamePlaceholder')}
                  />
                </div>
                <div>
                  <label htmlFor={`ala-criterion-desc-${i}`} className="block text-xs font-600 text-fg-gray-muted dark:text-gray-400 mb-1">
                    {t('adminLearnAssessments.criterionDescription')}
                  </label>
                  <input
                    id={`ala-criterion-desc-${i}`}
                    className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-white"
                    value={c.description}
                    onChange={(e) => updateCriterion(i, 'description', e.target.value)}
                    placeholder={t('adminLearnAssessments.criterionDescriptionPlaceholder')}
                  />
                </div>
                <div>
                  <label htmlFor={`ala-levels-${i}`} className="block text-xs font-600 text-fg-gray-muted dark:text-gray-400 mb-1">
                    {t('adminLearnAssessments.levelsLabel')}
                  </label>
                  <input
                    id={`ala-levels-${i}`}
                    className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-white"
                    value={c.levels}
                    onChange={(e) => updateCriterion(i, 'levels', e.target.value)}
                    placeholder={t('adminLearnAssessments.levelsPlaceholder')}
                  />
                </div>
                {criteria.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setCriteria((prev) => prev.filter((_, j) => j !== i))}
                    className="text-xs font-700 text-red-600 dark:text-red-400 hover:underline"
                  >
                    {t('adminLearnAssessments.removeCriterion')}
                  </button>
                )}
              </div>
            ))}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCriteria((prev) => [...prev, emptyCriterion()])}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-lg text-sm font-700 text-gray-700 dark:text-gray-200 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700"
              >
                <Plus size={14} />
                {t('adminLearnAssessments.addCriterion')}
              </button>
              <button
                type="button"
                disabled={!formValid || saving}
                onClick={handleSave}
                className="px-3 py-2 rounded-lg text-sm font-700 text-on-solid bg-solid-orange hover:bg-solid-orange-hover disabled:opacity-85"
              >
                {editingId ? t('adminLearnAssessments.updateRubric') : t('adminLearnAssessments.createRubric')}
              </button>
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="px-3 py-2 rounded-lg text-sm font-700 text-gray-700 dark:text-gray-200 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700"
                >
                  {t('adminLearnAssessments.newRubric')}
                </button>
              )}
            </div>
            {formError && <p className="text-sm text-red-600 dark:text-red-400">{formError}</p>}
            {formOk && <p className="text-sm text-green-600 dark:text-green-400">{formOk}</p>}
          </div>
        </div>
      </section>

      {/* Appeals */}
      <section className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700">
        <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-700">
          <h2 className="text-base font-800 text-gray-900 dark:text-white">{t('adminLearnAssessments.appealsTitle')}</h2>
        </div>
        <div className="px-5 py-4 space-y-4">
          {appealsLoading && <p className="text-sm text-fg-gray-muted dark:text-gray-400">…</p>}
          {appeals.length === 0 && !appealsLoading && (
            <p className="text-sm text-fg-gray-muted dark:text-gray-400">{t('adminLearnAssessments.appealsEmpty')}</p>
          )}
          <ul className="space-y-3">
            {appeals.map((appeal) => (
              <li key={appeal.id} className="rounded-lg border border-gray-200 dark:border-gray-700 px-4 py-3 space-y-3">
                <div>
                  <p className="text-sm font-700 text-gray-800 dark:text-gray-200">
                    {appeal.learnerDisplayName} — {appeal.skillName}
                  </p>
                  <p className="text-xs text-fg-gray-muted dark:text-gray-400">
                    {t('adminLearnAssessments.appealReason')}: {appeal.reason}
                  </p>
                  {appeal.assessorDisplayName && (
                    <p className="text-xs text-fg-gray-muted dark:text-gray-400">
                      {t('adminLearnAssessments.appealAssessor', { name: appeal.assessorDisplayName })}
                    </p>
                  )}
                </div>
                {/* G16-A11: the assessor of this assessment cannot
                    decide its appeal. The server refuses with 409 too;
                    the buttons are disabled here with the reason so
                    the admin is not offered an action that fails. */}
                {appeal.assessorId && user?.id && appeal.assessorId === user.id ? (
                  <p className="text-sm text-amber-600 dark:text-amber-400">
                    {t('adminLearnAssessments.appealAssessorConflict')}
                  </p>
                ) : (
                <>
                <div>
                  <label htmlFor={`ala-appeal-${appeal.id}`} className="block text-xs font-700 uppercase tracking-wide text-fg-gray-muted dark:text-gray-400 mb-1">
                    {t('adminLearnAssessments.decisionNote')}
                  </label>
                  <textarea
                    id={`ala-appeal-${appeal.id}`}
                    rows={2}
                    maxLength={1000}
                    className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-white"
                    value={appealNotes[appeal.id] || ''}
                    onChange={(e) => setAppealNotes((prev) => ({ ...prev, [appeal.id]: e.target.value }))}
                    placeholder={t('adminLearnAssessments.decisionNotePlaceholder')}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={appealBusy === appeal.id || !(appealNotes[appeal.id] || '').trim()}
                    onClick={() => handleDecide(appeal.id, 'upheld')}
                    className="px-3 py-2 rounded-lg text-sm font-700 text-on-solid bg-solid-green hover:bg-solid-green-hover disabled:opacity-85"
                  >
                    {t('adminLearnAssessments.decideUpheld')}
                  </button>
                  <button
                    type="button"
                    disabled={appealBusy === appeal.id || !(appealNotes[appeal.id] || '').trim()}
                    onClick={() => handleDecide(appeal.id, 'overturned')}
                    className="px-3 py-2 rounded-lg text-sm font-700 text-on-solid bg-solid-orange hover:bg-solid-orange-hover disabled:opacity-85"
                  >
                    {t('adminLearnAssessments.decideOverturned')}
                  </button>
                </div>
                </>
                )}
              </li>
            ))}
          </ul>
          {appealError && <p className="text-sm text-red-600 dark:text-red-400">{appealError}</p>}
          {appealOk && <p className="text-sm text-green-600 dark:text-green-400">{appealOk}</p>}
        </div>
      </section>
    </div>
  );
}
