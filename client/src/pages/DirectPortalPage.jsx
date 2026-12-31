import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ChevronRight, Clock3, FileText, MapPin, MessageSquare, Package, RefreshCw, Send, ShieldCheck, Sparkles, UploadCloud, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import { useAuth } from '../context/AuthContext';
import useDirectQuoteDraft from '../hooks/useDirectQuoteDraft';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import { formatDirectCents, supportsDirectCreditCurrency } from '../utils/directCustomerExperience';
import '../styles/ExploreExperience.css';
import '../styles/DirectCustomerExperience.css';
import { createMessageRequestId } from '../lib/messageRequestId';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { routeLoaders } from '../utils/routePrefetch';
import AddressAutocomplete from '../components/AddressAutocomplete';
import { QuickModeToggle } from '../components/quick/QuickCompose';
import { deriveQuickFields } from '../shared/quickFields';
import {
  acceptDirectRequest,
  changeDirectRequest,
  payDirectWithCredit,
  checkDirectServiceAvailability,
  deleteDirectLocation,
  getDirectAccount,
  getDirectCatalog,
  getDirectHistory,
  getDirectProfile,
  getDirectRequest,
  lookupPublicDirectQuote,
  sendPublicDirectQuoteCode,
  saveDirectLocation,
  scheduleDirectRequest,
  sendDirectMessage,
  submitDirectProof,
  submitDirectRequest,
  verifyPublicDirectQuoteCode,
  uploadDirectAsset,
} from '../api/direct';

const DirectCatalogLanding = lazyWithRetry(routeLoaders.direct, { name: 'direct' });

const DEFAULT_PROFILE_BASE = {
  companyName: 'OxSteed',
  minimumPriceCents: 10000,
  baseCity: 'Springfield, OH',
};

// English defaults double as the t() defaultValue fallback for every locale.
const DEFAULT_PROFILE_COPY = {
  headline: 'Food, tools, and local service work under one company.',
  availabilityText: 'Monday through Thursday',
  publicNote: 'Company-run service portal for customers who want a direct quote, a scheduled visit, and in-app proof/history.',
  serviceAreas: ['Springfield', 'Dayton', 'Columbus', 'Beavercreek', 'Fairborn', 'Urbana'],
  tools: [
    'Truck and hauling gear',
    'Power drill and bit set',
    'Ladders and step stools',
    'Pressure washer',
    'Hand tools and repair kit',
    'Measuring and layout tools',
    'Cleanup and janitorial supplies',
    'Phone and photo inspection kit',
  ],
  travelDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday'],
  travelCities: ['Springfield', 'Dayton', 'Columbus', 'Beavercreek', 'Fairborn', 'Urbana'],
};

const DEFAULT_PROFILE = { ...DEFAULT_PROFILE_BASE, ...DEFAULT_PROFILE_COPY };

// Localized fallback profile used when the API profile is missing.
// Copy lives in directPortal.profile.* locale keys; DEFAULT_PROFILE_COPY
// is only the defaultValue fallback.
function localizedDefaultProfile(t) {
  if (typeof t !== 'function') return DEFAULT_PROFILE;
  return {
    ...DEFAULT_PROFILE_BASE,
    headline: t('directPortal.profile.headline', { defaultValue: DEFAULT_PROFILE_COPY.headline }),
    availabilityText: t('directPortal.profile.availabilityText', { defaultValue: DEFAULT_PROFILE_COPY.availabilityText }),
    publicNote: t('directPortal.profile.publicNote', { defaultValue: DEFAULT_PROFILE_COPY.publicNote }),
    serviceAreas: t('directPortal.profile.serviceAreas', { returnObjects: true, defaultValue: DEFAULT_PROFILE_COPY.serviceAreas }),
    tools: t('directPortal.profile.tools', { returnObjects: true, defaultValue: DEFAULT_PROFILE_COPY.tools }),
    travelDays: t('directPortal.profile.travelDays', { returnObjects: true, defaultValue: DEFAULT_PROFILE_COPY.travelDays }),
    travelCities: t('directPortal.profile.travelCities', { returnObjects: true, defaultValue: DEFAULT_PROFILE_COPY.travelCities }),
  };
}

// Payment provider values retired in favor of brand-neutral options, mirroring
// RETIRED_PROVIDERS in DirectPaymentRecordModal.jsx. Historical records keep
// their stored values and normalize to cash for display/editing.
const RETIRED_DIRECT_PROVIDERS = new Set(['cash_app', 'venmo', 'zelle']);

function normalizeDirectProvider(value) {
  const normalized = RETIRED_DIRECT_PROVIDERS.has(value) ? 'cash' : value;
  return ['cash', 'bank_transfer', 'other'].includes(normalized) ? normalized : 'cash';
}

const MAX_DIRECT_UPLOAD_BYTES = 10 * 1024 * 1024;

const EMPTY_FORM = {
  first_name: '',
  last_name: '',
  email: '',
  phone: '',
  company_name: '',
  service_category: '',
  service_location: '',
  service_zip_code: '',
  budget_range: '',
  timeline: '',
  preferred_contact_method: 'email',
  preferred_date: '',
  preferred_time_window: '',
  urgency: 'normal',
  response_deadline: '',
  access_notes: '',
  details: '',
  service_city: '',
  photos: [],
};

const STATUS_FLOW = [
  'new',
  'reviewing',
  'quoted',
  'accepted',
  'scheduled',
  'en_route',
  'started',
  'waiting_customer',
  'completed',
  'closed',
  'cancelled',
];

function currencyLabel(amountCents, currencyCode, locale) {
  return formatDirectCents(amountCents, currencyCode, locale);
}

// The owning view remounts on a route or verified actor change. An operation
// already accepted by the server is not canceled, but its response must never
// mutate a different actor's UI/draft or start a second write.
function useViewLifetime() {
  const mounted=useRef(false);
  useLayoutEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  return () => {
    const epoch=currentAuthEpoch();
    return () => mounted.current&&isCurrentAuthEpoch(epoch);
  };
}

function formatDate(value, locale) {
  if (!value) return '—';
  if (typeof value === 'string') {
    // Date-only strings (YYYY-MM-DD) parse as UTC midnight with new Date(),
    // which renders one day early west of UTC. Parse them as local time.
    const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
    if (dateOnly) {
      const local = new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));
      if (!Number.isNaN(local.getTime())) {
        return local.toLocaleDateString(locale || undefined, { month: 'short', day: 'numeric', year: 'numeric' });
      }
      return '—';
    }
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(locale || undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatDateTime(value, locale) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(locale || undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function statusLabel(status, t) {
  const labels = {
    new: ['requested', 'Requested'],
    reviewing: ['reviewing', 'Reviewing'],
    quoted: ['quoted', 'Quoted'],
    contacted: ['contacted', 'Contacted'],
    accepted: ['accepted', 'Accepted'],
    scheduled: ['scheduled', 'Scheduled'],
    en_route: ['enRoute', 'En route'],
    started: ['started', 'Started'],
    waiting_customer: ['waitingCustomer', 'Waiting on customer'],
    completed: ['completed', 'Completed'],
    closed: ['closed', 'Closed'],
    cancelled: ['cancelled', 'Cancelled'],
  };
  const match = labels[String(status || '').toLowerCase()];
  return match ? t(`directPortal.status.${match[0]}`, { defaultValue: match[1] }) : status || t('common.unknown');
}

function paymentLabel(status, t) {
  const key = String(status || '').toLowerCase();
  const labels = {
    unpaid: ['unpaid', 'Unpaid'],
    pending: ['pending', 'Pending'],
    submitted: ['submitted', 'Submitted'],
    proof_submitted: ['proofSubmitted','Proof submitted'],
    confirmed: ['confirmed','Confirmed'],
    partially_paid: ['partiallyPaid', 'Partially paid'],
    paid: ['paid', 'Paid'],
    disputed: ['disputed', 'Disputed'],
    refunded: ['refunded', 'Refunded'],
  };
  const match = labels[key];
  return match ? t(`directPortal.paymentStatus.${match[0]}`, { defaultValue: match[1] }) : status || t('common.unknown');
}

function statusTone(status) {
  const key = String(status || 'new').toLowerCase();
  if (['completed', 'closed'].includes(key)) return 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-line-emerald-500/60';
  if (['scheduled', 'accepted'].includes(key)) return 'bg-orange-500/15 text-orange-800 dark:text-orange-300 border-line-orange-500/60';
  if (['en_route', 'started'].includes(key)) return 'bg-sky-500/15 text-sky-800 dark:text-sky-300 border-line-sky-500/60';
  if (['waiting_customer', 'reviewing'].includes(key)) return 'bg-violet-500/15 text-violet-800 dark:text-violet-300 border-line-violet-500/60';
  if (key === 'cancelled') return 'bg-gray-500/15 text-gray-700 dark:text-gray-300 border-gray-500/20';
  return 'bg-blue-500/15 text-blue-800 dark:text-blue-300 border-line-blue-500/60';
}

function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)+/g, '');
}

