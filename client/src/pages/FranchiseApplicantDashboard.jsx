import { AccountDashboardIntro } from '../components/AccountDashboardIntro';
import { useEffect, useMemo, useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  Briefcase,
  CheckCircle2,
  Clock3,
  Compass,
  FileText,
  Flag,
  MapPin,
  Rocket,
  ShieldCheck,
} from 'lucide-react';
import { FranchiseSession, useFranchiseApi, franchiseList, franchiseMoney, franchiseDate,franchiseInteger } from './FranchiseExperience';
import TenantIdentity, { PoweredByOxSteed } from '../components/TenantIdentity';
import FranchiseApplicationDetail from './FranchiseApplicationDetail';
import DashboardQuickLinks, { DASHBOARD_QUICK_LINKS } from '../components/DashboardQuickLinks';
import { ALL_COUNTRIES } from '../lib/countries';
import { useAuth } from '../hooks/useAuth';
import useAccessProjection from '../hooks/useAccessProjection';

const READINESS_LABELS = {
  not_started: 'notStarted',
  scheduled: 'scheduled',
  in_progress: 'inProgress',
  completed: 'completed',
  draft: 'draft',
  sent: 'sent',
  signed: 'signed',
  waived: 'waived',
  not_ready: 'notReady',
  planning: 'planning',
  ready: 'ready',
  launched: 'launched',
};

const STATUS_LABELS = (t) => ({
  inquiry: t('dashboards.franchise.statusInquiry'),
  screening: t('dashboards.franchise.statusScreening'),
  application_review: t('dashboards.franchise.statusApplicationReview'),
  diligence: t('dashboards.franchise.statusDiligence'),
  agreement_pending: t('dashboards.franchise.statusAgreementPending'),
  approved: t('dashboards.franchise.statusApproved'),
  rejected: t('dashboards.franchise.statusRejected'),
  archived: t('dashboards.franchise.statusArchived'),
  launched: t('dashboards.franchise.statusLaunched'),
});

const formatDate = value => franchiseDate(value);
const formatMoney = (value,currency) => franchiseMoney(value,currency,undefined,{fixedHundredths:true});

function ProgressRing({ pct, label }) {
  const radius = 42;
  const stroke = 7;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (Math.max(0, Math.min(100, pct ?? 0)) / 100) * circumference;

  return (
    <div className="relative" style={{ width: 112, height: 112 }}>
      <svg width="112" height="112" viewBox="0 0 112 112">
        <circle cx="56" cy="56" r={radius} stroke="rgba(148,163,184,0.18)" strokeWidth={stroke} fill="none" />
        <circle
          cx="56"
          cy="56"
          r={radius}
          stroke="#f97316"
          strokeWidth={stroke}
          fill="none"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          transform="rotate(-90 56 56)"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <div className="text-2xl font-bold">{pct == null ? '—' : `${Math.round(pct)}%`}</div>
        <div className="text-[11px] uppercase tracking-[0.2em]" style={{ color: 'var(--color-text-muted)' }}>
          {label}
        </div>
      </div>
    </div>
  );
}

function MiniMetric({ icon: Icon, label, value }) {
  return (
    <div className="rounded-2xl border p-4" style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface-translucent)' }}>
      <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.18em]" style={{ color: 'var(--color-text-muted)' }}>
        <Icon size={15} className="fr-metric-icon" />
        {label}
      </div>
      <div className="text-base font-semibold mt-2">{value ?? '—'}</div>
    </div>
  );
}

