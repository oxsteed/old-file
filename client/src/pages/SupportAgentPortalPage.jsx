import { useCallback, useEffect, useMemo, useState } from 'react';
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
  if (signal === 'published_hiring_profile') return t('supportAgentPortal.signalPublishedHiringProfile', { defaultValue: 'Published hiring profile' });
  if (signal === 'support_team') return t('supportAgentPortal.signalExistingTeam', { defaultValue: 'Existing support team' });
  return t('supportAgentPortal.signalReady', { defaultValue: 'Support ready' });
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
    <article className="rounded-3xl border border-veil/10 bg-white/[0.04] p-5 shadow-[0_18px_50px_rgba(0,0,0,0.28)]">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-semibold text-fg-white">{item.business_name}</h3>
            {item.is_business_verified && (
              <span className="inline-flex items-center gap-1 rounded-full border border-line-emerald-500/65 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-emerald-strong">
                <ShieldCheck size={12} />
                {t('supportAgentPortal.verified', { defaultValue: 'Verified' })}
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
        <div className="text-right">
          {isAlreadyAgent ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-line-emerald-500/65 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-fg-emerald-strong">
              <CheckCircle2 size={14} />
              {t('supportAgentPortal.activeRole', { defaultValue: 'Active role' })}
            </span>
          ) : isApplied ? (
            <span className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold ${statusBadge(item.my_application_status)}`}>
              <Clock3 size={14} />
              {titleCase(item.my_application_status)}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full border border-line-sky-500/65 bg-sky-500/10 px-3 py-1 text-xs font-semibold text-fg-sky-strong">
              <BadgeCheck size={14} />
              {t('supportAgentPortal.acceptingApplicants', { defaultValue: 'Accepting applicants' })}
            </span>
          )}
        </div>
      </div>

      <p className="mt-4 line-clamp-3 text-sm leading-6 text-fg-slate">
        {item.hiring_description || item.description || t('supportAgentPortal.openingDescription', { defaultValue: 'This business has published a support-agent opening on OxSteed and is actively reviewing applications.' })}
      </p>

      <div className="mt-4 flex flex-wrap gap-2 text-xs text-fg-slate-strong">
        {item.hiring_title && (
          <span className="rounded-full border border-veil/10 bg-white/[0.04] px-3 py-1.5">
            {t('supportAgentPortal.roleLabel', { defaultValue: 'Role:' })} {item.hiring_title}
          </span>
        )}
        {item.remote_allowed && (
          <span className="rounded-full border border-veil/10 bg-white/[0.04] px-3 py-1.5">
            {t('supportAgentPortal.remoteFriendly', { defaultValue: 'Remote-friendly' })}
          </span>
        )}
        {item.desired_languages?.length > 0 && (
          <span className="rounded-full border border-veil/10 bg-white/[0.04] px-3 py-1.5">
            {t('supportAgentPortal.languagesLabel', { defaultValue: 'Languages:' })} {item.desired_languages.join(', ')}
          </span>
        )}
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-veil/10 bg-surf-slate-950/40 p-3">
          <p className="text-[11px] uppercase tracking-[0.18em] text-fg-slate-muted">{t('supportAgentPortal.supportVolume', { defaultValue: '30-day support volume' })}</p>
          <p className="mt-2 text-2xl font-semibold text-fg-white">{item.conversation_count_30d || 0}</p>
          <p className="mt-1 text-xs text-fg-slate-muted">{t('supportAgentPortal.supportVolumeBody', { defaultValue: 'Support conversations handled in the last 30 days' })}</p>
        </div>
        <div className="rounded-2xl border border-veil/10 bg-surf-slate-950/40 p-3">
          <p className="text-[11px] uppercase tracking-[0.18em] text-fg-slate-muted">{t('supportAgentPortal.currentTeam', { defaultValue: 'Current support team' })}</p>
          <p className="mt-2 text-2xl font-semibold text-fg-white">{item.active_agents_count || 0}</p>
          <p className="mt-1 text-xs text-fg-slate-muted">{t('supportAgentPortal.currentTeamBody', { defaultValue: 'Active agents already staffing this business' })}</p>
        </div>
      </div>

      {(item.desired_shift_coverage || item.compensation_summary || item.response_time_expectation) && (
        <div className="mt-4 rounded-2xl border border-veil/10 bg-surf-slate-950/40 p-4 text-sm text-fg-slate">
          {item.desired_shift_coverage && (
            <p className="leading-6">
              <span className="font-medium text-fg-white">{t('supportAgentPortal.shiftCoverage', { defaultValue: 'Shift coverage:' })}</span> {item.desired_shift_coverage}
            </p>
          )}
          {item.compensation_summary && (
            <p className="mt-2 leading-6">
              <span className="font-medium text-fg-white">{t('supportAgentPortal.compensation', { defaultValue: 'Compensation:' })}</span> {item.compensation_summary}
            </p>
          )}
          {item.response_time_expectation && (
            <p className="mt-2 leading-6">
              <span className="font-medium text-fg-white">{t('supportAgentPortal.expectedResponse', { defaultValue: 'Expected response:' })}</span> {item.response_time_expectation}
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
            {t('supportAgentPortal.website', { defaultValue: 'Website' })}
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
            ? `${t('supportAgentPortal.applied', { defaultValue: 'Applied' })} ${formatDate(item.my_application_created_at) || t('supportAgentPortal.recently', { defaultValue: 'recently' })}`
            : isApplied
              ? `${t('supportAgentPortal.lastApplication', { defaultValue: 'Last application' })} ${formatDate(item.my_application_created_at) || t('supportAgentPortal.recently', { defaultValue: 'recently' })}`
              : t('supportAgentPortal.submitProfile', { defaultValue: 'Submit your support profile and availability for review.' })}
        </div>
        <button
          type="button"
          disabled={applyDisabled || isAlreadyAgent || hasPending || item.my_application_status === 'hired'}
          onClick={() => onApply(item)}
          className="inline-flex items-center gap-2 rounded-full bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover disabled:cursor-not-allowed disabled:bg-surf-slate-700 disabled:text-fg-slate-muted"
        >
          <SendHorizonal size={15} />
          {isAlreadyAgent ? t('supportAgentPortal.alreadyOnTeam', { defaultValue: 'Already on team' }) : hasPending ? t('supportAgentPortal.applicationPending', { defaultValue: 'Application pending' }) : t('supportAgentPortal.applyNow', { defaultValue: 'Apply now' })}
        </button>
      </div>
    </article>
  );
}

export default function SupportAgentPortalPage() {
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

  const load = useCallback(async () => {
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
    const nextErrors = {};
    const settle = (result, section, apply) => {
      if (result.status === 'fulfilled') apply(result.value);
      else nextErrors[section] = true;
    };
    settle(employmentRes, 'employments', (res) => setEmployments(Array.isArray(res?.data?.data) ? res.data.data : []));
    settle(opportunitiesRes, 'opportunities', (res) => setOpportunities(Array.isArray(res?.data?.data) ? res.data.data : []));
    settle(applicationsRes, 'applications', (res) => setApplications(Array.isArray(res?.data?.data) ? res.data.data : []));
    settle(managedBusinessesRes, 'managedBusinesses', (res) => setManagedBusinesses(
      Array.isArray(res?.data?.data) ? res.data.data.map(profileFormFromBusiness) : []
    ));
    setSectionErrors(nextErrors);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const setGlobalAvailability = async (isAvailable) => {
    setSavingAvailability(true);
    setError(null);
    try {
      await api.patch('/support/agent/me/availability', { is_available: isAvailable });
      toast.success(isAvailable ? t('supportAgentPortal.online', { defaultValue: 'You are live for support work.' }) : t('supportAgentPortal.offline', { defaultValue: 'You are offline for support work.' }));
      await load();
    } catch (e) {
      setError(t('common.sectionLoadFailed')); // D-3152 translated only
    } finally {
      setSavingAvailability(false);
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
    setSavingBusinessId(business.business_id);
    setError(null);
    try {
      await api.put(`/support/${business.business_id}/settings/hiring`, {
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
      toast.success(t('supportAgentPortal.profileUpdated', { defaultValue: '{business_name} hiring profile updated.' }).replace('{business_name}', business.business_name));
      await load();
    } catch (e) {
      setError(t('common.sectionLoadFailed')); // D-3152 translated only
    } finally {
      setSavingBusinessId(null);
    }
  };

  const openApply = (business) => {
    setApplyTarget(business);
    setForm({
      ...defaultFormState(),
      coverLetter: t('supportAgentPortal.defaultCoverLetter', { defaultValue: 'I’d like to support {business_name} on OxSteed. I can help with customer communication, triage, follow-up, and keeping the support queue moving.' }).replace('{business_name}', business.business_name),
    });
  };

  const closeApply = () => {
    if (submittingApplication) return;
    setApplyTarget(null);
    setForm(defaultFormState());
  };

  const submitApplication = async (event) => {
    event.preventDefault();
    if (!applyTarget) return;

    setSubmittingApplication(true);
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
      toast.success(t('supportAgentPortal.applicationSent', { defaultValue: 'Application sent to {business_name}.' }).replace('{business_name}', applyTarget.business_name));
      setApplyTarget(null);
      setForm(defaultFormState());
      await load();
    } catch (e) {
      setError(t('common.sectionLoadFailed')); // D-3152 translated only
    } finally {
      setSubmittingApplication(false);
    }
  };

  const anyOnline = employments.some((row) => row.is_available);
  const activeRolesCount = sectionErrors.employments && employments.length === 0 ? '—' : employments.length;
  const pendingApplicationsCount = sectionErrors.applications && applications.length === 0 ? '—' : applications.filter((item) => item.status === 'pending').length;
  const openOpportunitiesCount = sectionErrors.opportunities && opportunities.length === 0 ? '—' : opportunities.filter((item) => !item.existing_agent_id && item.my_application_status !== 'pending').length;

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
      <div className="min-h-screen bg-[radial-gradient(circle_at_top_left,_rgba(249,115,22,0.16),_transparent_28%),radial-gradient(circle_at_top_right,_rgba(14,165,233,0.14),_transparent_30%),linear-gradient(180deg,_var(--surf-hex-08111f)_0%,_var(--surf-hex-050b14)_52%,_var(--surf-hex-03070d)_100%)]">
        <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
          <div className="rounded-[2rem] border border-veil/10 bg-surf-slate-950/45 p-6 shadow-[0_30px_80px_rgba(0,0,0,0.35)] backdrop-blur xl:p-8">
            <div className="grid gap-8 xl:grid-cols-[1.3fr_0.7fr]">
              <div>
                <div className="inline-flex items-center gap-2 rounded-full border border-line-orange-500/65 bg-orange-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.2em] text-fg-orange-strong">
                  <Headphones size={14} />
                  {t('supportAgentPortal.badge', { defaultValue: 'Support Agent Network' })}
                </div>
                <h1 className="mt-4 text-4xl font-semibold tracking-tight text-fg-white sm:text-5xl">
                  {t('supportAgentPortal.title')}
                </h1>
                <p className="mt-4 max-w-3xl text-base leading-7 text-fg-slate sm:text-lg">
                  {t('supportAgentPortal.subtitle', { defaultValue: 'Find OxSteed businesses already running support, apply directly from one workspace, and keep your active support roles and availability in sync.' })}
                </p>

                <div className="mt-6 flex flex-wrap gap-3">
                  <button
                    type="button"
                    disabled={savingAvailability || anyOnline || sectionErrors.employments}
                    onClick={() => setGlobalAvailability(true)}
                    className="rounded-full bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-surf-slate-700 disabled:text-fg-slate-muted"
                  >
                    {savingAvailability ? t('supportAgentPortal.saving') : t('supportAgentPortal.goOnline')}
                  </button>
                  <button
                    type="button"
                    disabled={savingAvailability || !anyOnline || sectionErrors.employments}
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
                    {t('supportAgentPortal.refresh', { defaultValue: 'Refresh' })}
                  </button>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3 xl:grid-cols-1">
                <div className="rounded-3xl border border-veil/10 bg-white/[0.04] p-5">
                  <p className="text-[11px] uppercase tracking-[0.2em] text-fg-slate-muted">{t('supportAgentPortal.activeRoles', { defaultValue: 'Active roles' })}</p>
                  <p className="mt-3 text-4xl font-semibold text-fg-white">{activeRolesCount}</p>
                  <p className="mt-2 text-sm text-fg-slate-muted">{t('supportAgentPortal.activeRolesBody', { defaultValue: 'Businesses or organizations you currently support.' })}</p>
                </div>
                <div className="rounded-3xl border border-veil/10 bg-white/[0.04] p-5">
                  <p className="text-[11px] uppercase tracking-[0.2em] text-fg-slate-muted">{t('supportAgentPortal.pendingApplications', { defaultValue: 'Pending applications' })}</p>
                  <p className="mt-3 text-4xl font-semibold text-fg-white">{pendingApplicationsCount}</p>
                  <p className="mt-2 text-sm text-fg-slate-muted">{t('supportAgentPortal.pendingApplicationsBody', { defaultValue: 'Applications waiting for a business review.' })}</p>
                </div>
                <div className="rounded-3xl border border-veil/10 bg-white/[0.04] p-5">
                  <p className="text-[11px] uppercase tracking-[0.2em] text-fg-slate-muted">{t('supportAgentPortal.openOpportunities', { defaultValue: 'Open opportunities' })}</p>
                  <p className="mt-3 text-4xl font-semibold text-fg-white">{openOpportunitiesCount}</p>
                  <p className="mt-2 text-sm text-fg-slate-muted">{t('supportAgentPortal.openOpportunitiesBody', { defaultValue: 'Businesses already showing support signals on OxSteed.' })}</p>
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
                title: t('supportAgentPortal.step1Title', { defaultValue: '1. Get discovered' }),
                body: t('supportAgentPortal.step1Body', { defaultValue: 'Keep your availability live, maintain a strong support profile, and show the languages and shift windows you can cover.' }),
              },
              {
                title: t('supportAgentPortal.step2Title', { defaultValue: '2. Apply to live businesses' }),
                body: t('supportAgentPortal.step2Body', { defaultValue: 'Target businesses already showing support demand on OxSteed instead of sending cold applications into the void.' }),
              },
              {
                title: t('supportAgentPortal.step3Title', { defaultValue: '3. Move into active support' }),
                body: t('supportAgentPortal.step3Body', { defaultValue: 'Once a business hires you, the role appears here and your support workspace becomes your day-to-day operating surface.' }),
              },
            ].map((step) => (
              <div key={step.title} className="rounded-3xl border border-veil/10 bg-white/[0.04] p-5">
                <p className="text-sm font-semibold text-fg-white">{step.title}</p>
                <p className="mt-2 text-sm leading-6 text-fg-slate">{step.body}</p>
              </div>
            ))}
          </div>

          <div className="mt-10 grid gap-8 xl:grid-cols-[0.95fr_1.05fr]">
            <section className="space-y-8">
              <div className="rounded-[1.75rem] border border-veil/10 bg-surf-slate-950/45 p-6 shadow-[0_24px_60px_rgba(0,0,0,0.28)]">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-fg-white">{t('supportAgentPortal.activeSupportRoles', { defaultValue: 'Active support roles' })}</p>
                    <p className="mt-1 text-sm text-fg-slate-muted">{t('supportAgentPortal.activeSupportRolesBody', { defaultValue: 'The businesses and organizations where you already operate as a support agent.' })}</p>
                  </div>
                  <span className="inline-flex items-center gap-2 rounded-full border border-veil/10 px-3 py-1 text-xs text-fg-slate">
                    <Users size={14} />
                    {activeRolesCount} {t('supportAgentPortal.roles', { defaultValue: 'roles' })}
                  </span>
                </div>

                {loading ? (
                  <p className="mt-6 text-sm text-fg-slate-muted">{t('supportAgentPortal.loading')}</p>
                ) : employments.length === 0 && !sectionErrors.employments ? (
                  <div className="mt-6 rounded-3xl border border-dashed border-veil/10 bg-white/[0.03] p-6">
                    <p className="text-base font-medium text-fg-white">{t('supportAgentPortal.emptyTitle')}</p>
                    <p className="mt-2 text-sm leading-6 text-fg-slate-muted">
                      {t('supportAgentPortal.emptyBody')} {t('supportAgentPortal.emptyBodyMore', { defaultValue: 'This page now also lets you browse businesses that are already showing support demand and submit applications directly.' })}
                    </p>
                  </div>
                ) : (
                  <div className="mt-6 space-y-4">
                    {employments.map((row) => (
                      <div
                        key={row.agent_id}
                        className="rounded-3xl border border-veil/10 bg-white/[0.04] p-5"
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
                          <div className="text-right">
                            <span className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold ${statusBadge(row.status)}`}>
                              {titleCase(row.status)}
                            </span>
                            <p className={`mt-3 text-sm font-medium ${row.is_available ? 'text-fg-emerald' : 'text-fg-slate-muted'}`}>
                              {row.is_available ? t('common.available') : t('common.unavailable')}
                            </p>
                          </div>
                        </div>
                        <div className="mt-4 flex flex-wrap gap-4 text-sm text-fg-slate-muted">
                          <span>{t('supportAgentPortal.role', { defaultValue: 'Role:' })} {titleCase(row.role)}</span>
                          <span>{t('supportAgentPortal.hired', { defaultValue: 'Hired:' })} {formatDate(row.hire_date) || '-'}</span>
                          <span>{t('supportAgentPortal.maxChats', { defaultValue: 'Max chats:' })} {row.max_concurrent_chats ?? '-'}</span>
                        </div>
                        {row.status === 'active' && (
                          <Link
                            to={row.business_id ? `/support/agent/workspace?business=${row.business_id}` : '/support/agent/workspace'}
                            className="mt-4 inline-flex items-center gap-2 rounded-full bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover"
                          >
                            <Headphones size={15} />
                            {t('supportAgentPortal.openCustomerQueue', { defaultValue: 'Open customer queue' })}
                          </Link>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-[1.75rem] border border-veil/10 bg-surf-slate-950/45 p-6 shadow-[0_24px_60px_rgba(0,0,0,0.28)]">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-fg-white">{t('supportAgentPortal.myApplications', { defaultValue: 'My applications' })}</p>
                    <p className="mt-1 text-sm text-fg-slate-muted">{t('supportAgentPortal.myApplicationsBody', { defaultValue: 'Track which businesses are reviewing your support profile and where follow-up may be needed.' })}</p>
                  </div>
                    <span className="inline-flex items-center gap-2 rounded-full border border-veil/10 px-3 py-1 text-xs text-fg-slate">
                    <Briefcase size={14} />
                    {applications.length} {t('supportAgentPortal.total', { defaultValue: 'total' })}
                  </span>
                </div>

                {loading ? (
                  <p className="mt-6 text-sm text-fg-slate-muted">{t('supportAgentPortal.loadingApplications', { defaultValue: 'Loading applications…' })}</p>
                ) : applications.length === 0 && !sectionErrors.applications ? (
                  <div className="mt-6 rounded-3xl border border-dashed border-veil/10 bg-white/[0.03] p-6">
                    <p className="text-base font-medium text-fg-white">{t('supportAgentPortal.noApplicationsYet', { defaultValue: 'No applications yet' })}</p>
                    <p className="mt-2 text-sm leading-6 text-fg-slate-muted">{t('supportAgentPortal.noApplicationsYetBody', { defaultValue: 'Once you apply to a business, the status will show up here so you can see who is pending, hired, or asking for a stronger fit.' })}</p>
                  </div>
              ) : (
                <div className="mt-6 space-y-4">
                  {applications.map((item) => (
                      <div key={item.id} className="rounded-3xl border border-veil/10 bg-white/[0.04] p-5">
                        <div className="flex flex-wrap items-start justify-between gap-4">
                          <div>
                            <p className="text-lg font-semibold text-fg-white">{item.business_name}</p>
                            <p className="mt-1 text-sm text-fg-slate-muted">
                              {item.job_title} · {titleCase(item.experience_level)}
                            </p>
                          </div>
                          <span className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold ${statusBadge(item.status)}`}>
                            {titleCase(item.status)}
                          </span>
                        </div>
                        <div className="mt-3 flex flex-wrap gap-4 text-sm text-fg-slate-muted">
                          {item.business_type && <span>{item.business_type}</span>}
                          {formatLocation(item.address_city, item.address_state) && (
                            <span>{formatLocation(item.address_city, item.address_state)}</span>
                          )}
                          <span>{t('supportAgentPortal.appliedOn', { defaultValue: 'Applied' })} {formatDate(item.created_at) || '-'}</span>
                        </div>
                        {item.availability && (
                          <p className="mt-4 text-sm leading-6 text-fg-slate">
                            {t('supportAgentPortal.availability', { defaultValue: 'Availability:' })} {item.availability}
                          </p>
                        )}
                        {item.review_notes && (
                          <div className="mt-4 rounded-2xl border border-veil/10 bg-surf-slate-950/40 p-4 text-sm text-fg-slate">
                            <p className="font-medium text-fg-white">{t('supportAgentPortal.reviewNote', { defaultValue: 'Review note' })}</p>
                            <p className="mt-2 leading-6">{item.review_notes}</p>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            <section className="rounded-[1.75rem] border border-veil/10 bg-surf-slate-950/45 p-6 shadow-[0_24px_60px_rgba(0,0,0,0.28)]">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-fg-white">{t('supportAgentPortal.hiringBoard', { defaultValue: 'Businesses hiring through support signals' })}</p>
                  <p className="mt-1 max-w-2xl text-sm leading-6 text-fg-slate-muted">{t('supportAgentPortal.hiringBoardBody', { defaultValue: 'This board now shows only businesses that explicitly published a support-agent hiring profile. It is no longer inference-based, which means every card here represents a real employer-controlled opening.' })}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {[
                    ['all', t('supportAgentPortal.filterAll', { defaultValue: 'All' })],
                    ['remote', t('supportAgentPortal.filterRemote', { defaultValue: 'Remote-friendly' })],
                    ['verified', t('supportAgentPortal.filterVerified', { defaultValue: 'Verified' })],
                    ['applied', t('supportAgentPortal.filterApplied', { defaultValue: 'My applications' })],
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
                className="sd-theme-dark mt-6"
                items={businessSuggestItems}
                value={search}
                onQueryChange={setSearch}
                onSelect={(item) => setSearch(item.title || '')}
                recentsKey="oxsteed_support_agent_business_search_recents"
                placeholder={t('supportAgentPortal.searchPlaceholder', { defaultValue: 'Search by business name, type, city, or state' })}
                ariaLabel={t('supportAgentPortal.searchPlaceholder', { defaultValue: 'Search by business name, type, city, or state' })}
              />

              {loading ? (
                <p className="mt-6 text-sm text-fg-slate-muted">{t('supportAgentPortal.loadingBusinesses', { defaultValue: 'Loading businesses…' })}</p>
              ) : visibleOpportunities.length === 0 && !sectionErrors.opportunities ? (
                <div className="mt-6 rounded-3xl border border-dashed border-veil/10 bg-white/[0.03] p-6">
                  <p className="text-base font-medium text-fg-white">{t('supportAgentPortal.noBusinessesMatch', { defaultValue: 'No businesses match this view' })}</p>
                  <p className="mt-2 text-sm leading-6 text-fg-slate-muted">{t('supportAgentPortal.noBusinessesMatchBody', { defaultValue: 'Try a broader search or switch filters. This board only shows businesses that explicitly turned on support-agent hiring, so it stays focused on real openings rather than a generic directory.' })}</p>
                </div>
              ) : (
                <div className="mt-6 space-y-4">
                  {visibleOpportunities.map((item) => (
                    <OpportunityCard key={item.business_id} item={item} onApply={openApply} t={t} applyDisabled={Boolean(sectionErrors.applications || sectionErrors.employments)} />
                  ))}
                </div>
              )}
            </section>
          </div>

          {(managedBusinesses.length > 0 || sectionErrors.managedBusinesses) && (
            <section className="mt-10 rounded-[1.75rem] border border-veil/10 bg-surf-slate-950/45 p-6 shadow-[0_24px_60px_rgba(0,0,0,0.28)]">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-fg-white">{t('supportAgentPortal.publishHiring', { defaultValue: 'Publish business hiring profiles' })}</p>
                  <p className="mt-1 max-w-3xl text-sm leading-6 text-fg-slate-muted">{t('supportAgentPortal.publishHiringBody', { defaultValue: 'If you manage a business on OxSteed, this is where you explicitly opt in to support-agent applications. When you turn hiring on here, your business can appear in the public agent board above.' })}</p>
                </div>
                <span className="inline-flex items-center gap-2 rounded-full border border-veil/10 px-3 py-1 text-xs text-fg-slate">
                  <Building2 size={14} />
                  {managedBusinesses.length} {t('supportAgentPortal.manageableBusinesses', { defaultValue: 'manageable businesses' })}
                </span>
              </div>

              <div className="mt-6 grid gap-5 xl:grid-cols-2">
                {managedBusinesses.map((business) => (
                  <article key={business.business_id} className="rounded-3xl border border-veil/10 bg-white/[0.04] p-5">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <h3 className="text-lg font-semibold text-fg-white">{business.business_name}</h3>
                        <p className="mt-1 text-sm text-fg-slate-muted">
                          {[business.business_type, formatLocation(business.address_city, business.address_state)].filter(Boolean).join(' · ') || t('supportAgentPortal.businessWorkspace', { defaultValue: 'Business workspace' })}
                        </p>
                      </div>
                      <label className="inline-flex items-center gap-3 rounded-full border border-veil/10 px-3 py-2 text-sm text-fg-white">
                        <input
                          type="checkbox"
                          checked={business.is_accepting_applications}
                          onChange={(event) => updateManagedBusinessField(business.business_id, 'is_accepting_applications', event.target.checked)}
                        />
                        {t('supportAgentPortal.acceptingApplications', { defaultValue: 'Accepting applications' })}
                      </label>
                    </div>

                    <div className="mt-5 space-y-4">
                      <label className="block">
                        <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.hiringTitle', { defaultValue: 'Hiring title' })}</span>
                        <input
                          value={business.hiring_title}
                          onChange={(event) => updateManagedBusinessField(business.business_id, 'hiring_title', event.target.value)}
                          className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white placeholder:text-fg-slate-muted focus:border-line-orange-400/85 focus:outline-none"
                          placeholder={t('supportAgentPortal.supportAgentPlaceholder', { defaultValue: 'Support Agent' })}
                        />
                      </label>

                      <label className="block">
                        <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.hiringDescription', { defaultValue: 'Hiring description' })}</span>
                        <textarea
                          rows={4}
                          value={business.hiring_description}
                          onChange={(event) => updateManagedBusinessField(business.business_id, 'hiring_description', event.target.value)}
                          className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white placeholder:text-fg-slate-muted focus:border-line-orange-400/85 focus:outline-none"
                          placeholder={t('supportAgentPortal.hiringDescriptionPlaceholder', { defaultValue: 'Describe the support workload, customer tone, and what success looks like.' })}
                        />
                      </label>

                      <div className="grid gap-4 sm:grid-cols-2">
                        <label className="block">
                          <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.desiredLanguages', { defaultValue: 'Desired languages' })}</span>
                          <input
                            value={business.desired_languages}
                            onChange={(event) => updateManagedBusinessField(business.business_id, 'desired_languages', event.target.value)}
                            className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white placeholder:text-fg-slate-muted focus:border-line-orange-400/85 focus:outline-none"
                            placeholder={t('supportAgentPortal.languagesPlaceholder', { defaultValue: 'English, Spanish' })}
                          />
                        </label>
                        <label className="block">
                          <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.shiftCoverageLabel', { defaultValue: 'Shift coverage' })}</span>
                          <input
                            value={business.desired_shift_coverage}
                            onChange={(event) => updateManagedBusinessField(business.business_id, 'desired_shift_coverage', event.target.value)}
                            className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white placeholder:text-fg-slate-muted focus:border-line-orange-400/85 focus:outline-none"
                            placeholder={t('supportAgentPortal.shiftCoveragePlaceholder', { defaultValue: 'Weekdays 8am-6pm EST' })}
                          />
                        </label>
                      </div>

                      <div className="grid gap-4 sm:grid-cols-2">
                        <label className="block">
                          <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.compensationSummary', { defaultValue: 'Compensation summary' })}</span>
                          <input
                            value={business.compensation_summary}
                            onChange={(event) => updateManagedBusinessField(business.business_id, 'compensation_summary', event.target.value)}
                            className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white placeholder:text-fg-slate-muted focus:border-line-orange-400/85 focus:outline-none"
                            placeholder={t('supportAgentPortal.compensationPlaceholder', { defaultValue: '$20/hr + bonus, contract, per shift' })}
                          />
                        </label>
                        <label className="block">
                          <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.responseExpectation', { defaultValue: 'Response expectation' })}</span>
                          <input
                            value={business.response_time_expectation}
                            onChange={(event) => updateManagedBusinessField(business.business_id, 'response_time_expectation', event.target.value)}
                            className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white placeholder:text-fg-slate-muted focus:border-line-orange-400/85 focus:outline-none"
                            placeholder={t('supportAgentPortal.responseExpectationPlaceholder', { defaultValue: 'Reply to customers within 5 minutes' })}
                          />
                        </label>
                      </div>

                      <label className="inline-flex items-center gap-3 rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white">
                        <input
                          type="checkbox"
                          checked={business.remote_allowed}
                          onChange={(event) => updateManagedBusinessField(business.business_id, 'remote_allowed', event.target.checked)}
                        />
                        {t('supportAgentPortal.remoteFriendlyRole', { defaultValue: 'Remote-friendly role' })}
                      </label>
                    </div>

                    <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-veil/10 pt-4">
                      <p className="text-xs text-fg-slate-muted">
                        {business.updated_at ? `${t('supportAgentPortal.lastUpdated', { defaultValue: 'Last updated' })} ${formatDate(business.updated_at)}` : t('supportAgentPortal.noHiringProfile', { defaultValue: 'No hiring profile saved yet.' })}
                      </p>
                      <button
                        type="button"
                        onClick={() => saveHiringProfile(business)}
                        disabled={savingBusinessId === business.business_id || sectionErrors.managedBusinesses}
                        className="inline-flex items-center gap-2 rounded-full bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover disabled:cursor-not-allowed disabled:bg-surf-slate-700 disabled:text-fg-slate-muted"
                      >
                        <SendHorizonal size={15} />
                        {savingBusinessId === business.business_id ? t('supportAgentPortal.savingProfile', { defaultValue: 'Saving…' }) : t('supportAgentPortal.saveHiringProfile', { defaultValue: 'Save hiring profile' })}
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-surf-slate-950/80 p-4 backdrop-blur">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-[2rem] border border-veil/10 bg-surf-hex-07111e p-6 shadow-[0_30px_90px_rgba(0,0,0,0.45)]">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.22em] text-fg-orange-strong">{t('supportAgentPortal.applyToBusiness', { defaultValue: 'Apply to business' })}</p>
                <h2 className="mt-3 text-2xl font-semibold text-fg-white">{applyTarget.business_name}</h2>
                <p className="mt-2 text-sm leading-6 text-fg-slate">
                  {t('supportAgentPortal.applyBody', { defaultValue: 'Submit a focused support-agent application. This should explain what kinds of queues, customers, and communication workflows you can confidently handle.' })}
                </p>
              </div>
              <button
                type="button"
                onClick={closeApply}
                className="rounded-full border border-veil/10 px-3 py-1.5 text-sm text-fg-slate hover:border-line-orange-400/75 hover:text-fg-white"
              >
                {t('supportAgentPortal.close', { defaultValue: 'Close' })}
              </button>
            </div>

            <form className="mt-6 space-y-4" onSubmit={submitApplication}>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.jobTitle', { defaultValue: 'Job title' })}</span>
                  <input
                    required
                    value={form.jobTitle}
                    onChange={(event) => setForm((current) => ({ ...current, jobTitle: event.target.value }))}
                    className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white placeholder:text-fg-slate-muted focus:border-line-orange-400/85 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.experienceLevel', { defaultValue: 'Experience level' })}</span>
                  <select
                    value={form.experienceLevel}
                    onChange={(event) => setForm((current) => ({ ...current, experienceLevel: event.target.value }))}
                    className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white focus:border-line-orange-400/85 focus:outline-none"
                  >
                    <option value="entry">{t('supportAgentPortal.entry', { defaultValue: 'Entry' })}</option>
                    <option value="intermediate">{t('supportAgentPortal.intermediate', { defaultValue: 'Intermediate' })}</option>
                    <option value="expert">{t('supportAgentPortal.expert', { defaultValue: 'Expert' })}</option>
                  </select>
                </label>
              </div>

              <label className="block">
                <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.languages', { defaultValue: 'Languages' })}</span>
                <input
                  value={form.languages}
                  onChange={(event) => setForm((current) => ({ ...current, languages: event.target.value }))}
                  placeholder={t('supportAgentPortal.languagesExample', { defaultValue: 'English, Spanish, Haitian Creole' })}
                  className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white placeholder:text-fg-slate-muted focus:border-line-orange-400/85 focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.availabilityLabel', { defaultValue: 'Availability' })}</span>
                <input
                  value={form.availability}
                  onChange={(event) => setForm((current) => ({ ...current, availability: event.target.value }))}
                  placeholder={t('supportAgentPortal.availabilityPlaceholder', { defaultValue: 'Weekdays 8am-6pm EST, part-time evenings, weekends' })}
                  className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white placeholder:text-fg-slate-muted focus:border-line-orange-400/85 focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.resumeUrl', { defaultValue: 'Resume URL' })}</span>
                <input
                  type="url"
                  value={form.resumeUrl}
                  onChange={(event) => setForm((current) => ({ ...current, resumeUrl: event.target.value }))}
                  placeholder="https://..."
                  className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white placeholder:text-fg-slate-muted focus:border-line-orange-400/85 focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-2 block text-sm font-medium text-fg-white">{t('supportAgentPortal.coverLetter', { defaultValue: 'Cover letter' })}</span>
                <textarea
                  rows={7}
                  value={form.coverLetter}
                  onChange={(event) => setForm((current) => ({ ...current, coverLetter: event.target.value }))}
                  placeholder="Describe your support experience, how you handle customer tone, triage, follow-up, and what kinds of businesses you work best with."
                  className="w-full rounded-2xl border border-veil/10 bg-white/[0.04] px-4 py-3 text-sm text-fg-white placeholder:text-fg-slate-muted focus:border-line-orange-400/85 focus:outline-none"
                />
              </label>

              <div className="rounded-2xl border border-veil/10 bg-white/[0.04] p-4 text-sm text-fg-slate">
                <p className="font-medium text-fg-white">{t('supportAgentPortal.recommendedProcess', { defaultValue: 'Recommended process' })}</p>
                <p className="mt-2 leading-6">
                  {t('supportAgentPortal.recommendedProcessBody', { defaultValue: 'Businesses should review for queue-handling fit, communication quality, language coverage, and schedule overlap. Once approved, the agent should move straight into the active support roster and see the role in this portal.' })}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={closeApply}
                  className="rounded-full border border-veil/10 px-5 py-2.5 text-sm font-semibold text-fg-slate hover:border-line-orange-400/75 hover:text-fg-white"
                >
                  {t('supportAgentPortal.cancel', { defaultValue: 'Cancel' })}
                </button>
                <button
                  type="submit"
                  disabled={submittingApplication || !form.jobTitle.trim() || sectionErrors.applications || sectionErrors.employments}
                  className="inline-flex items-center gap-2 rounded-full bg-solid-orange px-5 py-2.5 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover disabled:cursor-not-allowed disabled:bg-surf-slate-700 disabled:text-fg-slate-muted"
                >
                  <SendHorizonal size={15} />
                  {submittingApplication ? t('supportAgentPortal.sending', { defaultValue: 'Sending…' }) : t('supportAgentPortal.submitApplication', { defaultValue: 'Submit application' })}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </PageShell>
  );
}
