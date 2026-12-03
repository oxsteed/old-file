import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  BarChart3,
  Building2,
  CalendarRange,
  ClipboardList,
  MessageSquare,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useBusinessOperations } from '../hooks/useBusinessOperations';
import { getMyBusinesses, getMyMembership } from '../api/vortex';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import DashboardQuickLinks, { DASHBOARD_QUICK_LINKS } from '../components/DashboardQuickLinks';

const ROLE_CONFIG = {
  business_manager: {
    membershipRole: 'manager',
    translationKey: 'businessRoleDashboard.businessManager',
    badge: 'Business manager',
    title: 'Manager workspace',
    subtitle: 'Run day-to-day operations across the businesses where you manage scheduling, staffing, and service health.',
    primaryCta: 'Open operations workspace',
    primaryTab: 'overview',
    accent: '#f97316',
    accentLight: '#c2410c',
    icon: ShieldCheck,
    checklistTitle: 'Manager priorities',
    checklist: [
      'Review open jobs and scheduling pressure.',
      'Check unread conversations that need a team response.',
      'Open the workspace to coordinate calendar, staffing, and operations tabs.',
    ],
  },
  business_representative: {
    membershipRole: 'representative',
    translationKey: 'businessRoleDashboard.businessRepresentative',
    badge: 'Business representative',
    title: 'Representative workspace',
    subtitle: 'Stay close to customers, leads, and follow-up work for the businesses that assigned you.',
    primaryCta: 'Open communication workspace',
    primaryTab: 'messages',
    accent: '#38bdf8',
    accentLight: '#0369a1',
    icon: MessageSquare,
    checklistTitle: 'Representative priorities',
    checklist: [
      'Check unread customer threads first.',
      'Open the workspace messages and client tabs to keep follow-up moving.',
      'Watch open jobs so handoffs back to the operations team stay tight.',
    ],
  },
  business_employee: {
    membershipRole: 'employee',
    translationKey: 'businessRoleDashboard.businessEmployee',
    badge: 'Business employee',
    title: 'Employee workspace',
    subtitle: 'See the businesses you are assigned to and jump straight into the shared workspace for schedules, tasks, and updates.',
    primaryCta: 'Open assigned workspace',
    primaryTab: 'calendar',
    accent: '#34d399',
    accentLight: '#047857',
    icon: ClipboardList,
    checklistTitle: 'Employee priorities',
    checklist: [
      'Check your assigned workspace and calendar first.',
      'Review messages or updates from the team before starting work.',
      'Use the shared workspace to stay aligned on schedules and next steps.',
    ],
  },
};

// Slice D (item 22): the role card labels the member's actual role from the
// localized role badges, not from the raw membership code. A role with no
// badge here (for example support_agent) falls back to the page's role.
const MEMBERSHIP_ROLE_BADGE_KEYS = {
  manager: 'businessRoleDashboard.businessManager.badge',
  representative: 'businessRoleDashboard.businessRepresentative.badge',
  employee: 'businessRoleDashboard.businessEmployee.badge',
};

function MetricCard({ icon: Icon, label, value, accent }) {
  return (
    <div
      className="rounded-2xl border p-4"
      style={{
        borderColor: 'var(--color-border)',
        background: 'var(--color-card-bg)',
      }}
    >
      <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.18em]" style={{ color: 'var(--color-text-muted)' }}>
        <Icon size={13} style={{ color: accent }} />
        {label}
      </div>
      <div className="text-2xl font-bold mt-2">{value}</div>
    </div>
  );
}

