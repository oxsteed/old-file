import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  DollarSign,
  Download,
  FileText,
  Loader2,
  Mail,
  MapPin,
  MessageSquare,
  Pencil,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Users,
  Wrench,
  TrendingUp,
  CheckCircle2,
  AlertTriangle,
  Clock3,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import SectionLoadError from '../components/SectionLoadError';
import { useAuth } from '../context/AuthContext';
import {
  confirmDirectProof,
  createDirectAdminCalendarBlock,
  deleteDirectAdminCalendarBlock,
  exportDirectAdminCalendar,
  getDirectAdminAssignees,
  getDirectAdminCalendarAudit,
  getDirectAdminCustomer,
  getDirectAdminCalendarBlocks,
  getDirectAdminDashboard,
  getDirectAdminInbox,
  getDirectAdminReports,
  getDirectAdminRequest,
  getDirectAdminSettings,
  getDirectAdminTeam,
  updateDirectAdminCalendarBlock,
  updateDirectAdminRequest,
  updateDirectAdminSettings,
  sendDirectAdminTestEmail,
} from '../api/direct';

function useDefaultProfile() {
  const { t } = useTranslation();
  return useMemo(() => ({
    companyName: t('directAdminPortal.defaultCompanyName', { defaultValue: 'OxSteed' }),
    headline: t('directAdminPortal.defaultHeadline', { defaultValue: 'Food, tools, and local service work under one company.' }),
    minimumPriceCents: 10000,
    availabilityText: t('directAdminPortal.defaultAvailabilityText', { defaultValue: 'Monday through Thursday' }),
    baseCity: t('directAdminPortal.defaultBaseCity', { defaultValue: 'Springfield, OH' }),
    publicNote: t('directAdminPortal.defaultPublicNote', { defaultValue: 'Company-run service portal for customers who want a direct quote, a scheduled visit, and in-app proof/history.' }),
    serviceAreas: t('directAdminPortal.defaultServiceAreas', { returnObjects: true, defaultValue: ['Springfield', 'Dayton', 'Columbus', 'Beavercreek', 'Fairborn', 'Urbana'] }),
    tools: t('directAdminPortal.defaultTools', { returnObjects: true, defaultValue: [
      'Truck and hauling gear',
      'Power drill and bit set',
      'Ladders and step stools',
      'Pressure washer',
      'Hand tools and repair kit',
      'Measuring and layout tools',
      'Cleanup and janitorial supplies',
      'Phone and photo inspection kit',
    ] }),
    travelDays: t('directAdminPortal.defaultTravelDays', { returnObjects: true, defaultValue: ['Monday', 'Tuesday', 'Wednesday', 'Thursday'] }),
    travelCities: t('directAdminPortal.defaultTravelCities', { returnObjects: true, defaultValue: ['Springfield', 'Dayton', 'Columbus', 'Beavercreek', 'Fairborn', 'Urbana'] }),
  }), [t]);
}

const STATUS_OPTIONS = [
  'new',
  'reviewing',
  'quoted',
  'contacted',
  'accepted',
  'scheduled',
  'en_route',
  'started',
  'waiting_customer',
  'completed',
  'closed',
  'cancelled',
];

const PAYMENT_OPTIONS = ['unpaid', 'proof_submitted', 'confirmed', 'partially_paid', 'paid', 'disputed', 'refunded', 'cancelled'];

function currencyLabel(amountCents, currencyCode = 'USD') {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: String(currencyCode || 'USD').toUpperCase(),
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Number(amountCents || 0) / 100);
  } catch {
    return `$${(Number(amountCents || 0) / 100).toFixed(2)}`;
  }
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

const STATUS_I18N = {
  new: ['directAdminPortal.statusNew', 'Requested'],
  reviewing: ['directAdminPortal.statusReviewing', 'Reviewing'],
  quoted: ['directAdminPortal.statusQuoted', 'Quoted'],
  contacted: ['directAdminPortal.statusContacted', 'Contacted'],
  accepted: ['directAdminPortal.statusAccepted', 'Accepted'],
  scheduled: ['directAdminPortal.statusScheduled', 'Scheduled'],
  en_route: ['directAdminPortal.statusEnRoute', 'En route'],
  started: ['directAdminPortal.statusStarted', 'Started'],
  waiting_customer: ['directAdminPortal.statusWaitingCustomer', 'Waiting'],
  completed: ['directAdminPortal.statusCompleted', 'Completed'],
  closed: ['directAdminPortal.statusClosed', 'Closed'],
  cancelled: ['directAdminPortal.statusCancelled', 'Cancelled'],
};

function statusLabel(status, t) {
  const key = String(status || 'new').toLowerCase();
  const entry = STATUS_I18N[key];
  if (entry && t) return t(entry[0], { defaultValue: entry[1] });
  if (entry) return entry[1];
  return status || (t ? t('directAdminPortal.statusNew', { defaultValue: 'Requested' }) : 'Requested');
}

const PAYMENT_I18N = {
  unpaid: ['directAdminPortal.paymentUnpaid', 'Unpaid'],
  proof_submitted: ['directAdminPortal.paymentProofSubmitted', 'Proof submitted'],
  confirmed: ['directAdminPortal.paymentConfirmed', 'Confirmed'],
  partially_paid: ['directAdminPortal.paymentPartiallyPaid', 'Partially paid'],
  paid: ['directAdminPortal.paymentPaid', 'Paid'],
  disputed: ['directAdminPortal.paymentDisputed', 'Disputed'],
  refunded: ['directAdminPortal.paymentRefunded', 'Refunded'],
  cancelled: ['directAdminPortal.paymentCancelled', 'Cancelled'],
};

function paymentLabel(status, t) {
  const key = String(status || 'unpaid').toLowerCase();
  const entry = PAYMENT_I18N[key] || PAYMENT_I18N.unpaid;
  if (t) return t(entry[0], { defaultValue: entry[1] });
  return entry[1];
}

function statusTone(status) {
  const key = String(status || 'new').toLowerCase();
  if (['completed', 'closed'].includes(key)) return 'bg-emerald-500/15 text-fg-emerald border-line-emerald-500/55';
  if (['scheduled', 'accepted'].includes(key)) return 'bg-orange-500/15 text-fg-orange border-line-orange-500/55';
  if (['en_route', 'started'].includes(key)) return 'bg-sky-500/15 text-fg-sky border-line-sky-500/55';
  if (['reviewing', 'waiting_customer'].includes(key)) return 'bg-violet-500/15 text-fg-violet border-line-violet-500/55';
  if (key === 'cancelled') return 'bg-gray-500/15 text-fg-gray border-gray-500/20';
  return 'bg-blue-500/15 text-fg-blue border-line-blue-500/55';
}

