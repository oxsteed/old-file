// client/src/pages/TemplatePicker.jsx
// Template picker for Helper & Business Dashboards
// Browse templates, preview, activate. All templates are free
// (Emile, 2026-12-11): no purchase, trial, or entitlement gating.

import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../api/axios';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import { TEMPLATE_REGISTRY, ProfileTemplateRenderer } from '../components/profileTemplates/index';
import { getTemplateWorkflowSystem } from '../components/profileTemplates/templateWorkflowSystems.js';

// ── Icons ──────────────────────────────────────────────────────────────────
const Ico = ({ children, size = 18, cls = 'text-fg-gray-muted' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"
    className={`flex-shrink-0 ${cls}`}>{children}</svg>
);
const IcoCheck    = p => <Ico {...p}><polyline points="20 6 9 17 4 12"/></Ico>;
const IcoEye      = p => <Ico {...p}><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></Ico>;
const IcoX        = p => <Ico {...p}><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></Ico>;
const IcoZap      = p => <Ico {...p}><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></Ico>;
const IcoPalette  = p => <Ico {...p}><circle cx="12" cy="12" r="10"/><path d="M8 12h.01M12 8h.01M16 12h.01M12 16h.01"/></Ico>;
const IcoArrow    = p => <Ico {...p}><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></Ico>;
const IcoRefresh  = p => <Ico {...p}><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15"/></Ico>;

// ── Category labels & colors ────────────────────────────────────────────────
const CATEGORY_META = {
  general:  { label: 'All',              color: 'bg-surf-gray-700/50 text-fg-gray' },
  home:     { label: 'Home & Property',  color: 'bg-amber-500/20 text-fg-amber-muted' },
  property: { label: 'Property Management', color: 'bg-orange-500/20 text-fg-orange-muted' },
  creative: { label: 'Creative & Media', color: 'bg-purple-500/20 text-fg-purple-muted' },
  health:   { label: 'Health & Wellness',color: 'bg-emerald-500/20 text-fg-emerald-muted' },
  care:     { label: 'Care & Education', color: 'bg-pink-500/20 text-fg-pink-muted' },
  events:   { label: 'Events & Food',    color: 'bg-orange-500/20 text-fg-orange-muted' },
  beauty:   { label: 'Beauty & Style',   color: 'bg-rose-500/20 text-fg-rose-muted' },
  tech:     { label: 'Tech & Business',  color: 'bg-blue-500/20 text-fg-blue-muted' },
  trades:   { label: 'Skilled Trades',   color: 'bg-yellow-500/20 text-fg-yellow-muted' },
  food:     { label: 'Food & Hospitality', color: 'bg-amber-500/20 text-fg-amber-muted' },
  professional: { label: 'Professional Services', color: 'bg-slate-500/20 text-fg-slate' },
  education: { label: 'Education',       color: 'bg-indigo-500/20 text-fg-indigo-muted' },
  automotive: { label: 'Automotive',     color: 'bg-red-500/20 text-fg-red-muted' },
};

// Template thumbnail – a mini color-coded preview card
const TEMPLATE_ACCENT = {
  default:              'from-surf-gray-700 to-surf-gray-800',
  property_manager:     'from-surf-orange-700 to-surf-slate-950',
  trades_pro:           'from-surf-blue-800 to-surf-slate-900',
  handyman:             'from-amber-600 to-surf-orange-700',
  home_garden:          'from-surf-green-700 to-surf-emerald-900',
  cleaning_service:     'from-cyan-600 to-surf-teal-800',
  pest_control:         'from-surf-red-700 to-surf-zinc-900',
  moving_hauling:       'from-surf-blue-900 to-surf-yellow-700',
  interior_design:      'from-surf-yellow-700 to-surf-amber-900',
  creative_studio:      'from-surf-gray-900 to-surf-orange-700',
  graphic_design:       'from-gray-100 to-gray-300',
  music_audio:          'from-surf-purple-900 to-surf-fuchsia-800',
  writing_copy:         'from-amber-100 to-stone-300',
  fitness_pro:          'from-surf-red-900 to-surf-black',
  wellness_therapy:     'from-purple-200 to-lavender-300',
  nutrition_diet:       'from-green-200 to-lime-300',
  mental_health:        'from-blue-200 to-sky-300',
  care_trust:           'from-pink-200 to-rose-300',
  pet_services:         'from-orange-400 to-amber-600',
  tutoring_education:   'from-surf-blue-700 to-navy-900',
  child_development:    'from-yellow-400 to-pink-500',
  events_entertainment: 'from-surf-purple-800 to-surf-yellow-700',
  catering_food:        'from-surf-amber-700 to-surf-orange-900',
  wedding_services:     'from-rose-200 to-pink-400',
  beauty_style:         'from-pink-400 to-rose-600',
  barbershop:           'from-surf-gray-900 to-surf-yellow-700',
  spa_skincare:         'from-green-200 to-teal-400',
  tech_it:              'from-surf-black to-surf-green-900',
  web_app_dev:          'from-surf-indigo-900 to-surf-blue-700',
  consulting_coaching:  'from-surf-blue-900 to-surf-yellow-800',
  legal_admin:          'from-surf-gray-900 to-surf-yellow-900',
  electrician:          'from-surf-yellow-700 to-surf-zinc-950',
  photographer:         'from-surf-slate-950 to-surf-fuchsia-800',
  massage_therapist:    'from-teal-200 to-emerald-500',
  auto_mechanic:        'from-surf-red-900 to-surf-zinc-900',
  dog_walker:           'from-lime-500 to-surf-emerald-800',
  private_chef:         'from-surf-stone-900 to-surf-amber-700',
  hair_stylist:         'from-surf-rose-700 to-pink-500',
  accountant:           'from-surf-slate-900 to-surf-blue-800',
  math_tutor:           'from-surf-indigo-700 to-surf-cyan-700',
  party_entertainer:    'from-surf-fuchsia-800 to-orange-600',
  car_dealership:       'from-surf-red-800 to-surf-zinc-900',
};

// ── Sample data for live preview (no auth needed) ──────────────────────────
const PREVIEW_SAMPLE_DATA = {
  helper: {
    id: 'preview',
    businessName: 'Preview Services',
    ownerName: 'Alex Morgan',
    tagline: 'Quality work you can count on.',
    bio: 'This is a sample profile so you can see exactly how this template looks before activating it. Your real name, bio, photos, and services will appear here once you activate.',
    avatar: '',
    coverImage: '',
    rating: 4.9,
    reviewCount: 127,
    jobsCompleted: 340,
    memberSince: '2022-01-15',
    verified: true,
    responseTime: '< 1 hour',
    responseRate: 98,
    badges: [
      { id: 'b1', label: 'Top Rated', icon: 'star', variant: 'top_rated' },
      { id: 'b2', label: 'Licensed', icon: 'shield', variant: 'verified' },
    ],
    categories: ['General'],
    city: 'Chicago',
    state: 'IL',
    allowGuestContact: true,
  },
  services: [
    { id: 's1', name: 'Standard Service', description: 'Example service to show how cards render in this template.', price: 85, priceUnit: 'hour', popular: true, category: 'General' },
    { id: 's2', name: 'Premium Package', description: 'Second service row to show grid layout and spacing.', price: 220, priceUnit: 'flat', category: 'General' },
  ],
  gallery: [
    { id: 'g1', url: 'https://images.unsplash.com/photo-1504148455328-c376907d081c?auto=format&fit=crop&w=600&q=60', alt: 'Sample work' },
    { id: 'g2', url: 'https://images.unsplash.com/photo-1454165804606-c3d57bc86b40?auto=format&fit=crop&w=600&q=60', alt: 'Sample project' },
  ],
  reviews: [
    { id: 'r1', authorName: 'Jamie K.', rating: 5, content: 'Excellent work and communication. Would hire again without hesitation.' },
    { id: 'r2', authorName: 'Riley P.', rating: 5, content: 'Professional from start to finish. Highly recommend.' },
  ],
  faqs: [
    { id: 'f1', question: 'Do you offer free estimates?', answer: 'Yes. Estimates are complimentary within our normal service area.' },
    { id: 'f2', question: 'What areas do you serve?', answer: 'Metro area and nearby suburbs, typically within 25 miles.' },
  ],
  bizId: null,
  phone: '(555) 010-0199',
  website: 'https://example.com',
};

// ── Modal: Preview ──────────────────────────────────────────────────────────
const PreviewModal = ({ template, slug, isActive, onClose, onActivate, activating }) => {
  const { t } = useTranslation();
  if (!template) return null;

  const workflowSystem = getTemplateWorkflowSystem(slug, template.category);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="preview-modal-title"
    >
      <div
        className="relative flex flex-col md:flex-row w-full h-full max-w-5xl max-h-[92vh] bg-surf-gray-950 rounded-2xl overflow-hidden shadow-2xl border border-line-gray-700/70"
        onClick={e => e.stopPropagation()}
      >
        {/* ── Left: live template render ── */}
        <div className="flex-1 overflow-y-auto bg-white min-h-0">
          {/* Sample-data notice banner */}
          <div className="sticky top-0 z-10 flex items-center justify-center gap-2 px-4 py-2 bg-solid-indigo text-on-solid text-xs font-medium">
            <IcoEye size={13} cls="text-fg-white" />
            {t('templatePicker.previewSampleNotice', { defaultValue: 'Preview using sample data, your real content will appear once activated' })}
          </div>
          <ProfileTemplateRenderer slug={slug} profileData={PREVIEW_SAMPLE_DATA} />
        </div>

        {/* ── Right: info + action panel ── */}
        <div className="w-full md:w-72 flex-shrink-0 flex flex-col bg-surf-gray-900 border-t md:border-t-0 md:border-l border-line-gray-700/80 p-5 overflow-y-auto">
          {/* Close button */}
          <div className="flex items-start justify-between mb-4">
            <div>
              <h2 id="preview-modal-title" className="text-lg font-bold text-fg-white leading-tight">{template.name}</h2>
              <span className={`inline-block mt-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${CATEGORY_META[template.category]?.color || 'bg-surf-gray-700 text-fg-gray'}`}>
                {CATEGORY_META[template.category]?.label}
              </span>
            </div>
            <button
              onClick={onClose}
              aria-label={t('templatePicker.closePreview')}
              className="p-1.5 rounded-full bg-surf-gray-800 hover:bg-surf-gray-700 transition flex-shrink-0 ml-2" data-track="ui.e21e6e6828.1"
            >
              <IcoX size={14} cls="text-fg-white" />
            </button>
          </div>

          {/* Active badge */}
          {isActive && (
            <div className="mb-4 px-3 py-2 rounded-lg bg-emerald-500/15 border border-line-emerald-500/65">
              <p className="text-fg-emerald-muted text-xs font-semibold flex items-center gap-1.5">
                <IcoCheck size={12} cls="text-fg-emerald-muted" />
                {t('templatePicker.currentlyActive')}
              </p>
            </div>
          )}

          <p className="text-fg-emerald-muted font-semibold text-sm mb-4">{t('templatePicker.freeForever')}</p>

          <div className="rounded-xl border border-line-gray-700/80 bg-surf-gray-950/70 p-4 mb-4">
            <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-gray-muted mb-2">
              Internal workflow unlocked
            </div>
            <p className="text-sm font-semibold text-fg-white">{workflowSystem.operatingModel}</p>
            <p className="text-xs text-fg-gray-muted mt-2 leading-6">{workflowSystem.headline}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {(workflowSystem.unlockedSystems || []).slice(0, 4).map((item) => (
                <span
                  key={`${item.tab}-${item.label}`}
                  className="rounded-full border border-line-gray-700 bg-surf-gray-900 px-2.5 py-1 text-[11px] font-medium text-fg-gray"
                >
                  {item.label}
                </span>
              ))}
            </div>
          </div>

          {/* Actions */}
          <div className="flex flex-col gap-2 mt-auto pt-4">
            {isActive ? (
              <button
                disabled
                className="w-full py-2.5 rounded-xl bg-emerald-500/20 text-fg-emerald-muted font-semibold text-sm flex items-center justify-center gap-2 cursor-default" data-track="ui.e21e6e6828.2"
              >
                <IcoCheck size={15} cls="text-fg-emerald-muted" />
                {t('templatePicker.currentlyActive')}
              </button>
            ) : (
              <button
                onClick={() => onActivate(slug)}
                disabled={activating}
                className="w-full py-2.5 rounded-xl bg-solid-blue hover:bg-solid-blue-hover text-on-solid font-semibold text-sm transition disabled:opacity-85 flex items-center justify-center gap-2" data-track="ui.e21e6e6828.3"
              >
                {activating ? <IcoRefresh size={15} cls="text-fg-white animate-spin" /> : <IcoZap size={15} cls="text-fg-white" />}
                {activating ? t('templatePicker.activating') : t('templatePicker.activateNow')}
              </button>
            )}
            <button
              onClick={onClose}
              className="w-full px-4 py-2.5 rounded-xl bg-surf-gray-800 hover:bg-surf-gray-700 text-fg-gray text-sm transition" data-track="ui.e21e6e6828.5"
            >
              {t('common.close')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

// ── Template Card ───────────────────────────────────────────────────────────
const TemplateCard = ({ slug, template, isActive, onPreview, onActivate, activating }) => {
  const { t } = useTranslation();
  const accent = TEMPLATE_ACCENT[slug] || 'from-surf-gray-700 to-surf-gray-900';

  return (
    <div
      className={`relative flex flex-col rounded-2xl overflow-hidden border transition-all duration-200 group
        ${isActive
          ? 'border-line-emerald-500/85 shadow-lg shadow-emerald-900/30'
          : 'border-line-gray-700/80 hover:border-gray-500/60 hover:shadow-lg hover:shadow-black/30'
        }
        bg-surf-gray-900/60`}
    >
      {/* Thumbnail */}
      <div className={`relative h-28 bg-gradient-to-br ${accent} flex items-center justify-center`}>
        <IcoPalette size={32} cls="text-fg-white/70" />

        {/* Badges */}
        <div className="absolute top-2 left-2 flex gap-1.5">
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-solid-emerald text-on-solid">
            {t('templatePicker.free')}
          </span>
          {isActive && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-solid-blue text-on-solid">
              {t('templatePicker.active')}
            </span>
          )}
        </div>
      </div>

      {/* Info */}
      <div className="p-4 flex flex-col gap-3 flex-1">
        <div>
          <h3 className="text-fg-white font-semibold text-sm leading-tight">{template.name}</h3>
          <span className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-medium ${CATEGORY_META[template.category]?.color}`}>
            {CATEGORY_META[template.category]?.label}
          </span>
        </div>

        <div className="text-xs">
          <span className="text-fg-emerald-muted flex items-center gap-1">
            <IcoCheck size={11} cls="text-fg-emerald-muted" />
            {t('templatePicker.freeForever')}
          </span>
        </div>

        {/* Actions */}
        <div className="flex gap-2 mt-auto">
          <button
            onClick={() => onPreview(slug)}
            aria-label={t('templatePicker.previewAriaLabel', { name: template.name })}
            className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg bg-surf-gray-800 hover:bg-surf-gray-700 text-fg-gray text-xs font-medium transition" data-track="ui.e21e6e6828.6"
          >
            <IcoEye size={13} cls="text-fg-gray-muted" />
            {t('templatePicker.preview')}
          </button>
          {isActive ? (
            <button
              disabled
              className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg bg-emerald-500/15 text-fg-emerald-muted text-xs font-semibold cursor-default" data-track="ui.e21e6e6828.7"
            >
              <IcoCheck size={13} cls="text-fg-emerald-muted" />
              {t('templatePicker.active')}
            </button>
          ) : (
            <button
              onClick={() => onActivate(slug)}
              disabled={activating === slug}
              aria-label={t('templatePicker.activateAriaLabel', { name: template.name })}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg bg-solid-blue hover:bg-solid-blue-hover text-on-solid text-xs font-semibold transition disabled:opacity-85" data-track="ui.e21e6e6828.8"
            >
              {activating === slug
                ? <IcoRefresh size={13} cls="text-fg-white animate-spin" />
                : <IcoZap size={13} cls="text-fg-white" />
              }
              {activating === slug ? t('templatePicker.activating') : t('templatePicker.activate')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

// ── Main page ───────────────────────────────────────────────────────────────
export default function TemplatePicker() {
  const { t } = useTranslation();

  // Determine profile type from URL query param; default to helper.
  // When ?bizId= is also present, the picker scopes activation to that
  // specific business so multi-business owners can keep each business on
  // a different template.
  const [searchParams] = useSearchParams();
  const profileType = searchParams.get('type') === 'business' ? 'business' : 'helper';
  const bizIdParam = searchParams.get('bizId') || null;

  const [templates, setTemplates]         = useState([]);
  const [activeSlug, setActiveSlug]       = useState('default');
  const [loading, setLoading]             = useState(true);
  const [activating, setActivating]       = useState(null); // slug being activated

  const [filterCat, setFilterCat]         = useState('all');
  const [search, setSearch]               = useState('');
  const [previewSlug, setPreviewSlug]     = useState(null);

  // ── Load data ──────────────────────────────────────────────────────────────
  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [tRes, activeRes] = await Promise.all([
        api.get('/templates'),
        api.get(`/templates/active?type=${profileType}${bizIdParam ? `&bizId=${encodeURIComponent(bizIdParam)}` : ''}`),
      ]);

      // Server rows only confirm which templates are active; every
      // template is free and selectable.
      const serverSlugs = new Set((tRes.data?.data || []).map(row => row.slug));
      const all = Object.entries(TEMPLATE_REGISTRY)
        .filter(([slug]) => serverSlugs.size === 0 || serverSlugs.has(slug))
        .map(([slug, meta]) => ({ slug, ...meta }));
      setTemplates(all);

      setActiveSlug(activeRes.data?.data?.active_template || 'default');
    } catch (err) {
      toast.error(t('templatePicker.loadError'));
    } finally {
      setLoading(false);
    }
  }, [profileType, bizIdParam, t]);

  useEffect(() => { loadData(); }, [loadData]);

  // ── Activate ───────────────────────────────────────────────────────────────
  const handleActivate = async (slug) => {
    setActivating(slug);
    try {
      await api.post('/templates/activate', {
        slug,
        type: profileType,
        ...(bizIdParam ? { bizId: bizIdParam } : {}),
      });
      setActiveSlug(slug);
      setPreviewSlug(null);
      toast.success(t('templatePicker.activatedSuccess', { name: TEMPLATE_REGISTRY[slug]?.name || slug }));
    } catch (err) {
      const msg = err.response?.data?.error || t('templatePicker.activateError');
      toast.error(msg);
    } finally {
      setActivating(null);
    }
  };

  // ── Filter ─────────────────────────────────────────────────────────────────
  const filtered = templates.filter(tpl => {
    if (filterCat !== 'all' && tpl.category !== filterCat) return false;
    if (search && !tpl.name.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  const previewTemplate = previewSlug ? { ...TEMPLATE_REGISTRY[previewSlug], slug: previewSlug } : null;

  // ── Back link ──────────────────────────────────────────────────────────────
  const backHref = profileType === 'business' ? '/business-hub' : '/helper-dashboard';
  const backLabel = profileType === 'business' ? t('templatePicker.backToBizHub') : t('templatePicker.backToHelperDash');

  return (
    <PageShell>
      <PageMeta title={t('templatePicker.pageTitle')} description={t('templatePicker.pageDescription')} />

      <div className="min-h-screen bg-[var(--app-bg)] py-8 px-4">
        <div className="max-w-6xl mx-auto">

          {/* Header */}
          <div className="mb-8">
            <Link
              to={backHref}
              className="inline-flex items-center gap-1.5 text-fg-gray-muted hover:text-fg-white text-sm mb-4 transition"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><polyline points="15 18 9 12 15 6"/></svg>
              {backLabel}
            </Link>
            <h1 className="text-3xl font-bold text-fg-white mb-2">{t('templatePicker.heading')}</h1>
            <p className="text-fg-gray-muted text-sm max-w-xl">{t('templatePicker.subheading')}</p>
          </div>

          {/* Active template banner */}
          {!loading && (
            <div className="flex items-center gap-3 mb-6 p-4 bg-blue-500/10 border border-line-blue-500/65 rounded-xl">
              <IcoZap size={18} cls="text-fg-blue-muted flex-shrink-0" />
              <div>
                <span className="text-fg-white text-sm font-semibold">{t('templatePicker.currentTemplate')}: </span>
                <span className="text-fg-blue text-sm font-bold">
                  {TEMPLATE_REGISTRY[activeSlug]?.name || 'Default'}
                </span>
              </div>
              {activeSlug !== 'default' && (
                <button
                  onClick={() => handleActivate('default')}
                  disabled={activating === 'default'}
                  className="ml-auto text-xs text-fg-gray-muted hover:text-fg-white flex items-center gap-1 transition" data-track="ui.e21e6e6828.10"
                >
                  <IcoRefresh size={13} cls="text-fg-gray-muted" />
                  {t('templatePicker.revertDefault')}
                </button>
              )}
            </div>
          )}

          {/* Filters */}
          <div className="flex flex-wrap items-center gap-3 mb-6">
            {/* Search */}
            <div className="relative flex-1 min-w-[180px]">
              <svg className="absolute left-3 top-1/2 -translate-y-1/2 text-fg-gray-muted" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder={t('templatePicker.searchPlaceholder')}
                aria-label={t('templatePicker.searchAriaLabel')}
                className="w-full pl-9 pr-4 py-2 bg-surf-gray-800 border border-line-gray-700/80 rounded-lg text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-blue-500/85 focus:ring-1 focus:ring-line-blue-500/65"
              />
            </div>

            {/* Category filter */}
            <select
              value={filterCat}
              onChange={e => setFilterCat(e.target.value)}
              aria-label={t('templatePicker.filterCategoryLabel')}
              className="px-3 py-2 bg-surf-gray-800 border border-line-gray-700/80 rounded-lg text-sm text-fg-white focus:outline-none focus:border-line-blue-500/85"
            >
              <option value="all">{t('templatePicker.allCategories')}</option>
              {Object.entries(CATEGORY_META).filter(([k]) => k !== 'general').map(([key, meta]) => (
                <option key={key} value={key}>{meta.label}</option>
              ))}
            </select>

            <span className="text-fg-gray-muted text-xs ml-auto">
              {t('templatePicker.showingCount', { shown: filtered.length, total: templates.length })}
            </span>
          </div>

          {/* Grid */}
          {loading ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
              {Array.from({ length: 10 }).map((_, i) => (
                <div key={i} className="rounded-2xl bg-surf-gray-800/50 h-52 animate-pulse" />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="text-center py-20">
              <IcoPalette size={40} cls="text-fg-gray mx-auto mb-3" />
              <p className="text-fg-gray-muted text-sm">{t('templatePicker.noResults')}</p>
              <button onClick={() => { setSearch(''); setFilterCat('all'); }}
                className="mt-3 text-fg-blue-muted text-sm hover:underline" data-track="ui.e21e6e6828.12">
                {t('templatePicker.clearFilters')}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
              {filtered.map(tpl => (
                <TemplateCard
                  key={tpl.slug}
                  slug={tpl.slug}
                  template={tpl}
                  isActive={activeSlug === tpl.slug}
                  onPreview={setPreviewSlug}
                  onActivate={handleActivate}
                  activating={activating}
                />
              ))}
            </div>
          )}

          {/* Category sections legend */}
          {!loading && filtered.length > 0 && (
            <div className="mt-10 pt-8 border-t border-line-gray-800">
              <h2 className="text-fg-gray-muted text-xs font-semibold uppercase tracking-wider mb-4">{t('templatePicker.categoriesLegend')}</h2>
              <div className="flex flex-wrap gap-2">
                {Object.entries(CATEGORY_META).filter(([k]) => k !== 'general').map(([key, meta]) => (
                  <button
                    key={key}
                    onClick={() => setFilterCat(filterCat === key ? 'all' : key)}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium transition ${meta.color} ${filterCat === key ? 'ring-1 ring-veil/30' : 'opacity-80 hover:opacity-100'}`} data-track="ui.e21e6e6828.13"
                  >
                    {meta.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Preview Modal */}
      {previewSlug && (
        <PreviewModal
          template={TEMPLATE_REGISTRY[previewSlug] ? { ...TEMPLATE_REGISTRY[previewSlug], name: TEMPLATE_REGISTRY[previewSlug].name } : null}
          slug={previewSlug}
          isActive={activeSlug === previewSlug}
          onClose={() => setPreviewSlug(null)}
          onActivate={handleActivate}
          activating={activating === previewSlug}
        />
      )}
    </PageShell>
  );
}
