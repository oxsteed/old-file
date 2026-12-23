import { useEffect, useState, useRef, useMemo } from 'react';
import { Plus, Pencil, Trash2, ToggleLeft, ToggleRight, X, Check } from 'lucide-react';
import adminApi from '../../lib/adminApi';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import ConfirmDialog from '../lib/ConfirmDialog';
import { SuggestDropdown } from '../../components/SuggestDropdown';
import '../lib/suggestDropdownAdmin.css';

const EMPTY_FORM = { name: '', category: '', is_active: true };

export default function LicensesManager() {
  const { t } = useTranslation();
  const [licenses,   setLicenses]   = useState([]);
  const [total,      setTotal]      = useState(0);

  // Typeahead suggestions from the latest loaded license rows.
  const licenseSuggestItems = useMemo(() => {
    const seen = new Set();
    const items = [];
    for (const license of licenses) {
      if (license.id == null || seen.has(license.id)) continue;
      seen.add(license.id);
      items.push({ id: license.id, title: license.name || String(license.id), meta: license.category || undefined });
    }
    return items;
  }, [licenses]);
  const [categories, setCategories] = useState([]);
  const [filters,    setFilters]    = useState({ q: '', category: '', offset: 0, limit: 50 });
  const [showForm,   setShowForm]   = useState(false);
  const [editing,    setEditing]    = useState(null);
  const [form,       setForm]       = useState(EMPTY_FORM);
  const [saving,     setSaving]     = useState(false);
  const [deleting,   setDeleting]   = useState(null);
  const [catSearch,  setCatSearch]  = useState('');
  const [catSugs,    setCatSugs]    = useState([]);
  const catRef = useRef(null);

  // Abortable licenses load. A failed refetch keeps the previous list on
  // screen and surfaces a retryable error instead of clearing the table.
  const { data: licensesData, error, loading, reload } = useAbortableFetch(async (signal) => {
    const params = { ...filters };
    if (!params.q) delete params.q;
    if (!params.category) delete params.category;
    const { data } = await adminApi.get('/admin/licenses-lookup', { params, signal });
    return { licenses: data.licenses, total: data.total };
  }, [filters]);

  useEffect(() => {
    if (licensesData) {
      setLicenses(licensesData.licenses);
      setTotal(licensesData.total);
    }
  }, [licensesData]);

  // Categories are a separate non-blocking load.
  const { data: categoriesData, reload: reloadCategories } = useAbortableFetch(async (signal) => {
    const { data } = await adminApi.get('/admin/licenses-lookup/categories', { signal });
    return data.categories || [];
  }, []);

  useEffect(() => {
    if (categoriesData) setCategories(categoriesData);
  }, [categoriesData]);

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

  const openEdit = (license) => {
    setEditing(license);
    setForm({ name: license.name, category: license.category || '', is_active: license.is_active });
    setCatSearch(license.category || '');
    setShowForm(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return toast.error(t('adminLicenses.toast.nameRequired'));
    setSaving(true);
    try {
      if (editing) {
        await adminApi.put(`/admin/licenses-lookup/${editing.id}`, form);
        toast.success(t('adminLicenses.toast.updated'));
      } else {
        await adminApi.post('/admin/licenses-lookup', form);
        toast.success(t('adminLicenses.toast.added'));
      }
      setShowForm(false);
      reload();
      reloadCategories();
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminLicenses.toast.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (license) => {
    try {
      await adminApi.put(`/admin/licenses-lookup/${license.id}`, { is_active: !license.is_active });
      toast.success(license.is_active ? t('adminLicenses.toast.hidden') : t('adminLicenses.toast.restored'));
      reload();
    } catch {
      toast.error(t('adminLicenses.toast.toggleFailed'));
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    await adminApi.delete(`/admin/licenses-lookup/${deleting.id}?hard=true`);
    toast.success(t('adminLicenses.toast.deleted'));
    reload();
    reloadCategories();
  };

  return (
    <div className="max-w-5xl mx-auto px-4 py-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-xl font-bold text-gray-900 dark:text-white">{t('adminLicenses.title')}</h1>
          <p className="text-sm text-fg-gray dark:text-gray-400 mt-0.5">
            {t('adminLicenses.subtitle', { total })}
          </p>
        </div>
        <button
          onClick={openAdd}
          className="flex items-center gap-2 px-4 py-2 bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-sm font-semibold rounded-lg transition"
        >
          <Plus size={16} /> {t('adminLicenses.actions.add')}
        </button>
      </div>

      {/* Filters */}
      <div className="flex gap-3 mb-4">
        <SuggestDropdown
          id="licenses-manager-search"
          items={licenseSuggestItems}
          value={filters.q}
          onQueryChange={(q) => setFilters(p => ({ ...p, q, offset: 0 }))}
          onSelect={(item) => setFilters(p => ({ ...p, q: item.title || '', offset: 0 }))}
          recentsKey="oxsteed_admin_licenses_manager_search_recents"
          placeholder={t('adminLicenses.filters.searchPlaceholder')}
          ariaLabel={t('adminLicenses.filters.searchPlaceholder')}
          className="sd-admin-dark flex-1"
        />
        <select
          value={filters.category}
          onChange={e => setFilters(p => ({ ...p, category: e.target.value, offset: 0 }))}
          className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-900 dark:text-white focus:border-line-orange-500 focus:outline-none"
        >
          <option value="">{t('adminLicenses.filters.allCategories')}</option>
          {categories.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>

      {/* Table */}
      {error && (
        <div className="mb-4"><AdminErrorState onRetry={reload} /></div>
      )}
      <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 dark:border-gray-800 text-xs uppercase tracking-wider text-fg-gray-muted">
              <th className="text-left px-4 py-3 font-medium">{t('adminLicenses.table.name')}</th>
              <th className="text-left px-4 py-3 font-medium">{t('adminLicenses.table.category')}</th>
              <th className="text-left px-4 py-3 font-medium">{t('adminLicenses.table.status')}</th>
              <th className="text-right px-4 py-3 font-medium">{t('adminLicenses.table.actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
            {loading && licenses.length === 0 ? (
              <tr><td colSpan={4} className="text-center py-10 text-fg-gray-muted">{t('adminLicenses.table.loading')}</td></tr>
            ) : !error && licenses.length === 0 ? (
              <tr><td colSpan={4} className="text-center py-10 text-fg-gray-muted">{t('adminLicenses.table.none')}</td></tr>
            ) : licenses.map(license => (
              <tr key={license.id} className={`hover:bg-gray-100/50 dark:hover:bg-gray-800/50 transition ${!license.is_active ? 'opacity-50' : ''}`}>
                <td className="px-4 py-3 text-gray-900 dark:text-white font-medium">{license.name}</td>
                <td className="px-4 py-3 text-fg-gray dark:text-gray-400">{license.category || <span className="text-fg-gray italic">{t('adminLicenses.table.noneCategory')}</span>}</td>
                <td className="px-4 py-3">
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold ${
                    license.is_active ? 'bg-green-500/10 text-fg-green-muted' : 'bg-gray-200 dark:bg-gray-700 text-fg-gray-muted'
                  }`}>
                    {license.is_active ? t('adminLicenses.status.active') : t('adminLicenses.status.hidden')}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center justify-end gap-1">
                    <button
                      onClick={() => handleToggle(license)}
                      title={license.is_active ? t('adminLicenses.actions.hideFromAutocomplete') : t('adminLicenses.actions.restore')}
                      aria-label={license.is_active ? t('adminLicenses.actions.hideFromAutocomplete') : t('adminLicenses.actions.restore')}
                      className="p-1.5 text-fg-gray-muted hover:text-fg-orange-muted transition rounded hover:bg-gray-100 dark:hover:bg-gray-800"
                    >
                      {license.is_active ? <ToggleRight size={16} /> : <ToggleLeft size={16} />}
                    </button>
                    <button
                      onClick={() => openEdit(license)}
                      title={t('adminLicenses.actions.edit')}
                      aria-label={t('adminLicenses.actions.edit')}
                      className="p-1.5 text-fg-gray-muted hover:text-gray-900 dark:hover:text-white transition rounded hover:bg-gray-100 dark:hover:bg-gray-800"
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      onClick={() => setDeleting(license)}
                      title={t('adminLicenses.actions.hardDelete')}
                      aria-label={t('adminLicenses.actions.hardDelete')}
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
      </div>

      {/* Pagination */}
      {total > filters.limit && (
        <div className="flex items-center justify-between mt-4 text-sm text-fg-gray dark:text-gray-400">
          <span>
            {t('adminLicenses.pagination.showing', {
              start: filters.offset + 1,
              end: Math.min(filters.offset + filters.limit, total),
              total,
            })}
          </span>
          <div className="flex gap-2">
            <button
              disabled={filters.offset === 0}
              onClick={() => setFilters(p => ({ ...p, offset: Math.max(0, p.offset - p.limit) }))}
              className="px-3 py-1.5 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-85 transition"
            >{t('adminLicenses.pagination.previous')}</button>
            <button
              disabled={filters.offset + filters.limit >= total}
              onClick={() => setFilters(p => ({ ...p, offset: p.offset + p.limit }))}
              className="px-3 py-1.5 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-85 transition"
            >{t('adminLicenses.pagination.next')}</button>
          </div>
        </div>
      )}

      {/* Add / Edit Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-2xl p-6 w-full max-w-sm shadow-2xl">
            <div className="flex items-center justify-between mb-5">
              <h3 className="font-bold text-gray-900 dark:text-white">{editing ? t('adminLicenses.modal.editTitle') : t('adminLicenses.modal.addTitle')}</h3>
              <button onClick={() => setShowForm(false)} aria-label={t('common.aria.closeButton')} className="text-fg-gray-muted hover:text-gray-900 dark:hover:text-white transition">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted mb-1.5">
                  {t('adminLicenses.form.name')} <span className="text-fg-orange-muted">*</span>
                </label>
                <input
                  required
                  value={form.name}
                  onChange={e => setForm(p => ({ ...p, name: e.target.value }))}
                  placeholder={t('adminLicenses.form.namePlaceholder')}
                  className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-900 dark:text-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                />
              </div>

              <div ref={catRef} className="relative">
                <label className="block text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted mb-1.5">
                  {t('adminLicenses.form.category')}
                </label>
                <input
                  value={catSearch}
                  onChange={e => {
                    setCatSearch(e.target.value);
                    setForm(p => ({ ...p, category: e.target.value }));
                  }}
                  placeholder={t('adminLicenses.form.categoryPlaceholder')}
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
                <span className="text-sm text-fg-gray dark:text-gray-400">{t('adminLicenses.form.activeLabel')}</span>
              </label>

              <div className="flex gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="flex-1 py-2.5 border border-gray-300 dark:border-gray-700 text-fg-gray dark:text-gray-400 hover:text-gray-900 dark:hover:text-white rounded-lg text-sm transition"
                >{t('adminLicenses.actions.cancel')}</button>
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-solid-orange hover:bg-solid-orange-hover text-on-solid font-semibold rounded-lg text-sm disabled:opacity-85 transition"
                >
                  <Check size={16} /> {saving ? t('adminLicenses.actions.saving') : (editing ? t('adminLicenses.actions.saveChanges') : t('adminLicenses.actions.add'))}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Hard-delete confirmation */}
      {deleting && (
        <ConfirmDialog
          open
          danger
          title={t('adminLicenses.deleteConfirmTitle')}
          message={t('adminLicenses.deleteConfirm', { name: deleting.name })}
          confirmLabel={t('adminLicenses.actions.hardDelete')}
          onConfirm={confirmDelete}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}
