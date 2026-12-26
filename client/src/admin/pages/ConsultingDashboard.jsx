import { useEffect,useState,useMemo,useRef } from 'react';
import { useHasGrant } from '../lib/GrantGuard';
import { ConsultingBadge,ConsultingModal,useConsultingCurrent,useConsultingScopeKey } from '../lib/ConsultingAdminScope';
import { exactAdminInteger,formatAdminMinor,formatReportedInteger } from '../lib/creditAdminAmounts';
import '../../styles/ConsultingExperience.css';
import './ConsultingAdminExperience.css';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import axios from '../../api/axios';
import { useAuth } from '../../hooks/useAuth';
import toast from 'react-hot-toast';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import ConfirmDialog from '../lib/ConfirmDialog';
import { SuggestDropdown } from '../../components/SuggestDropdown';
import '../lib/suggestDropdownAdmin.css';
import './ConsultantProfileApprovals.css';

const STATUS_COLORS = {
  pending: '#FFA500',
  contacted: '#4F46E5',
  scheduled: '#0EA5E9',
  in_progress: '#10B981',
  completed: '#6B7280',
  cancelled: '#EF4444',
  archived: '#9CA3AF',
};

const STATUS_I18N_KEYS = {
  pending: 'status.pending',
  contacted: 'status.contacted',
  scheduled: 'status.scheduled',
  in_progress: 'status.inProgress',
  completed: 'status.completed',
  cancelled: 'status.cancelled',
  archived: 'status.archived',
};

// Mirrors the server allowlist in adminConsultingController: the
// generic status PATCH moves only working states. Completed,
// cancelled, and archived move through their dedicated endpoints and
// never render as buttons here.
const STATUS_TRANSITIONS = {
  pending:['contacted'],
  contacted:['pending','in_progress'],
  scheduled: ['contacted', 'in_progress'],
  in_progress: ['scheduled'],
};

const TIER_I18N_KEYS = {
  initial: 'create.tier.initial',
  foundation: 'create.tier.foundation',
  implementation: 'create.tier.implementation',
  transformation: 'create.tier.transformation',
};

const AREA_I18N_KEYS = {
  legal_setup: 'areas.legalSetup',
  pricing_strategy: 'areas.pricingStrategy',
  branding: 'areas.branding',
  financial_systems: 'areas.financialSystems',
  marketing: 'areas.marketing',
  team_building: 'areas.teamBuilding',
  operational_systems: 'areas.operationalSystems',
  scaling: 'areas.scaling',
  acquisition_preparation: 'areas.acquisitionPreparation',
  exit_strategy: 'areas.exitStrategy',
};

function StatCard({ label, value, color, sub }) {
  return <article className="co-card co-stat-card"><p className="co-muted">{label}</p><strong className="co-amount">{value??'—'}</strong>{sub&&<p className="co-muted">{sub}</p>}</article>;
}

function Badge({ status }) {
  const { t } = useTranslation();
  const i18nKey = STATUS_I18N_KEYS[status];
  return <ConsultingBadge status={status} label={i18nKey?t(`adminConsultingDashboard.${i18nKey}`):status}/>;
}

