import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import { useAuth } from '../context/AuthContext';
import WorkProfileBanner from '../components/careers/WorkProfileBanner';
import {
  getCareerProfile, getCareerTracker, getJobsForYou, listCareerAlerts,
  listMyCareerApplications, listMyCareerInvitations,
} from '../api/careers';
import { Tabs, useLoad } from '../components/careers/ui';
import ApplicationsTab from '../components/careers/worker/ApplicationsTab';
import InvitationsTab from '../components/careers/worker/InvitationsTab';
import ProfileTab from '../components/careers/worker/ProfileTab';
import PrivacyTab from '../components/careers/worker/PrivacyTab';
import GrowthTab from '../components/careers/worker/GrowthTab';
import MyCareersStats from '../components/careers/worker/MyCareersStats';
import ProfileStrength from '../components/careers/worker/ProfileStrength';
import RecommendedRoles from '../components/careers/worker/RecommendedRoles';
import JobSearchPreferences from '../components/careers/worker/JobSearchPreferences';
import QuickResources from '../components/careers/worker/QuickResources';
import SavedJobsTab from '../components/careers/worker/SavedJobsTab';
import AlertsTab from '../components/careers/marketplace/AlertsTab';
import ResumeBuilderTab from '../components/careers/marketplace/ResumeBuilderTab';
import CareerSettingsTab from '../components/careers/marketplace/CareerSettingsTab';
import '../styles/CareerSystem.css';

// Slice E (D-1729): the picture's 7 tabs reconciled against the code's 9.
// Saved Jobs is new; alerts and settings merge into one tab; the tracker
// tab is gone, its functions moved into ApplicationsTab (messages and
// interview proposals, D-1730) and SavedJobsTab (saved and archived,
// D-1733). Privacy stays its own tab, so the final count is 8.
const TABS = ['applications', 'saved', 'invitations', 'jobs', 'profile', 'resume', 'alerts', 'privacy'];

/** "My careers": applications, offers, invitations, profile and privacy. */
export default function MyCareerApplicationsPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = TABS.includes(params.get('tab')) ? params.get('tab') : 'applications';
  const setTab = (next) => setParams((p) => { const n = new URLSearchParams(p); n.set('tab', next); return n; }, { replace: true });
  // The applications load no longer swallows errors: the stat cards must
  // not show a zero they cannot prove when the load fails (D-1732).
  const apps = useLoad(() => listMyCareerApplications(), []);
  const invitations = useLoad(() => listMyCareerInvitations().then((r) => r.invitations || []), []);
  const tracker = useLoad(() => getCareerTracker(), []);
  const alerts = useLoad(() => listCareerAlerts(), []);
  const profile = useLoad(() => getCareerProfile(), []);
  const jobs = useLoad(() => getJobsForYou(), []);
  const businesses = useMemo(() => {
    const seen = new Map();
    for (const a of apps.data || []) if (a.business_id && !seen.has(a.business_id)) seen.set(a.business_id, { id: a.business_id, name: a.employer_name });
    return [...seen.values()];
  }, [apps.data]);
  const pendingOffers = (apps.data || []).reduce((n, a) => n + (a.offers || []).filter((o) => o.status === 'pending').length, 0);
  const pendingInvitations = (invitations.data || []).filter(
    (inv) => ['sent', 'viewed'].includes(inv.status) && new Date(inv.expires_at) > new Date(),
  ).length;
  const badges = {
    applications: pendingOffers || null,
    saved: tracker.data?.saved?.length || null,
    invitations: pendingInvitations || null,
    jobs: jobs.data?.openings?.length || null,
  };

  return (
    <PageShell>
      <PageMeta title={t('careers.my.metaTitle')} description={t('careers.metaDesc')} />
      <div className="ox-careers">
        <p className="ox-careers-kicker">{t('careers.kicker')}</p>
        <h1>{t('careers.my.title')}</h1>
        <p className="ox-careers-lead">{t('careers.my.subtitle')}</p>
        <div className="ox-careers-actions">
          <Link className="ox-careers-btn primary" to="/careers">{t('careers.browseRoles')}</Link>
          {/* Slice E (D-1735): opens the existing resume tab, whose builder
              already carries the from-upload flow; no new upload flow. */}
          <button type="button" className="ox-careers-btn" onClick={() => setTab('resume')} data-track="ui.250c3edd29.1">{t('careers.my.uploadResume')}</button>
        </div>
        {/* D-1740: the verified-profile banner lives only on My Careers, not the landing. */}
        <WorkProfileBanner user={user} />
        {(apps.error || invitations.error || tracker.error || alerts.error || profile.error || jobs.error) ? (
          <div className="ox-careers-empty-state" role="alert">
            <p className="ox-careers-empty">{t('careers.my.partialLoadError')}</p>
            <div className="ox-careers-actions">
              <button type="button" className="ox-careers-btn" onClick={() => { apps.reload(); invitations.reload(); tracker.reload(); alerts.reload(); profile.reload(); jobs.reload(); }} data-track="ui.250c3edd29.2">{t('common.retry')}</button>
            </div>
          </div>
        ) : null}
        <MyCareersStats
          apps={apps.data}
          invitations={invitations.data}
          tracker={tracker.data}
          alerts={alerts.data}
          facts={profile.data?.facts}
        />
        <Tabs
          label={t('careers.my.title')}
          active={tab}
          onChange={setTab}
          tabs={TABS.map((id) => ({ id, label: t(`careers.my.tabs.${id}`), badge: badges[id] || null }))}
        />
        {tab === 'applications' ? (
          <div className="ox-careers-dashboard">
            <div className="ox-careers-dashboard-main">
              <ApplicationsTab onCompleteProfile={() => setTab('profile')} />
              <RecommendedRoles jobs={jobs} placeName={profile.data?.profile?.place_name} onEditProfile={() => setTab('profile')} />
            </div>
            <aside className="ox-careers-dashboard-rail">
              <ProfileStrength profile={profile.data?.profile} facts={profile.data?.facts} onCompleteProfile={() => setTab('profile')} />
              <JobSearchPreferences profile={profile.data?.profile} onEdit={() => setTab('profile')} />
              <QuickResources />
            </aside>
          </div>
        ) : null}
        {tab === 'saved' ? <SavedJobsTab /> : null}
        {tab === 'jobs' ? <GrowthTab onEditProfile={() => setTab('profile')} /> : null}
        {tab === 'invitations' ? <InvitationsTab /> : null}
        {tab === 'profile' ? <ProfileTab previewBusinesses={businesses} /> : null}
        {tab === 'resume' ? <ResumeBuilderTab /> : null}
        {tab === 'alerts' ? (
          <div className="ox-careers-grid">
            <AlertsTab />
            <CareerSettingsTab />
          </div>
        ) : null}
        {tab === 'privacy' ? <PrivacyTab /> : null}
      </div>
    </PageShell>
  );
}
