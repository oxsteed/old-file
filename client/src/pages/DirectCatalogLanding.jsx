import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, ChevronRight, Clock3, MapPin, Search, Truck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import { DIRECT_CATALOG_ICONS } from '../components/DirectCatalogIcons';
import { DEFAULT_DIRECT_PROFILE, getDirectCatalog, loadDirectProfile } from '../api/direct';
import { directCatalogHref } from '../utils/directCatalogNavigation';
import '../styles/DirectCatalog.css';
import '../styles/ProductHeader.css';

const SERVICE_PAGE_SIZE = 24;

function priceLabel(cents, currency = 'USD', quoteRequired, locale) {
  if (cents == null) return quoteRequired;
  try { return new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: 0 }).format(Number(cents) / 100); } catch { return `$${Math.round(Number(cents) / 100)}`; }
}

function CatalogCard({ children, className = '' }) {
  return <section className={`direct-catalog-card rounded-3xl border border-veil/10 bg-surf-slate-900/75 p-5 shadow-[0_18px_45px_rgba(15,23,42,0.18)] ${className}`}>{children}</section>;
}

function CatalogScrollRegion({ children, className = '' }) {
  return <div className={`direct-catalog-scroll-region ${className}`}>{children}</div>;
}

export function DirectCatalogPanels({ profile }) {
  const { t, i18n } = useTranslation();
  const [catalog, setCatalog] = useState(profile.catalog || { categories: [], tools: [] });
  const [selectedCategory, setSelectedCategory] = useState('');
  const [categorySearch, setCategorySearch] = useState('');
  const [serviceSearch, setServiceSearch] = useState('');
  const [toolSearch, setToolSearch] = useState('');
  const [servicePage, setServicePage] = useState(1);
  const [services, setServices] = useState([]);
  const [serviceTotal, setServiceTotal] = useState(null);
  const [serviceLoading, setServiceLoading] = useState(false);
  const [serviceLoadError, setServiceLoadError] = useState('');
  const [serviceReload, setServiceReload] = useState(0);
  const categories = catalog.categories || [];
  const selected = categories.find((category) => category.id === selectedCategory) || categories[0];
  const selectedSlug = selected?.slug || '';
  const tools = useMemo(() => (catalog.tools || [])
    .filter((tool) => !selectedSlug || tool.categorySlug === selectedSlug)
    .filter((tool) => `${tool.name} ${tool.description}`.toLowerCase().includes(toolSearch.trim().toLowerCase())), [catalog.tools, selectedSlug, toolSearch]);
  const visibleCategories = categories.filter((category) => category.name.toLowerCase().includes(categorySearch.trim().toLowerCase()));
  const serviceQuery = serviceSearch.trim();
  const toolQuery = toolSearch.trim();
  const selectedIsComingSoon = selected?.lifecycleStatus === 'coming_soon' && !selected?.liveServiceCount;
  const selectedIsPaused = selected?.lifecycleStatus === 'paused';
  useEffect(() => setCatalog(profile.catalog || { categories: [], tools: [] }), [profile.catalog]);
  useEffect(() => {
    setServicePage(1);
    setServices([]);
    setServiceTotal(null);
    setServiceLoadError('');
  }, [selectedSlug, serviceSearch]);
  useEffect(() => {
    if (!selectedSlug) return undefined;
    let active = true;
    const timer = window.setTimeout(async () => {
      setServiceLoading(true);
      setServiceLoadError('');
      try {
        const data = await getDirectCatalog(i18n.resolvedLanguage, {
          categorySlug: selectedSlug,
          search: serviceQuery || undefined,
          limit: SERVICE_PAGE_SIZE,
          offset: (servicePage - 1) * SERVICE_PAGE_SIZE,
        });
        if (!active) return;
        const nextCatalog = data.catalog || { categories: [], tools: [] };
        const nextCategory = (nextCatalog.categories || []).find((category) => category.slug === selectedSlug);
        const nextServices = nextCategory?.services || [];
        // Merge only the selected category page — do not clobber other categories' cached lists.
        setCatalog((current) => {
          const currentCategories = current.categories || [];
          const mergedCategories = currentCategories.length
            ? currentCategories.map((category) => {
              if (category.slug !== selectedSlug) return category;
              return {
                ...category,
                ...(nextCategory || {}),
                // Keep prior services for other pages; services list state holds the paged rows.
                services: category.services,
                liveServiceCount: nextCategory?.liveServiceCount ?? category.liveServiceCount,
                availableServiceCount: nextCategory?.availableServiceCount ?? category.availableServiceCount,
                visibleServiceCount: nextCategory?.visibleServiceCount ?? category.visibleServiceCount,
                bookableServiceCount: nextCategory?.bookableServiceCount ?? category.bookableServiceCount,
              };
            })
            : (nextCatalog.categories || []);
          return {
            ...current,
            ...nextCatalog,
            categories: mergedCategories,
            tools: nextCatalog.tools?.length ? nextCatalog.tools : current.tools,
          };
        });
        setServices((current) => servicePage === 1 ? nextServices : [...current, ...nextServices]);
        setServiceTotal(
          nextCategory?.visibleServiceCount
          ?? nextCategory?.liveServiceCount
          ?? nextServices.length + ((servicePage - 1) * SERVICE_PAGE_SIZE)
        );
      } catch (error) {
        if (active) setServiceLoadError(t('directCatalog.loadError'));
      } finally {
        if (active) setServiceLoading(false);
      }
    }, 180);
    return () => { active = false; window.clearTimeout(timer); };
  }, [i18n.resolvedLanguage, selectedSlug, servicePage, serviceQuery, serviceReload]);
  function serviceEmptyState() {
    if (serviceLoading && !services.length) return <p className="rounded-2xl border border-dashed border-veil/10 p-8 text-center text-sm text-fg-slate-muted">{t('directCatalog.loadingServices', { defaultValue: 'Loading services...' })}</p>;
    if (serviceLoadError) return <div role="alert" className="rounded-2xl border border-dashed border-line-red-400/55 bg-red-400/5 p-8 text-center text-sm text-red-800 dark:text-red-100"><p>{serviceLoadError}</p><button type="button" onClick={() => setServiceReload((n) => n + 1)} className="mt-3 min-h-11 rounded-full bg-solid-orange px-4 py-2 font-semibold text-on-solid" data-track="ui.ceadfca363.4">{t('common.retry')}</button></div>;
    if (serviceQuery) return <p className="rounded-2xl border border-dashed border-veil/10 p-8 text-center text-sm text-fg-slate-muted">{t('directCatalog.noServices', { defaultValue: 'No published services match this search.' })}</p>;
    if (selectedIsComingSoon) return <p className="rounded-2xl border border-dashed border-line-orange-400/55 bg-orange-400/5 p-8 text-center text-sm text-orange-800 dark:text-orange-100">{t('directCatalog.categoryComingSoon', { defaultValue: 'Services in this category are coming soon.' })}</p>;
    if (selectedIsPaused) return <p className="rounded-2xl border border-dashed border-line-amber-400/55 bg-amber-400/5 p-8 text-center text-sm text-amber-800 dark:text-amber-100">{t('directCatalog.categoryPaused', { defaultValue: 'This category is temporarily unavailable.' })}</p>;
    return <p className="rounded-2xl border border-dashed border-veil/10 p-8 text-center text-sm text-fg-slate-muted">{t('directCatalog.noServicesAvailable', { defaultValue: 'No Direct services are available right now.' })}</p>;
  }

  return (
    <div className="grid gap-5 xl:grid-cols-[260px_minmax(0,1fr)_330px]">
      <CatalogCard>
        <h2 className="text-sm font-bold uppercase tracking-[0.16em] text-fg-white">{t('directCatalog.skillCategories', { defaultValue: 'Skill categories' })}</h2>
        <label className="relative mt-4 block"><Search size={17} className="absolute start-3 top-3.5 text-fg-slate-muted" /><input aria-label={t('directCatalog.searchCategoriesAria', { defaultValue: 'Search categories' })} placeholder={t('directCatalog.searchCategories', { defaultValue: 'Search categories...' })} className="w-full rounded-xl border border-veil/10 bg-surf-slate-950/80 py-3 ps-10 pe-3 text-sm text-fg-white outline-none focus:border-line-orange-500" value={categorySearch} onChange={(event) => setCategorySearch(event.target.value)} /></label>
        <CatalogScrollRegion className="mt-4">
          <div className="space-y-2">
            {visibleCategories.map((category) => { const Icon = DIRECT_CATALOG_ICONS[category.iconKey] || DIRECT_CATALOG_ICONS.wrench; const active = (selected?.id || '') === category.id; const comingSoon = category.lifecycleStatus === 'coming_soon'; return <button type="button" key={category.id} aria-pressed={active} onClick={() => { setSelectedCategory(category.id); setServiceSearch(''); setToolSearch(''); }} className={`flex min-h-11 w-full items-center gap-3 rounded-xl border px-3 py-3 text-start text-sm font-semibold transition ${active ? 'border-line-orange-400 bg-solid-orange text-on-solid' : comingSoon ? 'border-veil/10 bg-veil/5 text-fg-slate-muted' : 'border-veil/10 bg-veil/5 text-slate-700 dark:text-slate-300 hover:border-line-orange-400/85'}`} data-track="ui.ceadfca363.1"><Icon size={19} />{category.name}{comingSoon && <span className="ms-auto text-[10px] font-bold uppercase tracking-wide text-orange-800 dark:text-orange-300">{t('directCatalog.comingSoon', { defaultValue: 'Coming soon' })}</span>}</button>; })}
            {!visibleCategories.length && <p className="rounded-xl border border-dashed border-veil/10 p-4 text-sm text-fg-slate-muted">{t('directCatalog.noCategories', { defaultValue: 'No published categories yet.' })}</p>}
          </div>
        </CatalogScrollRegion>
        <Link to={directCatalogHref('skills')} className="direct-catalog-view-all mt-3">{t('directCatalog.viewAllCategories', { defaultValue: 'View all skills' })} <ArrowRight size={14} /></Link>
      </CatalogCard>

      <CatalogCard className="min-w-0">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><div className="text-xs font-bold uppercase tracking-[0.16em] text-orange-800 dark:text-orange-300">{selected?.name || t('directCatalog.directServices', { defaultValue: 'Direct services' })}</div><h2 className="mt-1 text-2xl font-bold text-fg-white">{t('directCatalog.availableServices', { defaultValue: 'Available services' })}</h2></div>{selected && !selectedIsComingSoon && !selectedIsPaused && <span className="rounded-full border border-veil/10 px-3 py-1 text-xs text-fg-slate dark:text-slate-400">{t('directCatalog.listed', { count: serviceTotal ?? selected.availableServiceCount ?? 0, defaultValue: '{{count}} listed' })}</span>}{selectedIsComingSoon && <span className="rounded-full border border-line-orange-400/65 bg-orange-400/10 px-3 py-1 text-xs font-semibold text-orange-800 dark:text-orange-200">{t('directCatalog.comingSoon', { defaultValue: 'Coming soon' })}</span>}{selectedIsPaused && <span className="rounded-full border border-line-amber-400/65 bg-amber-400/10 px-3 py-1 text-xs font-semibold text-amber-800 dark:text-amber-200">{t('directCatalog.paused', { defaultValue: 'Temporarily unavailable' })}</span>}</div>
        <label className="relative mt-4 block"><Search size={17} className="absolute start-3 top-3.5 text-fg-slate-muted" /><input aria-label={t('directCatalog.searchServicesAria', { defaultValue: 'Search services' })} value={serviceSearch} onChange={(event) => setServiceSearch(event.target.value)} placeholder={t('directCatalog.searchServices', { category: selected?.name || t('directCatalog.directServices', { defaultValue: 'Direct' }), defaultValue: 'Search {{category}} services...' })} className="w-full rounded-xl border border-veil/10 bg-surf-slate-950/80 py-3 ps-10 pe-3 text-sm text-fg-white outline-none focus:border-line-orange-500" /></label>
        <CatalogScrollRegion className="mt-4">
          <div className="space-y-3">{services.map((service) => {
            const isPaused = service.lifecycleStatus === 'paused';
            const requestable = service.requestable === true;
            const bookable = service.bookable === true;
            const requestHref = `/direct/request-quote?service=${encodeURIComponent(service.name)}&serviceSlug=${encodeURIComponent(service.slug)}&serviceId=${encodeURIComponent(service.id)}`;
            const bookHref = `/direct/book-slot?serviceId=${encodeURIComponent(service.id)}&serviceSlug=${encodeURIComponent(service.slug)}&service=${encodeURIComponent(service.name)}`;
            const workdays = service.typicalWorkdays || service.availabilityDays;
            return (
              <article key={service.id} className="rounded-2xl border border-veil/10 bg-surf-slate-950/60 p-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold text-fg-white">{service.name}</h3>
                      {isPaused && <span className="rounded-full border border-line-amber-400/65 bg-amber-400/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-800 dark:text-amber-200">{t('directCatalog.paused', { defaultValue: 'Temporarily unavailable' })}</span>}
                    </div>
                    <p className="mt-1 text-sm leading-5 text-fg-slate dark:text-slate-400">{service.description}</p>
                    {bookable && service.nextSlotStartsAt && (
                      <p className="mt-2 text-xs text-emerald-800 dark:text-emerald-300">{t('directCatalog.nextSlot', { defaultValue: 'Next open slot available' })}</p>
                    )}
                    {requestable && !bookable && service.isBookable && (
                      <p className="mt-2 text-xs text-fg-slate-muted">{t('directCatalog.instantBookFull', { defaultValue: 'Instant book is full right now — request a time.' })}</p>
                    )}
                  </div>
                  <strong className="shrink-0 text-sm text-fg-white">{priceLabel(service.priceCents, service.currencyCode, t('directCatalog.quoteRequired'), i18n.resolvedLanguage)}</strong>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs text-fg-slate-muted">
                    <Clock3 size={14} />
                    {workdays?.length
                      ? t('directCatalog.typicalWorkdays', { days: workdays.join(' · '), defaultValue: 'Typical workdays: {{days}}' })
                      : t('directCatalog.scheduleByQuote', { defaultValue: 'Schedule by quote' })}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {bookable && (
                      <Link to={bookHref} className="inline-flex min-h-11 items-center gap-1 rounded-lg bg-solid-orange px-3 py-2 text-xs font-bold text-on-solid hover:bg-solid-orange-hover">
                        {t('directCatalog.book', { defaultValue: 'Book' })} <ArrowRight size={14} />
                      </Link>
                    )}
                    {requestable && (
                      <Link to={requestHref} className={`inline-flex min-h-11 items-center gap-1 rounded-lg px-3 py-2 text-xs font-bold ${bookable ? 'border border-line-orange-500/75 text-orange-800 dark:text-orange-100 hover:bg-orange-500/10' : 'bg-solid-orange text-on-solid hover:bg-solid-orange-hover'}`}>
                        {t('directCatalog.request', { defaultValue: 'Request' })} {!bookable && <ArrowRight size={14} />}
                      </Link>
                    )}
                    {!requestable && !bookable && (
                      <span className="text-xs font-semibold text-amber-800 dark:text-amber-200">{isPaused ? t('directCatalog.paused', { defaultValue: 'Temporarily unavailable' }) : t('directCatalog.currentlyUnavailable', { defaultValue: 'Currently unavailable' })}</span>
                    )}
                  </div>
                </div>
              </article>
            );
          })}{!services.length && serviceEmptyState()}{serviceTotal != null && services.length < serviceTotal && <button type="button" disabled={serviceLoading} onClick={() => setServicePage((page) => page + 1)} className="w-full rounded-xl border border-line-orange-500/65 px-4 py-3 text-sm font-semibold text-orange-800 dark:text-orange-200 hover:bg-orange-500/10 disabled:opacity-85" data-track="ui.ceadfca363.2">{t('directCatalog.showMoreServices', { count: `${services.length}/${serviceTotal}`, defaultValue: 'Show more services ({{count}})' })}</button>}</div>
        </CatalogScrollRegion>
        <Link to={directCatalogHref('services', { categorySlug: selectedSlug })} className="direct-catalog-view-all mt-3">{t('directCatalog.viewAllServices', { defaultValue: 'View all services' })} <ArrowRight size={14} /></Link>
      </CatalogCard>

      <CatalogCard>
        <div className="flex items-start justify-between gap-3"><div><div className="text-xs font-bold uppercase tracking-[0.16em] text-orange-800 dark:text-orange-300">{t('directCatalog.equipment', { defaultValue: 'Equipment' })}</div><h2 className="mt-1 text-2xl font-bold text-fg-white">{t('directCatalog.toolsEquipment', { defaultValue: 'Tools & equipment' })}</h2></div><Truck className="text-orange-800 dark:text-orange-300" size={22} /></div>
        <label className="relative mt-4 block"><Search size={17} className="absolute start-3 top-3.5 text-fg-slate-muted" /><input aria-label={t('directCatalog.searchToolsAria', { defaultValue: 'Search tools' })} value={toolSearch} onChange={(event) => setToolSearch(event.target.value)} placeholder={t('directCatalog.searchTools', { defaultValue: 'Search tools...' })} className="w-full rounded-xl border border-veil/10 bg-surf-slate-950/80 py-3 ps-10 pe-3 text-sm text-fg-white outline-none focus:border-line-orange-500" /></label>
        <CatalogScrollRegion className="mt-4">
          <div className="space-y-3">{tools.map((tool) => { const Icon = DIRECT_CATALOG_ICONS[tool.iconKey] || DIRECT_CATALOG_ICONS.wrench; const toolCategory = categories.find((category) => category.slug === tool.categorySlug); return <article key={tool.id} className="flex gap-3 rounded-2xl border border-veil/10 bg-surf-slate-950/60 p-3"><div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-veil/10 bg-veil/5 text-orange-800 dark:text-orange-300"><Icon size={19} /></div><div className="min-w-0"><h3 className="font-semibold text-fg-white">{tool.name}</h3>{(toolCategory?.name || tool.categorySlug) && <span className="mt-1 inline-flex rounded-full border border-line-orange-500/55 bg-orange-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-orange-800 dark:text-orange-200">{toolCategory?.name || tool.categorySlug}</span>}<p className="mt-1 text-xs leading-5 text-fg-slate dark:text-slate-400">{tool.description}</p><span className={`mt-2 inline-flex items-center gap-1 text-xs ${tool.isOperationallyAvailable ? 'text-emerald-800 dark:text-emerald-300' : 'text-amber-800 dark:text-amber-200'}`}><CheckCircle2 size={13} /> {tool.isOperationallyAvailable ? t('directCatalog.availableWhenScheduled', { defaultValue: 'Available when scheduled' }) : t('directCatalog.currentlyUnavailable', { defaultValue: 'Currently unavailable' })}</span></div></article>; })}{!tools.length && <p className={`rounded-2xl border border-dashed p-8 text-center text-sm ${toolQuery ? 'border-veil/10 text-fg-slate-muted' : 'border-line-orange-400/55 bg-orange-400/5 text-orange-800 dark:text-orange-100'}`}>{toolQuery ? t('directCatalog.noTools', { defaultValue: 'No published tools match your search.' }) : t('directCatalog.toolsComingSoon', { defaultValue: 'Tools and equipment are coming soon.' })}</p>}</div>
        </CatalogScrollRegion>
        <Link to={directCatalogHref('tools', { categorySlug: selectedSlug })} className="direct-catalog-view-all mt-3">{t('directCatalog.viewAllTools', { defaultValue: 'View all tools' })} <ArrowRight size={14} /></Link>
      </CatalogCard>
    </div>
  );
}

export function DirectCatalogContent({ profile, embedded = false }) {
  const { t } = useTranslation();
  const areas = profile.serviceAreas || [];

  return (
    <div className={`direct-catalog-content ${embedded ? 'w-full' : 'mx-auto w-full max-w-[1500px] px-4 py-6 sm:px-6 lg:px-8'}`} aria-labelledby="direct-catalog-title">
      {/* N-5: the page already sits under the global header (logo, account,
          language, theme), so Direct adds only its own actions as a sub-nav
          instead of a second full header with a duplicate brand. */}
      <nav
        className="direct-catalog-subnav mb-6 rounded-3xl border border-[var(--color-border)] bg-[var(--color-surface)] px-5 py-3"
        aria-label={t('directCatalog.navigation', { defaultValue: 'Direct navigation' })}
      >
        <div className="product-header-links">
          {[
            { to: '/direct/request-quote', label: t('homePage.company.requestQuote', { defaultValue: 'Request a quote' }) },
            { to: '/direct/view-quote', label: t('homePage.company.viewQuote', { defaultValue: 'View quote' }) },
            { to: '/direct/service-area', reloadDocument: true, label: t('homePage.company.checkServiceArea', { defaultValue: 'Check service area' }) },
          ].map((item) => (
            <Link key={item.to} to={item.to} reloadDocument={item.reloadDocument} className="product-header-link">{item.label}</Link>
          ))}
        </div>
      </nav>

      <section className="direct-catalog-hero mb-6 rounded-[32px] border border-veil/10 bg-gradient-to-br from-surf-slate-950 via-surf-slate-900 to-surf-slate-800 p-6 sm:p-8"><div className="flex flex-wrap items-end justify-between gap-5"><div><div className="text-xs font-bold uppercase tracking-[0.24em] text-orange-800 dark:text-orange-300">{profile.companyName || 'OxSteed'}</div><h1 id="direct-catalog-title" className="mt-2 text-3xl font-bold tracking-tight text-fg-white sm:text-5xl">{profile.headline || t('directCatalog.heroFallback', { defaultValue: 'Direct service, organized for real work.' })}</h1><p className="mt-3 max-w-3xl text-base leading-7 text-slate-700 dark:text-slate-300">{profile.publicNote || t('directCatalog.heroCopyFallback', { defaultValue: 'Browse available Direct services, tools, and coverage from one place.' })}</p></div><div className="flex flex-wrap gap-2 text-sm"><span className="rounded-full border border-line-orange-500/65 bg-orange-500/10 px-3 py-2 text-orange-800 dark:text-orange-200">{t('directCatalog.minimum', { amount: `$${Math.round((profile.minimumPriceCents || 0) / 100)}`, defaultValue: '{{amount}} minimum' })}</span><span className="rounded-full border border-veil/10 bg-veil/5 px-3 py-2 text-slate-800 dark:text-slate-200">{profile.availabilityText}</span></div></div></section>

      <DirectCatalogPanels profile={profile} />

      <section className="direct-catalog-coverage mt-5 grid gap-5 rounded-3xl border border-veil/10 bg-surf-slate-950/70 p-5 lg:grid-cols-[1fr_auto]"><div><div className="flex items-center gap-2 text-sm font-bold uppercase tracking-[0.16em] text-orange-800 dark:text-orange-300"><MapPin size={17} /> {t('directCatalog.serviceCoverage', { defaultValue: 'Service coverage' })}</div><p className="mt-2 text-sm leading-6 text-slate-700 dark:text-slate-300">{t('directCatalog.coverageCopy', { city: profile.baseCity || 'Springfield, OH', defaultValue: '{{city}} and surrounding locations within the active Direct coverage areas.' })}</p><div className="mt-3 flex flex-wrap gap-2">{areas.map((area) => <span key={area} className="rounded-full border border-line-sky-500/55 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-800 dark:text-sky-200">{area}</span>)}{!areas.length && <span className="text-sm text-fg-slate-muted">{t('directCatalog.coverageConfiguring', { defaultValue: 'Coverage areas are being configured.' })}</span>}</div></div><div className="flex items-center"><Link to="/direct/service-area" reloadDocument className="inline-flex items-center gap-2 rounded-full border border-line-orange-500/65 px-4 py-2.5 text-sm font-semibold text-orange-800 dark:text-orange-200 hover:bg-orange-500/10">{t('directCatalog.checkLocation', { defaultValue: 'Check exact location' })} <ChevronRight size={16} /></Link></div></section>
    </div>
  );
}

function CatalogState({ error, onRetry }) {
  const { t } = useTranslation();
  if (!error) return <div role="status" className="mx-auto flex min-h-[420px] w-full max-w-[1500px] items-center justify-center px-4 py-12 text-slate-700 dark:text-slate-300">{t('directCatalog.loading', { defaultValue: 'Loading Direct services...' })}</div>;
  return <div className="mx-auto flex min-h-[420px] w-full max-w-[1500px] flex-col items-center justify-center gap-4 px-4 py-12 text-center text-slate-700 dark:text-slate-300"><p>{t('directCatalog.loadError', { defaultValue: 'Direct services are temporarily unavailable.' })}</p><button type="button" onClick={onRetry} className="rounded-full bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover" data-track="ui.ceadfca363.3">{t('directCatalog.retry', { defaultValue: 'Try again' })}</button></div>;
}

export default function DirectCatalogLanding({ embedded = false }) {
  const { i18n } = useTranslation();
  const [profile, setProfile] = useState(DEFAULT_DIRECT_PROFILE);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    loadDirectProfile(i18n.resolvedLanguage).then((result) => {
      if (!active) return;
      setProfile(result.profile);
      setError(result.error);
      setLoading(false);
    });
    return () => { active = false; };
  }, [i18n.resolvedLanguage, reloadToken]);

  let content;
  if (loading) {
    content = <CatalogState />;
  } else if (error) {
    content = <CatalogState error={error} onRetry={() => setReloadToken((value) => value + 1)} />;
  } else {
    content = <DirectCatalogContent profile={profile} embedded={embedded} />;
  }
  if (embedded) return content;
  return <PageShell><PageMeta title="OxSteed Direct" description={profile.publicNote || profile.headline} url={`${window.location.origin}/direct`} />{content}</PageShell>;
}
