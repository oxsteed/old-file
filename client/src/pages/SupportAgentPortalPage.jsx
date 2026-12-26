import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import {
  BadgeCheck,
  Briefcase,
  Building2,
  CheckCircle2,
  Clock3,
  ExternalLink,
  Globe2,
  Headphones,
  MapPin,
  MessageSquare,
  Phone,
  RefreshCw,
  SendHorizonal,
  ShieldCheck,
  Users,
} from 'lucide-react';
import PageShell from '../components/PageShell';
import AccountDashboardDialog from '../components/AccountDashboardDialog';
import {currentAuthEpoch,isCurrentAuthEpoch} from '../api/authSessionEpoch';
import {actualTotal} from '../lib/creditCustomerRead';
import '../styles/AccountExperience.css';
import '../styles/SupportCaseExperience.css';
import { SuggestDropdown } from '../components/SuggestDropdown';
import { useAuth } from '../context/AuthContext';
import api from '../api/axios';
import { formatDate as formatLocalizedDate } from '../lib/format';
import SectionLoadError from '../components/SectionLoadError';

function kindLabel(kind, t) {
  if (kind === 'business') return t('supportAgentPortal.kindBusiness');
  if (kind === 'helper') return t('supportAgentPortal.kindHelper');
  if (kind === 'platform') return t('supportAgentPortal.kindPlatform');
  return kind || '-';
}