function WorkspaceCard({ business, config, tx, t, viewerId }) {
  const workspaceId = business.business_id || business.id;
  const workspaceBase = `/business/${workspaceId}/workspace`;
  const { data, loading, error, retry } = useBusinessOperations(workspaceId, viewerId, business.role);
  const { isDark } = useTheme();
  // Slice D (LB-9): the dark accents fail contrast on light surfaces, so
  // the badge, pill and CTA text use the light accent when the theme is light.
  const accent = isDark ? config.accent : config.accentLight;
  // G5-40 (252): the member's actual role + effective permissions, from
  // getMyMembership. A failed lookup leaves the static role context in
  // place instead of hiding the card.
  const [membership, setMembership] = useState(null);
  useEffect(() => {
    let cancelled = false;
    getMyMembership(workspaceId)
      .then((res) => { if (!cancelled) setMembership(res || null); })
      .catch(() => { if (!cancelled) setMembership(null); });
    return () => { cancelled = true; };
  }, [workspaceId]);
  const restaurant = data?.businessKind === 'restaurant';
  const primaryTab = restaurant ? (data?.sections.messages.available ? 'messages' : 'team')
    : config.primaryTab === 'calendar' && data?.sections.bookings.available ? 'calendar'
    : config.primaryTab === 'messages' && data?.sections.messages.available ? 'messages' : 'overview';
  const primaryHref = `${workspaceBase}/${primaryTab}`;
  const metrics = [
    ['bookings', 'today', data?.sections.bookings.scope === 'self' ? 'yourTodayBookings' : 'todayBookings'],
    ['messages', 'unanswered', 'unansweredMessages'], ['invoices', 'overdue', 'overdueInvoices'],
  ];

  return (
    <article
      className="rounded-[24px] border overflow-hidden flex flex-col"
        style={{ borderColor: 'var(--color-border)', background: 'var(--color-card-bg)' }}
    >
      <header className="px-5 pt-4 pb-3 flex items-start justify-between gap-4" style={{ borderBottom: '1px solid rgba(148,163,184,0.12)' }}>
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-[0.18em]" style={{ color: accent }}>
            {tx(`${config.translationKey}.badge`)}
          </div>
          <div className="text-lg font-semibold mt-1 truncate">{business.business_name}</div>
        </div>
        <div
          className="w-11 h-11 rounded-2xl flex items-center justify-center flex-shrink-0"
          style={{ background: `${accent}22`, color: accent }}
        >
          <config.icon size={18} />
        </div>
      </header>

      <div className="px-5 py-4" aria-busy={loading}>
        {loading && <p role="status">{tx('businessOperations.loading')}</p>}
        {error && <p role="alert">{tx('businessOperations.loadError')}</p>}
        {data?.partial && <p role="status" className="text-sm mb-3">{tx('businessOperations.partial')}</p>}
        <dl className="grid grid-cols-2 gap-3">
          {metrics.filter(([section]) => data?.sections[section]?.available).map(([section, field, label]) => (
            <div key={section}>
              <dt className="text-xs" style={{ color: 'var(--color-text-muted)' }}>{tx(`businessOperations.${label}`)}</dt>
              <dd className="text-lg font-semibold mt-1">{data.sections[section].status === 'ready'
                ? data.sections[section][field] : tx('businessOperations.unavailable')}</dd>
            </div>
          ))}
        </dl>
        {data?.tasks?.length > 0 && <ul className="mt-4 grid gap-2 text-sm">
          {data.tasks.map(task => <li key={task.type}><Link to={`${workspaceBase}/${task.panel}`} style={{ color: 'var(--color-primary)' }}>
            {tx(`businessOperations.tasks.${task.type}`, undefined, { count: task.count })}
          </Link></li>)}
        </ul>}
        {membership && (
          <div className="mt-4 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface-translucent)] p-3">
            <div className="text-xs font-semibold">{t('businessRoleDashboard.rolePermissionsTitle')}</div>
            <p className="text-sm mt-2 text-[var(--color-text-muted)] leading-[1.65]">
              {t('businessRoleDashboard.roleLabel')} {tx(MEMBERSHIP_ROLE_BADGE_KEYS[membership.role] || `${config.translationKey}.badge`, config.badge)}
            </p>
            <p className="text-sm mt-1 text-[var(--color-text-muted)] leading-[1.65]">
              {t('businessRoleDashboard.permissionsLabel')}: {Array.isArray(membership.permissions) && membership.permissions.length
                ? membership.permissions.map((permission) => tx(`businessPermissionLabels.${permission}`, permission)).join(', ')
                : t('businessRoleDashboard.noPermissions')}
            </p>
          </div>
        )}
        <button type="button" onClick={retry} disabled={loading} className="mt-3 min-h-11 text-sm font-semibold" style={{ color: 'var(--color-primary)' }} data-track="business.role.activity.refresh">
          {tx('businessOperations.refresh')}
        </button>
      </div>

      <footer
        className="px-5 py-3 flex items-center justify-between gap-3 flex-wrap"
        style={{ borderTop: '1px solid var(--color-border)', background: 'var(--color-surface-translucent)' }}
      >
        <Link to={primaryHref} className="inline-flex items-center gap-1.5 text-sm font-semibold hover:opacity-90" style={{ color: accent }}>
          {tx(`${config.translationKey}.primaryCta`, config.primaryCta)} <ArrowRight size={14} />
        </Link>
        <div className="flex items-center gap-3 flex-wrap">
          {!restaurant && <Link to={`${workspaceBase}/overview`} className="text-xs py-3" style={{ color: 'var(--color-primary)' }}>
            {tx('businessRoleDashboard.tabs.overview')}
          </Link>}
          {data?.sections.messages.available && <Link to={`${workspaceBase}/messages`} className="text-xs py-3" style={{ color: 'var(--color-primary)' }}>
            {tx('businessRoleDashboard.tabs.messages')}
          </Link>}
          {data?.sections.bookings.available && <Link to={`${workspaceBase}/calendar`} className="text-xs py-3" style={{ color: 'var(--color-primary)' }}>
            {tx('businessRoleDashboard.tabs.calendar')}
          </Link>}
        </div>
      </footer>
    </article>
  );
}