function SectionCard({ title, eyebrow, children, className = '' }) {
  return (
    <section className={`rounded-[28px] border border-veil/10 bg-surf-slate-950/80 p-5 shadow-sm ${className}`}>
      {eyebrow && <div className="text-[11px] font-semibold uppercase tracking-[0.24em] text-fg-orange">{eyebrow}</div>}
      <h2 className="mt-2 text-2xl font-semibold text-fg-white">{title}</h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Field({ label, children, hint, required = false }) {
  return (
    <label className="grid gap-2">
      <span className="text-sm font-semibold text-fg-slate-strong">{label}{required ? ' *' : ''}</span>
      {children}
      {hint && <span className="text-xs leading-5 text-fg-slate-muted">{hint}</span>}
    </label>
  );
}

function Input(props) {
  return <input {...props} className={`w-full rounded-2xl border border-veil/10 bg-surf-slate-950/80 px-4 py-3 text-sm text-fg-white outline-none placeholder:text-fg-slate-muted focus:border-line-orange-500/85 ${props.className || ''}`} />;
}

function Select(props) {
  return <select {...props} className={`w-full rounded-2xl border border-veil/10 bg-surf-slate-950/80 px-4 py-3 text-sm text-fg-white outline-none focus:border-line-orange-500/85 ${props.className || ''}`} />;
}

function Textarea(props) {
  return <textarea {...props} className={`w-full rounded-2xl border border-veil/10 bg-surf-slate-950/80 px-4 py-3 text-sm text-fg-white outline-none placeholder:text-fg-slate-muted focus:border-line-orange-500/85 ${props.className || ''}`} />;
}

function Chip({ children, tone = 'default' }) {
  const tones = {
    default: 'bg-veil/5 text-fg-slate-strong border-veil/10',
    blue: 'bg-sky-500/10 text-fg-sky-strong border-line-sky-500/55',
    orange: 'bg-orange-500/10 text-fg-orange-strong border-line-orange-500/55',
    emerald: 'bg-emerald-500/10 text-fg-emerald-strong border-line-emerald-500/55',
    violet: 'bg-violet-500/10 text-fg-violet-strong border-line-violet-500/55',
  };
  return <span className={`inline-flex items-center rounded-full border px-3 py-1.5 text-xs font-semibold ${tones[tone] || tones.default}`}>{children}</span>;
}

function AdminShell({ title, subtitle, profile, profileError, onRetryProfile, children, right }) {
  const { t } = useTranslation();
  const path = typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : '/direct/admin';
  return (
    <PageShell>
      <PageMeta title={title ? `${title} | OxSteed Direct Admin` : 'OxSteed Direct Admin'} description={subtitle || profile.publicNote || profile.headline} url={path} />
      <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="overflow-hidden rounded-[36px] border border-veil/10 bg-gradient-to-br from-surf-slate-950 via-surf-slate-950 to-surf-slate-900 shadow-[0_28px_80px_rgba(15,23,42,0.45)]">
          <div className="grid gap-6 px-5 py-6 lg:grid-cols-[1.1fr_0.9fr] lg:px-8 lg:py-8">
            <div className="space-y-4">
              <div className="inline-flex items-center gap-2 rounded-full border border-line-orange-500/60 bg-orange-500/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.22em] text-fg-orange-strong">
                {t('directAdminPortal.adminConsole', { defaultValue: 'Direct admin console' })}
              </div>
              <h1 className="max-w-4xl text-4xl font-semibold tracking-tight text-fg-white sm:text-5xl">{title}</h1>
              <p className="max-w-3xl text-base leading-7 text-fg-slate sm:text-lg">{subtitle}</p>
              <div className="flex flex-wrap gap-2">
                <Chip tone="orange">{t('directAdminPortal.minimumChip', { amount: `$${Math.round(profile.minimumPriceCents / 100)}`, defaultValue: '{{amount}} minimum' })}</Chip>
                <Chip tone="blue">{profile.availabilityText}</Chip>
                <Chip tone="emerald">{profile.baseCity}</Chip>
              </div>
            </div>
            <div className="rounded-[28px] border border-veil/10 bg-veil/5 p-5 backdrop-blur">
              {right}
            </div>
          </div>
        </div>
        {profileError && <div className="mt-6"><SectionLoadError compact onRetry={onRetryProfile} /></div>}
        <div className="mt-6">{children}</div>
      </div>
    </PageShell>
  );
}

function NoAccess() {
  const { t } = useTranslation();
  return (
    <div className="rounded-[28px] border border-veil/10 bg-surf-slate-950/80 p-8 text-center text-fg-slate">
      <ShieldCheck className="mx-auto text-fg-orange" size={32} />
      <h2 className="mt-4 text-2xl font-semibold text-fg-white">{t('directAdminPortal.accessOnly', { defaultValue: 'Direct admin access only' })}</h2>
      <p className="mt-2 text-sm leading-6 text-fg-slate-muted">{t('directAdminPortal.accessOnlyBody', { defaultValue: 'This section is reserved for OxSteed staff who can quote, dispatch, and confirm payments.' })}</p>
      <div className="mt-5 flex justify-center gap-3">
        <Link to="/dashboard" className="rounded-full bg-solid-orange px-4 py-2.5 text-sm font-semibold text-on-solid">{t('directAdminPortal.goToDashboard', { defaultValue: 'Go to dashboard' })}</Link>
        <Link to="/direct" className="rounded-full border border-veil/10 bg-veil/5 px-4 py-2.5 text-sm font-semibold text-fg-white">{t('directAdminPortal.viewDirectLanding', { defaultValue: 'View Direct landing' })}</Link>
      </div>
    </div>
  );
}

function MiniStat({ label, value, icon: Icon, tone = 'default' }) {
  const tones = {
    default: 'bg-veil/5 text-fg-white',
    orange: 'bg-orange-500/10 text-fg-orange-strong',
    blue: 'bg-sky-500/10 text-fg-sky-strong',
    emerald: 'bg-emerald-500/10 text-fg-emerald-strong',
    violet: 'bg-violet-500/10 text-fg-violet-strong',
  };
  return (
    <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
      <div className={`inline-flex rounded-xl p-2 ${tones[tone] || tones.default}`}><Icon size={16} /></div>
      <div className="mt-3 text-2xl font-semibold text-fg-white">{value}</div>
      <div className="mt-1 text-xs uppercase tracking-[0.2em] text-fg-slate-muted">{label}</div>
    </div>
  );
}

function RequestSnapshot({ request }) {
  const { t } = useTranslation();
  if (!request) return null;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <InfoRow label={t('directAdminPortal.snapshotService', { defaultValue: 'Service' })} value={request.serviceCategory} />
      <InfoRow label={t('directAdminPortal.snapshotLocation', { defaultValue: 'Location' })} value={request.serviceLocation || request.serviceCity} />
      <InfoRow label={t('directAdminPortal.snapshotRequested', { defaultValue: 'Requested' })} value={formatDateTime(request.createdAt)} />
      <InfoRow label={t('directAdminPortal.snapshotPreferredDate', { defaultValue: 'Preferred date' })} value={formatDate(request.preferredDate)} />
      <InfoRow label={t('directAdminPortal.snapshotStatus', { defaultValue: 'Status' })} value={statusLabel(request.status, t)} />
      <InfoRow label={t('directAdminPortal.snapshotPayment', { defaultValue: 'Payment' })} value={paymentLabel(request.paymentStatus, t)} />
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

function useDirectAdminProfile() {
  const defaultProfile = useDefaultProfile();
  const [profile, setProfile] = useState(defaultProfile);
  const [profileError, setProfileError] = useState(false);
  const [profileRetry, setProfileRetry] = useState(0);
  useEffect(() => {
    let active = true;
    getDirectAdminSettings()
      .then((data) => {
        if (!active) return;
        setProfileError(false);
        if (data?.settings) {
          setProfile((current) => ({
            ...defaultProfile,
            ...current,
            ...data.settings,
          }));
        }
      })
      // Default copy never silently stands in for saved settings
      // (D-3012); the shell warns and retry reruns this exact read.
      .catch(() => { if (active) setProfileError(true); });
    return () => { active = false; };
  }, [defaultProfile, profileRetry]);
  return [profile, setProfile, profileError, () => setProfileRetry((n) => n + 1)];
}

function useAdminAccess() {
  const { user, loading } = useAuth();
  const isStaff = user && ['admin', 'super_admin'].includes(user.role);
  return { user, loading, isStaff };
}

function useDirectRequestList({ status = '', search = '', page = 1 } = {}) {
  const { t } = useTranslation();
  const [requests, setRequests] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const requestIdRef = useRef(0);

  const load = async (next = { status, search, page }) => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setLoading(true);
    setError(false);
    try {
      const data = await getDirectAdminInbox({
        status: next.status || undefined,
        search: next.search || undefined,
        page: next.page || 1,
        limit: 20,
      });
      if (requestIdRef.current !== requestId) return;
      setRequests(Array.isArray(data?.requests) ? data.requests : []);
      setTotal(Number(data?.total || 0));
    } catch (err) {
      if (requestIdRef.current !== requestId) return;
      // Stale queue rows stay; failure never reads as no requests.
      setError(true);
    } finally {
      if (requestIdRef.current === requestId) setLoading(false);
    }
  };

  return { requests, total, loading, error, setRequests, setTotal, load };
}

function DirectAdminDashboardView() {
  const { t } = useTranslation();
  const [profile, , profileError, retryProfile] = useDirectAdminProfile();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    getDirectAdminDashboard()
      .then((next) => {
        if (active) {
          setData(next);
          setLastUpdated(new Date());
        }
      })
      .catch((error) => {
        if (active) {
          const message = t('directAdminPortal.dashboardLoadError', { defaultValue: 'Failed to load Direct dashboard' });
          setError(message);
          toast.error(message);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [reloadKey]);

  return (
    <AdminShell
      title={t('directAdminPortal.dashboardTitle', { defaultValue: 'Direct dashboard' })}
      subtitle={t('directAdminPortal.dashboardSubtitle', { defaultValue: 'Track the Direct intake pipeline, upcoming work, unpaid items, and urgent issues from one staff view.' })}
      profile={profile} profileError={profileError} onRetryProfile={retryProfile}
      right={(
        <div className="space-y-4">
          <div className="rounded-2xl border border-veil/10 bg-surf-slate-950/70 p-4 text-sm leading-6 text-fg-slate">
            {t('directAdminPortal.dashboardRight', { defaultValue: 'Use this console to quote work, schedule visits, review payment proof, and keep the customer record current.' })}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Link to="/direct/admin/inbox" className="rounded-2xl bg-solid-orange px-4 py-3 text-sm font-semibold text-on-solid text-center">{t('directAdminPortal.openInbox', { defaultValue: 'Open inbox' })}</Link>
            <Link to="/direct/admin/settings" className="rounded-2xl border border-veil/10 bg-veil/5 px-4 py-3 text-sm font-semibold text-fg-white text-center">{t('directAdminPortal.settings', { defaultValue: 'Settings' })}</Link>
          </div>
          <button type="button" onClick={() => setReloadKey((current) => current + 1)} disabled={loading} className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-veil/10 bg-veil/5 px-4 py-3 text-sm font-semibold text-fg-slate-strong transition hover:border-line-orange-500/75 disabled:opacity-85">
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> {loading ? t('directAdminPortal.refreshing', { defaultValue: 'Refreshing…' }) : t('directAdminPortal.refreshDashboard', { defaultValue: 'Refresh dashboard' })}
          </button>
        </div>
      )}
    >
      {error && data && <div className="mb-4"><SectionLoadError compact onRetry={() => setReloadKey((current) => current + 1)} /></div>}
      {loading && !data ? (
        <SectionCard title={t('directAdminPortal.loading', { defaultValue: 'Loading…' })} eyebrow={t('directAdminPortal.dashboardEyebrow', { defaultValue: 'Dashboard' })}>
          <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.fetchingData', { defaultValue: 'Fetching Direct operations data…' })}</div>
        </SectionCard>
      ) : error && !data ? (
        <SectionCard title={t('directAdminPortal.dashboardErrorTitle', { defaultValue: 'Direct dashboard unavailable' })} eyebrow={t('directAdminPortal.dashboardErrorEyebrow', { defaultValue: 'Recovery' })}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-fg-red-strong">{error}</p>
            <button type="button" onClick={() => setReloadKey((current) => current + 1)} className="rounded-xl border border-line-red-400/65 px-3 py-2 text-xs font-semibold text-fg-red-strong hover:bg-red-500/10">{t('directAdminPortal.retry', { defaultValue: 'Try again' })}</button>
          </div>
        </SectionCard>
      ) : (
        <div className="grid gap-4">
          {lastUpdated && <div className="text-right text-xs text-fg-slate">{t('directAdminPortal.updatedAt', { time: lastUpdated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), defaultValue: 'Updated {{time}}' })}</div>}
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-6">
            <MiniStat label={t('directAdminPortal.miniTotalRequests', { defaultValue: 'Total requests' })} value={data?.totals?.total_requests || 0} icon={ClipboardList} tone="blue" />
            <MiniStat label={t('directAdminPortal.miniIntake', { defaultValue: 'Intake' })} value={data?.totals?.intake_requests || 0} icon={Search} tone="violet" />
            <MiniStat label={t('directAdminPortal.miniQuoted', { defaultValue: 'Quoted' })} value={data?.totals?.quoted_requests || 0} icon={FileText} tone="orange" />
            <MiniStat label={t('directAdminPortal.miniScheduled', { defaultValue: 'Scheduled' })} value={data?.totals?.scheduled_requests || 0} icon={CalendarDays} tone="emerald" />
            <MiniStat label={t('directAdminPortal.miniActive', { defaultValue: 'Active' })} value={data?.totals?.active_requests || 0} icon={Clock3} tone="blue" />
            <MiniStat label={t('directAdminPortal.miniUnpaid', { defaultValue: 'Unpaid' })} value={data?.totals?.unpaid_requests || 0} icon={DollarSign} tone="orange" />
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <SectionCard title={t('directAdminPortal.upcomingWork', { defaultValue: 'Upcoming work' })} eyebrow={t('directAdminPortal.dispatchEyebrow', { defaultValue: 'Dispatch' })}>
              <div className="space-y-2">
                {(data?.upcoming || []).length === 0 ? (
                  <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.noUpcomingJobs', { defaultValue: 'No upcoming jobs yet.' })}</div>
                ) : data.upcoming.map((item) => (
                  <Link key={item.id} to={`/direct/admin/jobs/${item.id}`} className="block rounded-2xl border border-veil/10 bg-veil/5 p-4 transition hover:border-line-orange-500/65">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold text-fg-white">{item.first_name} {item.last_name}</div>
                        <div className="mt-1 text-sm text-fg-slate-muted">{item.service_category} · {item.service_city || item.service_location || '—'}</div>
                      </div>
                      <Chip tone="blue">{formatDateTime(item.scheduled_start_at)}</Chip>
                    </div>
                  </Link>
                ))}
              </div>
            </SectionCard>

            <SectionCard title={t('directAdminPortal.unpaidItems', { defaultValue: 'Unpaid items' })} eyebrow={t('directAdminPortal.paymentProofEyebrow', { defaultValue: 'Payment proof' })}>
              <div className="space-y-2">
                {(data?.unpaid || []).length === 0 ? (
                  <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.noPaymentIssues', { defaultValue: 'No payment issues right now.' })}</div>
                ) : data.unpaid.map((item) => (
                  <Link key={item.id} to={`/direct/admin/payments/${item.id}`} className="block rounded-2xl border border-veil/10 bg-veil/5 p-4 transition hover:border-line-orange-500/65">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold text-fg-white">{item.first_name} {item.last_name}</div>
                        <div className="mt-1 text-sm text-fg-slate-muted">{item.service_category} · {item.service_location || '—'}</div>
                      </div>
                      <Chip tone={item.payment_status === 'proof_submitted' ? 'violet' : 'orange'}>{item.payment_status || 'unpaid'}</Chip>
                    </div>
                  </Link>
                ))}
              </div>
            </SectionCard>
          </div>
        </div>
      )}
    </AdminShell>
  );
}

const EMPTY_INBOX_DRAFT = { status: 'new', admin_notes: '', quote_amount_cents: '', payment_status: 'unpaid' };

function DirectAdminInboxView() {
  const { t } = useTranslation();
  const [profile, , profileError, retryProfile] = useDirectAdminProfile();
  const [searchParams, setSearchParams] = useSearchParams();
  const status = searchParams.get('status') || '';
  const query = searchParams.get('q') || '';
  const page = Number(searchParams.get('page') || '1');
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(false);
  const [detailRetry, setDetailRetry] = useState(0);
  const detailForRef = useRef(null);
  const [draft, setDraft] = useState({ ...EMPTY_INBOX_DRAFT });
  const [saving, setSaving] = useState(false);
  const list = useDirectRequestList({ status, search: query, page });
  const updateSearch = (updates) => {
    const next = new URLSearchParams(searchParams);
    Object.entries(updates).forEach(([key, value]) => {
      if (value === null || value === undefined || value === '') next.delete(key);
      else next.set(key, String(value));
    });
    setSearchParams(next);
  };

  useEffect(() => {
    list.load({ status, search: query, page });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, query, page]);

  useEffect(() => {
    if (list.loading) return;
    if (!selectedId) {
      const current = list.requests[0];
      if (current) setSelectedId(current.id);
      return;
    }
    const stillListed = list.requests.some((item) => String(item.id) === String(selectedId));
    if (!stillListed) {
      setSelectedId(null);
      setDetail(null);
      setDraft({ ...EMPTY_INBOX_DRAFT });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.loading, list.requests, selectedId]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      setDetailLoading(false);
      return;
    }
    let active = true;
    // Clear only when the selection changes; a retry keeps the stale
    // detail for the same request visible under the error notice.
    if (detailForRef.current !== selectedId) { setDetail(null); detailForRef.current = selectedId; }
    setDetailError(false);
    setDetailLoading(true);
    setDraft({ ...EMPTY_INBOX_DRAFT });
    getDirectAdminRequest(selectedId)
      .then((data) => {
        if (!active) return;
        const req = data?.request || null;
        setDetail(req);
        setDraft({
          status: req?.status || 'new',
          admin_notes: req?.adminNotes || '',
          quote_amount_cents: req?.quoteAmountCents ?? '',
          payment_status: req?.paymentStatus || 'unpaid',
        });
        setDetailLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setDetailLoading(false);
        // Queue row stays visible; the edit draft is not trusted
        // until this exact read succeeds (D-3012).
        setDetailError(true);
      });
    return () => { active = false; };
  }, [selectedId, detailRetry]);

  const save = async () => {
    if (!selectedId) return;
    setSaving(true);
    try {
      const payload = {
        status: draft.status,
        admin_notes: draft.admin_notes,
        quote_amount_cents: draft.quote_amount_cents === '' ? null : Number(draft.quote_amount_cents),
        payment_status: draft.payment_status,
      };
      const { request } = await updateDirectAdminRequest(selectedId, payload);
      setDetail(request);
      list.setRequests((current) => current.map((item) => (String(item.id) === String(selectedId) ? request : item)));
      toast.success(t('directAdminPortal.requestUpdated', { defaultValue: 'Request updated.' }));
    } catch (error) {
      toast.error(t('directAdminPortal.couldNotUpdateRequest', { defaultValue: 'Could not update request.' }));
    } finally {
      setSaving(false);
    }
  };

  const selected = detail || list.requests.find((item) => String(item.id) === String(selectedId)) || null;

  return (
    <AdminShell
      title={t('directAdminPortal.inboxTitle', { defaultValue: 'Direct inbox' })}
      subtitle={t('directAdminPortal.inboxSubtitle', { defaultValue: 'Queue all new quote requests, filter by status, and open any request for the estimate and next-step details.' })}
      profile={profile} profileError={profileError} onRetryProfile={retryProfile}
      right={(
        <div className="space-y-3">
          <div className="rounded-2xl border border-veil/10 bg-surf-slate-950/70 p-4 text-sm text-fg-slate">
            {t('directAdminPortal.inboxRight', { defaultValue: 'Public intake should be short. This is where staff shape it into a real job record.' })}
          </div>
          <Link to="/direct/admin/calendar" className="inline-flex items-center gap-2 rounded-2xl bg-solid-orange px-4 py-3 text-sm font-semibold text-on-solid">
            {t('directAdminPortal.openCalendar', { defaultValue: 'Open calendar' })} <ChevronRight size={16} />
          </Link>
        </div>
      )}
    >
      <div className="grid gap-4 xl:grid-cols-[0.9fr_1.1fr]">
        <SectionCard title={t('directAdminPortal.filters', { defaultValue: 'Filters' })} eyebrow={t('directAdminPortal.inboxEyebrow', { defaultValue: 'Inbox' })}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-2">
              <label htmlFor="direct-inbox-search" className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('directAdminPortal.search', { defaultValue: 'Search' })}</label>
              <Input id="direct-inbox-search" value={query} onChange={(e) => updateSearch({ q: e.target.value, page: 1 })} placeholder={t('directAdminPortal.searchPlaceholder', { defaultValue: 'Name, email, city, company...' })} />
            </div>
            <div className="grid gap-2">
              <label htmlFor="direct-inbox-status" className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('directAdminPortal.status', { defaultValue: 'Status' })}</label>
              <Select id="direct-inbox-status" value={status} onChange={(e) => updateSearch({ status: e.target.value, page: 1 })}>
                <option value="">{t('directAdminPortal.allStatuses', { defaultValue: 'All statuses' })}</option>
                {STATUS_OPTIONS.map((item) => <option key={item} value={item}>{statusLabel(item, t)}</option>)}
              </Select>
            </div>
          </div>
          <div className="mt-4 flex items-center gap-3">
            <button type="button" onClick={() => list.load({ status, search: query, page })} className="rounded-full border border-veil/10 bg-veil/5 px-4 py-2.5 text-sm font-semibold text-fg-white">{t('directAdminPortal.refresh', { defaultValue: 'Refresh' })}</button>
            <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.requestsCount', { count: list.total || 0, defaultValue_one: '{{count}} request', defaultValue_other: '{{count}} requests' })}</div>
          </div>
        </SectionCard>

        <SectionCard title={t('directAdminPortal.requestQueue', { defaultValue: 'Request queue' })} eyebrow={t('directAdminPortal.directIntake', { defaultValue: 'Direct intake' })}>
          {list.error && <div className="mb-3"><SectionLoadError compact onRetry={() => list.load({ status, search: query, page })} /></div>}
          {list.loading && list.requests.length === 0 ? (
            <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.loadingRequests', { defaultValue: 'Loading requests…' })}</div>
          ) : list.requests.length === 0 && !list.error ? (
            <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.noRequestsFound', { defaultValue: 'No requests found.' })}</div>
          ) : (
            <div className="space-y-2">
              {list.requests.map((item) => (
                <div key={item.id} className={`flex items-center gap-3 rounded-2xl border p-4 transition ${String(selectedId) === String(item.id) ? 'border-line-orange-500/75 bg-orange-500/10' : 'border-veil/10 bg-veil/5 hover:border-veil/20'}`}>
                  <button type="button" onClick={() => setSelectedId(item.id)} className="flex-1 text-left">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold text-fg-white">{item.firstName} {item.lastName}</div>
                        <div className="mt-1 text-xs text-fg-slate-muted">{item.serviceCategory} · {item.serviceLocation || item.serviceCity || '—'}</div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Chip tone="blue">{statusLabel(item.status, t)}</Chip>
                        <Chip tone="orange">{paymentLabel(item.paymentStatus, t)}</Chip>
                      </div>
                    </div>
                  </button>
                  <Link to={`/direct/admin/quotes/${item.id}`} className="shrink-0 rounded-full border border-veil/10 bg-veil/5 px-3 py-2 text-xs font-semibold text-fg-white">{t('directAdminPortal.openQuote')}</Link>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>

      {!selected && !list.loading && (
        <SectionCard title={t('directAdminPortal.selectRequestTitle', { defaultValue: 'Select a request' })} eyebrow={t('directAdminPortal.requestQueue', { defaultValue: 'Request queue' })}>
          <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.selectRequestBody', { defaultValue: 'Choose a request from the queue to view its details and build a quote.' })}</div>
        </SectionCard>
      )}

      {selected && detailLoading && !detail && (
        <SectionCard title={t('directAdminPortal.loadingRequestDetails', { defaultValue: 'Loading request details…' })} eyebrow={t('directAdminPortal.requestNumber', { id: selected.id, defaultValue: 'Request #{{id}}' })}>
          <div className="flex items-center gap-3 text-sm text-fg-slate-muted"><Loader2 size={16} className="animate-spin text-fg-orange" />{t('directAdminPortal.loadingRequestDetails', { defaultValue: 'Loading request details…' })}</div>
        </SectionCard>
      )}

      {selected && detailError && (
        <div className="mt-6"><SectionLoadError compact onRetry={() => setDetailRetry((n) => n + 1)} /></div>
      )}
      {selected && !detailLoading && (
        <div className="mt-6 grid gap-4 xl:grid-cols-[1.05fr_0.95fr]">
          <SectionCard title={`${selected.firstName} ${selected.lastName}`} eyebrow={t('directAdminPortal.requestNumber', { id: selected.id, defaultValue: 'Request #{{id}}' })}>
            <RequestSnapshot request={selected} />
            <div className="mt-4 rounded-2xl border border-veil/10 bg-veil/5 p-4">
              <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('directAdminPortal.notes', { defaultValue: 'Notes' })}</div>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-7 text-fg-slate">{selected.details || t('directAdminPortal.noDetails', { defaultValue: 'No details provided.' })}</p>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {selected.events?.slice?.(0, 6)?.map?.((event) => (
                <span key={event.id} className="rounded-full border border-veil/10 bg-surf-slate-950/70 px-3 py-1.5 text-xs text-fg-slate">{event.title}</span>
              ))}
            </div>
            <div className="mt-4 flex flex-wrap gap-3">
              <Link to={`/direct/jobs/${selected.id}`} className="rounded-full border border-veil/10 bg-veil/5 px-4 py-2.5 text-sm font-semibold text-fg-white">{t('directAdminPortal.publicJobView', { defaultValue: 'Open public job view' })}</Link>
              <Link to={`/direct/admin/jobs/${selected.id}`} className="rounded-full border border-veil/10 bg-veil/5 px-4 py-2.5 text-sm font-semibold text-fg-white">{t('directAdminPortal.workOrder', { defaultValue: 'Work order' })}</Link>
            </div>
          </SectionCard>

          <SectionCard title={t('directAdminPortal.editRequest', { defaultValue: 'Edit request' })} eyebrow={t('directAdminPortal.quoteBuilder', { defaultValue: 'Quote builder' })}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('directAdminPortal.statusLabel', { defaultValue: 'Status' })}><Select value={draft.status} onChange={(e) => setDraft((current) => ({ ...current, status: e.target.value }))}>{STATUS_OPTIONS.map((item) => <option key={item} value={item}>{statusLabel(item, t)}</option>)}</Select></Field>
              <Field label={t('directAdminPortal.paymentStatus', { defaultValue: 'Payment status' })}><Select value={draft.payment_status} onChange={(e) => setDraft((current) => ({ ...current, payment_status: e.target.value }))}>{PAYMENT_OPTIONS.map((item) => <option key={item} value={item}>{paymentLabel(item, t)}</option>)}</Select></Field>
              <Field label={t('directAdminPortal.quoteAmount', { defaultValue: 'Quote amount (cents)' })}><Input type="number" value={draft.quote_amount_cents} onChange={(e) => setDraft((current) => ({ ...current, quote_amount_cents: e.target.value }))} /></Field>
              <Field label={t('directAdminPortal.preferredDate', { defaultValue: 'Preferred date' })}><Input type="date" value={selected.preferredDate || ''} readOnly /></Field>
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label={t('directAdminPortal.scheduledStart', { defaultValue: 'Scheduled start' })}><Input type="datetime-local" value={calendarDateTimeInputValue(selected.scheduledStartAt)} readOnly /></Field>
              <Field label={t('directAdminPortal.scheduledEnd', { defaultValue: 'Scheduled end' })}><Input type="datetime-local" value={calendarDateTimeInputValue(selected.scheduledEndAt)} readOnly /></Field>
            </div>
            <div className="mt-4">
              <Field label={t('directAdminPortal.adminNotes', { defaultValue: 'Admin notes' })}><Textarea rows={5} value={draft.admin_notes} onChange={(e) => setDraft((current) => ({ ...current, admin_notes: e.target.value }))} /></Field>
            </div>
            <div className="mt-4 flex flex-wrap gap-3">
              <button type="button" onClick={save} disabled={saving || detailError} className="rounded-full bg-solid-orange px-4 py-2.5 text-sm font-semibold text-on-solid disabled:opacity-85">{saving ? t('directAdminPortal.saving', { defaultValue: 'Saving…' }) : t('directAdminPortal.saveRequest', { defaultValue: 'Save request' })}</button>
              <Link to={`/direct/admin/payments/${selected.id}`} className="rounded-full border border-veil/10 bg-veil/5 px-4 py-2.5 text-sm font-semibold text-fg-white">{t('directAdminPortal.paymentReview', { defaultValue: 'Payment review' })}</Link>
            </div>
          </SectionCard>
        </div>
      )}
    </AdminShell>
  );
}