// Group 10 item 504: admin approval workflow for consultant contractor
// profiles. Pending profiles are hidden from matching and the public
// profile until an admin approves them; declining records a note the
// consultant sees on their dashboard.
function ProfileApprovals() {
  const { t } = useTranslation();
  const {user}=useAuth(),grant=useHasGrant('review_access_requests'),canWrite=grant.allowed&&!grant.loading,current=useConsultingCurrent(canWrite),readCurrent=useConsultingCurrent(),lock=useRef(false);
  const [loadedStatus,setLoadedStatus]=useState(null),[decision,setDecision]=useState(null);
  const [status, setStatus] = useState('pending');
  const [profiles, setProfiles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // G10-19 (Dec 6 Group 10 audit): one note per card, keyed by profile.
  // The old single shared note showed on every card at once.
  const [notes, setNotes] = useState({});
  const [deciding, setDeciding] = useState(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        setLoading(true);
        setError('');
        const { data } = await axios.get('/consulting/contractor/admin/profiles', { params: { status } });
        if(!Array.isArray(data?.profiles))throw Error('Profiles unavailable');
        if(!cancelled&&readCurrent()){setProfiles(data.profiles);setLoadedStatus(status);}
      } catch (err) {
        if(!cancelled&&readCurrent())setError(t('adminConsultingDashboard.profileApprovals.loadError'));
      } finally {
        if(!cancelled&&readCurrent())setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [status, refresh, t]);

  const ready=!loading&&!error&&loadedStatus===status;
  async function decide(userId, action) {
    const profile=profiles.find(p=>String(p.user_id)===String(userId));
    if(!ready||!profile||String(userId)===String(user?.id)||!current()||lock.current||!((profile.approval_status==='pending'&&['approve','decline'].includes(action))||(profile.approval_status==='approved'&&action==='revoke'&&(notes[userId]||'').trim())))throw Error(t('consultingUx.actionUnavailable'));
    lock.current=true;setDeciding(`${userId}:${action}`);
    try {
      await axios.post(`/consulting/contractor/admin/profiles/${userId}/decision`, { action, note: (notes[userId] || '').trim() || null });
      if(!current())return;toast.success(t(action === 'approve'
        ? 'adminConsultingDashboard.profileApprovals.approved'
        : action === 'revoke'
          ? 'adminConsultingDashboard.profileApprovals.revoked'
          : 'adminConsultingDashboard.profileApprovals.declined'));
      setNotes((prev) => { const next = { ...prev }; delete next[userId]; return next; });
      setRefresh((value) => value + 1);
    } catch (err) {
      if(current())toast.error(t('adminConsultingDashboard.profileApprovals.decideFailed'));throw Error(t('adminConsultingDashboard.profileApprovals.decideFailed'));
    } finally {lock.current=false;if(readCurrent())setDeciding(null);
    }
  }

  return (
    <section className="cpa-section" aria-labelledby="consultant-profile-approvals-title">
      <div className="cpa-header">
        <h2 id="consultant-profile-approvals-title" className="cpa-title">
          {t('adminConsultingDashboard.profileApprovals.title')}
        </h2>
        <select className="cpa-input" value={status} disabled={!!deciding||!!decision} onChange={e=>{setLoadedStatus(null);setStatus(e.target.value);setNotes({});setDecision(null);}} aria-label={t('adminConsultingDashboard.profileApprovals.filterLabel')}>
          <option value="pending">{t('adminConsultingDashboard.profileApprovals.pending')}</option>
          <option value="approved">{t('adminConsultingDashboard.profileApprovals.approvedFilter')}</option>
          <option value="declined">{t('adminConsultingDashboard.profileApprovals.declinedFilter')}</option>
          <option value="all">{t('adminConsultingDashboard.profileApprovals.all')}</option>
        </select>
      </div>
      <p className="cpa-description">
        {t('adminConsultingDashboard.profileApprovals.description')}
      </p>
      {loading||(!ready&&!error) ? (
        <p className="cpa-muted">{t('adminConsultingDashboard.loading')}</p>
      ) : error ? (
        <div role="alert" className="cpa-error"><p>{error}</p><button type="button" className="co-secondary" onClick={()=>setRefresh(v=>v+1)}>{t('consultingUx.retry')}</button></div>
      ) : profiles.length === 0 ? (
        <p className="cpa-muted">{t('adminConsultingDashboard.profileApprovals.empty')}</p>
      ) : (
        <div className="cpa-list">
          {profiles.map((profile) => (
            <div key={profile.user_id} className="cpa-card">
              <div className="cpa-card-top">
                <div>
                  <p className="cpa-name">{profile.first_name} {profile.last_name}</p>
                  <p className="cpa-email">{profile.email}</p>
                  {profile.headline && <p className="cpa-headline">{profile.headline}</p>}
                  {(profile.specialties || []).length > 0 && (
                    <p className="cpa-meta">
                      {t('adminConsultingDashboard.profileApprovals.specialties')}: {(profile.specialties || []).join(', ')}
                    </p>
                  )}
                  {profile.years_experience != null && (
                    <p className="cpa-meta">
                      {t('adminConsultingDashboard.profileApprovals.experience', { count: profile.years_experience })}
                    </p>
                  )}
                  {profile.approval_note && (
                    <p className="cpa-meta">
                      {t('adminConsultingDashboard.profileApprovals.note')}: {profile.approval_note}
                    </p>
                  )}
                </div>
                <span className={`cpa-badge cpa-badge--${profile.approval_status}`}>
                  {profile.approval_status}
                </span>
              </div>
              {user?.id && String(user.id) === String(profile.user_id)
                && (profile.approval_status === 'pending' || profile.approval_status === 'approved') ? (
                <p className="cpa-meta" role="status">
                  {t('adminConsultingDashboard.profileApprovals.ownProfile')}
                </p>
              ) : canWrite&&profile.approval_status === 'pending' ? (
                <div className="cpa-decide">
                  <input
                    className="cpa-input cpa-note-input"
                    value={notes[profile.user_id] || ''}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [profile.user_id]: e.target.value }))}
                    aria-label={t('adminConsultingDashboard.profileApprovals.notePlaceholder')} placeholder={t('adminConsultingDashboard.profileApprovals.notePlaceholder')}
                    maxLength={1000}
                  />
                  <button
                    type="button"
                    disabled={!ready||!canWrite||Boolean(deciding)}
                    onClick={()=>setDecision({userId:profile.user_id,action:'approve',name:[profile.first_name,profile.last_name].filter(Boolean).join(' ')})}
                    className="cpa-btn cpa-btn--approve"
                  >
                    {t('adminConsultingDashboard.profileApprovals.approve')}
                  </button>
                  <button
                    type="button"
                    disabled={!ready||!canWrite||Boolean(deciding)}
                    onClick={()=>setDecision({userId:profile.user_id,action:'decline',name:[profile.first_name,profile.last_name].filter(Boolean).join(' ')})}
                    className="cpa-btn cpa-btn--decline"
                  >
                    {t('adminConsultingDashboard.profileApprovals.decline')}
                  </button>
                </div>
              ) : canWrite&&profile.approval_status === 'approved' ? (
                <div className="cpa-decide">
                  <input
                    className="cpa-input cpa-note-input"
                    value={notes[profile.user_id] || ''}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [profile.user_id]: e.target.value }))}
                    aria-label={t('adminConsultingDashboard.profileApprovals.revokeNotePlaceholder')} placeholder={t('adminConsultingDashboard.profileApprovals.revokeNotePlaceholder')}
                    maxLength={1000}
                  />
                  <button
                    type="button"
                    disabled={!ready||!canWrite||Boolean(deciding)||!(notes[profile.user_id]||'').trim()}
                    onClick={()=>setDecision({userId:profile.user_id,action:'revoke',name:[profile.first_name,profile.last_name].filter(Boolean).join(' ')})}
                    className="cpa-btn cpa-btn--decline"
                  >
                    {t('adminConsultingDashboard.profileApprovals.revoke')}
                  </button>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}
      <ConfirmDialog open={!!decision&&ready} title={t('consultingUx.confirmProfileDecision',{action:decision?t('adminConsultingDashboard.profileApprovals.'+decision.action):'',name:decision?.name||''})} danger={decision?.action==='revoke'||decision?.action==='decline'} confirmDisabled={!canWrite||!ready} onConfirm={()=>decide(decision.userId,decision.action)} onClose={()=>setDecision(null)}/>
    </section>
  );
}