export default function BusinessRoleDashboardBase({ mode }) {
  const { user } = useAuth();
  return <BusinessRoleDashboardContent key={`${user?.id || ''}:${mode}`} mode={mode} viewerId={user?.id} />;
}

function BusinessRoleDashboardContent({ mode, viewerId }) {
  const { t } = useTranslation();
  const config = ROLE_CONFIG[mode];
  const { isDark } = useTheme();
  // Slice D (LB-9): see WorkspaceCard above.
  const accent = isDark ? config.accent : config.accentLight;
  const tx = (key, fallback, options = {}) => t(key, { defaultValue: fallback, ...options });
  const [businesses, setBusinesses] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoadError(false);
    getMyBusinesses()
      .then((data) => {
        if (cancelled) return;
        const items = Array.isArray(data?.items) ? data.items : [];
        setBusinesses(items.filter((item) => item.status === 'active' && item.role === config.membershipRole));
        setLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadError(true);
        setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [config.membershipRole, viewerId, attempt]);

  if (!loaded) {
    return (
      <div className="min-h-screen flex flex-col" style={{ background: 'var(--color-bg)' }}>
        <Navbar />
        <main className="flex-1 flex items-center justify-center">
          <div className="w-8 h-8 border-2 border-orange-500/20 border-t-orange-500 rounded-full animate-spin" />
        </main>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'radial-gradient(circle at top left, var(--color-primary-bg), transparent 30%), var(--color-bg)', color: 'var(--color-text)' }}>
      <Navbar />
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-8 flex flex-col gap-6">
        <section className="rounded-[30px] border p-6 lg:p-8" style={{ borderColor: 'var(--color-border)', background: 'var(--color-card-bg)' }}>
          <div className="flex items-start justify-between gap-5 flex-wrap">
            <div className="max-w-3xl">
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold uppercase tracking-[0.18em]" style={{ background: `${accent}22`, color: accent }}>
                <config.icon size={14} />
                {tx(`${config.translationKey}.badge`)}
              </div>
              <h1 className="text-4xl font-bold tracking-tight mt-4">{tx(`${config.translationKey}.title`)}</h1>
              <p className="text-sm mt-3" style={{ color: 'var(--color-text-muted, #94a3b8)', lineHeight: 1.75 }}>
                {tx(`${config.translationKey}.subtitle`)}
              </p>
            </div>
            <Link
                  to="/vortex"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full border text-sm font-semibold transition hover:bg-white/5"
              style={{ borderColor: 'var(--color-border)' }}
            >
              <Building2 size={15} />
              {tx('businessRoleDashboard.viewAllWorkspaces')}
              </Link>
            </div>
        </section>

        <MetricCard icon={Building2} label={tx('businessRoleDashboard.metricAssignedWorkspaces')}
          value={loadError ? tx('businessOperations.unavailable') : businesses.length} accent={accent} />

        <section className="grid grid-cols-1 lg:grid-cols-[1.25fr,0.75fr] gap-4">
          <div className="grid gap-4">
            {loadError ? <div role="alert">
              <p>{tx('businessOperations.loadError')}</p>
              <button type="button" onClick={() => setAttempt(n => n + 1)} className="min-h-11" data-track="business.role.workspaces.retry">{tx('businessOperations.refresh')}</button>
            </div> : businesses.length === 0 ? (
              <div className="rounded-[28px] border p-8" style={{ borderColor: 'var(--color-border)', background: 'var(--color-card-bg)' }}>
                <div className="inline-flex items-center justify-center w-16 h-16 rounded-full" style={{ background: `${accent}22`, color: accent }}>
                  <config.icon size={28} />
                </div>
                <h2 className="text-2xl font-semibold mt-5">
                  {tx('businessRoleDashboard.noAssignedWorkspaces')}
                </h2>
                <p className="text-sm mt-3 max-w-2xl" style={{ color: 'var(--color-text-muted)', lineHeight: 1.75 }}>
                  {tx(
                    'businessRoleDashboard.noAssignedWorkspacesDescription',
                    { roleName: tx(`${config.translationKey}.badge`).toLowerCase() }
                  )}
                </p>
                <div className="flex gap-3 flex-wrap mt-6">
                  <Link to="/vortex" className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold transition">
                    {tx('businessRoleDashboard.joinWithCode')} <ArrowRight size={15} />
                  </Link>
                  <Link to="/settings" className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full border text-sm font-semibold transition hover:bg-white/5" style={{ borderColor: 'rgba(148,163,184,0.16)' }}>
                    {tx('businessRoleDashboard.reviewAccountSettings')}
                  </Link>
                </div>
              </div>
            ) : (
              businesses.map((business) => (
                <WorkspaceCard key={business.business_id || business.id} business={business} config={config} tx={tx} t={t} viewerId={viewerId} />
              ))
            )}
          </div>

          <aside className="rounded-[28px] border p-6" style={{ borderColor: 'var(--color-border)', background: 'var(--color-card-bg)' }}>
            <div className="text-sm font-semibold flex items-center gap-2">
              <CalendarRange size={16} style={{ color: accent }} />
              {tx(`${config.translationKey}.checklistTitle`)}
            </div>
            <ol className="mt-4 grid gap-3 text-sm">
              {config.checklist.map((_, index) => (
                <li key={`${config.translationKey}.checklist.${index}`} className="rounded-2xl border p-3 flex items-start gap-3" style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface-translucent)' }}>
                  <div
                    className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0"
                    style={{ background: `${accent}22`, color: accent }}
                  >
                    {index + 1}
                  </div>
                  <span style={{ color: 'var(--color-text-muted)', lineHeight: 1.65 }}>
                    {tx(`${config.translationKey}.checklist.${index}`)}
                  </span>
                </li>
              ))}
            </ol>

            <div className="rounded-2xl border p-4 mt-5" style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface-translucent)' }}>
              <div className="text-sm font-semibold flex items-center gap-2">
                <UserCheck size={15} style={{ color: accent }} />
                {tx('businessRoleDashboard.roleContextTitle')}
              </div>
              <p className="text-sm mt-3" style={{ color: 'var(--color-text-muted)', lineHeight: 1.7 }}>
                {tx(
                  'businessRoleDashboard.roleContextBody',
                  'This dashboard only shows businesses where your membership role is {{role}}. Open any workspace below to continue into the full Business Hub tools for that business.',
                  { role: config.badge.toLowerCase() }
                )}
              </p>
              <Link to="/settings" className="inline-flex items-center gap-2 text-sm font-semibold mt-4 hover:opacity-90" style={{ color: accent }}>
                {tx('businessRoleDashboard.roleContextCta')} <ArrowRight size={14} />
              </Link>
            </div>

            {businesses.length > 0 && (
              <div className="rounded-2xl border p-4 mt-5" style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface-translucent)' }}>
                <div className="text-sm font-semibold flex items-center gap-2">
                  <BarChart3 size={15} style={{ color: accent }} />
                  {tx('businessRoleDashboard.quickJump')}
                </div>
                <div className="grid gap-2 mt-3">
                  {businesses.slice(0, 3).map((business) => (
                    <Link
                      key={business.business_id || business.id}
                      to={`/business/${business.business_id || business.id}/workspace`}
                      className="text-sm hover:opacity-90"
                      style={{ color: accent }}
                    >
                      {business.business_name} →
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </aside>
        </section>

        <DashboardQuickLinks items={DASHBOARD_QUICK_LINKS.businessRole} />
      </main>
      <Footer />
    </div>
  );
}