function calendarDayStart(value) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
}

function calendarDayEnd(value) {
  const date = calendarDayStart(value);
  date.setDate(date.getDate() + 1);
  return date;
}

function calendarStartOfWeek(value) {
  const date = calendarDayStart(value);
  date.setDate(date.getDate() - date.getDay());
  return date;
}

function calendarAddDays(value, amount) {
  const date = calendarDayStart(value);
  date.setDate(date.getDate() + amount);
  return date;
}

function calendarDateKey(value) {
  const date = calendarDayStart(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function calendarDateTimeInputValue(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (number) => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function calendarDaysForView(viewMode, cursorDate) {
  if (viewMode === 'day') return [calendarDayStart(cursorDate)];
  if (viewMode === 'week') return Array.from({ length: 7 }, (_, index) => calendarAddDays(calendarStartOfWeek(cursorDate), index));
  const monthStart = new Date(cursorDate.getFullYear(), cursorDate.getMonth(), 1);
  const firstCell = calendarStartOfWeek(monthStart);
  return Array.from({ length: 42 }, (_, index) => calendarAddDays(firstCell, index));
}

function calendarRangeLabel(viewMode, days) {
  if (!days.length) return '';
  if (viewMode === 'day') return days[0].toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const first = days[0].toLocaleDateString([], { month: 'short', day: 'numeric' });
  const last = days[days.length - 1].toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  return `${first} – ${last}`;
}

function googleCalendarUrl(item, t) {
  const start = new Date(item.scheduled_start_at);
  const end = item.scheduled_end_at ? new Date(item.scheduled_end_at) : new Date(start.getTime() + (60 * 60 * 1000));
  const format = (date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const serviceName = item.service_category || (t ? t('directAdminPortal.directServiceFallback', { defaultValue: 'Direct service' }) : 'Direct service');
  const title = `${serviceName} - ${item.first_name || ''} ${item.last_name || ''}`.trim();
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: title,
    dates: `${format(start)}/${format(end)}`,
    location: item.service_location || item.service_city || '',
    details: t ? t('directAdminPortal.workOrderDetails', { id: item.id, defaultValue: 'OxSteed Direct work order #{{id}}.' }) : `OxSteed Direct work order #${item.id}.`,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function CalendarJobCard({ item, compact = false, conflict = false, onSelect }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={() => onSelect?.(item)}
      className={`block w-full rounded-xl border border-veil/10 bg-surf-slate-950/75 text-left transition hover:border-line-orange-500/75 ${compact ? 'px-2 py-1.5' : 'p-4'}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className={`truncate font-semibold text-fg-white ${compact ? 'text-xs' : 'text-sm'}`}>
            {item.first_name} {item.last_name}
          </div>
          <div className={`mt-1 truncate text-fg-slate-muted ${compact ? 'text-[10px]' : 'text-xs'}`}>
            {formatDateTime(item.scheduled_start_at)} · {item.service_city || item.service_location || t('directAdminPortal.noCity', { defaultValue: 'No city' })}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-1">
          <Chip tone={item.status === 'scheduled' ? 'orange' : 'blue'}>{statusLabel(item.status, t)}</Chip>
          {conflict && <Chip tone="orange">{t('directAdminPortal.conflict', { defaultValue: 'Conflict' })}</Chip>}
        </div>
      </div>
      {!compact && (
        <div className="mt-3 flex flex-wrap gap-2 text-xs text-fg-slate-muted">
          <span>{item.service_category || t('directAdminPortal.directServiceFallback', { defaultValue: 'Direct service' })}</span>
          <span>·</span>
          <span>{paymentLabel(item.payment_status, t)}</span>
          {item.quote_amount_cents != null && <><span>·</span><span>{currencyLabel(item.quote_amount_cents, item.quote_currency_code)}</span></>}
        </div>
      )}
    </button>
  );
}

function DirectAdminCalendarView() {
  const { t, i18n } = useTranslation();
  const [profile, , profileError, retryProfile] = useDirectAdminProfile();
  const [data, setData] = useState(null);
  const [viewMode, setViewMode] = useState(() => (typeof window !== 'undefined' && window.innerWidth < 768 ? 'agenda' : 'month'));
  const [cursorDate, setCursorDate] = useState(() => new Date());
  const [status, setStatus] = useState('');
  const [city, setCity] = useState('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedJob, setSelectedJob] = useState(null);
  const [customerContext, setCustomerContext] = useState(null);
  const [actionSaving, setActionSaving] = useState(false);
  const [actionError, setActionError] = useState('');
  const [blocks, setBlocks] = useState([]);
  const [blockSaving, setBlockSaving] = useState(false);
  const [blockError, setBlockError] = useState('');
  const [exportSaving, setExportSaving] = useState(false);
  const [assignees, setAssignees] = useState([]);
  const [assigneesError, setAssigneesError] = useState(false);
  const [customerContextError, setCustomerContextError] = useState(false);
  const [customerContextRetry, setCustomerContextRetry] = useState(0);
  const customerContextForRef = useRef(null);
  const [blocksError, setBlocksError] = useState(false);
  const [auditError, setAuditError] = useState(false);
  const [auditEntries, setAuditEntries] = useState([]);
  const [calendarPage, setCalendarPage] = useState(1);
  const [editingBlockId, setEditingBlockId] = useState(null);
  const [blockForm, setBlockForm] = useState(() => {
    const startsAt = new Date();
    startsAt.setMinutes(0, 0, 0);
    const endsAt = new Date(startsAt);
    endsAt.setHours(endsAt.getHours() + 1);
    return {
      block_type: 'unavailable',
      title: '',
      starts_at: calendarDateTimeInputValue(startsAt),
      ends_at: calendarDateTimeInputValue(endsAt),
      city: '',
      notes: '',
    };
  });
  const days = useMemo(() => calendarDaysForView(viewMode, cursorDate), [viewMode, cursorDate]);
  const rangeStart = days[0] || calendarDayStart(cursorDate);
  const rangeEnd = viewMode === 'month' ? calendarAddDays(rangeStart, 42) : calendarDayEnd(days[days.length - 1] || cursorDate);
  const rangeLabel = calendarRangeLabel(viewMode, days);

  const loadCalendar = async ({ nextPage = 1, append = false } = {}) => {
    setLoading(true);
    setError('');
    try {
      const params = {
        from: rangeStart.toISOString(),
        to: rangeEnd.toISOString(),
        status: status || undefined,
        city: city || undefined,
        search: debouncedSearch.trim() || undefined,
        page: nextPage,
        pageSize: 100,
      };
      // Blocks and audit are secondary (D-3012): each fails named on
      // its own, stale rows stay, and neither kills the calendar.
      const [next, blockData, auditData] = await Promise.all([
        getDirectAdminDashboard(params),
        getDirectAdminCalendarBlocks(params).catch(() => { setBlocksError(true); return null; }),
        getDirectAdminCalendarAudit({ from: params.from, to: params.to, limit: 25 }).catch(() => { setAuditError(true); return null; }),
      ]);
      setData((current) => append && current ? {
        ...next,
        upcoming: [...(current.upcoming || []), ...(next.upcoming || [])],
      } : next);
      setCalendarPage(next.pagination?.page || nextPage);
      if (blockData) { setBlocks(blockData?.blocks || []); setBlocksError(false); }
      if (auditData) { setAuditEntries(auditData?.audit || []); setAuditError(false); }
    } catch (requestError) {
      setError(t('directAdminPortal.failedToLoadCalendar', { defaultValue: 'Failed to load the dispatch calendar.' }));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 400);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setCalendarPage(1);
    loadCalendar({ nextPage: 1 });
  }, [viewMode, cursorDate, status, city, debouncedSearch]);

  const loadAssignees = () => getDirectAdminAssignees()
    .then((response) => { setAssignees(response?.members || []); setAssigneesError(false); })
    .catch(() => setAssigneesError(true));
  useEffect(() => { loadAssignees(); }, []);

  useEffect(() => {
    let active = true;
    if (customerContextForRef.current !== (selectedJob?.user_id || null)) {
      customerContextForRef.current = selectedJob?.user_id || null;
      setCustomerContext(null);
    }
    if (!selectedJob?.user_id) { setCustomerContextError(false); return undefined; }
    setCustomerContextError(false);
    getDirectAdminCustomer(selectedJob.user_id)
      .then((response) => { if (active) setCustomerContext(response?.customer || null); })
      // Stale context stays under the notice; failure never reads as
      // loading forever or as no prior requests.
      .catch(() => { if (active) setCustomerContextError(true); });
    return () => { active = false; };
  }, [selectedJob?.user_id, customerContextRetry]);

  const jobs = Array.isArray(data?.upcoming) ? data.upcoming.filter(Boolean) : [];
  const safeBlocks = Array.isArray(blocks) ? blocks.filter(Boolean) : [];
  const safeTravelDensity = Array.isArray(data?.travelDensity) ? data.travelDensity.filter(Boolean) : [];
  const safeRoutePlan = Array.isArray(data?.routePlan) ? data.routePlan.filter(Boolean) : [];
  const safeAuditEntries = Array.isArray(auditEntries) ? auditEntries.filter(Boolean) : [];
  const safeTravelCities = Array.isArray(profile.travelCities) ? profile.travelCities.filter(Boolean) : [];
  const conflictIds = useMemo(() => {
    const ids = new Set();
    jobs.forEach((left, leftIndex) => {
      const leftStart = new Date(left.scheduled_start_at).getTime();
      const leftEnd = new Date(left.scheduled_end_at || left.scheduled_start_at).getTime();
      if (!Number.isFinite(leftStart) || !Number.isFinite(leftEnd)) return;
      jobs.slice(leftIndex + 1).forEach((right) => {
        if (left.assigned_to !== right.assigned_to && (left.assigned_to || right.assigned_to)) return;
        const rightStart = new Date(right.scheduled_start_at).getTime();
        const rightEnd = new Date(right.scheduled_end_at || right.scheduled_start_at).getTime();
        if (Number.isFinite(rightStart) && Number.isFinite(rightEnd) && leftStart < rightEnd && rightStart < leftEnd) {
          ids.add(left.id);
          ids.add(right.id);
        }
      });
    });
    return ids;
  }, [jobs]);
  const jobsByDay = useMemo(() => jobs.reduce((groups, item) => {
    const key = calendarDateKey(item.scheduled_start_at);
    groups[key] = groups[key] || [];
    groups[key].push(item);
    return groups;
  }, {}), [jobs]);
  const blocksByDay = useMemo(() => safeBlocks.reduce((groups, block) => {
    const key = calendarDateKey(block.startsAt);
    groups[key] = groups[key] || [];
    groups[key].push(block);
    return groups;
  }, {}), [safeBlocks]);
  const cities = useMemo(() => Array.from(new Set([
    ...safeTravelCities,
    ...safeTravelDensity.map((item) => item.city),
  ].filter(Boolean))), [safeTravelCities, safeTravelDensity]);
  const moveCursor = (amount) => {
    const next = new Date(cursorDate);
    if (viewMode === 'month') next.setMonth(next.getMonth() + amount);
    else next.setDate(next.getDate() + (viewMode === 'week' ? amount * 7 : amount));
    setCursorDate(next);
  };
  const weekdayNames = useMemo(() => {
    const sunday = new Date(2026, 7, 2);
    return Array.from({ length: 7 }, (_, index) => {
      const day = new Date(sunday);
      day.setDate(sunday.getDate() + index);
      return day.toLocaleDateString(i18n.resolvedLanguage || undefined, { weekday: 'short' });
    });
  }, [i18n.resolvedLanguage]);
  const viewModes = [
    { id: 'day', label: t('directAdminPortal.viewDay', { defaultValue: 'Day' }) },
    { id: 'week', label: t('directAdminPortal.viewWeek', { defaultValue: 'Week' }) },
    { id: 'month', label: t('directAdminPortal.viewMonth', { defaultValue: 'Month' }) },
    { id: 'agenda', label: t('directAdminPortal.viewAgenda', { defaultValue: 'Agenda' }) },
  ];

  const updateSelectedJob = async (nextStatus = selectedJob?.status) => {
    if (!selectedJob) return;
    setActionSaving(true);
    setActionError('');
    try {
      const response = await updateDirectAdminRequest(selectedJob.id, {
        status: nextStatus,
        scheduled_start_at: selectedJob.scheduled_start_at,
        scheduled_end_at: selectedJob.scheduled_end_at,
        assigned_to: selectedJob.assigned_to || null,
      });
      const updated = response?.request || selectedJob;
      setSelectedJob(updated);
      if (['completed', 'closed', 'cancelled'].includes(updated.status)) {
        setData((current) => current ? { ...current, upcoming: (current.upcoming || []).filter((item) => item.id !== updated.id) } : current);
        setSelectedJob(null);
        // UI gaps item 10: cancelling used to remove the job with no
        // feedback at all. Confirm the outcome explicitly.
        if (updated.status === 'cancelled') toast.success(t('directAdminPortal.jobCancelled'));
      } else {
        setData((current) => current ? { ...current, upcoming: (current.upcoming || []).map((item) => item.id === updated.id ? { ...item, ...updated } : item) } : current);
      }
    } catch (requestError) {
      setActionError(t('directAdminPortal.couldNotUpdateJob', { defaultValue: 'Could not update this job.' }));
    } finally {
      setActionSaving(false);
    }
  };

  const saveCalendarBlock = async (event) => {
    event.preventDefault();
    setBlockSaving(true);
    setBlockError('');
    try {
      const payload = {
        ...blockForm,
        starts_at: new Date(blockForm.starts_at).toISOString(),
        ends_at: new Date(blockForm.ends_at).toISOString(),
      };
      if (editingBlockId) await updateDirectAdminCalendarBlock(editingBlockId, payload);
      else await createDirectAdminCalendarBlock(payload);
      setEditingBlockId(null);
      setBlockForm((current) => ({ ...current, title: '', notes: '' }));
      await loadCalendar();
    } catch (requestError) {
      setBlockError(t('directAdminPortal.couldNotSaveBlock', { defaultValue: 'Could not save this calendar block.' }));
    } finally {
      setBlockSaving(false);
    }
  };

  const editCalendarBlock = (block) => {
    setEditingBlockId(block.id);
    setBlockForm({
      block_type: block.blockType,
      title: block.title || '',
      starts_at: calendarDateTimeInputValue(block.startsAt),
      ends_at: calendarDateTimeInputValue(block.endsAt),
      city: block.city || '',
      notes: block.notes || '',
    });
    setBlockError('');
  };

  const cancelCalendarBlockEdit = () => {
    setEditingBlockId(null);
    setBlockForm((current) => ({ ...current, title: '', notes: '' }));
    setBlockError('');
  };

  const removeCalendarBlock = async (id) => {
    setBlockSaving(true);
    setBlockError('');
    try {
      await deleteDirectAdminCalendarBlock(id);
      setBlocks((current) => current.filter((block) => block.id !== id));
    } catch (requestError) {
      setBlockError(t('directAdminPortal.couldNotRemoveBlock', { defaultValue: 'Could not remove this calendar block.' }));
    } finally {
      setBlockSaving(false);
    }
  };

  const exportCalendar = async () => {
    setExportSaving(true);
    try {
      const blob = await exportDirectAdminCalendar({
        from: rangeStart.toISOString(),
        to: rangeEnd.toISOString(),
        status: status || undefined,
        city: city || undefined,
        search: debouncedSearch.trim() || undefined,
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'oxsteed-direct-dispatch.ics';
      link.click();
      URL.revokeObjectURL(url);
    } catch (requestError) {
      setError(t('directAdminPortal.couldNotExportCalendar', { defaultValue: 'Could not export this calendar range.' }));
    } finally {
      setExportSaving(false);
    }
  };

  const loadNextCalendarPage = () => {
    if (loading || !data?.pagination?.hasNext) return;
    loadCalendar({ nextPage: Number(data.pagination.page || calendarPage) + 1, append: true });
  };

  return (
    <AdminShell
      title={t('directAdminPortal.calendarTitle', { defaultValue: 'Dispatch calendar' })}
      subtitle={t('directAdminPortal.calendarSubtitle', { defaultValue: 'See upcoming work by date, city, and urgency so you can route travel days without opening every request.' })}
      profile={profile} profileError={profileError} onRetryProfile={retryProfile}
      right={<div className="space-y-3 text-sm leading-6 text-fg-slate"><div>{t('directAdminPortal.calendarRightNote', { defaultValue: 'Showing future, active scheduled work only.' })}</div><div className="flex flex-wrap gap-2"><button type="button" onClick={loadCalendar} disabled={loading} className="inline-flex items-center gap-2 rounded-full border border-veil/10 bg-veil/5 px-4 py-2 font-semibold text-fg-white disabled:opacity-85"><RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> {t('directAdminPortal.refresh', { defaultValue: 'Refresh' })}</button><button type="button" onClick={exportCalendar} disabled={exportSaving || loading} className="inline-flex items-center gap-2 rounded-full border border-line-orange-500/65 bg-orange-500/10 px-4 py-2 font-semibold text-fg-orange-strong disabled:opacity-85"><Download size={15} /> {exportSaving ? t('directAdminPortal.exportingIcs', { defaultValue: 'Exporting…' }) : t('directAdminPortal.exportIcs', { defaultValue: 'Export ICS' })}</button></div></div>}
    >
      <SectionCard title={t('directAdminPortal.calendarScheduleTitle', { defaultValue: 'Schedule' })} eyebrow={t('directAdminPortal.calendarScheduleEyebrow', { defaultValue: 'Calendar' })}>
        <div className="flex flex-col gap-3 border-b border-veil/10 pb-4 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setCursorDate(new Date())} className="rounded-xl border border-veil/10 bg-veil/5 px-3 py-2 text-sm font-semibold text-fg-white">{t('directAdminPortal.today', { defaultValue: 'Today' })}</button>
            <button type="button" onClick={() => moveCursor(-1)} aria-label={t('directAdminPortal.previousPeriod', { defaultValue: 'Previous period' })} className="rounded-xl border border-veil/10 bg-veil/5 p-2 text-fg-white"><ChevronLeft size={17} /></button>
            <button type="button" onClick={() => moveCursor(1)} aria-label={t('directAdminPortal.nextPeriod', { defaultValue: 'Next period' })} className="rounded-xl border border-veil/10 bg-veil/5 p-2 text-fg-white"><ChevronRight size={17} /></button>
            <span className="ml-1 text-sm font-semibold text-fg-slate-strong">{rangeLabel}</span>
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label={t('directAdminPortal.calendarViewAria', { defaultValue: 'Calendar view' })}>
            {viewModes.map((mode) => (
              <button key={mode.id} type="button" onClick={() => setViewMode(mode.id)} aria-pressed={viewMode === mode.id} className={`rounded-xl border px-3 py-2 text-xs font-semibold capitalize transition ${viewMode === mode.id ? 'border-line-orange-500/75 bg-orange-500/15 text-fg-orange-strong' : 'border-veil/10 bg-veil/5 text-fg-slate-muted hover:text-fg-white'}`}>{mode.label}</button>
            ))}
          </div>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('directAdminPortal.calendarSearchPlaceholder', { defaultValue: 'Search customer, service, or city...' })} aria-label={t('directAdminPortal.calendarSearchAria', { defaultValue: 'Search calendar' })} />
          <Select value={status} onChange={(event) => setStatus(event.target.value)} aria-label={t('directAdminPortal.filterByStatus', { defaultValue: 'Filter by status' })}>
            <option value="">{t('directAdminPortal.allActiveStatuses', { defaultValue: 'All active statuses' })}</option>
            {['scheduled', 'accepted', 'en_route', 'started', 'waiting_customer'].map((item) => <option key={item} value={item}>{statusLabel(item, t)}</option>)}
          </Select>
          <Select value={city} onChange={(event) => setCity(event.target.value)} aria-label={t('directAdminPortal.filterByCity', { defaultValue: 'Filter by city' })}>
            <option value="">{t('directAdminPortal.allServiceCities', { defaultValue: 'All service cities' })}</option>
            {cities.map((item) => <option key={item} value={item}>{item}</option>)}
          </Select>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-fg-slate-muted">
          <span>{viewMode === 'agenda' ? t('directAdminPortal.agendaHint', { defaultValue: 'Agenda view keeps dispatch details readable on smaller screens.' }) : t('directAdminPortal.calendarHint', { defaultValue: 'Select Agenda for a compact mobile-friendly list.' })}</span>
          {data?.pagination && <span>{t('directAdminPortal.loadedInRange', { loaded: jobs.length, total: data.pagination.total, defaultValue: '{{loaded}} loaded · {{total}} in range' })}</span>}
        </div>

        {error && data && <div className="mt-4"><SectionLoadError compact onRetry={() => loadCalendar()} /></div>}
        {error && !data ? (
          <div className="mt-4"><SectionLoadError onRetry={() => loadCalendar()} /></div>
        ) : loading && !data ? (
          <div className="mt-4 rounded-2xl border border-veil/10 bg-veil/5 p-10 text-center text-sm text-fg-slate-muted"><Loader2 className="mx-auto mb-3 animate-spin text-fg-orange" size={20} />{t('directAdminPortal.loadingScheduledWork', { defaultValue: 'Loading scheduled work…' })}</div>
        ) : viewMode === 'agenda' ? (
          <div className="mt-4 space-y-4">
            {jobs.length === 0 ? <div className="rounded-2xl border border-dashed border-veil/10 p-10 text-center text-sm text-fg-slate-muted">{t('directAdminPortal.noFutureJobs', { defaultValue: 'No future scheduled jobs match these filters.' })}</div> : Array.from(new Set(jobs.map((item) => calendarDateKey(item.scheduled_start_at))).values()).map((key) => (
              <div key={key}>
                <div className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-fg-orange">{new Date(`${key}T12:00:00`).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}</div>
                <div className="grid gap-2 lg:grid-cols-2">{(jobsByDay[key] || []).map((item) => <CalendarJobCard key={item.id} item={item} conflict={conflictIds.has(item.id)} onSelect={setSelectedJob} />)}</div>
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-4 overflow-hidden rounded-2xl border border-veil/10">
            <div className="grid grid-cols-7 border-b border-veil/10 bg-veil/5 text-center text-[10px] font-semibold uppercase tracking-[0.16em] text-fg-slate-muted">
              {weekdayNames.map((item) => <div key={item} className="p-2">{item}</div>)}
            </div>
            <div className={`grid grid-cols-7 gap-px bg-veil/10 ${viewMode === 'day' ? 'grid-cols-1' : ''}`}>
              {days.map((day) => {
                const key = calendarDateKey(day);
                const dayJobs = jobsByDay[key] || [];
                const outsideMonth = viewMode === 'month' && day.getMonth() !== cursorDate.getMonth();
                return (
                  <div key={key} className={`min-h-[140px] bg-surf-slate-950 p-2 ${outsideMonth ? 'opacity-40' : ''} ${viewMode === 'day' ? 'min-h-[320px]' : ''}`}>
                    <div className="mb-2 flex items-center justify-between gap-2"><span className="text-xs font-semibold text-fg-slate">{day.getDate()}</span>{dayJobs.length > 0 && <span className="rounded-full bg-orange-500/15 px-2 py-0.5 text-[10px] font-semibold text-fg-orange-strong">{dayJobs.length}</span>}</div>
                    {(blocksByDay[key] || []).map((block) => <div key={block.id} className="mb-1 truncate rounded-lg border border-line-amber-500/55 bg-amber-500/10 px-2 py-1 text-[10px] font-semibold text-fg-amber-strong" title={`${block.title}${block.city ? ` · ${block.city}` : ''}`}>{block.blockType === 'availability' ? t('directAdminPortal.blockOpen', { defaultValue: 'Open' }) : t('directAdminPortal.blockBlocked', { defaultValue: 'Blocked' })} · {block.title}</div>)}
                    <div className="space-y-1.5">{dayJobs.slice(0, viewMode === 'day' ? 20 : 3).map((item) => <CalendarJobCard key={item.id} item={item} compact={viewMode !== 'day'} conflict={conflictIds.has(item.id)} onSelect={setSelectedJob} />)}</div>
                    {dayJobs.length > (viewMode === 'day' ? 20 : 3) && <div className="mt-2 text-center text-[10px] text-fg-slate-muted">{t('directAdminPortal.moreJobs', { count: dayJobs.length - (viewMode === 'day' ? 20 : 3), defaultValue_one: '+{{count}} more', defaultValue_other: '+{{count}} more' })}</div>}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {data?.pagination?.total > 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-veil/10 bg-veil/5 px-4 py-3 text-xs text-fg-slate-muted">
            <span>{t('directAdminPortal.showingJobs', { loaded: jobs.length, total: data.pagination.total, defaultValue: 'Showing {{loaded}} of {{total}} scheduled jobs' })}</span>
            {data.pagination.hasNext && <button type="button" onClick={loadNextCalendarPage} disabled={loading} className="rounded-xl border border-line-orange-500/65 bg-orange-500/10 px-3 py-2 font-semibold text-fg-orange-strong disabled:opacity-85">{loading ? t('directAdminPortal.loading', { defaultValue: 'Loading…' }) : t('directAdminPortal.loadMoreJobs', { defaultValue: 'Load more jobs' })}</button>}
          </div>
        )}

        {selectedJob && (
          <div className="mt-4 rounded-2xl border border-line-orange-500/60 bg-orange-500/5 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-orange">{t('directAdminPortal.selectedWorkOrder', { defaultValue: 'Selected work order' })}</div>
                <h3 className="mt-1 text-xl font-semibold text-fg-white">{selectedJob.first_name} {selectedJob.last_name}</h3>
                <p className="mt-1 text-sm text-fg-slate-muted">{selectedJob.service_category || t('directAdminPortal.directServiceFallback', { defaultValue: 'Direct service' })} · {selectedJob.service_city || selectedJob.service_location || t('directAdminPortal.noLocation', { defaultValue: 'No location' })}</p>
              </div>
              <button type="button" onClick={() => setSelectedJob(null)} className="rounded-xl border border-veil/10 px-3 py-2 text-xs font-semibold text-fg-slate hover:text-fg-white">{t('directAdminPortal.close', { defaultValue: 'Close' })}</button>
            </div>
            {actionError && <div role="alert" className="mt-3 rounded-xl border border-line-red-500/55 bg-red-500/10 p-3 text-sm text-fg-red-strong">{actionError}</div>}
            {assigneesError && <div className="mt-3"><SectionLoadError compact onRetry={loadAssignees} /></div>}
            <div className="mt-4 grid gap-3 md:grid-cols-5">
              <Field label={t('directAdminPortal.statusLabel', { defaultValue: 'Status' })}><Select value={selectedJob.status || 'scheduled'} onChange={(event) => setSelectedJob((current) => ({ ...current, status: event.target.value }))}>{STATUS_OPTIONS.map((item) => <option key={item} value={item}>{statusLabel(item, t)}</option>)}</Select></Field>
              <Field label={t('directAdminPortal.calendarStart', { defaultValue: 'Start' })}><Input type="datetime-local" value={calendarDateTimeInputValue(selectedJob.scheduled_start_at)} onChange={(event) => setSelectedJob((current) => event.target.value ? { ...current, scheduled_start_at: new Date(event.target.value).toISOString() } : current)} /></Field>
              <Field label={t('directAdminPortal.calendarEnd', { defaultValue: 'End' })}><Input type="datetime-local" value={calendarDateTimeInputValue(selectedJob.scheduled_end_at || selectedJob.scheduled_start_at)} onChange={(event) => setSelectedJob((current) => event.target.value ? { ...current, scheduled_end_at: new Date(event.target.value).toISOString() } : current)} /></Field>
              <Field label={t('directAdminPortal.assignedTo', { defaultValue: 'Assigned to' })}><Select disabled={assigneesError && assignees.length === 0} value={selectedJob.assigned_to || ''} onChange={(event) => setSelectedJob((current) => ({ ...current, assigned_to: event.target.value || null }))}><option value="">{t('directAdminPortal.unassigned', { defaultValue: 'Unassigned' })}</option>{assignees.map((member) => <option key={member.id} value={member.id}>{member.name} · {member.role}</option>)}</Select></Field>
              <div className="flex items-end"><button type="button" onClick={() => updateSelectedJob()} disabled={actionSaving} className="w-full rounded-2xl bg-solid-orange px-4 py-3 text-sm font-semibold text-on-solid disabled:opacity-85">{actionSaving ? t('directAdminPortal.saving', { defaultValue: 'Saving…' }) : t('directAdminPortal.saveSchedule', { defaultValue: 'Save schedule' })}</button></div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2 text-xs text-fg-slate-muted"><span>{selectedJob.service_location || t('directAdminPortal.addressNotProvided', { defaultValue: 'Address not provided' })}</span><span>·</span><span>{t('directAdminPortal.paymentWithStatus', { payment: t('directAdminPortal.paymentWord', { defaultValue: 'Payment' }), status: paymentLabel(selectedJob.payment_status, t), defaultValue: '{{payment}}: {{status}}' })}</span>{conflictIds.has(selectedJob.id) && <Chip tone="orange">{t('directAdminPortal.overlappingSchedule', { defaultValue: 'Overlapping schedule' })}</Chip>}</div>
            <p className="mt-2 text-xs text-fg-slate-muted">{t('directAdminPortal.doubleBookingNote', { defaultValue: 'Double-booking protection allows one overlapping job per assigned dispatch member. Unassigned jobs share a provisional capacity slot.' })}</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <InfoRow label={t('directAdminPortal.customerEmail', { defaultValue: 'Customer email' })} value={selectedJob.email} />
              <InfoRow label={t('directAdminPortal.customerPhone', { defaultValue: 'Customer phone' })} value={selectedJob.phone || selectedJob.on_site_contact_phone} />
            </div>
            {selectedJob.user_id && <div className="mt-3 flex flex-wrap items-center gap-3 text-sm"><Link to={`/direct/admin/customers/${selectedJob.user_id}`} className="font-semibold text-fg-orange hover:text-fg-orange-strong">{t('directAdminPortal.openCustomerHistory', { defaultValue: 'Open customer history' })} <ChevronRight size={15} className="inline" /></Link>{customerContext && <span className="text-fg-slate-muted">{t('directAdminPortal.customerContextStats', { requests: customerContext.requests?.length || 0, locations: customerContext.locations?.length || 0, defaultValue: '{{requests}} prior Direct requests · {{locations}} saved locations' })}</span>}{!customerContext && !customerContextError && <span className="text-fg-slate-muted">{t('directAdminPortal.loadingCustomerContext', { defaultValue: 'Loading customer context…' })}</span>}</div>}
            {customerContextError && <div className="mt-3"><SectionLoadError compact onRetry={() => setCustomerContextRetry((n) => n + 1)} /></div>}
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => updateSelectedJob('completed')} disabled={actionSaving} className="rounded-xl border border-line-emerald-500/60 bg-emerald-500/10 px-3 py-2 text-sm font-semibold text-fg-emerald-strong disabled:opacity-85">{t('directAdminPortal.markComplete', { defaultValue: 'Mark complete' })}</button>
              <button type="button" onClick={() => { if (window.confirm(t('directAdminPortal.confirmCancelJob'))) updateSelectedJob('cancelled'); }} disabled={actionSaving} className="rounded-xl border border-line-red-500/60 bg-red-500/10 px-3 py-2 text-sm font-semibold text-fg-red-strong disabled:opacity-85">{t('directAdminPortal.cancelJob', { defaultValue: 'Cancel job' })}</button>
              <Link to={`/direct/admin/jobs/${selectedJob.id}`} className="inline-flex items-center gap-2 text-sm font-semibold text-fg-orange hover:text-fg-orange-strong">{t('directAdminPortal.openFullWorkOrder', { defaultValue: 'Open full work order' })} <ChevronRight size={15} /></Link>
              <a href={googleCalendarUrl(selectedJob, t)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 text-sm font-semibold text-fg-orange hover:text-fg-orange-strong">{t('directAdminPortal.openInGoogleCalendar', { defaultValue: 'Open in Google Calendar' })} <ChevronRight size={15} /></a>
            </div>
          </div>
        )}
      </SectionCard>

      <SectionCard title={t('directAdminPortal.blocksTitle', { defaultValue: 'Availability & blackout blocks' })} eyebrow={t('directAdminPortal.dispatchRules', { defaultValue: 'Dispatch rules' })}>
        <p className="text-sm leading-6 text-fg-slate-muted">{t('directAdminPortal.blocksIntro', { defaultValue: 'Reserve time for holidays, planned closures, staffing limits, or open availability. Unavailable blocks prevent overlapping schedules.' })}</p>
        {blocksError && <div className="mt-3"><SectionLoadError compact onRetry={() => loadCalendar()} /></div>}
        {auditError && <div className="mt-3"><SectionLoadError compact onRetry={() => loadCalendar()} /></div>}
        <form onSubmit={saveCalendarBlock} className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-6">
          <Field label={t('directAdminPortal.blockTypeLabel', { defaultValue: 'Block type' })}><Select value={blockForm.block_type} onChange={(event) => setBlockForm((current) => ({ ...current, block_type: event.target.value }))}><option value="unavailable">{t('directAdminPortal.blockTypeUnavailable', { defaultValue: 'Unavailable' })}</option><option value="holiday">{t('directAdminPortal.blockTypeHoliday', { defaultValue: 'Holiday' })}</option><option value="blackout">{t('directAdminPortal.blockTypeBlackout', { defaultValue: 'Blackout' })}</option><option value="availability">{t('directAdminPortal.blockTypeAvailability', { defaultValue: 'Availability' })}</option></Select></Field>
          <Field label={t('directAdminPortal.blockTitleLabel', { defaultValue: 'Title' })} required><Input required maxLength={200} value={blockForm.title} onChange={(event) => setBlockForm((current) => ({ ...current, title: event.target.value }))} placeholder={t('directAdminPortal.blockTitlePlaceholder', { defaultValue: 'Team day off' })} /></Field>
          <Field label={t('directAdminPortal.blockStartsLabel', { defaultValue: 'Starts' })} required><Input required type="datetime-local" value={blockForm.starts_at} onChange={(event) => setBlockForm((current) => ({ ...current, starts_at: event.target.value }))} /></Field>
          <Field label={t('directAdminPortal.blockEndsLabel', { defaultValue: 'Ends' })} required><Input required type="datetime-local" value={blockForm.ends_at} onChange={(event) => setBlockForm((current) => ({ ...current, ends_at: event.target.value }))} /></Field>
          <Field label={t('directAdminPortal.blockCityLabel', { defaultValue: 'City' })}><Input maxLength={120} value={blockForm.city} onChange={(event) => setBlockForm((current) => ({ ...current, city: event.target.value }))} placeholder={t('directAdminPortal.allCities', { defaultValue: 'All cities' })} /></Field>
          <div className="flex items-end gap-2"><button type="submit" disabled={blockSaving} className="flex-1 rounded-2xl bg-solid-orange px-4 py-3 text-sm font-semibold text-on-solid disabled:opacity-85">{blockSaving ? t('directAdminPortal.saving', { defaultValue: 'Saving…' }) : editingBlockId ? t('directAdminPortal.saveChanges', { defaultValue: 'Save changes' }) : t('directAdminPortal.addBlock', { defaultValue: 'Add block' })}</button>{editingBlockId && <button type="button" onClick={cancelCalendarBlockEdit} disabled={blockSaving} className="rounded-2xl border border-veil/10 px-3 py-3 text-sm font-semibold text-fg-slate disabled:opacity-85">{t('directAdminPortal.cancel', { defaultValue: 'Cancel' })}</button>}</div>
          <div className="md:col-span-2 xl:col-span-6"><Field label={t('directAdminPortal.blockNotesLabel', { defaultValue: 'Notes' })}><Textarea rows={2} maxLength={5000} value={blockForm.notes} onChange={(event) => setBlockForm((current) => ({ ...current, notes: event.target.value }))} placeholder={t('directAdminPortal.dispatchNotePlaceholder', { defaultValue: 'Optional dispatch note' })} /></Field></div>
        </form>
        {blockError && <div role="alert" className="mt-3 rounded-xl border border-line-red-500/55 bg-red-500/10 p-3 text-sm text-fg-red-strong">{blockError}</div>}
        <div className="mt-5 space-y-2">
          {safeBlocks.length === 0 && !blocksError ? <div className="rounded-2xl border border-dashed border-veil/10 p-5 text-sm text-fg-slate-muted">{t('directAdminPortal.noBlocks', { defaultValue: 'No availability or blackout blocks overlap this calendar range.' })}</div> : safeBlocks.map((block) => (
            <div key={block.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-veil/10 bg-veil/5 p-3">
              <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><Chip tone={block.blockType === 'availability' ? 'emerald' : 'orange'}>{block.blockType}</Chip><span className="font-semibold text-fg-white">{block.title}</span>{block.city && <span className="text-xs text-fg-slate-muted">{block.city}</span>}</div><div className="mt-1 text-xs text-fg-slate-muted">{formatDateTime(block.startsAt)} – {formatDateTime(block.endsAt)}{block.notes ? ` · ${block.notes}` : ''}</div></div>
              <div className="flex items-center gap-2"><button type="button" onClick={() => editCalendarBlock(block)} disabled={blockSaving} className="inline-flex items-center gap-1 rounded-xl border border-veil/10 px-3 py-2 text-xs font-semibold text-fg-slate disabled:opacity-85"><Pencil size={13} /> {t('directAdminPortal.edit', { defaultValue: 'Edit' })}</button><button type="button" onClick={() => removeCalendarBlock(block.id)} disabled={blockSaving} className="rounded-xl border border-line-red-500/55 px-3 py-2 text-xs font-semibold text-fg-red-strong disabled:opacity-85">{t('directAdminPortal.remove', { defaultValue: 'Remove' })}</button></div>
            </div>
          ))}
        </div>
        {safeAuditEntries.length > 0 && <div className="mt-5 border-t border-veil/10 pt-4"><div className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-slate-muted">{t('directAdminPortal.recentCalendarHistory', { defaultValue: 'Recent calendar history' })}</div><div className="mt-2 space-y-2">{safeAuditEntries.slice(0, 8).map((entry) => <div key={entry.id} className="rounded-xl border border-veil/10 bg-surf-slate-900/50 p-3 text-xs text-fg-slate-muted"><div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold text-fg-slate-strong">{String(entry.action || 'calendar_change').replaceAll('_', ' ')}</span><span>{formatDateTime(entry.createdAt)}</span></div><div className="mt-1">{entry.actor?.name || 'System'}{entry.request ? ` · ${entry.request.customerName || entry.request.serviceCategory}` : entry.blockTitle ? ` · ${entry.blockTitle}` : ''}</div></div>)}</div></div>}
      </SectionCard>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
        <SectionCard title={t('directAdminPortal.travelDensity', { defaultValue: 'Travel density' })} eyebrow={t('directAdminPortal.routePlanning', { defaultValue: 'Route planning' })}>
          {safeTravelDensity.length === 0 ? <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.noRouteData', { defaultValue: 'No future route data for this range.' })}</div> : <div className="grid gap-2 sm:grid-cols-2">{safeTravelDensity.map((item) => <div key={item.city} className="rounded-2xl border border-veil/10 bg-veil/5 p-4"><div className="flex items-center justify-between gap-3"><span className="font-semibold text-fg-white">{item.city}</span><Chip tone="emerald">{t('directAdminPortal.jobsCount', { count: item.job_count, defaultValue_one: '{{count}} job', defaultValue_other: '{{count}} jobs' })}</Chip></div><div className="mt-2 h-2 overflow-hidden rounded-full bg-surf-slate-900"><div className="h-full rounded-full bg-orange-500" style={{ width: `${Math.min(100, (Number(item.job_count) / Math.max(1, jobs.length)) * 100)}%` }} /></div></div>)}</div>}
          {safeRoutePlan.length > 0 && <div className="mt-5 space-y-2"><div className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-slate-muted">{t('directAdminPortal.suggestedRoute', { defaultValue: 'Suggested daily route' })}</div>{safeRoutePlan.map((plan) => <div key={plan.date} className="rounded-2xl border border-veil/10 bg-surf-slate-900/60 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold text-fg-white">{new Date(`${plan.date}T12:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}</span><span className="text-xs text-fg-slate-muted">{t('directAdminPortal.routeEstimates', { miles: plan.estimatedMiles, minutes: plan.estimatedDriveMinutes, defaultValue: '{{miles}} mi · about {{minutes}} min' })}</span></div><div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-fg-slate"><span className="text-fg-slate-muted">{t('directAdminPortal.routeStart', { city: plan.baseCity || t('directAdminPortal.baseCityWord', { defaultValue: 'Base city' }), defaultValue: 'Start: {{city}}' })}</span>{(Array.isArray(plan.stops) ? plan.stops.filter(Boolean) : []).map((stop) => <Chip key={`${plan.date}-${stop.city}`} tone={stop.mapped ? 'blue' : 'orange'}>{stop.city} · {t('directAdminPortal.jobsCount', { count: stop.jobCount, defaultValue_one: '{{count}} job', defaultValue_other: '{{count}} jobs' })}</Chip>)}</div>{plan.hasUnmappedStops && <div className="mt-2 text-[11px] text-fg-amber-strong">{t('directAdminPortal.unmappedStops', { defaultValue: 'Some stops are not mapped to an active service-area coordinate.' })}</div>}</div>)}</div>}
        </SectionCard>
        <SectionCard title={t('directAdminPortal.dispatchSummary', { defaultValue: 'Dispatch summary' })} eyebrow={t('directAdminPortal.operationsWord', { defaultValue: 'Operations' })}>
          <div className="grid grid-cols-2 gap-3"><MiniStat label={t('directAdminPortal.jobsInRange', { defaultValue: 'Jobs in range' })} value={jobs.length} icon={CalendarDays} tone="blue" /><MiniStat label={t('directAdminPortal.citiesWord', { defaultValue: 'Cities' })} value={safeTravelDensity.length} icon={MapPin} tone="emerald" /></div>
          <p className="mt-4 text-xs leading-5 text-fg-slate-muted">{t('directAdminPortal.dispatchSummaryNote', { defaultValue: 'Counts exclude completed, canceled, and closed requests. Drive estimates use active service-area coordinates and a planning-speed assumption; confirm live traffic before departure.' })}</p>
        </SectionCard>
      </div>
    </AdminShell>
  );
}

function DirectAdminCaseView({ mode }) {
  const { t } = useTranslation();
  const { id } = useParams();
  const [profile, , profileError, retryProfile] = useDirectAdminProfile();
  const [request, setRequest] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [loadRetry, setLoadRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState('');
  const [draft, setDraft] = useState({
    status: 'new',
    payment_status: 'unpaid',
    quote_amount_cents: '',
    service_address: '',
    service_city: '',
    preferred_date: '',
    preferred_time_window: '',
    on_site_contact_name: '',
    on_site_contact_phone: '',
    access_notes: '',
    payment_method: '',
    payment_reference: '',
  });

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(false);
    getDirectAdminRequest(id)
      .then((data) => {
        if (!active) return;
        const req = data?.request || null;
        setRequest(req);
        setDraft({
          status: req?.status || 'new',
          payment_status: req?.paymentStatus || 'unpaid',
          quote_amount_cents: req?.quoteAmountCents ?? '',
          service_address: req?.serviceAddress || '',
          service_city: req?.serviceCity || '',
          preferred_date: req?.preferredDate ? String(req.preferredDate).slice(0, 10) : '',
          preferred_time_window: req?.preferredTimeWindow || '',
          on_site_contact_name: req?.onSiteContactName || '',
          on_site_contact_phone: req?.onSiteContactPhone || '',
          access_notes: req?.accessNotes || '',
          payment_method: req?.paymentMethod || '',
          payment_reference: req?.paymentReference || '',
        });
      })
      .catch(() => { if (active) setLoadError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id, loadRetry]);

  const header = useMemo(() => {
    switch (mode) {
      case 'quote': return { title: t('directAdminPortal.caseQuoteTitle', { defaultValue: 'Quote builder' }), subtitle: t('directAdminPortal.caseQuoteSubtitle', { defaultValue: 'Turn the customer request into a clean estimate with the next steps attached.' }) };
      case 'job': return { title: t('directAdminPortal.caseJobTitle', { defaultValue: 'Work order' }), subtitle: t('directAdminPortal.caseJobSubtitle', { defaultValue: 'Track the active job, status changes, notes, and service details.' }) };
      case 'payment': return { title: t('directAdminPortal.casePaymentTitle', { defaultValue: 'Payment proof review' }), subtitle: t('directAdminPortal.casePaymentSubtitle', { defaultValue: 'Confirm direct payment proof, mark paid, or flag a dispute.' }) };
      default: return { title: t('directAdminPortal.caseDefaultTitle', { defaultValue: 'Direct request' }), subtitle: t('directAdminPortal.caseDefaultSubtitle', { defaultValue: 'Review and manage the request.' }) };
    }
  }, [mode]);

  const save = async () => {
    if (!id) return;
    setSaving(true);
    try {
      const payload = {
        status: draft.status,
        payment_status: draft.payment_status,
        quote_amount_cents: draft.quote_amount_cents === '' ? null : Number(draft.quote_amount_cents),
        service_address: draft.service_address,
        service_city: draft.service_city,
        preferred_date: draft.preferred_date,
        preferred_time_window: draft.preferred_time_window,
        on_site_contact_name: draft.on_site_contact_name,
        on_site_contact_phone: draft.on_site_contact_phone,
        access_notes: draft.access_notes,
        payment_method: draft.payment_method,
        payment_reference: draft.payment_reference,
        admin_notes: note,
      };
      const { request: updated } = await updateDirectAdminRequest(id, payload);
      setRequest(updated);
      toast.success(t('directAdminPortal.workOrderSaved', { defaultValue: 'Work order saved.' }));
    } catch (error) {
      toast.error(t('directAdminPortal.couldNotSaveWorkOrder', { defaultValue: 'Could not save work order.' }));
    } finally {
      setSaving(false);
    }
  };

  const confirmProof = async () => {
    setSaving(true);
    try {
      const { request: updated } = await confirmDirectProof(id, { note: 'Confirmed by Direct admin.' });
      setRequest(updated);
      toast.success(t('directAdminPortal.proofConfirmed', { defaultValue: 'Proof confirmed.' }));
    } catch (error) {
      toast.error(t('directAdminPortal.couldNotConfirmProof', { defaultValue: 'Could not confirm proof.' }));
    } finally {
      setSaving(false);
    }
  };

  if (loading && !request) {
    return (
      <AdminShell title={header.title} subtitle={header.subtitle} profile={profile} profileError={profileError} onRetryProfile={retryProfile} right={<div className="text-sm text-fg-slate">{t('directAdminPortal.loading', { defaultValue: 'Loading…' })}</div>}>
        <SectionCard title={t('directAdminPortal.loading', { defaultValue: 'Loading…' })} eyebrow={t('directAdminPortal.directWord', { defaultValue: 'Direct' })}>
          <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.fetchingRecord', { defaultValue: 'Fetching the record…' })}</div>
        </SectionCard>
      </AdminShell>
    );
  }

  if (!request) {
    return (
      <AdminShell title={header.title} subtitle={header.subtitle} profile={profile} profileError={profileError} onRetryProfile={retryProfile} right={<div className="text-sm text-fg-slate">{loadError ? t('common.sectionLoadFailed') : t('directAdminPortal.noRecordFound', { defaultValue: 'No record found.' })}</div>}>
        {loadError ? <SectionLoadError onRetry={() => setLoadRetry((n) => n + 1)} /> : (
          <SectionCard title={t('directAdminPortal.noRecordFound', { defaultValue: 'No record found.' })} eyebrow={t('directAdminPortal.directWord', { defaultValue: 'Direct' })}>
            <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.requestNotAvailable', { defaultValue: 'This request is not available.' })}</div>
          </SectionCard>
        )}
      </AdminShell>
    );
  }

  return (
    <AdminShell
      title={`${header.title} #${request.id}`}
      subtitle={header.subtitle}
      profile={profile} profileError={profileError} onRetryProfile={retryProfile}
      right={(
        <div className="space-y-3 text-sm leading-6 text-fg-slate">
          <div><strong className="text-fg-white">{t('directAdminPortal.customerWord', { defaultValue: 'Customer' })}:</strong> {request.firstName} {request.lastName}</div>
          <div><strong className="text-fg-white">{t('directAdminPortal.statusWord', { defaultValue: 'Status' })}:</strong> {statusLabel(request.status, t)}</div>
          <div><strong className="text-fg-white">{t('directAdminPortal.paymentWord', { defaultValue: 'Payment' })}:</strong> {paymentLabel(request.paymentStatus, t)}</div>
          <div className="flex flex-wrap gap-2">
            <Link to={`/direct/jobs/${request.id}`} className="rounded-full bg-solid-orange px-4 py-2.5 text-sm font-semibold text-on-solid">{t('directAdminPortal.publicJobView', { defaultValue: 'Open public job view' })}</Link>
            <Link to="/direct/admin/inbox" className="rounded-full border border-veil/10 bg-veil/5 px-4 py-2.5 text-sm font-semibold text-fg-white">{t('directAdminPortal.backToInbox', { defaultValue: 'Back to inbox' })}</Link>
          </div>
        </div>
      )}
    >
      {loadError && <div className="mb-4"><SectionLoadError compact onRetry={() => setLoadRetry((n) => n + 1)} /></div>}
      <div className="grid gap-4 xl:grid-cols-[1fr_0.95fr]">
        <SectionCard title={request.serviceCategory || t('directAdminPortal.caseDefaultTitle', { defaultValue: 'Direct request' })} eyebrow={t('directAdminPortal.recordWord', { defaultValue: 'Record' })}>
          <RequestSnapshot request={request} />
          <div className="mt-4 rounded-2xl border border-veil/10 bg-veil/5 p-4">
            <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('directAdminPortal.notes', { defaultValue: 'Notes' })}</div>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-7 text-fg-slate">{request.details || t('directAdminPortal.noDetails', { defaultValue: 'No details provided.' })}</p>
          </div>
          {request.proofAttachment?.url && (
            <div className="mt-4 rounded-2xl border border-veil/10 bg-veil/5 p-4 text-sm text-fg-slate">
              <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('directAdminPortal.paymentProof', { defaultValue: 'Payment proof' })}</div>
              <a href={request.proofAttachment.url} target="_blank" rel="noreferrer" className="mt-2 inline-flex text-fg-orange underline">{t('directAdminPortal.openUploadedProof', { defaultValue: 'Open uploaded proof' })}</a>
            </div>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            {(request.messages || []).slice(0, 5).map((message) => (
              <span key={message.id} className="rounded-full border border-veil/10 bg-surf-slate-950/70 px-3 py-1.5 text-xs text-fg-slate">
                {message.senderRole}: {message.message.slice(0, 30)}
              </span>
            ))}
          </div>
        </SectionCard>

        <SectionCard title={t('directAdminPortal.editFields', { defaultValue: 'Edit fields' })} eyebrow={t('directAdminPortal.ops', { defaultValue: 'Ops' })}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('directAdminPortal.statusLabel', { defaultValue: 'Status' })}><Select value={draft.status} onChange={(e) => setDraft((current) => ({ ...current, status: e.target.value }))}>{STATUS_OPTIONS.map((item) => <option key={item} value={item}>{statusLabel(item, t)}</option>)}</Select></Field>
            <Field label={t('directAdminPortal.paymentStatus', { defaultValue: 'Payment status' })}><Select value={draft.payment_status} onChange={(e) => setDraft((current) => ({ ...current, payment_status: e.target.value }))}>{PAYMENT_OPTIONS.map((item) => <option key={item} value={item}>{paymentLabel(item, t)}</option>)}</Select></Field>
            <Field label={t('directAdminPortal.quoteAmount', { defaultValue: 'Quote amount (cents)' })}><Input type="number" value={draft.quote_amount_cents} onChange={(e) => setDraft((current) => ({ ...current, quote_amount_cents: e.target.value }))} /></Field>
            <Field label={t('directAdminPortal.paymentMethod', { defaultValue: 'Payment method' })}><Input value={draft.payment_method} onChange={(e) => setDraft((current) => ({ ...current, payment_method: e.target.value }))} /></Field>
            <Field label={t('directAdminPortal.paymentReference', { defaultValue: 'Payment reference' })}><Input value={draft.payment_reference} onChange={(e) => setDraft((current) => ({ ...current, payment_reference: e.target.value }))} /></Field>
            <Field label={t('directAdminPortal.preferredDate', { defaultValue: 'Preferred date' })}><Input type="date" value={draft.preferred_date} onChange={(e) => setDraft((current) => ({ ...current, preferred_date: e.target.value }))} /></Field>
            <Field label={t('directAdminPortal.timeWindow', { defaultValue: 'Time window' })}><Input value={draft.preferred_time_window} onChange={(e) => setDraft((current) => ({ ...current, preferred_time_window: e.target.value }))} /></Field>
            <Field label={t('directAdminPortal.serviceCity', { defaultValue: 'Service city' })}><Input value={draft.service_city} onChange={(e) => setDraft((current) => ({ ...current, service_city: e.target.value }))} /></Field>
            <Field label={t('directAdminPortal.contactName', { defaultValue: 'Contact name' })}><Input value={draft.on_site_contact_name} onChange={(e) => setDraft((current) => ({ ...current, on_site_contact_name: e.target.value }))} /></Field>
            <Field label={t('directAdminPortal.contactPhone', { defaultValue: 'Contact phone' })}><Input value={draft.on_site_contact_phone} onChange={(e) => setDraft((current) => ({ ...current, on_site_contact_phone: e.target.value }))} /></Field>
            <Field label={t('directAdminPortal.serviceAddress', { defaultValue: 'Service address' })}><Input value={draft.service_address} onChange={(e) => setDraft((current) => ({ ...current, service_address: e.target.value }))} /></Field>
          </div>
          <div className="mt-4">
            <Field label={t('directAdminPortal.accessNotes', { defaultValue: 'Access notes' })}><Textarea rows={4} value={draft.access_notes} onChange={(e) => setDraft((current) => ({ ...current, access_notes: e.target.value }))} /></Field>
          </div>
          <div className="mt-4">
            <Field label={t('directAdminPortal.internalNote', { defaultValue: 'Internal note' })}><Textarea rows={4} value={note} onChange={(e) => setNote(e.target.value)} hint={t('directAdminPortal.internalNoteHint', { defaultValue: 'Visible to staff, not exposed publicly.' })} /></Field>
          </div>
          <div className="mt-4 flex flex-wrap gap-3">
            <button type="button" onClick={save} disabled={saving} className="rounded-full bg-solid-orange px-4 py-2.5 text-sm font-semibold text-on-solid disabled:opacity-85">{saving ? t('directAdminPortal.saving', { defaultValue: 'Saving…' }) : t('directAdminPortal.saveChanges', { defaultValue: 'Save changes' })}</button>
            {mode === 'payment' && (
              <>
                <button type="button" onClick={confirmProof} disabled={saving} className="rounded-full bg-solid-emerald px-4 py-2.5 text-sm font-semibold text-on-solid disabled:opacity-85">{t('directAdminPortal.confirmProof', { defaultValue: 'Confirm proof' })}</button>
                <button type="button" onClick={() => setDraft((current) => ({ ...current, payment_status: 'disputed' }))} disabled={saving} className="rounded-full border border-veil/10 bg-veil/5 px-4 py-2.5 text-sm font-semibold text-fg-white">{t('directAdminPortal.markDisputed', { defaultValue: 'Mark disputed' })}</button>
              </>
            )}
          </div>
        </SectionCard>
      </div>
    </AdminShell>
  );
}

function DirectAdminCustomerView() {
  const { t } = useTranslation();
  const { userId } = useParams();
  const [profile, , profileError, retryProfile] = useDirectAdminProfile();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    getDirectAdminCustomer(userId)
      .then((next) => {
        if (!active) return;
        setData(next?.customer || null);
        setLoading(false);
      })
      .catch((loadError) => {
        if (!active) return;
        const message = t('directAdminPortal.failedToLoadCustomer', { defaultValue: 'Failed to load customer' });
        setError(message);
        toast.error(message);
        setLoading(false);
      });
    return () => { active = false; };
  }, [userId, reloadKey, t]);
  return (
    <AdminShell title={t('directAdminPortal.customerCrmTitle', { id: userId || '', defaultValue: 'Customer CRM #{{id}}' })} subtitle={t('directAdminPortal.customerCrmSubtitle', { defaultValue: 'See repeat work, preferences, and saved locations for a customer.' })} profile={profile} profileError={profileError} onRetryProfile={retryProfile} right={<div className="text-sm text-fg-slate">{t('directAdminPortal.customerCrmRight', { defaultValue: 'Use this to understand repeat work and preferences.' })}</div>}>
      {loading ? (
        <SectionCard title={t('directAdminPortal.loading', { defaultValue: 'Loading…' })} eyebrow={t('directAdminPortal.customerWord', { defaultValue: 'Customer' })}><div className="text-sm text-fg-slate-muted">{t('directAdminPortal.fetchingCustomer', { defaultValue: 'Fetching customer details…' })}</div></SectionCard>
      ) : error ? (
        <SectionCard title={t('directAdminPortal.customerErrorTitle', { defaultValue: 'Customer details unavailable' })} eyebrow={t('directAdminPortal.customerWord', { defaultValue: 'Customer' })}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-fg-red-strong">{error}</p>
            <button type="button" onClick={() => setReloadKey((current) => current + 1)} className="rounded-xl border border-line-red-400/65 px-3 py-2 text-xs font-semibold text-fg-red-strong hover:bg-red-500/10">{t('directAdminPortal.retry', { defaultValue: 'Try again' })}</button>
          </div>
        </SectionCard>
      ) : data ? (
        <div className="grid gap-4 xl:grid-cols-[1.05fr_0.95fr]">
          <SectionCard title={t('directAdminPortal.requestsWord', { defaultValue: 'Requests' })} eyebrow={t('directAdminPortal.historyWord', { defaultValue: 'History' })}>
            <div className="space-y-2">
              {(data.requests || []).map((item) => (
                <Link key={item.id} to={`/direct/admin/jobs/${item.id}`} className="block rounded-2xl border border-veil/10 bg-veil/5 p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-fg-white">{item.serviceCategory}</div>
                      <div className="mt-1 text-sm text-fg-slate-muted">{item.serviceLocation || item.serviceCity || '—'}</div>
                    </div>
                    <Chip tone="blue">{statusLabel(item.status, t)}</Chip>
                  </div>
                </Link>
              ))}
            </div>
          </SectionCard>
          <SectionCard title={t('directAdminPortal.locationsWord', { defaultValue: 'Locations' })} eyebrow={t('directAdminPortal.crmWord', { defaultValue: 'CRM' })}>
            <div className="space-y-2">
              {(data.locations || []).map((location) => (
                <div key={location.id} className="rounded-2xl border border-veil/10 bg-veil/5 p-4 text-sm text-fg-slate">
                  <div className="font-semibold text-fg-white">{location.label}{location.isDefault ? t('directAdminPortal.defaultSuffix', { defaultValue: ' · default' }) : ''}</div>
                  <div className="mt-1">{location.addressLine1}{location.addressLine2 ? `, ${location.addressLine2}` : ''}</div>
                  <div>{location.city}{location.region ? `, ${location.region}` : ''} {location.postalCode}</div>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>
      ) : (
        <SectionCard title={t('directAdminPortal.noRecordFound', { defaultValue: 'No record found.' })} eyebrow={t('directAdminPortal.customerWord', { defaultValue: 'Customer' })}>
          <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.requestNotAvailable', { defaultValue: 'This request is not available.' })}</div>
        </SectionCard>
      )}
    </AdminShell>
  );
}

function DirectAdminSettingsView() {
  const { t } = useTranslation();
  const [profile, setProfile, profileError, retryProfile] = useDirectAdminProfile();
  const [saving, setSaving] = useState(false);
  const update = (key) => (e) => setProfile((current) => ({ ...current, [key]: e.target.value }));
  const save = async () => {
    setSaving(true);
    try {
      await updateDirectAdminSettings({
        companyName: profile.companyName,
        headline: profile.headline,
        minimumPriceCents: profile.minimumPriceCents,
        availabilityText: profile.availabilityText,
        baseCity: profile.baseCity,
        publicNote: profile.publicNote,
        travelDays: profile.travelDays.join(', '),
        travelCities: profile.travelCities.join(', '),
        supportEmail: profile.supportEmail,
        supportPhone: profile.supportPhone,
      });
      toast.success(t('directAdminPortal.settingsSaved', { defaultValue: 'Direct settings saved.' }));
    } catch (error) {
      toast.error(t('directAdminPortal.couldNotSaveSettings', { defaultValue: 'Could not save settings.' }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminShell title={t('directAdminPortal.settingsTitle', { defaultValue: 'Direct settings' })} subtitle={t('directAdminPortal.settingsBody', { defaultValue: 'Update marketing copy, minimums, and support contacts. Tools and coverage are managed in Catalog and Service Areas.' })} profile={profile} profileError={profileError} onRetryProfile={retryProfile} right={<div className="text-sm text-fg-slate">{t('directAdminPortal.settingsRight', { defaultValue: 'These settings drive the public Direct landing page.' })}</div>}>
      <div className="grid gap-4 xl:grid-cols-[1fr_0.9fr]">
        <SectionCard title={t('directAdminPortal.publicSettings', { defaultValue: 'Public settings' })} eyebrow={t('directAdminPortal.directWord', { defaultValue: 'Direct' })}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('directAdminPortal.companyName', { defaultValue: 'Company name' })}><Input value={profile.companyName} onChange={update('companyName')} /></Field>
            <Field label={t('directAdminPortal.baseCityWord', { defaultValue: 'Base city' })}><Input value={profile.baseCity} onChange={update('baseCity')} /></Field>
            <Field label={t('directAdminPortal.startingPriceCents', { defaultValue: 'Starting price (cents)' })}><Input type="number" value={profile.minimumPriceCents} onChange={(e) => setProfile((current) => ({ ...current, minimumPriceCents: Number(e.target.value) || 0 }))} /></Field>
            <Field label={t('directAdminPortal.availabilityTextLabel', { defaultValue: 'Availability text' })}><Input value={profile.availabilityText} onChange={update('availabilityText')} /></Field>
          </div>
          <div className="mt-4">
            <Field label={t('directAdminPortal.headlineLabel', { defaultValue: 'Headline' })}><Textarea rows={3} value={profile.headline} onChange={update('headline')} /></Field>
          </div>
          <div className="mt-4">
            <Field label={t('directAdminPortal.publicNoteLabel', { defaultValue: 'Public note' })}><Textarea rows={4} value={profile.publicNote} onChange={update('publicNote')} /></Field>
          </div>
          <div className="mt-4 rounded-2xl border border-line-orange-500/55 bg-orange-500/5 p-4 text-sm text-fg-orange-strong">
            <p className="font-semibold">{t('directAdminPortal.inventoryMovedBanner', { defaultValue: 'Tools and coverage moved' })}</p>
            <p className="mt-1 text-xs leading-5 text-fg-orange-strong/80">{t('directAdminPortal.inventoryMovedBody', { defaultValue: 'Manage offer inventory in Catalog and Service Areas — Settings no longer edits tools or coverage lists.' })}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link to="/direct/admin/catalog" className="rounded-full border border-line-orange-500/65 px-3 py-1.5 text-xs font-semibold text-fg-orange-strong hover:bg-orange-500/10">{t('directAdminPortal.openCatalog', { defaultValue: 'Open Catalog' })}</Link>
              <Link to="/admin/direct-service-areas" className="rounded-full border border-line-orange-500/65 px-3 py-1.5 text-xs font-semibold text-fg-orange-strong hover:bg-orange-500/10">{t('directAdminPortal.openServiceAreas', { defaultValue: 'Open Service Areas' })}</Link>
            </div>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label={t('directAdminPortal.travelDays', { defaultValue: 'Travel days' })}><Textarea rows={3} value={profile.travelDays.join(', ')} onChange={(e) => setProfile((current) => ({ ...current, travelDays: e.target.value.split(',').map((item) => item.trim()).filter(Boolean) }))} /></Field>
            <Field label={t('directAdminPortal.travelCities', { defaultValue: 'Travel cities' })}><Textarea rows={3} value={profile.travelCities.join(', ')} onChange={(e) => setProfile((current) => ({ ...current, travelCities: e.target.value.split(',').map((item) => item.trim()).filter(Boolean) }))} /></Field>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label={t('directAdminPortal.supportEmail', { defaultValue: 'Support email' })}><Input value={profile.supportEmail || ''} onChange={update('supportEmail')} /></Field>
            <Field label={t('directAdminPortal.supportPhone', { defaultValue: 'Support phone' })}><Input value={profile.supportPhone || ''} onChange={update('supportPhone')} /></Field>
          </div>
          <div className="mt-4">
            <button type="button" onClick={save} disabled={saving || profileError} className="rounded-full bg-solid-orange px-4 py-2.5 text-sm font-semibold text-on-solid disabled:opacity-85">{saving ? t('directAdminPortal.saving', { defaultValue: 'Saving…' }) : t('directAdminPortal.saveSettings', { defaultValue: 'Save settings' })}</button>
          </div>
        </SectionCard>

        <SectionCard title={t('directAdminPortal.preview', { defaultValue: 'Preview' })} eyebrow={t('directAdminPortal.publicPageWord', { defaultValue: 'Public page' })}>
          <div className="space-y-4 text-sm leading-6 text-fg-slate">
            <div><strong className="text-fg-white">{t('directAdminPortal.minimumPrice', { defaultValue: 'Minimum price' })}:</strong> {currencyLabel(profile.minimumPriceCents)}</div>
            <div><strong className="text-fg-white">{t('directAdminPortal.travelDays', { defaultValue: 'Travel days' })}:</strong> {(profile.travelDays || []).join(', ')}</div>
            <div><strong className="text-fg-white">{t('directAdminPortal.travelCities', { defaultValue: 'Travel cities' })}:</strong> {(profile.travelCities || []).join(', ')}</div>
          </div>
        </SectionCard>
      </div>
    </AdminShell>
  );
}

function DirectAdminReportsView() {
  const { t } = useTranslation();
  const [profile, , profileError, retryProfile] = useDirectAdminProfile();
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    getDirectAdminReports()
      .then((data) => {
        if (!active) return;
        setReport(data?.report || null);
        setLoading(false);
      })
      .catch((loadError) => {
        if (!active) return;
        setError(t('directAdminPortal.reportsLoadError', { defaultValue: 'Could not load reports.' }));
        setLoading(false);
      });
    return () => { active = false; };
  }, [reloadKey, t]);
  return (
    <AdminShell title={t('directAdminPortal.reporting', { defaultValue: 'Reporting' })} subtitle={t('directAdminPortal.reportingSubtitle', { defaultValue: 'Leads, conversion, completed work, and payment status at a glance.' })} profile={profile} profileError={profileError} onRetryProfile={retryProfile} right={<div className="text-sm text-fg-slate">{t('directAdminPortal.weeklyReview', { defaultValue: 'Use this for weekly review.' })}</div>}>
      {loading ? (
        <SectionCard title={t('directAdminPortal.loading', { defaultValue: 'Loading…' })} eyebrow={t('directAdminPortal.reporting', { defaultValue: 'Reporting' })}>
          <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.fetchingData', { defaultValue: 'Fetching Direct operations data…' })}</div>
        </SectionCard>
      ) : error ? (
        <SectionCard title={t('directAdminPortal.reportsErrorTitle', { defaultValue: 'Reports unavailable' })} eyebrow={t('directAdminPortal.reporting', { defaultValue: 'Reporting' })}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-fg-red-strong">{error}</p>
            <button type="button" onClick={() => setReloadKey((current) => current + 1)} className="rounded-xl border border-line-red-400/65 px-3 py-2 text-xs font-semibold text-fg-red-strong hover:bg-red-500/10">{t('directAdminPortal.retry', { defaultValue: 'Try again' })}</button>
          </div>
        </SectionCard>
      ) : (
      <>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MiniStat label={t('directAdminPortal.miniTotalRequests', { defaultValue: 'Total requests' })} value={report?.total_requests || 0} icon={ClipboardList} tone="blue" />
        <MiniStat label={t('directAdminPortal.miniAccepted', { defaultValue: 'Accepted' })} value={report?.accepted_requests || 0} icon={CheckCircle2} tone="emerald" />
        <MiniStat label={t('directAdminPortal.miniCompleted', { defaultValue: 'Completed' })} value={report?.completed_requests || 0} icon={TrendingUp} tone="violet" />
        <MiniStat label={t('directAdminPortal.miniOutstanding', { defaultValue: 'Outstanding' })} value={report?.outstanding_payments || 0} icon={AlertTriangle} tone="orange" />
      </div>
      <div className="mt-4">
        <SectionCard title={t('directAdminPortal.summary', { defaultValue: 'Summary' })} eyebrow={t('directAdminPortal.ops', { defaultValue: 'Ops' })}>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 text-sm text-fg-slate">
            <InfoRow label={t('directAdminPortal.infoRequested', { defaultValue: 'Requested' })} value={report?.requested_requests || 0} />
            <InfoRow label={t('directAdminPortal.infoQuoted', { defaultValue: 'Quoted' })} value={report?.quoted_requests || 0} />
            <InfoRow label={t('directAdminPortal.infoScheduled', { defaultValue: 'Scheduled' })} value={report?.scheduled_requests || 0} />
            <InfoRow label={t('directAdminPortal.infoConfirmedPayments', { defaultValue: 'Confirmed payments' })} value={report?.confirmed_payments || 0} />
            <InfoRow label={t('directAdminPortal.infoOutstandingPayments', { defaultValue: 'Outstanding payments' })} value={report?.outstanding_payments || 0} />
            <InfoRow label={t('directAdminPortal.infoTotal', { defaultValue: 'Total' })} value={report?.total_requests || 0} />
          </div>
        </SectionCard>
      </div>
      </>
      )}
    </AdminShell>
  );
}

function DirectAdminTeamView() {
  const { t } = useTranslation();
  const [profile, , profileError, retryProfile] = useDirectAdminProfile();
  const [team, setTeam] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    getDirectAdminTeam()
      .then((data) => {
        if (!active) return;
        setTeam(Array.isArray(data?.members) ? data.members : []);
        setLoading(false);
      })
      .catch((loadError) => {
        if (!active) return;
        setError(t('directAdminPortal.teamLoadError', { defaultValue: 'Could not load team.' }));
        setLoading(false);
      });
    return () => { active = false; };
  }, [reloadKey, t]);
  return (
    <AdminShell title={t('directAdminPortal.teamAccess', { defaultValue: 'Team access' })} subtitle={t('directAdminPortal.teamAccessSubtitle', { defaultValue: 'See which staff members can access the Direct ops flow.' })} profile={profile} profileError={profileError} onRetryProfile={retryProfile} right={<div className="text-sm text-fg-slate">{t('directAdminPortal.grantAccess', { defaultValue: 'Grant access from your main admin user management later if needed.' })}</div>}>
      <SectionCard title={t('directAdminPortal.staff', { defaultValue: 'Staff' })} eyebrow={t('directAdminPortal.access', { defaultValue: 'Access' })}>
        <div className="space-y-2">
          {loading ? (
            <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.loading', { defaultValue: 'Loading…' })}</div>
          ) : error ? (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line-red-500/55 bg-red-500/10 p-4 text-sm text-fg-red-strong">
              <span>{error}</span>
              <button type="button" onClick={() => setReloadKey((current) => current + 1)} className="rounded-xl border border-line-red-400/65 px-3 py-2 text-xs font-semibold text-fg-red-strong hover:bg-red-500/10">{t('directAdminPortal.retry', { defaultValue: 'Try again' })}</button>
            </div>
          ) : team.length === 0 ? (
            <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.noTeamMembers', { defaultValue: 'No team members found.' })}</div>
          ) : team.map((member) => (
            <div key={member.id} className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-fg-white">{member.firstName} {member.lastName}</div>
                  <div className="mt-1 text-sm text-fg-slate-muted">{member.email}</div>
                </div>
                <Chip tone={member.role === 'super_admin' ? 'violet' : 'orange'}>{member.role}</Chip>
              </div>
            </div>
          ))}
        </div>
      </SectionCard>
    </AdminShell>
  );
}

function DirectAdminEmailTestView() {
  const { t } = useTranslation();
  const [profile, , profileError, retryProfile] = useDirectAdminProfile();
  const { user, loading, isStaff } = useAdminAccess();
  const [recipientEmail, setRecipientEmail] = useState('');
  const [subject, setSubject] = useState(() => t('directAdminPortal.emailTestDefaultSubject', { defaultValue: 'OxSteed email test' }));
  const [message, setMessage] = useState(() => t('directAdminPortal.emailTestDefaultMessage', { defaultValue: 'If you received this, the OxSteed email system is working.' }));
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (user?.email) setRecipientEmail((current) => current || user.email);
  }, [user?.email]);

  if (loading) {
    return (
      <PageShell>
        <div className="mx-auto max-w-4xl px-4 py-10 text-fg-slate">{t('directAdminPortal.loading', { defaultValue: 'Loading…' })}</div>
      </PageShell>
    );
  }

  if (!isStaff) return <NoAccess />;

  const handleSend = async () => {
    const nextRecipient = recipientEmail.trim() || user?.email || '';
    if (!nextRecipient) {
      toast.error(t('directAdminPortal.recipientRequired', { defaultValue: 'Recipient email is required.' }));
      return;
    }

    setSending(true);
    setResult(null);
    try {
      const data = await sendDirectAdminTestEmail({
        recipientEmail: nextRecipient,
        subject: subject.trim() || t('directAdminPortal.emailTestDefaultSubject', { defaultValue: 'OxSteed email test' }),
        message: message.trim() || t('directAdminPortal.emailTestDefaultMessage', { defaultValue: 'If you received this, the OxSteed email system is working.' }),
      });
      setResult({ status: 'success', ...data });
      toast.success(t('directAdminPortal.testEmailSent', { defaultValue: 'Test email sent to {{email}}' }).replace('{{email}}', data.recipientEmail || nextRecipient));
    } catch (error) {
      const errorMessage = t('directAdminPortal.couldNotSendTestEmail', { defaultValue: 'Could not send test email.' });
      setResult({ status: 'error', error: errorMessage });
      toast.error(errorMessage);
    } finally {
      setSending(false);
    }
  };

  return (
    <AdminShell
      title={t('directAdminPortal.emailTestTitle', { defaultValue: 'Email test' })}
      subtitle={t('directAdminPortal.emailTestSubtitle', { defaultValue: 'Send a real email through the live Direct mail configuration and confirm delivery before using it in production flows.' })}
      profile={profile} profileError={profileError} onRetryProfile={retryProfile}
      right={(
        <div className="space-y-3 text-sm leading-6 text-fg-slate">
          <div>{t('directAdminPortal.emailTestRight1', { defaultValue: 'This page uses the same mail transport Direct requests rely on.' })}</div>
          <div>{t('directAdminPortal.emailTestRight2', { defaultValue: 'Default recipient: your signed-in admin email.' })}</div>
          <div>{t('directAdminPortal.emailTestRight3', { defaultValue: 'If it fails, check the provider keys and from-address settings in Coolify.' })}</div>
        </div>
      )}
    >
      <div className="grid gap-6 xl:grid-cols-[1.15fr_0.85fr]">
        <SectionCard title={t('directAdminPortal.sendTestEmail', { defaultValue: 'Send a test email' })} eyebrow={t('directAdminPortal.emailWord', { defaultValue: 'Email' })}>
          <div className="grid gap-4">
            <Field label={t('directAdminPortal.recipientEmail', { defaultValue: 'Recipient email' })} required hint={t('directAdminPortal.recipientHint', { defaultValue: 'Defaults to your signed-in admin email.' })}>
              <Input
                type="email"
                value={recipientEmail}
                onChange={(event) => setRecipientEmail(event.target.value)}
                placeholder={user?.email || t('directAdminPortal.emailPlaceholder', { defaultValue: 'name@example.com' })}
              />
            </Field>

            <div className="grid gap-4 md:grid-cols-2">
              <Field label={t('directAdminPortal.subjectWord', { defaultValue: 'Subject' })} required>
                <Input value={subject} onChange={(event) => setSubject(event.target.value)} />
              </Field>
              <Field label={t('directAdminPortal.quickActions', { defaultValue: 'Quick actions' })}>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => setRecipientEmail(user?.email || '')}
                    className="rounded-full border border-veil/10 bg-veil/5 px-4 py-2.5 text-sm font-semibold text-fg-white transition hover:bg-veil/10"
                  >
                    {t('directAdminPortal.useMyEmail', { defaultValue: 'Use my email' })}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubject(t('directAdminPortal.emailTestDefaultSubject', { defaultValue: 'OxSteed email test' }))}
                    className="rounded-full border border-veil/10 bg-veil/5 px-4 py-2.5 text-sm font-semibold text-fg-white transition hover:bg-veil/10"
                  >
                    {t('directAdminPortal.resetSubject', { defaultValue: 'Reset subject' })}
                  </button>
                </div>
              </Field>
            </div>

            <Field label={t('directAdminPortal.messageWord', { defaultValue: 'Message' })} required hint={t('directAdminPortal.messageHint', { defaultValue: 'This becomes the body of the email.' })}>
              <Textarea rows={7} value={message} onChange={(event) => setMessage(event.target.value)} />
            </Field>

            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={handleSend}
                disabled={sending}
                className="inline-flex items-center gap-2 rounded-full bg-solid-orange px-5 py-3 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover disabled:cursor-not-allowed disabled:opacity-85"
              >
                <Mail size={15} />
                {sending ? t('directAdminPortal.sending', { defaultValue: 'Sending…' }) : t('directAdminPortal.sendTestEmail', { defaultValue: 'Send a test email' })}
              </button>
            </div>
          </div>
        </SectionCard>

        <div className="space-y-6">
          <SectionCard title={t('directAdminPortal.whatThisChecks', { defaultValue: 'What this checks' })} eyebrow={t('directAdminPortal.verificationWord', { defaultValue: 'Verification' })}>
            <div className="space-y-3 text-sm leading-6 text-fg-slate">
              <p>{t('directAdminPortal.emailCheck1', { defaultValue: 'It sends a real transactional email using the live Direct mail configuration.' })}</p>
              <p>{t('directAdminPortal.emailCheck2', { defaultValue: 'It confirms the sender, recipient, subject, and HTML rendering all work together.' })}</p>
              <p>{t('directAdminPortal.emailCheck3', { defaultValue: 'Use it after changing API keys, from-address settings, or deployment env vars.' })}</p>
            </div>
          </SectionCard>

          <SectionCard title={t('directAdminPortal.latestResult', { defaultValue: 'Latest result' })} eyebrow={t('directAdminPortal.statusWord', { defaultValue: 'Status' })}>
            {result ? (
              result.status === 'success' ? (
                <div className="space-y-3 text-sm leading-6 text-fg-slate">
                  <div className="rounded-2xl border border-line-emerald-500/55 bg-emerald-500/10 p-4 text-fg-emerald-strong">
                    {t('directAdminPortal.emailSentSuccess', { defaultValue: 'Test email sent successfully.' })}
                  </div>
                  <InfoRow label={t('directAdminPortal.recipientEmail', { defaultValue: 'Recipient email' })} value={result.recipientEmail} />
                  <InfoRow label={t('directAdminPortal.subjectWord', { defaultValue: 'Subject' })} value={result.subject} />
                  <InfoRow label={t('directAdminPortal.providerMessageId', { defaultValue: 'Provider message ID' })} value={result.providerMessageId || '—'} />
                </div>
              ) : (
                <div className="rounded-2xl border border-line-red-500/55 bg-red-500/10 p-4 text-sm leading-6 text-fg-red-strong">
                  {result.error || t('directAdminPortal.emailTestFailed', { defaultValue: 'The email test failed.' })}
                </div>
              )
            ) : (
              <div className="text-sm leading-6 text-fg-slate-muted">
                {t('directAdminPortal.noTestSentYet', { defaultValue: 'No test has been sent yet. Use the button above to confirm the mail stack.' })}
              </div>
            )}
          </SectionCard>
        </div>
      </div>
    </AdminShell>
  );
}

