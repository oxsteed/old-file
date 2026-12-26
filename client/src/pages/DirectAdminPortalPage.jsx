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
    companyName: t('directAdminPortal.defaultCompanyName'),
    headline: t('directAdminPortal.defaultHeadline'),
    minimumPriceCents: 10000,
    availabilityText: t('directAdminPortal.defaultAvailabilityText'),
    baseCity: t('directAdminPortal.defaultBaseCity'),
    publicNote: t('directAdminPortal.defaultPublicNote'),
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
  return status || (t ? t('directAdminPortal.statusNew') : 'Requested');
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
                {t('directAdminPortal.adminConsole')}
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
      <h2 className="mt-4 text-2xl font-semibold text-fg-white">{t('directAdminPortal.accessOnly')}</h2>
      <p className="mt-2 text-sm leading-6 text-fg-slate-muted">{t('directAdminPortal.accessOnlyBody')}</p>
      <div className="mt-5 flex justify-center gap-3">
        <Link to="/dashboard" className="rounded-full bg-solid-orange px-4 py-2.5 text-sm font-semibold text-on-solid">{t('directAdminPortal.goToDashboard')}</Link>
        <Link to="/direct" className="rounded-full border border-veil/10 bg-veil/5 px-4 py-2.5 text-sm font-semibold text-fg-white">{t('directAdminPortal.viewDirectLanding')}</Link>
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
      <InfoRow label={t('directAdminPortal.snapshotService')} value={request.serviceCategory} />
      <InfoRow label={t('directAdminPortal.snapshotLocation')} value={request.serviceLocation || request.serviceCity} />
      <InfoRow label={t('directAdminPortal.snapshotRequested')} value={formatDateTime(request.createdAt)} />
      <InfoRow label={t('directAdminPortal.snapshotPreferredDate')} value={formatDate(request.preferredDate)} />
      <InfoRow label={t('directAdminPortal.snapshotStatus')} value={statusLabel(request.status, t)} />
      <InfoRow label={t('directAdminPortal.snapshotPayment')} value={paymentLabel(request.paymentStatus, t)} />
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
          const message = t('directAdminPortal.dashboardLoadError');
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
      title={t('directAdminPortal.dashboardTitle')}
      subtitle={t('directAdminPortal.dashboardSubtitle')}
      profile={profile} profileError={profileError} onRetryProfile={retryProfile}
      right={(
        <div className="space-y-4">
          <div className="rounded-2xl border border-veil/10 bg-surf-slate-950/70 p-4 text-sm leading-6 text-fg-slate">
            {t('directAdminPortal.dashboardRight')}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Link to="/direct/admin/inbox" className="rounded-2xl bg-solid-orange px-4 py-3 text-sm font-semibold text-on-solid text-center">{t('directAdminPortal.openInbox')}</Link>
            <Link to="/direct/admin/settings" className="rounded-2xl border border-veil/10 bg-veil/5 px-4 py-3 text-sm font-semibold text-fg-white text-center">{t('directAdminPortal.settings')}</Link>
          </div>
          <button type="button" onClick={() => setReloadKey((current) => current + 1)} disabled={loading} className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-veil/10 bg-veil/5 px-4 py-3 text-sm font-semibold text-fg-slate-strong transition hover:border-line-orange-500/75 disabled:opacity-85">
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> {loading ? t('directAdminPortal.refreshing') : t('directAdminPortal.refreshDashboard')}
          </button>
        </div>
      )}
    >
      {error && data && <div className="mb-4"><SectionLoadError compact onRetry={() => setReloadKey((current) => current + 1)} /></div>}
      {loading && !data ? (
        <SectionCard title={t('directAdminPortal.loading')} eyebrow={t('directAdminPortal.dashboardEyebrow')}>
          <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.fetchingData')}</div>
        </SectionCard>
      ) : error && !data ? (
        <SectionCard title={t('directAdminPortal.dashboardErrorTitle')} eyebrow={t('directAdminPortal.dashboardErrorEyebrow')}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-fg-red-strong">{error}</p>
            <button type="button" onClick={() => setReloadKey((current) => current + 1)} className="rounded-xl border border-line-red-400/65 px-3 py-2 text-xs font-semibold text-fg-red-strong hover:bg-red-500/10">{t('directAdminPortal.retry')}</button>
          </div>
        </SectionCard>
      ) : (
        <div className="grid gap-4">
          {lastUpdated && <div className="text-right text-xs text-fg-slate">{t('directAdminPortal.updatedAt', { time: lastUpdated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), defaultValue: 'Updated {{time}}' })}</div>}
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-6">
            <MiniStat label={t('directAdminPortal.miniTotalRequests')} value={data?.totals?.total_requests || 0} icon={ClipboardList} tone="blue" />
            <MiniStat label={t('directAdminPortal.miniIntake')} value={data?.totals?.intake_requests || 0} icon={Search} tone="violet" />
            <MiniStat label={t('directAdminPortal.miniQuoted')} value={data?.totals?.quoted_requests || 0} icon={FileText} tone="orange" />
            <MiniStat label={t('directAdminPortal.miniScheduled')} value={data?.totals?.scheduled_requests || 0} icon={CalendarDays} tone="emerald" />
            <MiniStat label={t('directAdminPortal.miniActive')} value={data?.totals?.active_requests || 0} icon={Clock3} tone="blue" />
            <MiniStat label={t('directAdminPortal.miniUnpaid')} value={data?.totals?.unpaid_requests || 0} icon={DollarSign} tone="orange" />
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <SectionCard title={t('directAdminPortal.upcomingWork')} eyebrow={t('directAdminPortal.dispatchEyebrow')}>
              <div className="space-y-2">
                {(data?.upcoming || []).length === 0 ? (
                  <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.noUpcomingJobs')}</div>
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

            <SectionCard title={t('directAdminPortal.unpaidItems')} eyebrow={t('directAdminPortal.paymentProofEyebrow')}>
              <div className="space-y-2">
                {(data?.unpaid || []).length === 0 ? (
                  <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.noPaymentIssues')}</div>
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
      toast.success(t('directAdminPortal.requestUpdated'));
    } catch (error) {
      toast.error(t('directAdminPortal.couldNotUpdateRequest'));
    } finally {
      setSaving(false);
    }
  };

  const selected = detail || list.requests.find((item) => String(item.id) === String(selectedId)) || null;

  return (
    <AdminShell
      title={t('directAdminPortal.inboxTitle')}
      subtitle={t('directAdminPortal.inboxSubtitle')}
      profile={profile} profileError={profileError} onRetryProfile={retryProfile}
      right={(
        <div className="space-y-3">
          <div className="rounded-2xl border border-veil/10 bg-surf-slate-950/70 p-4 text-sm text-fg-slate">
            {t('directAdminPortal.inboxRight')}
          </div>
          <Link to="/direct/admin/calendar" className="inline-flex items-center gap-2 rounded-2xl bg-solid-orange px-4 py-3 text-sm font-semibold text-on-solid">
            {t('directAdminPortal.openCalendar')} <ChevronRight size={16} />
          </Link>
        </div>
      )}
    >
      <div className="grid gap-4 xl:grid-cols-[0.9fr_1.1fr]">
        <SectionCard title={t('directAdminPortal.filters')} eyebrow={t('directAdminPortal.inboxEyebrow')}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-2">
              <label htmlFor="direct-inbox-search" className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('directAdminPortal.search')}</label>
              <Input id="direct-inbox-search" value={query} onChange={(e) => updateSearch({ q: e.target.value, page: 1 })} placeholder={t('directAdminPortal.searchPlaceholder')} />
            </div>
            <div className="grid gap-2">
              <label htmlFor="direct-inbox-status" className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('directAdminPortal.status')}</label>
              <Select id="direct-inbox-status" value={status} onChange={(e) => updateSearch({ status: e.target.value, page: 1 })}>
                <option value="">{t('directAdminPortal.allStatuses')}</option>
                {STATUS_OPTIONS.map((item) => <option key={item} value={item}>{statusLabel(item, t)}</option>)}
              </Select>
            </div>
          </div>
          <div className="mt-4 flex items-center gap-3">
            <button type="button" onClick={() => list.load({ status, search: query, page })} className="rounded-full border border-veil/10 bg-veil/5 px-4 py-2.5 text-sm font-semibold text-fg-white">{t('directAdminPortal.refresh')}</button>
            <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.requestsCount', { count: list.total || 0, defaultValue_one: '{{count}} request', defaultValue_other: '{{count}} requests' })}</div>
          </div>
        </SectionCard>

        <SectionCard title={t('directAdminPortal.requestQueue')} eyebrow={t('directAdminPortal.directIntake')}>
          {list.error && <div className="mb-3"><SectionLoadError compact onRetry={() => list.load({ status, search: query, page })} /></div>}
          {list.loading && list.requests.length === 0 ? (
            <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.loadingRequests')}</div>
          ) : list.requests.length === 0 && !list.error ? (
            <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.noRequestsFound')}</div>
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
        <SectionCard title={t('directAdminPortal.selectRequestTitle')} eyebrow={t('directAdminPortal.requestQueue')}>
          <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.selectRequestBody')}</div>
        </SectionCard>
      )}

      {selected && detailLoading && !detail && (
        <SectionCard title={t('directAdminPortal.loadingRequestDetails')} eyebrow={t('directAdminPortal.requestNumber', { id: selected.id, defaultValue: 'Request #{{id}}' })}>
          <div className="flex items-center gap-3 text-sm text-fg-slate-muted"><Loader2 size={16} className="animate-spin text-fg-orange" />{t('directAdminPortal.loadingRequestDetails')}</div>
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
              <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('directAdminPortal.notes')}</div>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-7 text-fg-slate">{selected.details || t('directAdminPortal.noDetails')}</p>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {selected.events?.slice?.(0, 6)?.map?.((event) => (
                <span key={event.id} className="rounded-full border border-veil/10 bg-surf-slate-950/70 px-3 py-1.5 text-xs text-fg-slate">{event.title}</span>
              ))}
            </div>
            <div className="mt-4 flex flex-wrap gap-3">
              <Link to={`/direct/jobs/${selected.id}`} className="rounded-full border border-veil/10 bg-veil/5 px-4 py-2.5 text-sm font-semibold text-fg-white">{t('directAdminPortal.publicJobView')}</Link>
              <Link to={`/direct/admin/jobs/${selected.id}`} className="rounded-full border border-veil/10 bg-veil/5 px-4 py-2.5 text-sm font-semibold text-fg-white">{t('directAdminPortal.workOrder')}</Link>
            </div>
          </SectionCard>

          <SectionCard title={t('directAdminPortal.editRequest')} eyebrow={t('directAdminPortal.quoteBuilder')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('directAdminPortal.statusLabel')}><Select value={draft.status} onChange={(e) => setDraft((current) => ({ ...current, status: e.target.value }))}>{STATUS_OPTIONS.map((item) => <option key={item} value={item}>{statusLabel(item, t)}</option>)}</Select></Field>
              <Field label={t('directAdminPortal.paymentStatus')}><Select value={draft.payment_status} onChange={(e) => setDraft((current) => ({ ...current, payment_status: e.target.value }))}>{PAYMENT_OPTIONS.map((item) => <option key={item} value={item}>{paymentLabel(item, t)}</option>)}</Select></Field>
              <Field label={t('directAdminPortal.quoteAmount')}><Input type="number" value={draft.quote_amount_cents} onChange={(e) => setDraft((current) => ({ ...current, quote_amount_cents: e.target.value }))} /></Field>
              <Field label={t('directAdminPortal.preferredDate')}><Input type="date" value={selected.preferredDate || ''} readOnly /></Field>
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label={t('directAdminPortal.scheduledStart')}><Input type="datetime-local" value={calendarDateTimeInputValue(selected.scheduledStartAt)} readOnly /></Field>
              <Field label={t('directAdminPortal.scheduledEnd')}><Input type="datetime-local" value={calendarDateTimeInputValue(selected.scheduledEndAt)} readOnly /></Field>
            </div>
            <div className="mt-4">
              <Field label={t('directAdminPortal.adminNotes')}><Textarea rows={5} value={draft.admin_notes} onChange={(e) => setDraft((current) => ({ ...current, admin_notes: e.target.value }))} /></Field>
            </div>
            <div className="mt-4 flex flex-wrap gap-3">
              <button type="button" onClick={save} disabled={saving || detailError} className="rounded-full bg-solid-orange px-4 py-2.5 text-sm font-semibold text-on-solid disabled:opacity-85">{saving ? t('directAdminPortal.saving') : t('directAdminPortal.saveRequest')}</button>
              <Link to={`/direct/admin/payments/${selected.id}`} className="rounded-full border border-veil/10 bg-veil/5 px-4 py-2.5 text-sm font-semibold text-fg-white">{t('directAdminPortal.paymentReview')}</Link>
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
  const serviceName = item.service_category || (t ? t('directAdminPortal.directServiceFallback') : 'Direct service');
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
            {formatDateTime(item.scheduled_start_at)} · {item.service_city || item.service_location || t('directAdminPortal.noCity')}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-1">
          <Chip tone={item.status === 'scheduled' ? 'orange' : 'blue'}>{statusLabel(item.status, t)}</Chip>
          {conflict && <Chip tone="orange">{t('directAdminPortal.conflict')}</Chip>}
        </div>
      </div>
      {!compact && (
        <div className="mt-3 flex flex-wrap gap-2 text-xs text-fg-slate-muted">
          <span>{item.service_category || t('directAdminPortal.directServiceFallback')}</span>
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
      setError(t('directAdminPortal.failedToLoadCalendar'));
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
    { id: 'day', label: t('directAdminPortal.viewDay') },
    { id: 'week', label: t('directAdminPortal.viewWeek') },
    { id: 'month', label: t('directAdminPortal.viewMonth') },
    { id: 'agenda', label: t('directAdminPortal.viewAgenda') },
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
      setActionError(t('directAdminPortal.couldNotUpdateJob'));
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
      setBlockError(t('directAdminPortal.couldNotSaveBlock'));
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
      setBlockError(t('directAdminPortal.couldNotRemoveBlock'));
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
      setError(t('directAdminPortal.couldNotExportCalendar'));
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
      title={t('directAdminPortal.calendarTitle')}
      subtitle={t('directAdminPortal.calendarSubtitle')}
      profile={profile} profileError={profileError} onRetryProfile={retryProfile}
      right={<div className="space-y-3 text-sm leading-6 text-fg-slate"><div>{t('directAdminPortal.calendarRightNote')}</div><div className="flex flex-wrap gap-2"><button type="button" onClick={loadCalendar} disabled={loading} className="inline-flex items-center gap-2 rounded-full border border-veil/10 bg-veil/5 px-4 py-2 font-semibold text-fg-white disabled:opacity-85"><RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> {t('directAdminPortal.refresh')}</button><button type="button" onClick={exportCalendar} disabled={exportSaving || loading} className="inline-flex items-center gap-2 rounded-full border border-line-orange-500/65 bg-orange-500/10 px-4 py-2 font-semibold text-fg-orange-strong disabled:opacity-85"><Download size={15} /> {exportSaving ? t('directAdminPortal.exportingIcs') : t('directAdminPortal.exportIcs')}</button></div></div>}
    >
      <SectionCard title={t('directAdminPortal.calendarScheduleTitle')} eyebrow={t('directAdminPortal.calendarScheduleEyebrow')}>
        <div className="flex flex-col gap-3 border-b border-veil/10 pb-4 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setCursorDate(new Date())} className="rounded-xl border border-veil/10 bg-veil/5 px-3 py-2 text-sm font-semibold text-fg-white">{t('directAdminPortal.today')}</button>
            <button type="button" onClick={() => moveCursor(-1)} aria-label={t('directAdminPortal.previousPeriod')} className="rounded-xl border border-veil/10 bg-veil/5 p-2 text-fg-white"><ChevronLeft size={17} /></button>
            <button type="button" onClick={() => moveCursor(1)} aria-label={t('directAdminPortal.nextPeriod')} className="rounded-xl border border-veil/10 bg-veil/5 p-2 text-fg-white"><ChevronRight size={17} /></button>
            <span className="ml-1 text-sm font-semibold text-fg-slate-strong">{rangeLabel}</span>
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label={t('directAdminPortal.calendarViewAria')}>
            {viewModes.map((mode) => (
              <button key={mode.id} type="button" onClick={() => setViewMode(mode.id)} aria-pressed={viewMode === mode.id} className={`rounded-xl border px-3 py-2 text-xs font-semibold capitalize transition ${viewMode === mode.id ? 'border-line-orange-500/75 bg-orange-500/15 text-fg-orange-strong' : 'border-veil/10 bg-veil/5 text-fg-slate-muted hover:text-fg-white'}`}>{mode.label}</button>
            ))}
          </div>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('directAdminPortal.calendarSearchPlaceholder')} aria-label={t('directAdminPortal.calendarSearchAria')} />
          <Select value={status} onChange={(event) => setStatus(event.target.value)} aria-label={t('directAdminPortal.filterByStatus')}>
            <option value="">{t('directAdminPortal.allActiveStatuses')}</option>
            {['scheduled', 'accepted', 'en_route', 'started', 'waiting_customer'].map((item) => <option key={item} value={item}>{statusLabel(item, t)}</option>)}
          </Select>
          <Select value={city} onChange={(event) => setCity(event.target.value)} aria-label={t('directAdminPortal.filterByCity')}>
            <option value="">{t('directAdminPortal.allServiceCities')}</option>
            {cities.map((item) => <option key={item} value={item}>{item}</option>)}
          </Select>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-fg-slate-muted">
          <span>{viewMode === 'agenda' ? t('directAdminPortal.agendaHint') : t('directAdminPortal.calendarHint')}</span>
          {data?.pagination && <span>{t('directAdminPortal.loadedInRange', { loaded: jobs.length, total: data.pagination.total, defaultValue: '{{loaded}} loaded · {{total}} in range' })}</span>}
        </div>

        {error && data && <div className="mt-4"><SectionLoadError compact onRetry={() => loadCalendar()} /></div>}
        {error && !data ? (
          <div className="mt-4"><SectionLoadError onRetry={() => loadCalendar()} /></div>
        ) : loading && !data ? (
          <div className="mt-4 rounded-2xl border border-veil/10 bg-veil/5 p-10 text-center text-sm text-fg-slate-muted"><Loader2 className="mx-auto mb-3 animate-spin text-fg-orange" size={20} />{t('directAdminPortal.loadingScheduledWork')}</div>
        ) : viewMode === 'agenda' ? (
          <div className="mt-4 space-y-4">
            {jobs.length === 0 ? <div className="rounded-2xl border border-dashed border-veil/10 p-10 text-center text-sm text-fg-slate-muted">{t('directAdminPortal.noFutureJobs')}</div> : Array.from(new Set(jobs.map((item) => calendarDateKey(item.scheduled_start_at))).values()).map((key) => (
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
                    {(blocksByDay[key] || []).map((block) => <div key={block.id} className="mb-1 truncate rounded-lg border border-line-amber-500/55 bg-amber-500/10 px-2 py-1 text-[10px] font-semibold text-fg-amber-strong" title={`${block.title}${block.city ? ` · ${block.city}` : ''}`}>{block.blockType === 'availability' ? t('directAdminPortal.blockOpen') : t('directAdminPortal.blockBlocked')} · {block.title}</div>)}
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
            {data.pagination.hasNext && <button type="button" onClick={loadNextCalendarPage} disabled={loading} className="rounded-xl border border-line-orange-500/65 bg-orange-500/10 px-3 py-2 font-semibold text-fg-orange-strong disabled:opacity-85">{loading ? t('directAdminPortal.loading') : t('directAdminPortal.loadMoreJobs')}</button>}
          </div>
        )}

        {selectedJob && (
          <div className="mt-4 rounded-2xl border border-line-orange-500/60 bg-orange-500/5 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-orange">{t('directAdminPortal.selectedWorkOrder')}</div>
                <h3 className="mt-1 text-xl font-semibold text-fg-white">{selectedJob.first_name} {selectedJob.last_name}</h3>
                <p className="mt-1 text-sm text-fg-slate-muted">{selectedJob.service_category || t('directAdminPortal.directServiceFallback')} · {selectedJob.service_city || selectedJob.service_location || t('directAdminPortal.noLocation')}</p>
              </div>
              <button type="button" onClick={() => setSelectedJob(null)} className="rounded-xl border border-veil/10 px-3 py-2 text-xs font-semibold text-fg-slate hover:text-fg-white">{t('directAdminPortal.close')}</button>
            </div>
            {actionError && <div role="alert" className="mt-3 rounded-xl border border-line-red-500/55 bg-red-500/10 p-3 text-sm text-fg-red-strong">{actionError}</div>}
            {assigneesError && <div className="mt-3"><SectionLoadError compact onRetry={loadAssignees} /></div>}
            <div className="mt-4 grid gap-3 md:grid-cols-5">
              <Field label={t('directAdminPortal.statusLabel')}><Select value={selectedJob.status || 'scheduled'} onChange={(event) => setSelectedJob((current) => ({ ...current, status: event.target.value }))}>{STATUS_OPTIONS.map((item) => <option key={item} value={item}>{statusLabel(item, t)}</option>)}</Select></Field>
              <Field label={t('directAdminPortal.calendarStart')}><Input type="datetime-local" value={calendarDateTimeInputValue(selectedJob.scheduled_start_at)} onChange={(event) => setSelectedJob((current) => event.target.value ? { ...current, scheduled_start_at: new Date(event.target.value).toISOString() } : current)} /></Field>
              <Field label={t('directAdminPortal.calendarEnd')}><Input type="datetime-local" value={calendarDateTimeInputValue(selectedJob.scheduled_end_at || selectedJob.scheduled_start_at)} onChange={(event) => setSelectedJob((current) => event.target.value ? { ...current, scheduled_end_at: new Date(event.target.value).toISOString() } : current)} /></Field>
              <Field label={t('directAdminPortal.assignedTo')}><Select disabled={assigneesError && assignees.length === 0} value={selectedJob.assigned_to || ''} onChange={(event) => setSelectedJob((current) => ({ ...current, assigned_to: event.target.value || null }))}><option value="">{t('directAdminPortal.unassigned')}</option>{assignees.map((member) => <option key={member.id} value={member.id}>{member.name} · {member.role}</option>)}</Select></Field>
              <div className="flex items-end"><button type="button" onClick={() => updateSelectedJob()} disabled={actionSaving} className="w-full rounded-2xl bg-solid-orange px-4 py-3 text-sm font-semibold text-on-solid disabled:opacity-85">{actionSaving ? t('directAdminPortal.saving') : t('directAdminPortal.saveSchedule')}</button></div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2 text-xs text-fg-slate-muted"><span>{selectedJob.service_location || t('directAdminPortal.addressNotProvided')}</span><span>·</span><span>{t('directAdminPortal.paymentWithStatus', { payment: t('directAdminPortal.paymentWord'), status: paymentLabel(selectedJob.payment_status, t), defaultValue: '{{payment}}: {{status}}' })}</span>{conflictIds.has(selectedJob.id) && <Chip tone="orange">{t('directAdminPortal.overlappingSchedule')}</Chip>}</div>
            <p className="mt-2 text-xs text-fg-slate-muted">{t('directAdminPortal.doubleBookingNote')}</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <InfoRow label={t('directAdminPortal.customerEmail')} value={selectedJob.email} />
              <InfoRow label={t('directAdminPortal.customerPhone')} value={selectedJob.phone || selectedJob.on_site_contact_phone} />
            </div>
            {selectedJob.user_id && <div className="mt-3 flex flex-wrap items-center gap-3 text-sm"><Link to={`/direct/admin/customers/${selectedJob.user_id}`} className="font-semibold text-fg-orange hover:text-fg-orange-strong">{t('directAdminPortal.openCustomerHistory')} <ChevronRight size={15} className="inline" /></Link>{customerContext && <span className="text-fg-slate-muted">{t('directAdminPortal.customerContextStats', { requests: customerContext.requests?.length || 0, locations: customerContext.locations?.length || 0, defaultValue: '{{requests}} prior Direct requests · {{locations}} saved locations' })}</span>}{!customerContext && !customerContextError && <span className="text-fg-slate-muted">{t('directAdminPortal.loadingCustomerContext')}</span>}</div>}
            {customerContextError && <div className="mt-3"><SectionLoadError compact onRetry={() => setCustomerContextRetry((n) => n + 1)} /></div>}
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => updateSelectedJob('completed')} disabled={actionSaving} className="rounded-xl border border-line-emerald-500/60 bg-emerald-500/10 px-3 py-2 text-sm font-semibold text-fg-emerald-strong disabled:opacity-85">{t('directAdminPortal.markComplete')}</button>
              <button type="button" onClick={() => { if (window.confirm(t('directAdminPortal.confirmCancelJob'))) updateSelectedJob('cancelled'); }} disabled={actionSaving} className="rounded-xl border border-line-red-500/60 bg-red-500/10 px-3 py-2 text-sm font-semibold text-fg-red-strong disabled:opacity-85">{t('directAdminPortal.cancelJob')}</button>
              <Link to={`/direct/admin/jobs/${selectedJob.id}`} className="inline-flex items-center gap-2 text-sm font-semibold text-fg-orange hover:text-fg-orange-strong">{t('directAdminPortal.openFullWorkOrder')} <ChevronRight size={15} /></Link>
              <a href={googleCalendarUrl(selectedJob, t)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 text-sm font-semibold text-fg-orange hover:text-fg-orange-strong">{t('directAdminPortal.openInGoogleCalendar')} <ChevronRight size={15} /></a>
            </div>
          </div>
        )}
      </SectionCard>

      <SectionCard title={t('directAdminPortal.blocksTitle')} eyebrow={t('directAdminPortal.dispatchRules')}>
        <p className="text-sm leading-6 text-fg-slate-muted">{t('directAdminPortal.blocksIntro')}</p>
        {blocksError && <div className="mt-3"><SectionLoadError compact onRetry={() => loadCalendar()} /></div>}
        {auditError && <div className="mt-3"><SectionLoadError compact onRetry={() => loadCalendar()} /></div>}
        <form onSubmit={saveCalendarBlock} className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-6">
          <Field label={t('directAdminPortal.blockTypeLabel')}><Select value={blockForm.block_type} onChange={(event) => setBlockForm((current) => ({ ...current, block_type: event.target.value }))}><option value="unavailable">{t('directAdminPortal.blockTypeUnavailable')}</option><option value="holiday">{t('directAdminPortal.blockTypeHoliday')}</option><option value="blackout">{t('directAdminPortal.blockTypeBlackout')}</option><option value="availability">{t('directAdminPortal.blockTypeAvailability')}</option></Select></Field>
          <Field label={t('directAdminPortal.blockTitleLabel')} required><Input required maxLength={200} value={blockForm.title} onChange={(event) => setBlockForm((current) => ({ ...current, title: event.target.value }))} placeholder={t('directAdminPortal.blockTitlePlaceholder')} /></Field>
          <Field label={t('directAdminPortal.blockStartsLabel')} required><Input required type="datetime-local" value={blockForm.starts_at} onChange={(event) => setBlockForm((current) => ({ ...current, starts_at: event.target.value }))} /></Field>
          <Field label={t('directAdminPortal.blockEndsLabel')} required><Input required type="datetime-local" value={blockForm.ends_at} onChange={(event) => setBlockForm((current) => ({ ...current, ends_at: event.target.value }))} /></Field>
          <Field label={t('directAdminPortal.blockCityLabel')}><Input maxLength={120} value={blockForm.city} onChange={(event) => setBlockForm((current) => ({ ...current, city: event.target.value }))} placeholder={t('directAdminPortal.allCities')} /></Field>
          <div className="flex items-end gap-2"><button type="submit" disabled={blockSaving} className="flex-1 rounded-2xl bg-solid-orange px-4 py-3 text-sm font-semibold text-on-solid disabled:opacity-85">{blockSaving ? t('directAdminPortal.saving') : editingBlockId ? t('directAdminPortal.saveChanges') : t('directAdminPortal.addBlock')}</button>{editingBlockId && <button type="button" onClick={cancelCalendarBlockEdit} disabled={blockSaving} className="rounded-2xl border border-veil/10 px-3 py-3 text-sm font-semibold text-fg-slate disabled:opacity-85">{t('directAdminPortal.cancel')}</button>}</div>
          <div className="md:col-span-2 xl:col-span-6"><Field label={t('directAdminPortal.blockNotesLabel')}><Textarea rows={2} maxLength={5000} value={blockForm.notes} onChange={(event) => setBlockForm((current) => ({ ...current, notes: event.target.value }))} placeholder={t('directAdminPortal.dispatchNotePlaceholder')} /></Field></div>
        </form>
        {blockError && <div role="alert" className="mt-3 rounded-xl border border-line-red-500/55 bg-red-500/10 p-3 text-sm text-fg-red-strong">{blockError}</div>}
        <div className="mt-5 space-y-2">
          {safeBlocks.length === 0 && !blocksError ? <div className="rounded-2xl border border-dashed border-veil/10 p-5 text-sm text-fg-slate-muted">{t('directAdminPortal.noBlocks')}</div> : safeBlocks.map((block) => (
            <div key={block.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-veil/10 bg-veil/5 p-3">
              <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><Chip tone={block.blockType === 'availability' ? 'emerald' : 'orange'}>{block.blockType}</Chip><span className="font-semibold text-fg-white">{block.title}</span>{block.city && <span className="text-xs text-fg-slate-muted">{block.city}</span>}</div><div className="mt-1 text-xs text-fg-slate-muted">{formatDateTime(block.startsAt)} – {formatDateTime(block.endsAt)}{block.notes ? ` · ${block.notes}` : ''}</div></div>
              <div className="flex items-center gap-2"><button type="button" onClick={() => editCalendarBlock(block)} disabled={blockSaving} className="inline-flex items-center gap-1 rounded-xl border border-veil/10 px-3 py-2 text-xs font-semibold text-fg-slate disabled:opacity-85"><Pencil size={13} /> {t('directAdminPortal.edit')}</button><button type="button" onClick={() => removeCalendarBlock(block.id)} disabled={blockSaving} className="rounded-xl border border-line-red-500/55 px-3 py-2 text-xs font-semibold text-fg-red-strong disabled:opacity-85">{t('directAdminPortal.remove')}</button></div>
            </div>
          ))}
        </div>
        {safeAuditEntries.length > 0 && <div className="mt-5 border-t border-veil/10 pt-4"><div className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-slate-muted">{t('directAdminPortal.recentCalendarHistory')}</div><div className="mt-2 space-y-2">{safeAuditEntries.slice(0, 8).map((entry) => <div key={entry.id} className="rounded-xl border border-veil/10 bg-surf-slate-900/50 p-3 text-xs text-fg-slate-muted"><div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold text-fg-slate-strong">{String(entry.action || 'calendar_change').replaceAll('_', ' ')}</span><span>{formatDateTime(entry.createdAt)}</span></div><div className="mt-1">{entry.actor?.name || 'System'}{entry.request ? ` · ${entry.request.customerName || entry.request.serviceCategory}` : entry.blockTitle ? ` · ${entry.blockTitle}` : ''}</div></div>)}</div></div>}
      </SectionCard>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
        <SectionCard title={t('directAdminPortal.travelDensity')} eyebrow={t('directAdminPortal.routePlanning')}>
          {safeTravelDensity.length === 0 ? <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.noRouteData')}</div> : <div className="grid gap-2 sm:grid-cols-2">{safeTravelDensity.map((item) => <div key={item.city} className="rounded-2xl border border-veil/10 bg-veil/5 p-4"><div className="flex items-center justify-between gap-3"><span className="font-semibold text-fg-white">{item.city}</span><Chip tone="emerald">{t('directAdminPortal.jobsCount', { count: item.job_count, defaultValue_one: '{{count}} job', defaultValue_other: '{{count}} jobs' })}</Chip></div><div className="mt-2 h-2 overflow-hidden rounded-full bg-surf-slate-900"><div className="h-full rounded-full bg-orange-500" style={{ width: `${Math.min(100, (Number(item.job_count) / Math.max(1, jobs.length)) * 100)}%` }} /></div></div>)}</div>}
          {safeRoutePlan.length > 0 && <div className="mt-5 space-y-2"><div className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-slate-muted">{t('directAdminPortal.suggestedRoute')}</div>{safeRoutePlan.map((plan) => <div key={plan.date} className="rounded-2xl border border-veil/10 bg-surf-slate-900/60 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold text-fg-white">{new Date(`${plan.date}T12:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}</span><span className="text-xs text-fg-slate-muted">{t('directAdminPortal.routeEstimates', { miles: plan.estimatedMiles, minutes: plan.estimatedDriveMinutes, defaultValue: '{{miles}} mi · about {{minutes}} min' })}</span></div><div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-fg-slate"><span className="text-fg-slate-muted">{t('directAdminPortal.routeStart', { city: plan.baseCity || t('directAdminPortal.baseCityWord'), defaultValue: 'Start: {{city}}' })}</span>{(Array.isArray(plan.stops) ? plan.stops.filter(Boolean) : []).map((stop) => <Chip key={`${plan.date}-${stop.city}`} tone={stop.mapped ? 'blue' : 'orange'}>{stop.city} · {t('directAdminPortal.jobsCount', { count: stop.jobCount, defaultValue_one: '{{count}} job', defaultValue_other: '{{count}} jobs' })}</Chip>)}</div>{plan.hasUnmappedStops && <div className="mt-2 text-[11px] text-fg-amber-strong">{t('directAdminPortal.unmappedStops')}</div>}</div>)}</div>}
        </SectionCard>
        <SectionCard title={t('directAdminPortal.dispatchSummary')} eyebrow={t('directAdminPortal.operationsWord')}>
          <div className="grid grid-cols-2 gap-3"><MiniStat label={t('directAdminPortal.jobsInRange')} value={jobs.length} icon={CalendarDays} tone="blue" /><MiniStat label={t('directAdminPortal.citiesWord')} value={safeTravelDensity.length} icon={MapPin} tone="emerald" /></div>
          <p className="mt-4 text-xs leading-5 text-fg-slate-muted">{t('directAdminPortal.dispatchSummaryNote')}</p>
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
      case 'quote': return { title: t('directAdminPortal.caseQuoteTitle'), subtitle: t('directAdminPortal.caseQuoteSubtitle') };
      case 'job': return { title: t('directAdminPortal.caseJobTitle'), subtitle: t('directAdminPortal.caseJobSubtitle') };
      case 'payment': return { title: t('directAdminPortal.casePaymentTitle'), subtitle: t('directAdminPortal.casePaymentSubtitle') };
      default: return { title: t('directAdminPortal.caseDefaultTitle'), subtitle: t('directAdminPortal.caseDefaultSubtitle') };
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
      toast.success(t('directAdminPortal.workOrderSaved'));
    } catch (error) {
      toast.error(t('directAdminPortal.couldNotSaveWorkOrder'));
    } finally {
      setSaving(false);
    }
  };

  const confirmProof = async () => {
    setSaving(true);
    try {
      const { request: updated } = await confirmDirectProof(id, { note: 'Confirmed by Direct admin.' });
      setRequest(updated);
      toast.success(t('directAdminPortal.proofConfirmed'));
    } catch (error) {
      toast.error(t('directAdminPortal.couldNotConfirmProof'));
    } finally {
      setSaving(false);
    }
  };

  if (loading && !request) {
    return (
      <AdminShell title={header.title} subtitle={header.subtitle} profile={profile} profileError={profileError} onRetryProfile={retryProfile} right={<div className="text-sm text-fg-slate">{t('directAdminPortal.loading')}</div>}>
        <SectionCard title={t('directAdminPortal.loading')} eyebrow={t('directAdminPortal.directWord')}>
          <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.fetchingRecord')}</div>
        </SectionCard>
      </AdminShell>
    );
  }

  if (!request) {
    return (
      <AdminShell title={header.title} subtitle={header.subtitle} profile={profile} profileError={profileError} onRetryProfile={retryProfile} right={<div className="text-sm text-fg-slate">{loadError ? t('common.sectionLoadFailed') : t('directAdminPortal.noRecordFound')}</div>}>
        {loadError ? <SectionLoadError onRetry={() => setLoadRetry((n) => n + 1)} /> : (
          <SectionCard title={t('directAdminPortal.noRecordFound')} eyebrow={t('directAdminPortal.directWord')}>
            <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.requestNotAvailable')}</div>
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
          <div><strong className="text-fg-white">{t('directAdminPortal.customerWord')}:</strong> {request.firstName} {request.lastName}</div>
          <div><strong className="text-fg-white">{t('directAdminPortal.statusWord')}:</strong> {statusLabel(request.status, t)}</div>
          <div><strong className="text-fg-white">{t('directAdminPortal.paymentWord')}:</strong> {paymentLabel(request.paymentStatus, t)}</div>
          <div className="flex flex-wrap gap-2">
            <Link to={`/direct/jobs/${request.id}`} className="rounded-full bg-solid-orange px-4 py-2.5 text-sm font-semibold text-on-solid">{t('directAdminPortal.publicJobView')}</Link>
            <Link to="/direct/admin/inbox" className="rounded-full border border-veil/10 bg-veil/5 px-4 py-2.5 text-sm font-semibold text-fg-white">{t('directAdminPortal.backToInbox')}</Link>
          </div>
        </div>
      )}
    >
      {loadError && <div className="mb-4"><SectionLoadError compact onRetry={() => setLoadRetry((n) => n + 1)} /></div>}
      <div className="grid gap-4 xl:grid-cols-[1fr_0.95fr]">
        <SectionCard title={request.serviceCategory || t('directAdminPortal.caseDefaultTitle')} eyebrow={t('directAdminPortal.recordWord')}>
          <RequestSnapshot request={request} />
          <div className="mt-4 rounded-2xl border border-veil/10 bg-veil/5 p-4">
            <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('directAdminPortal.notes')}</div>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-7 text-fg-slate">{request.details || t('directAdminPortal.noDetails')}</p>
          </div>
          {request.proofAttachment?.url && (
            <div className="mt-4 rounded-2xl border border-veil/10 bg-veil/5 p-4 text-sm text-fg-slate">
              <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('directAdminPortal.paymentProof')}</div>
              <a href={request.proofAttachment.url} target="_blank" rel="noreferrer" className="mt-2 inline-flex text-fg-orange underline">{t('directAdminPortal.openUploadedProof')}</a>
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

        <SectionCard title={t('directAdminPortal.editFields')} eyebrow={t('directAdminPortal.ops')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('directAdminPortal.statusLabel')}><Select value={draft.status} onChange={(e) => setDraft((current) => ({ ...current, status: e.target.value }))}>{STATUS_OPTIONS.map((item) => <option key={item} value={item}>{statusLabel(item, t)}</option>)}</Select></Field>
            <Field label={t('directAdminPortal.paymentStatus')}><Select value={draft.payment_status} onChange={(e) => setDraft((current) => ({ ...current, payment_status: e.target.value }))}>{PAYMENT_OPTIONS.map((item) => <option key={item} value={item}>{paymentLabel(item, t)}</option>)}</Select></Field>
            <Field label={t('directAdminPortal.quoteAmount')}><Input type="number" value={draft.quote_amount_cents} onChange={(e) => setDraft((current) => ({ ...current, quote_amount_cents: e.target.value }))} /></Field>
            <Field label={t('directAdminPortal.paymentMethod')}><Input value={draft.payment_method} onChange={(e) => setDraft((current) => ({ ...current, payment_method: e.target.value }))} /></Field>
            <Field label={t('directAdminPortal.paymentReference')}><Input value={draft.payment_reference} onChange={(e) => setDraft((current) => ({ ...current, payment_reference: e.target.value }))} /></Field>
            <Field label={t('directAdminPortal.preferredDate')}><Input type="date" value={draft.preferred_date} onChange={(e) => setDraft((current) => ({ ...current, preferred_date: e.target.value }))} /></Field>
            <Field label={t('directAdminPortal.timeWindow')}><Input value={draft.preferred_time_window} onChange={(e) => setDraft((current) => ({ ...current, preferred_time_window: e.target.value }))} /></Field>
            <Field label={t('directAdminPortal.serviceCity')}><Input value={draft.service_city} onChange={(e) => setDraft((current) => ({ ...current, service_city: e.target.value }))} /></Field>
            <Field label={t('directAdminPortal.contactName')}><Input value={draft.on_site_contact_name} onChange={(e) => setDraft((current) => ({ ...current, on_site_contact_name: e.target.value }))} /></Field>
            <Field label={t('directAdminPortal.contactPhone')}><Input value={draft.on_site_contact_phone} onChange={(e) => setDraft((current) => ({ ...current, on_site_contact_phone: e.target.value }))} /></Field>
            <Field label={t('directAdminPortal.serviceAddress')}><Input value={draft.service_address} onChange={(e) => setDraft((current) => ({ ...current, service_address: e.target.value }))} /></Field>
          </div>
          <div className="mt-4">
            <Field label={t('directAdminPortal.accessNotes')}><Textarea rows={4} value={draft.access_notes} onChange={(e) => setDraft((current) => ({ ...current, access_notes: e.target.value }))} /></Field>
          </div>
          <div className="mt-4">
            <Field label={t('directAdminPortal.internalNote')}><Textarea rows={4} value={note} onChange={(e) => setNote(e.target.value)} hint={t('directAdminPortal.internalNoteHint')} /></Field>
          </div>
          <div className="mt-4 flex flex-wrap gap-3">
            <button type="button" onClick={save} disabled={saving} className="rounded-full bg-solid-orange px-4 py-2.5 text-sm font-semibold text-on-solid disabled:opacity-85">{saving ? t('directAdminPortal.saving') : t('directAdminPortal.saveChanges')}</button>
            {mode === 'payment' && (
              <>
                <button type="button" onClick={confirmProof} disabled={saving} className="rounded-full bg-solid-emerald px-4 py-2.5 text-sm font-semibold text-on-solid disabled:opacity-85">{t('directAdminPortal.confirmProof')}</button>
                <button type="button" onClick={() => setDraft((current) => ({ ...current, payment_status: 'disputed' }))} disabled={saving} className="rounded-full border border-veil/10 bg-veil/5 px-4 py-2.5 text-sm font-semibold text-fg-white">{t('directAdminPortal.markDisputed')}</button>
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
        const message = t('directAdminPortal.failedToLoadCustomer');
        setError(message);
        toast.error(message);
        setLoading(false);
      });
    return () => { active = false; };
  }, [userId, reloadKey, t]);
  return (
    <AdminShell title={t('directAdminPortal.customerCrmTitle', { id: userId || '', defaultValue: 'Customer CRM #{{id}}' })} subtitle={t('directAdminPortal.customerCrmSubtitle')} profile={profile} profileError={profileError} onRetryProfile={retryProfile} right={<div className="text-sm text-fg-slate">{t('directAdminPortal.customerCrmRight')}</div>}>
      {loading ? (
        <SectionCard title={t('directAdminPortal.loading')} eyebrow={t('directAdminPortal.customerWord')}><div className="text-sm text-fg-slate-muted">{t('directAdminPortal.fetchingCustomer')}</div></SectionCard>
      ) : error ? (
        <SectionCard title={t('directAdminPortal.customerErrorTitle')} eyebrow={t('directAdminPortal.customerWord')}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-fg-red-strong">{error}</p>
            <button type="button" onClick={() => setReloadKey((current) => current + 1)} className="rounded-xl border border-line-red-400/65 px-3 py-2 text-xs font-semibold text-fg-red-strong hover:bg-red-500/10">{t('directAdminPortal.retry')}</button>
          </div>
        </SectionCard>
      ) : data ? (
        <div className="grid gap-4 xl:grid-cols-[1.05fr_0.95fr]">
          <SectionCard title={t('directAdminPortal.requestsWord')} eyebrow={t('directAdminPortal.historyWord')}>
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
          <SectionCard title={t('directAdminPortal.locationsWord')} eyebrow={t('directAdminPortal.crmWord')}>
            <div className="space-y-2">
              {(data.locations || []).map((location) => (
                <div key={location.id} className="rounded-2xl border border-veil/10 bg-veil/5 p-4 text-sm text-fg-slate">
                  <div className="font-semibold text-fg-white">{location.label}{location.isDefault ? t('directAdminPortal.defaultSuffix') : ''}</div>
                  <div className="mt-1">{location.addressLine1}{location.addressLine2 ? `, ${location.addressLine2}` : ''}</div>
                  <div>{location.city}{location.region ? `, ${location.region}` : ''} {location.postalCode}</div>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>
      ) : (
        <SectionCard title={t('directAdminPortal.noRecordFound')} eyebrow={t('directAdminPortal.customerWord')}>
          <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.requestNotAvailable')}</div>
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
      toast.success(t('directAdminPortal.settingsSaved'));
    } catch (error) {
      toast.error(t('directAdminPortal.couldNotSaveSettings'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminShell title={t('directAdminPortal.settingsTitle')} subtitle={t('directAdminPortal.settingsBody')} profile={profile} profileError={profileError} onRetryProfile={retryProfile} right={<div className="text-sm text-fg-slate">{t('directAdminPortal.settingsRight')}</div>}>
      <div className="grid gap-4 xl:grid-cols-[1fr_0.9fr]">
        <SectionCard title={t('directAdminPortal.publicSettings')} eyebrow={t('directAdminPortal.directWord')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('directAdminPortal.companyName')}><Input value={profile.companyName} onChange={update('companyName')} /></Field>
            <Field label={t('directAdminPortal.baseCityWord')}><Input value={profile.baseCity} onChange={update('baseCity')} /></Field>
            <Field label={t('directAdminPortal.startingPriceCents')}><Input type="number" value={profile.minimumPriceCents} onChange={(e) => setProfile((current) => ({ ...current, minimumPriceCents: Number(e.target.value) || 0 }))} /></Field>
            <Field label={t('directAdminPortal.availabilityTextLabel')}><Input value={profile.availabilityText} onChange={update('availabilityText')} /></Field>
          </div>
          <div className="mt-4">
            <Field label={t('directAdminPortal.headlineLabel')}><Textarea rows={3} value={profile.headline} onChange={update('headline')} /></Field>
          </div>
          <div className="mt-4">
            <Field label={t('directAdminPortal.publicNoteLabel')}><Textarea rows={4} value={profile.publicNote} onChange={update('publicNote')} /></Field>
          </div>
          <div className="mt-4 rounded-2xl border border-line-orange-500/55 bg-orange-500/5 p-4 text-sm text-fg-orange-strong">
            <p className="font-semibold">{t('directAdminPortal.inventoryMovedBanner')}</p>
            <p className="mt-1 text-xs leading-5 text-fg-orange-strong/80">{t('directAdminPortal.inventoryMovedBody')}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link to="/direct/admin/catalog" className="rounded-full border border-line-orange-500/65 px-3 py-1.5 text-xs font-semibold text-fg-orange-strong hover:bg-orange-500/10">{t('directAdminPortal.openCatalog')}</Link>
              <Link to="/admin/direct-service-areas" className="rounded-full border border-line-orange-500/65 px-3 py-1.5 text-xs font-semibold text-fg-orange-strong hover:bg-orange-500/10">{t('directAdminPortal.openServiceAreas')}</Link>
            </div>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label={t('directAdminPortal.travelDays')}><Textarea rows={3} value={profile.travelDays.join(', ')} onChange={(e) => setProfile((current) => ({ ...current, travelDays: e.target.value.split(',').map((item) => item.trim()).filter(Boolean) }))} /></Field>
            <Field label={t('directAdminPortal.travelCities')}><Textarea rows={3} value={profile.travelCities.join(', ')} onChange={(e) => setProfile((current) => ({ ...current, travelCities: e.target.value.split(',').map((item) => item.trim()).filter(Boolean) }))} /></Field>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label={t('directAdminPortal.supportEmail')}><Input value={profile.supportEmail || ''} onChange={update('supportEmail')} /></Field>
            <Field label={t('directAdminPortal.supportPhone')}><Input value={profile.supportPhone || ''} onChange={update('supportPhone')} /></Field>
          </div>
          <div className="mt-4">
            <button type="button" onClick={save} disabled={saving || profileError} className="rounded-full bg-solid-orange px-4 py-2.5 text-sm font-semibold text-on-solid disabled:opacity-85">{saving ? t('directAdminPortal.saving') : t('directAdminPortal.saveSettings')}</button>
          </div>
        </SectionCard>

        <SectionCard title={t('directAdminPortal.preview')} eyebrow={t('directAdminPortal.publicPageWord')}>
          <div className="space-y-4 text-sm leading-6 text-fg-slate">
            <div><strong className="text-fg-white">{t('directAdminPortal.minimumPrice')}:</strong> {currencyLabel(profile.minimumPriceCents)}</div>
            <div><strong className="text-fg-white">{t('directAdminPortal.travelDays')}:</strong> {(profile.travelDays || []).join(', ')}</div>
            <div><strong className="text-fg-white">{t('directAdminPortal.travelCities')}:</strong> {(profile.travelCities || []).join(', ')}</div>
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
        setError(t('directAdminPortal.reportsLoadError'));
        setLoading(false);
      });
    return () => { active = false; };
  }, [reloadKey, t]);
  return (
    <AdminShell title={t('directAdminPortal.reporting')} subtitle={t('directAdminPortal.reportingSubtitle')} profile={profile} profileError={profileError} onRetryProfile={retryProfile} right={<div className="text-sm text-fg-slate">{t('directAdminPortal.weeklyReview')}</div>}>
      {loading ? (
        <SectionCard title={t('directAdminPortal.loading')} eyebrow={t('directAdminPortal.reporting')}>
          <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.fetchingData')}</div>
        </SectionCard>
      ) : error ? (
        <SectionCard title={t('directAdminPortal.reportsErrorTitle')} eyebrow={t('directAdminPortal.reporting')}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-fg-red-strong">{error}</p>
            <button type="button" onClick={() => setReloadKey((current) => current + 1)} className="rounded-xl border border-line-red-400/65 px-3 py-2 text-xs font-semibold text-fg-red-strong hover:bg-red-500/10">{t('directAdminPortal.retry')}</button>
          </div>
        </SectionCard>
      ) : (
      <>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MiniStat label={t('directAdminPortal.miniTotalRequests')} value={report?.total_requests || 0} icon={ClipboardList} tone="blue" />
        <MiniStat label={t('directAdminPortal.miniAccepted')} value={report?.accepted_requests || 0} icon={CheckCircle2} tone="emerald" />
        <MiniStat label={t('directAdminPortal.miniCompleted')} value={report?.completed_requests || 0} icon={TrendingUp} tone="violet" />
        <MiniStat label={t('directAdminPortal.miniOutstanding')} value={report?.outstanding_payments || 0} icon={AlertTriangle} tone="orange" />
      </div>
      <div className="mt-4">
        <SectionCard title={t('directAdminPortal.summary')} eyebrow={t('directAdminPortal.ops')}>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 text-sm text-fg-slate">
            <InfoRow label={t('directAdminPortal.infoRequested')} value={report?.requested_requests || 0} />
            <InfoRow label={t('directAdminPortal.infoQuoted')} value={report?.quoted_requests || 0} />
            <InfoRow label={t('directAdminPortal.infoScheduled')} value={report?.scheduled_requests || 0} />
            <InfoRow label={t('directAdminPortal.infoConfirmedPayments')} value={report?.confirmed_payments || 0} />
            <InfoRow label={t('directAdminPortal.infoOutstandingPayments')} value={report?.outstanding_payments || 0} />
            <InfoRow label={t('directAdminPortal.infoTotal')} value={report?.total_requests || 0} />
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
        setError(t('directAdminPortal.teamLoadError'));
        setLoading(false);
      });
    return () => { active = false; };
  }, [reloadKey, t]);
  return (
    <AdminShell title={t('directAdminPortal.teamAccess')} subtitle={t('directAdminPortal.teamAccessSubtitle')} profile={profile} profileError={profileError} onRetryProfile={retryProfile} right={<div className="text-sm text-fg-slate">{t('directAdminPortal.grantAccess')}</div>}>
      <SectionCard title={t('directAdminPortal.staff')} eyebrow={t('directAdminPortal.access')}>
        <div className="space-y-2">
          {loading ? (
            <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.loading')}</div>
          ) : error ? (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line-red-500/55 bg-red-500/10 p-4 text-sm text-fg-red-strong">
              <span>{error}</span>
              <button type="button" onClick={() => setReloadKey((current) => current + 1)} className="rounded-xl border border-line-red-400/65 px-3 py-2 text-xs font-semibold text-fg-red-strong hover:bg-red-500/10">{t('directAdminPortal.retry')}</button>
            </div>
          ) : team.length === 0 ? (
            <div className="text-sm text-fg-slate-muted">{t('directAdminPortal.noTeamMembers')}</div>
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
  const [subject, setSubject] = useState(() => t('directAdminPortal.emailTestDefaultSubject'));
  const [message, setMessage] = useState(() => t('directAdminPortal.emailTestDefaultMessage'));
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (user?.email) setRecipientEmail((current) => current || user.email);
  }, [user?.email]);

  if (loading) {
    return (
      <PageShell>
        <div className="mx-auto max-w-4xl px-4 py-10 text-fg-slate">{t('directAdminPortal.loading')}</div>
      </PageShell>
    );
  }

  if (!isStaff) return <NoAccess />;

  const handleSend = async () => {
    const nextRecipient = recipientEmail.trim() || user?.email || '';
    if (!nextRecipient) {
      toast.error(t('directAdminPortal.recipientRequired'));
      return;
    }

    setSending(true);
    setResult(null);
    try {
      const data = await sendDirectAdminTestEmail({
        recipientEmail: nextRecipient,
        subject: subject.trim() || t('directAdminPortal.emailTestDefaultSubject'),
        message: message.trim() || t('directAdminPortal.emailTestDefaultMessage'),
      });
      setResult({ status: 'success', ...data });
      toast.success(t('directAdminPortal.testEmailSent').replace('{{email}}', data.recipientEmail || nextRecipient));
    } catch (error) {
      const errorMessage = t('directAdminPortal.couldNotSendTestEmail');
      setResult({ status: 'error', error: errorMessage });
      toast.error(errorMessage);
    } finally {
      setSending(false);
    }
  };

  return (
    <AdminShell
      title={t('directAdminPortal.emailTestTitle')}
      subtitle={t('directAdminPortal.emailTestSubtitle')}
      profile={profile} profileError={profileError} onRetryProfile={retryProfile}
      right={(
        <div className="space-y-3 text-sm leading-6 text-fg-slate">
          <div>{t('directAdminPortal.emailTestRight1')}</div>
          <div>{t('directAdminPortal.emailTestRight2')}</div>
          <div>{t('directAdminPortal.emailTestRight3')}</div>
        </div>
      )}
    >
      <div className="grid gap-6 xl:grid-cols-[1.15fr_0.85fr]">
        <SectionCard title={t('directAdminPortal.sendTestEmail')} eyebrow={t('directAdminPortal.emailWord')}>
          <div className="grid gap-4">
            <Field label={t('directAdminPortal.recipientEmail')} required hint={t('directAdminPortal.recipientHint')}>
              <Input
                type="email"
                value={recipientEmail}
                onChange={(event) => setRecipientEmail(event.target.value)}
                placeholder={user?.email || t('directAdminPortal.emailPlaceholder')}
              />
            </Field>

            <div className="grid gap-4 md:grid-cols-2">
              <Field label={t('directAdminPortal.subjectWord')} required>
                <Input value={subject} onChange={(event) => setSubject(event.target.value)} />
              </Field>
              <Field label={t('directAdminPortal.quickActions')}>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => setRecipientEmail(user?.email || '')}
                    className="rounded-full border border-veil/10 bg-veil/5 px-4 py-2.5 text-sm font-semibold text-fg-white transition hover:bg-veil/10"
                  >
                    {t('directAdminPortal.useMyEmail')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubject(t('directAdminPortal.emailTestDefaultSubject'))}
                    className="rounded-full border border-veil/10 bg-veil/5 px-4 py-2.5 text-sm font-semibold text-fg-white transition hover:bg-veil/10"
                  >
                    {t('directAdminPortal.resetSubject')}
                  </button>
                </div>
              </Field>
            </div>

            <Field label={t('directAdminPortal.messageWord')} required hint={t('directAdminPortal.messageHint')}>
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
                {sending ? t('directAdminPortal.sending') : t('directAdminPortal.sendTestEmail')}
              </button>
            </div>
          </div>
        </SectionCard>

        <div className="space-y-6">
          <SectionCard title={t('directAdminPortal.whatThisChecks')} eyebrow={t('directAdminPortal.verificationWord')}>
            <div className="space-y-3 text-sm leading-6 text-fg-slate">
              <p>{t('directAdminPortal.emailCheck1')}</p>
              <p>{t('directAdminPortal.emailCheck2')}</p>
              <p>{t('directAdminPortal.emailCheck3')}</p>
            </div>
          </SectionCard>

          <SectionCard title={t('directAdminPortal.latestResult')} eyebrow={t('directAdminPortal.statusWord')}>
            {result ? (
              result.status === 'success' ? (
                <div className="space-y-3 text-sm leading-6 text-fg-slate">
                  <div className="rounded-2xl border border-line-emerald-500/55 bg-emerald-500/10 p-4 text-fg-emerald-strong">
                    {t('directAdminPortal.emailSentSuccess')}
                  </div>
                  <InfoRow label={t('directAdminPortal.recipientEmail')} value={result.recipientEmail} />
                  <InfoRow label={t('directAdminPortal.subjectWord')} value={result.subject} />
                  <InfoRow label={t('directAdminPortal.providerMessageId')} value={result.providerMessageId || '—'} />
                </div>
              ) : (
                <div className="rounded-2xl border border-line-red-500/55 bg-red-500/10 p-4 text-sm leading-6 text-fg-red-strong">
                  {result.error || t('directAdminPortal.emailTestFailed')}
                </div>
              )
            ) : (
              <div className="text-sm leading-6 text-fg-slate-muted">
                {t('directAdminPortal.noTestSentYet')}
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
        <div className="mx-auto max-w-4xl px-4 py-10 text-fg-slate">{t('directAdminPortal.loading')}</div>
      </PageShell>
    );
  }
  if (!isStaff) return <Navigate to="/dashboard" replace />;
  return (
    <AdminShell
      title={t('directAdminPortal.directAdminLandingTitle')}
      subtitle={t('directAdminPortal.directAdminLandingSubtitle')}
      profile={profile} profileError={profileError} onRetryProfile={retryProfile}
      right={(
        <div className="space-y-3 text-sm text-fg-slate">
          <div>{t('directAdminPortal.landingBody')}</div>
          <Link to="/direct/admin/inbox" className="inline-flex items-center gap-2 rounded-2xl bg-solid-orange px-4 py-3 font-semibold text-on-solid">{t('directAdminPortal.openInbox')} <ChevronRight size={16} /></Link>
        </div>
      )}
    >
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Link to="/direct/admin/dashboard" className="rounded-[24px] border border-veil/10 bg-veil/5 p-5">
          <div className="text-sm uppercase tracking-[0.2em] text-fg-slate-muted">{t('directAdminPortal.dashboardEyebrow')}</div>
          <div className="mt-2 text-xl font-semibold text-fg-white">{t('directAdminPortal.landingCardPipeline')}</div>
          <p className="mt-2 text-sm leading-6 text-fg-slate-muted">{t('directAdminPortal.landingCardPipelineBody')}</p>
        </Link>
        <Link to="/direct/admin/inbox" className="rounded-[24px] border border-veil/10 bg-veil/5 p-5">
          <div className="text-sm uppercase tracking-[0.2em] text-fg-slate-muted">{t('directAdminPortal.inboxEyebrow')}</div>
          <div className="mt-2 text-xl font-semibold text-fg-white">{t('directAdminPortal.landingCardQueue')}</div>
          <p className="mt-2 text-sm leading-6 text-fg-slate-muted">{t('directAdminPortal.landingCardQueueBody')}</p>
        </Link>
        <Link to="/direct/admin/settings" className="rounded-[24px] border border-veil/10 bg-veil/5 p-5">
          <div className="text-sm uppercase tracking-[0.2em] text-fg-slate-muted">{t('directAdminPortal.settings')}</div>
          <div className="mt-2 text-xl font-semibold text-fg-white">{t('directAdminPortal.landingCardServiceArea')}</div>
          <p className="mt-2 text-sm leading-6 text-fg-slate-muted">{t('directAdminPortal.landingCardServiceAreaBody')}</p>
        </Link>
        <a href="/admin/direct-service-areas" className="rounded-[24px] border border-line-orange-500/55 bg-orange-500/5 p-5">
          <div className="text-sm uppercase tracking-[0.2em] text-fg-orange">{t('directAdminPortal.coverageControls')}</div>
          <div className="mt-2 text-xl font-semibold text-fg-white">{t('directAdminPortal.landingCardCoverage')}</div>
          <p className="mt-2 text-sm leading-6 text-fg-slate-muted">{t('directAdminPortal.landingCardCoverageBody')}</p>
        </a>
        <Link to="/direct/admin/email-test" className="rounded-[24px] border border-veil/10 bg-veil/5 p-5">
          <div className="text-sm uppercase tracking-[0.2em] text-fg-slate-muted">{t('directAdminPortal.emailWord')}</div>
          <div className="mt-2 text-xl font-semibold text-fg-white">{t('directAdminPortal.landingCardEmail')}</div>
          <p className="mt-2 text-sm leading-6 text-fg-slate-muted">{t('directAdminPortal.landingCardEmailBody')}</p>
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
