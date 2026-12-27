import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Briefcase,
  Building2,
  CheckCircle2,
  ClipboardList,
  DollarSign,
  Globe,
  MapPin,
  Plus,
  RefreshCcw,
  Users,
} from 'lucide-react';
import { SuggestDropdown } from '../../../components/SuggestDropdown';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../../../api/authSessionEpoch';
import {downloadFranchiseDocument} from '../../../lib/franchiseDocumentDownload';
import { AuthContext } from '../../../context/AuthContext';
import FranchiseLocationServices from '../../../pages/FranchiseLocationServices';
import FranchiseOpeningConfirmation from '../../../pages/FranchiseOpeningConfirmation';
import FranchiseTerritoryInvitations from '../../../pages/FranchiseTerritoryInvitations';
import FranchiseTrainingTasks from '../../../pages/FranchiseTrainingTasks';
import FranchiseCoveragePlan from '../../../pages/FranchiseCoveragePlan';
import FranchiseAnnouncements from '../../../pages/FranchiseAnnouncements';
import FranchiseStandards from '../../../pages/FranchiseStandards';
import FranchiseBrandAssets from '../../../pages/FranchiseBrandAssets';
import FranchiseComplianceChecklist from '../../../pages/FranchiseComplianceChecklist';
import FranchiseExceptionSummary from '../../../pages/FranchiseExceptionSummary';
import FranchiseLocationHealth from '../../../pages/FranchiseLocationHealth';
import FranchiseTerritoryTickets from '../../../pages/FranchiseTerritoryTickets';
import FranchiseCoverageTrend from '../../../pages/FranchiseCoverageTrend';
import FranchiseExceptionEscalations from '../../../pages/FranchiseExceptionEscalations';
import FranchiseExceptionResolution from '../../../pages/FranchiseExceptionResolution';
import FranchiseCandidateLocations from '../../../pages/FranchiseCandidateLocations';
import FranchiseTerritoryCapacity from '../../../pages/FranchiseTerritoryCapacity';
import FranchiseTrainingPlanner from '../../../pages/FranchiseTrainingPlanner';
import FranchiseLaunchDependencies from '../../../pages/FranchiseLaunchDependencies';
import FranchiseExpansionNotes from '../../../pages/FranchiseExpansionNotes';
import FranchiseHandoff from '../../../pages/FranchiseHandoff';
import FranchiseContactDirectory from '../../../pages/FranchiseContactDirectory';
import FranchiseAccessRemoval from '../../../pages/FranchiseAccessRemoval';
import FranchisePolicyQuestions from '../../../pages/FranchisePolicyQuestions';
import FranchiseOpsAppointments from '../../../pages/FranchiseOpsAppointments';
import FranchiseTrainingEscalations from '../../../pages/FranchiseTrainingEscalations';
import FranchiseTerritoryCases from '../../../pages/FranchiseTerritoryCases';
import FranchiseSupportHistory from '../../../pages/FranchiseSupportHistory';
import '../../lib/suggestDropdownAdmin.css';
import './FranchiseHQSections.css';
import toast from 'react-hot-toast';
import axios from '../../../api/axios';

const STATUS_OPTIONS = ['inquiry', 'screening', 'application_review', 'diligence', 'agreement_pending', 'approved', 'rejected', 'archived', 'launched'];
const AGREEMENT_OPTIONS = ['draft', 'sent', 'signed', 'waived'];
const TRAINING_OPTIONS = ['not_started', 'scheduled', 'in_progress', 'completed'];
const READINESS_OPTIONS = ['not_ready', 'planning', 'launched'];
const CHECKLIST_OPTIONS = ['pending', 'in_progress', 'completed', 'blocked', 'waived'];

// Group 12 Slice 3b (608, D-306): operator responsibility labels, localized
// by code under dashboards.franchise (same keys as the operator dashboard).
const RESPONSIBILITY_LABEL_KEYS = {
  operate_territory: 'respOperateTerritory',
  brand_standards: 'respBrandStandards',
  recruit_train_team: 'respRecruitTrainTeam',
  comply_local_law: 'respComplyLocalLaw',
  report_performance: 'respReportPerformance',
  honor_agreement_fees: 'respHonorAgreementFees',
  protect_brand_assets: 'respProtectBrandAssets',
  resolve_customer_issues: 'respResolveCustomerIssues',
};


// D-2443 (A3): capital in its own stamped currency; legacy unstamped
// rows show the plain amount, never hardcoded dollars.
// These legacy franchise fields use fixed hundredths in the API, not
// ISO currency-specific minor units. Preserve stored cents exactly.
function centsInput(cents) {
  if (cents === null || cents === undefined || cents === '' || !/^\d+$/.test(String(cents)) || (typeof cents === 'number' && !Number.isSafeInteger(cents))) return '';
  const exact = BigInt(cents);
  return `${exact / 100n}.${String(exact % 100n).padStart(2, '0')}`;
}
function formatCapital(cents, currencyCode) {
  const raw = centsInput(cents);
  if (!raw) return '—';
  const [whole, fraction] = raw.split('.');
  const locale = typeof document !== 'undefined' && document.documentElement.lang || 'en';
  const amount = new Intl.NumberFormat(locale).format(BigInt(whole));
  const decimal = new Intl.NumberFormat(locale, { minimumFractionDigits: 2 }).formatToParts(1.01).find(part => part.type === 'decimal')?.value || '.';
  const digits = new Intl.NumberFormat(locale, { useGrouping: false, minimumIntegerDigits: 2 }).format(Number(fraction));
  return `${amount}${decimal}${digits}${/^[A-Za-z]{3}$/.test(String(currencyCode || '')) ? ' ' + String(currencyCode).toUpperCase() : ''}`;
}
function validMoney(value) {
  if (value === '') return true;
  if (!/^\d+(?:\.\d{1,2})?$/.test(String(value))) return false;
  const [whole, fraction = ''] = String(value).split('.');
  const exact = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  const parsed = Math.round(Number(value) * 100);
  return Number.isSafeInteger(parsed) && BigInt(parsed) === exact;
}

const pageShell = { minHeight: '100%', background: 'var(--frhq-bg)', color: 'var(--frhq-ink)', padding: 'var(--frhq-pad)' };
const panel = { background: 'var(--frhq-surface)', border: '1px solid var(--frhq-border)', borderRadius: '14px', boxShadow: 'var(--frhq-shadow)', minWidth: 0 };
const fieldStyle = { width: '100%', minWidth: 0, padding: '11px 13px', borderRadius: '8px', border: '1px solid var(--frhq-border)', background: 'var(--frhq-surface)', color: 'var(--frhq-ink)', fontSize: '0.94rem' };

const OPTION_LABEL_KEYS = {
  inquiry: 'adminFranchiseStatusInquiry',
  screening: 'adminFranchiseStatusScreening',
  application_review: 'adminFranchiseStatusApplicationReview',
  diligence: 'adminFranchiseStatusDiligence',
  agreement_pending: 'adminFranchiseStatusAgreementPending',
  approved: 'adminFranchiseStatusApproved',
  rejected: 'adminFranchiseStatusRejected',
  archived: 'adminFranchiseStatusArchived',
  launched: 'adminFranchiseStatusLaunched',
  draft: 'adminFranchiseOptionDraft',
  sent: 'adminFranchiseOptionSent',
  signed: 'adminFranchiseOptionSigned',
  waived: 'adminFranchiseOptionWaived',
  not_started: 'adminFranchiseOptionNotStarted',
  scheduled: 'adminFranchiseOptionScheduled',
  in_progress: 'adminFranchiseOptionInProgress',
  completed: 'adminFranchiseOptionCompleted',
  not_ready: 'adminFranchiseOptionNotReady',
  planning: 'adminFranchiseOptionPlanning',
  ready: 'adminFranchiseOptionReady',
  pending: 'adminFranchiseOptionPending',
  blocked: 'adminFranchiseOptionBlocked',
};

function formatLabel(value, t) {
  const raw = String(value || '');
  if (!raw) return '';
  const key = OPTION_LABEL_KEYS[raw.toLowerCase()];
  if (key && t) return t(key);
  return raw
    .split('_')
    .filter(Boolean)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join(' ');
}