function DirectAdminLanding() {
  const { t } = useTranslation();
  const [profile, , profileError, retryProfile] = useDirectAdminProfile();
  const [isStaff, setIsStaff] = useState(true);
  const { user, loading } = useAdminAccess();
  useEffect(() => {
    if (!loading) setIsStaff(Boolean(user && ['admin', 'super_admin'].includes(user.role)));
  }, [loading, user]);
  if (loading) {
    return (
      <PageShell>
        <div className="mx-auto max-w-4xl px-4 py-10 text-fg-slate">{t('directAdminPortal.loading', { defaultValue: 'Loading…' })}</div>
      </PageShell>
    );
  }
  if (!isStaff) return <Navigate to="/dashboard" replace />;
  return (
    <AdminShell
      title={t('directAdminPortal.directAdminLandingTitle', { defaultValue: 'OxSteed Direct admin' })}
      subtitle={t('directAdminPortal.directAdminLandingSubtitle', { defaultValue: 'Internal operations for company-owned Direct service: quote, schedule, proof, and customer history.' })}
      profile={profile} profileError={profileError} onRetryProfile={retryProfile}
      right={(
        <div className="space-y-3 text-sm text-fg-slate">
          <div>{t('directAdminPortal.landingBody', { defaultValue: 'Quote requests, dispatch, payment proof, and service records live here.' })}</div>
          <Link to="/direct/admin/inbox" className="inline-flex items-center gap-2 rounded-2xl bg-solid-orange px-4 py-3 font-semibold text-on-solid">{t('directAdminPortal.openInbox', { defaultValue: 'Open inbox' })} <ChevronRight size={16} /></Link>
        </div>
      )}
    >
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Link to="/direct/admin/dashboard" className="rounded-[24px] border border-veil/10 bg-veil/5 p-5">
          <div className="text-sm uppercase tracking-[0.2em] text-fg-slate-muted">{t('directAdminPortal.dashboardEyebrow', { defaultValue: 'Dashboard' })}</div>
          <div className="mt-2 text-xl font-semibold text-fg-white">{t('directAdminPortal.landingCardPipeline', { defaultValue: 'Pipeline and urgent items' })}</div>
          <p className="mt-2 text-sm leading-6 text-fg-slate-muted">{t('directAdminPortal.landingCardPipelineBody', { defaultValue: 'Open counts, upcoming jobs, and unpaid work.' })}</p>
        </Link>
        <Link to="/direct/admin/inbox" className="rounded-[24px] border border-veil/10 bg-veil/5 p-5">
          <div className="text-sm uppercase tracking-[0.2em] text-fg-slate-muted">{t('directAdminPortal.inboxEyebrow', { defaultValue: 'Inbox' })}</div>
          <div className="mt-2 text-xl font-semibold text-fg-white">{t('directAdminPortal.landingCardQueue', { defaultValue: 'Quote requests queue' })}</div>
          <p className="mt-2 text-sm leading-6 text-fg-slate-muted">{t('directAdminPortal.landingCardQueueBody', { defaultValue: 'Review requests and turn them into estimates.' })}</p>
        </Link>
        <Link to="/direct/admin/settings" className="rounded-[24px] border border-veil/10 bg-veil/5 p-5">
          <div className="text-sm uppercase tracking-[0.2em] text-fg-slate-muted">{t('directAdminPortal.settings', { defaultValue: 'Settings' })}</div>
          <div className="mt-2 text-xl font-semibold text-fg-white">{t('directAdminPortal.landingCardServiceArea', { defaultValue: 'Service area and tools' })}</div>
          <p className="mt-2 text-sm leading-6 text-fg-slate-muted">{t('directAdminPortal.landingCardServiceAreaBody', { defaultValue: 'Update minimums, marketing copy, travel days, and support contacts.' })}</p>
        </Link>
        <a href="/admin/direct-service-areas" className="rounded-[24px] border border-line-orange-500/55 bg-orange-500/5 p-5">
          <div className="text-sm uppercase tracking-[0.2em] text-fg-orange">{t('directAdminPortal.coverageControls', { defaultValue: 'Coverage controls' })}</div>
          <div className="mt-2 text-xl font-semibold text-fg-white">{t('directAdminPortal.landingCardCoverage', { defaultValue: 'Manage service areas' })}</div>
          <p className="mt-2 text-sm leading-6 text-fg-slate-muted">{t('directAdminPortal.landingCardCoverageBody', { defaultValue: 'Add or update live map coverage and distance radii.' })}</p>
        </a>
        <Link to="/direct/admin/email-test" className="rounded-[24px] border border-veil/10 bg-veil/5 p-5">
          <div className="text-sm uppercase tracking-[0.2em] text-fg-slate-muted">{t('directAdminPortal.emailWord', { defaultValue: 'Email' })}</div>
          <div className="mt-2 text-xl font-semibold text-fg-white">{t('directAdminPortal.landingCardEmail', { defaultValue: 'Send a test message' })}</div>
          <p className="mt-2 text-sm leading-6 text-fg-slate-muted">{t('directAdminPortal.landingCardEmailBody', { defaultValue: 'Confirm the live mail provider is sending customer emails correctly.' })}</p>
        </Link>
      </div>
    </AdminShell>
  );
}

export default function DirectAdminPortalPage({ view = 'dashboard' }) {
  if (view === 'landing') return <DirectAdminLanding />;
  if (view === 'dashboard') return <DirectAdminDashboardView />;
  if (view === 'inbox') return <DirectAdminInboxView />;
  if (view === 'calendar') return <DirectAdminCalendarView />;
  if (view === 'quote') return <DirectAdminCaseView mode="quote" />;
  if (view === 'job') return <DirectAdminCaseView mode="job" />;
  if (view === 'payment') return <DirectAdminCaseView mode="payment" />;
  if (view === 'customer') return <DirectAdminCustomerView />;
  if (view === 'settings') return <DirectAdminSettingsView />;
  if (view === 'reports') return <DirectAdminReportsView />;
  if (view === 'team') return <DirectAdminTeamView />;
  if (view === 'email-test') return <DirectAdminEmailTestView />;
  return <DirectAdminDashboardView />;
}