// G10-8 (D-938, D-963): admin queue for below-floor cut requests. An
// approval applies the requested cut and records it as the approved
// below-floor value; a denial leaves the consultant's current cut in
// place. Every decision is written to the cut audit trail.
function CutRequests() {
  const {t}=useTranslation(),{user}=useAuth(),grant=useHasGrant('manage_operations'),canWrite=grant.allowed&&!grant.loading,current=useConsultingCurrent(canWrite),readCurrent=useConsultingCurrent(),lock=useRef(false);
  const [decision,setDecision]=useState(null);
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // G10-19, same defect as ProfileApprovals: one note per card, keyed by
  // request, so a note typed on one cut request never shows on another.
  const [notes, setNotes] = useState({});
  const [deciding, setDeciding] = useState(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        setLoading(true);
        setError('');
        const { data } = await axios.get('/consulting/contractor/admin/cut-requests');
        if(!Array.isArray(data?.requests))throw Error('Cut requests unavailable');if(!cancelled&&readCurrent())setRequests(data.requests);
      } catch (err) {
        if(!cancelled&&readCurrent())setError(t('adminConsultingDashboard.cutRequests.loadError'));
      } finally {
        if(!cancelled&&readCurrent())setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [refresh, t]);

  const ready=!loading&&!error;
  async function decide(requestId,action){
    const rec=requests.find(r=>String(r.id)===String(requestId));if(!ready||!rec||String(rec.consultant_id)===String(user?.id)||!current()||lock.current||!['approve','deny'].includes(action))throw Error(t('consultingUx.actionUnavailable'));
    lock.current=true;setDeciding(`${requestId}:${action}`);
    try {
      await axios.post(`/consulting/contractor/admin/cut-requests/${requestId}/decision`, { action, note: (notes[requestId] || '').trim() || null });
      if(!current())return;toast.success(t(action === 'approve' ? 'adminConsultingDashboard.cutRequests.approved' : 'adminConsultingDashboard.cutRequests.denied'));
      setNotes((prev) => { const next = { ...prev }; delete next[requestId]; return next; });
      setRefresh((value) => value + 1);
    } catch (err) {
      if(current())toast.error(t('adminConsultingDashboard.cutRequests.decideFailed'));throw Error(t('adminConsultingDashboard.cutRequests.decideFailed'));
    } finally {lock.current=false;if(readCurrent())setDeciding(null);
    }
  }

  return (
    <section className="cpa-section" aria-labelledby="consultant-cut-requests-title">
      <div className="cpa-header">
        <h2 id="consultant-cut-requests-title" className="cpa-title">
          {t('adminConsultingDashboard.cutRequests.title')}
        </h2>
      </div>
      <p className="cpa-description">
        {t('adminConsultingDashboard.cutRequests.description')}
      </p>
      {loading ? (
        <p className="cpa-muted">{t('adminConsultingDashboard.loading')}</p>
      ) : error ? (
        <div role="alert" className="cpa-error"><p>{error}</p><button type="button" className="co-secondary" onClick={()=>setRefresh(v=>v+1)}>{t('consultingUx.retry')}</button></div>
      ) : requests.length === 0 ? (
        <p className="cpa-muted">{t('adminConsultingDashboard.cutRequests.empty')}</p>
      ) : (
        <div className="cpa-list">
          {requests.map((request) => (
            <div key={request.id} className="cpa-card">
              <div className="cpa-card-top">
                <div>
                  <p className="cpa-name">{request.first_name} {request.last_name}</p>
                  <p className="cpa-email">{request.email}</p>
                  <p className="cpa-meta">
                    {t('adminConsultingDashboard.cutRequests.requested', { percent: request.requested_cut_bps!=null&&Number.isFinite(Number(request.requested_cut_bps))?(Number(request.requested_cut_bps)/100).toFixed(2):'—', currentPercent: request.current_cut_bps!=null&&Number.isFinite(Number(request.current_cut_bps))?(Number(request.current_cut_bps)/100).toFixed(2):'—' })}
                  </p>
                  {request.reason && (
                    <p className="cpa-meta">
                      {t('adminConsultingDashboard.cutRequests.reason')}: {request.reason}
                    </p>
                  )}
                </div>
                <span className="cpa-badge cpa-badge--pending">
                  {t('adminConsultingDashboard.cutRequests.pending')}
                </span>
              </div>
              <div className="cpa-decide">
                <input
                  className="cpa-input cpa-note-input"
                  value={notes[request.id] || ''}
                  onChange={(e) => setNotes((prev) => ({ ...prev, [request.id]: e.target.value }))}
                  placeholder={t('adminConsultingDashboard.cutRequests.notePlaceholder')}
                  maxLength={1000}
                />
                <button
                  type="button"
                  disabled={!ready||!canWrite||String(request.consultant_id)===String(user?.id)||Boolean(deciding)}
                  onClick={()=>setDecision({id:request.id,action:'approve',name:[request.first_name,request.last_name].filter(Boolean).join(' ')})}
                  className="cpa-btn cpa-btn--approve"
                >
                  {t('adminConsultingDashboard.cutRequests.approve')}
                </button>
                <button
                  type="button"
                  disabled={!ready||!canWrite||String(request.consultant_id)===String(user?.id)||Boolean(deciding)}
                  onClick={()=>setDecision({id:request.id,action:'deny',name:[request.first_name,request.last_name].filter(Boolean).join(' ')})}
                  className="cpa-btn cpa-btn--decline"
                >
                  {t('adminConsultingDashboard.cutRequests.deny')}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      <ConfirmDialog open={!!decision&&ready} title={t('consultingUx.confirmCutDecision',{action:decision?t('adminConsultingDashboard.cutRequests.'+decision.action):'',name:decision?.name||''})} danger={decision?.action==='deny'} confirmDisabled={!canWrite||!ready} onConfirm={()=>decide(decision.id,decision.action)} onClose={()=>setDecision(null)}/>
    </section>
  );
}

function CreateRequestModal({ consultants, allowed,onClose,onCreated }) {
  const { t } = useTranslation();
  const [form, setForm] = useState({
    first_name: '', last_name: '', email: '', phone: '',
    business_name: '', service_tier: 'initial', description: '', consultant_id: '',
  });
  const [saving,setSaving]=useState(false);const current=useConsultingCurrent(allowed),lock=useRef(false);

  async function handleSubmit(e) {
    e.preventDefault();if(!current()||lock.current)return;
    if(!form.first_name.trim()||!form.last_name.trim()||!form.email.trim()||(form.consultant_id&&!consultants.some(c=>String(c.id)===String(form.consultant_id)))) {
      toast.error(t('adminConsultingDashboard.create.validationRequired'));
      return;
    }
    lock.current=true;try {
      setSaving(true);
      await axios.post('/consulting/admin/requests/create', form);
      if(current()){toast.success(t('adminConsultingDashboard.create.createdSuccess'));onCreated();onClose();}
    } catch (err) {
      if(current())toast.error(t('adminConsultingDashboard.create.createFailed'));
    } finally {
      lock.current=false;if(current())setSaving(false);
    }
  }

  const inputStyle = {
    width: '100%',
    padding: '0.6rem 0.75rem',
    borderRadius: '6px',
    border: '1px solid var(--color-border)',
    background: 'var(--color-bg)',
    color: 'var(--color-text)',
    fontSize: '0.9rem',
    boxSizing: 'border-box',
  };

  const labelStyle = { display: 'block', fontWeight: 600, marginBottom: '0.35rem', fontSize: '0.85rem' };
  const fieldStyle = { marginBottom: '1rem' };

  return (
    <ConsultingModal title={t('adminConsultingDashboard.create.title')} busy={saving} onClose={onClose}>
        <form onSubmit={handleSubmit} className="co-schedule-form" data-track-private>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 1rem' }}>
            <div style={fieldStyle}>
              <label style={labelStyle}>{t('adminConsultingDashboard.create.fieldFirstName')}</label>
            <input aria-label={t('adminConsultingDashboard.create.fieldFirstName')} className="co-input" disabled={saving} value={form.first_name} onChange={e => setForm({ ...form, first_name: e.target.value })} required />
            </div>
            <div style={fieldStyle}>
              <label style={labelStyle}>{t('adminConsultingDashboard.create.fieldLastName')}</label>
            <input aria-label={t('adminConsultingDashboard.create.fieldLastName')} className="co-input" disabled={saving} value={form.last_name} onChange={e => setForm({ ...form, last_name: e.target.value })} required />
            </div>
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>{t('adminConsultingDashboard.create.fieldEmail')}</label>
            <input aria-label={t('adminConsultingDashboard.create.fieldEmail')} type="email" className="co-input" disabled={saving} value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} required />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>{t('adminConsultingDashboard.create.fieldPhone')}</label>
            <input aria-label={t('adminConsultingDashboard.create.fieldPhone')} type="tel" className="co-input" disabled={saving} value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>{t('adminConsultingDashboard.create.fieldBusinessName')}</label>
            <input aria-label={t('adminConsultingDashboard.create.fieldBusinessName')} className="co-input" disabled={saving} value={form.business_name} onChange={e => setForm({ ...form, business_name: e.target.value })} />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>{t('adminConsultingDashboard.create.fieldServiceTier')}</label>
            <select aria-label={t('adminConsultingDashboard.create.fieldServiceTier')} className="co-input" disabled={saving} value={form.service_tier} onChange={e => setForm({ ...form, service_tier: e.target.value })}>
              <option value="initial">{t('consultingUx.initialTier')}</option>
              <option value="foundation">{t('adminConsultingDashboard.create.tier.foundation')}</option>
              <option value="implementation">{t('adminConsultingDashboard.create.tier.implementation')}</option>
              <option value="transformation">{t('adminConsultingDashboard.create.tier.transformation')}</option>
            </select>
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>{t('adminConsultingDashboard.create.fieldAssignConsultant')}</label>
            <select aria-label={t('adminConsultingDashboard.create.fieldAssignConsultant')} className="co-input" disabled={saving} value={form.consultant_id} onChange={e => setForm({ ...form, consultant_id: e.target.value })}>
              <option value="">{t('adminConsultingDashboard.create.unassigned')}</option>
              {consultants.map(c => (
                <option key={c.id} value={c.id}>{c.first_name} {c.last_name} ({c.role})</option>
              ))}
            </select>
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>{t('adminConsultingDashboard.create.fieldDescription')}</label>
            <textarea aria-label={t('adminConsultingDashboard.create.fieldDescription')} className="co-input" rows={4} disabled={saving} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} />
          </div>
          <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', marginTop: '0.5rem' }}>
            <button type="button" onClick={onClose} style={{ padding: '0.6rem 1.25rem', borderRadius: '6px', border: '1px solid var(--color-border)', background: 'none', cursor: 'pointer', color: 'var(--color-text)' }}>
              {t('adminConsultingDashboard.create.cancel')}
            </button>
            <button type="submit" disabled={saving} style={{ padding: '0.6rem 1.25rem', borderRadius: '6px', border: 'none', background: 'var(--color-primary)', color: 'white', fontWeight: 600, cursor: saving ? 'not-allowed' : 'pointer' }}>
              {saving ? t('adminConsultingDashboard.create.creating') : t('adminConsultingDashboard.create.submit')}
            </button>
          </div>
        </form>
    </ConsultingModal>
  );
}

function RequestDetailModal({request,consultants,allowed,onClose,onRefresh}) {
  const {t}=useTranslation(),current=useConsultingCurrent(allowed),lock=useRef(false);
  const [status, setStatus] = useState(request.status);
  const [updating, setUpdating] = useState(false);
  const [assigningTo, setAssigningTo] = useState(request.consultant_id || '');
  const [assigning, setAssigning] = useState(false);
  const [note, setNote] = useState('');
  const [addingNote, setAddingNote] = useState(false);
  const [pendingStatus, setPendingStatus] = useState(null);

  const statusLabel = (s) => {
    const key = STATUS_I18N_KEYS[s];
    return key ? t(`adminConsultingDashboard.${key}`) : s;
  };
  const tierLabel = (v) => {
    const key = TIER_I18N_KEYS[v];
    return v==='initial'?t('consultingUx.initialTier'):key ? t(`adminConsultingDashboard.${key}`) : v;
  };
  const areaLabel = (a) => {
    const key = AREA_I18N_KEYS[a];
    return key ? t(`adminConsultingDashboard.${key}`) : a.split('_').join(' ');
  };

  async function updateStatus(newStatus) {
    if(!current()||lock.current||!(STATUS_TRANSITIONS[status]||[]).includes(newStatus))throw Error(t('consultingUx.actionUnavailable'));lock.current=true;
    try {
      setUpdating(true);
      await axios.patch(`/consulting/admin/requests/${request.id}/status`, { status: newStatus });
      setStatus(newStatus);
      if(!current())return;
      toast.success(t('adminConsultingDashboard.detail.statusUpdated'));
      onRefresh();
    } catch (err) {
      // Rethrow so the ConfirmDialog stays open and shows the failure instead
      // of closing as if the status change succeeded.
      toast.error(t('adminConsultingDashboard.detail.statusUpdateFailed'));
      throw err;
    } finally {lock.current=false;
      setUpdating(false);
    }
  }

  async function doAssign() {
    if(!current()||lock.current||!consultants.some(c=>String(c.id)===String(assigningTo)))return;lock.current=true;
    try {
      setAssigning(true);
      await axios.post('/consulting/admin/assign', { session_id: request.id, consultant_id: assigningTo });
      if(!current())return;
      toast.success(t('adminConsultingDashboard.detail.consultantAssigned'));
      onRefresh();
    } catch (err) {
      // G10-3 (Dec 6 slice A, D-1398/D-1401): the server refuses an
      // ineligible consultant (unapproved profile or inactive grant);
      // surface its reason so the admin knows what to fix instead of a
      // bare generic failure.
      toast.error(err.response?.data?.error || t('adminConsultingDashboard.detail.consultantAssignFailed'));
    } finally {lock.current=false;
      setAssigning(false);
    }
  }

  async function addNote() {
    if (!note.trim()) return;
    if(!current()||lock.current||!note.trim())return;lock.current=true;
    try {
      setAddingNote(true);
      await axios.patch(`/consulting/admin/sessions/${request.id}`, { notes: note });
      if(!current())return;
      toast.success(t('adminConsultingDashboard.detail.noteSaved'));
      setNote('');
    } catch {
      toast.error(t('adminConsultingDashboard.detail.noteSaveFailed'));
    } finally {lock.current=false;
      setAddingNote(false);
    }
  }

  const p = (key, val) => val ? (
    <p style={{ margin: '0.35rem 0' }}><strong>{t(`adminConsultingDashboard.detail.${key}`)}:</strong> {val}</p>
  ) : null;

  const inputStyle = { width: '100%', padding: '0.6rem 0.75rem', borderRadius: '6px', border: '1px solid var(--color-border)', background: 'var(--color-bg)', color: 'var(--color-text)', fontSize: '0.9rem', boxSizing: 'border-box' };

  return (
    <ConsultingModal title={[request.first_name,request.last_name].filter(Boolean).join(' ')||t('adminConsultingDashboard.row.view')} busy={updating||assigning||addingNote||!!pendingStatus} onClose={onClose} wide>
    <div className="co-actions"><Badge status={status}/><span className="co-muted">{tierLabel(request.service_tier)}</span></div>
    <div className="co-stack" data-track-private>
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem', marginBottom: '1.5rem' }}>
          <div>
            <h4 style={{ margin: '0 0 0.5rem', fontSize: '0.85rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-text-muted)' }}>{t('adminConsultingDashboard.detail.sectionContact')}</h4>
            {p('email', request.email)}
            {p('phone', request.phone)}
          </div>
          <div>
            <h4 style={{ margin: '0 0 0.5rem', fontSize: '0.85rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-text-muted)' }}>{t('adminConsultingDashboard.detail.sectionBusiness')}</h4>
            {p('businessName', request.business_name)}
            {p('currentPhase', request.current_phase ?? null)}
          </div>
        </div>

        {request.description && (
          <div style={{ marginBottom: '1.5rem' }}>
            <h4 style={{ margin: '0 0 0.5rem', fontSize: '0.85rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-text-muted)' }}>{t('adminConsultingDashboard.detail.sectionDescription')}</h4>
            <p style={{ margin: 0, background: 'var(--color-bg)', padding: '0.75rem 1rem', borderRadius: '6px', fontSize: '0.9rem', lineHeight: 1.6 }}>{request.description}</p>
          </div>
        )}

        {request.areas_of_help && request.areas_of_help.length > 0 && (
          <div style={{ marginBottom: '1.5rem' }}>
            <h4 style={{ margin: '0 0 0.5rem', fontSize: '0.85rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-text-muted)' }}>{t('adminConsultingDashboard.detail.sectionAreasOfHelp')}</h4>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
              {request.areas_of_help.map((a, i) => (
                <span key={i} style={{ background: 'var(--color-primary)', color: 'white', padding: '0.2rem 0.65rem', borderRadius: '12px', fontSize: '0.8rem' }}>
                  {areaLabel(a)}
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="co-panel"><h4>{t('adminConsultingDashboard.detail.updateStatus')}</h4>{['pending','contacted'].includes(status)&&<p className="co-muted">{t('consultingUx.initialScheduleOnly')} <Link className="co-secondary" to="/admin/consulting/scheduler">{t('adminConsultingScheduler.title')}</Link></p>}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            {Object.entries(STATUS_I18N_KEYS)
              .filter(([s]) => s === status || (STATUS_TRANSITIONS[status] || []).includes(s))
              .map(([s, key]) => (
              <button key={s} disabled={!allowed||updating||assigning||addingNote||s===status} onClick={() => setPendingStatus(s)} style={{
                padding: '0.4rem 0.9rem', borderRadius: '8px', border: `2px solid ${STATUS_COLORS[s] || '#6B7280'}`,
                background: s === status ? STATUS_COLORS[s] : 'transparent',
                color: s === status ? 'white' : STATUS_COLORS[s],
                fontWeight: 600, fontSize: '0.8rem', cursor: s === status ? 'default' : 'pointer',
              }}>{t(`adminConsultingDashboard.${key}`)}</button>
            ))}
          </div>
        </div>

        <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: '1.25rem', marginBottom: '1.25rem' }}>
          <h4 style={{ margin: '0 0 0.75rem', fontSize: '0.85rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-text-muted)' }}>{t('adminConsultingDashboard.detail.assignConsultant')}</h4>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <select className="co-input" aria-label={t('adminConsultingDashboard.detail.assignConsultant')} value={assigningTo} onChange={e => setAssigningTo(e.target.value)}>
              <option value="">{t('adminConsultingDashboard.create.unassigned')}</option>
              {consultants.map(c => (
                <option key={c.id} value={c.id}>{c.first_name} {c.last_name} ({c.role})</option>
              ))}
            </select>
            <button onClick={doAssign} disabled={!allowed||updating||assigning||addingNote||!assigningTo||!consultants.some(c=>String(c.id)===String(assigningTo))} style={{ padding: '0.6rem 1rem', borderRadius: '6px', border: 'none', background: 'var(--color-primary)', color: 'white', fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }}>
              {assigning ? t('adminConsultingDashboard.detail.assigning') : t('adminConsultingDashboard.detail.assign')}
            </button>
          </div>
        </div>

        <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: '1.25rem' }}>
          <h4 style={{ margin: '0 0 0.75rem', fontSize: '0.85rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-text-muted)' }}>{t('adminConsultingDashboard.detail.addNote')}</h4>
          <textarea
            aria-label={t('adminConsultingDashboard.detail.addNote')} value={note} onChange={e => setNote(e.target.value)}
            placeholder={t('adminConsultingDashboard.detail.notePlaceholder')}
            style={{ ...inputStyle, minHeight: '80px', resize: 'vertical', fontFamily: 'inherit', display: 'block', marginBottom: '0.5rem' }}
          />
          <button onClick={addNote} disabled={!allowed||updating||assigning||addingNote||!note.trim()} style={{ padding: '0.5rem 1rem', borderRadius: '6px', border: 'none', background: 'var(--color-primary)', color: 'white', fontWeight: 600, cursor: 'pointer' }}>
            {addingNote ? t('adminConsultingDashboard.detail.saving') : t('adminConsultingDashboard.detail.saveNote')}
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={!!pendingStatus}
        title={t('adminConsultingDashboard.detail.updateStatus')}
        message={pendingStatus ? t('adminConsultingDashboard.detail.confirmStatusMessage', { status: statusLabel(pendingStatus) }) : ''}
        onConfirm={async () => { await updateStatus(pendingStatus); }}
        onClose={() => setPendingStatus(null)}
      />
    </ConsultingModal>
  );
}

export default function ConsultingDashboard(){const scope=useConsultingScopeKey();return <DashboardBody key={scope}/>;}
function DashboardBody(){
 const {t,i18n}=useTranslation(),{user}=useAuth(),locale=i18n.resolvedLanguage||i18n.language||'en';const grant=useHasGrant('manage_operations'),allowed=grant.allowed&&!grant.loading,current=useConsultingCurrent(allowed),lock=useRef(false);
  const [selectedRequest, setSelectedRequest] = useState(null);
  const [showCreate, setShowCreate] = useState(false);
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterTier, setFilterTier] = useState('');
  const [archiveTarget, setArchiveTarget] = useState(null);
  const [contactTarget, setContactTarget] = useState(null);

  const requestsRead=useAbortableFetch(async signal=>{const {data}=await axios.get('/consulting/admin/requests?limit=200',{signal});if(!Array.isArray(data?.requests))throw Error('Requests unavailable');return data;},[]);
  const directoryRead=useAbortableFetch(async signal=>{const {data}=await axios.get('/consulting/admin/consultants',{signal});if(!Array.isArray(data))throw Error('Directory unavailable');return data;},[]);
  const statsRead=useAbortableFetch(async signal=>{const {data}=await axios.get('/consulting/admin/dashboard-stats',{signal});if(!data||typeof data!=='object')throw Error('Stats unavailable');return data;},[]);
  const ready=!requestsRead.loading&&!requestsRead.error&&!!requestsRead.data,directoryReady=!directoryRead.loading&&!directoryRead.error&&Array.isArray(directoryRead.data);
  const requests=ready?requestsRead.data.requests:[],consultants=directoryReady?directoryRead.data:[],stats=!statsRead.loading&&!statsRead.error?statsRead.data:null;
  const reload=()=>{setSelectedRequest(null);setContactTarget(null);setArchiveTarget(null);setShowCreate(false);requestsRead.reload();directoryRead.reload();statsRead.reload();};
  const canAct=item=>allowed&&ready&&item&&requests.some(r=>String(r.id)===String(item.id)&&r.status===item.status);
  // Typeahead suggestions from the latest loaded consulting-request rows.
  const consultingRequestSuggestItems = useMemo(() => {
    const seen = new Set();
    const items = [];
    for (const r of requests) {
      if (r.id == null || seen.has(r.id)) continue;
      seen.add(r.id);
      const title = `${r.first_name || ''} ${r.last_name || ''}`.trim() || r.email || String(r.id);
      items.push({ id: r.id, title, meta: r.email || undefined });
    }
    return items;
  }, [requests]);

  const filteredRequests = requests.filter(r => {
    if (filterStatus && r.status !== filterStatus) return false;
    if (filterTier && r.service_tier !== filterTier) return false;
    if (search) {
      const q = search.toLowerCase();
      const name = `${r.first_name} ${r.last_name}`.toLowerCase();
      if (!name.includes(q) && !r.email?.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  // Mark Contacted goes through a confirmation dialog; ConfirmDialog keeps
  // itself open and shows the error if the PATCH fails.
  async function confirmMarkContacted() {
    if(!canAct(contactTarget)||lock.current||!current())throw Error(t('consultingUx.actionUnavailable'));lock.current=true;try{await axios.patch(`/consulting/admin/requests/${contactTarget.id}/status`, { status: 'contacted' });
    if(current()){toast.success(t('adminConsultingDashboard.toast.contacted'));reload();}}finally{lock.current=false;}
  }

  // Archive goes through a confirmation dialog; ConfirmDialog keeps itself
  // open and shows the error if the PATCH fails.
  async function confirmArchive() {
    if(!canAct(archiveTarget)||lock.current||!current())throw Error(t('consultingUx.actionUnavailable'));lock.current=true;try{
    // Archiving runs the closeout checklist on the dedicated
    // endpoint; the generic status PATCH refuses 'archived'.
    await axios.post(`/consulting/admin/sessions/${archiveTarget.id}/archive`, {});
    if(current()){toast.success(t('adminConsultingDashboard.toast.archived'));reload();}}finally{lock.current=false;}
  }

  const inputStyle = { padding: '0.55rem 0.75rem', borderRadius: '6px', border: '1px solid var(--color-border)', background: 'var(--color-bg)', color: 'var(--color-text)', fontSize: '0.9rem' };

  const tierLabel = (v) => {
    const key = TIER_I18N_KEYS[v];
    return v==='initial'?t('consultingUx.initialTier'):key ? t(`adminConsultingDashboard.${key}`) : v;
  };

  const totalRevenue=stats?.revenue_currency==='USD'?formatAdminMinor(stats.total_revenue_cents,'USD',locale):'—';
  const count=value=>formatReportedInteger(value,locale);
  const nps=stats?.avg_nps!=null&&Number.isFinite(Number(stats.avg_nps))?Number(stats.avg_nps).toFixed(1):'—';
  const cancellation=(exactAdminInteger(stats?.completed_sessions)??0n)+(exactAdminInteger(stats?.cancelled_sessions)??0n)>0n&&stats?.cancellation_rate!=null?stats.cancellation_rate+'%':'—';
  return (
    <main className="consulting-experience co-admin-dashboard"><div className="co-shell">
      {/* Breadcrumb */}
      <nav style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', marginBottom: '1.25rem' }}>
        <Link to="/admin" style={{ color: 'var(--color-primary)', textDecoration: 'none' }}>{t('adminConsultingDashboard.breadcrumb.admin')}</Link>
        {' / '}
        <span>{t('adminConsultingDashboard.breadcrumb.here')}</span>
      </nav>

      <header className="co-header">
        <h1 style={{ margin: 0, fontSize: '1.75rem', fontWeight: 700 }}>{t('adminConsultingDashboard.title')}</h1>
        <button disabled={!allowed||!ready||!directoryReady} onClick={()=>setShowCreate(true)} style={{ padding: '0.65rem 1.25rem', borderRadius: '8px', border: 'none', background: 'var(--color-primary)', color: 'white', fontWeight: 600, cursor: 'pointer', fontSize: '0.9rem' }}>
          + {t('adminConsultingDashboard.create.submit')}
        </button>
      </header>
      {statsRead.loading&&<div className="co-state" role="status">{t('common.loading')}</div>}{statsRead.error&&<AdminErrorState onRetry={statsRead.reload}/>}
      {/* Stats Grid */}
      <div className="co-grid co-dashboard-kpis">
        <StatCard label={t('adminConsultingDashboard.stats.pendingRequests')} value={count(stats?.pending_requests)} color="#FFA500" />
        <StatCard label={t('adminConsultingDashboard.stats.scheduledSessions')} value={count(stats?.scheduled_sessions)} color="#0EA5E9" />
        <StatCard label={t('adminConsultingDashboard.stats.sessionsCompleted')} value={count(stats?.completed_sessions)} color="#10B981" />
        <StatCard label={t('adminConsultingDashboard.stats.activeClients')} value={count(stats?.total_clients)} />
        <StatCard label={t('consultingUx.usdGrossRevenue')} value={totalRevenue} color="#10B981" />
        <StatCard label={t('adminConsultingDashboard.stats.avgNps')} value={nps} />
        <StatCard label={t('adminConsultingDashboard.stats.cancellationRate')} value={cancellation} color="#EF4444" />
        <StatCard label={t('consultingUx.activePackages')} value={count(stats?.active_packages)} />
      </div>

      {/* Group 10 item 504: consultant profile approvals */}
      <ProfileApprovals />

      {/* G10-8 (D-938, D-963): below-floor cut requests */}
      <CutRequests />

      {/* Requests Table */}
      {directoryRead.error&&<AdminErrorState onRetry={directoryRead.reload}/>}
      {ready&&<p className="co-muted">{t('consultingUx.loadedRecords',{count:requests.length,total:requestsRead.data.total??'—'})}</p>}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '0.75rem' }}>
        <h2 style={{ margin: 0, fontSize: '1.2rem', fontWeight: 700 }}>{t('adminConsultingDashboard.requestsTitle', { count: filteredRequests.length })}</h2>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <div className="co-filter-search">
            <SuggestDropdown
              id="consulting-dashboard-search"
              items={consultingRequestSuggestItems}
              value={search}
              onQueryChange={setSearch}
              onSelect={(item) => setSearch(item.title || '')}
              recentsKey={'oxsteed_admin_consulting_dashboard_search_recents:'+String(user?.id||'')}
              placeholder={t('adminConsultingDashboard.filters.searchPlaceholder')}
              ariaLabel={t('adminConsultingDashboard.filters.searchPlaceholder')}
              className="sd-admin-adaptive"
            />
          </div>
          <select className="co-input" aria-label={t('adminConsultingDashboard.filters.allStatus')} value={filterStatus} onChange={e => setFilterStatus(e.target.value)}>
            <option value="">{t('adminConsultingDashboard.filters.allStatus')}</option>
            {Object.entries(STATUS_I18N_KEYS).map(([s, key]) => <option key={s} value={s}>{t(`adminConsultingDashboard.${key}`)}</option>)}
          </select>
          <select className="co-input" aria-label={t('adminConsultingDashboard.filters.allTiers')} value={filterTier} onChange={e => setFilterTier(e.target.value)}>
            <option value="">{t('adminConsultingDashboard.filters.allTiers')}</option>
            <option value="initial">{t('consultingUx.initialTier')}</option>
            <option value="foundation">{t('adminConsultingDashboard.create.tier.foundation')}</option>
            <option value="implementation">{t('adminConsultingDashboard.create.tier.implementation')}</option>
            <option value="transformation">{t('adminConsultingDashboard.create.tier.transformation')}</option>
          </select>
          {(search || filterStatus || filterTier) && (
            <button onClick={() => { setSearch(''); setFilterStatus(''); setFilterTier(''); }} style={{ ...inputStyle, cursor: 'pointer', background: 'none', color: 'var(--color-text-muted)' }}>
              {t('adminConsultingDashboard.filters.clear')}
            </button>
          )}
        </div>
      </div>

      {requestsRead.loading?<div className="co-state" role="status">{t('common.loading')}</div>:requestsRead.error?<AdminErrorState onRetry={requestsRead.reload}/>:filteredRequests.length === 0 ? (
        <div style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: '10px', padding: '3rem', textAlign: 'center' }}>
          {requests.length === 0 ? (
            <>
              <p style={{ fontSize: '1.1rem', fontWeight: 600, marginBottom: '0.5rem' }}>{t('adminConsultingDashboard.empty.title')}</p>
              <p style={{ color: 'var(--color-text-muted)', marginBottom: '1.5rem' }}>{t('adminConsultingDashboard.empty.subtitle')}</p>
              <button disabled={!allowed||!ready||!directoryReady} onClick={()=>setShowCreate(true)} style={{ padding: '0.65rem 1.5rem', borderRadius: '8px', border: 'none', background: 'var(--color-primary)', color: 'white', fontWeight: 600, cursor: 'pointer' }}>
                {t('adminConsultingDashboard.empty.createFirst')}
              </button>
            </>
          ) : (
            <p style={{ color: 'var(--color-text-muted)' }}>{t('adminConsultingDashboard.empty.noMatch')}</p>
          )}
        </div>
      ) : (
        <div className="co-table-wrap co-table-mobile" data-track-private><table className="co-table" role="table">
            <thead>
              <tr>
                {['table.name', 'table.email', 'table.serviceTier', 'table.status', 'table.submitted', 'table.consultant', 'table.actions'].map(key => (
                  <th key={key} style={{ background: 'var(--color-bg)', padding: '0.85rem 1rem', textAlign: 'left', borderBottom: '2px solid var(--color-border)', fontWeight: 600, fontSize: '0.85rem', whiteSpace: 'nowrap' }}>
                    {t(`adminConsultingDashboard.${key}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredRequests.map(req => (
                <tr key={req.id} style={{ borderBottom: '1px solid var(--color-border)' }}>
                  <td data-label={t('adminConsultingDashboard.table.name')} style={{ padding: '0.85rem 1rem', fontWeight: 600, whiteSpace: 'nowrap' }}>{req.first_name} {req.last_name}</td>
                  <td data-label={t('adminConsultingDashboard.table.email')} style={{ padding: '0.85rem 1rem', fontSize: '0.9rem' }}>{req.email}</td>
                  <td data-label={t('adminConsultingDashboard.table.serviceTier')} style={{ padding: '0.85rem 1rem' }}>
                    <span style={{ background: 'var(--color-bg)', padding: '0.2rem 0.6rem', borderRadius: '6px', fontSize: '0.8rem', fontWeight: 600 }}>{tierLabel(req.service_tier)}</span>
                  </td>
                  <td data-label={t('adminConsultingDashboard.table.status')} style={{ padding: '0.85rem 1rem' }}><Badge status={req.status} /></td>
                  <td data-label={t('adminConsultingDashboard.table.submitted')} style={{ padding: '0.85rem 1rem', fontSize: '0.85rem', whiteSpace: 'nowrap', color: 'var(--color-text-muted)' }}>
                    {req.created_at ? new Date(req.created_at).toLocaleDateString() : '-'}
                  </td>
                  <td data-label={t('adminConsultingDashboard.table.consultant')} style={{ padding: '0.85rem 1rem', fontSize: '0.85rem' }}>
                    {req.consultant_id ? (
                      <span style={{ color: '#10B981', fontWeight: 600 }}>{t('adminConsultingDashboard.table.assigned')}</span>
                    ) : (
                      <span style={{ color: 'var(--color-text-muted)' }}>{t('adminConsultingDashboard.table.unassigned')}</span>
                    )}
                  </td>
                  <td data-label={t('adminConsultingDashboard.table.actions')} style={{ padding: '0.85rem 1rem' }}>
                    <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                      <button onClick={() => setSelectedRequest(req)} style={{ padding: '0.35rem 0.7rem', borderRadius: '5px', border: '1px solid var(--color-primary)', background: 'none', color: 'var(--color-primary)', fontSize: '0.8rem', cursor: 'pointer', fontWeight: 600 }}>
                        {t('adminConsultingDashboard.row.view')}
                      </button>
                      {req.status === 'pending' && (
                        <button disabled={!canAct(req)} onClick={()=>setContactTarget(req)} style={{ padding: '0.35rem 0.7rem', borderRadius: '5px', border: '1px solid #4F46E5', background: 'none', color: '#4F46E5', fontSize: '0.8rem', cursor: 'pointer', fontWeight: 600 }}>
                          {t('adminConsultingDashboard.row.markContacted')}
                        </button>
                      )}
                      <button disabled={!canAct(req)} onClick={()=>setArchiveTarget(req)} style={{ padding: '0.35rem 0.7rem', borderRadius: '5px', border: '1px solid var(--color-border)', background: 'none', color: 'var(--color-text-muted)', fontSize: '0.8rem', cursor: 'pointer' }}>
                        {t('adminConsultingDashboard.row.archive')}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selectedRequest&&ready&&requests.some(r=>String(r.id)===String(selectedRequest.id))&&(
        <RequestDetailModal
          key={selectedRequest.id} request={requests.find(r=>String(r.id)===String(selectedRequest.id))} allowed={allowed} consultants={consultants}
          onClose={() => setSelectedRequest(null)}
          onRefresh={reload}
        />
      )}

      {showCreate&&allowed&&ready&&directoryReady&&(
        <CreateRequestModal
          consultants={consultants} allowed={allowed}
          onClose={() => setShowCreate(false)}
          onCreated={reload}
        />
      )}

      <ConfirmDialog
        open={!!contactTarget&&ready} confirmDisabled={!canAct(contactTarget)}
        title={t('adminConsultingDashboard.dialog.markContactedTitle')}
        message={contactTarget ? t('adminConsultingDashboard.dialog.markContactedMessage', { firstName: contactTarget.first_name, lastName: contactTarget.last_name }) : ''}
        onConfirm={confirmMarkContacted}
        onClose={() => setContactTarget(null)}
      />

      <ConfirmDialog
        open={!!archiveTarget&&ready} confirmDisabled={!canAct(archiveTarget)}
        danger
        title={t('adminConsultingDashboard.dialog.archiveTitle')}
        message={archiveTarget ? t('adminConsultingDashboard.dialog.archiveMessage', { firstName: archiveTarget.first_name, lastName: archiveTarget.last_name }) : ''}
        onConfirm={confirmArchive}
        onClose={() => setArchiveTarget(null)}
      />
    </div></main>
  );
}
