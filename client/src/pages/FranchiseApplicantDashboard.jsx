import { useEffect, useMemo, useState } from 'react';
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
import api from '../api/axios';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import FranchiseApplicationDetail from './FranchiseApplicationDetail';
import DashboardQuickLinks, { DASHBOARD_QUICK_LINKS } from '../components/DashboardQuickLinks';
import { ALL_COUNTRIES } from '../lib/countries';
import { useAuth } from '../hooks/useAuth';
import useAccessProjection from '../hooks/useAccessProjection';

const STATUS_PROGRESS = {
  inquiry: 12,
  screening: 24,
  application_review: 40,
  diligence: 58,
  agreement_pending: 76,
  approved: 88,
  launched: 100,
  rejected: 0,
  archived: 0,
};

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
  inquiry: t('dashboards.franchise.statusInquiry', { defaultValue: 'Inquiry received' }),
  screening: t('dashboards.franchise.statusScreening', { defaultValue: 'Screening' }),
  application_review: t('dashboards.franchise.statusApplicationReview', { defaultValue: 'Application review' }),
  diligence: t('dashboards.franchise.statusDiligence', { defaultValue: 'Diligence' }),
  agreement_pending: t('dashboards.franchise.statusAgreementPending', { defaultValue: 'Agreement pending' }),
  approved: t('dashboards.franchise.statusApproved', { defaultValue: 'Approved' }),
  rejected: t('dashboards.franchise.statusRejected', { defaultValue: 'Not approved' }),
  archived: t('dashboards.franchise.statusArchived', { defaultValue: 'Archived' }),
  launched: t('dashboards.franchise.statusLaunched', { defaultValue: 'Launched' }),
});

function formatDate(value) {
  if (!value) return '—';
  return new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function formatMoney(cents, currencyCode) {
  if (cents == null || Number.isNaN(Number(cents))) return '—';
  // G12-A9 (D-654): capital is formatted in the program/agreement
  // currency, not hardcoded USD — a EUR/HTG-program applicant used to
  // see their capital mislabeled as dollars.
  const code = /^[A-Za-z]{3}$/.test(String(currencyCode || '')) ? String(currencyCode).toUpperCase() : 'USD';
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: code, maximumFractionDigits: 0 }).format(Number(cents) / 100);
}

function ProgressRing({ pct, label = 'Progress' }) {
  const radius = 42;
  const stroke = 7;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (Math.max(0, Math.min(100, pct)) / 100) * circumference;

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
        <div className="text-2xl font-bold">{Math.round(pct)}%</div>
        <div className="text-[11px] uppercase tracking-[0.2em]" style={{ color: 'var(--color-text-muted)' }}>
          {label}
        </div>
      </div>
    </div>
  );
}

function MiniMetric({ icon: Icon, label, value, accent = '#93c5fd' }) {
  return (
    <div className="rounded-2xl border p-4" style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface-translucent)' }}>
      <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.18em]" style={{ color: 'var(--color-text-muted)' }}>
        <Icon size={13} style={{ color: accent }} />
        {label}
      </div>
      <div className="text-base font-semibold mt-2">{value || '—'}</div>
    </div>
  );
}