function titleCase(value) {
  if (!value) return '-';
  return String(value)
    .replace(/_/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function formatLocation(city, state) {
  if (city && state) return `${city}, ${state}`;
  return city || state || null;
}

function formatDate(value) {
  if (!value) return null;
  const formatted = formatLocalizedDate(value, { month: 'short', day: 'numeric', year: 'numeric', fallback: '' });
  return formatted || null;
}

function statusBadge(status) {
  const normalized = String(status || '').toLowerCase();
  if (normalized === 'hired' || normalized === 'approved' || normalized === 'active') {
    return 'border-line-emerald-500/65 bg-emerald-500/15 text-fg-emerald-strong';
  }
  if (normalized === 'rejected' || normalized === 'inactive') {
    return 'border-line-red-500/65 bg-red-500/15 text-fg-red-strong';
  }
  if (normalized === 'paused' || normalized === 'training') {
    return 'border-line-amber-500/65 bg-amber-500/15 text-fg-amber-strong';
  }
  return 'border-line-sky-500/65 bg-sky-500/15 text-fg-sky-strong';
}

function supportSignalLabel(signal, t) {
  if (signal === 'published_hiring_profile') return t('supportAgentPortal.signalPublishedHiringProfile');
  if (signal === 'support_team') return t('supportAgentPortal.signalExistingTeam');
  return t('supportAgentPortal.signalReady');
}

function defaultFormState() {
  return {
    jobTitle: 'Support Agent',
    experienceLevel: 'intermediate',
    availability: 'Flexible weekday coverage',
    languages: 'English',
    resumeUrl: '',
    coverLetter: '',
  };
}

function profileFormFromBusiness(item) {
  return {
    business_id: item.business_id,
    business_name: item.business_name,
    business_type: item.business_type,
    address_city: item.address_city,
    address_state: item.address_state,
    logo_url: item.logo_url,
    is_accepting_applications: Boolean(item.is_accepting_applications),
    hiring_title: item.hiring_title || 'Support Agent',
    hiring_description: item.hiring_description || '',
    desired_languages: Array.isArray(item.desired_languages) ? item.desired_languages.join(', ') : '',
    desired_shift_coverage: item.desired_shift_coverage || '',
    remote_allowed: item.remote_allowed !== false,
    compensation_summary: item.compensation_summary || '',
    response_time_expectation: item.response_time_expectation || '',
    updated_at: item.updated_at || null,
  };
}

function OpportunityCard({ item, onApply, t, applyDisabled }) {
  const location = formatLocation(item.address_city, item.address_state);
  const hasPending = item.my_application_status === 'pending';
  const isApplied = Boolean(item.my_application_status);
  const isAlreadyAgent = Boolean(item.existing_agent_id);

  return (
    <article className="ox-account-panel shadow-[0_18px_50px_rgba(0,0,0,0.28)]">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-semibold text-fg-white">{item.business_name}</h3>
            {item.is_business_verified && (
              <span className="inline-flex items-center gap-1 rounded-full border border-line-emerald-500/65 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-emerald-strong">
                <ShieldCheck size={12} />
                {t('supportAgentPortal.verified')}
              </span>
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-fg-slate">
            {item.business_type && (
              <span className="inline-flex items-center gap-2">
                <Building2 size={14} />
                {item.business_type}
              </span>
            )}
            {location && (
              <span className="inline-flex items-center gap-2">
                <MapPin size={14} />
                {location}
              </span>
            )}
            <span className="inline-flex items-center gap-2 rounded-full border border-line-orange-500/65 bg-orange-500/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-fg-orange-strong">
              {supportSignalLabel(item.support_signal, t)}
            </span>
          </div>
        </div>
        <div className="text-end">
          {isAlreadyAgent ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-line-emerald-500/65 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-fg-emerald-strong">
              <CheckCircle2 size={14} />
              {t('supportAgentPortal.activeRole')}
            </span>
          ) : isApplied ? (
            <span className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold ${statusBadge(item.my_application_status)}`}>
              <Clock3 size={14} />
              {t(`supportAgentPortal.recordLabels.${item.my_application_status}`,{defaultValue:titleCase(item.my_application_status)})}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full border border-line-sky-500/65 bg-sky-500/10 px-3 py-1 text-xs font-semibold text-fg-sky-strong">
              <BadgeCheck size={14} />
              {t('supportAgentPortal.acceptingApplicants')}
            </span>
          )}
        </div>
      </div>

      <p className="mt-4 line-clamp-3 text-sm leading-6 text-fg-slate">
        {item.hiring_description || item.description || t('supportAgentPortal.openingDescription')}
      </p>

      <div className="mt-4 flex flex-wrap gap-2 text-xs text-fg-slate-strong">
        {item.hiring_title && (
          <span className="rounded-full border border-veil/10 bg-white/[0.04] px-3 py-1.5">
            {t('supportAgentPortal.roleLabel')} {item.hiring_title}
          </span>
        )}
        {item.remote_allowed && (
          <span className="rounded-full border border-veil/10 bg-white/[0.04] px-3 py-1.5">
            {t('supportAgentPortal.remoteFriendly')}
          </span>
        )}
        {item.desired_languages?.length > 0 && (
          <span className="rounded-full border border-veil/10 bg-white/[0.04] px-3 py-1.5">
            {t('supportAgentPortal.languagesLabel')} {item.desired_languages.join(', ')}
          </span>
        )}
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-veil/10 bg-surf-slate-950/40 p-3">
          <p className="text-[11px] uppercase tracking-[0.18em] text-fg-slate-muted">{t('supportAgentPortal.supportVolume')}</p>
          <p className="mt-2 text-2xl font-semibold text-fg-white">{actualTotal(item.conversation_count_30d)??'—'}</p>
          <p className="mt-1 text-xs text-fg-slate-muted">{t('supportAgentPortal.supportVolumeBody')}</p>
        </div>
        <div className="rounded-2xl border border-veil/10 bg-surf-slate-950/40 p-3">
          <p className="text-[11px] uppercase tracking-[0.18em] text-fg-slate-muted">{t('supportAgentPortal.currentTeam')}</p>
          <p className="mt-2 text-2xl font-semibold text-fg-white">{actualTotal(item.active_agents_count)??'—'}</p>
          <p className="mt-1 text-xs text-fg-slate-muted">{t('supportAgentPortal.currentTeamBody')}</p>
        </div>
      </div>

      {(item.desired_shift_coverage || item.compensation_summary || item.response_time_expectation) && (
        <div className="mt-4 rounded-2xl border border-veil/10 bg-surf-slate-950/40 p-4 text-sm text-fg-slate">
          {item.desired_shift_coverage && (
            <p className="leading-6">
              <span className="font-medium text-fg-white">{t('supportAgentPortal.shiftCoverage')}</span> {item.desired_shift_coverage}
            </p>
          )}
          {item.compensation_summary && (
            <p className="mt-2 leading-6">
              <span className="font-medium text-fg-white">{t('supportAgentPortal.compensation')}</span> {item.compensation_summary}
            </p>
          )}
          {item.response_time_expectation && (
            <p className="mt-2 leading-6">
              <span className="font-medium text-fg-white">{t('supportAgentPortal.expectedResponse')}</span> {item.response_time_expectation}
            </p>
          )}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3 text-sm text-fg-slate">
        {item.website && (
          <a
            href={item.website}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 rounded-full border border-veil/10 px-3 py-1.5 hover:border-line-orange-400/85 hover:text-fg-white"
          >
            <Globe2 size={14} />
            {t('supportAgentPortal.website')}
            <ExternalLink size={13} />
          </a>
        )}
        {item.phone && (
          <a
            href={`tel:${item.phone}`}
            className="inline-flex items-center gap-2 rounded-full border border-veil/10 px-3 py-1.5 hover:border-line-orange-400/85 hover:text-fg-white"
          >
            <Phone size={14} />
            {item.phone}
          </a>
        )}
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-veil/10 pt-4">
        <div className="text-xs text-fg-slate-muted">
          {hasPending
            ? `${t('supportAgentPortal.applied')} ${formatDate(item.my_application_created_at) || t('supportAgentPortal.recently')}`
            : isApplied
              ? `${t('supportAgentPortal.lastApplication')} ${formatDate(item.my_application_created_at) || t('supportAgentPortal.recently')}`
              : t('supportAgentPortal.submitProfile')}
        </div>
        <button
          type="button"
          disabled={applyDisabled || isAlreadyAgent || hasPending || item.my_application_status === 'hired'}
          onClick={() => onApply(item)}
          className="inline-flex items-center gap-2 rounded-full bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover disabled:cursor-not-allowed disabled:bg-surf-slate-700 disabled:text-fg-slate-muted"
        >
          <SendHorizonal size={15} />
          {isAlreadyAgent ? t('supportAgentPortal.alreadyOnTeam') : hasPending ? t('supportAgentPortal.applicationPending') : t('supportAgentPortal.applyNow')}
        </button>
      </div>
    </article>
  );
}

export default function SupportAgentPortalPage() {
  const {user}=useAuth();
  return user?.id?<SupportAgentPortalContent key={JSON.stringify([user.id,currentAuthEpoch()])}/>:null;
}
function SupportAgentPortalContent(){
  const { t } = useTranslation();
  const { hasHelperAccess } = useAuth();
  const [employments, setEmployments] = useState([]);
  const [opportunities, setOpportunities] = useState([]);
  const [applications, setApplications] = useState([]);
  const [managedBusinesses, setManagedBusinesses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [sectionErrors, setSectionErrors] = useState({});
  const [savingAvailability, setSavingAvailability] = useState(false);
  const [savingBusinessId, setSavingBusinessId] = useState(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [applyTarget, setApplyTarget] = useState(null);
  const [form, setForm] = useState(defaultFormState);
  const [submittingApplication, setSubmittingApplication] = useState(false);

  const epoch=currentAuthEpoch(),mounted=useRef(false),sequence=useRef(0),writeLock=useRef(false);
  const current=useCallback(()=>mounted.current&&isCurrentAuthEpoch(epoch),[epoch]);
  const load = useCallback(async () => {
    if(!current())return;
    const token=++sequence.current;
    setLoading(true);
    // D-3152: employments, opportunities, applications, and managed
    // businesses settle apart; stale rows stay under their warning and
    // counts never read as false zeros while a section is unknown.
    const [employmentRes, opportunitiesRes, applicationsRes, managedBusinessesRes] = await Promise.allSettled([
      api.get('/support/agent/me'),
      api.get('/support/agent/opportunities'),
      api.get('/support/agent/applications'),
      api.get('/support/hiring/my-businesses'),
    ]);
    if(!current()||token!==sequence.current)return;
    const nextErrors = {};
    const settle = (result, section, apply) => {
      if (result.status === 'fulfilled'&&!result.value?.data?.degraded&&Array.isArray(result.value?.data?.data)) apply(result.value);
      else nextErrors[section] = true;
    };
    setEmployments([]);setOpportunities([]);setApplications([]);setManagedBusinesses([]);
    settle(employmentRes, 'employments', (res) => setEmployments(Array.isArray(res?.data?.data) ? res.data.data : []));
    settle(opportunitiesRes, 'opportunities', (res) => setOpportunities(Array.isArray(res?.data?.data) ? res.data.data : []));
    settle(applicationsRes, 'applications', (res) => setApplications(Array.isArray(res?.data?.data) ? res.data.data : []));
    settle(managedBusinessesRes, 'managedBusinesses', (res) => setManagedBusinesses(
      Array.isArray(res?.data?.data) ? res.data.data.map(profileFormFromBusiness) : []
    ));
    setSectionErrors(nextErrors);
    setLoading(false);
  }, [current]);

  useEffect(() => {
    mounted.current=true;load();return()=>{mounted.current=false;sequence.current++;};
  }, [load]);

  const setGlobalAvailability = async (isAvailable) => {
    if(!current()||writeLock.current||loading||sectionErrors.employments||!employments.some(row=>row.status==='active'))return;
    writeLock.current=true;setSavingAvailability(true);
    setError(null);
    try {
      const {data}=await api.patch('/support/agent/me/availability', { is_available: isAvailable });
      if(!current())return;if(data?.degraded)throw new Error('Availability unavailable');
      toast.success(isAvailable ? t('supportAgentPortal.online') : t('supportAgentPortal.offline'));
      await load();
    } catch (e) {
      setError(t('common.sectionLoadFailed')); // D-3152 translated only
    } finally {
      writeLock.current=false;if(current())setSavingAvailability(false);
    }
  };

  const updateManagedBusinessField = (businessId, field, value) => {
    setManagedBusinesses((current) =>
      current.map((item) => (
        item.business_id === businessId
          ? { ...item, [field]: value }
          : item
      ))
    );
  };

  const saveHiringProfile = async (business) => {
    if(!current()||writeLock.current||loading||sectionErrors.managedBusinesses||!managedBusinesses.some(row=>row.business_id===business.business_id))return;
    writeLock.current=true;setSavingBusinessId(business.business_id);
    setError(null);
    try {
      const {data}=await api.put(`/support/${business.business_id}/settings/hiring`, {
        is_accepting_applications: Boolean(business.is_accepting_applications),
        hiring_title: business.hiring_title,
        hiring_description: business.hiring_description,
        desired_languages: String(business.desired_languages || '')
          .split(',')
          .map((value) => value.trim())
          .filter(Boolean),
        desired_shift_coverage: business.desired_shift_coverage,
        remote_allowed: Boolean(business.remote_allowed),
        compensation_summary: business.compensation_summary,
        response_time_expectation: business.response_time_expectation,
      });
      if(!current())return;if(data?.degraded)throw new Error('Hiring profile unavailable');
      toast.success(t('supportAgentPortal.profileUpdated').replace('{business_name}', business.business_name));
      await load();
    } catch (e) {
      setError(t('common.sectionLoadFailed')); // D-3152 translated only
    } finally {
      writeLock.current=false;if(current())setSavingBusinessId(null);
    }
  };

  const openApply = (business) => {
    if(loading||sectionErrors.opportunities||sectionErrors.employments||sectionErrors.applications)return;
    setApplyTarget(business);
    setForm({
      ...defaultFormState(),
      coverLetter: t('supportAgentPortal.defaultCoverLetter').replace('{business_name}', business.business_name),
    });
  };

  const closeApply = () => {
    if (submittingApplication) return;
    setApplyTarget(null);
    setForm(defaultFormState());
  };

  const submitApplication = async (event) => {
    event.preventDefault();
    if(!applyTarget||!current()||writeLock.current||loading||sectionErrors.opportunities||sectionErrors.employments||sectionErrors.applications)return;
    const opportunity=opportunities.find(row=>row.business_id===applyTarget.business_id);
    if(!opportunity||opportunity.existing_agent_id||['pending','hired'].includes(opportunity.my_application_status))return;
    writeLock.current=true;setSubmittingApplication(true);
    setError(null);
    try {
      await api.post('/support/apply', {
        businessId: applyTarget.business_id,
        jobTitle: form.jobTitle.trim(),
        experienceLevel: form.experienceLevel,
        availability: form.availability.trim(),
        languages: form.languages
          .split(',')
          .map((value) => value.trim())
          .filter(Boolean),
        resumeUrl: form.resumeUrl.trim() || null,
        coverLetter: form.coverLetter.trim() || null,
      });
      if(!current())return;
      toast.success(t('supportAgentPortal.applicationSent').replace('{business_name}', applyTarget.business_name));
      setApplyTarget(null);
      setForm(defaultFormState());
      await load();
    } catch (e) {
      setError(t('common.sectionLoadFailed')); // D-3152 translated only
    } finally {
      writeLock.current=false;if(current())setSubmittingApplication(false);
    }
  };

  const activeEmployments=employments.filter(row=>row.status==='active');
  const anyOnline = activeEmployments.some((row) => row.is_available);
  const activeRolesCount = loading||sectionErrors.employments ? '—' : activeEmployments.length;
  const pendingApplicationsCount = loading||sectionErrors.applications ? '—' : applications.filter((item) => item.status === 'pending').length;
  const openOpportunitiesCount = loading||sectionErrors.opportunities ? '—' : opportunities.filter((item) => !item.existing_agent_id && !['pending','hired'].includes(item.my_application_status)).length;

  const visibleOpportunities = opportunities.filter((item) => {
    const haystack = [
      item.business_name,
      item.business_type,
      item.description,
      item.address_city,
      item.address_state,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    const searchMatch = !search.trim() || haystack.includes(search.trim().toLowerCase());
    if (!searchMatch) return false;

    if (filter === 'remote') return Boolean(item.remote_allowed);
    if (filter === 'applied') return Boolean(item.my_application_status);
    if (filter === 'verified') return Boolean(item.is_business_verified);
    return true;
  });

  // Typeahead items for the business search: every business name with
  // type/city/state as the secondary line.
  const businessSuggestItems = useMemo(
    () =>
      opportunities.map((item) => ({
        id: `business:${item.business_id}`,
        title: item.business_name || '',
        meta: [item.business_type, formatLocation(item.address_city, item.address_state)]
          .filter(Boolean)
          .join(' · '),
      })),
    [opportunities]
  );

  return (
    <PageShell>
      <div className="min-h-screen ox-support-agent-page">
        <div className="ox-account-container ox-support-body ox-support-agent">
          <div className="ox-account-panel">
            <div className="grid gap-8 xl:grid-cols-[1.3fr_0.7fr]">
              <div>
                <div className="inline-flex items-center gap-2 rounded-full border border-line-orange-500/65 bg-orange-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.2em] text-fg-orange-strong">
                  <Headphones size={14} />
                  {t('supportAgentPortal.badge')}
                </div>
                <h1 className="mt-4 ox-account-heading">
                  {t('supportAgentPortal.title')}
                </h1>
                <p className="mt-4 max-w-3xl text-base leading-7 text-fg-slate sm:text-lg">
                  {t('supportAgentPortal.subtitle')}
                </p>

                <div className="mt-6 flex flex-wrap gap-3">
                  <button
                    type="button"
                    disabled={loading||activeEmployments.length===0||savingAvailability || anyOnline || sectionErrors.employments}
                    onClick={() => setGlobalAvailability(true)}
                    className="rounded-full bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-surf-slate-700 disabled:text-fg-slate-muted"
                  >
                    {savingAvailability ? t('supportAgentPortal.saving') : t('supportAgentPortal.goOnline')}
                  </button>
                  <button
                    type="button"
                    disabled={loading||savingAvailability || !anyOnline || sectionErrors.employments}
                    onClick={() => setGlobalAvailability(false)}
                    className="rounded-full border border-veil/15 px-5 py-2.5 text-sm font-semibold text-fg-white transition hover:border-line-orange-400/75 disabled:cursor-not-allowed disabled:text-fg-slate-muted"
                  >
                    {savingAvailability ? t('supportAgentPortal.saving') : t('supportAgentPortal.goOffline')}
                  </button>
                  <Link
                    to={hasHelperAccess ? '/helper/messages' : '/messages'}
                    className="inline-flex items-center gap-2 rounded-full border border-veil/15 px-5 py-2.5 text-sm font-semibold text-fg-white transition hover:border-line-orange-400/75"
                  >
                    <MessageSquare size={16} />
                    {t('supportAgentPortal.openMessages')}
                  </Link>
                  <button
                    type="button"
                    onClick={load}
                    disabled={loading}
                    className="inline-flex items-center gap-2 rounded-full border border-veil/15 px-5 py-2.5 text-sm font-semibold text-fg-white transition hover:border-line-orange-400/75 disabled:opacity-85"
                  >
                    <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
                    {t('supportAgentPortal.refresh')}
                  </button>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3 xl:grid-cols-1">
                <div className="ox-account-panel">
                  <p className="text-[11px] uppercase tracking-[0.2em] text-fg-slate-muted">{t('supportAgentPortal.activeRoles')}</p>
                  <p className="mt-3 text-4xl font-semibold text-fg-white">{activeRolesCount}</p>
                  <p className="mt-2 text-sm text-fg-slate-muted">{t('supportAgentPortal.activeRolesBody')}</p>
                </div>
                <div className="ox-account-panel">
                  <p className="text-[11px] uppercase tracking-[0.2em] text-fg-slate-muted">{t('supportAgentPortal.pendingApplications')}</p>
                  <p className="mt-3 text-4xl font-semibold text-fg-white">{pendingApplicationsCount}</p>
                  <p className="mt-2 text-sm text-fg-slate-muted">{t('supportAgentPortal.pendingApplicationsBody')}</p>
                </div>
                <div className="ox-account-panel">
                  <p className="text-[11px] uppercase tracking-[0.2em] text-fg-slate-muted">{t('supportAgentPortal.openOpportunities')}</p>
                  <p className="mt-3 text-4xl font-semibold text-fg-white">{openOpportunitiesCount}</p>
                  <p className="mt-2 text-sm text-fg-slate-muted">{t('supportAgentPortal.openOpportunitiesBody')}</p>
                </div>
              </div>
            </div>
          </div>

          {error && (
            <div className="mt-6 rounded-2xl border border-line-red-500/65 bg-red-500/12 p-4 text-sm text-fg-red-strong" role="alert">
              {error}
            </div>
          )}
          {Object.values(sectionErrors).some(Boolean) && (
            <div className="mt-6"><SectionLoadError onRetry={load} /></div>
          )}

          <div className="mt-8 grid gap-4 lg:grid-cols-3">
            {[
              {
                title: t('supportAgentPortal.step1Title'),
                body: t('supportAgentPortal.step1Body'),
              },
              {
                title: t('supportAgentPortal.step2Title'),
                body: t('supportAgentPortal.step2Body'),
              },
              {
                title: t('supportAgentPortal.step3Title'),
                body: t('supportAgentPortal.step3Body'),
              },
            ].map((step) => (
              <div key={step.title} className="ox-account-panel">
                <p className="text-sm font-semibold text-fg-white">{step.title}</p>
                <p className="mt-2 text-sm leading-6 text-fg-slate">{step.body}</p>
              </div>
            ))}
          </div>

          <div className="mt-10 grid gap-8 xl:grid-cols-[0.95fr_1.05fr]">
            <section className="space-y-8">
              <div className="ox-account-panel">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-fg-white">{t('supportAgentPortal.activeSupportRoles')}</p>
                    <p className="mt-1 text-sm text-fg-slate-muted">{t('supportAgentPortal.activeSupportRolesBody')}</p>
                  </div>
                  <span className="inline-flex items-center gap-2 rounded-full border border-veil/10 px-3 py-1 text-xs text-fg-slate">
                    <Users size={14} />
                    {activeRolesCount} {t('supportAgentPortal.roles')}
                  </span>
                </div>

                {loading ? (
                  <p className="mt-6 text-sm text-fg-slate-muted">{t('supportAgentPortal.loading')}</p>
                ) : employments.length === 0 && !sectionErrors.employments ? (
                  <div className="mt-6 rounded-3xl border border-dashed border-veil/10 bg-white/[0.03] p-6">
                    <p className="text-base font-medium text-fg-white">{t('supportAgentPortal.emptyTitle')}</p>
                    <p className="mt-2 text-sm leading-6 text-fg-slate-muted">
                      {t('supportAgentPortal.emptyBody')} {t('supportAgentPortal.emptyBodyMore')}
                    </p>
                  </div>
                ) : (
                  <div className="mt-6 space-y-4">
                    {employments.map((row) => (
                      <div
                        key={row.agent_id}
                        className="ox-account-panel"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <p className="text-[11px] uppercase tracking-[0.18em] text-fg-slate-muted">
                              {t('supportAgentPortal.employer')} · {kindLabel(row.employer_kind, t)}
                            </p>
                            <p className="mt-2 text-lg font-semibold text-fg-white">{row.employer_label}</p>
                            {row.service_business_name && (
                              <p className="mt-2 text-sm text-fg-slate-muted">
                                {t('supportAgentPortal.serviceContext')}: {row.service_business_name}
                              </p>
                            )}
                          </div>
                          <div className="text-end">
                            <span className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold ${statusBadge(row.status)}`}>
                              {t(`supportAgentPortal.recordLabels.${row.status}`,{defaultValue:titleCase(row.status)})}
                            </span>
                            <p className={`mt-3 text-sm font-medium ${row.is_available ? 'text-fg-emerald' : 'text-fg-slate-muted'}`}>
                              {row.is_available ? t('common.available') : t('common.unavailable')}
                            </p>
                          </div>
                        </div>
                        <div className="mt-4 flex flex-wrap gap-4 text-sm text-fg-slate-muted">
                          <span>{t('supportAgentPortal.role')} {t(`supportAgentPortal.recordLabels.${row.role}`,{defaultValue:titleCase(row.role)})}</span>
                          <span>{t('supportAgentPortal.hired')} {formatDate(row.hire_date) || '-'}</span>
                          <span>{t('supportAgentPortal.maxChats')} {row.max_concurrent_chats ?? '-'}</span>
                        </div>
                        {row.status === 'active' && (
                          <Link
                            to={row.business_id ? `/support/agent/workspace?business=${row.business_id}` : '/support/agent/workspace'}
                            className="mt-4 inline-flex items-center gap-2 rounded-full bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover"
                          >
                            <Headphones size={15} />
                            {t('supportAgentPortal.openCustomerQueue')}
                          </Link>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="ox-account-panel">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-fg-white">{t('supportAgentPortal.myApplications')}</p>
                    <p className="mt-1 text-sm text-fg-slate-muted">{t('supportAgentPortal.myApplicationsBody')}</p>
                  </div>
                    <span className="inline-flex items-center gap-2 rounded-full border border-veil/10 px-3 py-1 text-xs text-fg-slate">
                    <Briefcase size={14} />
                    {applications.length} {t('supportAgentPortal.total')}
                  </span>
                </div>

                {loading ? (
                  <p className="mt-6 text-sm text-fg-slate-muted">{t('supportAgentPortal.loadingApplications')}</p>
                ) : applications.length === 0 && !sectionErrors.applications ? (
                  <div className="mt-6 rounded-3xl border border-dashed border-veil/10 bg-white/[0.03] p-6">
                    <p className="text-base font-medium text-fg-white">{t('supportAgentPortal.noApplicationsYet')}</p>
                    <p className="mt-2 text-sm leading-6 text-fg-slate-muted">{t('supportAgentPortal.noApplicationsYetBody')}</p>
                  </div>
              ) : (
                <div className="mt-6 space-y-4">
                  {applications.map((item) => (
                      <div key={item.id} className="ox-account-panel">
                        <div className="flex flex-wrap items-start justify-between gap-4">
                          <div>
                            <p className="text-lg font-semibold text-fg-white">{item.business_name}</p>
                            <p className="mt-1 text-sm text-fg-slate-muted">
                              {item.job_title} · {t(`supportAgentPortal.${item.experience_level}`,{defaultValue:titleCase(item.experience_level)})}
                            </p>
                          </div>
                          <span className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold ${statusBadge(item.status)}`}>
                            {t(`supportAgentPortal.recordLabels.${item.status}`,{defaultValue:titleCase(item.status)})}
                          </span>
                        </div>
                        <div className="mt-3 flex flex-wrap gap-4 text-sm text-fg-slate-muted">
                          {item.business_type && <span>{item.business_type}</span>}
                          {formatLocation(item.address_city, item.address_state) && (
                            <span>{formatLocation(item.address_city, item.address_state)}</span>
                          )}
                          <span>{t('supportAgentPortal.appliedOn')} {formatDate(item.created_at) || '-'}</span>
                        </div>
                        {item.availability && (
                          <p className="mt-4 text-sm leading-6 text-fg-slate">
                            {t('supportAgentPortal.availability')} {item.availability}
                          </p>
                        )}
                        {item.review_notes && (
                          <div className="mt-4 rounded-2xl border border-veil/10 bg-surf-slate-950/40 p-4 text-sm text-fg-slate">
                            <p className="font-medium text-fg-white">{t('supportAgentPortal.reviewNote')}</p>
                            <p className="mt-2 leading-6">{item.review_notes}</p>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            <section className="ox-account-panel">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-fg-white">{t('supportAgentPortal.hiringBoard')}</p>
                  <p className="mt-1 max-w-2xl text-sm leading-6 text-fg-slate-muted">{t('supportAgentPortal.hiringBoardBody')}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {[
                    ['all', t('supportAgentPortal.filterAll')],
                    ['remote', t('supportAgentPortal.filterRemote')],
                    ['verified', t('supportAgentPortal.filterVerified')],
                    ['applied', t('supportAgentPortal.filterApplied')],
                  ].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setFilter(value)}
                      className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                        filter === value
                          ? 'bg-solid-orange text-on-solid'
                          : 'border border-veil/10 text-fg-slate hover:border-line-orange-400/75'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <SuggestDropdown
                id="support-agent-business-search"
                className="mt-6"
                items={businessSuggestItems}
                value={search}
                onQueryChange={setSearch}
                onSelect={(item) => setSearch(item.title || '')}
                recentsKey="oxsteed_support_agent_business_search_recents"
                placeholder={t('supportAgentPortal.searchPlaceholder')}
                ariaLabel={t('supportAgentPortal.searchPlaceholder')}
              />

              {loading ? (
                <p className="mt-6 text-sm text-fg-slate-muted">{t('supportAgentPortal.loadingBusinesses')}</p>
              ) : visibleOpportunities.length === 0 && !sectionErrors.opportunities ? (
                <div className="mt-6 rounded-3xl border border-dashed border-veil/10 bg-white/[0.03] p-6">
                  <p className="text-base font-medium text-fg-white">{t('supportAgentPortal.noBusinessesMatch')}</p>
                  <p className="mt-2 text-sm leading-6 text-fg-slate-muted">{t('supportAgentPortal.noBusinessesMatchBody')}</p>
                </div>
              ) : (
                <div className="mt-6 space-y-4">
                  {visibleOpportunities.map((item) => (
                    <OpportunityCard key={item.business_id} item={item} onApply={openApply} t={t} applyDisabled={Boolean(loading||sectionErrors.opportunities||sectionErrors.applications || sectionErrors.employments)} />
                  ))}
                </div>
              )}
            </section>
          </div>

          {(managedBusinesses.length > 0 || sectionErrors.managedBusinesses) && (
            <section className="mt-10 ox-account-panel">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-fg-white">{t('supportAgentPortal.publishHiring')}</p>
                  <p className="mt-1 max-w-3xl text-sm leading-6 text-fg-slate-muted">{t('supportAgentPortal.publishHiringBody')}</p>
                </div>
                <span className="inline-flex items-center gap-2 rounded-full border border-veil/10 px-3 py-1 text-xs text-fg-slate">
                  <Building2 size={14} />
                  {managedBusinesses.length} {t('supportAgentPortal.manageableBusinesses')}
                </span>
              </div>

              <div className="mt-6 grid gap-5 xl:grid-cols-2">
                {managedBusinesses.map((business) => (
                  <article key={business.business_id} className="ox-account-panel">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <h3 className="text-lg font-semibold text-fg-white">{business.business_name}</h3>
                        <p className="mt-1 text-sm text-fg-slate-muted">
                          {[business.business_type, formatLocation(business.address_city, business.address_state)].filter(Boolean).join(' · ') || t('supportAgentPortal.businessWorkspace')}
                        </p>
                      </div>
                      <label className="inline-flex items-center gap-3 rounded-full border border-veil/10 px-3 py-2 text-sm text-fg-white">
                        <input
                          type="checkbox"
                          checked={business.is_accepting_applications}
                          onChange={(event) => updateManagedBusinessField(business.business_id, 'is_accepting_applications', event.target.checked)}
                        />
                        {t('supportAgentPortal.acceptingApplications')}
                      </label>
                    </div>

                    <div className="mt-5 space-y-4">
                      <label className="block">
                        <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.hiringTitle')}</span>
                        <input
                          value={business.hiring_title}
                          onChange={(event) => updateManagedBusinessField(business.business_id, 'hiring_title', event.target.value)}
                          className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white placeholder:text-fg-slate-muted focus:border-line-orange-400/85 focus:outline-none"
                          placeholder={t('supportAgentPortal.supportAgentPlaceholder')}
                        />
                      </label>

                      <label className="block">
                        <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.hiringDescription')}</span>
                        <textarea
                          rows={4}
                          value={business.hiring_description}
                          onChange={(event) => updateManagedBusinessField(business.business_id, 'hiring_description', event.target.value)}
                          className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white placeholder:text-fg-slate-muted focus:border-line-orange-400/85 focus:outline-none"
                          placeholder={t('supportAgentPortal.hiringDescriptionPlaceholder')}
                        />
                      </label>

                      <div className="grid gap-4 sm:grid-cols-2">
                        <label className="block">
                          <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.desiredLanguages')}</span>
                          <input
                            value={business.desired_languages}
                            onChange={(event) => updateManagedBusinessField(business.business_id, 'desired_languages', event.target.value)}
                            className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white placeholder:text-fg-slate-muted focus:border-line-orange-400/85 focus:outline-none"
                            placeholder={t('supportAgentPortal.languagesPlaceholder')}
                          />
                        </label>
                        <label className="block">
                          <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.shiftCoverageLabel')}</span>
                          <input
                            value={business.desired_shift_coverage}
                            onChange={(event) => updateManagedBusinessField(business.business_id, 'desired_shift_coverage', event.target.value)}
                            className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white placeholder:text-fg-slate-muted focus:border-line-orange-400/85 focus:outline-none"
                            placeholder={t('supportAgentPortal.shiftCoveragePlaceholder')}
                          />
                        </label>
                      </div>

                      <div className="grid gap-4 sm:grid-cols-2">
                        <label className="block">
                          <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.compensationSummary')}</span>
                          <input
                            value={business.compensation_summary}
                            onChange={(event) => updateManagedBusinessField(business.business_id, 'compensation_summary', event.target.value)}
                            className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white placeholder:text-fg-slate-muted focus:border-line-orange-400/85 focus:outline-none"
                            placeholder={t('supportAgentPortal.compensationPlaceholder')}
                          />
                        </label>
                        <label className="block">
                          <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.responseExpectation')}</span>
                          <input
                            value={business.response_time_expectation}
                            onChange={(event) => updateManagedBusinessField(business.business_id, 'response_time_expectation', event.target.value)}
                            className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white placeholder:text-fg-slate-muted focus:border-line-orange-400/85 focus:outline-none"
                            placeholder={t('supportAgentPortal.responseExpectationPlaceholder')}
                          />
                        </label>
                      </div>

                      <label className="inline-flex items-center gap-3 rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white">
                        <input
                          type="checkbox"
                          checked={business.remote_allowed}
                          onChange={(event) => updateManagedBusinessField(business.business_id, 'remote_allowed', event.target.checked)}
                        />
                        {t('supportAgentPortal.remoteFriendlyRole')}
                      </label>
                    </div>

                    <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-veil/10 pt-4">
                      <p className="text-xs text-fg-slate-muted">
                        {business.updated_at ? `${t('supportAgentPortal.lastUpdated')} ${formatDate(business.updated_at)}` : t('supportAgentPortal.noHiringProfile')}
                      </p>
                      <button
                        type="button"
                        onClick={() => saveHiringProfile(business)}
                        disabled={loading||savingBusinessId!==null||sectionErrors.managedBusinesses}
                        className="inline-flex items-center gap-2 rounded-full bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover disabled:cursor-not-allowed disabled:bg-surf-slate-700 disabled:text-fg-slate-muted"
                      >
                        <SendHorizonal size={15} />
                        {savingBusinessId === business.business_id ? t('supportAgentPortal.savingProfile') : t('supportAgentPortal.saveHiringProfile')}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>

      {applyTarget && (
        <AccountDashboardDialog open onClose={closeApply} title={applyTarget.business_name}>
          <p className="ox-account-lead">{t('supportAgentPortal.applyBody')}</p>
          {error&&<p role="alert" className="text-fg-red-strong">{error}</p>}
            <form className="mt-6 space-y-4" onSubmit={submitApplication}>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.jobTitle')}</span>
                  <input
                    required
                    value={form.jobTitle}
                    onChange={(event) => setForm((current) => ({ ...current, jobTitle: event.target.value }))}
                    className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white placeholder:text-fg-slate-muted focus:border-line-orange-400/85 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.experienceLevel')}</span>
                  <select
                    value={form.experienceLevel}
                    onChange={(event) => setForm((current) => ({ ...current, experienceLevel: event.target.value }))}
                    className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white focus:border-line-orange-400/85 focus:outline-none"
                  >
                    <option value="entry">{t('supportAgentPortal.entry')}</option>
                    <option value="intermediate">{t('supportAgentPortal.intermediate')}</option>
                    <option value="expert">{t('supportAgentPortal.expert')}</option>
                  </select>
                </label>
              </div>

              <label className="block">
                <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.languages')}</span>
                <input
                  value={form.languages}
                  onChange={(event) => setForm((current) => ({ ...current, languages: event.target.value }))}
                  placeholder={t('supportAgentPortal.languagesExample')}
                  className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white placeholder:text-fg-slate-muted focus:border-line-orange-400/85 focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.availabilityLabel')}</span>
                <input
                  value={form.availability}
                  onChange={(event) => setForm((current) => ({ ...current, availability: event.target.value }))}
                  placeholder={t('supportAgentPortal.availabilityPlaceholder')}
                  className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white placeholder:text-fg-slate-muted focus:border-line-orange-400/85 focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.resumeUrl')}</span>
                <input
                  type="url"
                  value={form.resumeUrl}
                  onChange={(event) => setForm((current) => ({ ...current, resumeUrl: event.target.value }))}
                  placeholder="https://..."
                  className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white placeholder:text-fg-slate-muted focus:border-line-orange-400/85 focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.coverLetter')}</span>
                <textarea
                  rows={7}
                  value={form.coverLetter}
                  onChange={(event) => setForm((current) => ({ ...current, coverLetter: event.target.value }))}
                  placeholder="Describe your support experience, how you handle customer tone, triage, follow-up, and what kinds of businesses you work best with."
                  className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white placeholder:text-fg-slate-muted focus:border-line-orange-400/85 focus:outline-none"
                />
              </label>

              <div className="rounded-2xl border border-veil/10 bg-white/[0.04] p-4 text-sm text-fg-slate">
                <p className="font-medium text-fg-white">{t('supportAgentPortal.recommendedProcess')}</p>
                <p className="mt-2 leading-6">
                  {t('supportAgentPortal.recommendedProcessBody')}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={closeApply}
                  className="rounded-full border border-veil/10 px-5 py-2.5 text-sm font-semibold text-fg-slate hover:border-line-orange-400/75 hover:text-fg-white"
                >
                  {t('supportAgentPortal.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={loading||submittingApplication || !form.jobTitle.trim() || sectionErrors.opportunities||sectionErrors.applications || sectionErrors.employments}
                  className="inline-flex items-center gap-2 rounded-full bg-solid-orange px-5 py-2.5 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover disabled:cursor-not-allowed disabled:bg-surf-slate-700 disabled:text-fg-slate-muted"
                >
                  <SendHorizonal size={15} />
                  {submittingApplication ? t('supportAgentPortal.sending') : t('supportAgentPortal.submitApplication')}
                </button>
              </div>
            </form>
        </AccountDashboardDialog>
      )}
    </PageShell>
  );
}
