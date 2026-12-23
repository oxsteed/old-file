import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Plus, Pencil, Trash2, ToggleLeft, ToggleRight, X, Check } from 'lucide-react';
import { adminRoute } from '../adminRouteManifest';
import adminApi from '../../lib/adminApi';
import toast from 'react-hot-toast';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import SectionLoadError from '../../components/SectionLoadError';
import { SuggestDropdown } from '../../components/SuggestDropdown';
import '../lib/suggestDropdownAdmin.css';

const EMPTY_FORM = { name: '', category: '', is_active: true };

export default function SkillsManager() {
  const { t } = useTranslation();
  const [categories, setCategories] = useState([]);
  const [categoriesError, setCategoriesError] = useState(false);
  const [filters,   setFilters]   = useState({ q: '', category: '', offset: 0, limit: 50 });
  const [showForm,  setShowForm]  = useState(false);
  const [editing,   setEditing]   = useState(null);
  const [form,      setForm]      = useState(EMPTY_FORM);
  const [saving,    setSaving]    = useState(false);
  const [catSearch, setCatSearch] = useState('');
  const [catSugs,   setCatSugs]   = useState([]);
  const catRef = useRef(null);

  // Debounce the search box: typing no longer fires a request per keystroke.
  const [qInput, setQInput] = useState('');
  const qTimer = useRef(null);
  useEffect(() => {
    clearTimeout(qTimer.current);
    qTimer.current = setTimeout(() => {
      setFilters(p => (p.q === qInput ? p : { ...p, q: qInput, offset: 0 }));
    }, 350);
    return () => clearTimeout(qTimer.current);
  }, [qInput]);

  // Sequence-guarded + abortable: out-of-order responses can no longer
  // clobber the list with stale results.
  const { data: skillsData, loading, error, reload } = useAbortableFetch(async (signal) => {
    const params = { ...filters };
    if (!params.q) delete params.q;
    if (!params.category) delete params.category;
    const { data } = await adminApi.get('/admin/skills-lookup', { params, signal });
    return data;
  }, [filters]);
  const skills = skillsData?.skills || [];

  // Typeahead suggestions from the latest loaded skill rows.
  const skillSuggestItems = useMemo(() => {
    const seen = new Set();
    const items = [];
    for (const skill of skills) {
      if (skill.id == null || seen.has(skill.id)) continue;
      seen.add(skill.id);
      items.push({ id: skill.id, title: skill.name || String(skill.id), meta: skill.category || undefined });
    }
    return items;
  }, [skills]);
  const total = skillsData?.total || 0;

  const fetchSkills = () => reload();

  // D-3133: category failure is named with exact retry; stale
  // categories stay and the filter never reads as no categories.
  const fetchCategories = useCallback(async () => {
    try {
      const { data } = await adminApi.get('/admin/skills-lookup/categories');
      setCategories(data.categories || []);
      setCategoriesError(false);
    } catch { setCategoriesError(true); }
  }, []);

  useEffect(() => { fetchCategories(); }, [fetchCategories]);

  // Category autocomplete for form
  useEffect(() => {
    if (!catSearch.trim()) { setCatSugs([]); return; }
    const term = catSearch.toLowerCase();
    setCatSugs(categories.filter(c => c.toLowerCase().includes(term)).slice(0, 8));
  }, [catSearch, categories]);

  // Click-outside to close cat dropdown
  useEffect(() => {
    const handler = (e) => {
      if (catRef.current && !catRef.current.contains(e.target)) setCatSugs([]);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const openAdd = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setCatSearch('');
    setShowForm(true);
  };

  const openEdit = (skill) => {
    setEditing(skill);
    setForm({ name: skill.name, category: skill.category || '', is_active: skill.is_active });
    setCatSearch(skill.category || '');
    setShowForm(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return toast.error(t('adminSkillsManager.nameRequired'));
    setSaving(true);
    try {
      if (editing) {
        await adminApi.put(`/admin/skills-lookup/${editing.id}`, form);
        toast.success(t('adminSkillsManager.updated'));
      } else {
        await adminApi.post('/admin/skills-lookup', form);
        toast.success(t('adminSkillsManager.added'));
      }
      setShowForm(false);
      fetchSkills();
      fetchCategories();
    } catch {
      toast.error(t('adminSkillsManager.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (skill) => {
    try {
      await adminApi.put(`/admin/skills-lookup/${skill.id}`, { is_active: !skill.is_active });
      toast.success(skill.is_active ? t('adminSkillsManager.hidden') : t('adminSkillsManager.restored'));
      fetchSkills();
    } catch {
      toast.error(t('adminSkillsManager.toggleFailed'));
    }
  };

  const handleDelete = async (skill) => {
    if (!confirm(t('adminSkillsManager.hardDeleteConfirm', { name: skill.name }))) return;
    try {
      await adminApi.delete(`/admin/skills-lookup/${skill.id}?hard=true`);
      toast.success(t('adminSkillsManager.deleted'));
      fetchSkills();
      fetchCategories();
    } catch {
      toast.error(t('adminSkillsManager.deleteFailed'));
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 py-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-xl font-bold text-gray-900 dark:text-white">{t('adminSkillsManager.title')}</h1>
          <p className="text-sm text-fg-gray dark:text-gray-400 mt-0.5">
            {t('adminSkillsManager.subtitle', { count: total })}
          </p>
          <Link
            to={adminRoute('licenses').path}
            className="mt-2 inline-block text-sm font-medium text-fg-orange hover:text-fg-orange-strong"
          >
            {t('adminSkillsManager.licensesLink')}
          </Link>
        </div>
        <button
          onClick={openAdd}
          className="flex items-center gap-2 px-4 py-2 bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-sm font-semibold rounded-lg transition"
        >
          <Plus size={16} /> {t('adminSkillsManager.addSkill')}
        </button>
      </div>

      {categoriesError && <div className="mb-4"><SectionLoadError compact onRetry={fetchCategories} /></div>}

      {/* Filters */}
      <div className="flex gap-3 mb-4">
        <SuggestDropdown
          id="skills-manager-search"
          items={skillSuggestItems}
          value={qInput}
          onQueryChange={setQInput}
          onSelect={(item) => setQInput(item.title || '')}
          recentsKey="oxsteed_admin_skills_manager_search_recents"
          placeholder={t('adminSkillsManager.searchPlaceholder')}
          ariaLabel={t('adminSkillsManager.searchPlaceholder')}
          className="sd-admin-dark flex-1"
        />
        <select
          disabled={categoriesError && categories.length === 0}
          value={filters.category}
          onChange={e => setFilters(p => ({ ...p, category: e.target.value, offset: 0 }))}
          className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-900 dark:text-white focus:border-line-orange-500 focus:outline-none"
        >
          <option value="">{t('adminSkillsManager.allCategories')}</option>
          {categories.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>

      {/* Table */}
      <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl overflow-hidden">
        {error ? (
          <div className="p-6">
            <AdminErrorState
              title={t('adminSkillsManager.loadFailedTitle')}
              message={t('adminSkillsManager.loadFailedMessage')}
              onRetry={reload}
            />
          </div>
        ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 dark:border-gray-800 text-xs uppercase tracking-wider text-fg-gray-muted">
              <th className="text-left px-4 py-3 font-medium">{t('adminSkillsManager.colName')}</th>
              <th className="text-left px-4 py-3 font-medium">{t('adminSkillsManager.colCategory')}</th>
              <th className="text-left px-4 py-3 font-medium">{t('adminSkillsManager.colStatus')}</th>
              <th className="text-right px-4 py-3 font-medium">{t('adminSkillsManager.colActions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
            {loading ? (
              <tr><td colSpan={4} className="text-center py-10 text-fg-gray-muted">{t('adminSkillsManager.loading')}</td></tr>
            ) : skills.length === 0 ? (
              <tr><td colSpan={4} className="text-center py-10 text-fg-gray-muted">{t('adminSkillsManager.noSkills')}</td></tr>
            ) : skills.map(skill => (
              <tr key={skill.id} className={`hover:bg-gray-100/50 dark:hover:bg-gray-800/50 transition ${!skill.is_active ? 'opacity-50' : ''}`}>
                <td className="px-4 py-3 text-gray-900 dark:text-white font-medium">{skill.name}</td>
                <td className="px-4 py-3 text-fg-gray dark:text-gray-400">{skill.category || <span className="text-fg-gray italic">{t('adminSkillsManager.none')}</span>}</td>
                <td className="px-4 py-3">
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold ${
                    skill.is_active ? 'bg-green-500/10 text-fg-green-muted' : 'bg-gray-200 dark:bg-gray-700 text-fg-gray-muted'
                  }`}>
                    {skill.is_active ? t('adminSkillsManager.active') : t('adminSkillsManager.hiddenBadge')}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center justify-end gap-1">
                    <button
                      onClick={() => handleToggle(skill)}
                      title={skill.is_active ? t('adminSkillsManager.hideTitle') : t('adminSkillsManager.restoreTitle')}
                      className="p-1.5 text-fg-gray-muted hover:text-fg-orange-muted transition rounded hover:bg-gray-100 dark:hover:bg-gray-800"
                    >
                      {skill.is_active ? <ToggleRight size={16} /> : <ToggleLeft size={16} />}
                    </button>
                    <button
                      onClick={() => openEdit(skill)}
                      title={t('adminSkillsManager.editTitle')}
                      className="p-1.5 text-fg-gray-muted hover:text-gray-900 dark:hover:text-white transition rounded hover:bg-gray-100 dark:hover:bg-gray-800"
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      onClick={() => handleDelete(skill)}
                      title={t('adminSkillsManager.deleteTitle')}
                      className="p-1.5 text-fg-gray-muted hover:text-fg-red-muted transition rounded hover:bg-gray-100 dark:hover:bg-gray-800"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        )}
      </div>

      {/* Pagination */}
      {total > filters.limit && (
        <div className="flex items-center justify-between mt-4 text-sm text-fg-gray dark:text-gray-400">
          <span>{t('adminSkillsManager.showing', { from: filters.offset + 1, to: Math.min(filters.offset + filters.limit, total), total })}</span>
          <div className="flex gap-2">
            <button
              disabled={filters.offset === 0}
              onClick={() => setFilters(p => ({ ...p, offset: Math.max(0, p.offset - p.limit) }))}
              className="px-3 py-1.5 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-85 transition"
            >{t('adminSkillsManager.previous')}</button>
            <button
              disabled={filters.offset + filters.limit >= total}
              onClick={() => setFilters(p => ({ ...p, offset: p.offset + p.limit }))}
              className="px-3 py-1.5 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-85 transition"
            >{t('adminSkillsManager.next')}</button>
          </div>
        </div>
      )}

      {/* Add / Edit Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-2xl p-6 w-full max-w-sm shadow-2xl">
            <div className="flex items-center justify-between mb-5">
              <h3 className="font-bold text-gray-900 dark:text-white">{editing ? t('adminSkillsManager.editSkill') : t('adminSkillsManager.addNewSkill')}</h3>
              <button onClick={() => setShowForm(false)} className="text-fg-gray-muted hover:text-gray-900 dark:hover:text-white transition">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted mb-1.5">
                  {t('adminSkillsManager.nameLabel')} <span className="text-fg-orange-muted">*</span>
                </label>
                <input
                  required
                  value={form.name}
                  onChange={e => setForm(p => ({ ...p, name: e.target.value }))}
                  placeholder={t('adminSkillsManager.namePlaceholder', { defaultValue: 'e.g. Drywall Repair' })}
                  className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-900 dark:text-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                />
              </div>

              <div ref={catRef} className="relative">
                <label className="block text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted mb-1.5">
                  {t('adminSkillsManager.categoryLabel')}
                </label>
                <input
                  value={catSearch}
                  onChange={e => {
                    setCatSearch(e.target.value);
                    setForm(p => ({ ...p, category: e.target.value }));
                  }}
                  placeholder={t('adminSkillsManager.categoryPlaceholder', { defaultValue: 'e.g. Electrical' })}
                  className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-900 dark:text-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                />
                {catSugs.length > 0 && (
                  <div className="absolute z-10 mt-1 w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg overflow-hidden shadow-lg">
                    {catSugs.map(c => (
                      <button
                        key={c} type="button"
                        className="w-full text-left px-3 py-2 text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 hover:text-gray-900 dark:hover:text-white transition"
                        onClick={() => {
                          setCatSearch(c);
                          setForm(p => ({ ...p, category: c }));
                          setCatSugs([]);
                        }}
                      >{c}</button>
                    ))}
                  </div>
                )}
              </div>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.is_active}
                  onChange={e => setForm(p => ({ ...p, is_active: e.target.checked }))}
                  className="accent-orange-500"
                />
                <span className="text-sm text-fg-gray dark:text-gray-400">{t('adminSkillsManager.activeLabel')}</span>
              </label>

              <div className="flex gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="flex-1 py-2.5 border border-gray-300 dark:border-gray-700 text-fg-gray dark:text-gray-400 hover:text-gray-900 dark:hover:text-white rounded-lg text-sm transition"
                >{t('common.cancel')}</button>
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-solid-orange hover:bg-solid-orange-hover text-on-solid font-semibold rounded-lg text-sm disabled:opacity-85 transition"
                >
                  <Check size={16} /> {saving ? t('adminSkillsManager.saving') : (editing ? t('adminSkillsManager.saveChanges') : t('adminSkillsManager.addSkill'))}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