export default function FranchiseApplicantDashboard() {
  const { user } = useAuth();
  const accessProjection = useAccessProjection(user);
  const { t } = useTranslation();
  const copy = (key, options) => t(`dashboards.franchise.${key}`, options);
  const [applications, setApplications] = useState([]);
  const [loaded, setLoaded] = useState(false);
  // Group 12 Slice 3i (644, D-344): handoffs naming the viewer — the
  // incoming operator's pre-approval view of the handoff record, and
  // the outgoing operator's record after the move. Handoff rows only,
  // never territory records.
  const [myHandoffs, setMyHandoffs] = useState([]);

  useEffect(() => {
    let cancelled = false;
    api.get('/franchise/my-applications')
      .then((response) => {
        if (cancelled) return;
        setApplications(Array.isArray(response.data?.applications) ? response.data.applications : []);
        setLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        setApplications([]);
        setLoaded(true);
      });
    api.get('/franchise/my-handoffs')
      .then((response) => {
        if (cancelled) return;
        setMyHandoffs(Array.isArray(response.data?.handoffs) ? response.data.handoffs : []);
      })
      .catch(() => {
        if (cancelled) return;
        setMyHandoffs([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const sortedApplications = useMemo(
    () => [...applications].sort((a, b) => new Date(b.submitted_at || b.updated_at || 0) - new Date(a.submitted_at || a.updated_at || 0)),
    [applications]
  );

  // G12-A9 (D-654): the detail below used to show only the newest
  // application, and the all-applications rows were inert. Each row now
  // selects its application, so an applicant with two territories can
  // view either one's interviews, documents, and offer.
  const [selectedApplicationId, setSelectedApplicationId] = useState(null);
  const primary = sortedApplications.find((a) => a.id === selectedApplicationId)
    || sortedApplications[0] || null;
  const labels = STATUS_LABELS(t);
  const projectedAccess = accessProjection?.access || accessProjection;
  const projectionControlsTerritory = Boolean(accessProjection?.flags?.accessProjection);
  const hasFranchiseAccess = projectedAccess?.personal?.includes('franchise.operate');
  const showTerritoryOps = !projectionControlsTerritory || hasFranchiseAccess;
  const franchiseQuickLinks = useMemo(
    () => DASHBOARD_QUICK_LINKS.franchise.filter((item) => item.to !== '/franchise/territory' || showTerritoryOps),
    [showTerritoryOps]
  );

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

  if (!primary) {
    return (
      <div className="min-h-screen flex flex-col" style={{ background: 'var(--color-bg)', color: 'var(--color-text)' }}>
        <Navbar />
        <main className="flex-1 max-w-4xl w-full mx-auto px-4 py-16">
          <section className="rounded-[28px] border p-8 text-center" style={{ borderColor: 'var(--color-border)', background: 'var(--color-card-bg)' }}>
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-semibold" style={{ background: 'var(--color-primary-bg)', color: 'var(--color-primary)' }}>
              <Flag size={15} />
              {copy('modeLabel')}
            </div>
            <h1 className="text-4xl font-bold tracking-tight mt-5">
              {t('dashboards.franchise.heroTitle', { defaultValue: 'Start your OxSteed franchise application' })}
            </h1>
            <p className="text-base mt-4 max-w-2xl mx-auto" style={{ color: 'var(--color-text-muted, #94a3b8)', lineHeight: 1.75 }}>
              {t('dashboards.franchise.heroSubtitle', { defaultValue: 'Apply for franchise expansion with your own territory, capital plan, and launch timeline. This path is separate from the business-launch consulting intake.' })}
            </p>
            <div className="flex justify-center gap-3 flex-wrap mt-8">
              <Link to="/franchise/apply" className="inline-flex items-center gap-2 px-5 py-3 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold transition">
                {t('dashboards.franchise.startApp', { defaultValue: 'Start franchise intake' })} <ArrowRight size={16} />
              </Link>
              <Link to="/consulting" className="inline-flex items-center gap-2 px-5 py-3 rounded-full border text-sm font-semibold transition hover:bg-white/5" style={{ borderColor: 'var(--color-border)' }}>
                {t('dashboards.franchise.bookCall', { defaultValue: 'Book a strategy call' })}
              </Link>
            </div>
          </section>
        </main>
        <Footer />
      </div>
    );
  }

  const progress = STATUS_PROGRESS[primary.status] ?? 0;
  const checklistValue = primary.checklist_total ? `${primary.checklist_completed || 0}/${primary.checklist_total}` : 'Pending';
  const territory = [primary.desired_city, primary.desired_region, primary.desired_country ? ALL_COUNTRIES[primary.desired_country] || primary.desired_country : null]
    .filter(Boolean)
    .join(', ');

  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'radial-gradient(circle at top left, var(--color-primary-bg), transparent 30%), var(--color-bg)', color: 'var(--color-text)' }}>
      <Navbar />
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-8 flex flex-col gap-6">
        <section className="rounded-[30px] border p-6 lg:p-8" style={{ borderColor: 'var(--color-border)', background: 'var(--color-card-bg)' }}>
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="max-w-3xl">
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold uppercase tracking-[0.2em]" style={{ background: 'rgba(59,130,246,0.12)', color: '#93c5fd' }}>
                <ShieldCheck size={14} />
                {copy('applicantLabel')}
              </div>
              <h1 className="text-4xl font-bold tracking-tight mt-4">
                {t('dashboards.franchise.title', { defaultValue: 'Your franchise journey' })}
              </h1>
              <p className="text-sm mt-3 max-w-2xl" style={{ color: 'var(--color-text-muted, #94a3b8)', lineHeight: 1.7 }}>
                {t('dashboards.franchise.subtitle', { defaultValue: 'Track application review, diligence, agreement progress, and launch readiness without mixing in business-launch consulting requests.' })}
              </p>
              <div className="flex flex-wrap gap-3 mt-6">
                {/* Group 12 Slice 3b (606, D-307): the territory ops link
                    stays hidden while the assignment offer is unanswered or
                    declined — the operator surface unlocks only after accept. */}
                {(primary.status === 'launched' || primary.status === 'approved') && showTerritoryOps && !['offered', 'declined'].includes(primary.acceptance_status) && (
                  <Link to="/franchise/territory" className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold transition">
                    {copy('territoryOps')} <ArrowRight size={15} />
                  </Link>
                )}
                <Link to="/franchise/apply" className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold transition">
                  {copy('submitAnotherTerritory')} <ArrowRight size={15} />
                </Link>
                <Link to="/support/escalation" className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full border text-sm font-semibold transition hover:bg-white/5" style={{ borderColor: 'var(--color-border)' }}>
                  {copy('contactSupport')}
                </Link>
              </div>
            </div>
            <ProgressRing pct={progress} label={copy('progress')} />
          </div>
        </section>

        <section className="grid grid-cols-1 lg:grid-cols-[1.3fr,0.7fr] gap-4">
          <article className="rounded-[28px] border p-6" style={{ borderColor: 'var(--color-border)', background: 'var(--color-card-bg)' }}>
            <div className="text-[11px] uppercase tracking-[0.18em]" style={{ color: '#fdba74' }}>
              {copy('currentApplication')}
            </div>
            <div className="text-2xl font-bold mt-2">
              {primary.desired_brand_name || primary.current_company_name || copy('applicationFallback')}
            </div>
            <div className="text-sm mt-2" style={{ color: 'var(--color-text-muted, #94a3b8)' }}>
              {labels[primary.status] || primary.status} · {copy('submitted')} {formatDate(primary.submitted_at)}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 mt-6">
              <MiniMetric icon={MapPin} label={copy('territory')} value={territory} accent="#93c5fd" />
              <MiniMetric icon={CheckCircle2} label={copy('checklist')} value={checklistValue} accent="#34d399" />
              <MiniMetric icon={FileText} label={copy('agreement')} value={primary.agreement_status ? copy(`readiness.${READINESS_LABELS[primary.agreement_status]}`, { defaultValue: primary.agreement_status }) : copy('pending')} accent="#fca5a5" />
              <MiniMetric icon={Rocket} label={copy('launchReadiness')} value={primary.launch_readiness_status ? copy(`readiness.${READINESS_LABELS[primary.launch_readiness_status]}`, { defaultValue: primary.launch_readiness_status }) : copy('pending')} accent="#c4b5fd" />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-6">
              <div className="rounded-2xl border p-4" style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface-translucent)' }}>
                <div className="text-sm font-semibold flex items-center gap-2">
                  <Briefcase size={15} className="text-orange-400" />
                  {copy('capitalProfile')}
                </div>
                <div className="mt-3 text-sm" style={{ color: 'var(--color-text-muted)' }}>
                  {copy('availableCapital')}: <strong style={{ color: 'var(--color-text)' }}>{formatMoney(primary.available_capital_cents, primary.currency)}</strong>
                </div>
                <div className="mt-2 text-sm" style={{ color: 'var(--color-text-muted)' }}>
                  {copy('liquidCapital')}: <strong style={{ color: 'var(--color-text)' }}>{formatMoney(primary.liquid_capital_cents, primary.currency)}</strong>
                </div>
                <div className="mt-2 text-sm" style={{ color: 'var(--color-text-muted)' }}>
                  {copy('storeGoal')}: <strong style={{ color: 'var(--color-text)' }}>{primary.preferred_store_count || 1}</strong>
                </div>
              </div>

              <div className="rounded-2xl border p-4" style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface-translucent)' }}>
                <div className="text-sm font-semibold flex items-center gap-2">
                  <Compass size={15} className="text-orange-400" />
                  {copy('nextMilestone')}
                </div>
                <p className="mt-3 text-sm" style={{ color: 'var(--color-text-muted)', lineHeight: 1.7 }}>
                  {primary.status && copy(`milestones.${primary.status}`)}
                </p>
              </div>
            </div>
          </article>

          <aside className="rounded-[28px] border p-6" style={{ borderColor: 'var(--color-border)', background: 'var(--color-card-bg)' }}>
            <div className="text-sm font-semibold flex items-center gap-2">
              <Clock3 size={15} className="text-orange-400" />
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

        <FranchiseApplicationDetail applicationId={primary.id} />

        {/* Group 12 Slice 3i (644, D-344): handoffs naming the viewer —
            the incoming operator sees the handoff record here before
            approval, never the territory itself. */}
        {myHandoffs.length > 0 && (
          <section className="rounded-[28px] border overflow-hidden border-[var(--color-border)] bg-[var(--color-card-bg)]">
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
                  {handoff.status === 'pending' && handoff.incoming_operator_id === user?.id && (
                    handoff.incoming_accepted_at ? (
                      <span className="text-sm text-[var(--color-text-muted)]">{copy('handoffAccepted')}</span>
                    ) : (
                      <button
                        type="button"
                        className="px-4 py-2 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold transition"
                        onClick={async () => {
                          try {
                            await api.post(`/franchise/my-applications/${handoff.application_id}/handoffs/${handoff.id}/accept`);
                            setMyHandoffs((prev) => prev.map((row) => (row.id === handoff.id
                              ? { ...row, incoming_accepted_at: new Date().toISOString() } : row)));
                          } catch (err) {
                            window.alert(err?.response?.data?.error || copy('handoffAcceptFailed'));
                          }
                        }} data-track="ui.6f6d4e68c6.2"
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

        {sortedApplications.length > 1 && (
          <section className="rounded-[28px] border overflow-hidden" style={{ borderColor: 'var(--color-border)', background: 'var(--color-card-bg)' }}>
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
                  className="w-full px-6 py-4 flex items-center justify-between gap-4 flex-wrap text-left hover:bg-[rgba(148,163,184,0.06)]"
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
          </section>
        )}
      </main>

      <div className="mx-auto w-full max-w-6xl px-4 pb-6 sm:px-6 lg:px-8">
        <DashboardQuickLinks items={franchiseQuickLinks} />
      </div>
      <Footer />
    </div>
  );
}
