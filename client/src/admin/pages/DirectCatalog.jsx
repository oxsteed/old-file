import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bot, Check, ChevronLeft, Loader2, Plus, RefreshCw, Save, Search, Archive, Wrench } from 'lucide-react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import ConfirmDialog from '../lib/ConfirmDialog';
import { SuggestDropdown } from '../../components/SuggestDropdown';
import '../lib/suggestDropdownAdmin.css';

const LOCALES = ['en', 'es', 'fr', 'ht', 'ar'];
const EMPTY_TRANSLATIONS = Object.fromEntries(LOCALES.map((locale) => [locale, '']));
const EMPTY_CATEGORY = { slug: '', nameI18n: { ...EMPTY_TRANSLATIONS }, iconKey: 'wrench', sortOrder: 0, lifecycleStatus: 'planned', isActive: true, isPublished: false };
const EMPTY_SERVICE = { categoryId: '', slug: '', nameI18n: { ...EMPTY_TRANSLATIONS }, descriptionI18n: { ...EMPTY_TRANSLATIONS }, priceCents: '', availabilityDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday'], sortOrder: 0, lifecycleStatus: 'planned', isOperationallyAvailable: true, isBookable: false, serviceArea: '', pausedReason: '', isFeatured: false, isActive: true, isPublished: false, bookingSlotMinutes: 120, requiredCrewSize: 1, assigneePool: { roles: [], userIds: [] }, updatedAt: null };
const EMPTY_TOOL = { slug: '', categorySlug: '', nameI18n: { ...EMPTY_TRANSLATIONS }, descriptionI18n: { ...EMPTY_TRANSLATIONS }, iconKey: 'wrench', availabilityDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday'], sortOrder: 0, lifecycleStatus: 'planned', isOperationallyAvailable: false, isBookable: false, serviceArea: '', pausedReason: '', isFeatured: false, isActive: true, isPublished: false };

const save = (method, path, payload) => adminApi[method](path, payload).then((response) => response.data);

function Input({ className = '', ...props }) { return <input {...props} className={`w-full rounded-xl border border-veil/10 bg-surf-slate-950/70 px-3 py-2.5 text-sm text-fg-white outline-none focus:border-line-orange-400 ${className}`} />; }
function Textarea({ className = '', ...props }) { return <textarea {...props} className={`w-full rounded-xl border border-veil/10 bg-surf-slate-950/70 px-3 py-2.5 text-sm text-fg-white outline-none focus:border-line-orange-400 ${className}`} />; }
function Field({ label, children }) { return <label className="grid gap-1.5"><span className="text-xs font-bold uppercase tracking-wider text-fg-slate-muted">{label}</span>{children}</label>; }

function Translations({ id, value, onChange, multiline = false }) {
  const { t } = useTranslation();
  const [activeLocale, setActiveLocale] = useState('en');
  const onTabKeyDown = (event) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const index = LOCALES.indexOf(activeLocale);
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const next = LOCALES[(index + delta + LOCALES.length) % LOCALES.length];
    setActiveLocale(next);
    window.requestAnimationFrame(() => { document.getElementById(`${id}-tab-${next}`)?.focus(); });
  };
  return <div className="grid gap-2"><div className="flex flex-wrap gap-1" role="tablist" aria-label={t('directCatalogAdmin.catalogTranslationsAria', { defaultValue: 'Catalog translations' })}>{LOCALES.map((locale) => <button type="button" key={locale} id={`${id}-tab-${locale}`} role="tab" aria-selected={activeLocale === locale} aria-controls={`${id}-panel`} tabIndex={activeLocale === locale ? 0 : -1} onClick={() => setActiveLocale(locale)} onKeyDown={onTabKeyDown} className={`rounded-lg px-2.5 py-1.5 text-xs font-bold uppercase ${activeLocale === locale ? 'bg-solid-orange text-on-solid' : 'bg-veil/5 text-fg-slate-muted hover:text-fg-white'}`}>{locale}</button>)}</div><div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${activeLocale}`} tabIndex={0}><Field label={activeLocale.toUpperCase()}>{multiline ? <Textarea rows={2} value={value?.[activeLocale] || ''} onChange={(event) => onChange({ ...value, [activeLocale]: event.target.value })} /> : <Input value={value?.[activeLocale] || ''} onChange={(event) => onChange({ ...value, [activeLocale]: event.target.value })} />}</Field></div></div>;
}

const LIFECYCLE_I18N = {
  planned: ['directCatalogAdmin.lifecyclePlanned', 'Planned'],
  coming_soon: ['directCatalogAdmin.lifecycleComingSoon', 'Coming soon'],
  live: ['directCatalogAdmin.lifecycleLive', 'Live'],
  paused: ['directCatalogAdmin.lifecyclePaused', 'Paused'],
  retired: ['directCatalogAdmin.lifecycleRetired', 'Retired'],
};

function lifecycleLabel(status, t) {
  const entry = LIFECYCLE_I18N[status];
  if (entry) return t(entry[0], { defaultValue: entry[1] });
  return String(status || '').replace(/_/g, ' ');
}

function recordForm(entity, record) {
  if (!record) return entity === 'category' ? { ...EMPTY_CATEGORY, nameI18n: { ...EMPTY_TRANSLATIONS } } : entity === 'service' ? { ...EMPTY_SERVICE, nameI18n: { ...EMPTY_TRANSLATIONS }, descriptionI18n: { ...EMPTY_TRANSLATIONS } } : { ...EMPTY_TOOL, nameI18n: { ...EMPTY_TRANSLATIONS }, descriptionI18n: { ...EMPTY_TRANSLATIONS } };
  return {
    ...record,
    categorySlug: record.categorySlug || '',
    priceCents: record.priceCents ?? '',
    bookingSlotMinutes: record.bookingSlotMinutes ?? 120,
    requiredCrewSize: record.requiredCrewSize ?? 1,
    assigneePool: {
      roles: record.assigneePool?.roles || [],
      userIds: record.assigneePool?.userIds || [],
    },
    updatedAt: record.updatedAt || null,
  };
}

function issueLabel(issue, t) {
  // Technical review flags (e.g. missing_translations) come from the server.
  // defaultValue keeps English today; the key lets the locale pass translate them.
  return t(`directCatalogAdmin.reviewIssue.${issue}`, { defaultValue: issue.replace(/_/g, ' ') });
}

export default function DirectCatalog({ embedded = false }) {
  const { t } = useTranslation();
  const [selectedCategory, setSelectedCategory] = useState('');
  const [entity, setEntity] = useState('service');
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(recordForm('service'));
  const [query, setQuery] = useState('');
  const [categoryQuery, setCategoryQuery] = useState('');
  const [lifecycleFilter, setLifecycleFilter] = useState('');
  const [reviewFilter, setReviewFilter] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiDraft, setAiDraft] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [saving, setSaving] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState(null);

  // Abortable catalog load. The refresh button and the error retry both use
  // reload(); the previous catalog stays visible while a refetch is in flight.
  const { data: catalogData, error: loadError, loading, reload } = useAbortableFetch(async (signal) => {
    const data = await adminApi.get('/direct/admin/catalog', { signal }).then((response) => response.data);
    return data.catalog || data;
  }, []);

  const catalog = catalogData || { categories: [], services: [], tools: [], icons: [] };

  useEffect(() => {
    if (catalogData) setLastUpdated(new Date());
  }, [catalogData]);

  const [dispatchAssignees, setDispatchAssignees] = useState([]);
  useEffect(() => {
    let active = true;
    adminApi.get('/direct/admin/calendar/assignees')
      .then((response) => {
        if (active) setDispatchAssignees(response.data?.members || []);
      })
      .catch(() => {
        if (active) setDispatchAssignees([]);
      });
    return () => { active = false; };
  }, []);

  const load = reload;
  const categories = catalog.categories || [];
  const currentCategory = selectedCategory || categories[0]?.id || '';
  useEffect(() => { setSelectedIds([]); }, [entity, currentCategory]);
  const visibleCategories = useMemo(() => categories.filter((item) => `${item.nameI18n?.en || ''} ${item.slug}`.toLowerCase().includes(categoryQuery.toLowerCase())), [categories, categoryQuery]);
  const visibleServices = useMemo(() => (catalog.services || []).filter((item) => item.categoryId === currentCategory && `${item.nameI18n?.en || ''} ${item.descriptionI18n?.en || ''}`.toLowerCase().includes(query.toLowerCase())), [catalog.services, currentCategory, query]);
  const visibleTools = useMemo(() => (catalog.tools || []).filter((item) => `${item.nameI18n?.en || ''} ${item.descriptionI18n?.en || ''}`.toLowerCase().includes(query.toLowerCase())), [catalog.tools, query]);
  const records = (entity === 'category' ? categories : entity === 'service' ? visibleServices : visibleTools)
    .filter((item) => !lifecycleFilter || item.lifecycleStatus === lifecycleFilter)
    .filter((item) => reviewFilter !== 'needs_review' || item.reviewIssues?.length);

  // Typeahead suggestions from the loaded catalog rows.
  const catalogSuggestItems = useMemo(() => {
    const seen = new Set();
    const items = [];
    for (const record of records) {
      if (record.id == null || seen.has(record.id)) continue;
      seen.add(record.id);
      items.push({
        id: record.id,
        title: record.nameI18n?.en || record.slug || String(record.id),
        meta: record.lifecycleStatus || undefined,
      });
    }
    return items;
  }, [records]);
  const reviewSummary = catalog.review?.summary || { total: 0, needsReview: 0, clean: 0, byEntity: {} };

  const selectEntity = (nextEntity, categoryOverride) => {
    const categoryId = categoryOverride ?? currentCategory;
    setEntity(nextEntity);
    setSelectedIds([]);
    setEditing(null);
    setForm({ ...recordForm(nextEntity), ...(nextEntity === 'service' ? { categoryId } : {}) });
  };
  const startNew = (nextEntity) => selectEntity(nextEntity);
  const edit = (nextEntity, record) => { setEntity(nextEntity); setSelectedIds([]); setEditing(record.id); setForm(recordForm(nextEntity, record)); };
  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const saveRecord = async (event) => {
    event.preventDefault();
    if (['coming_soon', 'live', 'paused'].includes(form.lifecycleStatus)) {
      const missing = LOCALES.filter((locale) => !form.nameI18n?.[locale]?.trim() || (entity !== 'category' && !form.descriptionI18n?.[locale]?.trim()));
      if (missing.length) {
        toast.error(t('directCatalogAdmin.completeLocaleFields', { locales: missing.join(', '), defaultValue: 'Complete all five locale fields before publishing ({{locales}}).' }));
        return;
      }
    }
    setSaving(true);
    try {
      const path = entity === 'category' ? '/direct/admin/catalog/categories' : entity === 'service' ? '/direct/admin/catalog/services' : '/direct/admin/catalog/tools';
      const payload = { ...form, priceCents: form.priceCents === '' ? null : Number(form.priceCents), isPublished: ['coming_soon', 'live', 'paused'].includes(form.lifecycleStatus), isActive: form.lifecycleStatus !== 'retired' };
      const data = editing ? await save('patch', `${path}/${editing}`, payload) : await save('post', path, payload);
      reload(); setEditing(null); setForm(recordForm(entity)); toast.success(editing ? t('directCatalogAdmin.recordUpdated', { defaultValue: 'Catalog record updated.' }) : t('directCatalogAdmin.recordCreated', { defaultValue: 'Catalog record created.' }));
    } catch (error) { toast.error(error.response?.data?.error || t('directCatalogAdmin.couldNotSaveRecord', { defaultValue: 'Could not save catalog record.' })); } finally { setSaving(false); }
  };
  const toggleSelected = (id) => setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  // Bulk lifecycle transitions are confirmation-gated with a required reason
  // via the shared ConfirmDialog; failures keep the dialog open.
  const [transitionTarget, setTransitionTarget] = useState(null); // lifecycleStatus
  const confirmBulkTransition = async (reason) => {
    const lifecycleStatus = transitionTarget;
    const data = await save('post', '/direct/admin/catalog/bulk-transition', { entity, ids: selectedIds, lifecycleStatus, reason: reason.trim() });
    reload(); setSelectedIds([]); toast.success(t('directCatalogAdmin.movedToLifecycle', { count: data.updated, status: lifecycleLabel(lifecycleStatus, t), defaultValue: 'Moved {{count}} record(s) to {{status}}.' }));
  };
  // Archiving is confirmation-gated via the shared ConfirmDialog. The dialog
  // stays open and shows the error if the PATCH fails.
  const confirmArchive = async () => {
    if (!archiveTarget) return;
    await save('patch', `/direct/admin/catalog/${entity}/${archiveTarget.id}/archive`, {});
    reload();
    if (editing === archiveTarget.id) { setEditing(null); setForm(recordForm(entity)); }
    toast.success(t('directCatalogAdmin.recordArchived', { defaultValue: 'Catalog record archived.' }));
  };
  const previewAI = async () => {
    setAiLoading(true);
    try { const data = await save('post', '/direct/admin/catalog/ai/preview', { prompt: aiPrompt }); setAiDraft(data.draft); toast.success(t('directCatalogAdmin.draftReady', { defaultValue: 'Draft ready for review.' })); } catch (error) { toast.error(error.response?.data?.error || t('directCatalogAdmin.aiDraftFailed', { defaultValue: 'AI draft failed.' })); } finally { setAiLoading(false); }
  };
  const applyAI = async () => {
    setAiLoading(true);
    try { const data = await save('post', '/direct/admin/catalog/ai/apply', { draft: aiDraft }); reload(); setAiDraft(null); setAiPrompt(''); toast.success(t('directCatalogAdmin.aiDraftApplied', { defaultValue: 'Confirmed AI draft applied.' })); } catch (error) { toast.error(error.response?.data?.error || t('directCatalogAdmin.couldNotApplyDraft', { defaultValue: 'Could not apply AI draft.' })); } finally { setAiLoading(false); }
  };

  if (loading) return <div className="flex min-h-[360px] items-center justify-center text-fg-orange"><Loader2 className="animate-spin" /></div>;
  return <div className={`min-h-full bg-surf-slate-950 p-4 text-fg-white sm:p-6 ${embedded ? '' : 'rounded-3xl'}`}>
    {!embedded && <div className="mb-5 flex items-center justify-between gap-3"><Link to="/direct/admin" className="inline-flex items-center gap-2 text-sm text-fg-slate hover:text-fg-white"><ChevronLeft size={16} /> {t('directCatalogAdmin.backToDirectAdmin', { defaultValue: 'Back to Direct admin' })}</Link><span className="rounded-full border border-line-emerald-500/65 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-fg-emerald">{t('directCatalogAdmin.adminManagedCatalog', { defaultValue: 'Admin-managed catalog' })}</span></div>}
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4"><div><div className="text-xs font-bold uppercase tracking-[0.22em] text-fg-orange">{t('directCatalogAdmin.oxsteedDirect', { defaultValue: 'OxSteed Direct' })}</div><h1 className="mt-2 text-3xl font-bold">{t('directCatalogAdmin.serviceCatalogTitle', { defaultValue: 'Service catalog' })}</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-fg-slate-muted">{t('directCatalogAdmin.serviceCatalogSubtitle', { defaultValue: 'Manage what customers see, what is available, and what is ready to publish. Changes are shared with the public Direct page.' })}</p>{lastUpdated && <p className="mt-2 text-xs text-fg-slate">{t('directCatalogAdmin.updatedAt', { defaultValue: 'Updated {{time}}', time: lastUpdated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) })}</p>}</div><div className="flex flex-wrap gap-2"><button type="button" onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-full border border-veil/10 px-4 py-2 text-sm font-semibold text-fg-slate-strong hover:bg-veil/10 disabled:opacity-85"><RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> {t('directCatalogAdmin.refresh', { defaultValue: 'Refresh' })}</button><Link to="/admin/direct-service-areas" className="rounded-full border border-veil/10 px-4 py-2 text-sm font-semibold text-fg-slate-strong hover:bg-veil/10">{t('directCatalogAdmin.manageServiceAreas', { defaultValue: 'Manage service areas' })}</Link><Link to="/direct" className="rounded-full border border-veil/10 px-4 py-2 text-sm font-semibold text-fg-slate-strong hover:bg-veil/10">{t('directCatalogAdmin.previewPublicPage', { defaultValue: 'Preview public page' })}</Link></div></header>
    {loadError && <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line-red-500/65 bg-red-500/10 px-4 py-3 text-sm text-fg-red-strong"><span>{loadError.message || t('directCatalogAdmin.couldNotLoadCatalog', { defaultValue: 'Could not load Direct catalog.' })}</span><button type="button" onClick={load} disabled={loading} className="rounded-lg border border-line-red-400/65 px-3 py-1.5 text-xs font-semibold hover:bg-red-500/10 disabled:opacity-85">{t('directCatalogAdmin.retry', { defaultValue: 'Try again' })}</button></div>}
    <section className="mb-6 rounded-2xl border border-line-orange-500/55 bg-orange-500/5 p-4"><div className="flex items-start gap-3"><Bot className="mt-0.5 text-fg-orange" size={20} /><div className="min-w-0 flex-1"><h2 className="font-semibold">{t('directCatalogAdmin.describeChange', { defaultValue: 'Describe a catalog change' })}</h2><p className="mt-1 text-xs leading-5 text-fg-slate-muted">{t('directCatalogAdmin.aiDraftNote', { defaultValue: 'The server-side assistant prepares a draft. Nothing is published until you review and confirm it.' })}</p><div className="mt-3 flex flex-col gap-2 sm:flex-row"><Input value={aiPrompt} onChange={(event) => setAiPrompt(event.target.value)} placeholder={t('directCatalogAdmin.aiPromptPlaceholder', { defaultValue: 'Add ceiling fan installation, quote required, available Monday through Thursday' })} /><button type="button" onClick={previewAI} disabled={aiLoading || !aiPrompt.trim()} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-solid-orange px-4 py-2.5 text-sm font-bold text-on-solid disabled:opacity-85">{aiLoading ? <Loader2 size={16} className="animate-spin" /> : <Bot size={16} />} {t('directCatalogAdmin.draftChange', { defaultValue: 'Draft change' })}</button></div>{aiDraft && <div className="mt-3 rounded-xl border border-veil/10 bg-surf-slate-950/70 p-3 text-sm"><div className="font-semibold text-fg-orange-strong">{aiDraft.summary || t('directCatalogAdmin.draftEntity', { defaultValue: 'Draft {{entity}}', entity: aiDraft.entity })}</div><pre className="mt-2 max-h-52 overflow-auto whitespace-pre-wrap text-xs text-fg-slate">{JSON.stringify(aiDraft.fields, null, 2)}</pre><div className="mt-3 flex gap-2"><button type="button" onClick={applyAI} disabled={aiLoading} className="inline-flex items-center gap-2 rounded-lg bg-solid-emerald px-3 py-2 text-xs font-bold text-on-solid"><Check size={14} /> {t('directCatalogAdmin.confirmAndSave', { defaultValue: 'Confirm and save' })}</button><button type="button" onClick={() => setAiDraft(null)} className="rounded-lg border border-veil/10 px-3 py-2 text-xs text-fg-slate">{t('directCatalogAdmin.discard', { defaultValue: 'Discard' })}</button></div></div>}</div></div></section>
    <section className="mb-6 grid gap-3 rounded-2xl border border-veil/10 bg-surf-slate-900/70 p-4 sm:grid-cols-4" aria-label={t('directCatalogAdmin.reviewSummaryAria', { defaultValue: 'Catalog review summary' })}><div><div className="text-xs font-bold uppercase tracking-wider text-fg-slate-muted">{t('directCatalogAdmin.inventory', { defaultValue: 'Inventory' })}</div><div className="mt-1 text-2xl font-bold text-fg-white">{reviewSummary.total}</div><div className="text-xs text-fg-slate-muted">{t('directCatalogAdmin.inventorySub', { defaultValue: 'categories, services, and tools' })}</div></div><div><div className="text-xs font-bold uppercase tracking-wider text-fg-slate-muted">{t('directCatalogAdmin.needsReview', { defaultValue: 'Needs review' })}</div><div className={`mt-1 text-2xl font-bold ${reviewSummary.needsReview ? 'text-fg-amber' : 'text-fg-emerald'}`}>{reviewSummary.needsReview}</div><div className="text-xs text-fg-slate-muted">{t('directCatalogAdmin.needsReviewSub', { defaultValue: 'records with quality flags' })}</div></div><div><div className="text-xs font-bold uppercase tracking-wider text-fg-slate-muted">{t('directCatalogAdmin.ready', { defaultValue: 'Ready' })}</div><div className="mt-1 text-2xl font-bold text-fg-emerald">{reviewSummary.clean}</div><div className="text-xs text-fg-slate-muted">{t('directCatalogAdmin.readySub', { defaultValue: 'records without flags' })}</div></div><button type="button" onClick={() => setReviewFilter((current) => current === 'needs_review' ? '' : 'needs_review')} className={`self-end rounded-xl border px-3 py-2 text-left text-xs font-bold sm:self-center ${reviewFilter === 'needs_review' ? 'border-line-amber-400 bg-amber-500/15 text-fg-amber-strong' : 'border-veil/10 text-fg-slate hover:bg-veil/5'}`}>{reviewFilter === 'needs_review' ? t('directCatalogAdmin.showAllRecords', { defaultValue: 'Show all records' }) : t('directCatalogAdmin.reviewFlaggedRecords', { defaultValue: 'Review flagged records' })}</button></section>
    <section className="mb-5 flex flex-wrap items-center gap-2 rounded-2xl border border-veil/10 bg-surf-slate-900/70 p-3" aria-label={t('directCatalogAdmin.reviewControlsAria', { defaultValue: 'Catalog review controls' })}><span className="text-xs font-bold uppercase tracking-wider text-fg-slate-muted">{t('directCatalogAdmin.reviewView', { defaultValue: 'Review view' })}</span><select value={reviewFilter} onChange={(event) => setReviewFilter(event.target.value)} className="rounded-lg border border-veil/10 bg-surf-slate-950/70 px-3 py-2 text-xs text-fg-white"><option value="">{t('directCatalogAdmin.allRecords', { defaultValue: 'All records' })}</option><option value="needs_review">{t('directCatalogAdmin.needsReview', { defaultValue: 'Needs review' })}</option></select><button type="button" onClick={() => setSelectedIds(records.map((record) => record.id))} disabled={!records.length} className="rounded-lg border border-veil/10 px-3 py-2 text-xs font-semibold text-fg-slate disabled:opacity-85">{t('directCatalogAdmin.selectVisible', { defaultValue: 'Select visible ({{count}})', count: records.length })}</button>{selectedIds.length > 0 && <button type="button" onClick={() => setSelectedIds([])} className="rounded-lg border border-veil/10 px-3 py-2 text-xs font-semibold text-fg-slate">{t('directCatalogAdmin.clearSelection', { defaultValue: 'Clear selection ({{count}})', count: selectedIds.length })}</button>}</section>
    {reviewFilter === 'needs_review' && <section className="mb-5 rounded-2xl border border-line-amber-500/55 bg-amber-500/5 p-4" aria-label={t('directCatalogAdmin.recordsNeedingReviewAria', { defaultValue: 'Catalog records needing review' })}><h2 className="text-sm font-semibold text-fg-amber-strong">{t('directCatalogAdmin.flagDetails', { defaultValue: 'Flag details' })}</h2><div className="mt-3 grid gap-2 sm:grid-cols-2">{records.slice(0, 12).map((record) => <div key={record.id} className="rounded-xl border border-veil/10 bg-surf-slate-950/50 p-3"><div className="font-semibold text-fg-white">{record.nameI18n?.en || record.slug}</div><div className="mt-1 text-xs text-fg-amber-strong">{record.reviewIssues.map((issue) => issueLabel(issue, t)).join(', ')}</div></div>)}</div>{records.length > 12 && <p className="mt-3 text-xs text-fg-slate-muted">{t('directCatalogAdmin.flagDetailsNote', { defaultValue: 'Showing the first 12 flagged records. Use search and category filters to review the rest.' })}</p>}</section>}
    <div className="grid gap-5 xl:grid-cols-[230px_minmax(0,1fr)_minmax(360px,0.9fr)]">
      <section className="rounded-2xl border border-veil/10 bg-surf-slate-900/70 p-4"><h2 className="text-xs font-bold uppercase tracking-wider text-fg-slate-muted">{t('directCatalog.skillCategories', { defaultValue: 'Skill categories' })}</h2><label className="relative mt-3 block"><Search size={16} className="absolute start-3 top-3.5 text-fg-slate-muted" /><Input value={categoryQuery} onChange={(event) => setCategoryQuery(event.target.value)} placeholder={t('directCatalog.searchCategories', { defaultValue: 'Search categories...' })} className="ps-9" /></label><div className="mt-3 space-y-2">{visibleCategories.map((category) => <button type="button" key={category.id} onClick={() => { setSelectedCategory(category.id); selectEntity('service', category.id); }} className={`flex w-full items-center gap-2 rounded-xl border px-3 py-3 text-left text-sm font-semibold ${currentCategory === category.id ? 'border-line-orange-400 bg-solid-orange text-on-solid' : 'border-veil/10 bg-veil/5 text-fg-slate'}`}><Wrench size={16} />{category.nameI18n?.en || category.slug}</button>)}{!visibleCategories.length && <p className="rounded-xl border border-dashed border-veil/10 p-3 text-xs text-fg-slate-muted">{t('directCatalogAdmin.noCategoriesMatch', { defaultValue: 'No categories match this search.' })}</p>}</div><button type="button" onClick={() => startNew('category')} className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-veil/20 px-3 py-2.5 text-xs font-semibold text-fg-slate hover:border-line-orange-400"><Plus size={14} /> {t('directCatalogAdmin.addCategory', { defaultValue: 'Add category' })}</button></section>
      <section className="min-w-0 rounded-2xl border border-veil/10 bg-surf-slate-900/70 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">{entity === 'category' ? t('directCatalogAdmin.entityCategories', { defaultValue: 'Categories' }) : entity === 'tool' ? t('directCatalogAdmin.entityTools', { defaultValue: 'Tools & equipment' }) : t('directCatalogAdmin.entityServices', { defaultValue: 'Services' })}</h2><p className="mt-1 text-xs text-fg-slate-muted">{t('directCatalogAdmin.recordsCount', { defaultValue: '{{count}} record(s)', count: records.length })}</p></div><div className="flex flex-wrap gap-2"><button type="button" onClick={() => selectEntity('category')} className={`rounded-lg px-3 py-2 text-xs font-semibold ${entity === 'category' ? 'bg-solid-orange text-on-solid' : 'border border-veil/10'}`}>{t('directCatalogAdmin.entityCategories', { defaultValue: 'Categories' })}</button><button type="button" onClick={() => selectEntity('service')} className={`rounded-lg px-3 py-2 text-xs font-semibold ${entity === 'service' ? 'bg-solid-orange text-on-solid' : 'border border-veil/10'}`}>{t('directCatalogAdmin.entityServices', { defaultValue: 'Services' })}</button><button type="button" onClick={() => selectEntity('tool')} className={`rounded-lg px-3 py-2 text-xs font-semibold ${entity === 'tool' ? 'bg-solid-orange text-on-solid' : 'border border-veil/10'}`}>{t('directCatalogAdmin.entityToolsShort', { defaultValue: 'Tools' })}</button><button type="button" onClick={() => startNew('service')} className="rounded-lg bg-orange-500 px-3 py-2 text-xs font-bold">{t('directCatalogAdmin.addService', { defaultValue: '+ Service' })}</button><button type="button" onClick={() => startNew('tool')} className="rounded-lg border border-veil/10 px-3 py-2 text-xs font-semibold">{t('directCatalogAdmin.addTool', { defaultValue: '+ Tool' })}</button></div></div><SuggestDropdown
            id="direct-catalog-search"
            items={catalogSuggestItems}
            value={query}
            onQueryChange={setQuery}
            onSelect={(item) => setQuery(item.title || '')}
            recentsKey="oxsteed_admin_direct_catalog_search_recents"
            placeholder={t('directCatalogAdmin.searchCatalogPlaceholder', { defaultValue: 'Search catalog...' })}
            ariaLabel={t('directCatalogAdmin.searchCatalogPlaceholder', { defaultValue: 'Search catalog...' })}
            className="sd-admin-dark mt-4 block"
          /><div className="mt-3 flex flex-wrap items-center gap-2"><select value={lifecycleFilter} onChange={(event) => setLifecycleFilter(event.target.value)} className="rounded-lg border border-veil/10 bg-surf-slate-950/70 px-3 py-2 text-xs text-fg-white"><option value="">{t('directCatalogAdmin.allLifecyclePhases', { defaultValue: 'All lifecycle phases' })}</option>{['planned', 'coming_soon', 'live', 'paused', 'retired'].map((status) => <option key={status} value={status}>{lifecycleLabel(status, t)}</option>)}</select>{selectedIds.length > 0 && <><button type="button" onClick={() => setTransitionTarget('live')} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold">{t('directCatalogAdmin.moveToLive', { defaultValue: 'Move to Live' })}</button><button type="button" onClick={() => setTransitionTarget('paused')} className="rounded-lg bg-amber-600 px-3 py-2 text-xs font-bold">{t('directCatalogAdmin.pauseSelected', { defaultValue: 'Pause selected' })}</button><button type="button" onClick={() => setTransitionTarget('coming_soon')} className="rounded-lg border border-line-orange-400/75 px-3 py-2 text-xs font-bold text-fg-orange-strong">{t('directCatalogAdmin.moveToComingSoon', { defaultValue: 'Move to Coming Soon' })}</button></>}</div><div className="mt-4 space-y-2">{records.map((record) => <div key={record.id} className={`flex w-full items-start gap-3 rounded-xl border p-3 ${editing === record.id ? 'border-line-orange-400 bg-orange-500/10' : 'border-veil/10 bg-surf-slate-950/50'}`}><input type="checkbox" checked={selectedIds.includes(record.id)} onChange={() => toggleSelected(record.id)} className="mt-1 accent-orange-500" aria-label={t('directCatalogAdmin.selectRecord', { defaultValue: 'Select {{name}}', name: record.nameI18n?.en || record.slug })} /><button type="button" onClick={() => edit(entity, record)} className="flex min-w-0 flex-1 items-start justify-between gap-3 text-left"><span><span className="block font-semibold text-fg-white">{record.nameI18n?.en || record.slug}</span><span className="mt-1 block text-xs text-fg-slate-muted">{entity === 'service' ? (record.priceCents == null ? t('directCatalog.quoteRequired', { defaultValue: 'Quote required' }) : `$${(record.priceCents / 100).toFixed(2)}`) : record.descriptionI18n?.en || t('directCatalogAdmin.noDescription', { defaultValue: 'No description' })}</span></span><span className={`rounded-full px-2 py-1 text-[10px] font-bold ${record.lifecycleStatus === 'live' ? 'bg-emerald-500/15 text-fg-emerald' : record.lifecycleStatus === 'paused' ? 'bg-amber-500/15 text-fg-amber-strong' : record.lifecycleStatus === 'coming_soon' ? 'bg-orange-500/15 text-fg-orange-strong' : 'bg-surf-slate-800 text-fg-slate-muted'}`}>{lifecycleLabel(record.lifecycleStatus, t)}</span></button></div>)}{!records.length && <div className="rounded-xl border border-dashed border-veil/10 p-8 text-center text-sm text-fg-slate-muted">{t('directCatalogAdmin.noRecordsMatch', { defaultValue: 'No records match this view.' })}</div>}</div></section>
      <form onSubmit={saveRecord} className="rounded-2xl border border-veil/10 bg-surf-slate-900/70 p-4"><div className="flex items-center justify-between gap-3"><div><h2 className="font-semibold">{editing ? t('directCatalogAdmin.editWord', { defaultValue: 'Edit' }) : t('directCatalogAdmin.newWord', { defaultValue: 'New' })} {entity === 'category' ? t('directCatalogAdmin.entityCategory', { defaultValue: 'category' }) : entity === 'tool' ? t('directCatalogAdmin.entityTool', { defaultValue: 'tool' }) : t('directCatalogAdmin.entityService', { defaultValue: 'service' })}</h2><p className="mt-1 text-xs text-fg-slate-muted">{t('directCatalogAdmin.formNote', { defaultValue: 'Drafts may be incomplete; all five locale fields are required before a customer-visible phase.' })}</p></div>{editing && <button type="button" onClick={() => { setEditing(null); setForm(recordForm(entity)); }} className="text-xs text-fg-slate-muted">{t('directCatalogAdmin.cancel', { defaultValue: 'Cancel' })}</button>}</div><div className="mt-4 space-y-4"><Field label={t('directCatalogAdmin.slugLabel', { defaultValue: 'Slug' })}><Input value={form.slug} onChange={(event) => update('slug', event.target.value)} placeholder={t('directCatalogAdmin.slugPlaceholder', { defaultValue: 'ceiling-fan-installation' })} required /></Field>{entity === 'service' && <Field label={t('directCatalogAdmin.categoryLabel', { defaultValue: 'Category' })}><select value={form.categoryId || currentCategory} onChange={(event) => update('categoryId', event.target.value)} className="w-full rounded-xl border border-veil/10 bg-surf-slate-950/70 px-3 py-2.5 text-sm text-fg-white" required><option value="">{t('directCatalogAdmin.chooseCategory', { defaultValue: 'Choose category' })}</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.nameI18n?.en || category.slug}</option>)}</select></Field>}{entity === 'tool' && <Field label={t('directCatalogAdmin.skillCategoryLabel', { defaultValue: 'Skill category' })}><select value={form.categorySlug || ''} onChange={(event) => update('categorySlug', event.target.value)} className="w-full rounded-xl border border-veil/10 bg-surf-slate-950/70 px-3 py-2.5 text-sm text-fg-white"><option value="">{t('directCatalogAdmin.unassigned', { defaultValue: 'Unassigned' })}</option>{categories.map((category) => <option key={category.slug} value={category.slug}>{category.nameI18n?.en || category.slug}</option>)}</select></Field>}<Field label={t('directCatalogAdmin.namesByLanguage', { defaultValue: 'Names by language' })}><Translations id="catalog-names" value={form.nameI18n} onChange={(value) => update('nameI18n', value)} /></Field>{entity !== 'category' && <Field label={t('directCatalogAdmin.descriptionsByLanguage', { defaultValue: 'Descriptions by language' })}><Translations id="catalog-descriptions" value={form.descriptionI18n} onChange={(value) => update('descriptionI18n', value)} multiline /></Field>}{entity === 'service' && <div className="grid gap-3 sm:grid-cols-2"><Field label={t('directCatalogAdmin.priceCentsLabel', { defaultValue: 'Price (cents)' })}><Input type="number" min="0" value={form.priceCents} onChange={(event) => update('priceCents', event.target.value)} placeholder={t('directCatalogAdmin.leaveBlankForQuote', { defaultValue: 'Leave blank for quote' })} /></Field><Field label={t('directCatalogAdmin.typicalWorkdaysLabel', { defaultValue: 'Typical workdays (marketing)' })}><Input value={(form.availabilityDays || []).join(', ')} onChange={(event) => update('availabilityDays', event.target.value.split(',').map((day) => day.trim()).filter(Boolean))} placeholder={t('directCatalogAdmin.daysPlaceholder', { defaultValue: 'Monday, Thursday' })} /></Field></div>}{entity === 'tool' && <Field label={t('directCatalogAdmin.daysAvailableLabel', { defaultValue: 'Days available' })}><Input value={(form.availabilityDays || []).join(', ')} onChange={(event) => update('availabilityDays', event.target.value.split(',').map((day) => day.trim()).filter(Boolean))} placeholder={t('directCatalogAdmin.daysPlaceholder', { defaultValue: 'Monday, Thursday' })} /></Field>}{entity !== 'service' && <Field label={t('directCatalogAdmin.iconLabel', { defaultValue: 'Icon' })}><select value={form.iconKey} onChange={(event) => update('iconKey', event.target.value)} className="w-full rounded-xl border border-veil/10 bg-surf-slate-950/70 px-3 py-2.5 text-sm text-fg-white">{(catalog.icons || ['wrench']).map((icon) => <option key={icon} value={icon}>{icon}</option>)}</select></Field>}<Field label={t('directCatalogAdmin.lifecyclePhase', { defaultValue: 'Lifecycle phase' })}><select value={form.lifecycleStatus || 'planned'} onChange={(event) => update('lifecycleStatus', event.target.value)} className="w-full rounded-xl border border-veil/10 bg-surf-slate-950/70 px-3 py-2.5 text-sm text-fg-white">{['planned', 'coming_soon', 'live', 'paused', 'retired'].map((status) => <option key={status} value={status}>{lifecycleLabel(status, t)}</option>)}</select></Field>{entity !== 'category' && <div className="grid gap-3 sm:grid-cols-2"><Field label={t('directCatalogAdmin.serviceAreaLabel', { defaultValue: 'Service area' })}><Input value={form.serviceArea || ''} onChange={(event) => update('serviceArea', event.target.value)} placeholder={t('directCatalogAdmin.serviceAreaPlaceholder', { defaultValue: 'Springfield and nearby areas' })} /></Field><Field label={t('directCatalogAdmin.pausedReasonLabel', { defaultValue: 'Paused reason' })}><Input value={form.pausedReason || ''} onChange={(event) => update('pausedReason', event.target.value)} placeholder={t('directCatalogAdmin.pausedReasonPlaceholder', { defaultValue: 'Optional internal reason' })} /></Field></div>}<Field label={t('directCatalogAdmin.displayOrderLabel', { defaultValue: 'Display order' })}><Input type="number" min="0" value={form.sortOrder ?? 0} onChange={(event) => update('sortOrder', Number(event.target.value) || 0)} /></Field>{entity === 'service' && (
                <div className="rounded-2xl border border-veil/10 bg-surf-slate-950/50 p-3 space-y-3">
                  <div className="text-xs font-bold uppercase tracking-wider text-fg-slate-muted">{t('directCatalogAdmin.assigneePoolTitle', { defaultValue: 'Who can do this job?' })}</div>
                  <p className="text-[11px] leading-4 text-fg-slate-muted">{t('directCatalogAdmin.assigneePoolHelp', { defaultValue: 'Book only appears when a pool member is free in an open calendar window.' })}</p>
                  <div className="flex flex-wrap gap-2">
                    {['helper', 'helper_pro', 'broker', 'admin', 'super_admin'].map((role) => {
                      const checked = (form.assigneePool?.roles || []).includes(role);
                      return (
                        <label key={role} className="inline-flex items-center gap-1.5 rounded-full border border-veil/10 px-2.5 py-1 text-[11px] text-fg-slate">
                          <input
                            type="checkbox"
                            className="accent-orange-500"
                            checked={checked}
                            onChange={(event) => {
                              const roles = new Set(form.assigneePool?.roles || []);
                              if (event.target.checked) roles.add(role); else roles.delete(role);
                              update('assigneePool', { ...(form.assigneePool || { userIds: [] }), roles: [...roles] });
                            }}
                          />
                          {role}
                        </label>
                      );
                    })}
                  </div>
                  <Field label={t('directCatalogAdmin.assigneePeople', { defaultValue: 'Named people' })}>
                    <select
                      multiple
                      value={form.assigneePool?.userIds || []}
                      onChange={(event) => {
                        const userIds = Array.from(event.target.selectedOptions).map((option) => option.value);
                        update('assigneePool', { ...(form.assigneePool || { roles: [] }), userIds });
                      }}
                      className="min-h-[96px] w-full rounded-xl border border-veil/10 bg-surf-slate-950/70 px-3 py-2.5 text-sm text-fg-white"
                    >
                      {dispatchAssignees.map((member) => (
                        <option key={member.id} value={member.id}>{member.name} ({member.role})</option>
                      ))}
                    </select>
                  </Field>
                  <p className="text-[11px] text-fg-slate-muted">
                    {t('directCatalogAdmin.poolSizeHint', {
                      count: (form.assigneePool?.userIds || []).length + (form.assigneePool?.roles || []).length,
                      defaultValue: 'Pool selectors: {{count}} (roles expand to roster members holding that role).',
                    })}
                    {' · '}
                    <Link to="/direct/admin" className="text-fg-orange-strong hover:underline">{t('directCatalogAdmin.manageCalendar', { defaultValue: 'Manage bookable slots' })}</Link>
                  </p>
                  {form.isBookable && !(form.assigneePool?.roles || []).length && !(form.assigneePool?.userIds || []).length && (
                    <p className="text-[11px] font-semibold text-fg-amber-strong">{t('directCatalogAdmin.bookableWithoutPoolWarn', { defaultValue: 'Bookable is on but the assignee pool is empty — customers will only see Request.' })}</p>
                  )}
                </div>
              )}
              <div className="flex flex-wrap gap-4">{entity !== 'category' && <><label className="flex items-center gap-2 text-xs text-fg-slate"><input type="checkbox" checked={!!form.isOperationallyAvailable} onChange={(event) => update('isOperationallyAvailable', event.target.checked)} className="accent-orange-500" /> {t('directCatalogAdmin.operationallyDeliverable', { defaultValue: 'Operationally deliverable' })}</label><label className="flex items-center gap-2 text-xs text-fg-slate" title={t('directCatalogAdmin.bookableHelper', { defaultValue: 'Customers can pick a calendar slot on Direct when someone in this service’s pool is free.' })}><input type="checkbox" checked={!!form.isBookable} onChange={(event) => update('isBookable', event.target.checked)} className="accent-orange-500" /> {t('directCatalogAdmin.instantBookable', { defaultValue: 'Instant bookable' })}</label><label className="flex items-center gap-2 text-xs text-fg-slate"><input type="checkbox" checked={!!form.isFeatured} onChange={(event) => update('isFeatured', event.target.checked)} className="accent-orange-500" /> {t('directCatalogAdmin.featured', { defaultValue: 'Featured' })}</label></>}</div><div className="flex gap-2"><button type="submit" disabled={saving} className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 py-3 text-sm font-bold disabled:opacity-85">{saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} {t('directCatalogAdmin.save', { defaultValue: 'Save' })}</button>{editing && <button type="button" onClick={() => setArchiveTarget(form)} className="inline-flex items-center gap-2 rounded-xl border border-line-red-500/65 px-3 py-3 text-xs font-bold text-fg-red"><Archive size={15} /> {t('directCatalogAdmin.retire', { defaultValue: 'Retire' })}</button>}</div></div></form>
    </div>
    {transitionTarget && <ConfirmDialog
      open
      requireReason
      title={t('directCatalogAdmin.transitionReasonPrompt', { count: selectedIds.length, status: lifecycleLabel(transitionTarget, t), defaultValue: 'Reason for moving {{count}} catalog record(s) to {{status}}:' })}
      onConfirm={confirmBulkTransition}
      onClose={() => setTransitionTarget(null)}
    />}
    {archiveTarget && <ConfirmDialog
      open
      danger
      title={t('directCatalogAdmin.archiveConfirm', { name: archiveTarget.nameI18n?.en || archiveTarget.slug, defaultValue: 'Archive {{name}}?' })}
      onConfirm={confirmArchive}
      onClose={() => setArchiveTarget(null)}
    />}
  </div>;
}