export default function FranchiseApplicantDashboard() {
  return <FranchiseSession Component={FranchiseApplicantContent}/>;
}
function FranchiseApplicantContent() {
  const { user } = useAuth();
  const api=useFranchiseApi(user?.id??null,!!user);
  const accessProjection = useAccessProjection(user);
  const { t } = useTranslation();
  const copy = (key, options) => t(`dashboards.franchise.${key}`, options);
  const [applications, setApplications] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError,setLoadError]=useState(false);
  const [applicationPage,setApplicationPage]=useState(null);
  const [loadingMore,setLoadingMore]=useState(false);
  const [loadMoreError,setLoadMoreError]=useState(false);
  const paginationLock=useRef(false);const listGeneration=useRef(0);
  const [handoffError,setHandoffError]=useState('');
  const [handoffReadError,setHandoffReadError]=useState(false);
  const [handoffLoaded,setHandoffLoaded]=useState(false);
  const [handoffBusy,setHandoffBusy]=useState(false);
  const [reload,setReload]=useState(0);
  // Group 12 Slice 3i (644, D-344): handoffs naming the viewer — the
  // incoming operator's pre-approval view of the handoff record, and
  // the outgoing operator's record after the move. Handoff rows only,
  // never territory records.
  const [myHandoffs, setMyHandoffs] = useState([]);

  useEffect(() => {
    let cancelled = false;++listGeneration.current;setApplicationPage(null);setLoadMoreError(false);
    setLoaded(false);setLoadError(false);setApplications([]);setHandoffLoaded(false);setHandoffReadError(false);setMyHandoffs([]);
    api.get('/franchise/my-applications')
      .then((response) => {
        if (cancelled) return;
        setApplications(franchiseList(response.data?.applications));
        setApplicationPage(response.data);
        setLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        setApplications([]);setLoadError(true);
        setLoaded(true);
      });
    api.get('/franchise/my-handoffs')
      .then((response) => {
        if (cancelled) return;
        setMyHandoffs(franchiseList(response.data?.handoffs));setHandoffLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        setMyHandoffs([]);setHandoffReadError(true);setHandoffLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [api,reload]);

  async function loadMoreApplications(){
    if(paginationLock.current||applicationPage?.has_more!==true||!api.active())return;
    const {offset,limit}=applicationPage;
    if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>200)return;
    const generation=listGeneration.current;paginationLock.current=true;setLoadingMore(true);setLoadMoreError(false);
    try {
      const response=await api.get('/franchise/my-applications?'+new URLSearchParams({limit:String(limit),offset:String(offset+limit)}));
      if(generation!==listGeneration.current)return;
      const rows=franchiseList(response.data?.applications);
      if(response.data?.offset!==offset+limit)throw new Error('Application page mismatch');
      setApplications(prev=>[...prev,...rows.filter(row=>!prev.some(old=>String(old.id)===String(row.id)))]);
      setApplicationPage(response.data);
    }catch{if(generation===listGeneration.current)setLoadMoreError(true);}
    finally{paginationLock.current=false;if(api.active())setLoadingMore(false);}
  }

  const sortedApplications = useMemo(
    () => [...applications].sort((a, b) => new Date(b.submitted_at || b.updated_at || 0) - new Date(a.submitted_at || a.updated_at || 0)),
    [applications]
  );

  // G12-A9 (D-654): the detail below used to show only the newest
  // application, and the all-applications rows were inert. Each row now
  // selects its application, so an applicant with two territories can
  // view either one's interviews, documents, and offer.
  const [selectedApplicationId, setSelectedApplicationId] = useState(null);
  const primary = sortedApplications.find((a) => String(a.id) === String(selectedApplicationId))
    || sortedApplications[0] || null;
  const labels = STATUS_LABELS(t);
  const projectedAccess = accessProjection?.access || accessProjection;
  const projectionControlsTerritory = Boolean(accessProjection?.flags?.accessProjection);
  const hasFranchiseAccess = projectedAccess?.personal?.includes('franchise.operate');
  const showTerritoryOps = Boolean(hasFranchiseAccess || accessProjection?.status === 'rollback' || (accessProjection?.status === 'ready' && accessProjection?.flags?.accessProjection === false));
  const franchiseQuickLinks = useMemo(
    () => DASHBOARD_QUICK_LINKS.franchise.filter((item) => item.to !== '/franchise/territory' || showTerritoryOps),
    [showTerritoryOps]
  );

  const retry=()=>setReload(value=>value+1);
  const handoffPanel = <>
    {!handoffLoaded && <p role="status" className="fr-loading">{copy('sharedLoading')}</p>}
    {handoffReadError && <div role="alert" className="fr-detail-error">{copy('sharedLoadFailed')} <button type="button" className="fr-secondary" onClick={retry} data-track="ui.6f6d4e68c6.3">{copy('sharedRetry')}</button></div>}
    {handoffError && <div role="alert" className="fr-detail-error">{handoffError==='identity'?<>{t('franchiseIntakePage.messages.identityBlocked')} <Link to="/verify-identity" className="fr-secondary">{t('franchiseIntakePage.messages.verifyIdentity')}</Link></>:handoffError}</div>}
    {myHandoffs.length > 0 && (
          <section className="rounded-xl border overflow-hidden border-[var(--color-border)] bg-[var(--color-card-bg)]">
            <header className="px-6 py-4 border-b border-[var(--color-border)]">
              <h2 className="text-lg font-semibold">{copy('handoffTitle')}</h2>
              <p className="text-sm text-[var(--color-text-muted)]">{copy('handoffSubtitle')}</p>
            </header>
            <div className="divide-y divide-[rgba(148,163,184,0.12)]">
              {myHandoffs.map((handoff) => (
                <div key={handoff.id} className="px-6 py-4 flex items-center justify-between gap-4 flex-wrap">
                  <div>
                    <div className="font-semibold">
                      {copy('handoffFromTo', { from: handoff.outgoing_operator_name || '—', to: handoff.incoming_operator_name || '—' })}
                    </div>
                    <div className="text-sm text-[var(--color-text-muted)]">
                      {[handoff.territory_city, handoff.territory_region, handoff.territory_country].filter(Boolean).join(', ')}
                      {handoff.reason ? ` · ${handoff.reason}` : ''}
                    </div>
                  </div>
                  <span className="text-sm font-semibold">{copy(`handoffStatus_${handoff.status}`)}</span>
                  {handoff.status === 'pending' && String(handoff.incoming_operator_id) === String(user?.id) && (
                    handoff.incoming_accepted_at ? (
                      <span className="text-sm text-[var(--color-text-muted)]">{copy('handoffAccepted')}</span>
                    ) : (
                      <button
                        type="button"
                        className="fr-primary" disabled={handoffBusy}
                        onClick={async () => {
                          if(handoffBusy||!api.active())return;
                          setHandoffBusy(true);setHandoffError('');
                          try {
                            const result=await api.post(`/franchise/my-applications/${handoff.application_id}/handoffs/${handoff.id}/accept`);
                            const next=result.data?.handoff;
                            if(String(next?.id)!==String(handoff.id)||!next.incoming_accepted_at)throw new Error('Handoff response not confirmed');
                            setMyHandoffs(prev=>prev.map(row=>String(row.id)===String(handoff.id)?{...row,...next}:row));
                          }catch(err){if(api.active())setHandoffError(err?.response?.data?.code==='identity_not_verified'?'identity':err?.response?.data?.error||copy('handoffAcceptFailed'));}
                          finally{if(api.active())setHandoffBusy(false);}
                        }} data-track="ui.6f6d4e68c6.2" data-track-private
                      >
                        {copy('handoffAccept')}
                      </button>
                    )
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
  </>;

  if (!loaded) {
    return (
      <div className="franchise-experience fr-applicant-workspace min-h-screen flex flex-col" style={{ background: 'var(--color-bg)' }}>
        <main role="status" aria-label={copy('sharedLoading')} className="flex-1 flex items-center justify-center">
          <div className="w-8 h-8 border-2 border-line-orange-500/55 border-t-orange-500 rounded-full animate-spin" />
        </main>
        <PoweredByOxSteed />
      </div>
    );
  }

  if (loadError) return <div className="franchise-experience min-h-screen"><main className="max-w-5xl mx-auto px-4 py-8 space-y-4"><div className="fr-detail-error" role="alert">{copy('sharedLoadFailed')} <button type="button" className="fr-secondary" onClick={retry} data-track="ui.6f6d4e68c6.4">{copy('sharedRetry')}</button></div>{handoffPanel}</main><PoweredByOxSteed/></div>;

  if (!primary) {
    return (
      <div className="franchise-experience fr-applicant-workspace min-h-screen flex flex-col" style={{ background: 'var(--color-bg)', color: 'var(--color-text)' }}>
        <main className="flex-1 max-w-4xl w-full mx-auto px-4 py-16">
          <AccountDashboardIntro />
          <section className="rounded-xl border p-8 text-center" style={{ borderColor: 'var(--color-border)', background: 'var(--color-card-bg)' }}>
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-semibold" style={{ background: 'var(--color-primary-bg)', color: 'var(--color-primary)' }}>
              <Flag size={15} />
              {copy('modeLabel')}
            </div>
            <TenantIdentity
              workspaceLabel={t('dashboards.franchise.heroTitle')}
              size="lg"
              className="mt-5 justify-center"
            >
              <p className="text-base mt-3 max-w-2xl mx-auto" style={{ color: 'var(--color-text-muted, #94a3b8)', lineHeight: 1.75 }}>
                {t('dashboards.franchise.heroSubtitle')}
              </p>
            </TenantIdentity>
            <div className="flex justify-center gap-3 flex-wrap mt-8">
              <Link to="/franchise/apply" className="fr-primary">
                {t('dashboards.franchise.startApp')} <ArrowRight size={16} />
              </Link>
              <Link to="/consulting" className="inline-flex items-center gap-2 px-5 py-3 rounded-lg border text-sm font-semibold transition hover:bg-veil/5" style={{ borderColor: 'var(--color-border)' }}>
                {t('dashboards.franchise.bookCall')}
              </Link>
            </div>
          </section>
          <div className="mt-4 space-y-3">{handoffPanel}</div>
        </main>
        <PoweredByOxSteed />
      </div>
    );
  }

  const totalSteps=franchiseInteger(primary.checklist_total),completedSteps=franchiseInteger(primary.checklist_completed);
  const progress=totalSteps!==null&&completedSteps!==null&&totalSteps>0n&&completedSteps>=0n&&completedSteps<=totalSteps?Number((completedSteps*100n+totalSteps/2n)/totalSteps):null;
  const checklistValue = primary.checklist_total != null && primary.checklist_completed != null ? `${primary.checklist_completed}/${primary.checklist_total}` : '—';
  const territory = [primary.desired_city, primary.desired_region, primary.desired_country ? ALL_COUNTRIES[primary.desired_country] || primary.desired_country : null]
    .filter(Boolean)
    .join(', ');

  return (
    <div className="franchise-experience fr-applicant-workspace min-h-screen flex flex-col" >
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-8 flex flex-col gap-6">
          <AccountDashboardIntro />
        <section className="fr-masthead rounded-xl border p-6 lg:p-8" style={{ borderColor: 'var(--color-border)', background: 'var(--color-card-bg)' }}>
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="max-w-3xl">
              <div className="fr-chip">
                <ShieldCheck size={14} />
                {copy('applicantLabel')}
              </div>
              <TenantIdentity
                name={primary.desired_brand_name || primary.current_company_name}
                workspaceLabel={t('tenantIdentity.franchise')}
                size="lg"
                className="mt-4"
              >
                <p className="text-sm mt-2 max-w-2xl" style={{ color: 'var(--color-text-muted, #94a3b8)', lineHeight: 1.7 }}>
                  {t('dashboards.franchise.subtitle')}
                </p>
              </TenantIdentity>
              <div className="flex flex-wrap gap-3 mt-6">
                {/* Group 12 Slice 3b (606, D-307): the territory ops link
                    stays hidden while the assignment offer is unanswered or
                    declined — the operator surface unlocks only after accept. */}
                {(primary.status === 'launched' || primary.status === 'approved') && showTerritoryOps && !['offered', 'declined'].includes(primary.acceptance_status) && (
                  <Link to="/franchise/territory" className="fr-primary">
                    {copy('territoryOps')} <ArrowRight size={15} />
                  </Link>
                )}
                <Link to="/franchise/apply" className="fr-secondary">
                  {copy('submitAnotherTerritory')} <ArrowRight size={15} />
                </Link>
                <Link to="/support/escalation" className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border text-sm font-semibold transition hover:bg-veil/5" style={{ borderColor: 'var(--color-border)' }}>
                  {copy('contactSupport')}
                </Link>
              </div>
            </div>
            <ProgressRing pct={progress} label={copy('checklist')} />
          </div>
        </section>

        <section className="fr-applicant-summary-grid">
          <article className="rounded-xl border p-6" style={{ borderColor: 'var(--color-border)', background: 'var(--color-card-bg)' }}>
            <div className="fr-applicant-eyebrow">
              {copy('currentApplication')}
            </div>
            <div className="text-sm mt-2" style={{ color: 'var(--color-text-muted, #94a3b8)' }}>
              {labels[primary.status] || primary.status} · {copy('submitted')} {formatDate(primary.submitted_at)}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 mt-6">
              <MiniMetric icon={MapPin} label={copy('territory')} value={territory} />
              <MiniMetric icon={CheckCircle2} label={copy('checklist')} value={checklistValue} />
              <MiniMetric icon={FileText} label={copy('agreement')} value={primary.agreement_status ? copy(`readiness.${READINESS_LABELS[primary.agreement_status]}`, { defaultValue: primary.agreement_status }) : '—'} />
              <MiniMetric icon={Rocket} label={copy('launchReadiness')} value={primary.launch_readiness_status ? copy(`readiness.${READINESS_LABELS[primary.launch_readiness_status]}`, { defaultValue: primary.launch_readiness_status }) : '—'} />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-6">
              <div className="rounded-2xl border p-4" style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface-translucent)' }}>
                <div className="text-sm font-semibold flex items-center gap-2">
                  <Briefcase size={15} className="text-fg-orange-muted" />
                  {copy('capitalProfile')}
                </div>
                <div className="mt-3 text-sm" style={{ color: 'var(--color-text-muted)' }}>
                  {copy('availableCapital')}: <strong style={{ color: 'var(--color-text)' }}>{formatMoney(primary.available_capital_cents, primary.capital_currency)}</strong>
                </div>
                <div className="mt-2 text-sm" style={{ color: 'var(--color-text-muted)' }}>
                  {copy('liquidCapital')}: <strong style={{ color: 'var(--color-text)' }}>{formatMoney(primary.liquid_capital_cents, primary.capital_currency)}</strong>
                </div>
                <div className="mt-2 text-sm" style={{ color: 'var(--color-text-muted)' }}>
                  {copy('storeGoal')}: <strong style={{ color: 'var(--color-text)' }}>{primary.preferred_store_count ?? '—'}</strong>
                </div>
              </div>

              <div className="rounded-2xl border p-4" style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface-translucent)' }}>
                <div className="text-sm font-semibold flex items-center gap-2">
                  <Compass size={15} className="text-fg-orange-muted" />
                  {copy('nextMilestone')}
                </div>
                <p className="mt-3 text-sm" style={{ color: 'var(--color-text-muted)', lineHeight: 1.7 }}>
                  {primary.status && copy(`milestones.${primary.status}`)}
                </p>
              </div>
            </div>
          </article>

          <aside className="rounded-xl border p-6" style={{ borderColor: 'var(--color-border)', background: 'var(--color-card-bg)' }}>
            <div className="text-sm font-semibold flex items-center gap-2">
              <Clock3 size={15} className="text-fg-orange-muted" />
              {copy('timeline')}
            </div>
            <div className="mt-4 grid gap-3">
              {[
                [copy('submittedLabel'), formatDate(primary.submitted_at)],
                [copy('lastUpdated'), formatDate(primary.updated_at)],
                [copy('launchTarget'), primary.timeline_window || copy('notSpecified')],
                [copy('training'), primary.training_status ? copy(`readiness.${READINESS_LABELS[primary.training_status]}`, { defaultValue: primary.training_status }) : copy('pending')],
              ].map(([label, value]) => (
                <div key={label} className="rounded-2xl border p-3" style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface-translucent)' }}>
                  <div className="text-[11px] uppercase tracking-[0.18em]" style={{ color: 'var(--color-text-muted)' }}>{label}</div>
                  <div className="text-sm font-semibold mt-1">{value}</div>
                </div>
              ))}
            </div>
          </aside>
        </section>

        {(sortedApplications.length > 1 || applicationPage?.has_more===true) && (
          <section className="rounded-xl border overflow-hidden" style={{ borderColor: 'var(--color-border)', background: 'var(--color-card-bg)' }}>
            <header className="px-6 py-4 border-b" style={{ borderColor: 'var(--color-border)' }}>
              <h2 className="text-lg font-semibold">{copy('allApplications')}</h2>
            </header>
            <div className="divide-y" style={{ borderColor: 'rgba(148,163,184,0.12)' }}>
              {sortedApplications.map((application) => (
                <button
                  key={application.id}
                  type="button"
                  onClick={() => setSelectedApplicationId(application.id)}
                  aria-current={application.id === primary.id}
                  className="w-full px-4 py-3 flex items-center justify-between gap-4 flex-wrap text-start hover:bg-[rgba(148,163,184,0.06)]"
                  style={application.id === primary.id ? { background: 'var(--color-surface-translucent)' } : undefined} data-track="ui.6f6d4e68c6.1"
                >
                  <div>
                    <div className="font-semibold">
                      {application.desired_brand_name || application.current_company_name || copy('applicationNumber', { id: application.id })}
                    </div>
                    <div className="text-sm mt-1" style={{ color: 'var(--color-text-muted)' }}>
                      {(labels[application.status] || application.status)} · {formatDate(application.submitted_at)}
                    </div>
                  </div>
                  <div className="text-sm" style={{ color: 'var(--color-text-muted)' }}>
                    {application.desired_country ? ALL_COUNTRIES[application.desired_country] || application.desired_country : '—'}
                  </div>
                </button>
              ))}
            </div>
            {applicationPage?.has_more===true&&<div className="fr-actions p-4"><button className="fr-secondary" type="button" disabled={loadingMore} onClick={loadMoreApplications} data-track="ui.6f6d4e68c6.5">{loadingMore?copy('sharedLoading'):t('common.loadMore')}</button>{loadMoreError&&<p role="alert" className="fr-detail-error">{copy('sharedLoadFailed')}</p>}</div>}
          </section>
        )}

        <FranchiseApplicationDetail key={primary.id} applicationId={primary.id} />

        {/* Group 12 Slice 3i (644, D-344): handoffs naming the viewer —
            the incoming operator sees the handoff record here before
            approval, never the territory itself. */}
        {handoffPanel}


      </main>

      <div className="mx-auto w-full max-w-6xl px-4 pb-6 sm:px-6 lg:px-8">
        <DashboardQuickLinks items={franchiseQuickLinks} />
      </div>
      <PoweredByOxSteed />
    </div>
  );
}