function MetricCard({ icon: Icon, label, value, sublabel, accent }) {
  return (
    <div style={{ ...panel, padding: '18px 18px 16px', display: 'grid', gap: '10px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ width: 38, height: 38, borderRadius: 12, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: accent }}>
          <Icon size={18} />
        </span>
        <span style={{ color: 'var(--frhq-muted)', fontSize: '0.8rem', letterSpacing: '0.08em', textTransform: 'uppercase' }}>{label}</span>
      </div>
      <div style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--frhq-ink)' }}>{value}</div>
      <div style={{ color: 'var(--frhq-muted)', fontSize: '0.88rem' }}>{sublabel}</div>
    </div>
  );
}

function FranchiseRow({ item, isActive, onClick, disabled }) {
  const { t } = useTranslation();
  const readinessPct = Number(item.checklist_total) > 0 && item.checklist_completed != null ? Math.min(100, Math.max(0, Math.round((item.checklist_completed / item.checklist_total) * 100))) : null;

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={isActive}
      style={{
        width: '100%',
        textAlign: 'start',
        borderRadius: '20px',
        padding: '16px',
        border: isActive ? '1px solid rgba(249, 115, 22, 0.7)' : '1px solid var(--frhq-border)',
        background: isActive ? 'var(--frhq-accent-bg)' : 'var(--frhq-soft)',
        color: 'var(--frhq-ink)',
        display: 'grid',
        gap: '10px',
        cursor: 'pointer',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
        <div>
          <div style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--frhq-ink)' }}>
            {item.desired_brand_name || item.current_company_name || `${item.first_name} ${item.last_name}`}
          </div>
          <div style={{ color: 'var(--frhq-muted)', fontSize: '0.86rem' }}>{item.first_name} {item.last_name} · {item.email}</div>
        </div>
        <div className="frhq-queue-status" style={{ color: 'var(--frhq-accent)', fontSize: '0.8rem', fontWeight: 700 }}>{formatLabel(item.status, t)}</div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <span style={{ padding: '4px 10px', borderRadius: 999, background: 'rgba(59, 130, 246, 0.15)', color: 'var(--frhq-info)', fontSize: '0.78rem' }}>
          {item.desired_country}{item.desired_region ? ` · ${item.desired_region}` : ''}
        </span>
        <span style={{ padding: '4px 10px', borderRadius: 999, background: 'rgba(16, 185, 129, 0.15)', color: 'var(--frhq-success)', fontSize: '0.78rem' }}>
          {t('adminFranchiseAgreementLabel', { status: formatLabel(item.agreement_status, t) })}
        </span>
        {item.preferred_store_count != null && <span style={{ padding: '4px 10px', borderRadius: 999, background: 'rgba(250, 204, 21, 0.12)', color: 'var(--frhq-accent)', fontSize: '0.78rem' }}>
          {t('adminFranchiseStores', { count: item.preferred_store_count })}
        </span>}
        {/* G12-C1 (D-1921): a pending maker-checker launch request is
            visible in the queue, not only on the detail workspace. */}
        {item.launch_requested_by && item.status !== 'launched' && (
          <span className="frhq-row-badge-launch">
            {t('adminFranchiseLaunchRequested')}
          </span>
        )}
      </div>

      <div style={{ display: 'grid', gap: 6 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--frhq-muted)', fontSize: '0.78rem' }}>
          <span>{t('adminFranchiseLaunchReadiness')}</span>
          <span>{readinessPct == null ? '—' : `${readinessPct}%`}</span>
        </div>
        <div style={{ height: 8, borderRadius: 999, background: 'var(--frhq-border)', overflow: 'hidden' }}>
          <div style={{ width: `${readinessPct ?? 0}%`, height: '100%', background: 'var(--frhq-primary)' }} />
        </div>
      </div>
    </button>
  );
}

function FranchiseReadLane({ name, errors, loading, onRetry, children }) {
  const { t } = useTranslation();
  const labels = {coverage:'coverageTitle',trend:'trendTitle',modules:'trainingTasksTitle',tickets:'ticketsTitle',cases:'casesTitle',escalations:'escalationTitle',actions:'resolutionTitle',removals:'accessRemovalTitle'};
  const label = t(`dashboards.franchise.${labels[name]}`);
  if (loading[name] || errors[name] === undefined) return <div className="frhq-panel" role="status"><h2 className="frhq-panel-title">{label}</h2>{t('adminFranchiseLoadingWorkspace')}</div>;
  if (errors[name]) return <div className="frhq-panel" role="alert"><h2 className="frhq-panel-title">{label}</h2><p>{t('adminFranchiseSectionUnavailable')}</p><button type="button" className="frhq-btn-primary" onClick={onRetry}>{t('common.refresh')}</button></div>;
  return children;
}

export default function FranchiseHQPage() {
  const { user } = useContext(AuthContext) || {};
  return <FranchiseHQWorkspace key={`${user?.id ?? "anonymous"}:${currentAuthEpoch()}`} />;
}

function FranchiseHQWorkspace() {
  const { t } = useTranslation();
  // G12-C1 (D-1925): the current user id only decides requester-vs-second-admin
  // display in the launch banner. The page renders standalone in fixtures
  // without an AuthProvider, so read the context directly and treat a missing
  // provider as an unknown current user (me is null). The maker-checker gate
  // itself is enforced server-side by the review endpoint, which 409s the
  // requester; nothing here is a permission check.
  const { user: me } = useContext(AuthContext) || {};
  const [applications, setApplications] = useState([]);
  const [pageInfo, setPageInfo] = useState({ page: 1, total: null, pages: null, limit: 50 });
  const appliedFilters = useRef({status:'',country:'',agreement_status:'',search:''});
  const epoch = currentAuthEpoch();
  const alive = useRef(true);
  const listSequence = useRef(0), detailSequence = useRef(0), selectedRef = useRef(null), mutationLock = useRef(false);
  const documentDownload=useRef(null);
  useLayoutEffect(()=>()=>{documentDownload.current?.abort();documentDownload.current=null;},[]);
  const [listError, setListError] = useState(false);
  const [detailError, setDetailError] = useState(false);
  const [ancillaryErrors, setAncillaryErrors] = useState({});
  const [ancillaryLoading, setAncillaryLoading] = useState({});
  const [selectedSection, setSelectedSection] = useState('review');
  const current = () => alive.current && isCurrentAuthEpoch(epoch);
  useEffect(() => { alive.current = true; return () => { alive.current = false; listSequence.current++; detailSequence.current++; }; }, []);

  // Typeahead suggestions from the latest loaded franchise-application rows.
  const franchiseSuggestItems = useMemo(() => {
    const seen = new Set();
    const items = [];
    for (const item of applications) {
      if (item.id == null || seen.has(item.id)) continue;
      seen.add(item.id);
      const title = item.desired_brand_name || item.current_company_name || `${item.first_name || ''} ${item.last_name || ''}`.trim() || String(item.id);
      items.push({ id: item.id, title, meta: item.email || undefined });
    }
    return items;
  }, [applications]);
  const [selectedId, setSelectedId] = useState(null);
  const [selectedBundle, setSelectedBundle] = useState(null);
  // Group 12 Slice 3d (619): the territory coverage rollup for the
  // selected application, loaded with the bundle.
  const [coverage, setCoverage] = useState(null);
  // Group 12 Slice 3f (630): the territory coverage trend for the
  // selected application — coverage % over time, loaded with the bundle.
  const [coverageTrend, setCoverageTrend] = useState(null);
  // Group 12 Slice 3f (629): the per-territory ticket queue for the
  // selected application — HQ sees each territory's open requests.
  const [territoryTickets, setTerritoryTickets] = useState([]);
  const [hqTicketStatus, setHqTicketStatus] = useState('open');
  const [hqTicketLocationId, setHqTicketLocationId] = useState('');
  const [hqTicketRefresh, setHqTicketRefresh] = useState(0);
  // Group 12 Slice 3i (645): the explicit HQ removals of a territory
  // member's access for the selected application — the audit list.
  const [accessRemovals, setAccessRemovals] = useState(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [filters, setFilters] = useState({ status: '', country: '', agreement_status: '' });
  const [search, setSearch] = useState('');
  const [noteText, setNoteText] = useState('');
  const [noteVisibility, setNoteVisibility] = useState('internal');
  // Group 12 Slice 3a (604/603/605): interview proposal form, per-document
  // review reasons, and the decision follow-up reply box.
  const [interviewForm, setInterviewForm] = useState({ starts_at: '', ends_at: '', interviewer_name: '', note: '' });
  const [docReasons, setDocReasons] = useState({});
  const [followupText, setFollowupText] = useState('');
  // Group 12 Slice 3b (607): boundary area form state.
  const [areaForm, setAreaForm] = useState({ country: '', region: '', city: '', area_type: 'included' });
  // Group 12 Slice 3b (609): launch plan step form state.
  const [planForm, setPlanForm] = useState({ title: '', description: '', due_date: '', owner_role: 'operator' });
  // Group 12 Slice 3c (611): HQ adds locations and their launch milestones.
  const [locationForm, setLocationForm] = useState({ name: '', city: '', region: '', country: '' });
  const [milestoneForm, setMilestoneForm] = useState({ location_id: '', title: '', due_date: '', owner_role: 'operator', launch_plan_step_id: '' });
  // Group 12 Slice 3c (613): HQ records a formal readiness review.
  const [reviewForm, setReviewForm] = useState({ outcome: 'passed', notes: '' });
  const [createForm, setCreateForm] = useState({
    first_name: '',
    last_name: '',
    email: '',
    phone: '',
    lead_source: 'admin_referral',
    current_company_name: '',
    desired_brand_name: '',
    desired_country: '',
    desired_region: '',
    desired_city: '',
    territory_summary: '',
    business_background: '',
    available_capital: '',
    liquid_capital: '',
    preferred_store_count: 1,
    timeline_window: '',
  });
  const [editForm, setEditForm] = useState(null);
  // G12S-A1 (D-2315): restoring a rejected/archived territory is an
  // explicit audited action with a reason, never a bare status change.
  const [restoreReason, setRestoreReason] = useState('');
  const [agreementForm, setAgreementForm] = useState(null);
  const [activationForm, setActivationForm] = useState({ business_name: '', business_type: 'corp', website: '', description: '' });

  const selectedApplication = selectedBundle?.application && String(selectedBundle.application.id) === String(selectedId) ? selectedBundle.application : null;
  function startMutation(create = false) {
    if (!current() || mutationLock.current || loading || (!create && (!selectedApplication || detailLoading || detailError || String(selectedApplication.id) !== String(selectedRef.current)))) return false;
    mutationLock.current = true;
    setSaving(true);
    return true;
  }
  function endMutation() {
    mutationLock.current = false;
    if (current()) setSaving(false);
  }
  function setSelection(id) {
    if (String(id ?? '') !== String(selectedRef.current ?? '')) {
      documentDownload.current?.abort();documentDownload.current=null;
      detailSequence.current++;
      setSelectedBundle(null); setCoverage(null); setCoverageTrend(null); setAccessRemovals(null);
      setEditForm(null); setAgreementForm(null); setRestoreReason(''); setNoteText(''); setNoteVisibility('internal');
      setInterviewForm({ starts_at:'',ends_at:'',interviewer_name:'',note:'' }); setDocReasons({}); setFollowupText('');
      setAreaForm({country:'',region:'',city:'',area_type:'included'}); setPlanForm({title:'',description:'',due_date:'',owner_role:'operator'});
      setLocationForm({name:'',city:'',region:'',country:''}); setMilestoneForm({location_id:'',title:'',due_date:'',owner_role:'operator',launch_plan_step_id:''});
      setReviewForm({outcome:'passed',notes:''}); setManagerPick({}); setHqTicketStatus('open'); setHqTicketLocationId(''); setHqCaseStatus('open'); setHqCaseType('all'); setHqCaseLocationId('');
      setAncillaryErrors({}); setAncillaryLoading({}); setSelectedSection('review');
      setTerritoryTickets([]); setHqTrainingModules([]); setHqCases([]); setHqEscalations([]); setHqCorrectiveActions([]);
    }
    selectedRef.current = id;
    setSelectedId(id);
  }


  const metrics = useMemo(() => {
    const active = applications.filter((item) => !['rejected', 'archived'].includes(item.status)).length;
    const approved = applications.filter((item) => ['approved', 'launched'].includes(item.status)).length;
    const launched = applications.filter((item) => item.status === 'launched' || item.linked_business_id).length;
    return { active, approved, launched };
  }, [applications]);

  async function loadApplications(preferredId, requestedPage = pageInfo.page, applyDraft = false) {
    if (!current()) return;
    const token = ++listSequence.current;
    try {
      setLoading(true); setListError(false); setSelectedBundle(null); detailSequence.current++;
      if (applyDraft) appliedFilters.current = {...filters, country:filters.country.trim().toUpperCase(), search:search.trim()};
      const applied = appliedFilters.current;
      const params = new URLSearchParams({page:String(requestedPage),limit:'50'});
      if (applied.status) params.set('status', applied.status);
      if (applied.country) params.set('country', applied.country);
      if (applied.agreement_status) params.set('agreement_status', applied.agreement_status);
      if (applied.search) params.set('search', applied.search);
      const res = await axios.get(`/franchise/applications?${params.toString()}`);
      if (!current() || listSequence.current !== token) return;
      const list = res.data?.data;
      if (!Array.isArray(list)) throw new Error('Unexpected franchise list response');
      setApplications(list);
      const pagination = res.data?.pagination;
      if (pagination && pagination.page === requestedPage && pagination.limit === 50 && Number.isSafeInteger(pagination.total) && pagination.total >= 0 && Number.isSafeInteger(pagination.pages) && pagination.pages >= 0) {
        setPageInfo(pagination);
      } else {
        setPageInfo({page: requestedPage,total:null,pages:null,limit:50});
      }
      const nextId = [preferredId, selectedRef.current].find(id => id != null && list.some(item => String(item.id) === String(id))) ?? list[0]?.id ?? null;
      setSelection(nextId);
      if (nextId) {
        await loadDetail(nextId);
      } else {
        setSelectedBundle(null);
      }
    } catch (err) {
      if (current() && listSequence.current === token) { setListError(true); setApplications([]); setPageInfo({page:requestedPage,total:null,pages:null,limit:50}); setSelection(null); toast.error(t('adminFranchiseLoadFailed')); }
    } finally {
      if (current() && listSequence.current === token) setLoading(false);
    }
  }

  async function loadDetail(id) {
    if (!id || !current() || String(id) !== String(selectedRef.current)) return;
    const token = ++detailSequence.current;
    const valid = () => current() && detailSequence.current === token && String(id) === String(selectedRef.current);
    try {
      setDetailLoading(true); setDetailError(false); setSelectedBundle(null); setCoverage(null); setCoverageTrend(null); setAccessRemovals(null);
      const res = await axios.get(`/franchise/applications/${id}`);
      const bundle = res.data;
      if (!valid()) return;
      if (String(bundle?.application?.id) !== String(id) || !Array.isArray(bundle.checklist) || !Array.isArray(bundle.notes)) throw new Error('Unexpected franchise detail');
      // Core application stays independently available while each
      // read-only lane is loading or unavailable.
      const lanes = [['coverage','coverage',setCoverage], ['trend','coverage-trend',setCoverageTrend], ['removals','access-removals',setAccessRemovals]];
      setAncillaryLoading(previous => ({...previous, coverage:true, trend:true, removals:true}));
      for (const [key, endpoint, setter] of lanes) {
        axios.get(`/franchise/applications/${id}/${endpoint}`)
          .then(response => { if (valid()) { if (!response.data) throw new Error('Missing section'); setter(response.data); setAncillaryErrors(p => ({...p,[key]:false})); } })
          .catch(() => { if (valid()) setAncillaryErrors(p => ({...p,[key]:true})); })
          .finally(() => { if (valid()) setAncillaryLoading(p => ({...p,[key]:false})); });
      }
      setSelectedBundle(bundle);
      setEditForm({
        status: bundle.application.status || 'inquiry',
        agreement_status: bundle.application.agreement_status || 'draft',
        training_status: bundle.application.training_status || 'not_started',
        launch_readiness_status: bundle.application.launch_readiness_status || 'not_ready',
        owner_user_id: bundle.application.owner_user_id || '',
        desired_country: bundle.application.desired_country || '',
        desired_region: bundle.application.desired_region || '',
        desired_city: bundle.application.desired_city || '',
        desired_brand_name: bundle.application.desired_brand_name || '',
        current_company_name: bundle.application.current_company_name || '',
        territory_summary: bundle.application.territory_summary || '',
        timeline_window: bundle.application.timeline_window || '',
        preferred_store_count: bundle.application.preferred_store_count || 1,
        hq_recommendation: bundle.application.hq_recommendation || '',
        risk_notes: bundle.application.risk_notes || '',
        market_assessment: bundle.application.market_assessment || '',
      });
      setAgreementForm({
        agreement_version: bundle.agreement?.agreement_version || 'v1',
        document_url: bundle.agreement?.document_url || '',
        initial_fee: centsInput(bundle.agreement?.initial_fee_cents),
        royalty_bps: bundle.agreement?.royalty_bps ?? '',
        marketing_fee_bps: bundle.agreement?.marketing_fee_bps ?? '',
        term_years: bundle.agreement?.term_years ?? '',
        territory_exclusive: bundle.agreement?.territory_exclusive || false,
        signed_by_name: bundle.agreement?.signed_by_name || '',
        signed_by_email: bundle.agreement?.signed_by_email || '',
        notes: bundle.agreement?.notes || '',
        application_agreement_status: bundle.application.agreement_status || 'draft',
      });
      setActivationForm({
        business_name: bundle.application.desired_brand_name || bundle.application.current_company_name || '',
        business_type: 'corp',
        website: '',
        description: bundle.application.local_market_overview || '',
      });
    } catch (err) {
      if (valid()) { setDetailError(true); setSelectedBundle(null); setEditForm(null); setAgreementForm(null); toast.error(t('adminFranchiseDetailFailed')); }
    } finally {
      if (valid()) setDetailLoading(false);
    }
  }

  // Group 12 Slice 3f (629): reload the per-territory ticket queue
  // whenever the selected application or the queue filters change.
  useEffect(() => {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) {
      setTerritoryTickets([]);
      return undefined;
    }
    let cancelled = false;
    const params = new URLSearchParams({ status: hqTicketStatus });
    if (hqTicketLocationId) params.set('location_id', hqTicketLocationId);
    setTerritoryTickets([]); setAncillaryLoading(p => ({ ...p, tickets: true })); setAncillaryErrors(p => ({...p, tickets: false}));
    axios.get(`/franchise/applications/${applicationId}/support-tickets?${params.toString()}`)
      .then(res => { if (!cancelled && current()) { if (!Array.isArray(res.data?.tickets)) throw new Error('Unexpected response'); setTerritoryTickets(res.data.tickets); } })
      .catch(() => { if (!cancelled && current()) setAncillaryErrors(p => ({...p, tickets: true})); })
      .finally(() => { if (!cancelled && current()) setAncillaryLoading(p => ({ ...p, tickets: false })); });
    return () => { cancelled = true; };
  }, [selectedBundle, hqTicketStatus, hqTicketLocationId, hqTicketRefresh]);

  // G12-A5 (D-649): the training catalogue for the HQ assign form —
  // the same modules the operator sees, served by the admin twin.
  const [hqTrainingModules, setHqTrainingModules] = useState([]);
  useEffect(() => {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) {
      setHqTrainingModules([]);
      return undefined;
    }
    let cancelled = false;
    setHqTrainingModules([]); setAncillaryLoading(p => ({ ...p, modules: true })); setAncillaryErrors(p => ({...p, modules: false}));
    axios.get(`/franchise/applications/${applicationId}/training-modules`)
      .then(res => { if (!cancelled && current()) { if (!Array.isArray(res.data?.training_modules)) throw new Error('Unexpected response'); setHqTrainingModules(res.data.training_modules); } })
      .catch(() => { if (!cancelled && current()) setAncillaryErrors(p => ({...p, modules: true})); })
      .finally(() => { if (!cancelled && current()) setAncillaryLoading(p => ({ ...p, modules: false })); });
    return () => { cancelled = true; };
  }, [selectedBundle]);

  // Group 12 Slice 3j (649): the per-territory case tracker for HQ —
  // the territory's cases in one view, filterable by status, type, and
  // location.
  const [hqCases, setHqCases] = useState([]);
  const [hqCaseStatus, setHqCaseStatus] = useState('open');
  const [hqCaseType, setHqCaseType] = useState('all');
  const [hqCaseLocationId, setHqCaseLocationId] = useState('');
  useEffect(() => {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) {
      setHqCases([]);
      return undefined;
    }
    let cancelled = false;
    const params = new URLSearchParams({ status: hqCaseStatus, type: hqCaseType });
    if (hqCaseLocationId) params.set('location_id', hqCaseLocationId);
    setHqCases([]); setAncillaryLoading(p => ({ ...p, cases: true })); setAncillaryErrors(p => ({...p, cases: false}));
    axios.get(`/franchise/applications/${applicationId}/cases?${params.toString()}`)
      .then(res => { if (!cancelled && current()) { if (!Array.isArray(res.data?.cases)) throw new Error('Unexpected response'); setHqCases(res.data.cases); } })
      .catch(() => { if (!cancelled && current()) setAncillaryErrors(p => ({...p, cases: true})); })
      .finally(() => { if (!cancelled && current()) setAncillaryLoading(p => ({ ...p, cases: false })); });
    return () => { cancelled = true; };
  }, [selectedBundle, hqCaseStatus, hqCaseType, hqCaseLocationId]);

  // Group 12 Slice 3g (631-635): the exception resolution lists for the
  // selected application — the escalation queue and the corrective-action
  // checklist. The resolution state itself rides the bundle.
  const [hqEscalations, setHqEscalations] = useState([]);
  const [hqCorrectiveActions, setHqCorrectiveActions] = useState([]);
  const [hqResolutionRefresh, setHqResolutionRefresh] = useState(0);
  useEffect(() => {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) {
      setHqEscalations([]);
      setHqCorrectiveActions([]);
      return undefined;
    }
    let cancelled = false;
    setHqEscalations([]); setAncillaryLoading(p => ({ ...p, escalations: true })); setAncillaryErrors(p => ({...p, escalations: false}));
    axios.get(`/franchise/applications/${applicationId}/escalations`)
      .then(res => { if (!cancelled && current()) { if (!Array.isArray(res.data?.escalations)) throw new Error('Unexpected response'); setHqEscalations(res.data.escalations); } })
      .catch(() => { if (!cancelled && current()) setAncillaryErrors(p => ({...p, escalations: true})); })
      .finally(() => { if (!cancelled && current()) setAncillaryLoading(p => ({ ...p, escalations: false })); });
    setHqCorrectiveActions([]); setAncillaryLoading(p => ({ ...p, actions: true })); setAncillaryErrors(p => ({...p, actions: false}));
    axios.get(`/franchise/applications/${applicationId}/corrective-actions`)
      .then(res => { if (!cancelled && current()) { if (!Array.isArray(res.data?.corrective_actions)) throw new Error('Unexpected response'); setHqCorrectiveActions(res.data.corrective_actions); } })
      .catch(() => { if (!cancelled && current()) setAncillaryErrors(p => ({...p, actions: true})); })
      .finally(() => { if (!cancelled && current()) setAncillaryLoading(p => ({ ...p, actions: false })); });
    return () => { cancelled = true; };
  }, [selectedBundle, hqResolutionRefresh]);

  // Group 12 Slice 3j (648): HQ resolves a training escalation — a
  // resolution note is required, and a resolved escalation is terminal.
  async function resolveTrainingEscalation(escalationId, body) {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) return;
    if (!startMutation()) return;
    try {
      await axios.post(`/franchise/applications/${applicationId}/training-escalations/${escalationId}/resolve`, body);
      await loadDetail(applicationId);
    } catch {
      toast.error(t('dashboards.franchise.trainingEscResolveFailed'));
      throw new Error(t('dashboards.franchise.trainingEscResolveFailed'));
    } finally {
      endMutation();
    }
  }

  // Group 12 Slice 3j (647): HQ publishes dedicated operations slots
  // and moves them through confirm/complete/cancel.
  async function publishOpsSlot(body) {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) return;
    if (!startMutation()) return;
    try {
      await axios.post(`/franchise/applications/${applicationId}/ops-appointments`, body);
      await loadDetail(applicationId);
    } catch {
      toast.error(t('dashboards.franchise.opsPublishFailed'));
      throw new Error(t('dashboards.franchise.opsPublishFailed'));
    } finally {
      endMutation();
    }
  }

  async function updateOpsSlot(slotId, transition) {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) return;
    if (!startMutation()) return;
    try {
      await axios.post(`/franchise/applications/${applicationId}/ops-appointments/${slotId}/${transition}`);
      await loadDetail(applicationId);
    } catch {
      toast.error(t('dashboards.franchise.opsUpdateFailed'));
      throw new Error(t('dashboards.franchise.opsUpdateFailed'));
    } finally {
      endMutation();
    }
  }

  async function confirmOpsSlot(slotId) {
    await updateOpsSlot(slotId, 'confirm');
  }

  async function completeOpsSlot(slotId) {
    await updateOpsSlot(slotId, 'complete');
  }

  async function cancelOpsSlot(slotId) {
    await updateOpsSlot(slotId, 'cancel');
  }

  // Group 12 Slice 3g (631): HQ escalates a linked exception for the
  // territory.
  async function escalateTerritoryTicket(ticketNumber, reason) {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) return;
    if (!startMutation()) return;
    try {
      await axios.post(`/franchise/applications/${applicationId}/support-tickets/${ticketNumber}/escalate`, { reason });
      setHqResolutionRefresh((v) => v + 1);
      await loadDetail(applicationId);
    } catch {
      toast.error(t('dashboards.franchise.escalationFailed'));
      throw new Error(t('dashboards.franchise.escalationFailed'));
    } finally {
      endMutation();
    }
  }

  // Group 12 Slice 3g (632): HQ assigns a remediation owner for a
  // linked exception.
  async function assignTerritoryRemediation(ticketId, body) {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) return;
    if (!startMutation()) return;
    try {
      await axios.post(`/franchise/applications/${applicationId}/support-tickets/${ticketId}/remediation`, body);
      setHqResolutionRefresh((v) => v + 1);
      await loadDetail(applicationId);
    } catch {
      toast.error(t('dashboards.franchise.remediationFailed'));
      throw new Error(t('dashboards.franchise.remediationFailed'));
    } finally {
      endMutation();
    }
  }

  // Group 12 Slice 3g (633): HQ adds a corrective action and moves one
  // through its status workflow (including verify / send back).
  async function createTerritoryCorrectiveAction(ticketId, body) {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) return;
    if (!startMutation()) return;
    try {
      await axios.post(`/franchise/applications/${applicationId}/support-tickets/${ticketId}/corrective-actions`, body);
      setHqResolutionRefresh((v) => v + 1);
      await loadDetail(applicationId);
    } catch {
      toast.error(t('dashboards.franchise.actionAddFailed'));
      throw new Error(t('dashboards.franchise.actionAddFailed'));
    } finally {
      endMutation();
    }
  }

  async function updateTerritoryCorrectiveActionStatus(actionId, status) {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) return;
    if (!startMutation()) return;
    try {
      await axios.post(`/franchise/applications/${applicationId}/corrective-actions/${actionId}/status`, { status });
      setHqResolutionRefresh((v) => v + 1);
      await loadDetail(applicationId);
    } catch {
      toast.error(t('dashboards.franchise.actionUpdateFailed'));
      throw new Error(t('dashboards.franchise.actionUpdateFailed'));
    } finally {
      endMutation();
    }
  }

  // Group 12 Slice 3g (634): HQ uploads evidence (multipart) and reads
  // it back for one corrective action.
  async function uploadTerritoryEvidence(actionId, formData) {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) return;
    if (!startMutation()) return;
    try {
      await axios.post(`/franchise/applications/${applicationId}/corrective-actions/${actionId}/evidence`, formData);
      setHqResolutionRefresh((v) => v + 1);
      await loadDetail(applicationId);
    } catch {
      toast.error(t('dashboards.franchise.evidenceUploadFailed'));
      throw new Error(t('dashboards.franchise.evidenceUploadFailed'));
    } finally {
      endMutation();
    }
  }

  async function loadTerritoryEvidence(actionId) {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) return [];
    const res = await axios.get(`/franchise/applications/${applicationId}/corrective-actions/${actionId}/evidence`);
    return res.data?.evidence ?? [];
  }

  // Group 12 Slice 3g (635): HQ reviews a resolved corrective action —
  // accept verifies it, reject sends it back with a reason.
  async function reviewTerritoryCorrectiveAction(actionId, { decision, reason }) {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) return;
    if (!startMutation()) return;
    try {
      await axios.post(`/franchise/applications/${applicationId}/corrective-actions/${actionId}/review`, { decision, reason });
      setHqResolutionRefresh((v) => v + 1);
      await loadDetail(applicationId);
    } catch {
      toast.error(t('dashboards.franchise.actionReviewFailed'));
      throw new Error(t('dashboards.franchise.actionReviewFailed'));
    } finally {
      endMutation();
    }
  }

  // Group 12 Slice 3h (636): HQ proposes a candidate location, reviews
  // one (shortlist / approve / reject / reopen), and removes one.
  async function proposeTerritoryCandidate(body) {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) return;
    if (!startMutation()) return;
    try {
      await axios.post(`/franchise/applications/${applicationId}/candidate-locations`, body);
      await loadDetail(applicationId);
    } catch {
      toast.error(t('dashboards.franchise.candidateProposeFailed'));
      throw new Error(t('dashboards.franchise.candidateProposeFailed'));
    } finally {
      endMutation();
    }
  }

  async function updateTerritoryCandidateStatus(candidateId, status) {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) return;
    if (!startMutation()) return;
    try {
      await axios.patch(`/franchise/applications/${applicationId}/candidate-locations/${candidateId}`, { status });
      await loadDetail(applicationId);
    } catch {
      toast.error(t('dashboards.franchise.candidateUpdateFailed'));
      throw new Error(t('dashboards.franchise.candidateUpdateFailed'));
    } finally {
      endMutation();
    }
  }

  async function removeTerritoryCandidate(candidateId) {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) return;
    if (!startMutation()) return;
    try {
      await axios.delete(`/franchise/applications/${applicationId}/candidate-locations/${candidateId}`);
      await loadDetail(applicationId);
    } catch {
      toast.error(t('dashboards.franchise.candidateRemoveFailed'));
      throw new Error(t('dashboards.franchise.candidateRemoveFailed'));
    } finally {
      endMutation();
    }
  }

  async function promoteTerritoryCandidate(candidateId) {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) return;
    if (!startMutation()) return;
    try {
      await axios.post(`/franchise/applications/${applicationId}/candidate-locations/${candidateId}/promote`);
      await loadDetail(applicationId);
    } catch {
      toast.error(t('dashboards.franchise.candidatePromoteFailed'));
      throw new Error(t('dashboards.franchise.candidatePromoteFailed'));
    } finally {
      endMutation();
    }
  }

  // Group 12 Slice 3i (641/642/644): HQ reviews a pending handoff
  // (approve executes the transfer; reject needs a reason) and cancels
  // one. The transfer log loads on demand from the handoff card.
  async function reviewTerritoryHandoff(handoffId, { decision, reason }) {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) return;
    if (!startMutation()) return;
    try {
      await axios.post(`/franchise/applications/${applicationId}/handoffs/${handoffId}/review`, { decision, reason });
      await loadDetail(applicationId);
    } catch {
      toast.error(t('dashboards.franchise.handoffReviewFailed'));
      throw new Error(t('dashboards.franchise.handoffReviewFailed'));
    } finally {
      endMutation();
    }
  }

  async function cancelTerritoryHandoff(handoffId) {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) return;
    if (!startMutation()) return;
    try {
      await axios.post(`/franchise/applications/${applicationId}/handoffs/${handoffId}/cancel`);
      await loadDetail(applicationId);
    } catch {
      toast.error(t('dashboards.franchise.handoffCancelFailed'));
      throw new Error(t('dashboards.franchise.handoffCancelFailed'));
    } finally {
      endMutation();
    }
  }

  async function loadTerritoryHandoffTransfers(handoffId) {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) return [];
    const res = await axios.get(`/franchise/applications/${applicationId}/handoffs/${handoffId}/transfers`);
    return res.data.transfers || [];
  }

  // Group 12 Slice 3i (645): HQ explicitly removes a territory member's
  // access, with a reason; the audit list reloads with the bundle.
  async function removeTerritoryAccess(body) {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) return;
    if (!startMutation()) return;
    try {
      await axios.post(`/franchise/applications/${applicationId}/access-removals`, body);
      await loadDetail(applicationId);
    } catch {
      toast.error(t('dashboards.franchise.accessRemovalFailed'));
      throw new Error(t('dashboards.franchise.accessRemovalFailed'));
    } finally {
      endMutation();
    }
  }

  // Group 12 Slice 3h (637): HQ sets the target location count for one
  // structured boundary area.
  async function setTerritoryCapacityTarget(areaId, targetLocations) {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) return;
    if (!startMutation()) return;
    try {
      await axios.post(`/franchise/applications/${applicationId}/capacity-targets`, { area_id: areaId, target_locations: targetLocations });
      await loadDetail(applicationId);
    } catch {
      toast.error(t('dashboards.franchise.capacityTargetFailed'));
      throw new Error(t('dashboards.franchise.capacityTargetFailed'));
    } finally {
      endMutation();
    }
  }

  // Group 12 Slice 3f (629): HQ unlinks a ticket from the territory;
  // the bundle reload refreshes the exception summary and the queue.
  async function unlinkTerritoryTicket(ticketId) {
    const applicationId = selectedBundle?.application?.id;
    if (!applicationId) return;
    if (!startMutation()) return;
    try {
      await axios.post(`/franchise/applications/${applicationId}/support-tickets/${ticketId}/unlink`);
      setHqTicketRefresh((v) => v + 1);
      await loadDetail(applicationId);
    } catch {
      toast.error(t('dashboards.franchise.exceptionUnlinkFailed'));
    } finally {
      endMutation();
    }
  }

  useEffect(() => {
    loadApplications();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function saveApplication() {
    if (!selectedApplication || !editForm) return;
    const restoring = ['rejected', 'archived'].includes(selectedApplication.status)
      && !['rejected', 'archived'].includes(editForm.status);
    if (restoring && !restoreReason.trim()) {
      toast.error(t('adminFranchiseRestoreReasonRequired'));
      return;
    }
    if (!startMutation()) return;
    try {
      // Reviewer form does not edit the applicant's agreement status.
      const { agreement_status: ignoredAgreementStatus, ...reviewFields } = editForm;
      const payload = restoring
        ? { ...reviewFields, restore_territory: true, restore_reason: restoreReason.trim() }
        : reviewFields;
      const res = await axios.patch(`/franchise/applications/${selectedApplication.id}`, payload);
      setRestoreReason('');
      if (!current()) return;
      setSelectedBundle(res.data);
      toast.success(t('adminFranchiseUpdated'));
      await loadApplications(selectedApplication.id);
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseUpdateFailed'));
    } finally {
      endMutation();
    }
  }

  // G12-C1 (D-1921): approve a pending maker-checker launch request.
  // This is the existing review-save endpoint with status set to
  // launched — no new gate, no new endpoint. The server completes the
  // launch only when the caller differs from the requesting admin; the
  // button is hidden for the requester, and the server still 409s if
  // they somehow reach it.
  async function approveLaunch() {
    if (!selectedApplication || !editForm || !me?.id || String(me.id) === String(selectedApplication.launch_requested_by) || !selectedApplication.launch_requested_by) return;
    if (!startMutation()) return;
    try {
      const res = await axios.patch(`/franchise/applications/${selectedApplication.id}`, { status: 'launched' });
      if (!current()) return;
      setSelectedBundle(res.data);
      toast.success(t('adminFranchiseUpdated'));
      await loadApplications(selectedApplication.id);
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseUpdateFailed'));
    } finally {
      endMutation();
    }
  }

  async function saveAgreement() {
    if (!selectedApplication || !agreementForm) return;
    if (!validMoney(agreementForm.initial_fee)) { toast.error(t('adminFranchiseInvalidMoney')); return; }
    if (!startMutation()) return;
    try {
      const { signed_by_name, signed_by_email, application_agreement_status, ...payload } = agreementForm;
      if (application_agreement_status !== 'signed' && application_agreement_status !== selectedApplication.agreement_status) payload.application_agreement_status = application_agreement_status;
      const res = await axios.put(`/franchise/applications/${selectedApplication.id}/agreement`, payload);
      if (!current()) return;
      setSelectedBundle(res.data);
      toast.success(t('adminFranchiseAgreementUpdated'));
      await loadApplications(selectedApplication.id);
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseAgreementFailed'));
    } finally {
      endMutation();
    }
  }

  async function createApplication(e) {
    e.preventDefault();
    if (!validMoney(createForm.available_capital) || !validMoney(createForm.liquid_capital)) { toast.error(t('adminFranchiseInvalidMoney')); return; }
    if (!startMutation(true)) return;
    try {
      const res = await axios.post('/franchise/applications', createForm);
      toast.success(t('adminFranchiseLeadCreated'));
      setShowCreate(false);
      setCreateForm({
        first_name: '',
        last_name: '',
        email: '',
        phone: '',
        lead_source: 'admin_referral',
        current_company_name: '',
        desired_brand_name: '',
        desired_country: '',
        desired_region: '',
        desired_city: '',
        territory_summary: '',
        business_background: '',
        available_capital: '',
        liquid_capital: '',
        preferred_store_count: 1,
        timeline_window: '',
      });
      await loadApplications(res.data?.application?.id);
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseLeadFailed'));
    } finally {
      endMutation();
    }
  }

  async function addNote() {
    if (!selectedApplication || !noteText.trim()) return;
    if (!startMutation()) return;
    try {
      const res = await axios.post(`/franchise/applications/${selectedApplication.id}/notes`, { note_text: noteText, visibility: noteVisibility });
      if (!current()) return;
      setSelectedBundle(res.data);
      setNoteText('');
      toast.success(t('adminFranchiseNoteAdded'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseNoteFailed'));
    } finally {
      endMutation();
    }
  }

  async function proposeInterview() {
    if (!selectedApplication || !interviewForm.starts_at) return;
    if (!startMutation()) return;
    try {
      const res = await axios.post(`/franchise/applications/${selectedApplication.id}/interviews`, {
        starts_at: new Date(interviewForm.starts_at).toISOString(),
        ends_at: interviewForm.ends_at ? new Date(interviewForm.ends_at).toISOString() : undefined,
        interviewer_name: interviewForm.interviewer_name,
        note: interviewForm.note,
      });
      if (!current()) return;
      setSelectedBundle(res.data);
      setInterviewForm({ starts_at: '', ends_at: '', interviewer_name: '', note: '' });
      toast.success(t('adminFranchiseInterviewProposed'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseInterviewFailed'));
    } finally {
      endMutation();
    }
  }

  async function updateInterview(slotId, status) {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      const res = await axios.patch(`/franchise/applications/${selectedApplication.id}/interviews/${slotId}`, { status });
      if (!current()) return;
      setSelectedBundle(res.data);
      toast.success(t('adminFranchiseInterviewUpdated'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseInterviewFailed'));
    } finally {
      endMutation();
    }
  }

  async function reviewDocument(docId, status) {
    if (!selectedApplication) return;
    const reason = (docReasons[docId] || '').trim();
    if (status === 'rejected' && !reason) {
      toast.error(t('adminFranchiseReviewReasonPlaceholder'));
      return;
    }
    if (!startMutation()) return;
    try {
      const res = await axios.patch(`/franchise/applications/${selectedApplication.id}/documents/${docId}`, { status, reason });
      if (!current()) return;
      setSelectedBundle(res.data);
      setDocReasons((value) => ({ ...value, [docId]: '' }));
      toast.success(t('adminFranchiseDocumentReviewed'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseDocumentReviewFailed'));
    } finally {
      endMutation();
    }
  }

  // G12-A11 (D-656): mint the document download URL on click — the
  // bundle's read-time URL is 600s and stale by the time HQ clicks.
  // The blank window opens in the click handler so the popup blocker
  // does not swallow the navigation after the fetch.
  async function downloadDocument(doc) {
    if(!selectedApplication||documentDownload.current||!current())return;
    const applicationId=String(selectedApplication.id),controller=new AbortController();
    documentDownload.current=controller;
    const active=()=>current()&&String(selectedRef.current)===applicationId&&documentDownload.current===controller;
    try{
      await downloadFranchiseDocument({get:(...args)=>axios.get(...args),path:`/franchise/applications/${applicationId}/documents/${doc.id}/download-url`,
        document:doc,current:active,signal:controller.signal});
    }catch(err){if(active())toast.error(err?.response?.data?.error||t('adminFranchiseDocumentDownloadFailed'));}
    finally{if(documentDownload.current===controller)documentDownload.current=null;}
  }

  async function sendFollowup() {
    if (!selectedApplication || !followupText.trim()) return;
    if (!startMutation()) return;
    try {
      const res = await axios.post(`/franchise/applications/${selectedApplication.id}/followup`, { body: followupText.trim() });
      if (!current()) return;
      setSelectedBundle(res.data);
      setFollowupText('');
      toast.success(t('adminFranchiseFollowupSent'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseNoteFailed'));
    } finally {
      endMutation();
    }
  }

  // Group 12 Slice 3b (607): HQ adds/removes boundary areas. The
  // exclusivity flag stays on the agreement form; areas are the list.
  async function addArea() {
    if (!selectedApplication || !areaForm.country.trim()) return;
    if (!startMutation()) return;
    try {
      const res = await axios.post(`/franchise/applications/${selectedApplication.id}/areas`, {
        country: areaForm.country.trim().toUpperCase(),
        region: areaForm.region.trim(),
        city: areaForm.city.trim(),
        area_type: areaForm.area_type,
      });
      if (!current()) return;
      setSelectedBundle(res.data);
      setAreaForm({ country: '', region: '', city: '', area_type: 'included' });
      toast.success(t('adminFranchiseAreaAdded'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseAreaFailed'));
    } finally {
      endMutation();
    }
  }

  async function removeArea(areaId) {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      const res = await axios.delete(`/franchise/applications/${selectedApplication.id}/areas/${areaId}`);
      if (!current()) return;
      setSelectedBundle(res.data);
      toast.success(t('adminFranchiseAreaRemoved'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseAreaFailed'));
    } finally {
      endMutation();
    }
  }

  // Group 12 Slice 3b (609): HQ manages the launch plan steps.
  async function addPlanStep() {
    if (!selectedApplication || !planForm.title.trim()) return;
    if (!startMutation()) return;
    try {
      const res = await axios.post(`/franchise/applications/${selectedApplication.id}/launch-plan`, {
        title: planForm.title.trim(),
        description: planForm.description.trim(),
        due_date: planForm.due_date || undefined,
        owner_role: planForm.owner_role,
      });
      if (!current()) return;
      setSelectedBundle(res.data);
      setPlanForm({ title: '', description: '', due_date: '', owner_role: 'operator' });
      toast.success(t('adminFranchiseLaunchPlanAdded'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseLaunchPlanFailed'));
    } finally {
      endMutation();
    }
  }

  async function updatePlanStep(stepId, payload) {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      const res = await axios.patch(`/franchise/applications/${selectedApplication.id}/launch-plan/${stepId}`, payload);
      if (!current()) return;
      setSelectedBundle(res.data);
      toast.success(t('adminFranchiseLaunchPlanUpdated'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseLaunchPlanFailed'));
    } finally {
      endMutation();
    }
  }

  async function removePlanStep(stepId) {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      const res = await axios.delete(`/franchise/applications/${selectedApplication.id}/launch-plan/${stepId}`);
      if (!current()) return;
      setSelectedBundle(res.data);
      toast.success(t('adminFranchiseLaunchPlanRemoved'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseLaunchPlanFailed'));
    } finally {
      endMutation();
    }
  }

  // Group 12 Slice 3c (611): HQ adds locations and their launch milestones.
  async function addLocation() {
    if (!selectedApplication || !locationForm.name.trim()) return;
    if (!startMutation()) return;
    try {
      const res = await axios.post(`/franchise/applications/${selectedApplication.id}/locations`, {
        name: locationForm.name.trim(),
        city: locationForm.city.trim(),
        region: locationForm.region.trim(),
        country: locationForm.country.trim().toUpperCase() || undefined,
      });
      if (!current()) return;
      setSelectedBundle(res.data);
      setLocationForm({ name: '', city: '', region: '', country: '' });
      toast.success(t('adminFranchiseLocationAdded'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseLocationFailed'));
    } finally {
      endMutation();
    }
  }

  async function addMilestone() {
    if (!selectedApplication || !milestoneForm.location_id || !milestoneForm.title.trim()) return;
    if (!startMutation()) return;
    try {
      const res = await axios.post(`/franchise/applications/${selectedApplication.id}/locations/${milestoneForm.location_id}/milestones`, {
        title: milestoneForm.title.trim(),
        due_date: milestoneForm.due_date || undefined,
        owner_role: milestoneForm.owner_role,
        launch_plan_step_id: milestoneForm.launch_plan_step_id || undefined,
      });
      if (!current()) return;
      setSelectedBundle(res.data);
      setMilestoneForm({ location_id: '', title: '', due_date: '', owner_role: 'operator', launch_plan_step_id: '' });
      toast.success(t('adminFranchiseMilestoneAdded'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseMilestoneFailed'));
    } finally {
      endMutation();
    }
  }

  async function updateMilestone(locationId, milestoneId, payload) {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      const res = await axios.patch(`/franchise/applications/${selectedApplication.id}/locations/${locationId}/milestones/${milestoneId}`, payload);
      if (!current()) return;
      setSelectedBundle(res.data);
      toast.success(t('adminFranchiseMilestoneUpdated'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseMilestoneFailed'));
    } finally {
      endMutation();
    }
  }

  async function removeMilestone(locationId, milestoneId) {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      const res = await axios.delete(`/franchise/applications/${selectedApplication.id}/locations/${locationId}/milestones/${milestoneId}`);
      if (!current()) return;
      setSelectedBundle(res.data);
      toast.success(t('adminFranchiseMilestoneRemoved'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseMilestoneFailed'));
    } finally {
      endMutation();
    }
  }

  // Group 12 Slice 3c (613): HQ records a readiness review — the only
  // path that moves readiness to `ready`.
  async function submitReadinessReview() {
    if (!selectedApplication) return;
    if (reviewForm.outcome === 'changes_requested' && !reviewForm.notes.trim()) {
      toast.error(t('adminFranchiseReadinessReviewNotesRequired'));
      return;
    }
    if (!startMutation()) return;
    try {
      const res = await axios.post(`/franchise/applications/${selectedApplication.id}/readiness-review`, {
        outcome: reviewForm.outcome,
        notes: reviewForm.notes.trim() || undefined,
      });
      if (!current()) return;
      setSelectedBundle(res.data);
      setReviewForm({ outcome: 'passed', notes: '' });
      toast.success(t('adminFranchiseReadinessReviewRecorded'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseReadinessReviewFailed'));
    } finally {
      endMutation();
    }
  }

  // Group 12 Slice 3c (614): HQ updates a location's service
  // availability checklist and launches a location.
  async function saveLocationService(locationId, body) {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      const res = await axios.post(`/franchise/applications/${selectedApplication.id}/locations/${locationId}/services`, body);
      if (!current()) return;
      setSelectedBundle(res.data);
      toast.success(t('adminFranchiseServiceSaved'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseServiceFailed'));
      throw err;
    } finally {
      endMutation();
    }
  }

  async function launchLocation(locationId) {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      const res = await axios.post(`/franchise/applications/${selectedApplication.id}/locations/${locationId}/launch`);
      if (!current()) return;
      setSelectedBundle(res.data);
      toast.success(t('adminFranchiseLocationLaunched'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseLocationLaunchFailed'));
    } finally {
      endMutation();
    }
  }

  // Group 12 Slice 3d (616): HQ invites someone to the territory by
  // email, and cancels an outstanding invite.
  async function inviteTerritoryMember(body) {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      const res = await axios.post(`/franchise/applications/${selectedApplication.id}/invitations`, body);
      if (!current()) return;
      setSelectedBundle(res.data);
      toast.success(t('adminFranchiseTerritoryInviteSent'));
      return { token: res.data.new_invite_token, email: body.email };
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseTerritoryInviteFailed'));
      throw err;
    } finally {
      endMutation();
    }
  }

  async function cancelTerritoryInvite(inviteId) {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      const res = await axios.post(`/franchise/applications/${selectedApplication.id}/invitations/${inviteId}/cancel`);
      if (!current()) return;
      setSelectedBundle(res.data);
      toast.success(t('adminFranchiseTerritoryInviteCancelled'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseTerritoryInviteFailed'));
    } finally {
      endMutation();
    }
  }

  // Group 12 Slice 3d (617): the territory members HQ can pick a
  // location manager from — the operator, accepted invitees, and the
  // opening-team helpers. Deduped by user id.
  const [managerPick, setManagerPick] = useState({});
  function territoryMembers() {
    if (!selectedBundle) return [];
    const byId = new Map();
    const app = selectedBundle.application || {};
    if (app.owner_user_id) {
      byId.set(app.owner_user_id, {
        user_id: app.owner_user_id,
        name: [app.owner_first_name, app.owner_last_name].filter(Boolean).join(' ') || app.owner_email || app.owner_user_id,
        email: app.owner_email || '',
      });
    }
    (selectedBundle.territory_invitations || [])
      .filter((invite) => invite.status === 'accepted' && invite.invitee_user_id)
      .forEach((invite) => {
        if (!byId.has(invite.invitee_user_id)) {
          byId.set(invite.invitee_user_id, { user_id: invite.invitee_user_id, name: invite.email, email: invite.email });
        }
      });
    const teams = [
      ...(selectedBundle.opening_team || []),
      ...((selectedBundle.locations || []).flatMap((location) => location.opening_team || [])),
    ];
    teams.forEach((member) => {
      if (member.helper_user_id && !byId.has(member.helper_user_id)) {
        byId.set(member.helper_user_id, {
          user_id: member.helper_user_id,
          name: [member.helper_first_name, member.helper_last_name].filter(Boolean).join(' ') || member.helper_email,
          email: member.helper_email || '',
        });
      }
    });
    return [...byId.values()];
  }

  async function assignLocationManager(locationId) {
    if (!selectedApplication) return;
    const managerUserId = managerPick[locationId];
    if (!managerUserId) return;
    if (!startMutation()) return;
    try {
      const res = await axios.post(`/franchise/applications/${selectedApplication.id}/locations/${locationId}/manager`, { manager_user_id: managerUserId });
      if (!current()) return;
      setSelectedBundle(res.data);
      toast.success(t('adminFranchiseLocationManagerAssigned'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseLocationManagerFailed'));
    } finally {
      endMutation();
    }
  }

  async function removeLocationManager(locationId) {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      const res = await axios.delete(`/franchise/applications/${selectedApplication.id}/locations/${locationId}/manager`);
      if (!current()) return;
      setSelectedBundle(res.data);
      toast.success(t('adminFranchiseLocationManagerRemoved'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseLocationManagerFailed'));
    } finally {
      endMutation();
    }
  }

  // Group 12 Slice 3d (618): HQ assigns training to a territory member,
  // marks it complete, and removes assignments.
  async function assignTraining(body) {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      const res = await axios.post(`/franchise/applications/${selectedApplication.id}/training`, body);
      if (!current()) return;
      setSelectedBundle(res.data);
      toast.success(t('adminFranchiseTrainingAssigned'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseTrainingFailed'));
      throw err;
    } finally {
      endMutation();
    }
  }

  async function completeTraining(assignmentId) {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      const res = await axios.post(`/franchise/applications/${selectedApplication.id}/training/${assignmentId}/complete`);
      if (!current()) return;
      setSelectedBundle(res.data);
      toast.success(t('adminFranchiseTrainingCompleted'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseTrainingFailed'));
    } finally {
      endMutation();
    }
  }

  async function removeTraining(assignmentId) {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      const res = await axios.delete(`/franchise/applications/${selectedApplication.id}/training/${assignmentId}`);
      if (!current()) return;
      setSelectedBundle(res.data);
      toast.success(t('adminFranchiseTrainingRemoved'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseTrainingFailed'));
    } finally {
      endMutation();
    }
  }

  // Group 12 Slice 3d (620): HQ posts and removes territory announcements.
  async function postAnnouncement(body) {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      const res = await axios.post(`/franchise/applications/${selectedApplication.id}/announcements`, body);
      if (!current()) return;
      setSelectedBundle(res.data);
      toast.success(t('adminFranchiseAnnouncementPosted'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseAnnouncementFailed'));
      throw err;
    } finally {
      endMutation();
    }
  }

  async function deleteAnnouncement(announcementId) {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      const res = await axios.delete(`/franchise/applications/${selectedApplication.id}/announcements/${announcementId}`);
      if (!current()) return;
      setSelectedBundle(res.data);
      toast.success(t('adminFranchiseAnnouncementRemoved'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseAnnouncementFailed'));
    } finally {
      endMutation();
    }
  }

  // Group 12 Slice 3e (621): HQ curates the franchise standards library —
  // a Learn guide becomes a standard for this territory, or franchise-wide
  // (every territory). A franchise-wide curate returns the wide list, so
  // the bundle is reloaded to show it.
  async function curateStandard(body) {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      if (body.scope === 'franchise') {
        await axios.post('/franchise/standards', { guide_id: body.guide_id });
        await loadDetail(selectedApplication.id);
      } else {
        const res = await axios.post(`/franchise/applications/${selectedApplication.id}/standards`, { guide_id: body.guide_id });
        if (!current()) return;
      setSelectedBundle(res.data);
      }
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseLoadFailed'));
      throw err;
    } finally {
      endMutation();
    }
  }

  async function removeStandard(standard) {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      if (standard.scope === 'franchise') {
        await axios.delete(`/franchise/standards/${standard.id}`);
        await loadDetail(selectedApplication.id);
      } else {
        const res = await axios.delete(`/franchise/applications/${selectedApplication.id}/standards/${standard.id}`);
        if (!current()) return;
      setSelectedBundle(res.data);
      }
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseLoadFailed'));
    } finally {
      endMutation();
    }
  }

  // Group 12 Slice 3e (622): HQ publishes a new version of a standard —
  // the policy-change event members must acknowledge (and 625 reminds
  // about). A franchise-wide publish returns the wide list, so the
  // bundle is reloaded to show it.
  async function publishStandardVersion(standard) {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      if (standard.scope === 'franchise') {
        await axios.post(`/franchise/standards/${standard.id}/version`);
        await loadDetail(selectedApplication.id);
      } else {
        const res = await axios.post(`/franchise/applications/${selectedApplication.id}/standards/${standard.id}/version`);
        if (!current()) return;
      setSelectedBundle(res.data);
      }
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseLoadFailed'));
    } finally {
      endMutation();
    }
  }

  // Group 12 Slice 3e (625): HQ re-sends the policy change reminder for
  // a standard, now — an explicit HQ action that bypasses the daily 24h
  // dedupe. A franchise-wide remind returns the wide list, so the
  // bundle is reloaded to show it.
  async function remindStandard(standard) {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      if (standard.scope === 'franchise') {
        await axios.post(`/franchise/standards/${standard.id}/remind`);
        await loadDetail(selectedApplication.id);
      } else {
        const res = await axios.post(`/franchise/applications/${selectedApplication.id}/standards/${standard.id}/remind`);
        if (!current()) return;
      setSelectedBundle(res.data);
      }
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseLoadFailed'));
    } finally {
      endMutation();
    }
  }

  // Group 12 Slice 3e (623): HQ uploads a brand asset for this territory
  // or franchise-wide (multipart FormData), and removes assets. A
  // franchise-wide upload returns the wide list, so the bundle is
  // reloaded to show it.
  async function uploadBrandAsset({ formData, scope }) {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      if (scope === 'franchise') {
        await axios.post('/franchise/brand-assets', formData);
        await loadDetail(selectedApplication.id);
      } else {
        const res = await axios.post(`/franchise/applications/${selectedApplication.id}/brand-assets`, formData);
        if (!current()) return;
      setSelectedBundle(res.data);
      }
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseLoadFailed'));
      throw err;
    } finally {
      endMutation();
    }
  }

  async function deleteBrandAsset(asset) {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      if (asset.scope === 'franchise') {
        await axios.delete(`/franchise/brand-assets/${asset.id}`);
        await loadDetail(selectedApplication.id);
      } else {
        const res = await axios.delete(`/franchise/applications/${selectedApplication.id}/brand-assets/${asset.id}`);
        if (!current()) return;
      setSelectedBundle(res.data);
      }
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseLoadFailed'));
    } finally {
      endMutation();
    }
  }

  async function updateChecklist(itemId, payload) {
    if (!selectedApplication || !startMutation()) return;
    try {
      const res = await axios.patch(`/franchise/applications/${selectedApplication.id}/checklist/${itemId}`, payload);
      setSelectedBundle(res.data);
      toast.success(t('adminFranchiseChecklistUpdated'));
      await loadApplications(selectedApplication.id);
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseChecklistFailed'));
    } finally { endMutation(); }
  }

  async function activateStore() {
    if (!selectedApplication) return;
    if (!startMutation()) return;
    try {
      const res = await axios.post(`/franchise/applications/${selectedApplication.id}/activate-store`, activationForm);
      if (!current()) return;
      setSelectedBundle(res.data);
      toast.success(t('adminFranchiseStoreActivated'));
      await loadApplications(selectedApplication.id);
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminFranchiseActivateFailed'));
    } finally {
      endMutation();
    }
  }

  return (
    <div className="frhq-workspace" style={pageShell}>
      <div style={{ maxWidth: 1500, margin: '0 auto', display: 'grid', gap: 22 }}>
        <section style={{ ...panel, padding: '28px 28px 24px', display: 'grid', gap: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 20, flexWrap: 'wrap' }}>
            <div style={{ maxWidth: 760 }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '7px 12px', borderRadius: 999, background: 'rgba(249, 115, 22, 0.13)', color: 'var(--frhq-accent)', fontSize: '0.82rem', fontWeight: 700 }}>
                <Globe size={14} />
                {t('adminFranchiseEyebrow')}
              </div>
              <h1 style={{ margin: '14px 0 10px', fontSize: 'clamp(1.6rem, 3vw, 2.3rem)', lineHeight: 1.05, color: 'var(--frhq-ink)' }}>
                {t('adminFranchiseTitle')}
              </h1>
              <p style={{ margin: 0, color: 'var(--frhq-muted)', fontSize: '1rem', lineHeight: 1.6 }}>
                {t('adminFranchiseSubtitle')}
              </p>
            </div>

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                disabled={saving} onClick={() => setShowCreate((value) => !value)}
                style={{ border: 'none', borderRadius: 8, background: 'var(--frhq-primary)', color: 'white', padding: '12px 18px', fontWeight: 700, display: 'inline-flex', gap: 8, alignItems: 'center', cursor: 'pointer' }}
              >
                <Plus size={16} />
                {t('adminFranchiseNewLead')}
              </button>
              <button
                type="button"
                disabled={saving || loading} onClick={() => loadApplications(selectedId)}
                style={{ border: '1px solid var(--frhq-border)', borderRadius: 8, background: 'var(--frhq-soft)', color: 'var(--frhq-ink)', padding: '12px 16px', fontWeight: 700, display: 'inline-flex', gap: 8, alignItems: 'center', cursor: 'pointer' }}
              >
                <RefreshCcw size={16} />
                {t('common.refresh')}
              </button>
            </div>
          </div>

          <p className="frhq-row-meta">{t('adminFranchiseMetricScope')}</p>
          <div className="frhq-metric-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: 14 }}>
            <MetricCard icon={Users} label={t('adminFranchiseLivePipeline')} value={loading || listError ? '—' : metrics.active} sublabel={t('adminFranchiseLivePipelineHint')} accent="rgba(59, 130, 246, 0.22)" />
            <MetricCard icon={Briefcase} label={t('adminFranchiseApproved')} value={loading || listError ? '—' : metrics.approved} sublabel={t('adminFranchiseApprovedHint')} accent="rgba(34, 197, 94, 0.2)" />
            <MetricCard icon={Building2} label={t('adminFranchiseLaunchedStores')} value={loading || listError ? '—' : metrics.launched} sublabel={t('adminFranchiseLaunchedStoresHint')} accent="rgba(16, 185, 129, 0.22)" />
            <MetricCard icon={ClipboardList} label={t('adminFranchiseTotalLeads')} value={loading || listError || pageInfo.total == null ? '—' : pageInfo.total} sublabel={t('adminFranchiseMatchingLeadsHint')} accent="rgba(249, 115, 22, 0.2)" />
          </div>

          {showCreate && (
            <form onSubmit={createApplication} style={{ ...panel, padding: 20, display: 'grid', gap: 14, borderRadius: 14 }}>
              <div style={{ fontSize: '1.05rem', fontWeight: 700, color: 'var(--frhq-ink)' }}>{t('adminFranchiseCreateLead')}</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 12 }}>
                <input style={fieldStyle} placeholder={t('adminFranchiseFirstName')} aria-label={t('adminFranchiseFirstName')} value={createForm.first_name} onChange={(e) => setCreateForm((v) => ({ ...v, first_name: e.target.value }))} />
                <input style={fieldStyle} placeholder={t('adminFranchiseLastName')} aria-label={t('adminFranchiseLastName')} value={createForm.last_name} onChange={(e) => setCreateForm((v) => ({ ...v, last_name: e.target.value }))} />
                <input style={fieldStyle} placeholder={t('adminFranchiseEmail')} aria-label={t('adminFranchiseEmail')} value={createForm.email} onChange={(e) => setCreateForm((v) => ({ ...v, email: e.target.value }))} />
                <input style={fieldStyle} placeholder={t('adminFranchisePhone')} aria-label={t('adminFranchisePhone')} value={createForm.phone} onChange={(e) => setCreateForm((v) => ({ ...v, phone: e.target.value }))} />
                <input style={fieldStyle} placeholder={t('adminFranchiseCountryCode')} aria-label={t('adminFranchiseCountryCode')} value={createForm.desired_country} onChange={(e) => setCreateForm((v) => ({ ...v, desired_country: e.target.value.toUpperCase() }))} />
                <input style={fieldStyle} placeholder={t('adminFranchiseRegion')} aria-label={t('adminFranchiseRegion')} value={createForm.desired_region} onChange={(e) => setCreateForm((v) => ({ ...v, desired_region: e.target.value }))} />
                <input style={fieldStyle} placeholder={t('adminFranchiseCity')} aria-label={t('adminFranchiseCity')} value={createForm.desired_city} onChange={(e) => setCreateForm((v) => ({ ...v, desired_city: e.target.value }))} />
                <input style={fieldStyle} placeholder={t('adminFranchiseLeadSource')} aria-label={t('adminFranchiseLeadSource')} value={createForm.lead_source} onChange={(e) => setCreateForm((v) => ({ ...v, lead_source: e.target.value }))} />
                <input style={fieldStyle} placeholder={t('adminFranchiseCurrentCompany')} aria-label={t('adminFranchiseCurrentCompany')} value={createForm.current_company_name} onChange={(e) => setCreateForm((v) => ({ ...v, current_company_name: e.target.value }))} />
                <input style={fieldStyle} placeholder={t('adminFranchiseDesiredBrand')} aria-label={t('adminFranchiseDesiredBrand')} value={createForm.desired_brand_name} onChange={(e) => setCreateForm((v) => ({ ...v, desired_brand_name: e.target.value }))} />
                <input style={fieldStyle} placeholder={t('adminFranchiseAvailableCapital')} aria-label={t('adminFranchiseAvailableCapital')} value={createForm.available_capital} onChange={(e) => setCreateForm((v) => ({ ...v, available_capital: e.target.value }))} />
                <input style={fieldStyle} placeholder={t('adminFranchiseLiquidCapital')} aria-label={t('adminFranchiseLiquidCapital')} value={createForm.liquid_capital} onChange={(e) => setCreateForm((v) => ({ ...v, liquid_capital: e.target.value }))} />
              </div>
              <textarea style={{ ...fieldStyle, minHeight: 90 }} placeholder={t('adminFranchiseTerritorySummary')} aria-label={t('adminFranchiseTerritorySummary')} value={createForm.territory_summary} onChange={(e) => setCreateForm((v) => ({ ...v, territory_summary: e.target.value }))} />
              <textarea style={{ ...fieldStyle, minHeight: 90 }} placeholder={t('adminFranchiseBusinessBackground')} aria-label={t('adminFranchiseBusinessBackground')} value={createForm.business_background} onChange={(e) => setCreateForm((v) => ({ ...v, business_background: e.target.value }))} />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button type="button" onClick={() => setShowCreate(false)} style={{ border: '1px solid var(--frhq-border)', borderRadius: 8, background: 'transparent', color: 'var(--frhq-muted)', padding: '11px 16px', cursor: 'pointer' }}>{t('common.close')}</button>
                <button type="submit" disabled={saving} style={{ border: 'none', borderRadius: 8, background: 'var(--frhq-primary)', color: 'white', padding: '11px 18px', fontWeight: 700, cursor: 'pointer' }}>{t('adminFranchiseCreateLeadButton')}</button>
              </div>
            </form>
          )}
        </section>

        <section className="frhq-workspace-grid">
          <div className="frhq-queue" style={{ ...panel, padding: 18, display: 'grid', gap: 14 }}>
            <div style={{ display: 'grid', gap: 12 }}>
              <SuggestDropdown
                id="franchise-hq-search"
                items={franchiseSuggestItems}
                value={search}
                onQueryChange={setSearch}
                onSelect={(item) => setSearch(item.title || '')}
                recentsKey="oxsteed_admin_franchise_hq_search_recents"
                placeholder={t('adminFranchiseSearchPlaceholder')} aria-label={t('adminFranchiseSearchPlaceholder')}
                ariaLabel={t('adminFranchiseSearchPlaceholder')}
                className="sd-admin-adaptive"
              />
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 10 }}>
                <select style={fieldStyle} aria-label={t('adminFranchiseAllStatuses')} value={filters.status} onChange={(e) => setFilters((v) => ({ ...v, status: e.target.value }))}>
                  <option value="">{t('adminFranchiseAllStatuses')}</option>
                  {STATUS_OPTIONS.map((value) => <option key={value} value={value}>{formatLabel(value, t)}</option>)}
                </select>
                <input style={fieldStyle} placeholder={t('adminFranchiseCountry')} aria-label={t('adminFranchiseCountry')} value={filters.country} onChange={(e) => setFilters((v) => ({ ...v, country: e.target.value.toUpperCase() }))} />
                <select style={fieldStyle} aria-label={t('adminFranchiseAllAgreements')} value={filters.agreement_status} onChange={(e) => setFilters((v) => ({ ...v, agreement_status: e.target.value }))}>
                  <option value="">{t('adminFranchiseAllAgreements')}</option>
                  {AGREEMENT_OPTIONS.map((value) => <option key={value} value={value}>{formatLabel(value, t)}</option>)}
                </select>
              </div>
              <button type="button" className="frhq-secondary" disabled={saving || loading} onClick={() => loadApplications(undefined, 1, true)}>
                {t('adminFranchiseApplyFilters')}
              </button>
            </div>

            <div className="frhq-queue-list" style={{ display: 'grid', gap: 12 }}>
              {loading ? (
                <div role="status" style={{ color: 'var(--frhq-muted)' }}>{t('adminFranchiseLoadingPipeline')}</div>
              ) : listError ? (
                <div className="frhq-panel" role="alert">{t('adminFranchiseLoadFailed')} <button type="button" className="frhq-btn-primary" onClick={() => loadApplications()}>{t('common.refresh')}</button></div>
              ) : applications.length ? (
                applications.map((item) => (
                  <FranchiseRow key={item.id} item={item} isActive={item.id === selectedId} disabled={saving} onClick={() => { if (mutationLock.current) return; setSelection(item.id); loadDetail(item.id); }} />
                ))
              ) : (
                <div style={{ ...panel, padding: 20, textAlign: 'center', color: 'var(--frhq-muted)' }}>
                  {t('adminFranchiseNoMatches')}
                </div>
              )}
            </div>
            {!loading && !listError && pageInfo.total != null && (
              <div className="frhq-queue-pagination">
                <p className="frhq-row-meta">{t('adminFranchiseRoyaltyFailures.pagination', {from: applications.length ? (pageInfo.page - 1) * pageInfo.limit + 1 : 0, to: applications.length ? (pageInfo.page - 1) * pageInfo.limit + applications.length : 0, total:pageInfo.total})}</p>
                <div className="frhq-row-actions">
                  <button type="button" className="frhq-secondary" disabled={saving || pageInfo.page <= 1} onClick={() => loadApplications(undefined,pageInfo.page-1)}>{t('adminFranchiseRoyaltyFailures.previous')}</button>
                  <button type="button" className="frhq-secondary" disabled={saving || pageInfo.page >= pageInfo.pages} onClick={() => loadApplications(undefined,pageInfo.page+1)}>{t('adminFranchiseRoyaltyFailures.next')}</button>
                </div>
              </div>
            )}
          </div>

          <div className="frhq-detail" style={{ display: 'grid', gap: 18 }}>
            {detailError ? <div className="frhq-panel" role="alert"><p>{t('adminFranchiseDetailFailed')}</p><button type="button" className="frhq-btn-primary" onClick={() => loadDetail(selectedId)}>{t('common.refresh')}</button></div> : detailLoading ? <div className="frhq-panel" role="status">{t('adminFranchiseLoadingWorkspace')}</div> : !selectedApplication ? (
              <div style={{ ...panel, padding: 36, textAlign: 'center', color: 'var(--frhq-muted)' }}>
                {t('adminFranchiseSelectPrompt')}
              </div>
            ) : detailLoading || !editForm || !agreementForm ? (
              <div style={{ ...panel, padding: 36, color: 'var(--frhq-muted)' }}>{t('adminFranchiseLoadingWorkspace')}</div>
            ) : (
              <div key={selectedApplication.id} className="frhq-detail-sections">
                <section style={{ ...panel, padding: 24, display: 'grid', gap: 18 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 20, flexWrap: 'wrap' }}>
                    <div style={{ display: 'grid', gap: 8 }}>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ padding: '6px 11px', borderRadius: 999, background: 'rgba(249, 115, 22, 0.14)', color: 'var(--frhq-accent)', fontSize: '0.78rem', fontWeight: 700 }}>{formatLabel(selectedApplication.status, t)}</span>
                        <span style={{ padding: '6px 11px', borderRadius: 999, background: 'rgba(16, 185, 129, 0.14)', color: 'var(--frhq-success)', fontSize: '0.78rem', fontWeight: 700 }}>{t('adminFranchiseAgreementBadge', { status: formatLabel(selectedApplication.agreement_status, t) })}</span>
                        <span style={{ padding: '6px 11px', borderRadius: 999, background: 'rgba(59, 130, 246, 0.16)', color: 'var(--frhq-info)', fontSize: '0.78rem', fontWeight: 700 }}>{selectedApplication.desired_country}{selectedApplication.desired_region ? ` · ${selectedApplication.desired_region}` : ''}</span>
                      </div>
                      <h2 style={{ margin: 0, fontSize: 'clamp(1.35rem, 2.5vw, 1.8rem)', color: 'var(--frhq-ink)' }}>
                        {selectedApplication.desired_brand_name || selectedApplication.current_company_name || `${selectedApplication.first_name} ${selectedApplication.last_name}`}
                      </h2>
                      <div style={{ color: 'var(--frhq-muted)', fontSize: '0.95rem' }}>
                        {selectedApplication.first_name} {selectedApplication.last_name} · {selectedApplication.email}{selectedApplication.phone ? ` · ${selectedApplication.phone}` : ''}
                      </div>
                    </div>

                    <div style={{ ...panel, padding: 16, borderRadius: 12, minWidth: 'min(100%, 200px)' }}>
                      <div style={{ color: 'var(--frhq-muted)', fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.08em' }}>{t('adminFranchiseLaunchProgress')}</div>
                      <div style={{ marginTop: 6, fontSize: '1.9rem', fontWeight: 700 }}>{Number(selectedApplication.checklist_total) > 0 && selectedApplication.checklist_completed != null ? `${Math.min(100, Math.max(0, Math.round((selectedApplication.checklist_completed / selectedApplication.checklist_total) * 100)))}%` : '—'}</div>
                      <div style={{ color: 'var(--frhq-muted)', fontSize: '0.88rem', marginTop: 4 }}>
                        {selectedApplication.checklist_completed != null && selectedApplication.checklist_total != null ? t('adminFranchiseStepsComplete', { completed: selectedApplication.checklist_completed, total: selectedApplication.checklist_total }) : '—'}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 170px), 1fr))', gap: 12 }}>
                    <MetricCard icon={MapPin} label={t('adminFranchiseTerritory')} value={selectedApplication.desired_city || selectedApplication.desired_region || selectedApplication.desired_country} sublabel={selectedApplication.territory_summary || t('adminFranchiseTerritoryFallback')} accent="rgba(59, 130, 246, 0.18)" />
                    <MetricCard icon={DollarSign} label={t('adminFranchiseCapital')} value={selectedApplication.available_capital_cents != null ? formatCapital(selectedApplication.available_capital_cents, selectedApplication.capital_currency) : t('adminFranchiseTbd')} sublabel={selectedApplication.liquid_capital_cents != null ? t('adminFranchiseLiquidAmount', { amount: formatCapital(selectedApplication.liquid_capital_cents, selectedApplication.capital_currency) }) : t('adminFranchiseLiquidityMissing')} accent="rgba(16, 185, 129, 0.18)" />
                    <MetricCard icon={Users} label={t('adminFranchiseOwner')} value={selectedApplication.owner_email || selectedApplication.owner_user_id || t('adminFranchiseUnassigned')} sublabel={selectedApplication.owner_user_id ? t('adminFranchiseOwnerLinked') : t('adminFranchiseAssignOwner')} accent="rgba(168, 85, 247, 0.18)" />
                    <MetricCard icon={Building2} label={t('adminFranchiseStoreLink')} value={selectedApplication.linked_business_name || selectedApplication.linked_business_id || t('adminFranchiseNotLaunched')} sublabel={selectedApplication.linked_business_id ? t('adminFranchiseBusinessRef', { id: selectedApplication.linked_business_id }) : t('adminFranchiseNoStore')} accent="rgba(249, 115, 22, 0.18)" />
                  </div>
                </section>

                {/* G12-C1 (D-1921): a pending maker-checker launch request
                    is visible here with the requester and timestamp, and a
                    second admin approves it through the existing review
                    endpoint. The requester sees a wait note, not the
                    button — the server would 409 them anyway. */}
                {selectedApplication.launch_requested_by && selectedApplication.status !== 'launched' && (
                  <section className="frhq-launch-banner">
                    <div className="frhq-launch-banner-copy">
                      <div className="frhq-launch-banner-title">{t('adminFranchiseLaunchRequested')}</div>
                      <div className="frhq-launch-banner-text">
                        {t('adminFranchiseLaunchRequestedBy', {
                          email: selectedApplication.launch_requested_by_email || selectedApplication.launch_requested_by,
                          date: selectedApplication.launch_requested_at ? new Date(selectedApplication.launch_requested_at).toLocaleString() : t('adminFranchiseNotRecorded'),
                        })}
                      </div>
                      {String(me?.id || '') === String(selectedApplication.launch_requested_by) && (
                        <div className="frhq-launch-banner-note">{t('adminFranchiseLaunchAwaitingSecond')}</div>
                      )}
                    </div>
                    {me?.id && String(me.id) !== String(selectedApplication.launch_requested_by) && (
                      <button type="button" disabled={saving} onClick={approveLaunch} className="frhq-btn-primary">
                        {t('adminFranchiseApproveLaunch')}
                      </button>
                    )}
                  </section>
                )}

                <nav className="frhq-section-nav" aria-label={t('adminFranchiseWorkspaceNavigation')}>
                  {[['review','adminFranchiseHqReview'],['checklist','adminFranchiseLaunchChecklist'],['operations','adminFranchiseInterviewTitle'],['territory','adminFranchiseTerritory']].map(([key,label]) => (
                    <button key={key} type="button" aria-current={selectedSection === key ? 'location' : undefined} onClick={() => { setSelectedSection(key); document.getElementById(`frhq-${key}`)?.scrollIntoView({ block: 'start' }); }}>{t(label)}</button>
                  ))}
                </nav>
                <section className="frhq-two-column" id="frhq-review">
                  <div style={{ ...panel, padding: 22, display: 'grid', gap: 14 }}>
                    <div style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--frhq-ink)' }}>{t('adminFranchiseHqReview')}</div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 170px), 1fr))', gap: 12 }}>
                      <select style={fieldStyle} value={editForm.status} onChange={(e) => setEditForm((v) => ({ ...v, status: e.target.value }))}>
                        {STATUS_OPTIONS
                          .filter((value) => !['rejected', 'archived'].includes(selectedApplication.status)
                            || !['approved', 'launched'].includes(value))
                          .map((value) => <option key={value} value={value}>{formatLabel(value, t)}</option>)}
                      </select>
                      <input style={fieldStyle} placeholder={t('adminFranchiseOwnerUuid')} aria-label={t('adminFranchiseOwnerUuid')} value={editForm.owner_user_id} onChange={(e) => setEditForm((v) => ({ ...v, owner_user_id: e.target.value }))} />
                      <select style={fieldStyle} value={editForm.training_status} onChange={(e) => setEditForm((v) => ({ ...v, training_status: e.target.value }))}>
                        {TRAINING_OPTIONS.map((value) => <option key={value} value={value}>{formatLabel(value, t)}</option>)}
                      </select>
                      <select style={fieldStyle} value={editForm.launch_readiness_status} onChange={(e) => setEditForm((v) => ({ ...v, launch_readiness_status: e.target.value }))}>
                        {editForm.launch_readiness_status === 'ready' && (
                          <option value="ready">{formatLabel('ready', t)}</option>
                        )}
                        {READINESS_OPTIONS.map((value) => <option key={value} value={value}>{formatLabel(value, t)}</option>)}
                      </select>
                      <input style={fieldStyle} placeholder={t('adminFranchiseCountry')} aria-label={t('adminFranchiseCountry')} value={editForm.desired_country} onChange={(e) => setEditForm((v) => ({ ...v, desired_country: e.target.value.toUpperCase() }))} />
                      <input style={fieldStyle} placeholder={t('adminFranchiseRegion')} aria-label={t('adminFranchiseRegion')} value={editForm.desired_region} onChange={(e) => setEditForm((v) => ({ ...v, desired_region: e.target.value }))} />
                      <input style={fieldStyle} placeholder={t('adminFranchiseCity')} aria-label={t('adminFranchiseCity')} value={editForm.desired_city} onChange={(e) => setEditForm((v) => ({ ...v, desired_city: e.target.value }))} />
                      <input style={fieldStyle} placeholder={t('adminFranchisePreferredStoreCount')} aria-label={t('adminFranchisePreferredStoreCount')} value={editForm.preferred_store_count} onChange={(e) => setEditForm((v) => ({ ...v, preferred_store_count: e.target.value }))} />
                      <input style={{ ...fieldStyle, gridColumn: '1 / -1' }} placeholder={t('adminFranchiseDesiredBrandName')} aria-label={t('adminFranchiseDesiredBrandName')} value={editForm.desired_brand_name} onChange={(e) => setEditForm((v) => ({ ...v, desired_brand_name: e.target.value }))} />
                      <input style={{ ...fieldStyle, gridColumn: '1 / -1' }} placeholder={t('adminFranchiseCurrentCompanyName')} aria-label={t('adminFranchiseCurrentCompanyName')} value={editForm.current_company_name} onChange={(e) => setEditForm((v) => ({ ...v, current_company_name: e.target.value }))} />
                    </div>
                    {/* Group 12 Slice 3c (613): `ready` is set by a passed
                        readiness review, not from this form. */}
                    <div className="frhq-row-meta">{t('adminFranchiseReadinessViaReview')}</div>
                    {['rejected', 'archived'].includes(selectedApplication.status)
                      && !['rejected', 'archived'].includes(editForm.status) && (
                      <>
                        <div className="frhq-row-meta">{t('adminFranchiseRestoreHint')}</div>
                        <input style={fieldStyle} placeholder={t('adminFranchiseRestoreReasonPlaceholder')} aria-label={t('adminFranchiseRestoreReasonPlaceholder')} value={restoreReason} onChange={(e) => setRestoreReason(e.target.value)} />
                      </>
                    )}
                    <textarea style={{ ...fieldStyle, minHeight: 90 }} placeholder={t('adminFranchiseTerritorySummary')} aria-label={t('adminFranchiseTerritorySummary')} value={editForm.territory_summary} onChange={(e) => setEditForm((v) => ({ ...v, territory_summary: e.target.value }))} />
                    <textarea style={{ ...fieldStyle, minHeight: 90 }} placeholder={t('adminFranchiseMarketAssessment')} aria-label={t('adminFranchiseMarketAssessment')} value={editForm.market_assessment} onChange={(e) => setEditForm((v) => ({ ...v, market_assessment: e.target.value }))} />
                    <textarea style={{ ...fieldStyle, minHeight: 90 }} placeholder={t('adminFranchiseHqRecommendation')} aria-label={t('adminFranchiseHqRecommendation')} value={editForm.hq_recommendation} onChange={(e) => setEditForm((v) => ({ ...v, hq_recommendation: e.target.value }))} />
                    <textarea style={{ ...fieldStyle, minHeight: 90 }} placeholder={t('adminFranchiseRiskNotes')} aria-label={t('adminFranchiseRiskNotes')} value={editForm.risk_notes} onChange={(e) => setEditForm((v) => ({ ...v, risk_notes: e.target.value }))} />
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                      <div style={{ color: 'var(--frhq-muted)', fontSize: '0.86rem' }}>
                        {t('adminFranchiseLastContact', { value: selectedApplication.last_contacted_at ? new Date(selectedApplication.last_contacted_at).toLocaleString() : t('adminFranchiseNotRecorded') })}
                      </div>
                      <div style={{ display: 'flex', gap: 10 }}>
                        <button type="button" onClick={() => setEditForm((v) => ({ ...v, touch_contacted_at: true }))} style={{ border: '1px solid var(--frhq-border)', borderRadius: 8, background: 'transparent', color: 'var(--frhq-muted)', padding: '10px 14px', cursor: 'pointer' }}>{t('adminFranchiseMarkContacted')}</button>
                        <button type="button" disabled={saving} onClick={saveApplication} style={{ border: 'none', borderRadius: 8, background: 'var(--frhq-primary)', color: 'white', padding: '10px 16px', fontWeight: 700, cursor: 'pointer' }}>{t('adminFranchiseSaveReview')}</button>
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'grid', gap: 18 }}>
                    <div style={{ ...panel, padding: 22, display: 'grid', gap: 12 }}>
                      <div style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--frhq-ink)' }}>{t('adminFranchiseAgreementPackage')}</div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 170px), 1fr))', gap: 12 }}>
                        <select style={fieldStyle} value={agreementForm.application_agreement_status} onChange={(e) => setAgreementForm((v) => ({ ...v, application_agreement_status: e.target.value }))}>
                          {AGREEMENT_OPTIONS.filter(value => value !== 'signed' || agreementForm.application_agreement_status === 'signed').map((value) => <option key={value} value={value} disabled={value === 'signed'}>{formatLabel(value, t)}</option>)}
                        </select>
                        <input style={fieldStyle} placeholder={t('adminFranchiseAgreementVersion')} aria-label={t('adminFranchiseAgreementVersion')} value={agreementForm.agreement_version} onChange={(e) => setAgreementForm((v) => ({ ...v, agreement_version: e.target.value }))} />
                        <input style={fieldStyle} placeholder={t('adminFranchiseInitialFeeCurrency', { currency: selectedBundle.agreement?.currency || t('adminFranchiseNotRecorded') })} inputMode="decimal" value={agreementForm.initial_fee} onChange={(e) => setAgreementForm((v) => ({ ...v, initial_fee: e.target.value }))} />
                        <input style={fieldStyle} type="number" min="0" max="10000" step="1" placeholder={t('adminFranchiseRoyalty')} aria-label={t('adminFranchiseRoyalty')} value={agreementForm.royalty_bps} onChange={(e) => setAgreementForm((v) => ({ ...v, royalty_bps: e.target.value }))} />
                        <input style={fieldStyle} type="number" min="0" max="10000" step="1" placeholder={t('adminFranchiseMarketingFee')} aria-label={t('adminFranchiseMarketingFee')} value={agreementForm.marketing_fee_bps} onChange={(e) => setAgreementForm((v) => ({ ...v, marketing_fee_bps: e.target.value }))} />
                        <input style={fieldStyle} placeholder={t('adminFranchiseTermYears')} aria-label={t('adminFranchiseTermYears')} value={agreementForm.term_years} onChange={(e) => setAgreementForm((v) => ({ ...v, term_years: e.target.value }))} />
                        <input style={{ ...fieldStyle, gridColumn: '1 / -1' }} placeholder={t('adminFranchiseAgreementUrl')} aria-label={t('adminFranchiseAgreementUrl')} value={agreementForm.document_url} onChange={(e) => setAgreementForm((v) => ({ ...v, document_url: e.target.value }))} />
                        <input style={fieldStyle} placeholder={t('adminFranchiseSignedByName')} aria-label={t('adminFranchiseSignedByName')} value={agreementForm.signed_by_name} readOnly />
                        <input style={fieldStyle} placeholder={t('adminFranchiseSignedByEmail')} aria-label={t('adminFranchiseSignedByEmail')} value={agreementForm.signed_by_email} readOnly />
                      </div>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--frhq-muted)', fontSize: '0.9rem' }}>
                        <input type="checkbox" checked={agreementForm.territory_exclusive} onChange={(e) => setAgreementForm((v) => ({ ...v, territory_exclusive: e.target.checked }))} />
                        {t('adminFranchiseExclusiveTerritory')}
                      </label>
                      <textarea style={{ ...fieldStyle, minHeight: 90 }} placeholder={t('adminFranchiseAgreementNotes')} aria-label={t('adminFranchiseAgreementNotes')} value={agreementForm.notes} onChange={(e) => setAgreementForm((v) => ({ ...v, notes: e.target.value }))} />
                      <button type="button" disabled={saving} onClick={saveAgreement} style={{ border: 'none', borderRadius: 8, background: 'var(--frhq-primary)', color: 'white', padding: '10px 16px', fontWeight: 700, cursor: 'pointer' }}>
                        {t('adminFranchiseSaveAgreement')}
                      </button>
                    </div>

                    <div style={{ ...panel, padding: 22, display: 'grid', gap: 12 }}>
                      <div style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--frhq-ink)' }}>{t('adminFranchiseActivateStore')}</div>
                      <div style={{ color: 'var(--frhq-muted)', fontSize: '0.9rem', lineHeight: 1.6 }}>
                        {t('adminFranchiseActivateText')}
                      </div>
                      <input style={fieldStyle} placeholder={t('adminFranchiseBusinessName')} aria-label={t('adminFranchiseBusinessName')} value={activationForm.business_name} onChange={(e) => setActivationForm((v) => ({ ...v, business_name: e.target.value }))} />
                      <input style={fieldStyle} placeholder={t('adminFranchiseBusinessType')} aria-label={t('adminFranchiseBusinessType')} value={activationForm.business_type} onChange={(e) => setActivationForm((v) => ({ ...v, business_type: e.target.value }))} />
                      <input style={fieldStyle} placeholder={t('adminFranchiseWebsite')} aria-label={t('adminFranchiseWebsite')} value={activationForm.website} onChange={(e) => setActivationForm((v) => ({ ...v, website: e.target.value }))} />
                      <textarea style={{ ...fieldStyle, minHeight: 84 }} placeholder={t('adminFranchiseOpeningDescription')} aria-label={t('adminFranchiseOpeningDescription')} value={activationForm.description} onChange={(e) => setActivationForm((v) => ({ ...v, description: e.target.value }))} />
                      <button
                        type="button"
                        disabled={saving || !selectedApplication.owner_user_id || !!selectedApplication.linked_business_id}
                        onClick={activateStore}
                        style={{ border: 'none', borderRadius: 8, background: selectedApplication.linked_business_id ? 'rgba(34, 197, 94, 0.25)' : 'var(--frhq-primary)', color: 'white', padding: '10px 16px', fontWeight: 700, cursor: selectedApplication.linked_business_id ? 'default' : 'pointer' }}
                      >
                        {selectedApplication.linked_business_id ? t('adminFranchiseAlreadyActivated') : t('adminFranchiseActivateButton')}
                      </button>
                      {!selectedApplication.owner_user_id && (
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--frhq-danger)', fontSize: '0.86rem' }}>
                          <AlertTriangle size={15} />
                          {t('adminFranchiseAssignOwnerNote')}
                        </div>
                      )}
                    </div>
                  </div>
                </section>

                <section className="frhq-two-column" id="frhq-checklist">
                  <div style={{ ...panel, padding: 22, display: 'grid', gap: 14 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--frhq-ink)' }}>{t('adminFranchiseLaunchChecklist')}</div>
                      <div style={{ color: 'var(--frhq-muted)', fontSize: '0.84rem' }}>{t('adminFranchiseItems', { count: selectedBundle.checklist.length })}</div>
                    </div>
                    <div style={{ display: 'grid', gap: 10 }}>
                      {selectedBundle.checklist.map((item) => (
                        <div key={item.id} style={{ border: '1px solid var(--frhq-border)', borderRadius: 12, padding: 14, display: 'grid', gap: 10, background: 'var(--frhq-soft)' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                            <div>
                              <div style={{ fontWeight: 700, color: 'var(--frhq-ink)' }}>{item.label}</div>
                              <div style={{ color: 'var(--frhq-muted)', fontSize: '0.84rem' }}>{item.owner_role || t('adminFranchiseUnassignedOwner')}</div>
                            </div>
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: item.status === 'completed' ? 'var(--frhq-success)' : 'var(--frhq-accent)', fontSize: '0.84rem', fontWeight: 700 }}>
                              {item.status === 'completed' ? <CheckCircle2 size={15} /> : <ClipboardList size={15} />}
                              {formatLabel(item.status, t)}
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                            {CHECKLIST_OPTIONS.map((status) => (
                              <button
                                key={status}
                                type="button"
                                disabled={saving} onClick={() => updateChecklist(item.id, { status })}
                                style={{
                                  border: item.status === status ? '1px solid rgba(249, 115, 22, 0.65)' : '1px solid var(--frhq-border)',
                                  borderRadius: 999,
                                  padding: '6px 10px',
                                  background: item.status === status ? 'rgba(249, 115, 22, 0.16)' : 'transparent',
                                  color: 'var(--frhq-ink)',
                                  fontSize: '0.75rem',
                                  cursor: 'pointer',
                                }}
                              >
                                {formatLabel(status, t)}
                              </button>
                            ))}
                          </div>
                          {item.notes ? <div style={{ color: 'var(--frhq-muted)', fontSize: '0.84rem' }}>{item.notes}</div> : null}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div style={{ display: 'grid', gap: 18 }}>
                    <div style={{ ...panel, padding: 22, display: 'grid', gap: 12 }}>
                      <div style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--frhq-ink)' }}>{t('adminFranchiseInternalNotes')}</div>
                      <textarea style={{ ...fieldStyle, minHeight: 92 }} placeholder={t('adminFranchiseNotesPlaceholder')} aria-label={t('adminFranchiseNotesPlaceholder')} value={noteText} onChange={(e) => setNoteText(e.target.value)} />
                      <div className="frhq-note-visibility">
                        <span>{t('adminFranchiseNoteVisibility')}</span>
                        <select className="frhq-field" value={noteVisibility} onChange={(e) => setNoteVisibility(e.target.value)}>
                          <option value="internal">{t('adminFranchiseNoteInternal')}</option>
                          <option value="shared">{t('adminFranchiseNoteShared')}</option>
                        </select>
                      </div>
                      <button type="button" disabled={saving || !noteText.trim()} onClick={addNote} style={{ border: 'none', borderRadius: 8, background: 'var(--frhq-primary)', color: 'white', padding: '10px 16px', fontWeight: 700, cursor: 'pointer' }}>{t('adminFranchiseAddNote')}</button>
                      <div style={{ display: 'grid', gap: 10, maxHeight: 260, overflowY: 'auto' }}>
                        {selectedBundle.notes.length ? selectedBundle.notes.map((note) => (
                          <div key={note.id} style={{ borderRadius: 16, padding: 14, background: 'var(--frhq-soft)', border: '1px solid var(--frhq-border)' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 8, color: 'var(--frhq-muted)', fontSize: '0.78rem' }}>
                              <span>{note.admin_email || t('adminFranchiseSystem')} · {note.visibility === 'shared' ? t('adminFranchiseNoteShared') : t('adminFranchiseNoteInternal')}</span>
                              <span>{new Date(note.created_at).toLocaleString()}</span>
                            </div>
                            <div style={{ color: 'var(--frhq-ink)', fontSize: '0.9rem', lineHeight: 1.55 }}>{note.note_text}</div>
                          </div>
                        )) : (
                          <div style={{ color: 'var(--frhq-muted)', fontSize: '0.88rem' }}>{t('adminFranchiseNoNotes')}</div>
                        )}
                      </div>
                    </div>

                    <div style={{ ...panel, padding: 22, display: 'grid', gap: 12 }}>
                      <div style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--frhq-ink)' }}>{t('adminFranchiseRecentActivity')}</div>
                      <div style={{ display: 'grid', gap: 10, maxHeight: 240, overflowY: 'auto' }}>
                        {selectedBundle.activity.length ? selectedBundle.activity.map((event) => (
                          <div key={event.id} style={{ borderRadius: 16, padding: 14, background: 'var(--frhq-soft)', border: '1px solid var(--frhq-border)' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 8, color: 'var(--frhq-muted)', fontSize: '0.78rem' }}>
                              <span>{formatLabel(event.event_type, t)}</span>
                              <span>{new Date(event.created_at).toLocaleString()}</span>
                            </div>
                            <div style={{ color: 'var(--frhq-ink)', fontSize: '0.9rem', lineHeight: 1.55 }}>{event.event_summary}</div>
                          </div>
                        )) : (
                          <div style={{ color: 'var(--frhq-muted)', fontSize: '0.88rem' }}>{t('adminFranchiseNoActivity')}</div>
                        )}
                      </div>
                    </div>
                  </div>
                </section>

                <section className="frhq-sections" id="frhq-operations">
                  <div className="frhq-panel">
                    <div className="frhq-panel-title">{t('adminFranchiseInterviewTitle')}</div>
                    <div className="frhq-form-grid">
                      <label className="frhq-label">
                        {t('adminFranchiseStartsAt')}
                        <input type="datetime-local" className="frhq-field" value={interviewForm.starts_at} onChange={(e) => setInterviewForm((v) => ({ ...v, starts_at: e.target.value }))} />
                      </label>
                      <label className="frhq-label">
                        {t('adminFranchiseEndsAt')}
                        <input type="datetime-local" className="frhq-field" value={interviewForm.ends_at} onChange={(e) => setInterviewForm((v) => ({ ...v, ends_at: e.target.value }))} />
                      </label>
                      <input className="frhq-field frhq-field-full" placeholder={t('adminFranchiseInterviewerName')} aria-label={t('adminFranchiseInterviewerName')} value={interviewForm.interviewer_name} onChange={(e) => setInterviewForm((v) => ({ ...v, interviewer_name: e.target.value }))} />
                      <textarea className="frhq-field frhq-field-full" placeholder={t('adminFranchiseInterviewNote')} aria-label={t('adminFranchiseInterviewNote')} value={interviewForm.note} onChange={(e) => setInterviewForm((v) => ({ ...v, note: e.target.value }))} />
                    </div>
                    <button type="button" className="frhq-btn-primary" disabled={saving || !interviewForm.starts_at} onClick={proposeInterview}>
                      {t('adminFranchiseProposeButton')}
                    </button>
                    <div className="frhq-list">
                      {(selectedBundle.interviews || []).length ? selectedBundle.interviews.map((slot) => (
                        <div key={slot.id} className="frhq-row">
                          <div>
                            <div className="frhq-row-title">
                              {new Date(slot.starts_at).toLocaleString()}
                              {slot.ends_at ? ` – ${new Date(slot.ends_at).toLocaleTimeString()}` : ''}
                            </div>
                            <div className="frhq-row-meta">
                              {slot.interviewer_name ? `${slot.interviewer_name} · ` : ''}{formatLabel(slot.status, t)}
                            </div>
                            {slot.note && <div className="frhq-row-meta">{slot.note}</div>}
                          </div>
                          <div className="frhq-row-actions">
                            {slot.status === 'booked' && (
                              <button type="button" className="frhq-btn-accept" disabled={saving} onClick={() => updateInterview(slot.id, 'completed')}>
                                {t('adminFranchiseCompleteInterview')}
                              </button>
                            )}
                            {['proposed', 'booked'].includes(slot.status) && (
                              <button type="button" className="frhq-btn-reject" disabled={saving} onClick={() => updateInterview(slot.id, 'cancelled')}>
                                {t('adminFranchiseCancelInterview')}
                              </button>
                            )}
                          </div>
                        </div>
                      )) : (
                        <div className="frhq-empty">{t('adminFranchiseNoInterviews')}</div>
                      )}
                    </div>
                  </div>

                  <div className="frhq-panel">
                    <div className="frhq-panel-title">{t('adminFranchiseDocumentsTitle')}</div>
                    <div className="frhq-list">
                      {(selectedBundle.documents || []).length ? selectedBundle.documents.map((doc) => (
                        <div key={doc.id} className="frhq-row">
                          <div>
                            <div className="frhq-row-title">{doc.file_name}</div>
                            <div className="frhq-row-meta">
                              {t(`dashboards.franchise.${{ identity: 'docIdentity', entity: 'docEntity', financials: 'docFinancials', territory_plan: 'docTerritoryPlan' }[doc.category] || 'docIdentity'}`)} · {formatLabel(doc.status, t)} · {new Date(doc.created_at).toLocaleString()}
                            </div>
                            {doc.review_reason && <div className="frhq-row-meta">{doc.review_reason}</div>}
                            {!doc.download_unavailable && (
                              <button type="button" className="frhq-link" onClick={() => downloadDocument(doc)}>
                                {t('adminFranchiseDownloadDocument')}
                              </button>
                            )}
                          </div>
                          <div className="frhq-doc-review">
                            <input
                              className="frhq-field"
                              placeholder={t('adminFranchiseReviewReasonPlaceholder')} aria-label={t('adminFranchiseReviewReasonPlaceholder')}
                              value={docReasons[doc.id] || ''}
                              onChange={(e) => setDocReasons((v) => ({ ...v, [doc.id]: e.target.value }))}
                            />
                            <div className="frhq-row-actions">
                              <button type="button" className="frhq-btn-accept" disabled={saving || doc.status === 'accepted'} onClick={() => reviewDocument(doc.id, 'accepted')}>
                                {t('adminFranchiseAcceptDocument')}
                              </button>
                              <button type="button" className="frhq-btn-reject" disabled={saving || doc.status === 'rejected'} onClick={() => reviewDocument(doc.id, 'rejected')}>
                                {t('adminFranchiseRejectDocument')}
                              </button>
                            </div>
                          </div>
                        </div>
                      )) : (
                        <div className="frhq-empty">{t('adminFranchiseNoDocuments')}</div>
                      )}
                    </div>
                  </div>

                  <div className="frhq-panel">
                    <div className="frhq-panel-title">{t('adminFranchiseFollowupTitle')}</div>
                    <div className="frhq-list">
                      {(selectedBundle.followup || []).length ? selectedBundle.followup.map((message) => (
                        <div key={message.id} className="frhq-row">
                          <div>
                            <div className="frhq-row-meta">
                              {message.author_role === 'admin' ? t('adminFranchiseFollowupFromHq') : t('adminFranchiseFollowupFromApplicant')} · {new Date(message.created_at).toLocaleString()}
                            </div>
                            <div className="frhq-row-body">{message.body}</div>
                          </div>
                        </div>
                      )) : (
                        <div className="frhq-empty">{t('adminFranchiseFollowupEmpty')}</div>
                      )}
                    </div>
                    <textarea
                      className="frhq-field"
                      placeholder={t('adminFranchiseFollowupPlaceholder')} aria-label={t('adminFranchiseFollowupPlaceholder')}
                      value={followupText}
                      onChange={(e) => setFollowupText(e.target.value)}
                    />
                    <button type="button" className="frhq-btn-primary" disabled={saving || !followupText.trim()} onClick={sendFollowup}>
                      {t('adminFranchiseFollowupSend')}
                    </button>
                  </div>

                  {/* Group 12 Slice 3b (607): assignment boundary — the
                      structured area list HQ edits; exclusivity lives on
                      the agreement form above. */}
                  <div className="frhq-panel">
                    <div className="frhq-panel-title">{t('adminFranchiseBoundaryTitle')}</div>
                    <div className="frhq-row-meta">
                      {selectedBundle.agreement?.territory_exclusive
                        ? t('adminFranchiseBoundaryExclusive')
                        : t('adminFranchiseBoundaryNonExclusive')}
                    </div>
                    <div className="frhq-list">
                      {(selectedBundle.territory_areas || []).length ? selectedBundle.territory_areas.map((area) => (
                        <div key={area.id} className="frhq-row">
                          <div>
                            <div className="frhq-row-title">
                              {[area.city, area.region, area.country].filter(Boolean).join(', ')}
                            </div>
                            <div className="frhq-row-meta">
                              {area.area_type === 'excluded' ? t('adminFranchiseAreaExcluded') : t('adminFranchiseAreaIncluded')}
                            </div>
                          </div>
                          <div className="frhq-row-actions">
                            <button type="button" className="frhq-btn-reject" disabled={saving} onClick={() => removeArea(area.id)}>
                              {t('adminFranchiseRemoveArea')}
                            </button>
                          </div>
                        </div>
                      )) : (
                        <div className="frhq-empty">{t('adminFranchiseBoundaryEmpty')}</div>
                      )}
                    </div>
                    <div className="frhq-form-grid">
                      <input
                        className="frhq-field"
                        placeholder={t('adminFranchiseAreaCountry')} aria-label={t('adminFranchiseAreaCountry')}
                        value={areaForm.country}
                        onChange={(e) => setAreaForm((v) => ({ ...v, country: e.target.value.toUpperCase() }))}
                      />
                      <input
                        className="frhq-field"
                        placeholder={t('adminFranchiseAreaRegion')} aria-label={t('adminFranchiseAreaRegion')}
                        value={areaForm.region}
                        onChange={(e) => setAreaForm((v) => ({ ...v, region: e.target.value }))}
                      />
                      <input
                        className="frhq-field"
                        placeholder={t('adminFranchiseAreaCity')} aria-label={t('adminFranchiseAreaCity')}
                        value={areaForm.city}
                        onChange={(e) => setAreaForm((v) => ({ ...v, city: e.target.value }))}
                      />
                      <select
                        className="frhq-field"
                        value={areaForm.area_type}
                        onChange={(e) => setAreaForm((v) => ({ ...v, area_type: e.target.value }))}
                      >
                        <option value="included">{t('adminFranchiseAreaIncluded')}</option>
                        <option value="excluded">{t('adminFranchiseAreaExcluded')}</option>
                      </select>
                    </div>
                    <button type="button" className="frhq-btn-primary" disabled={saving || !areaForm.country.trim()} onClick={addArea}>
                      {t('adminFranchiseAddArea')}
                    </button>
                  </div>

                  {/* Group 12 Slice 3b (609): territory launch plan — HQ
                      manages steps; the operator updates step status. */}
                  <div className="frhq-panel">
                    <div className="frhq-panel-title">{t('adminFranchiseLaunchPlanTitle')}</div>
                    <div className="frhq-row-meta">
                      {t('adminFranchiseLaunchPlanReadiness')}: {formatLabel(selectedApplication.launch_readiness_status, t)}
                    </div>
                    <div className="frhq-list">
                      {(selectedBundle.launch_plan_steps || []).length ? selectedBundle.launch_plan_steps.map((step) => (
                        <div key={step.id} className="frhq-row">
                          <div>
                            <div className="frhq-row-title">{step.title}</div>
                            {step.description && <div className="frhq-row-meta">{step.description}</div>}
                            <div className="frhq-row-meta">
                              {formatLabel(step.owner_role, t)}
                              {step.due_date ? ` · ${new Date(step.due_date).toLocaleDateString()}` : ''}
                              {' · '}
                              {formatLabel(step.status, t)}
                            </div>
                          </div>
                          <div className="frhq-row-actions">
                            <select
                              className="frhq-field"
                              value={step.status}
                              disabled={saving}
                              onChange={(e) => updatePlanStep(step.id, { status: e.target.value })}
                            >
                              {['pending', 'in_progress', 'completed', 'blocked'].map((status) => (
                                <option key={status} value={status}>{formatLabel(status, t)}</option>
                              ))}
                            </select>
                            <button type="button" className="frhq-btn-reject" disabled={saving} onClick={() => removePlanStep(step.id)}>
                              {t('adminFranchiseLaunchPlanDelete')}
                            </button>
                          </div>
                        </div>
                      )) : (
                        <div className="frhq-empty">{t('adminFranchiseLaunchPlanEmpty')}</div>
                      )}
                    </div>
                    <div className="frhq-form-grid">
                      <input
                        className="frhq-field frhq-field-full"
                        placeholder={t('adminFranchiseLaunchPlanAddTitle')} aria-label={t('adminFranchiseLaunchPlanAddTitle')}
                        value={planForm.title}
                        onChange={(e) => setPlanForm((v) => ({ ...v, title: e.target.value }))}
                      />
                      <textarea
                        className="frhq-field frhq-field-full"
                        placeholder={t('adminFranchiseLaunchPlanDescription')} aria-label={t('adminFranchiseLaunchPlanDescription')}
                        value={planForm.description}
                        onChange={(e) => setPlanForm((v) => ({ ...v, description: e.target.value }))}
                      />
                      <label className="frhq-label">
                        {t('adminFranchiseLaunchPlanDueDate')}
                        <input
                          type="date"
                          className="frhq-field"
                          value={planForm.due_date}
                          onChange={(e) => setPlanForm((v) => ({ ...v, due_date: e.target.value }))}
                        />
                      </label>
                      <label className="frhq-label">
                        {t('adminFranchiseLaunchPlanOwner')}
                        <select
                          className="frhq-field"
                          value={planForm.owner_role}
                          onChange={(e) => setPlanForm((v) => ({ ...v, owner_role: e.target.value }))}
                        >
                          <option value="operator">{t('dashboards.franchise.launchPlanOwnerOperator')}</option>
                          <option value="hq">{t('dashboards.franchise.launchPlanOwnerHq')}</option>
                          <option value="shared">{t('dashboards.franchise.launchPlanOwnerShared')}</option>
                        </select>
                      </label>
                    </div>
                    <button type="button" className="frhq-btn-primary" disabled={saving || !planForm.title.trim()} onClick={addPlanStep}>
                      {t('adminFranchiseLaunchPlanAdd')}
                    </button>
                  </div>

                  {/* Group 12 Slice 3c (611): open locations — HQ adds
                      locations and their launch milestones; the operator
                      updates milestone status from their own pages. */}
                  <div className="frhq-panel">
                    <div className="frhq-panel-title">{t('dashboards.franchise.openLocationsTitle')}</div>
                    <div className="frhq-list">
                      {(selectedBundle.locations || []).length ? selectedBundle.locations.map((location) => (
                        <div key={location.id} className="frhq-row">
                          <div>
                            <div className="frhq-row-title">{location.name}</div>
                            <div className="frhq-row-meta">
                              {[location.city, location.region, location.country].filter(Boolean).join(', ')}
                              {' · '}
                              {formatLabel(location.status, t)}
                            </div>
                            {/* Group 12 Slice 3c (612): the opening team
                                for this launch, read-only in HQ — the
                                operator designates members from the
                                territory roster. */}
                            {(location.opening_team || []).length > 0 && (
                              <div className="frhq-row-meta">
                                {t('dashboards.franchise.openingTeamTitle')}: {location.opening_team.map((member) => (
                                  `${[member.helper_first_name, member.helper_last_name].filter(Boolean).join(' ') || member.helper_email} (${member.role === 'lead' ? t('dashboards.franchise.openingTeamLead') : t('dashboards.franchise.openingTeamMember')})`
                                )).join(', ')}
                              </div>
                            )}
                            {/* Group 12 Slice 3d (617): the location
                                manager — HQ-only assignment from the
                                territory members; the operator sees the
                                manager read-only on the location card. */}
                            <div className="frhq-row-meta">
                              {t('dashboards.franchise.locationManagerTitle')}: {location.manager
                                ? `${[location.manager.manager_first_name, location.manager.manager_last_name].filter(Boolean).join(' ') || location.manager.manager_email} (${location.manager.manager_email})`
                                : t('dashboards.franchise.locationManagerNone')}
                            </div>
                            <div className="frhq-form-grid">
                              <label className="frhq-label">
                                {t('dashboards.franchise.locationManagerTitle')}
                                <select
                                  className="frhq-field"
                                  value={managerPick[location.id] || ''}
                                  disabled={saving}
                                  onChange={(e) => setManagerPick((v) => ({ ...v, [location.id]: e.target.value }))}
                                >
                                  <option value="">{t('dashboards.franchise.locationManagerChoose')}</option>
                                  {territoryMembers().map((member) => (
                                    <option key={member.user_id} value={member.user_id}>
                                      {member.name}{member.email && member.name !== member.email ? ` (${member.email})` : ''}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            </div>
                            <div className="frhq-row-actions">
                              <button type="button" className="frhq-btn-primary" disabled={saving || !managerPick[location.id]} onClick={() => assignLocationManager(location.id)}>
                                {t('dashboards.franchise.locationManagerAssign')}
                              </button>
                              {location.manager && (
                                <button type="button" className="frhq-btn-reject" disabled={saving} onClick={() => removeLocationManager(location.id)}>
                                  {t('dashboards.franchise.locationManagerRemove')}
                                </button>
                              )}
                            </div>
                            {(location.milestones || []).length ? location.milestones.map((milestone) => (
                              <div key={milestone.id} className="frhq-row">
                                <div>
                                  <div className="frhq-row-title">{milestone.title}</div>
                                  <div className="frhq-row-meta">
                                    {formatLabel(milestone.owner_role, t)}
                                    {milestone.due_date ? ` · ${new Date(milestone.due_date).toLocaleDateString()}` : ''}
                                    {' · '}
                                    {formatLabel(milestone.status, t)}
                                  </div>
                                </div>
                                <div className="frhq-row-actions">
                                  <select
                                    className="frhq-field"
                                    value={milestone.status}
                                    disabled={saving}
                                    onChange={(e) => updateMilestone(location.id, milestone.id, { status: e.target.value })}
                                  >
                                    {['pending', 'in_progress', 'completed', 'blocked'].map((status) => (
                                      <option key={status} value={status}>{formatLabel(status, t)}</option>
                                    ))}
                                  </select>
                                  <button type="button" className="frhq-btn-reject" disabled={saving} onClick={() => removeMilestone(location.id, milestone.id)}>
                                    {t('adminFranchiseMilestoneDelete')}
                                  </button>
                                </div>
                              </div>
                            )) : (
                              <div className="frhq-empty">{t('adminFranchiseMilestoneEmpty')}</div>
                            )}
                            {/* Group 12 Slice 3c (614): this location's
                                service availability checklist and launch. */}
                            <FranchiseLocationServices
                              location={location}
                              catalogue={selectedBundle.business_services || []}
                              canEdit
                              onServiceSave={saveLocationService}
                              onLaunch={launchLocation}
                              disabled={saving}
                            />
                            {/* Group 12 Slice 3c (615): the opening
                                confirmation, read-only in HQ — only the
                                operator confirms a location opened. */}
                            <FranchiseOpeningConfirmation location={location} />
                          </div>
                        </div>
                      )) : (
                        <div className="frhq-empty">{t('dashboards.franchise.openLocationsEmpty')}</div>
                      )}
                    </div>
                    <div className="frhq-form-grid">
                      <input
                        className="frhq-field frhq-field-full"
                        placeholder={t('adminFranchiseLocationName')} aria-label={t('adminFranchiseLocationName')}
                        value={locationForm.name}
                        onChange={(e) => setLocationForm((v) => ({ ...v, name: e.target.value }))}
                      />
                      <input
                        className="frhq-field"
                        placeholder={t('adminFranchiseLocationCity')} aria-label={t('adminFranchiseLocationCity')}
                        value={locationForm.city}
                        onChange={(e) => setLocationForm((v) => ({ ...v, city: e.target.value }))}
                      />
                      <input
                        className="frhq-field"
                        placeholder={t('adminFranchiseLocationRegion')} aria-label={t('adminFranchiseLocationRegion')}
                        value={locationForm.region}
                        onChange={(e) => setLocationForm((v) => ({ ...v, region: e.target.value }))}
                      />
                      <input
                        className="frhq-field"
                        placeholder={t('adminFranchiseLocationCountry')} aria-label={t('adminFranchiseLocationCountry')}
                        value={locationForm.country}
                        onChange={(e) => setLocationForm((v) => ({ ...v, country: e.target.value.toUpperCase() }))}
                      />
                    </div>
                    <button type="button" className="frhq-btn-primary" disabled={saving || !locationForm.name.trim()} onClick={addLocation}>
                      {t('adminFranchiseLocationAdd')}
                    </button>
                    <div className="frhq-form-grid">
                      <label className="frhq-label">
                        {t('adminFranchiseLocationName')}
                        <select
                          className="frhq-field"
                          value={milestoneForm.location_id}
                          onChange={(e) => setMilestoneForm((v) => ({ ...v, location_id: e.target.value }))}
                        >
                          <option value="">{t('adminFranchiseMilestonePlanStepNone')}</option>
                          {(selectedBundle.locations || []).map((location) => (
                            <option key={location.id} value={location.id}>{location.name}</option>
                          ))}
                        </select>
                      </label>
                      <input
                        className="frhq-field"
                        placeholder={t('adminFranchiseMilestoneTitle')} aria-label={t('adminFranchiseMilestoneTitle')}
                        value={milestoneForm.title}
                        onChange={(e) => setMilestoneForm((v) => ({ ...v, title: e.target.value }))}
                      />
                      <label className="frhq-label">
                        {t('adminFranchiseLaunchPlanDueDate')}
                        <input
                          type="date"
                          className="frhq-field"
                          value={milestoneForm.due_date}
                          onChange={(e) => setMilestoneForm((v) => ({ ...v, due_date: e.target.value }))}
                        />
                      </label>
                      <label className="frhq-label">
                        {t('adminFranchiseLaunchPlanOwner')}
                        <select
                          className="frhq-field"
                          value={milestoneForm.owner_role}
                          onChange={(e) => setMilestoneForm((v) => ({ ...v, owner_role: e.target.value }))}
                        >
                          <option value="operator">{t('dashboards.franchise.launchPlanOwnerOperator')}</option>
                          <option value="hq">{t('dashboards.franchise.launchPlanOwnerHq')}</option>
                          <option value="shared">{t('dashboards.franchise.launchPlanOwnerShared')}</option>
                        </select>
                      </label>
                      <label className="frhq-label">
                        {t('dashboards.franchise.milestoneLinkedStep')}
                        <select
                          className="frhq-field"
                          value={milestoneForm.launch_plan_step_id}
                          onChange={(e) => setMilestoneForm((v) => ({ ...v, launch_plan_step_id: e.target.value }))}
                        >
                          <option value="">{t('adminFranchiseMilestonePlanStepNone')}</option>
                          {(selectedBundle.launch_plan_steps || []).filter((step) => !step.milestone_id).map((step) => (
                            <option key={step.id} value={step.id}>{step.title}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <button type="button" className="frhq-btn-primary" disabled={saving || !milestoneForm.location_id || !milestoneForm.title.trim()} onClick={addMilestone}>
                      {t('adminFranchiseMilestoneAdd')}
                    </button>
                  </div>

                  {/* Group 12 Slice 3d (616): territory invitations — HQ
                      invites by email and cancels outstanding invites. */}
                  <div id="frhq-territory"><FranchiseTerritoryInvitations
                    invitations={selectedBundle.territory_invitations || []}
                    canInvite
                    onInvite={inviteTerritoryMember}
                    onCancel={cancelTerritoryInvite}
                    disabled={saving}
                  /></div>

                  {/* Group 12 Slice 3d (618): territory training
                      distribution — HQ assigns, completes, and removes. */}
                  <FranchiseReadLane name="modules" errors={ancillaryErrors} loading={ancillaryLoading} onRetry={() => loadDetail(selectedId)}><FranchiseTrainingTasks
                    assignments={selectedBundle.training_assignments || []}
                    members={territoryMembers()}
                    locations={selectedBundle.locations || []}
                    modules={hqTrainingModules}
                    canAssign
                    canComplete
                    onAssign={assignTraining}
                    onComplete={completeTraining}
                    onRemove={removeTraining}
                    disabled={saving}
                  /></FranchiseReadLane>

                  {/* Group 12 Slice 3d (619): territory coverage planning
                      — read-only rollup in HQ. */}
                  <FranchiseReadLane name="coverage" errors={ancillaryErrors} loading={ancillaryLoading} onRetry={() => loadDetail(selectedId)}><FranchiseCoveragePlan coverage={coverage} /></FranchiseReadLane>

                  {/* Group 12 Slice 3f (630, D-330): the territory coverage
                      trend — coverage % by day and by week over time,
                      read-only in HQ. */}
                  <FranchiseReadLane name="trend" errors={ancillaryErrors} loading={ancillaryLoading} onRetry={() => loadDetail(selectedId)}><FranchiseCoverageTrend trend={coverageTrend} /></FranchiseReadLane>

                  {/* Group 12 Slice 3f (628, D-327): the service exception
                      summary — the territory's support tickets aggregated,
                      read-only in HQ. */}
                  <FranchiseExceptionSummary
                    summary={selectedBundle.exception_summary || null}
                    locations={selectedBundle.locations || []}
                  />

                  {/* Group 12 Slice 3f (627, D-328): the per-location health
                      view — read-only in HQ. */}
                  <FranchiseLocationHealth health={selectedBundle.location_health || null} />

                  {/* Group 12 Slice 3f (629, D-329): the per-territory ticket
                      queue — HQ sees this territory's open requests. */}
                  <FranchiseReadLane name="tickets" errors={ancillaryErrors} loading={ancillaryLoading} onRetry={() => loadDetail(selectedId)}><FranchiseTerritoryTickets
                    tickets={territoryTickets}
                    locations={selectedBundle.locations || []}
                    status={hqTicketStatus}
                    locationId={hqTicketLocationId}
                    onStatusChange={setHqTicketStatus}
                    onLocationChange={setHqTicketLocationId}
                    canUnlink
                    onUnlink={unlinkTerritoryTicket}
                    busy={saving}
                  /></FranchiseReadLane>

                  {/* Group 12 Slice 3j (648, D-349): the per-territory
                      training-escalation queue — HQ resolves each one
                      with a resolution note. */}
                  <FranchiseTrainingEscalations
                    escalations={selectedBundle.training_escalations || []}
                    assignments={selectedBundle.training_assignments || []}
                    members={selectedBundle.territory_members || []}
                    locations={selectedBundle.locations || []}
                    canResolve
                    onResolve={resolveTrainingEscalation}
                    busy={saving}
                  />

                  {/* Group 12 Slice 3j (647, D-348): dedicated HQ
                      operations appointments — HQ publishes slots and
                      confirms, completes, or cancels them. */}
                  <FranchiseOpsAppointments
                    slots={selectedBundle.ops_appointments || []}
                    canPublish
                    canManage
                    onPublish={publishOpsSlot}
                    onConfirm={confirmOpsSlot}
                    onComplete={completeOpsSlot}
                    onCancelSlot={cancelOpsSlot}
                    busy={saving}
                  />

                  {/* Group 12 Slice 3j (650, D-351): the franchise
                      support history — the territory's support
                      interactions in chronological order. */}
                  <FranchiseSupportHistory history={selectedBundle.support_history || null} />

                  {/* Group 12 Slice 3j (649, D-350): the per-territory
                      case tracker — tickets, policy questions, training
                      escalations, and handoffs in one view. */}
                  <FranchiseReadLane name="cases" errors={ancillaryErrors} loading={ancillaryLoading} onRetry={() => loadDetail(selectedId)}><FranchiseTerritoryCases
                    cases={hqCases}
                    locations={selectedBundle.locations || []}
                    status={hqCaseStatus}
                    type={hqCaseType}
                    locationId={hqCaseLocationId}
                    onStatusChange={setHqCaseStatus}
                    onTypeChange={setHqCaseType}
                    onLocationChange={setHqCaseLocationId}
                    busy={saving}
                  /></FranchiseReadLane>

                  {/* Group 12 Slice 3j (646, D-347): the per-territory
                      policy-question queue — HQ answers in-thread on the
                      ticket, never here. */}
                  <FranchisePolicyQuestions
                    questions={selectedBundle.policy_questions || []}
                    locations={selectedBundle.locations || []}
                    standards={selectedBundle.standards || []}
                  />

                  {/* Group 12 Slice 3g (631, D-331): the per-territory
                      escalation queue — HQ escalates a linked exception
                      and reads the queue. */}
                  <FranchiseReadLane name="escalations" errors={ancillaryErrors} loading={ancillaryLoading} onRetry={() => loadDetail(selectedId)}><FranchiseExceptionEscalations
                    escalations={hqEscalations}
                    canEscalate
                    onEscalate={escalateTerritoryTicket}
                    busy={saving}
                  /></FranchiseReadLane>

                  {/* Group 12 Slice 3g (632-635, D-332/D-333/D-334/D-335):
                      resolve exceptions — HQ assigns remediation, adds
                      and moves corrective actions, uploads evidence, and
                      reviews resolved actions. */}
                  <FranchiseReadLane name="actions" errors={ancillaryErrors} loading={ancillaryLoading} onRetry={() => loadDetail(selectedId)}><FranchiseExceptionResolution
                    resolution={selectedBundle.exception_resolution || null}
                    correctiveActions={hqCorrectiveActions}
                    members={selectedBundle.territory_members || []}
                    canAssign
                    canCreateAction
                    canUpdateAction
                    canUploadEvidence
                    canReview
                    onAssignRemediation={assignTerritoryRemediation}
                    onCreateAction={createTerritoryCorrectiveAction}
                    onUpdateActionStatus={updateTerritoryCorrectiveActionStatus}
                    onUploadEvidence={uploadTerritoryEvidence}
                    onLoadEvidence={loadTerritoryEvidence}
                    onReview={reviewTerritoryCorrectiveAction}
                    busy={saving}
                  /></FranchiseReadLane>

                  {/* Group 12 Slice 3h (636, D-336): the candidate location
                      tracker — HQ proposes and reviews locations inside
                      the territory. */}
                  <FranchiseCandidateLocations
                    candidates={selectedBundle.candidate_locations || null}
                    canPropose
                    canReview
                    onPropose={proposeTerritoryCandidate}
                    onStatusChange={updateTerritoryCandidateStatus}
                    onRemove={removeTerritoryCandidate}
                    onPromote={promoteTerritoryCandidate}
                    busy={saving}
                  />

                  {/* Group 12 Slice 3h (637, D-337): the territory capacity
                      view — HQ sets the target per boundary area. */}
                  <FranchiseTerritoryCapacity
                    capacity={selectedBundle.territory_capacity || null}
                    canSetTarget
                    onSetTarget={setTerritoryCapacityTarget}
                    busy={saving}
                  />

                  {/* Group 12 Slice 3h (638, D-338): the training resource
                      planner — read-only in HQ. */}
                  <FranchiseTrainingPlanner planner={selectedBundle.training_planner || null} />

                  {/* Group 12 Slice 3h (639, D-339): the launch dependency
                      overview — read-only in HQ. */}
                  <FranchiseLaunchDependencies dependencies={selectedBundle.launch_dependencies || null} />

                  {/* Group 12 Slice 3h (640, D-340): expansion readiness
                      notes — the operator's notes next to HQ's own
                      readiness fields, in one view. HQ never writes
                      operator notes. */}
                  <FranchiseExpansionNotes
                    notes={selectedBundle.expansion_notes || null}
                    hqNotes={{
                      market_assessment: selectedBundle.application?.market_assessment || null,
                      hq_recommendation: selectedBundle.application?.hq_recommendation || null,
                      risk_notes: selectedBundle.application?.risk_notes || null,
                    }}
                    locations={selectedBundle.locations || []}
                  />

                  {/* Group 12 Slice 3i (641/642/644, D-341/D-342/D-344):
                      operator handoff — HQ approves or rejects a pending
                      handoff here; approval executes the transfer. */}
                  <FranchiseHandoff
                    handoffs={selectedBundle.handoffs || null}
                    members={selectedBundle.territory_members || []}
                    canReview
                    onCancel={cancelTerritoryHandoff}
                    onReview={reviewTerritoryHandoff}
                    onLoadTransfers={loadTerritoryHandoffTransfers}
                    busy={saving}
                  />

                  {/* Group 12 Slice 3i (643, D-343): the contact
                      directory — the operator maintains it; HQ reads the
                      same list, never writes it. */}
                  <FranchiseContactDirectory
                    directory={selectedBundle.contact_directory || null}
                  />

                  {/* Group 12 Slice 3i (645, D-345): explicit HQ removal
                      of a territory member's access, with the audit list.
                      The operator is never listed: operator access ends
                      only through a completed handoff. */}
                  <FranchiseReadLane name="removals" errors={ancillaryErrors} loading={ancillaryLoading} onRetry={() => loadDetail(selectedId)}><FranchiseAccessRemoval
                    members={selectedBundle.territory_members || []}
                    ownerUserId={selectedBundle.application?.owner_user_id || null}
                    removals={accessRemovals}
                    onRemove={removeTerritoryAccess}
                    busy={saving}
                  /></FranchiseReadLane>

                  {/* Group 12 Slice 3d (620): the HQ announcement feed —
                      HQ posts and removes, operators read. */}
                  <FranchiseAnnouncements
                    announcements={selectedBundle.announcements || []}
                    canPost
                    canManage
                    onPost={postAnnouncement}
                    onDelete={deleteAnnouncement}
                    disabled={saving}
                  />

                  {/* Group 12 Slice 3e (621/622/625): the franchise standards
                      library — HQ curates Learn guides as franchise-wide
                      or per-territory standards, publishes new versions,
                      re-sends policy change reminders, and removes them;
                      the acknowledgment list rides the bundle. */}
                  <FranchiseStandards
                    standards={selectedBundle.standards || []}
                    canCurate
                    canRemove
                    canPublishVersion
                    canRemind
                    onCurate={curateStandard}
                    onRemove={removeStandard}
                    onPublishVersion={publishStandardVersion}
                    onRemind={remindStandard}
                    disabled={saving}
                  />

                  {/* Group 12 Slice 3e (623): the brand asset store — HQ
                      uploads and removes brand assets, per territory or
                      franchise-wide. */}
                  <FranchiseBrandAssets
                    assets={selectedBundle.brand_assets || []}
                    canUpload
                    canDelete
                    onUpload={uploadBrandAsset}
                    onDelete={deleteBrandAsset}
                    onDownload={async (asset) => {
                      const res = await axios.get(`/franchise/applications/${selectedApplication.id}/brand-assets/${asset.id}/download-url`);
                      return res.data?.download_url;
                    }}
                    disabled={saving}
                  />

                  {/* Group 12 Slice 3e (624): the operator compliance
                      checklist — team perspective for HQ. */}
                  <FranchiseComplianceChecklist checklist={selectedBundle.compliance_checklist || null} />

                  {/* Group 12 Slice 3c (613): HQ records a formal readiness
                      review — the only path that moves readiness to `ready`. */}
                  <div className="frhq-panel">
                    <div className="frhq-panel-title">{t('adminFranchiseReadinessReviewTitle')}</div>
                    <div className="frhq-row-meta">
                      {t('adminFranchiseLaunchPlanReadiness')}: {formatLabel(selectedApplication.launch_readiness_status, t)}
                    </div>
                    {(selectedBundle.readiness_reviews || []).length > 0 && (
                      <div className="frhq-list">
                        {selectedBundle.readiness_reviews.map((review) => (
                          <div key={review.id} className="frhq-row">
                            <div>
                              <div className="frhq-row-title">
                                {review.outcome === 'passed' ? t('adminFranchiseReadinessReviewPassed') : t('adminFranchiseReadinessReviewChanges')}
                              </div>
                              {review.notes && <div className="frhq-row-meta">{review.notes}</div>}
                              <div className="frhq-row-meta">{new Date(review.created_at).toLocaleString()}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="frhq-form-grid">
                      <label className="frhq-field">
                        <span className="frhq-label">{t('adminFranchiseReadinessReviewOutcome')}</span>
                        <select className="frhq-input" value={reviewForm.outcome} onChange={(e) => setReviewForm((v) => ({ ...v, outcome: e.target.value }))}>
                          <option value="passed">{t('adminFranchiseReadinessReviewPassed')}</option>
                          <option value="changes_requested">{t('adminFranchiseReadinessReviewChanges')}</option>
                        </select>
                      </label>
                      <label className="frhq-field">
                        <span className="frhq-label">{t('adminFranchiseReadinessReviewNotes')}</span>
                        <textarea className="frhq-input" rows={2} value={reviewForm.notes} onChange={(e) => setReviewForm((v) => ({ ...v, notes: e.target.value }))} />
                      </label>
                    </div>
                    <button type="button" className="frhq-btn-primary" disabled={saving} onClick={submitReadinessReview}>
                      {t('adminFranchiseReadinessReviewSubmit')}
                    </button>
                  </div>

                  {/* Group 12 Slice 3b (606): territory acceptance, read-only
                      in HQ — only the assigned operator can answer the offer. */}
                  <div className="frhq-panel">
                    <div className="frhq-panel-title">{t('adminFranchiseAcceptanceTitle')}</div>
                    <div className="frhq-row">
                      <div>
                        <div className="frhq-row-title">
                          {selectedApplication.acceptance_status === 'offered' && t('adminFranchiseAcceptanceOffered')}
                          {selectedApplication.acceptance_status === 'accepted' && t('adminFranchiseAcceptanceAccepted')}
                          {selectedApplication.acceptance_status === 'declined' && t('adminFranchiseAcceptanceDeclined')}
                          {(!selectedApplication.acceptance_status || selectedApplication.acceptance_status === 'not_offered') && t('adminFranchiseAcceptanceNotOffered')}
                        </div>
                        {selectedApplication.acceptance_reason && (
                          <div className="frhq-row-meta">
                            {t('adminFranchiseAcceptanceReason')}: {selectedApplication.acceptance_reason}
                          </div>
                        )}
                        {selectedApplication.acceptance_decided_at && (
                          <div className="frhq-row-meta">
                            {new Date(selectedApplication.acceptance_decided_at).toLocaleString()}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Group 12 Slice 3b (608): operator responsibility checklist,
                      read-only in HQ — the operator acknowledges each item. */}
                  <div className="frhq-panel">
                    <div className="frhq-panel-title">{t('adminFranchiseResponsibilitiesTitle')}</div>
                    <div className="frhq-row-meta">
                      {t('adminFranchiseResponsibilitiesProgress', {
                        done: (selectedBundle.responsibilities || []).filter((item) => item.status === 'acknowledged').length,
                        total: (selectedBundle.responsibilities || []).length,
                      })}
                    </div>
                    <div className="frhq-list">
                      {(selectedBundle.responsibilities || []).length ? selectedBundle.responsibilities.map((item) => (
                        <div key={item.id} className="frhq-row">
                          <div>
                            <div className="frhq-row-title">
                              {RESPONSIBILITY_LABEL_KEYS[item.code]
                                ? t(`dashboards.franchise.${RESPONSIBILITY_LABEL_KEYS[item.code]}`)
                                : item.label}
                            </div>
                            <div className="frhq-row-meta">
                              {item.status === 'acknowledged'
                                ? t('adminFranchiseResponsibilityAcknowledged')
                                : t('adminFranchiseResponsibilityPending')}
                              {item.status === 'acknowledged' && item.acknowledged_at
                                ? ` · ${new Date(item.acknowledged_at).toLocaleString()}`
                                : ''}
                            </div>
                          </div>
                        </div>
                      )) : (
                        <div className="frhq-empty">{t('adminFranchiseNoResponsibilities')}</div>
                      )}
                    </div>
                  </div>
                </section>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