function EmptyState({ icon: Icon = Package, title, body, action }) {
  return (
    <div className="ox-explore-state direct-portal-state">
      <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-orange-500/10 text-orange-800 dark:text-orange-300">
        <Icon size={24} />
      </div>
      <h3 className="text-xl font-semibold text-fg-white">{title}</h3>
      <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-fg-slate dark:text-slate-400">{body}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

function SectionCard({ title, eyebrow, children, className = '', ...props }) {
  return (
    <section {...props} className={`ox-explore-panel direct-portal-panel ${className}`}>
      {eyebrow && (
        <div className="text-[11px] font-semibold uppercase tracking-[0.24em] text-orange-800 dark:text-orange-300">{eyebrow}</div>
      )}
      <h2 className="ox-explore-section-title">{title}</h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Field({ label, hint, children, required = false }) {
  return (
    <label className="direct-portal-field">
      <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">
        {label}{required ? ' *' : ''}
      </span>
      {children}
      {hint && <span className="text-xs leading-5 text-fg-slate-muted">{hint}</span>}
    </label>
  );
}

function Input(props) {
  return <input {...props} className={`w-full ox-explore-control direct-portal-control ${props.className || ''}`} />;
}

function Select(props) {
  return <select {...props} className={`w-full ox-explore-control direct-portal-control ${props.className || ''}`} />;
}

function Textarea(props) {
  return <textarea {...props} className={`w-full ox-explore-control direct-portal-control ${props.className || ''}`} />;
}

function Chip({ children, tone = 'default' }) {
  const tones = {
    default: 'bg-veil/5 text-slate-800 dark:text-slate-200 border-veil/10',
    blue: 'bg-sky-500/10 text-sky-800 dark:text-sky-200 border-line-sky-500/55',
    orange: 'bg-orange-500/10 text-orange-800 dark:text-orange-200 border-line-orange-500/55',
    emerald: 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 border-line-emerald-500/55',
  };
  return (
    <span className={`inline-flex items-center rounded-full border px-3 py-1.5 text-xs font-semibold ${tones[tone] || tones.default}`}>
      {children}
    </span>
  );
}

function DirectShell({ profile, title, subtitle, children, heroRight, guidance=true, path = '/direct', noIndex = false }) {
  const { t,i18n } = useTranslation();
  const [guidanceOpen,setGuidanceOpen]=useState(()=>typeof window!=='undefined'&&window.matchMedia('(min-width:1024px)').matches);
  useEffect(()=>{const media=window.matchMedia('(min-width:1024px)');const update=()=>setGuidanceOpen(media.matches);media.addEventListener('change',update);return()=>media.removeEventListener('change',update);},[]);
  const amount=profile.verifiedProfile&&profile.minimumPriceCents!=null?formatDirectCents(profile.minimumPriceCents,'USD',i18n.resolvedLanguage):null;
  return <PageShell>
    <PageMeta title={title ? `${title} | OxSteed Direct` : 'OxSteed Direct'} description={subtitle || profile.publicNote || profile.headline} url={`${window.location.origin}${path}`} noIndex={noIndex}/>
    <div className="ox-explore-container direct-portal">
      <nav className="direct-portal-nav ox-explore-toolbar" aria-label={t('directCatalog.navigation')}>
        <Link to="/direct" className="ox-explore-action ox-explore-action--tertiary">{t('directCatalog.backToDirect')}</Link>
      </nav>
      <header className={`ox-explore-hero direct-portal-hero ${heroRight?'direct-portal-hero-with-aside':''}`}>
        <div>
          <p className="direct-portal-kicker">{'OxSteed Direct'}</p>
          <h1 className="ox-explore-title">{title || profile.companyName}</h1>
          <p className="ox-explore-subtitle">{subtitle || profile.headline}</p>
          {amount&&amount!=='—'&&<div className="ox-explore-toolbar"><Chip tone="orange">{t('directPortal.common.minimum',{amount})}</Chip>{profile.availabilityText&&<Chip tone="blue">{profile.availabilityText}</Chip>}<Link className="ox-explore-action ox-explore-action--tertiary" to="/direct/service-area" reloadDocument>{t('directCatalog.checkLocation')}</Link></div>}
        </div>
        {heroRight&&(guidance?<details open={guidanceOpen} onToggle={event=>setGuidanceOpen(event.currentTarget.open)} className="direct-portal-guidance"><summary>{t('common.learnMore')}</summary>{heroRight}</details>:<aside className="direct-portal-guidance">{heroRight}</aside>)}
      </header>
      <div className="direct-portal-content">{children}</div>
    </div>
  </PageShell>;
}

async function loadProfile(locale, t) {
  const fallback = localizedDefaultProfile(t);
  try {
    const data = await getDirectProfile(locale);
    return { ...fallback, ...(data?.profile || {}), verifiedProfile:Boolean(data?.profile), catalog: data?.catalog || { categories: [], tools: [] }, serviceAreas: data?.serviceAreas?.map((area) => area.label) || data?.profile?.serviceAreas || fallback.serviceAreas };
  } catch {
    return fallback;
  }
}

export function DirectLandingPage() {
  return <DirectCatalogLanding />;
}

export function DirectQuoteRequestPage() {
  const { user, initialized } = useAuth();
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const scope = JSON.stringify([user?.id || null, params.get('serviceId') || params.get('serviceSlug') || params.get('service') || null]);
  if (!initialized) return <PageShell><p role="status">{t('common.loading')}</p></PageShell>;
  return <DirectQuoteRequestForm key={JSON.stringify([scope,currentAuthEpoch()])} draftScope={scope} />;
}

function DirectQuoteRequestForm({ draftScope }) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedServiceSlugCandidate = String(searchParams.get('serviceSlug') || '').trim().toLowerCase();
  const linkedServiceSlug = linkedServiceSlugCandidate.length <= 140 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(linkedServiceSlugCandidate)
    ? linkedServiceSlugCandidate
    : '';
  const linkedServiceIdCandidate = String(searchParams.get('serviceId') || '').trim().toLowerCase();
  const linkedServiceId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(linkedServiceIdCandidate)
    ? linkedServiceIdCandidate
    : '';
  const [profile, setProfile] = useState(() => localizedDefaultProfile(t));
  const [loading, setLoading] = useState(false);
  const submitting = useRef(false);
  const uploadLock=useRef(false);
  const startLifetime=useViewLifetime();
  const [catalogError,setCatalogError]=useState(false);
  const [catalogLoading,setCatalogLoading]=useState(true);
  const [catalogRetry,setCatalogRetry]=useState(0);
  const [uploading, setUploading] = useState(false);
  const [catalogServiceSearch, setCatalogServiceSearch] = useState('');
  const { draft, current: draftRef, update: updateDraft, clear: clearDraft } = useDirectQuoteDraft(draftScope, () => ({
    draftId: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `draft-${Date.now()}`,
    attachments: [],
    selectedServiceIds: linkedServiceId ? [linkedServiceId] : [],
    form: {
      ...EMPTY_FORM,
      first_name: user?.first_name || '',
      last_name: user?.last_name || '',
      email: user?.email || '',
      phone: user?.phone || '',
    },
  }));
  const { draftId, attachments, selectedServiceIds, form } = draft;
  const setForm = (updater, options) => updateDraft({ form: updater(draftRef.current.form) }, options);
  const setAttachments = (updater) => updateDraft({ attachments: updater(draftRef.current.attachments) });
  const setSelectedServiceIds = (updater, options) => updateDraft({ selectedServiceIds: updater(draftRef.current.selectedServiceIds) }, options);
  // P1-179: tell the customer early when their ZIP is outside Direct's areas.
  const [zipCoverageResult, setZipCoverage] = useState(null);
  const zipCoverage=zipCoverageResult?.zip===form.service_zip_code.trim()?zipCoverageResult.status:null;
  useEffect(() => {
    const zip = form.service_zip_code.trim();
    if (!/^\d{5}$/.test(zip)) { setZipCoverage(null); return undefined; }
    let active = true;
    const timer = setTimeout(() => {
      checkDirectServiceAvailability({ zipCode: zip })
        .then((data) => { if (active) setZipCoverage({zip,status:data?.available === false ? 'outside' : data?.available===true?'inside':null}); })
        .catch(() => { if (active) setZipCoverage(null); });
    }, 400);
    return () => { active = false; clearTimeout(timer); };
  }, [form.service_zip_code]);
  const catalogServices = useMemo(() => (profile.catalog?.categories || [])
    .flatMap((category) => (category.services || []).map((service) => ({
      ...service,
      categoryName: category.name,
      categorySlug: service.categorySlug || category.slug,
    })))
    .filter((service) => service.requestable !== false), [profile.catalog]);
  const selectedCatalogServices = useMemo(() => selectedServiceIds
    .map((id) => catalogServices.find((service) => String(service.id).toLowerCase() === id))
    .filter(Boolean), [catalogServices, selectedServiceIds]);
  const visibleCatalogServices = useMemo(() => {
    const query = catalogServiceSearch.trim().toLowerCase();
    return catalogServices.filter((service) => !query || `${service.name} ${service.description} ${service.categoryName}`.toLowerCase().includes(query));
  }, [catalogServices, catalogServiceSearch]);
  const linkedServiceName = selectedCatalogServices[0]?.name;
  const primaryCatalogService = selectedCatalogServices[0];
  // Quick create Q1: one "what do you need?" box + ZIP + work location.
  // Name/email/phone come from the profile (shown only when missing);
  // services are suggested from the Direct catalog by keyword and the
  // customer taps to add them. Same draft, same submit, same validation.
  // The chosen mode lives in the URL (?mode=detailed) so a reload or a
  // restored draft reopens the same form instead of jumping back to Quick.
  const quickMode = searchParams.get('mode') === 'detailed' ? 'detailed' : 'quick';
  const setQuickMode = (mode) => {
    if(submitting.current||uploadLock.current)return;
    const next = new URLSearchParams(searchParams);
    if (mode === 'detailed') next.set('mode', 'detailed'); else next.delete('mode');
    setSearchParams(next, { replace: true });
  };
  const contactKnown = Boolean(form.first_name.trim() && form.last_name.trim() && form.email.trim());
  const [showQuickContact, setShowQuickContact] = useState(false);
  const quickSuggestions = useMemo(() => {
    if (quickMode !== 'quick' || form.details.trim().length < 6 || !catalogServices.length) return [];
    const derived = deriveQuickFields('direct', form.details, {
      services: catalogServices.slice(0, 400).map((service) => ({ id: String(service.id).toLowerCase(), name: service.name, categoryName: service.categoryName, description: service.description })),
    });
    return (derived.serviceIds || [])
      .map((id) => catalogServices.find((service) => String(service.id).toLowerCase() === id))
      .filter(Boolean)
      .filter((service) => !selectedServiceIds.includes(String(service.id).toLowerCase()));
  }, [quickMode, form.details, catalogServices, selectedServiceIds]);

  useEffect(() => {
    let active = true;
    setCatalogLoading(true);setCatalogError(false);
    loadProfile(i18n.resolvedLanguage, t).then(async (next) => {
      if (!active) return;
      setProfile(next);
      try {
        const catalogData = await getDirectCatalog(i18n.resolvedLanguage);
        if (active && catalogData?.catalog) setProfile((current) => ({ ...current, catalog: catalogData.catalog }));
        else if(active)setCatalogError(true);
      } catch {
        // The profile preview remains usable if the full selector read is unavailable.
        if(active)setCatalogError(true);
      } finally { if(active)setCatalogLoading(false); }
    });
    return () => { active = false; };
  }, [i18n.resolvedLanguage,catalogRetry]);

  const linkedApplied=useRef(Boolean(linkedServiceIdCandidate||draft.linkedCleared));
  useEffect(() => {
    if(linkedApplied.current||!linkedServiceSlug)return;
    const linked = catalogServices.find((service) => (
      linkedServiceSlug && service.slug === linkedServiceSlug
    ));
    if (linked) {
      linkedApplied.current=true;
      setSelectedServiceIds((current) => current.includes(String(linked.id).toLowerCase())
        ? current
        : [...current, String(linked.id).toLowerCase()], { persist: false });
    }
  }, [catalogServices, linkedServiceId, linkedServiceSlug]);

  useEffect(() => {
    const primary = selectedCatalogServices[0];
    const derived = primary?.categoryName || (selectedServiceIds.length ? 'General Direct' : '');
    setForm((current) => (
      current.service_category === derived ? current : { ...current, service_category: derived }
    ), { persist: false });
  }, [selectedCatalogServices, selectedServiceIds.length]);

  const unresolvedLink=!draft.linkedCleared&&((linkedServiceIdCandidate&&!linkedServiceId)||(!linkedServiceIdCandidate&&linkedServiceSlugCandidate&&!linkedApplied.current));
  const unresolvedSelected=Boolean(unresolvedLink||selectedServiceIds.some(id=>!selectedCatalogServices.some(service=>String(service.id).toLowerCase()===id)));
  const canSubmit = useMemo(() => (
    !unresolvedSelected &&
    form.first_name.trim() &&
    form.last_name.trim() &&
    form.email.trim() &&
    (selectedServiceIds.length > 0 || form.details.trim()) &&
    form.service_location.trim() &&
    form.service_zip_code.trim() &&
    form.details.trim()
  ), [form, selectedServiceIds.length,unresolvedSelected]);

  const update = (key) => (event) => {
    const value = event.target.value;
    setForm((current) => ({ ...current, [key]: value }));
  };

  const handleUpload = async (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length||uploadLock.current||submitting.current) return;
    const current=startLifetime();
    uploadLock.current=true;setUploading(true);
    let uploaded=0;
    try {
      for (const file of files.slice(0, Math.max(0,6-draftRef.current.attachments.length))) {
        if(!current())return;
        if (!file.type || !file.type.startsWith('image/')) {
          toast.error(t('directPortal.request.errors.photoType'));
          continue;
        }
        if (file.size > MAX_DIRECT_UPLOAD_BYTES) {
          toast.error(t('directPortal.request.errors.photoTooLarge'));
          continue;
        }
        const response = await uploadDirectAsset(file, { purpose: 'quote-photo', draftId });
        if(!current())return;
        if(response?.attachment){setAttachments((previous) => [...previous, response.attachment]);uploaded++;}
      }
      if(current()&&uploaded)toast.success(t('directPortal.request.messages.photoUploaded'));
    } catch (error) {
      if(current())toast.error(error?.response?.data?.error || t('directPortal.request.errors.uploadPhoto'));
    } finally {
      uploadLock.current=false;if(current())setUploading(false);
    }
  };

  const removeAttachment = (key) => {
    setAttachments((current) => current.filter((attachment) => attachment.key !== key));
  };

  const toggleCatalogService = (serviceId) => {
    const id = String(serviceId).toLowerCase();
    const previous=draftRef.current;
    updateDraft({selectedServiceIds:previous.selectedServiceIds.includes(id)?previous.selectedServiceIds.filter(selectedId=>selectedId!==id):[...previous.selectedServiceIds,id].slice(0,25),linkedCleared:previous.linkedCleared||previous.selectedServiceIds.includes(id)});
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitting.current||uploadLock.current) return;
    if (!canSubmit) {
      toast.error(t('directPortal.request.errors.requiredFields'));
      return;
    }
    if (!/^\d{5}$/.test(form.service_zip_code.trim())) {
      toast.error(t('directPortal.request.errors.invalidZip'));
      return;
    }
    if (form.phone.trim() && form.phone.replace(/\D/g, '').length < 7) {
      toast.error(t('directPortal.request.errors.invalidPhone'));
      return;
    }
    if (form.preferred_date) {
      const [year, month, day] = form.preferred_date.split('-').map(Number);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const preferred = new Date(year, (month || 1) - 1, day || 1);
      if (Number.isNaN(preferred.getTime()) || preferred < today) {
        toast.error(t('directPortal.request.errors.pastDate'));
        return;
      }
    }

    const current=startLifetime();
    submitting.current = true;
    setLoading(true);
    try {
      const payload = {
        first_name: form.first_name,
        last_name: form.last_name,
        email: form.email,
        phone: form.phone,
        company_name: form.company_name,
        service_category: form.service_category || (selectedCatalogServices[0]?.categoryName) || 'Other',
        service_location: form.service_location,
        service_zip_code: form.service_zip_code,
        budget_range: form.budget_range,
        timeline: form.timeline,
        preferred_contact_method: form.preferred_contact_method,
        details: form.details,
        response_deadline: form.response_deadline ? new Date(`${form.response_deadline}T23:59:59`).toISOString() : undefined,
        metadata: {
          flow: 'direct',
          draftId,
          serviceType: form.service_category,
          serviceCity: form.service_city,
          serviceZipCode: form.service_zip_code,
          preferredDate: form.preferred_date,
          preferredTimeWindow: form.preferred_time_window,
          urgency: form.urgency,
          accessNotes: form.access_notes,
          photoAttachments: attachments,
          serviceName: linkedServiceName || undefined,
          serviceId: primaryCatalogService?.id || undefined,
          serviceSlug: primaryCatalogService?.slug || undefined,
          serviceIds: selectedCatalogServices.map((service) => service.id),
          catalogServiceIds: selectedCatalogServices.map((service) => service.id),
          catalogServices: selectedCatalogServices.map((service) => ({
            id: service.id,
            slug: service.slug,
            name: service.name,
            categorySlug: service.categorySlug,
          })),
        },
      };

      const response = await submitDirectRequest(payload);
      if(!current())return;
      if(!response?.referenceId&&!response?.requestId)throw new Error('Unconfirmed request');
      clearDraft();
      toast.success(t('directPortal.request.messages.sent'));
      navigate(`/direct/request-quote/thanks?referenceId=${response.referenceId || response.requestId}`, {
        replace: true,
        state: { referenceId: response.referenceId || response.requestId },
      });
    } catch (error) {
      if(current())toast.error(error?.response?.data?.error || t('directPortal.request.errors.submit'));
    } finally {
      submitting.current = false;
      if(current())setLoading(false);
    }
  };

  return (
    <DirectShell
      profile={profile}
      title={t('directPortal.request.title')}
      subtitle={t('directPortal.request.subtitle')}
      heroRight={(
        <div className="space-y-4">
          <div className="rounded-2xl border border-veil/10 bg-surf-slate-950/70 p-4">
            <div className="text-xs uppercase tracking-[0.22em] text-fg-slate-muted">{t('directPortal.request.whatToInclude')}</div>
            <ul className="mt-3 space-y-2 text-sm leading-6 text-slate-700 dark:text-slate-300">
              <li>{t('directPortal.request.include.contact')}</li>
              <li>{t('directPortal.request.include.work')}</li>
              <li>{t('directPortal.request.include.timeline')}</li>
            </ul>
          </div>
          <div className="flex items-center gap-3 rounded-2xl border border-veil/10 bg-veil/5 p-4 text-sm text-slate-700 dark:text-slate-300">
            <UploadCloud size={18} className="text-orange-800 dark:text-orange-300" />
            {t('directPortal.request.photoHint')}
          </div>
        </div>
      )}
    >
      <QuickModeToggle mode={quickMode} onChange={setQuickMode} className="qc-page-toggle" />
      {(catalogError||unresolvedSelected)&&<div role={catalogLoading?'status':'alert'} className="direct-portal-notice">
        <p>{t(catalogLoading?'directCatalog.loadingServices':'directPortal.request.errors.noServices')}</p>
        {!catalogLoading&&<div className="ox-explore-toolbar"><button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={()=>setCatalogRetry(n=>n+1)} data-track="ui.274fdc7e8e.42">{t('common.retry')}</button>
        {unresolvedSelected&&<button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={()=>{linkedApplied.current=true;updateDraft({linkedCleared:true,selectedServiceIds:selectedCatalogServices.map(service=>String(service.id).toLowerCase())});}} data-track="ui.274fdc7e8e.43">{t('common.clearSelection')}</button>}</div>}
      </div>}

      {quickMode === 'quick' ? (
        <form onSubmit={handleSubmit} className="qc-composer qc-direct-quick" data-track="ui.274fdc7e8e.35"><fieldset disabled={loading} className="direct-quote-fieldset">
          <Field label={t('quickDirect.whatDoYouNeed')} required hint={t('quickDirect.whatHint')}>
            <Textarea rows={5} value={form.details} onChange={update('details')} placeholder={t('quickDirect.placeholder')} maxLength={4000} />
          </Field>
          {(selectedCatalogServices.length > 0 || quickSuggestions.length > 0) && (
            <div className="qc-field">
              <span className="qc-label">{t('directPortal.request.fields.selectedServices')}</span>
              <div className="qc-chips">
                {selectedCatalogServices.map((service) => (
                  <button key={service.id} type="button" className="qc-chip on" aria-pressed="true" onClick={() => toggleCatalogService(service.id)} data-track="ui.274fdc7e8e.36">
                    {service.name} <X size={12} aria-hidden="true" />
                  </button>
                ))}
                {quickSuggestions.map((service) => (
                  <button key={service.id} type="button" className="qc-chip" aria-pressed="false" onClick={() => toggleCatalogService(service.id)} data-track="ui.274fdc7e8e.37">
                    + {service.name}
                  </button>
                ))}
              </div>
              {quickSuggestions.length > 0 && <p className="qc-hint-line">{t('quickDirect.suggestedHint')}</p>}
            </div>
          )}
          <div className="qc-location-grid">
            <Field label={t('directPortal.request.fields.serviceZipCode')} required>
              <Input inputMode="numeric" autoComplete="postal-code" value={form.service_zip_code} onChange={update('service_zip_code')} placeholder={t('directPortal.request.placeholders.serviceZipCode')} maxLength={5} />
              {zipCoverage === 'outside' && <p role="status" className="qc-hint-line warn">{t('directPortal.request.hints.outsideServiceArea')}</p>}
            </Field>
            <Field label={t('directPortal.request.fields.workLocation')} required>
              <Input autoComplete="street-address" value={form.service_location} onChange={update('service_location')} placeholder={t('directPortal.request.placeholders.workLocation')} />
            </Field>
          </div>
          <div className="qc-field">
            <label className="qc-linkish qc-upload-link">
              <UploadCloud size={15} aria-hidden="true" /> {t('directPortal.request.uploadPhotos')}
              <input type="file" accept="image/*" multiple onChange={handleUpload} className="qc-sr-only" />
            </label>
            {uploading && <p className="qc-hint-line" role="status">{t('directPortal.request.uploadingPhotos')}</p>}
            {attachments.length > 0 && (
              <ul className="qc-file-list">
                {attachments.map((attachment) => (
                  <li key={attachment.key || attachment.url}>
                    <span>{attachment.name || t('directPortal.request.photoAttachment')}</span>
                    <button type="button" onClick={() => removeAttachment(attachment.key)} aria-label={t('directPortal.request.actions.removeAttachment')} data-track="ui.274fdc7e8e.38"><X size={12} aria-hidden="true" /></button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {contactKnown && !showQuickContact ? (
            <p className="qc-hint-line ok">
              {t('quickDirect.sendingAs', { name: `${form.first_name} ${form.last_name}`.trim(), email: form.email })}{' '}
              <button type="button" className="qc-linkish" onClick={() => setShowQuickContact(true)} data-track="ui.274fdc7e8e.39">{t('quickCompose.change')}</button>
            </p>
          ) : (
            <div className="qc-location-grid">
              <Field label={t('directPortal.request.fields.firstName')} required><Input autoComplete="given-name" value={form.first_name} onChange={update('first_name')} /></Field>
              <Field label={t('directPortal.request.fields.lastName')} required><Input autoComplete="family-name" value={form.last_name} onChange={update('last_name')} /></Field>
              <Field label={t('directPortal.request.fields.email')} required><Input type="email" autoComplete="email" value={form.email} onChange={update('email')} /></Field>
              <Field label={t('directPortal.request.fields.phone')}><Input type="tel" autoComplete="tel" value={form.phone} onChange={update('phone')} /></Field>
            </div>
          )}
          <p className="qc-note">{t('quickDirect.noChargeNote')}</p>
          <div className="qc-compose-actions">
            <button type="button" className="qc-linkish" onClick={() => setQuickMode('detailed')} data-track="ui.274fdc7e8e.40">{t('quickDirect.addDetails')}</button>
            <button type="submit" disabled={loading || uploading || !canSubmit} className="qc-btn qc-btn-primary" data-track="ui.274fdc7e8e.41">
              <Send size={15} aria-hidden="true" /> {loading ? t('quickCompose.sending') : t('quickDirect.send')}
            </button>
          </div>
        </fieldset></form>
      ) : (
      <form onSubmit={handleSubmit} className="grid gap-6 xl:grid-cols-[1.2fr_0.8fr]" data-track="ui.274fdc7e8e.1"><fieldset disabled={loading} className="direct-quote-fieldset">
        <div className="space-y-6">
          <SectionCard title={t('directPortal.request.sections.yourDetails')} eyebrow={t('directPortal.request.eyebrows.customer')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('directPortal.request.fields.firstName')} required><Input value={form.first_name} onChange={update('first_name')} /></Field>
              <Field label={t('directPortal.request.fields.lastName')} required><Input value={form.last_name} onChange={update('last_name')} /></Field>
              <Field label={t('directPortal.request.fields.email')} required><Input type="email" value={form.email} onChange={update('email')} /></Field>
              <Field label={t('directPortal.request.fields.phone')}><Input value={form.phone} onChange={update('phone')} /></Field>
              <Field label={t('directPortal.request.fields.companyName')}><Input value={form.company_name} onChange={update('company_name')} placeholder={t('directPortal.request.placeholders.optional')} /></Field>
              <Field label={t('directPortal.request.fields.contactMethod')}>
                <Select value={form.preferred_contact_method} onChange={update('preferred_contact_method')}>
                  <option value="email">{t('directPortal.request.contactMethods.email')}</option>
                  <option value="phone">{t('directPortal.request.contactMethods.phone')}</option>
                  <option value="text">{t('directPortal.request.contactMethods.text')}</option>
                  <option value="either">{t('directPortal.request.contactMethods.either')}</option>
                </Select>
              </Field>
            </div>
          </SectionCard>

          <SectionCard title={t('directPortal.request.sections.workDetails')} eyebrow={t('directPortal.request.eyebrows.quoteRequest')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2 rounded-2xl border border-line-orange-500/55 bg-orange-500/5 p-4">
                <div className="text-sm font-semibold text-fg-white">{t('directPortal.request.fields.selectedServices')}</div>
                <p className="mt-1 text-xs leading-5 text-fg-slate dark:text-slate-400">{t('directPortal.request.hints.selectedServices')}</p>
                {selectedCatalogServices.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{selectedCatalogServices.map((service) => <button key={service.id} type="button" onClick={() => toggleCatalogService(service.id)} className="inline-flex items-center gap-1 rounded-full border border-line-orange-500/65 bg-orange-500/10 px-3 py-1.5 text-xs font-semibold text-orange-800 dark:text-orange-100" aria-label={t('directPortal.request.actions.removeService', { service: service.name, defaultValue: 'Remove {{service}}' })} data-track="ui.274fdc7e8e.2">{service.name}<X size={13} /></button>)}</div>}
                <Input value={catalogServiceSearch} onChange={(event) => setCatalogServiceSearch(event.target.value)} className="mt-3" aria-label={t('directPortal.request.fields.searchServices')} placeholder={t('directCatalog.searchServices', { category: t('directCatalog.directServices'), defaultValue: 'Search {{category}} services...' })} />
                <div className="mt-3 grid max-h-64 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">{visibleCatalogServices.slice(0, 50).map((service) => <label key={service.id} className="flex cursor-pointer items-start gap-2 rounded-xl border border-veil/10 bg-surf-slate-950/50 px-3 py-2 text-xs text-slate-700 dark:text-slate-300"><input type="checkbox" checked={selectedServiceIds.includes(String(service.id).toLowerCase())} onChange={() => toggleCatalogService(service.id)} className="mt-0.5 accent-orange-500" data-track="ui.274fdc7e8e.3" /><span><span className="block font-semibold text-fg-white">{service.name}</span><span className="block text-fg-slate-muted">{service.categoryName}</span></span></label>)}</div>
                {!visibleCatalogServices.length && <p className="mt-3 text-xs text-fg-slate-muted">{t('directPortal.request.errors.noServices')}</p>}
              </div>
              <div className="sm:col-span-2 rounded-2xl border border-veil/10 bg-surf-slate-950/50 px-4 py-3 text-sm text-slate-700 dark:text-slate-300">
                <div className="text-xs font-semibold uppercase tracking-[0.14em] text-fg-slate-muted">{t('directPortal.request.fields.serviceType')}</div>
                <div className="mt-1 font-semibold text-fg-white">
                  {form.service_category || t('directPortal.request.derivedCategoryHint')}
                </div>
                {!selectedServiceIds.length && (
                  <button
                    type="button"
                    className="mt-2 text-xs font-semibold text-orange-800 dark:text-orange-200 underline"
                    onClick={() => setForm((current) => ({ ...current, service_category: t('directPortal.request.serviceCategories.other') }))} data-track="ui.274fdc7e8e.4"
                  >
                    {t('directPortal.request.useOtherCategory')}
                  </button>
                )}
              </div>
              {linkedServiceName && <p role="status" className="rounded-2xl border border-line-orange-500/60 bg-orange-500/10 px-4 py-3 text-sm text-orange-800 dark:text-orange-100 sm:col-span-2">{t('directCatalog.selectedService', { service: linkedServiceName, defaultValue: 'Selected catalog service: {{service}}' })}</p>}
              <Field label={t('directPortal.request.fields.workLocation')} required hint={t('directPortal.request.hints.workLocation')}>
                <Input value={form.service_location} onChange={update('service_location')} placeholder={t('directPortal.request.placeholders.workLocation')} />
              </Field>
              <Field label={t('directPortal.request.fields.serviceZipCode')} required hint={t('directPortal.request.hints.serviceZipCode')}>
                <Input inputMode="numeric" value={form.service_zip_code} onChange={update('service_zip_code')} placeholder={t('directPortal.request.placeholders.serviceZipCode')} maxLength={5} />
                {zipCoverage === 'outside' && (
                  <p role="status" className="mt-2 text-xs text-amber-800 dark:text-amber-200">{t('directPortal.request.hints.outsideServiceArea', { defaultValue: "This ZIP is outside our usual service areas. You can still send the request and we'll confirm." })}</p>
                )}
              </Field>
              <Field label={t('directPortal.request.fields.serviceCity')}><Input value={form.service_city} onChange={update('service_city')} placeholder={t('directPortal.request.placeholders.optional')} /></Field>
              <Field label={t('directPortal.request.fields.budgetRange')}><Input value={form.budget_range} onChange={update('budget_range')} placeholder={t('directPortal.request.placeholders.budgetRange')} /></Field>
              <Field label={t('directPortal.request.fields.preferredDate')}><Input type="date" value={form.preferred_date} onChange={update('preferred_date')} /></Field>
              <Field label={t('directPortal.request.fields.timeWindow')}><Input value={form.preferred_time_window} onChange={update('preferred_time_window')} placeholder={t('directPortal.request.placeholders.timeWindow')} /></Field>
              <Field label={t('directPortal.request.fields.urgency')}>
                <Select value={form.urgency} onChange={update('urgency')}>
                  <option value="low">{t('directPortal.request.urgency.low')}</option>
                  <option value="normal">{t('directPortal.request.urgency.normal')}</option>
                  <option value="high">{t('directPortal.request.urgency.high')}</option>
                  <option value="urgent">{t('directPortal.request.urgency.urgent')}</option>
                </Select>
              </Field>
              <Field label={t('directPortal.request.fields.timelineNotes')}><Input value={form.timeline} onChange={update('timeline')} placeholder={t('directPortal.request.placeholders.timelineNotes')} /></Field>
              <Field label={t('directPortal.request.fields.responseDeadline')} hint={t('directPortal.request.hints.responseDeadline')}><Input type="date" value={form.response_deadline} onChange={update('response_deadline')} /></Field>
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label={t('directPortal.request.fields.accessNotes')} hint={t('directPortal.request.hints.accessNotes')}><Textarea rows={4} value={form.access_notes} onChange={update('access_notes')} /></Field>
              <Field label={t('directPortal.request.fields.details')} required hint={t('directPortal.request.hints.details')}><Textarea rows={4} value={form.details} onChange={update('details')} /></Field>
            </div>
          </SectionCard>
        </div>

        <aside className="space-y-6">
          <SectionCard title={t('directPortal.request.sections.photos')} eyebrow={t('directPortal.request.eyebrows.attachments')}>
            <div className="space-y-4">
              <label className="block rounded-2xl border border-dashed border-veil/10 bg-surf-slate-950/70 p-4 text-sm text-slate-700 dark:text-slate-300">
                <div className="flex items-center gap-2 font-semibold text-fg-white">
                  <UploadCloud size={16} className="text-orange-800 dark:text-orange-300" /> {t('directPortal.request.uploadPhotos')}
                </div>
                <div className="mt-2 text-xs leading-5 text-fg-slate-muted">{t('directPortal.request.photoUploadHelp')}</div>
                <input type="file" accept="image/*" multiple onChange={handleUpload} className="mt-3 block w-full text-sm text-slate-700 dark:text-slate-300 file:mr-3 file:rounded-full file:border-0 file:bg-orange-500 file:px-4 file:py-2 file:text-sm file:font-semibold file:text-fg-white hover:file:bg-orange-600" />
              </label>
              {uploading && <div className="text-sm text-fg-slate dark:text-slate-400">{t('directPortal.request.uploadingPhotos')}</div>}
              {attachments.length > 0 ? (
                <div className="grid gap-2">
                  {attachments.map((attachment) => (
                    <div key={attachment.key || attachment.url} className="flex items-center justify-between gap-3 rounded-2xl border border-veil/10 bg-veil/5 px-3 py-3 text-sm text-slate-700 dark:text-slate-300">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-fg-white">{attachment.name || t('directPortal.request.photoAttachment')}</div>
                        <div className="text-xs text-fg-slate-muted">{attachment.type || t('directPortal.request.attachmentType')}</div>
                      </div>
                      <button type="button" onClick={() => removeAttachment(attachment.key)} aria-label={t('directPortal.request.actions.removeAttachment')} className="rounded-full border border-veil/10 p-2 text-fg-slate dark:text-slate-400 transition hover:bg-veil/5 hover:text-fg-white" data-track="ui.274fdc7e8e.5">
                        <X size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-2xl border border-veil/10 bg-veil/5 px-4 py-6 text-sm text-fg-slate-muted">{t('directPortal.request.noPhotos')}</div>
              )}
            </div>
          </SectionCard>

          <SectionCard title={t('directPortal.request.sections.summary')} eyebrow={t('directPortal.request.eyebrows.launchReady')}>
            <div className="space-y-3 text-sm leading-6 text-slate-700 dark:text-slate-300">
              <p>{t('directPortal.request.summary.queue')}</p>
              <p>{t('directPortal.request.summary.workflow')}</p>
              <p>{t('directPortal.request.summary.history')}</p>
            </div>
            <button type="submit" disabled={loading || uploading || !canSubmit} className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-solid-orange px-5 py-3 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover disabled:cursor-not-allowed disabled:opacity-85" data-track="ui.274fdc7e8e.6">
              {loading ? t('directPortal.request.actions.sending') : t('directPortal.request.actions.submit')}
            </button>
          </SectionCard>
        </aside>
      </fieldset></form>
      )}
    </DirectShell>
  );
}

export function DirectQuoteThanksPage() {
  const [params]=useSearchParams();
  const {user}=useAuth();
  const id=params.get('requestId');
  if(params.get('booked')==='1')return <BookedThanks key={JSON.stringify([user?.id??null,id])} id={id} user={user}/>;
  return <QuoteThanks/>;
}

function BookedThanks({id,user}) {
  const {t,i18n}=useTranslation();
  const [record,setRecord]=useState(null),[loading,setLoading]=useState(Boolean(user&&id)),[failed,setFailed]=useState(false),[attempt,setAttempt]=useState(0);
  const profile=localizedDefaultProfile(t);
  useEffect(()=>{
    if(!user||!id)return;
    let active=true;setLoading(true);setRecord(null);setFailed(false);
    const epoch=currentAuthEpoch();
    getDirectRequest(id).then(response=>{
      if(!active||!isCurrentAuthEpoch(epoch))return;
      if(!response?.request||String(response.request.id)!==String(id))throw new Error('Booking unavailable');
      setRecord(response.request);
    }).catch(()=>{if(active)setFailed(true);}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[id,user?.id,attempt]);
  const confirmed=record?.status==='scheduled'&&record.scheduledStartAt&&record.scheduledEndAt;
  return <DirectShell profile={profile} title={t(confirmed?'directPortal.thanks.bookedTitle':'directPortal.case.headers.job.title')} subtitle={t(confirmed?'directPortal.thanks.bookedSubtitle':'directPortal.case.headers.job.subtitle')} noIndex>
    <SectionCard title={t('directPortal.thanks.referenceLabel')}>
      {loading ? (
        <p role="status">{t('common.loading')}</p>
      ) : failed || !record ? (
        <div role="alert" className="direct-portal-notice"><p>{t('directPortal.thanks.bookingUnconfirmed')}</p>{user&&id&&<button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={()=>setAttempt(n=>n+1)} data-track="ui.274fdc7e8e.44">{t('common.retry')}</button>}</div>) : (<>
        <RequestSnapshot request={record}/>
        <div className="ox-explore-toolbar mt-4"><Link to={`/direct/jobs/${encodeURIComponent(id)}`} className="ox-explore-action ox-explore-action--primary">{t('directPortal.case.headers.job.title')}</Link></div>
      </>)}
      <div className="ox-explore-toolbar mt-4"><Link to="/direct/history" className="ox-explore-action ox-explore-action--secondary">{t('directPortal.thanks.viewHistory')}</Link></div>
    </SectionCard>
  </DirectShell>;
}

function QuoteThanks() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [profile, setProfile] = useState(() => localizedDefaultProfile(t));
  const [params] = useSearchParams();
  const referenceIdParam = params.get('referenceId') || params.get('requestId');
  const referenceId = referenceIdParam || '—';
  // Review P1-4-F01: guests cannot accept until they sign in and claim the
  // request, so the schedule step says so instead of promising acceptance.
  const scheduleBody = user
    ? t('directPortal.thanks.steps.schedule.body')
    : t('directPortal.thanks.steps.schedule.bodyGuest');

  useEffect(() => {
    let active = true;
    loadProfile(undefined, t).then((next) => {
      if (active) setProfile(next);
    });
    return () => { active = false; };
  }, []);

  return (
    <DirectShell
      profile={profile}
      title={t('directPortal.thanks.title')}
      subtitle={t('directPortal.thanks.subtitle')}
      guidance={false}
      noIndex
      heroRight={(
        <div className="space-y-3 text-sm leading-6 text-slate-700 dark:text-slate-300">
          <p>{t('directPortal.thanks.body')}</p>
          <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
            <div className="text-xs uppercase tracking-[0.22em] text-fg-slate-muted">{t('directPortal.thanks.referenceLabel')}</div>
            <div className="mt-2 font-semibold text-fg-white">{referenceId}</div>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link to="/direct/history" className="ox-explore-action ox-explore-action--primary">{t('directPortal.thanks.viewHistory')}</Link>
            {referenceIdParam && (
              <Link to={`/direct/view-quote?referenceId=${encodeURIComponent(referenceIdParam)}`} className="ox-explore-action ox-explore-action--secondary">{t('homePage.company.viewQuote')}</Link>
            )}
            <Link to="/direct/support" className="ox-explore-action ox-explore-action--secondary">{t('directPortal.thanks.openSupport')}</Link>
          </div>
        </div>
      )}
    >
      <SectionCard title={t('directPortal.thanks.nextTitle')} eyebrow={t('directPortal.thanks.workflow')}>
        <div className="grid gap-3 md:grid-cols-3">
          {[
            [t('directPortal.thanks.steps.review.title'), t('directPortal.thanks.steps.review.body')],
            [t('directPortal.thanks.steps.schedule.title'), scheduleBody],
            [t('directPortal.thanks.steps.proof.title'), t('directPortal.thanks.steps.proof.body')],
          ].map(([title, body]) => (
            <div key={title} className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
              <div className="font-semibold text-fg-white">{title}</div>
              <p className="mt-2 text-sm leading-6 text-fg-slate dark:text-slate-400">{body}</p>
            </div>
          ))}
        </div>
      </SectionCard>
    </DirectShell>
  );
}

export function DirectPublicQuoteLookupPage() {
  const { t, i18n } = useTranslation();
  const [profile, setProfile] = useState(() => localizedDefaultProfile(t));
  const [params] = useSearchParams();
  const [referenceId, setReferenceId] = useState(params.get('referenceId') || '');
  const [zipCode, setZipCode] = useState(params.get('zipCode') || '');
  const [lookup, setLookup] = useState(null);
  const [verifiedQuote, setVerifiedQuote] = useState(null);
  const [challengeToken, setChallengeToken] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [maskedEmail, setMaskedEmail] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const scopeRef=useRef(0);
  const lookupLock=useRef(false);
  const startLifetime=useViewLifetime();
  const [inlineError,setInlineError]=useState('');
  const busy=loading||sending||verifying;

  useEffect(() => {
    let active = true;
    loadProfile(undefined, t).then((next) => {
      if (active) setProfile(next);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (params.get('referenceId')) {
      setReferenceId(params.get('referenceId') || '');
    }
    if (params.get('zipCode')) {
      setZipCode(params.get('zipCode') || '');
    }
  }, [params]);

  const clearVerification = () => {
    setLookup(null);
    setVerifiedQuote(null);
    setChallengeToken('');
    setVerificationCode('');
    setMaskedEmail('');
    setExpiresAt('');
  };
  const editLookup=(setter,value)=>{scopeRef.current++;clearVerification();setInlineError('');setter(value);};
  const begin=()=>{if(lookupLock.current)return null;lookupLock.current=true;setInlineError('');const lifetime=startLifetime(),generation=scopeRef.current;return ()=>lifetime()&&generation===scopeRef.current;};
  const finish=(setter)=>{lookupLock.current=false;setter(false);};

  const handleLookup = async (event) => {
    event.preventDefault();
    const ref = referenceId.trim().toUpperCase();
    const zip = zipCode.trim();
    if (!ref || zip.replace(/\D/g, '').length !== 5) {
      toast.error(t('directPortal.lookup.errors.missing'));
      return;
    }

    const current=begin();if(!current)return;
    clearVerification();setLoading(true);
    try {
      const data = await lookupPublicDirectQuote({ referenceId: ref, zipCode: zip });
      if(!current())return;
      const nextQuote = data?.quote || null;
      if(!nextQuote)throw new Error('Missing quote');
      setLookup(nextQuote);
      setVerifiedQuote(null);
      setChallengeToken('');
      setVerificationCode('');
      setMaskedEmail(nextQuote?.emailMasked || '');
      setExpiresAt('');
      toast.success(t('directPortal.lookup.messages.found'));
    } catch (error) {
      if(current()){clearVerification();setInlineError(t('directPortal.lookup.errors.lookup'));}
    } finally {
      finish(setLoading);
    }
  };

  const handleSendCode = async () => {
    const ref = referenceId.trim().toUpperCase();
    const zip = zipCode.trim();
    if (!ref || zip.replace(/\D/g, '').length !== 5) {
      toast.error(t('directPortal.lookup.errors.invalidLookupFields'));
      return;
    }

    if(!lookup)return;
    const current=begin();if(!current)return;
    setChallengeToken('');setVerificationCode('');setVerifiedQuote(null);setExpiresAt('');setSending(true);
    try {
      const data = await sendPublicDirectQuoteCode({ referenceId: ref, zipCode: zip });
      if(!current())return;
      if(!data?.challengeToken)throw new Error('Missing challenge');
      setChallengeToken(data.challengeToken);
      setMaskedEmail(data?.maskedEmail || lookup?.emailMasked || '');
      setExpiresAt(data?.expiresAt || '');
      toast.success(t('directPortal.lookup.messages.codeSent'));
    } catch (error) {
      if(current())setInlineError(t('directPortal.lookup.errors.sendCode'));
    } finally {
      finish(setSending);
    }
  };

  const handleVerifyCode = async () => {
    const ref = referenceId.trim().toUpperCase();
    const zip = zipCode.trim();
    const code = verificationCode.trim();
    if (!challengeToken || !code) {
      toast.error(t('directPortal.lookup.errors.missingCode'));
      return;
    }

    if(!lookup)return;
    const current=begin();if(!current)return;
    setVerifiedQuote(null);setVerifying(true);
    try {
      const data = await verifyPublicDirectQuoteCode({
        referenceId: ref,
        zipCode: zip,
        challengeToken,
        code,
      });
      if(!current())return;
      if(!data?.quote)throw new Error('Missing verified quote');
      setVerifiedQuote(data.quote);
      toast.success(t('directPortal.lookup.messages.verified'));
    } catch (error) {
      if(current())setInlineError(t('directPortal.lookup.errors.verify'));
    } finally {
      finish(setVerifying);
    }
  };

  return (
    <DirectShell
      profile={profile}
      title={t('directPortal.lookup.title')}
      subtitle={t('directPortal.lookup.subtitle')}
      noIndex
      heroRight={(
        <div className="space-y-4 text-sm leading-6 text-slate-700 dark:text-slate-300">
          <div className="rounded-2xl border border-veil/10 bg-surf-slate-950/70 p-4">
            <div className="text-xs uppercase tracking-[0.22em] text-fg-slate-muted">{t('directPortal.lookup.stepsTitle')}</div>
            <ol className="mt-3 space-y-2">
              <li>{t('directPortal.lookup.steps.one')}</li>
              <li>{t('directPortal.lookup.steps.two')}</li>
              <li>{t('directPortal.lookup.steps.three')}</li>
            </ol>
          </div>
          <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
            <div className="text-xs uppercase tracking-[0.22em] text-fg-slate-muted">{t('directPortal.lookup.securityTitle')}</div>
            <p className="mt-2">{t('directPortal.lookup.securityBody')}</p>
          </div>
        </div>
      )}
    >
      <div className="grid gap-6 xl:grid-cols-[0.9fr_1.1fr]">
        <SectionCard title={t('directPortal.lookup.formTitle')} eyebrow={t('directPortal.lookup.formEyebrow')}>
          <form onSubmit={handleLookup} className="space-y-4" data-track="ui.274fdc7e8e.7">
            <Field label={t('directPortal.lookup.fields.referenceId')} required>
              <Input
                value={referenceId}
                onChange={(event) => editLookup(setReferenceId,event.target.value.toUpperCase())}
                placeholder={t('directPortal.lookup.placeholders.referenceId')}
                autoComplete="off"
                spellCheck="false"
              />
            </Field>
            <Field label={t('directPortal.lookup.fields.zipCode')} required>
              <Input
                inputMode="numeric"
                value={zipCode}
                onChange={(event) => editLookup(setZipCode,event.target.value.replace(/\D/g, '').slice(0, 5))}
                placeholder={t('directPortal.lookup.placeholders.zipCode')}
                maxLength={5}
              />
            </Field>
            <div className="flex flex-wrap gap-3">
              <button type="submit" disabled={busy} className="ox-explore-action ox-explore-action--primary disabled:cursor-not-allowed disabled:opacity-85" data-track="ui.274fdc7e8e.8">
                {loading ? t('directPortal.lookup.actions.searching') : t('directPortal.lookup.actions.find')}
              </button>
              <Link to="/direct/request-quote" className="ox-explore-action ox-explore-action--secondary">
                {t('homePage.company.requestQuote')}
              </Link>
            </div>
          </form>

          {inlineError&&<p className="direct-portal-notice" role="alert">{inlineError}</p>}
          {lookup && (
            <div className="mt-6 rounded-[24px] border border-veil/10 bg-veil/5 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Chip tone="orange">{statusLabel(lookup.status, t)}</Chip>
                <Chip tone="blue">{paymentLabel(lookup.paymentStatus, t)}</Chip>
                {lookup.quoteAmountCents !== null && lookup.quoteAmountCents !== undefined && (
                  <Chip tone="emerald">{currencyLabel(lookup.quoteAmountCents, lookup.quoteCurrencyCode, i18n.resolvedLanguage)}</Chip>
                )}
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <InfoRow label={t('directPortal.lookup.labels.service')} value={lookup.serviceCategory || '—'} />
                <InfoRow label={t('directPortal.lookup.labels.location')} value={lookup.serviceLocation || '—'} />
                <InfoRow label={t('directPortal.lookup.labels.zipCode')} value={lookup.serviceZipCode || zipCode || '—'} />
                <InfoRow label={t('directPortal.lookup.labels.estimate')} value={lookup.quoteAmountCents !== null && lookup.quoteAmountCents !== undefined ? currencyLabel(lookup.quoteAmountCents, lookup.quoteCurrencyCode, i18n.resolvedLanguage) : '—'} />
                <InfoRow label={t('directPortal.lookup.labels.preferredDate')} value={formatDate(lookup.preferredDate, i18n.resolvedLanguage)} />
                <InfoRow label={t('directPortal.lookup.labels.window')} value={lookup.preferredTimeWindow || '—'} />
                <InfoRow label={t('directPortal.lookup.labels.scheduled')} value={lookup.scheduledStartAt ? `${formatDateTime(lookup.scheduledStartAt, i18n.resolvedLanguage)}${lookup.scheduledEndAt ? ` → ${formatDateTime(lookup.scheduledEndAt, i18n.resolvedLanguage)}` : ''}` : '—'} />
                <InfoRow label={t('directPortal.lookup.labels.payment')} value={paymentLabel(lookup.paymentStatus, t)} />
              </div>
            </div>
          )}
        </SectionCard>

        <SectionCard title={t('directPortal.lookup.detailTitle')} eyebrow={t('directPortal.lookup.detailEyebrow')}>
          {!lookup ? (
            <EmptyState
              icon={ShieldCheck}
              title={t('directPortal.lookup.emptyTitle')}
              body={t('directPortal.lookup.emptyBody')}
            />
          ) : (
            <div className="space-y-4">
              <div className="rounded-2xl border border-veil/10 bg-surf-slate-950/80 p-4 text-sm leading-6 text-slate-700 dark:text-slate-300">
                <p>{t('directPortal.lookup.emailHelp')}</p>
                <p className="mt-2 text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('directPortal.lookup.emailLabel')}: <span className="text-fg-white normal-case tracking-normal">{maskedEmail || lookup.emailMasked || t('directPortal.lookup.emailHidden')}</span></p>
                {expiresAt && (
                  <p className="mt-2 text-xs text-fg-slate-muted">{t('directPortal.lookup.expiresAt')}: <span className="text-fg-white">{formatDateTime(expiresAt, i18n.resolvedLanguage)}</span></p>
                )}
              </div>

              <div className="flex flex-wrap gap-3">
                <button type="button" onClick={handleSendCode} disabled={busy} className="ox-explore-action ox-explore-action--primary disabled:cursor-not-allowed disabled:opacity-85" data-track="ui.274fdc7e8e.9">
                  {sending ? t('directPortal.lookup.actions.sendingCode') : t('directPortal.lookup.actions.sendCode')}
                </button>
                <Link to="/direct/request-quote" className="ox-explore-action ox-explore-action--secondary">
                  {t('homePage.company.requestQuote')}
                </Link>
              </div>

              <Field label={t('directPortal.lookup.fields.code')}>
                <Input
                  inputMode="numeric"
                  value={verificationCode}
                  autoComplete="one-time-code" dir="ltr" disabled={busy}
                  onChange={(event) => setVerificationCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder={t('directPortal.lookup.placeholders.code')}
                  maxLength={6}
                />
              </Field>

              <button type="button" onClick={handleVerifyCode} disabled={busy || !challengeToken || verificationCode.length!==6} className="ox-explore-action ox-explore-action--primary disabled:cursor-not-allowed disabled:opacity-85" data-track="ui.274fdc7e8e.10">
                {verifying ? t('directPortal.lookup.actions.verifying') : t('directPortal.lookup.actions.unlock')}
              </button>

              {verifiedQuote ? (
                <div className="space-y-4 rounded-[24px] border border-line-emerald-500/55 bg-emerald-500/10 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Chip tone="emerald">{t('directPortal.lookup.verifiedLabel')}</Chip>
                    <Chip tone="orange">{verifiedQuote.referenceId}</Chip>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <InfoRow label={t('directPortal.lookup.labels.customerName')} value={`${verifiedQuote.firstName || ''} ${verifiedQuote.lastName || ''}`.trim() || '—'} />
                    <InfoRow label={t('directPortal.lookup.labels.email')} value={verifiedQuote.email || '—'} />
                    <InfoRow label={t('directPortal.lookup.labels.phone')} value={verifiedQuote.phone || '—'} />
                    <InfoRow label={t('directPortal.lookup.labels.contact')} value={verifiedQuote.preferredContactMethod || '—'} />
                    <InfoRow label={t('directPortal.lookup.labels.serviceAddress')} value={verifiedQuote.serviceAddress || '—'} />
                    <InfoRow label={t('directPortal.lookup.labels.details')} value={verifiedQuote.details || '—'} />
                  </div>
                  {verifiedQuote.photoAttachments?.length > 0 && (
                    <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
                      <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('directPortal.lookup.labels.attachments')}</div>
                      <div className="mt-3 grid gap-2 sm:grid-cols-2">
                        {verifiedQuote.photoAttachments.map((attachment, index) => (
                          attachment.url ? (
                            <a key={attachment.key || attachment.url || index} href={attachment.url} target="_blank" rel="noreferrer" className="rounded-2xl border border-veil/10 bg-surf-slate-950/80 p-3 text-sm text-slate-800 dark:text-slate-200 hover:border-line-orange-500/65" data-track="ui.274fdc7e8e.11">
                              <div className="font-medium text-fg-white">{attachment.name || t('directPortal.lookup.labels.attachment')}</div>
                              <div className="mt-1 text-xs text-fg-slate-muted">{attachment.type || 'file'}</div>
                            </a>
                          ) : (
                            <div key={attachment.key || index} className="rounded-2xl border border-veil/10 bg-surf-slate-950/80 p-3 text-sm text-slate-800 dark:text-slate-200">
                              <div className="font-medium text-fg-white">{attachment.name || t('directPortal.lookup.labels.attachment')}</div>
                              <div className="mt-1 text-xs text-fg-slate-muted">{attachment.type || 'file'}</div>
                            </div>
                          )
                        ))}
                      </div>
                    </div>
                  )}
                  {verifiedQuote.id && (
                    <div className="flex flex-wrap gap-3">
                      <Link to={`/direct/quotes/${verifiedQuote.id}`} className="inline-flex items-center justify-center gap-2 rounded-full bg-solid-orange px-5 py-3 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover">
                        {t('directPortal.lookup.actions.reviewQuote')} <ChevronRight size={16} />
                      </Link>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4 text-sm leading-6 text-fg-slate dark:text-slate-400">
                  {t('directPortal.lookup.lockedBody')}
                </div>
              )}
            </div>
          )}
        </SectionCard>
      </div>
    </DirectShell>
  );
}

function RequestSnapshot({ request }) {
  const { t, i18n } = useTranslation();

  if (!request) return null;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone="orange">{statusLabel(request.status, t)}</Chip>
        <Chip tone="blue">{paymentLabel(request.paymentStatus, t)}</Chip>
        {request.quoteAmountCents !== null && request.quoteAmountCents !== undefined && (
          <Chip tone="emerald">{currencyLabel(request.quoteAmountCents, request.quoteCurrencyCode, i18n.resolvedLanguage)}</Chip>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <InfoRow label={t('directPortal.lookup.labels.service')} value={request.serviceCategory} />
        <InfoRow label={t('directPortal.lookup.labels.location')} value={request.serviceLocation} />
        <InfoRow label={t('directPortal.lookup.labels.preferredDate')} value={formatDate(request.preferredDate, i18n.resolvedLanguage)} />
        <InfoRow label={t('directPortal.lookup.labels.window')} value={request.preferredTimeWindow || '—'} />
        <InfoRow label={t('directPortal.case.fields.scheduledStart')} value={formatDateTime(request.scheduledStartAt, i18n.resolvedLanguage)} />
        <InfoRow label={t('directPortal.case.fields.scheduledEnd')} value={formatDateTime(request.scheduledEndAt, i18n.resolvedLanguage)} />
      </div>
    </div>
  );
}

function InfoRow({ label, value }) {
  return (
    <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
      <div className="text-[11px] uppercase tracking-[0.18em] text-fg-slate-muted">{label}</div>
      <div className="mt-2 text-sm font-medium text-fg-white">{value || '—'}</div>
    </div>
  );
}

export function DirectQuoteDetailPage() {
  return <DirectCasePage mode="quote" />;
}

export function DirectBookingPage() {
  return <DirectCasePage mode="book" />;
}

export function DirectJobPage() {
  return <DirectCasePage mode="job" />;
}

export function DirectPaymentProofPage() {
  return <DirectCasePage mode="proof" />;
}

export function DirectPaymentReceiptPage() {
  return <DirectCasePage mode="receipt" />;
}

export function DirectChangePage() {
  return <DirectCasePage mode="change" />;
}

export function DirectHistoryPage() {
  const { t, i18n } = useTranslation();
  const [profile, setProfile] = useState(() => localizedDefaultProfile(t));
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error,setError]=useState(false),[attempt,setAttempt]=useState(0);

  useEffect(() => {
    let active = true;setLoading(true);setError(false);
    Promise.all([loadProfile(undefined, t), getDirectHistory()])
      .then(([nextProfile, data]) => {
        if (!active) return;
        setProfile(nextProfile);
        setHistory(Array.isArray(data?.requests) ? data.requests : []);
      })
      .catch(() => {
        if(active)setError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [attempt]);

  return (
    <DirectShell profile={profile} title={t('directPortal.history.title')} subtitle={t('directPortal.history.subtitle')} noIndex>
      {loading ? (
        <EmptyState icon={RefreshCw} title={t('directPortal.history.loadingTitle')} body={t('directPortal.history.loadingBody')} />
      ) : error ? (
        <div role="alert" className="ox-explore-state"><p>{t('directPortal.history.errors.load')}</p><button className="ox-explore-action ox-explore-action--primary" onClick={()=>setAttempt(n=>n+1)} data-track="ui.274fdc7e8e.45">{t('common.retry')}</button></div>
      ) : history.length === 0 ? (
        <EmptyState
          icon={FileText}
          title={t('directPortal.history.emptyTitle')}
          body={t('directPortal.history.emptyBody')}
          action={<Link to="/direct/request-quote" className="ox-explore-action ox-explore-action--primary">{t('homePage.company.requestQuote')}</Link>}
        />
      ) : (
        <div className="grid gap-4">
          {history.map((item) => (
            <Link key={item.id} to={`/direct/jobs/${item.id}`} className="rounded-[24px] border border-veil/10 bg-surf-slate-950/80 p-5 text-start transition hover:border-line-orange-500/65 hover:bg-surf-slate-950">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-lg font-semibold text-fg-white">{item.serviceCategory || item.companyName || t('directPortal.common.directRequest')}</div>
                  <div className="mt-1 text-sm text-fg-slate dark:text-slate-400">{item.serviceLocation || item.serviceCity || '—'}</div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Chip tone="blue">{statusLabel(item.status, t)}</Chip>
                  <Chip tone="emerald">{currencyLabel(item.quoteAmountCents, item.quoteCurrencyCode, i18n.resolvedLanguage)}</Chip>
                </div>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                <InfoRow label={t('directPortal.status.requested')} value={formatDateTime(item.createdAt, i18n.resolvedLanguage)} />
                <InfoRow label={t('directPortal.status.scheduled')} value={formatDateTime(item.scheduledStartAt, i18n.resolvedLanguage)} />
                <InfoRow label={t('directPortal.lookup.labels.payment')} value={paymentLabel(item.paymentStatus, t)} />
              </div>
            </Link>
          ))}
        </div>
      )}
    </DirectShell>
  );
}

export function DirectSupportPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const [profile, setProfile] = useState(() => localizedDefaultProfile(t));
  const [history, setHistory] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [request, setRequest] = useState(null);
  const [messages, setMessages] = useState([]);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const pendingMessageIdRef = useRef(null);
  const [listError,setListError]=useState(false),[detailError,setDetailError]=useState(false),[detailLoading,setDetailLoading]=useState(false);
  const sendLock=useRef(false);
  const startLifetime=useViewLifetime();
  const listSeqRef = useRef(0);
  const detailSeqRef = useRef(0);

  // Detail fetch is keyed by sequence so a superseded request never clobbers state.
  const loadDetail = async (requestId) => {
    const seq = ++detailSeqRef.current;
    setRequest(null);setMessages([]);setDetailError(false);setDetailLoading(Boolean(requestId));
    if (!requestId) {
      setRequest(null);
      setMessages([]);
      return;
    }
    try {
      const detail = await getDirectRequest(requestId);
      if (detailSeqRef.current !== seq) return;
      if(!detail?.request||String(detail.request.id)!==String(requestId))throw new Error('Mismatched request');
      setRequest(detail.request);
      setMessages(detail?.request?.messages || []);
    } catch {
      if (detailSeqRef.current !== seq) return;
      setDetailError(true);
    } finally {if(detailSeqRef.current===seq)setDetailLoading(false);}
  };

  const load = async () => {
    const seq = ++listSeqRef.current;
    setLoading(true);setListError(false);
    try {
      const [profileData, historyData] = await Promise.all([loadProfile(undefined, t), getDirectHistory()]);
      if (listSeqRef.current !== seq) return;
      setProfile(profileData);
      const requests = Array.isArray(historyData?.requests) ? historyData.requests : [];
      setHistory(requests);
      const chosen = requests.some(item=>String(item.id)===String(selectedId))?selectedId:requests.find((item) => ['new', 'reviewing', 'quoted', 'accepted', 'scheduled', 'started', 'waiting_customer'].includes(String(item.status || '').toLowerCase()))?.id || requests[0]?.id || null;
      setSelectedId(chosen);
      // The [selectedId] effect below fetches the detail; load() no longer
      // fetches it here so the detail is not fetched twice on mount.
      if (!chosen) {
        detailSeqRef.current += 1;
        setRequest(null);
        setMessages([]);
      }
    } catch {
      if (listSeqRef.current !== seq) return;
      setHistory([]);setSelectedId(null);setRequest(null);setMessages([]);setListError(true);
    } finally {
      if (listSeqRef.current === seq) setLoading(false);
    }
  };

  useEffect(() => { load(); return () => { listSeqRef.current += 1; detailSeqRef.current += 1; }; /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  useEffect(() => { loadDetail(selectedId); }, [selectedId]);

  const handleSend = async () => {
    const next = message.trim();
    if (!next || !selectedId || sendLock.current || detailLoading || String(request?.id)!==String(selectedId)) return;
    const current=startLifetime();const sendId=selectedId;sendLock.current=true;
    const clientMessageId = pendingMessageIdRef.current || createMessageRequestId();
    pendingMessageIdRef.current = clientMessageId;
    setSending(true);
    setSendError('');
    try {
      await sendDirectMessage(sendId, next, clientMessageId);
      if(!current())return;
      pendingMessageIdRef.current = null;
      setMessage('');
      await loadDetail(sendId);
    } catch (error) {
      if(!current())return;
      setSendError(t('directPortal.support.errors.send'));
      toast.error(error?.response?.data?.error || t('directPortal.support.errors.send'));
    } finally {
      sendLock.current=false;if(current())setSending(false);
    }
  };

  const chooseRequest=id=>{if(sendLock.current||id===selectedId)return;detailSeqRef.current++;setRequest(null);setMessages([]);setMessage('');setSendError('');pendingMessageIdRef.current=null;setSelectedId(id);};
  return (
    <DirectShell profile={profile} title={t('directPortal.support.title')} subtitle={t('directPortal.support.subtitle')} noIndex>
      <div className="grid gap-6 xl:grid-cols-[0.7fr_1.3fr]">
        <SectionCard title={t('directPortal.support.requestsTitle')} eyebrow={t('directPortal.support.eyebrow')} className="min-h-[28rem]">
          {loading ? (
            <div className="text-sm text-fg-slate dark:text-slate-400">{t('directPortal.common.loading')}</div>
          ) : listError ? <div role="alert" className="ox-explore-state"><p>{t('directPortal.support.errors.load')}</p><button className="ox-explore-action ox-explore-action--primary" onClick={load} data-track="ui.274fdc7e8e.46">{t('common.retry')}</button></div> : history.length === 0 ? (
            <EmptyState icon={MessageSquare} title={t('directPortal.support.emptyTitle')} body={t('directPortal.support.emptyBody')} />
          ) : (
            <div className="space-y-2">
              {history.map((item) => (
                <button key={item.id} type="button" onClick={() => chooseRequest(item.id)} disabled={sending} aria-pressed={String(selectedId)===String(item.id)} className={`w-full rounded-2xl border p-4 text-start transition ${String(selectedId) === String(item.id) ? 'border-line-orange-500/75 bg-orange-500/10' : 'border-veil/10 bg-veil/5 hover:border-veil/20'}`} data-track="ui.274fdc7e8e.12">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-fg-white">{item.serviceCategory || t('directPortal.common.directRequest')}</div>
                      <div className="mt-1 text-xs text-fg-slate-muted">{item.serviceLocation || item.serviceCity || '—'}</div>
                    </div>
                    <Chip tone="blue">{statusLabel(item.status, t)}</Chip>
                  </div>
                </button>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard title={request ? t('directPortal.support.requestNumber', { id: request.id, defaultValue: 'Request #{{id}}' }) : t('directPortal.support.chooseRequest')} eyebrow={t('directPortal.support.conversation')} className="min-h-[28rem]">
          {detailLoading ? (
            <p role="status">{t('common.loading')}</p>
          ) : detailError ? (
            <div role="alert" className="ox-explore-state"><p>{t('directPortal.case.errors.load')}</p><button className="ox-explore-action ox-explore-action--primary" onClick={()=>loadDetail(selectedId)} data-track="ui.274fdc7e8e.47">{t('common.retry')}</button></div>) : !request ? (
            <EmptyState icon={MessageSquare} title={t('directPortal.support.selectTitle')} body={t('directPortal.support.selectBody')} />
          ) : (
            <div className="space-y-4">
              <RequestSnapshot request={request} />
              <div className="rounded-[24px] border border-veil/10 bg-surf-slate-950/70 p-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-fg-white"><MessageSquare size={15} className="text-orange-800 dark:text-orange-300" /> {t('directPortal.support.messages')}</div>
                <div className="mt-4 max-h-[22rem] space-y-3 overflow-auto pr-1">
                  {messages.length === 0 ? (
                    <div className="text-sm text-fg-slate-muted">{t('directPortal.support.noMessages')}</div>
                  ) : (
                    messages.map((item) => (
                      <div key={item.id} className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-6 ${item.senderRole === 'customer' ? 'ms-auto bg-solid-orange text-on-solid' : 'bg-veil/5 text-slate-800 dark:text-slate-200'}`}>
                        <div>{item.message}</div>
                        <div className={`mt-2 text-[11px] ${item.senderRole === 'customer' ? 'text-fg-white/90' : 'text-fg-slate-muted'}`}>{formatDateTime(item.createdAt, i18n.resolvedLanguage)}</div>
                      </div>
                    ))
                  )}
                </div>
              </div>
              <div data-mobile-composer="dock" className="grid gap-3">
                <Field label={t('directPortal.support.messageLabel')}>
                  <Textarea rows={4} value={message} disabled={sending} onChange={(e) => { setMessage(e.target.value); if (sendError) { setSendError(''); pendingMessageIdRef.current = null; } }} placeholder={t('directPortal.support.messagePlaceholder')} />
                </Field>
                {sendError && <div role="alert" className="rounded-2xl border border-line-rose-400/65 bg-rose-500/10 p-3 text-sm text-rose-800 dark:text-rose-200"><div>{sendError}</div><button type="button" onClick={handleSend} disabled={sending || !message.trim()} className="mt-2 inline-flex items-center gap-2 font-semibold text-fg-white underline disabled:opacity-85" data-track="ui.274fdc7e8e.13"><RefreshCw size={14} /> {t('common.retry')}</button></div>}
                <div className="flex flex-wrap gap-3">
                  <button type="button" onClick={handleSend} disabled={sending || !message.trim()} className="ox-explore-action ox-explore-action--primary disabled:cursor-not-allowed disabled:opacity-85" data-track="ui.274fdc7e8e.14">
                    <Send size={15} /> {sending ? t('directPortal.support.sending') : t('directPortal.support.send')}
                  </button>
                  <Link to="/support/escalation" className="ox-explore-action ox-explore-action--secondary">
                    {t('directPortal.support.openEscalation')}
                  </Link>
                </div>
              </div>
            </div>
          )}
        </SectionCard>
      </div>
    </DirectShell>
  );
}

export function DirectAccountPage() {
  const { t } = useTranslation();
  const [profile, setProfile] = useState(() => localizedDefaultProfile(t));
  const [data, setData] = useState({ locations: [] });
  const [form, setForm] = useState({
    label: '',
    address_line1: '',
    address_line2: '',
    city: '',
    region: '',
    postal_code: '',
    country_code: 'US',
    notes: '',
    is_default: true,
  });
  const [editingId, setEditingId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error,setError]=useState(false),[saving,setSaving]=useState(false);
  const startLifetime=useViewLifetime();const lock=useRef(false);

  const load = async () => {
    const current=startLifetime();setLoading(true);setError(false);
    try {
      const [profileData, accountData] = await Promise.all([loadProfile(undefined, t), getDirectAccount()]);
      if(!current())return;
      setProfile(profileData);
      setData(accountData || { locations: [] });
    } catch {
      if(current()){setData({locations:[]});setError(true);}
    } finally {
      if(current())setLoading(false);
    }
  };

  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const save = async () => {
    if(lock.current||loading||error)return;
    if (!form.label.trim() || !form.address_line1.trim() || !form.city.trim()) {
      toast.error(t('directPortal.account.errors.required'));
      return;
    }
    const current=startLifetime();lock.current=true;setSaving(true);
    try {
      await saveDirectLocation(editingId, form);
      if(!current())return;
      toast.success(t('directPortal.account.messages.saved'));
      setEditingId(null);
      setForm({
        label: '',
        address_line1: '',
        address_line2: '',
        city: '',
        region: '',
        postal_code: '',
        country_code: 'US',
        notes: '',
        is_default: true,
      });
      await load();
    } catch (error) {
      if(current())toast.error(error?.response?.data?.error || t('directPortal.account.errors.save'));
    }finally{lock.current=false;if(current())setSaving(false);}
  };

  const remove=async(location)=>{
    if(lock.current||loading||error)return;const current=startLifetime();lock.current=true;setSaving(true);
    try{await deleteDirectLocation(location.id);if(!current())return;if(editingId===location.id){setEditingId(null);setForm(previous=>({...previous,label:'',address_line1:'',address_line2:'',city:'',region:'',postal_code:'',notes:''}));}toast.success(t('directPortal.account.messages.deleted'));await load();}
    catch{if(current())toast.error(t('directPortal.account.errors.save'));}finally{lock.current=false;if(current())setSaving(false);}
  };
  const editLocation = (location) => {
    if(lock.current)return;
    setEditingId(location.id);
    setForm({
      label: location.label || '',
      address_line1: location.addressLine1 || '',
      address_line2: location.addressLine2 || '',
      city: location.city || '',
      region: location.region || '',
      postal_code: location.postalCode || '',
      country_code: location.countryCode || 'US',
      notes: location.notes || '',
      is_default: !!location.isDefault,
    });
  };

  return (
    <DirectShell profile={profile} title={t('directPortal.account.title')} subtitle={t('directPortal.account.subtitle')} noIndex>
      <div className="grid gap-6 xl:grid-cols-[0.8fr_1.2fr]">
        <SectionCard title={t('directPortal.account.savedLocations')} eyebrow={t('directPortal.account.eyebrow')}>
          {loading ? (
            <div className="text-sm text-fg-slate dark:text-slate-400">{t('directPortal.common.loading')}</div>
          ) : error?<div role="alert" className="ox-explore-state"><p>{t('directPortal.account.errors.load')}</p><button className="ox-explore-action ox-explore-action--primary" onClick={load} data-track="ui.274fdc7e8e.48">{t('common.retry')}</button></div> : (data.locations || []).length === 0 ? (
            <EmptyState icon={MapPin} title={t('directPortal.account.emptyTitle')} body={t('directPortal.account.emptyBody')} />
          ) : (
            <div className="space-y-2">
              {data.locations.map((location) => (
                <div key={location.id} className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="font-semibold text-fg-white">{location.label}{location.isDefault ? ` · ${t('directPortal.account.defaultLabel')}` : ''}</div>
                      <div className="mt-1 text-sm text-fg-slate dark:text-slate-400">{location.addressLine1}{location.addressLine2 ? `, ${location.addressLine2}` : ''}</div>
                      <div className="text-sm text-fg-slate dark:text-slate-400">{location.city}{location.region ? `, ${location.region}` : ''} {location.postalCode}</div>
                    </div>
                    <div className="flex gap-2">
                      <button type="button" onClick={() => editLocation(location)} disabled={saving} className="rounded-full border border-veil/10 bg-surf-slate-950/70 px-3 py-1.5 text-xs font-semibold text-fg-white" data-track="ui.274fdc7e8e.15">{t('directPortal.account.actions.edit')}</button>
                      <button type="button" onClick={() => remove(location)} disabled={saving} className="rounded-full border border-veil/10 bg-surf-slate-950/70 px-3 py-1.5 text-xs font-semibold text-fg-white" data-track="ui.274fdc7e8e.16">{t('directPortal.account.actions.delete')}</button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard title={editingId ? t('directPortal.account.editLocation') : t('directPortal.account.addLocation')} eyebrow={t('directPortal.account.profileEyebrow')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('directPortal.account.fields.label')} required><Input value={form.label} onChange={(e) => setForm((current) => ({ ...current, label: e.target.value }))} placeholder={t('directPortal.account.placeholders.label')} /></Field>
            <Field label={t('directPortal.account.fields.countryCode')}><Input value={form.country_code} onChange={(e) => setForm((current) => ({ ...current, country_code: e.target.value }))} placeholder="US" /></Field>
            <Field label={t('directPortal.account.fields.address')} required><AddressAutocomplete value={form.address_line1} onChange={(value) => setForm((current) => ({ ...current, address_line1: value }))} onSelect={(place) => setForm((current) => ({ ...current, address_line1: place.addressLine1 || place.display, address_line2: place.addressLine2 || current.address_line2, city: place.city || current.city, region: place.state || current.region, postal_code: place.zip || current.postal_code, country_code: place.country || current.country_code }))} inputClassName="w-full ox-explore-control direct-portal-control" autoComplete="street-address" ariaLabel={t('directPortal.account.fields.address')} /></Field>
            <Field label={t('directPortal.account.fields.addressLine2')}><Input value={form.address_line2} onChange={(e) => setForm((current) => ({ ...current, address_line2: e.target.value }))} /></Field>
            <Field label={t('directPortal.account.fields.city')} required><Input value={form.city} onChange={(e) => setForm((current) => ({ ...current, city: e.target.value }))} /></Field>
            <Field label={t('directPortal.account.fields.region')}><Input value={form.region} onChange={(e) => setForm((current) => ({ ...current, region: e.target.value }))} /></Field>
            <Field label={t('directPortal.account.fields.postalCode')}><Input value={form.postal_code} onChange={(e) => setForm((current) => ({ ...current, postal_code: e.target.value }))} /></Field>
            <Field label={t('directPortal.account.fields.defaultLocation')}>
              <Select value={form.is_default ? 'true' : 'false'} onChange={(e) => setForm((current) => ({ ...current, is_default: e.target.value === 'true' }))}>
                <option value="true">{t('directPortal.common.yes')}</option>
                <option value="false">{t('directPortal.common.no')}</option>
              </Select>
            </Field>
          </div>
          <div className="mt-4">
            <Field label={t('directPortal.account.fields.notes')}><Textarea rows={4} value={form.notes} onChange={(e) => setForm((current) => ({ ...current, notes: e.target.value }))} placeholder={t('directPortal.account.placeholders.notes')} /></Field>
          </div>
          <div className="mt-4 flex gap-3">
            <button type="button" onClick={save} disabled={saving||loading||error} className="ox-explore-action ox-explore-action--primary" data-track="ui.274fdc7e8e.17">{t('directPortal.account.actions.save')}</button>
            {editingId && (
              <button type="button" onClick={() => { setEditingId(null); setForm({ ...form, label: '', address_line1: '', address_line2: '', city: '', region: '', postal_code: '', notes: '' }); }} className="ox-explore-action ox-explore-action--secondary" data-track="ui.274fdc7e8e.18">
                {t('directPortal.account.actions.cancelEdit')}
              </button>
            )}
          </div>
        </SectionCard>
      </div>
    </DirectShell>
  );
}

function Timeline({ request }) {
  const { t } = useTranslation();
  const events = [
    'new',
    'reviewing',
    'quoted',
    'accepted',
    'scheduled',
    'en_route',
    'started',
    'waiting_customer',
    'completed',
    'closed',
  ];
  const currentIndex = Math.max(events.findIndex((key) => key === String(request?.status || 'new').toLowerCase()), 0);
  return (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
      {events.map((key, index) => (
        <div key={key} className={`rounded-2xl border p-3 text-center text-xs font-semibold uppercase tracking-[0.16em] ${index <= currentIndex ? 'border-line-orange-500/65 bg-orange-500/10 text-orange-800 dark:text-orange-200' : 'border-veil/10 bg-veil/5 text-fg-slate-muted'}`}>
          {statusLabel(key, t)}
        </div>
      ))}
    </div>
  );
}

function DirectCasePage({ mode }) {
  const { t, i18n } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [profile, setProfile] = useState(() => localizedDefaultProfile(t));
  const [request, setRequest] = useState(null);
  const [messages, setMessages] = useState([]);
  const [attachments, setAttachments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);
  const [loadError,setLoadError]=useState(false);
  const actionLock=useRef(false);
  const startLifetime=useViewLifetime();
  const beginAction=()=>{if(actionLock.current||loading||!request||String(request.id)!==String(id))return null;actionLock.current=true;setActionBusy(true);return startLifetime();};
  const endAction=current=>{actionLock.current=false;if(current())setActionBusy(false);};
  const [proofForm, setProofForm] = useState({
    paymentMethod: 'cash',
    paymentReference: '',
    proofLink: '',
    note: '',
  });
  const [scheduleForm, setScheduleForm] = useState({
    preferredDate: '',
    preferredTimeWindow: '',
    serviceAddress: '',
    serviceCity: '',
    onSiteContactName: '',
    onSiteContactPhone: '',
    accessNotes: '',
  });
  const [locationData, setLocationData] = useState({ locations: [] });
  const loadSeqRef = useRef(0);

  const load = async () => {
    const seq = ++loadSeqRef.current;
    const loadId = id;
    setLoading(true);setLoadError(false);setRequest(null);setAttachments([]);setMessages([]);
    try {
      const profileData = await loadProfile(undefined, t);
      if (loadSeqRef.current !== seq) return;
      setProfile(profileData);

      if (!loadId) {
        setLoading(false);
        return;
      }

      if (mode === 'book') {
        try {
          const accountData = await getDirectAccount();
          if (loadSeqRef.current !== seq) return;
          setLocationData(accountData || { locations: [] });
        } catch {
          // Saved locations are a convenience; the schedule form works without them.
        }
      }

      const detail = await getDirectRequest(loadId);
      // Ignore responses for a superseded record id (id changed mid-flight).
      if (loadSeqRef.current !== seq) return;
      const nextRequest = detail?.request || null;
      if(nextRequest&&String(nextRequest.id)!==String(loadId))throw new Error('Mismatched request');
      setRequest(nextRequest);
      setMessages(nextRequest?.messages || []);
      setAttachments(nextRequest?.proofAttachment?[nextRequest.proofAttachment]:[]);
      setScheduleForm({
        preferredDate: nextRequest?.preferredDate ? String(nextRequest.preferredDate).slice(0, 10) : '',
        preferredTimeWindow: nextRequest?.preferredTimeWindow || '',
        serviceAddress: nextRequest?.serviceAddress || '',
        serviceCity: nextRequest?.serviceCity || '',
        onSiteContactName: nextRequest?.onSiteContactName || '',
        onSiteContactPhone: nextRequest?.onSiteContactPhone || '',
        accessNotes: nextRequest?.accessNotes || '',
      });
      setProofForm({
        paymentMethod: normalizeDirectProvider(nextRequest?.paymentMethod) || 'cash',
        paymentReference: nextRequest?.paymentReference || '',
        proofLink: nextRequest?.proofLink || '',
        note: '',
      });
    } catch (error) {
      if (loadSeqRef.current !== seq) return;
      setLoadError(true);
    } finally {
      if (loadSeqRef.current === seq) setLoading(false);
    }
  };

  useEffect(() => { load(); return () => { loadSeqRef.current += 1; }; /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [id, mode]);

  const header = useMemo(() => {
    switch (mode) {
      case 'quote': return { title: t('directPortal.case.headers.quote.title'), subtitle: t('directPortal.case.headers.quote.subtitle') };
      case 'book': return { title: t('directPortal.case.headers.book.title'), subtitle: t('directPortal.case.headers.book.subtitle') };
      case 'job': return { title: t('directPortal.case.headers.job.title'), subtitle: t('directPortal.case.headers.job.subtitle') };
      case 'proof': return { title: t('directPortal.case.headers.proof.title'), subtitle: t('directPortal.case.headers.proof.subtitle') };
      // Payment confirmation is an operations action. Customers can inspect
      // or update their proof here, while staff confirm it in the admin
      // portal through the manage_operations-gated endpoint.
      case 'receipt': return { title: t('directPortal.case.headers.proof.title'), subtitle: t('directPortal.case.headers.proof.subtitle') };
      case 'change': return { title: t('directPortal.case.headers.change.title'), subtitle: t('directPortal.case.headers.change.subtitle') };
      default: return { title: t('directPortal.common.directRequest'), subtitle: t('directPortal.case.headers.default.subtitle') };
    }
  }, [mode, t]);

  const saveSchedule = async () => {
    if (!id) return;
    if (!scheduleForm.preferredDate || !scheduleForm.preferredTimeWindow.trim() || !scheduleForm.serviceAddress.trim()) {
      toast.error(t('directPortal.case.errors.scheduleRequired'));
      return;
    }
    const current=beginAction();if(!current)return;
    try {
      const { request: updated } = await scheduleDirectRequest(id, scheduleForm);
      if(!current())return;
      setRequest(updated);
      toast.success(t('directPortal.case.messages.scheduleSaved'));
      navigate(`/direct/jobs/${id}`);
    } catch (error) {
      toast.error(error?.response?.data?.error || t('directPortal.case.errors.saveSchedule'));
    } finally {
      endAction(current);
    }
  };

  const saveChange = async (action = 'reschedule') => {
    if (!id) return;
    if (action === 'reschedule' && (!scheduleForm.preferredDate || !scheduleForm.preferredTimeWindow.trim())) {
      toast.error(t('directPortal.case.errors.rescheduleRequired'));
      return;
    }
    const current=beginAction();if(!current)return;
    try {
      const { request: updated } = await changeDirectRequest(id, { ...scheduleForm, action });
      if(!current())return;
      setRequest(updated);
      toast.success(action === 'cancel' ? t('directPortal.case.messages.cancelled') : t('directPortal.case.messages.updated'));
      if (action === 'cancel') navigate('/direct/history');
    } catch (error) {
      toast.error(error?.response?.data?.error || t('directPortal.case.errors.update'));
    } finally {
      endAction(current);
    }
  };

  const canAccept=Boolean(request)&&['quoted','contacted'].includes(request.status)&&request.quoteAmountCents!=null;
  const accept = async () => {
    if (!id||!canAccept) return;
    const current=beginAction();if(!current)return;
    try {
      const { request: updated } = await acceptDirectRequest(id);
      if(!current())return;
      setRequest(updated);
      toast.success(t('directPortal.case.messages.quoteAccepted'));
      navigate(`/direct/book/${id}`);
    } catch (error) {
      toast.error(error?.response?.data?.error || t('directPortal.case.errors.acceptQuote'));
    } finally {
      endAction(current);
    }
  };

  const reject = async () => {
    if (!id) return;
    // window.prompt returns null on Cancel/Escape: abort entirely. An empty
    // reason also aborts; declining requires an explicit reason.
    const reason = window.prompt(t('directPortal.case.prompts.declineReason'));
    if (reason === null || reason.trim() === '') return;
    const current=beginAction();if(!current)return;
    try {
      const { request: updated } = await changeDirectRequest(id, { action: 'cancel', reason: reason.trim() });
      if(!current())return;
      setRequest(updated);
      toast.success(t('directPortal.case.messages.declined'));
      navigate('/direct/history');
    } catch (error) {
      toast.error(error?.response?.data?.error || t('directPortal.case.errors.declineQuote'));
    } finally {
      endAction(current);
    }
  };

  const handleProofUpload = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !id) return;
    const current=beginAction();if(!current)return;
    try {
      const response = await uploadDirectAsset(file, { purpose: 'payment-proof', requestId: id });
      if(!current()||!response?.attachment)return;
      setAttachments([response.attachment]);
      setProofForm((current) => ({ ...current, proofLink: response.attachment?.url || current.proofLink }));
      toast.success(t('directPortal.case.messages.proofUploaded'));
    } catch (error) {
      if(current())toast.error(error?.response?.data?.error || t('directPortal.case.errors.uploadProof'));
    } finally { endAction(current); }
  };

  const submitProof = async () => {
    if (!id) return;
    const hasProofDetail = proofForm.paymentReference.trim() || proofForm.proofLink.trim() || attachments.length > 0;
    if (!hasProofDetail) {
      toast.error(t('directPortal.case.errors.proofRequired'));
      return;
    }
    const current=beginAction();if(!current)return;
    try {
      const { request: updated } = await submitDirectProof(id, {
        ...proofForm,
        confirmationCode:proofForm.paymentReference.trim()||undefined,
        proofAttachment: attachments[0] || null,
      });
      if(!current())return;
      setRequest(updated);
      toast.success(t('directPortal.case.messages.proofSaved'));
      navigate(`/direct/payments/${id}`);
    } catch (error) {
      toast.error(error?.response?.data?.error || t('directPortal.case.errors.saveProof'));
    } finally {
      endAction(current);
    }
  };

  const canPayWithCredit = Boolean(request)
    && ['accepted', 'scheduled'].includes(request.status)
    && ['unpaid', 'proof_submitted'].includes(request.paymentStatus)
    && supportsDirectCreditCurrency(request.quoteCurrencyCode)
    && Number.isSafeInteger(Number(request.quoteAmountCents)) && Number(request.quoteAmountCents) > 0;
  const payWithCredit = async () => {
    if (!id||!canPayWithCredit) return;
    const current=beginAction();if(!current)return;
    try {
      const result = await payDirectWithCredit(id);
      if(!current())return;
      const { request: refreshed } = await getDirectRequest(id);
      if(!current())return;
      setRequest(refreshed);
      toast.success(result?.recordPending
        ? t('directPortal.case.messages.creditPaidPending')
        : t('directPortal.case.messages.creditPaid'));
    } catch (error) {
      toast.error(error?.response?.data?.error || t('directPortal.case.errors.creditPay'));
    } finally {
      endAction(current);
    }
  };

  const locationOptions = Array.isArray(locationData.locations) ? locationData.locations : [];

  const title = header.title;
  const subtitle = header.subtitle;

  return (
    <DirectShell profile={profile} title={title} subtitle={subtitle} noIndex>
      {loading ? (
        <EmptyState icon={RefreshCw} title={t('directPortal.common.loading')} body={t('directPortal.case.loadingBody')} />
      ) : loadError ? (
        <div role="alert" className="ox-explore-state"><p>{t('directPortal.case.errors.load')}</p><button type="button" className="ox-explore-action ox-explore-action--primary" onClick={load} data-track="ui.274fdc7e8e.49">{t('common.retry')}</button></div>
      ) : !request ? (
        <EmptyState icon={Package} title={t('directPortal.case.emptyTitle')} body={t('directPortal.case.emptyBody')} action={<Link to="/direct/request-quote" className="ox-explore-action ox-explore-action--primary">{t('homePage.company.requestQuote')}</Link>} />
      ) : (
        <div className="grid gap-6 xl:grid-cols-[1.05fr_0.95fr]">
          <SectionCard title={request.serviceCategory || request.companyName || t('directPortal.common.directRequest')} eyebrow={t('directPortal.case.caseNumber', { id: request.id, defaultValue: 'Case #{{id}}' })}>
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <Chip tone="orange">{statusLabel(request.status, t)}</Chip>
                <Chip tone="blue">{paymentLabel(request.paymentStatus, t)}</Chip>
                {request.quoteAmountCents !== null && request.quoteAmountCents !== undefined && (
                  <Chip tone="emerald">{currencyLabel(request.quoteAmountCents, request.quoteCurrencyCode, i18n.resolvedLanguage)}</Chip>
                )}
              </div>
              <RequestSnapshot request={request} />
              <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
                <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('directPortal.lookup.labels.details')}</div>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-7 text-slate-700 dark:text-slate-300">{request.details || t('directPortal.case.noDescription')}</p>
              </div>
              {request.accessNotes && (
                <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
                  <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('directPortal.case.fields.accessNotes')}</div>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-7 text-slate-700 dark:text-slate-300">{request.accessNotes}</p>
                </div>
              )}
              {Array.isArray(request.photoAttachments) && request.photoAttachments.length > 0 && (
                <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
                  <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('directPortal.request.sections.photos')}</div>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {request.photoAttachments.map((attachment, index) => (
                      attachment.url ? (
                        <a key={attachment.key || attachment.url || index} href={attachment.url} target="_blank" rel="noreferrer" className="rounded-2xl border border-veil/10 bg-surf-slate-950/80 p-3 text-sm text-slate-800 dark:text-slate-200 hover:border-line-orange-500/65" data-track="ui.274fdc7e8e.19">
                          <div className="font-medium text-fg-white">{attachment.name || t('directPortal.case.photo')}</div>
                          <div className="mt-1 text-xs text-fg-slate-muted">{attachment.type || t('directPortal.lookup.labels.attachment')}</div>
                        </a>
                      ) : (
                        <div key={attachment.key || index} className="rounded-2xl border border-veil/10 bg-surf-slate-950/80 p-3 text-sm text-slate-800 dark:text-slate-200">
                          <div className="font-medium text-fg-white">{attachment.name || t('directPortal.case.photo')}</div>
                          <div className="mt-1 text-xs text-fg-slate-muted">{attachment.type || t('directPortal.lookup.labels.attachment')}</div>
                        </div>
                      )
                    ))}
                  </div>
                </div>
              )}

              <Timeline request={request} />


            </div>
          </SectionCard>

          <SectionCard title={t('directPortal.case.actionsTitle')} eyebrow={t('directPortal.case.manageEyebrow')}>
            {mode === 'book' && (
              <div className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t('directPortal.lookup.labels.preferredDate')} required><Input type="date" value={scheduleForm.preferredDate} onChange={(e) => setScheduleForm((current) => ({ ...current, preferredDate: e.target.value }))} /></Field>
                  <Field label={t('directPortal.lookup.labels.window')} required><Input value={scheduleForm.preferredTimeWindow} onChange={(e) => setScheduleForm((current) => ({ ...current, preferredTimeWindow: e.target.value }))} placeholder={t('directPortal.case.placeholders.timeWindow')} /></Field>
                  <Field label={t('directPortal.lookup.labels.serviceAddress')} required><AddressAutocomplete value={scheduleForm.serviceAddress} onChange={(value) => setScheduleForm((current) => ({ ...current, serviceAddress: value }))} onSelect={(place) => setScheduleForm((current) => ({ ...current, serviceAddress: place.addressLine1 || place.display, serviceCity: place.city || current.serviceCity }))} inputClassName="w-full ox-explore-control direct-portal-control" autoComplete="street-address" ariaLabel={t('directPortal.lookup.labels.serviceAddress')} /></Field>
                  <Field label={t('directPortal.request.fields.serviceCity')}><Input value={scheduleForm.serviceCity} onChange={(e) => setScheduleForm((current) => ({ ...current, serviceCity: e.target.value }))} /></Field>
                  <Field label={t('directPortal.case.fields.onSiteContact')}><Input value={scheduleForm.onSiteContactName} onChange={(e) => setScheduleForm((current) => ({ ...current, onSiteContactName: e.target.value }))} /></Field>
                  <Field label={t('directPortal.case.fields.contactPhone')}><Input value={scheduleForm.onSiteContactPhone} onChange={(e) => setScheduleForm((current) => ({ ...current, onSiteContactPhone: e.target.value }))} /></Field>
                </div>
                <Field label={t('directPortal.case.fields.accessNotes')}><Textarea rows={4} value={scheduleForm.accessNotes} onChange={(e) => setScheduleForm((current) => ({ ...current, accessNotes: e.target.value }))} /></Field>
                <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4 text-sm text-fg-slate dark:text-slate-400">
                  {t('directPortal.case.savedLocationHelp')}
                  {locationOptions.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {locationOptions.map((location) => (
                        <button key={location.id} type="button" onClick={() => setScheduleForm((current) => ({ ...current, serviceAddress: location.addressLine1, serviceCity: location.city, accessNotes: location.notes || current.accessNotes }))} className="rounded-full border border-veil/10 bg-surf-slate-950/70 px-3 py-1.5 text-xs font-semibold text-fg-white" data-track="ui.274fdc7e8e.28">
                          {location.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <button type="button" onClick={saveSchedule} disabled={actionBusy} className="ox-explore-action ox-explore-action--primary disabled:cursor-not-allowed disabled:opacity-85" data-track="ui.274fdc7e8e.22">{t('directPortal.case.actions.saveSchedule')}</button>
              </div>
            )}

            {mode === 'proof' && (
              <div className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t('directPortal.case.fields.paymentMethod')}><Select value={proofForm.paymentMethod} onChange={(e) => setProofForm((current) => ({ ...current, paymentMethod: normalizeDirectProvider(e.target.value) }))}><option value="cash">{t('directPortal.case.paymentMethods.cash')}</option><option value="bank_transfer">{t('directPortal.case.paymentMethods.bankTransfer')}</option><option value="other">{t('directPortal.request.serviceCategories.other')}</option></Select></Field>
                  <Field label={t('directPortal.case.fields.receiptNumber')}><Input value={proofForm.paymentReference} onChange={(e) => setProofForm((current) => ({ ...current, paymentReference: e.target.value }))} /></Field>
                </div>
                <Field label={t('directPortal.case.fields.proofLink')}><Input value={proofForm.proofLink} onChange={(e) => setProofForm((current) => ({ ...current, proofLink: e.target.value }))} placeholder={t('directPortal.case.placeholders.proofLink')} /></Field>
                <Field label={t('directPortal.case.fields.uploadReceipt')}><Input type="file" accept="image/*,application/pdf" disabled={actionBusy} onChange={handleProofUpload} /></Field>
                <Field label={t('directPortal.case.fields.note')}><Textarea rows={4} value={proofForm.note} onChange={(e) => setProofForm((current) => ({ ...current, note: e.target.value }))} /></Field>
                {attachments.length > 0 && (
                  <div className="space-y-2">
                    {attachments.map((attachment, index) => (
                      attachment.url ? (
                        <a key={attachment.key || attachment.url || index} href={attachment.url} target="_blank" rel="noreferrer" className="block rounded-2xl border border-veil/10 bg-veil/5 p-3 text-sm text-slate-800 dark:text-slate-200" data-track="ui.274fdc7e8e.29">
                          {attachment.name || t('directPortal.case.receiptAttachment')}
                        </a>
                      ) : (
                        <div key={attachment.key || index} className="block rounded-2xl border border-veil/10 bg-veil/5 p-3 text-sm text-slate-800 dark:text-slate-200">
                          {attachment.name || t('directPortal.case.receiptAttachment')}
                        </div>
                      )
                    ))}
                  </div>
                )}
                <div className="ox-explore-toolbar"><button type="button" onClick={submitProof} disabled={actionBusy} className="ox-explore-action ox-explore-action--primary disabled:cursor-not-allowed disabled:opacity-85" data-track="ui.274fdc7e8e.24">{t('directPortal.case.actions.submitProof')}</button>{canPayWithCredit&&<button type="button" onClick={payWithCredit} disabled={actionBusy} className="ox-explore-action ox-explore-action--secondary disabled:cursor-not-allowed disabled:opacity-85" data-track="ui.274fdc7e8e.23" data-track-private>{t('directPortal.case.actions.payWithCredit')}</button>}</div>
              </div>
            )}

            {mode === 'receipt' && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4 text-sm leading-6 text-slate-700 dark:text-slate-300">
                  {t('directPortal.case.fields.paymentStatus')}: <strong className="text-fg-white">{paymentLabel(request.paymentStatus, t)}</strong>
                  <br />
                  {t('directPortal.case.fields.proofReceived')}: <strong className="text-fg-white">{request.proofReceivedAt ? formatDateTime(request.proofReceivedAt, i18n.resolvedLanguage) : t('directPortal.case.notYet')}</strong>
                  <br />
                  {t('directPortal.thanks.referenceLabel')}: <strong className="text-fg-white">{request.paymentReference || '—'}</strong>
                  <p className="mt-3 text-fg-slate dark:text-slate-400">{t('directPortal.case.currentStatusSuffix')}</p>
                </div>
                <div className="flex flex-wrap gap-3">
                  <Link to={`/direct/payments/${id}/proof`} className="ox-explore-action ox-explore-action--primary">{t('directPortal.case.actions.openProofUpload')}</Link>
                </div>
              </div>
            )}

            {mode === 'change' && (
              <div className="space-y-4">
                <Field label={t('directPortal.case.fields.changeReason')}><Textarea rows={4} value={scheduleForm.accessNotes} onChange={(e) => setScheduleForm((current) => ({ ...current, accessNotes: e.target.value }))} placeholder={t('directPortal.case.placeholders.changeReason')} /></Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t('directPortal.case.fields.newDate')}><Input type="date" value={scheduleForm.preferredDate} onChange={(e) => setScheduleForm((current) => ({ ...current, preferredDate: e.target.value }))} /></Field>
                  <Field label={t('directPortal.case.fields.newWindow')}><Input value={scheduleForm.preferredTimeWindow} onChange={(e) => setScheduleForm((current) => ({ ...current, preferredTimeWindow: e.target.value }))} /></Field>
                </div>
                <div className="flex flex-wrap gap-3">
                  <button type="button" onClick={() => saveChange('reschedule')} disabled={actionBusy} className="ox-explore-action ox-explore-action--primary" data-track="ui.274fdc7e8e.31">{t('directPortal.case.actions.reschedule')}</button>
                  <button type="button" onClick={() => saveChange('cancel')} disabled={actionBusy} className="ox-explore-action ox-explore-action--secondary" data-track="ui.274fdc7e8e.32">{t('directPortal.case.actions.cancel')}</button>
                </div>
              </div>
            )}

            {mode === 'quote' && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4 text-sm leading-6 text-slate-700 dark:text-slate-300">
                  {t('directPortal.case.quoteReviewBody')}
                </div>
                <div className="flex flex-wrap gap-3">
                  <button type="button" onClick={accept} disabled={actionBusy||!canAccept} className="ox-explore-action ox-explore-action--primary" data-track="ui.274fdc7e8e.33">{t('directPortal.case.actions.acceptQuote')}</button>
                  <button type="button" onClick={reject} disabled={actionBusy} className="ox-explore-action ox-explore-action--secondary" data-track="ui.274fdc7e8e.34">{t('directPortal.case.actions.decline')}</button>
                  <Link to={`/direct/jobs/${id}/change`} className="ox-explore-action ox-explore-action--secondary">{t('directPortal.case.actions.askForChanges')}</Link>
                </div>
              </div>
            )}

            {mode === 'job' && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4 text-sm leading-6 text-slate-700 dark:text-slate-300">
                  {t('directPortal.case.currentStatusPrefix')} <strong className="text-fg-white">{statusLabel(request.status, t)}</strong>. {t('directPortal.case.currentStatusSuffix')}
                </div>
                <div className="flex flex-wrap gap-3">
                  <Link to={`/direct/jobs/${id}/change`} className="ox-explore-action ox-explore-action--primary">{t('directPortal.case.actions.requestChange')}</Link>
                  <Link to="/direct/support" className="ox-explore-action ox-explore-action--secondary">{t('directPortal.thanks.openSupport')}</Link>
                  <Link to={`/direct/payments/${id}/proof`} className="ox-explore-action ox-explore-action--secondary">{t('directPortal.case.actions.uploadProof')}</Link>
                </div>
                <Timeline request={request} />
              </div>
            )}
          </SectionCard>
        </div>
      )}
    </DirectShell>
  );
}

export default function DirectPortalPage({ view }) {
  const {user}=useAuth();
  const {id}=useParams();
  const [params]=useSearchParams();
  const actorScope=JSON.stringify([user?.id??null,currentAuthEpoch(),view,id??null]);
  if (view === 'landing') return <DirectLandingPage />;
  if (view === 'request') return <DirectQuoteRequestPage />;
  if (view === 'thanks') return <DirectQuoteThanksPage key={actorScope}/>;
  if (view === 'lookup') return <DirectPublicQuoteLookupPage key={JSON.stringify([actorScope,params.get('referenceId'),params.get('zipCode')])} />;
  if (view === 'quote') return <DirectQuoteDetailPage key={actorScope} />;
  if (view === 'book') return <DirectBookingPage key={actorScope} />;
  if (view === 'job') return <DirectJobPage key={actorScope} />;
  if (view === 'proof') return <DirectPaymentProofPage key={actorScope} />;
  if (view === 'receipt') return <DirectPaymentReceiptPage key={actorScope} />;
  if (view === 'history') return <DirectHistoryPage key={actorScope} />;
  if (view === 'support') return <DirectSupportPage key={actorScope} />;
  if (view === 'account') return <DirectAccountPage key={actorScope} />;
  if (view === 'change') return <DirectChangePage key={actorScope} />;
  return <DirectLandingPage />;
}
