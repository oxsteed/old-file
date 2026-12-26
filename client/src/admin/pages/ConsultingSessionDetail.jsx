import { useState,useEffect,useRef } from 'react';
import { ConsultingBadge,useConsultingCurrent,useConsultingScopeKey } from '../lib/ConsultingAdminScope';
import AdminErrorState from '../lib/AdminErrorState';
import '../../styles/ConsultingExperience.css';
import './ConsultingAdminExperience.css';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import axios from '../../api/axios';
import toast from 'react-hot-toast';
import ActionItemsPanel from '../../components/ActionItemsPanel';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import ConfirmDialog from '../lib/ConfirmDialog';
import { confidentialityApi, downloadEngagementRecord } from '../../api/consultantConfidentiality';
import { closeoutApi } from '../../api/consultantCloseout';
import './ConsultingSessionDetail.css';

const STATUS_COLORS = {
  pending: '#FFA500',
  scheduled: '#0EA5E9',
  completed: '#10B981',
  cancelled: '#EF4444',
};

export default function ConsultingSessionDetail(props){const scope=useConsultingScopeKey();return <DetailBody key={JSON.stringify([scope,props.session?.id])} {...props}/>;}
function DetailBody({session,onClose,onStatusUpdate,allowed=true,onBusyChange}){
  const {t,i18n}=useTranslation();const locale=i18n.resolvedLanguage||i18n.language||'en';
  const current=useConsultingCurrent(allowed),readCurrent=useConsultingCurrent(),actionLock=useRef(false),seq=useRef({});
  const [readErrors,setReadErrors]=useState({}),[scheduledLoading,setScheduledLoading]=useState(true);
  const beginRead=key=>{const n=(seq.current[key]||0)+1;seq.current[key]=n;setReadErrors(e=>({...e,[key]:false}));return n;};
  const readMatches=(key,n)=>readCurrent()&&seq.current[key]===n;
  const readFail=(key,n)=>{if(readMatches(key,n))setReadErrors(e=>({...e,[key]:true}));};
  const beginAction=(write=true)=>{if(actionLock.current||!(write?current():readCurrent()))return false;actionLock.current=true;return true;};
  const finishAction=()=>{actionLock.current=false;};
  const [activeTab, setActiveTab] = useState('overview');
  const [updateLoading, setUpdateLoading] = useState(false);
  const [notes, setNotes] = useState(session.notes || '');
  const [notesLoading, setNotesLoading] = useState(false);
  const [selectedConsultant, setSelectedConsultant] = useState(session.consultant_assigned_id || '');
  const [assigningConsultant, setAssigningConsultant] = useState(false);
  const [confirmCompleteOpen, setConfirmCompleteOpen] = useState(false);
  const [confirmNoShowOpen, setConfirmNoShowOpen] = useState(false);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
  // Group 10 Slice C (519): the scheduled row for this session, resolved
  // so the Cancel button can hit the unified cancel endpoint. Null when
  // the session has no appointment yet.
  const [scheduledDetail, setScheduledDetail] = useState(null);
  // Group 10 Slice E (526-530): the milestone board, read-only for admin.
  const [deliverables, setDeliverables] = useState([]);
  const [deliverablesLoading, setDeliverablesLoading] = useState(true);
  // Group 10 Slice F (531-535): change requests and history, read-only
  // for admin, plus admin pause/resume.
  const [changeRequests, setChangeRequests] = useState([]);
  const [changeEvents, setChangeEvents] = useState([]);
  const [changesLoading, setChangesLoading] = useState(true);
  const [pauseReason, setPauseReason] = useState('');
  const [pauseBusy, setPauseBusy] = useState(false);
  // Group 10 Slice G (536-540): participants, confidentiality
  // acknowledgment, and document sharing, read-only for admin except
  // document sharing and the record export.
  const [participants, setParticipants] = useState(null);
  const [confidentiality, setConfidentiality] = useState(null);
  const [confidentialityLoading, setConfidentialityLoading] = useState(true);
  const [confidentialityBusy, setConfidentialityBusy] = useState('');
  const [expiryDrafts, setExpiryDrafts] = useState({});
  const [clearedExpiry, setClearedExpiry] = useState({});
  const [visibilityDrafts, setVisibilityDrafts] = useState({});
  const [shareDrafts, setShareDrafts] = useState({});
  // Group 10 Slice H (541-545): the closeout checklist, confirmations,
  // follow-ups, feedback request, and archive. The admin reads the
  // checklist, confirms on the client's behalf only (never for the
  // consultant), and archives or unarchives the engagement.
  const [closeout, setCloseout] = useState(null);
  const [closeoutLoading, setCloseoutLoading] = useState(true);
  const [closeoutBusy, setCloseoutBusy] = useState('');

  // Refetch and reset per-session state whenever the viewed session changes,
  // so consultants and notes never bleed across sessions.
  const { data: consultantsData, loading: consultantsLoading,error:consultantsError,reload:reloadConsultants } = useAbortableFetch(async (signal) => {
    const response = await axios.get('/consulting/admin/consultants', { signal });
    if(!Array.isArray(response.data))throw Error('Consultants unavailable');return response.data;
  }, [session.id]);

  const consultants=!consultantsLoading&&!consultantsError&&Array.isArray(consultantsData)?consultantsData:[];
  const anyBusy=!!(updateLoading||notesLoading||assigningConsultant||pauseBusy||confidentialityBusy||closeoutBusy);
  useEffect(()=>{onBusyChange?.(anyBusy);return()=>onBusyChange?.(false);},[anyBusy,onBusyChange]);

  useEffect(() => {
    setNotes(session.notes || '');
    setSelectedConsultant(session.consultant_assigned_id || '');
    setActiveTab('overview');
  }, [session.id, session.notes, session.consultant_assigned_id]);

  // Missing appointment is a distinct 404; an unavailable read may not
  // silently switch the cancellation endpoint or claim there are no records.
  const loadScheduled=()=>{
    const n=beginRead('scheduled');setScheduledLoading(true);setScheduledDetail(null);
    return axios.get(`/scheduling/sessions/by-consulting/${session.id}`).then(({data})=>{
      if(!data||!Object.hasOwn(data,'scheduled'))throw Error('Appointment unavailable');
      if(readMatches('scheduled',n))setScheduledDetail(data);
    }).catch(err=>{if(err.response?.status===404&&readMatches('scheduled',n))setScheduledDetail({scheduled:null});else readFail('scheduled',n);}).finally(()=>{if(readMatches('scheduled',n))setScheduledLoading(false);});
  };
  useEffect(()=>{loadScheduled();},[session.id]);
  const loadDeliverables=()=>{
    const n=beginRead('deliverables');setDeliverables([]);setDeliverablesLoading(true);
    return axios.get(`/consulting/admin/sessions/${session.id}/deliverables`).then(({data})=>{if(!Array.isArray(data?.deliverables))throw Error('Deliverables unavailable');if(readMatches('deliverables',n))setDeliverables(data.deliverables);})
    .catch(()=>readFail('deliverables',n)).finally(()=>{if(readMatches('deliverables',n))setDeliverablesLoading(false);});
  };
  useEffect(()=>{loadDeliverables();},[session.id]);
  const loadChanges=()=>{
    const n=beginRead('changes');setChangesLoading(true);setChangeRequests([]);setChangeEvents([]);
    return Promise.all([axios.get(`/consulting/admin/sessions/${session.id}/change-requests`),axios.get(`/consulting/admin/sessions/${session.id}/history`)]).then(([req,hist])=>{
      if(!Array.isArray(req.data?.changeRequests)||!Array.isArray(hist.data?.events))throw Error('Changes unavailable');
      if(readMatches('changes',n)){setChangeRequests(req.data.changeRequests);setChangeEvents(hist.data.events);}
    }).catch(()=>readFail('changes',n)).finally(()=>{if(readMatches('changes',n))setChangesLoading(false);});
  };
  useEffect(()=>{loadChanges();},[session.id]);
  const loadConfidentiality=()=>{
    const n=beginRead('confidentiality');setConfidentialityLoading(true);setParticipants(null);setConfidentiality(null);
    return Promise.all([confidentialityApi.listAdminParticipants(session.id),confidentialityApi.getAdminConfidentiality(session.id)]).then(([part,conf])=>{
      if(!Array.isArray(part.data?.core)||!Array.isArray(part.data?.participants)||!Array.isArray(conf.data?.parties))throw Error('Confidentiality unavailable');
      if(readMatches('confidentiality',n)){setParticipants(part.data);setConfidentiality(conf.data);}
    }).catch(()=>readFail('confidentiality',n)).finally(()=>{if(readMatches('confidentiality',n))setConfidentialityLoading(false);});
  };
  useEffect(()=>{loadConfidentiality();},[session.id]);
  const loadCloseout=()=>{
    const n=beginRead('closeout');setCloseoutLoading(true);setCloseout(null);
    return closeoutApi.getAdminCloseout(session.id).then(({data})=>{
      if(!Array.isArray(data?.checklist)||typeof data?.archiveEligible!=='boolean'||!Array.isArray(data?.followUps))throw Error('Closeout unavailable');if(readMatches('closeout',n))setCloseout(data);
    }).catch(()=>readFail('closeout',n)).finally(()=>{if(readMatches('closeout',n))setCloseoutLoading(false);});
  };
  useEffect(()=>{loadCloseout();},[session.id]);
  const closeoutReady=!closeoutLoading&&!readErrors.closeout&&!!closeout;
  const sharingReady=!confidentialityLoading&&!readErrors.confidentiality&&!deliverablesLoading&&!readErrors.deliverables&&!!participants&&!!confidentiality;
  const changesReady=!changesLoading&&!readErrors.changes;
  const scheduledReady=!scheduledLoading&&!readErrors.scheduled&&!!scheduledDetail;
  const errorPanel=key=><AdminErrorState onRetry={{deliverables:loadDeliverables,changes:loadChanges,confidentiality:loadConfidentiality,closeout:loadCloseout,scheduled:loadScheduled}[key]}/>;

  async function confirmCloseoutForClient() {
    if(!closeoutReady||!beginAction(true))return;
    try {
      setCloseoutBusy('confirm-client');
      await closeoutApi.confirmAdminCloseout(session.id, { on_behalf_of: 'client' });
      if(!readCurrent())return;
      toast.success(t('consultantCloseout.confirmedToast'));
      await loadCloseout();
    } catch (err) {
      toast.error(err.response?.data?.error || t('common.errorUpdating'));
    } finally {finishAction();
      setCloseoutBusy('');
    }
  }

  async function archiveEngagement() {
    if(!closeoutReady||!closeout.archiveEligible||!beginAction(true))return;
    try {
      setCloseoutBusy('archive');
      await closeoutApi.archiveAdminEngagement(session.id);
      if(!readCurrent())return;
      toast.success(t('consultantCloseout.archivedToast'));
      await loadCloseout();
      onStatusUpdate();
    } catch (err) {
      toast.error(err.response?.data?.error || t('common.errorUpdating'));
    } finally {finishAction();
      setCloseoutBusy('');
    }
  }

  async function unarchiveEngagement() {
    if(!closeoutReady||!beginAction(true))return;
    try {
      setCloseoutBusy('unarchive');
      await closeoutApi.unarchiveAdminEngagement(session.id);
      if(!readCurrent())return;
      toast.success(t('consultantCloseout.unarchivedToast'));
      await loadCloseout();
      onStatusUpdate();
    } catch (err) {
      toast.error(err.response?.data?.error || t('common.errorUpdating'));
    } finally {finishAction();
      setCloseoutBusy('');
    }
  }

  async function exportRecord() {
    if(!beginAction(false))return;
    try {
      setConfidentialityBusy('export');
      const { data } = await confidentialityApi.exportAdminRecord(session.id);
      if(!readCurrent())return;
      downloadEngagementRecord(data, session.id);
      if(!readCurrent())return;
      toast.success(t('consultantConfidentiality.exported'));
    } catch {
      toast.error(t('consultantConfidentiality.exportError'));
    } finally {finishAction();
      setConfidentialityBusy('');
    }
  }

  async function saveSharing(doc, deliverableId) {
    const visibility = visibilityDrafts[doc.id] || doc.visibility;
    const payload = { visibility };
    if (clearedExpiry[doc.id]) {
      payload.expires_at = null;
    } else if (expiryDrafts[doc.id]) {
      const expiry=new Date(expiryDrafts[doc.id]+'T23:59:59.999Z');if(!Number.isFinite(expiry.getTime())||expiry.toISOString().slice(0,10)!==expiryDrafts[doc.id]){toast.error(t('consultingUx.invalidSessionDetails'));return;}payload.expires_at=expiry.toISOString();
    }
    if (visibility === 'limited') {
      payload.shared_with = shareDrafts[doc.id] ?? doc.sharedWith ?? [];
    }
    if(!sharingReady||!deliverables.some(item=>String(item.id)===String(deliverableId)&&(item.documents||[]).some(d=>String(d.id)===String(doc.id)))||!beginAction(true))return;
    try {
      setConfidentialityBusy(`sharing-${doc.id}`);
      await confidentialityApi.updateAdminDocumentSharing(session.id, deliverableId, doc.id, payload);
      if(!readCurrent())return;
      toast.success(t('consultantConfidentiality.sharingUpdated'));
      await Promise.all([loadConfidentiality(), loadDeliverables()]);
    } catch (err) {
      toast.error(err.response?.data?.error || t('common.errorUpdating'));
    } finally {finishAction();
      setConfidentialityBusy('');
    }
  }

  function toggleShare(doc, userId) {
    setShareDrafts((prev) => {
      const current = new Set(prev[doc.id] ?? doc.sharedWith ?? []);
      if (current.has(userId)) current.delete(userId);
      else current.add(userId);
      return { ...prev, [doc.id]: [...current] };
    });
  }

  async function pauseEngagement() {
    if (pauseReason.trim().length < 10) {
      toast.error(t('consultantChange.reasonRequired'));
      return;
    }
    if(!changesReady||pauseReason.trim().length<10||!beginAction(true))return;
    try {
      setPauseBusy(true);
      await axios.post(`/consulting/admin/sessions/${session.id}/pause`, { reason: pauseReason.trim() });
      if(!readCurrent())return;
      toast.success(t('consultantChange.paused'));
      setPauseReason('');
      await loadChanges();
      onStatusUpdate();
    } catch (err) {
      toast.error(err.response?.data?.error || t('common.errorUpdating'));
    } finally {finishAction();
      setPauseBusy(false);
    }
  }

  async function resumeEngagement() {
    if(!changesReady||!beginAction(true))return;
    try {
      setPauseBusy(true);
      await axios.post(`/consulting/admin/sessions/${session.id}/resume`);
      if(!readCurrent())return;
      toast.success(t('consultantChange.resumed'));
      await loadChanges();
      onStatusUpdate();
    } catch (err) {
      toast.error(err.response?.data?.error || t('common.errorUpdating'));
    } finally {finishAction();
      setPauseBusy(false);
    }
  }

  async function assignConsultant() {
    if (!selectedConsultant) {
      toast.error(t('adminConsultingSessionDetail.toast.selectConsultant'));
      return;
    }

    if(consultantsLoading||!!consultantsError||!consultants.some(c=>String(c.user_id)===String(selectedConsultant))||!beginAction(true))return;
    try {
      setAssigningConsultant(true);
      await axios.patch(`/consulting/admin/sessions/${session.id}`, {
        consultant_assigned_id: selectedConsultant,
      });
      if(!readCurrent())return;
      toast.success(t('adminConsultingSessionDetail.toast.consultantAssigned'));
      onStatusUpdate();
    } catch (err) {
      toast.error(t('adminConsultingSessionDetail.toast.assignConsultantFailed'));
    } finally {finishAction();
      setAssigningConsultant(false);
    }
  }

  // Completion is confirmation-gated: the generic status select and the
  // "Mark Completed" button both open the same ConfirmDialog.
  function requestComplete() {
    setConfirmCompleteOpen(true);
  }

  async function confirmMarkSessionComplete() {
    if(false||!beginAction(true))throw Error(t('consultingUx.actionUnavailable'));
    try {
      setUpdateLoading(true);
      await axios.patch(`/consulting/admin/sessions/${session.id}/complete`);
      if(!readCurrent())return;
      toast.success(t('adminConsultingSessionDetail.toast.markedComplete'));
      onStatusUpdate();
    } catch (err) {
      // Rethrow so the ConfirmDialog stays open and shows the failure instead
      // of closing as if the session was completed. A future-dated session
      // (Slice C, item 520) is refused by the server: say so plainly.
      if (err.response?.data?.error === 'session_not_started') {
        toast.error(t('adminConsultingSessionDetail.toast.sessionNotStarted'));
      } else if (err.response?.data?.code === 'checklist_incomplete') {
        // G10-16: milestones still undelivered or unaccepted block
        // completion; the dialog stays open so the admin can go deliver.
        toast.error(t('adminConsultingSessionDetail.toast.deliverablesIncomplete'));
      } else {
        toast.error(t('adminConsultingSessionDetail.toast.markCompleteFailed'));
      }
      throw err;
    } finally {finishAction();
      setUpdateLoading(false);
    }
  }

  // Cancellation (Slice C, item 519) is confirmation-gated with a required
  // reason and goes through the unified cancel endpoint, which moves both
  // the scheduled row and the session in one transaction. Refunds stay on
  // the admin refund endpoint: this only records the cancellation.
  function requestCancel() {
    setConfirmCancelOpen(true);
  }

  async function confirmCancelSession(reason) {
    const scheduledId=scheduledDetail?.scheduled?.id;
    if(!scheduledReady||!beginAction(true))throw Error(t('consultingUx.actionUnavailable'));
    try {
      setUpdateLoading(true);
      if (scheduledId) {
        await axios.post(`/scheduling/sessions/${scheduledId}/cancel`, {
          reason: reason || null,
          refund_requested: false,
        });
      } else {
        // No appointment row: the dedicated admin cancel endpoint
        // carries the mirror, notices, payable void, and audit. The
        // generic status PATCH refuses 'cancelled'.
        await axios.post(`/consulting/admin/sessions/${session.id}/cancel`, {
          reason: reason || null,
          refund_requested: false,
        });
      }
      if(!readCurrent())return;
      toast.success(t('adminConsultingSessionDetail.toast.cancelled'));
      onStatusUpdate();
      onClose();
    } catch (err) {
      toast.error(t('adminConsultingSessionDetail.toast.cancelFailed'));
      throw err;
    } finally {finishAction();
      setUpdateLoading(false);
    }
  }

  // No-show is confirmation-gated via the shared ConfirmDialog.
  function requestNoShow() {
    setConfirmNoShowOpen(true);
  }

  async function confirmMarkSessionNoShow() {
    if(false||!beginAction(true))throw Error(t('consultingUx.actionUnavailable'));
    try {
      setUpdateLoading(true);
      await axios.patch(`/consulting/admin/sessions/${session.id}/no-show`);
      if(!readCurrent())return;
      toast.success(t('adminConsultingSessionDetail.toast.markedNoShow'));
      onStatusUpdate();
    } catch (err) {
      // Rethrow so the ConfirmDialog stays open and shows the failure instead
      // of closing as if the session was marked no-show.
      toast.error(t('adminConsultingSessionDetail.toast.markNoShowFailed'));
      throw err;
    } finally {finishAction();
      setUpdateLoading(false);
    }
  }

  async function updateSessionStatus(sessionId, newStatus) {
    if(String(sessionId)!==String(session.id)||!beginAction(true))return;
    try {
      setUpdateLoading(true);
      await axios.patch(`/consulting/admin/sessions/${sessionId}`, {
        status: newStatus,
      });
      if(!readCurrent())return;
      toast.success(t('adminConsultingSessionDetail.toast.statusUpdated'));
      onStatusUpdate();
      onClose();
    } catch (err) {
      toast.error(t('adminConsultingSessionDetail.toast.statusUpdateFailed'));
    } finally {finishAction();
      setUpdateLoading(false);
    }
  }

  async function saveNotes() {
    if (!notes.trim()) {
      toast.error(t('adminConsultingSessionDetail.toast.noteRequired'));
      return;
    }

    if(!notes.trim()||!beginAction(true))return;
    try {
      setNotesLoading(true);
      await axios.patch(`/consulting/admin/sessions/${session.id}`, {
        notes: notes,
      });
      if(!readCurrent())return;
      toast.success(t('adminConsultingSessionDetail.toast.notesSaved'));
      onStatusUpdate();
    } catch (err) {
      toast.error(t('adminConsultingSessionDetail.toast.saveNotesFailed'));
    } finally {finishAction();
      setNotesLoading(false);
    }
  }

  const containerStyle = {
    background: 'var(--color-surface)',
    borderRadius: '8px',
    padding: '2rem',
    maxWidth: '700px',
    width: '100%',
    maxHeight: '90vh',
    overflowY: 'auto',
  };

  const sectionStyle = {
    marginBottom: '1.5rem',
  };

  const sectionTitleStyle = {
    fontSize: '1.1rem',
    fontWeight: 600,
    marginBottom: '1rem',
  };

  const labelStyle = {
    fontWeight: 600,
    marginTop: '0.5rem',
    marginBottom: '0.25rem',
  };

  const inputStyle = {
    width: '100%',
    padding: '0.75rem',
    borderRadius: '6px',
    border: '1px solid var(--color-border)',
    background: 'var(--color-bg)',
    color: 'var(--color-text)',
    fontSize: '0.95rem',
    marginBottom: '0.5rem',
  };

  const buttonStyle = {
    padding: '0.75rem 1.5rem',
    borderRadius: '6px',
    background: 'var(--color-primary)',
    color: 'white',
    border: 'none',
    cursor: 'pointer',
    fontWeight: 600,
  };

  const badgeStyle = (color) => ({
    display: 'inline-block',
    background: color || 'var(--color-bg)',
    color: 'white',
    padding: '0.35rem 0.75rem',
    borderRadius: '12px',
    fontSize: '0.85rem',
    fontWeight: 500,
  });

  const tabsStyle = {
    display: 'flex',
    gap: '0.5rem',
    marginBottom: '1.5rem',
    borderBottom: '1px solid var(--color-border)',
  };

  const tabStyle = (isActive) => ({
    padding: '0.75rem 1rem',
    cursor: 'pointer',
    fontWeight: isActive ? '600' : '500',
    color: isActive ? 'var(--color-primary)' : 'var(--color-text-muted)',
    borderBottom: isActive ? '2px solid var(--color-primary)' : 'none',
    marginBottom: '-1px',
    transition: 'all 0.2s',
  });

  return (
    <div className="consulting-experience co-session-detail co-stack" data-track-private>
      {/* Header */}
      <div style={{ marginBottom: '.25rem' }}>
        <div style={{
          display: 'flex',
          gap: '1rem',
          alignItems: 'center',
          flexWrap: 'wrap',
        }}>
          <ConsultingBadge status={session.status} label={t('adminConsultingSessions.status.'+(session.status==='no_show'?'noShow':session.status==='in_progress'?'inProgress':session.status),{defaultValue:session.status})}/>
          <span className="co-muted">{session.service_tier==='initial'?t('consultingUx.initialTier'):t('adminConsultingSessions.tiers.'+session.service_tier,{defaultValue:session.service_tier||'—'})}</span>
        </div>
      </div>

      {/* Tabs */}
      <div className="co-tabs" role="tablist" aria-label={t('consultingUx.detail.consultation')}>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab==='overview'} tabIndex={activeTab==='overview'?0:-1} id="co-detail-overview"
          aria-controls="overview-panel"
          style={tabStyle(activeTab === 'overview')}
          onClick={() => setActiveTab('overview')}
          onKeyDown={(e) => {
            if(['ArrowRight','ArrowLeft','End'].includes(e.key)){e.preventDefault();setActiveTab('action-items');document.getElementById('co-detail-action-items')?.focus();}
            if(e.key==='Home'){e.preventDefault();setActiveTab('overview');document.getElementById('co-detail-overview')?.focus();}
          }}
        >
          {t('analytics.overview')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab==='action-items'} tabIndex={activeTab==='action-items'?0:-1} id="co-detail-action-items"
          aria-controls="action-items-panel"
          style={tabStyle(activeTab === 'action-items')}
          onClick={() => setActiveTab('action-items')}
          onKeyDown={(e) => {
            if(['ArrowRight','ArrowLeft','Home'].includes(e.key)){e.preventDefault();setActiveTab('overview');document.getElementById('co-detail-overview')?.focus();}
            if (e.key === 'ArrowLeft') setActiveTab('overview');
          }}
        >
          {t('consultingUx.detail.actionItems')}
        </button>
      </div>

      {/* Overview Tab */}
      {activeTab === 'overview' && (
        <div id="overview-panel" role="tabpanel" aria-labelledby="co-detail-overview" className="co-stack">
          <div className="co-card co-detail-section">
            <div style={sectionTitleStyle}>{t('consultingUx.detail.contact')}</div>
            <p><strong>{t('consultingUx.detail.email')}</strong> {session.email}</p>
            <p><strong>{t('consultingUx.detail.phone')}</strong> {session.phone || '-'}</p>
            <p><strong>{t('consultingUx.detail.business')}</strong> {session.business_name || '-'}</p>
          </div>

          <div className="co-card co-detail-section">
            <div style={sectionTitleStyle}>{t('consultingUx.detail.consultation')}</div>
            <p><strong>{t('consultingUx.detail.tier')}</strong> {session.service_tier==='initial'?t('consultingUx.initialTier'):t('adminConsultingSessions.tiers.'+session.service_tier,{defaultValue:session.service_tier||'—'})}</p>
            <p><strong>{t('consultingUx.detail.phase')}</strong> {session.current_phase??'—'}</p>
            <p><strong>{t('consultingUx.detail.description')}</strong></p>
            <p style={{ fontStyle: 'italic', color: 'var(--color-text-muted)', marginTop: '0.5rem' }}>
              {session.description||t('consultingUx.detail.noDescription')}
            </p>
          </div>

          <div className="csd-deliverables-section co-card">
            <div className="csd-deliverables-title">{t('consultantDeliverable.title')}</div>
            {readErrors.deliverables?errorPanel('deliverables'):deliverablesLoading ? (
              <p className="csd-deliverables-note">{t('common.loading')}</p>
            ) : deliverables.length === 0 ? (
              <p className="csd-deliverables-note">{t('consultantDeliverable.adminEmpty')}</p>
            ) : (
              deliverables.map((item) => (
                <div key={item.id} className="csd-deliverable-card">
                  <p className="csd-deliverable-name">
                    <strong>{item.name}</strong>
                  </p>
                  <p className="csd-deliverable-meta">
                    {t(`consultantDeliverable.status.${item.status}`, { defaultValue: item.status.replace(/_/g, ' ') })}
                    {item.due_date ? ` • ${t('consultantDeliverable.dueLabel', { defaultValue: 'due {{date}}', date: String(item.due_date).slice(0, 10) })}` : ''}
                    {item.accepted_at ? ` • ${t('consultantDeliverable.acceptedOn', { defaultValue: 'accepted {{date}}', date: new Date(item.accepted_at).toLocaleDateString() })}` : ''}
                  </p>
                  {item.description && <p className="csd-deliverable-text">{item.description}</p>}
                  {item.draft_note && (
                    <p className="csd-deliverable-text">
                      {t('consultantDeliverable.draftNote', { defaultValue: 'Draft note: {{note}}', note: item.draft_note })}
                    </p>
                  )}
                  {(item.documents || []).length > 0 && (
                    <ul className="csd-deliverable-docs">
                      {item.documents.map((doc) => (
                        <li key={doc.id}>
                          {doc.originalName} • {doc.visibility}
                          {doc.expired ? (
                            <span>{` • ${t('consultantConfidentiality.docExpired')}`}</span>
                          ) : doc.expiresAt ? (
                            <span>{` • ${t('consultantConfidentiality.docExpiry', { defaultValue: 'Access until {{date}}', date: String(doc.expiresAt).slice(0, 10) })}`}</span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                  {item.feedback_count > 0 && (
                    <p className="csd-deliverable-meta">
                      {t('consultantDeliverable.feedbackCount', { defaultValue: '{{count}} feedback notes', count: item.feedback_count })}
                    </p>
                  )}
                </div>
              ))
            )}
          </div>

          <div className="csd-deliverables-section co-card">
            <div className="csd-deliverables-title">{t('consultantChange.title')}</div>
            {session.status === 'paused' ? (
              <button type="button" onClick={resumeEngagement} disabled={anyBusy||!allowed||!changesReady} className="csd-changes-button">
                {t('consultantChange.resume')}
              </button>
            ) : (
              <div className="csd-changes-pause-row">
                <input
                  type="text"
                  value={pauseReason}
                  onChange={(event) => setPauseReason(event.target.value)}
                  placeholder={t('consultantChange.pauseReasonPlaceholder')}
                  className="csd-changes-input"
                />
                <button type="button" onClick={pauseEngagement} disabled={anyBusy||!allowed||!changesReady||pauseReason.trim().length<10} className="csd-changes-button">
                  {t('consultantChange.pause')}
                </button>
              </div>
            )}
            {readErrors.changes?errorPanel('changes'):changesLoading ? (
              <p className="csd-deliverables-note">{t('common.loading')}</p>
            ) : changeRequests.length === 0 && changeEvents.length === 0 ? (
              <p className="csd-deliverables-note">{t('consultantChange.empty')}</p>
            ) : (
              <>
                {changeRequests.map((request) => (
                  <div key={request.id} className="csd-deliverable-card">
                    <p className="csd-deliverable-name">
                      <strong>
                        {t(`consultantChange.types.${request.requestType}`, { defaultValue: request.requestType.replace(/_/g, ' ') })}
                        {request.deliverableName ? ` • ${request.deliverableName}` : ''}
                      </strong>
                    </p>
                    <p className="csd-deliverable-meta">
                      {t(`consultantChange.status.${request.status}`, { defaultValue: request.status })}
                      {' • '}
                      {t('consultantChange.requestedBy', { defaultValue: 'Requested by {{role}}', role: t(`consultantChange.roles.${request.requestedByRole}`, { defaultValue: request.requestedByRole }) })}
                      {request.amountCents != null ? ` • $${(request.amountCents / 100).toFixed(2)}` : ''}
                      {request.newDueDate ? ` • ${t('consultantDeliverable.dueLabel', { defaultValue: 'due {{date}}', date: request.newDueDate })}` : ''}
                    </p>
                    {request.reason && <p className="csd-deliverable-text">{request.reason}</p>}
                    {request.decisionReason && (
                      <p className="csd-deliverable-text">
                        {t('consultantChange.decisionReason', { defaultValue: 'Decision: {{reason}}', reason: request.decisionReason })}
                      </p>
                    )}
                  </div>
                ))}
                {changeEvents.length > 0 && (
                  <>
                    <div className="csd-deliverables-title">{t('consultantChange.history')}</div>
                    <ul className="csd-deliverable-docs">
                      {changeEvents.map((event) => (
                        <li key={event.id}>
                          {event.summary}
                          {' • '}
                          {event.createdAt ? String(event.createdAt).slice(0, 10) : ''}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            )}
          </div>

          {/* Group 10 Slice G (536-540): participants, confidentiality
              acknowledgment, document sharing, and the record export. */}
          <div className="csd-deliverables-section co-card">
            <div className="csd-deliverables-title">{t('consultantConfidentiality.title')}</div>
            <button type="button" onClick={exportRecord} disabled={anyBusy} className="csd-changes-button">
              {t('consultantConfidentiality.export')}
            </button>
            {readErrors.confidentiality?errorPanel('confidentiality'):confidentialityLoading ? (
              <p className="csd-deliverables-note">{t('common.loading')}</p>
            ) : (
              <>
                <ul className="csd-deliverable-docs">
                  {[...(participants?.core || []), ...((participants?.participants || []).filter((party) => party.active))].map((party) => (
                    <li key={party.userId}>
                      {[party.firstName, party.lastName].filter(Boolean).join(' ') || party.email || party.userId}
                      {' • '}
                      {t(`consultantConfidentiality.roles.${party.role}`, { defaultValue: party.role.replace(/_/g, ' ') })}
                    </li>
                  ))}
                </ul>
                {!confidentiality?.parties?.length ? <p className="csd-deliverable-meta">—</p> : confidentiality.parties.filter((party) => !party.acknowledgedAt).length === 0 ? (
                  <p className="csd-deliverable-meta">
                    {t('consultantConfidentiality.ackDone')}
                  </p>
                ) : (
                  <p className="csd-deliverable-meta">
                    {(confidentiality?.parties || []).filter((party) => !party.acknowledgedAt).map((party) => t('consultantConfidentiality.ackPending', { defaultValue: 'Still waiting on {{name}}.', name: [party.firstName, party.lastName].filter(Boolean).join(' ') || party.email || party.userId })).join(' ')}
                  </p>
                )}
                {deliverables.flatMap((item) => (item.documents || []).map((doc) => ({ ...doc, deliverableId: item.id }))).map((doc) => {
                  const visibility = visibilityDrafts[doc.id] || doc.visibility;
                  const expiry = expiryDrafts[doc.id] ?? (doc.expired ? '' : (doc.expiresAt ? String(doc.expiresAt).slice(0, 10) : ''));
                  const parties = [...(participants?.core || []), ...((participants?.participants || []).filter((party) => party.active))];
                  return (
                    <div key={doc.id} className="csd-deliverable-card">
                      <p className="csd-deliverable-name"><strong>{doc.originalName}</strong></p>
                      <p className="csd-deliverable-meta">
                        {t(`consultantConfidentiality.visibility${visibility === 'shared' ? 'Shared' : visibility === 'client_only' ? 'ClientOnly' : visibility === 'consultant_only' ? 'ConsultantOnly' : visibility === 'limited' ? 'Limited' : 'Internal'}`, { defaultValue: visibility.replace(/_/g, ' ') })}
                        {doc.expired ? (
                          <span>{` • ${t('consultantConfidentiality.docExpired')}`}</span>
                        ) : doc.expiresAt ? (
                          <span>{` • ${t('consultantConfidentiality.docExpiry', { defaultValue: 'Access until {{date}}', date: String(doc.expiresAt).slice(0, 10) })}`}</span>
                        ) : (
                          <span>{` • ${t('consultantConfidentiality.docNoExpiry')}`}</span>
                        )}
                      </p>
                      <div className="csd-changes-pause-row">
                        <select
                          value={visibility}
                          onChange={(event) => setVisibilityDrafts((prev) => ({ ...prev, [doc.id]: event.target.value }))}
                          className="csd-changes-input"
                          aria-label={t('consultantConfidentiality.visibility')}
                        >
                          <option value="shared">{t('consultantConfidentiality.visibilityShared')}</option>
                          <option value="client_only">{t('consultantConfidentiality.visibilityClientOnly')}</option>
                          <option value="consultant_only">{t('consultantConfidentiality.visibilityConsultantOnly')}</option>
                          <option value="limited">{t('consultantConfidentiality.visibilityLimited')}</option>
                          <option value="internal">{t('consultantConfidentiality.visibilityInternal')}</option>
                        </select>
                        <input
                          type="date"
                          value={expiry}
                          onChange={(event) => {
                            setExpiryDrafts((prev) => ({ ...prev, [doc.id]: event.target.value }));
                            setClearedExpiry((prev) => ({ ...prev, [doc.id]: false }));
                          }}
                          className="csd-changes-input"
                          aria-label={t('consultantConfidentiality.setExpiry')}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setExpiryDrafts((prev) => ({ ...prev, [doc.id]: '' }));
                            setClearedExpiry((prev) => ({ ...prev, [doc.id]: true }));
                          }}
                          className="csd-changes-button"
                        >
                          {t('consultantConfidentiality.clearExpiry')}
                        </button>
                        <button
                          type="button"
                          onClick={() => saveSharing(doc, doc.deliverableId)}
                          disabled={anyBusy||!allowed||!sharingReady}
                          className="csd-changes-button"
                        >
                          {t('consultantConfidentiality.saveSharing')}
                        </button>
                      </div>
                      {visibility === 'limited' && (
                        <div className="csd-changes-pause-row">
                          {parties.map((party) => {
                            const selected = (shareDrafts[doc.id] ?? doc.sharedWith ?? []).includes(party.userId);
                            return (
                              <label key={party.userId} className="csd-deliverable-meta">
                                <input
                                  type="checkbox"
                                  checked={selected}
                                  onChange={() => toggleShare(doc, party.userId)}
                                />
                                {' '}
                                {[party.firstName, party.lastName].filter(Boolean).join(' ') || party.email || party.userId}
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </>
            )}
          </div>

          {/* Group 10 Slice H (541-545): the closeout checklist,
              confirmations, follow-ups, feedback request, and archive.
              The admin confirms on the client's behalf only. */}
          <div className="csd-deliverables-section co-card">
            <div className="csd-deliverables-title">{t('consultantCloseout.title')}</div>
            {readErrors.closeout?errorPanel('closeout'):closeoutLoading ? (
              <p className="csd-deliverables-note">{t('common.loading')}</p>
            ) : !closeout ? (
              <p className="csd-deliverables-note">{t('consultantCloseout.loadError')}</p>
            ) : (
              <>
                {closeout.closeout?.closedAt && (
                  <p className="csd-deliverable-meta">{t('consultantCloseout.closedNote')}</p>
                )}
                <ul className="csd-deliverable-docs">
                  {(closeout.checklist || []).map((item) => (
                    <li key={item.key}>
                      {item.met ? '✓ ' : '• '}
                      {t(`consultantCloseout.item_${item.key}`)}
                      {' — '}
                      {item.required ? t('consultantCloseout.required') : t('consultantCloseout.recommended')}
                      {' — '}
                      {item.met ? t('consultantCloseout.met') : t('consultantCloseout.unmet')}
                    </li>
                  ))}
                </ul>
                {closeout.archiveEligible ? (
                  <p className="csd-deliverable-meta">{t('consultantCloseout.archiveEligible')}</p>
                ) : (
                  <p className="csd-deliverable-meta">{t('consultantCloseout.archiveNotEligible')}</p>
                )}
                {session.status === 'completed' && !closeout.closeout?.clientConfirmedAt && (
                  <button type="button" onClick={confirmCloseoutForClient} disabled={anyBusy||!allowed||!closeoutReady} className="csd-changes-button">
                    {t('consultantCloseout.confirmForClient')}
                  </button>
                )}
                {closeout.closeout?.clientConfirmedAt && (
                  <p className="csd-deliverable-meta">{t('consultantCloseout.confirmed')}</p>
                )}
                <div className="csd-deliverables-title">{t('consultantCloseout.feedbackTitle')}</div>
                {closeout.checklist?.find((item) => item.key === 'feedback_received')?.met ? (
                  <p className="csd-deliverable-meta">{t('consultantCloseout.feedbackReceived')}</p>
                ) : closeout.feedbackRequests?.length ? (
                  <p className="csd-deliverable-meta">{t('consultantCloseout.feedbackPending')}</p>
                ) : (
                  <p className="csd-deliverable-meta">{t('consultantCloseout.feedbackPending')}</p>
                )}
                {(closeout.followUps || []).filter((item) => item.status === 'scheduled').length > 0 && (
                  <>
                    <div className="csd-deliverables-title">{t('consultantCloseout.followUpTitle')}</div>
                    <ul className="csd-deliverable-docs">
                      {(closeout.followUps || []).filter((item) => item.status === 'scheduled').map((item) => (
                        <li key={item.id}>
                          {t(`consultantCloseout.followUpKind${item.kind === 'check_in' ? 'CheckIn' : item.kind === 'review' ? 'Review' : item.kind === 'renewal' ? 'Renewal' : 'Other'}`)}
                          {' • '}
                          {t('consultantCloseout.dueLabel', { date: String(item.dueAt).slice(0, 10) })}
                          {item.note ? ` • ${item.note}` : ''}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {session.status === 'archived' ? (
                  <button type="button" onClick={unarchiveEngagement} disabled={anyBusy||!allowed||!closeoutReady} className="csd-changes-button">
                    {t('consultantCloseout.unarchive')}
                  </button>
                ) : (
                  <button type="button" onClick={archiveEngagement} disabled={anyBusy||!allowed||!closeoutReady||!closeout.archiveEligible} className="csd-changes-button">
                    {t('consultantCloseout.archive')}
                  </button>
                )}
                <p className="csd-deliverable-meta">{t('consultantCloseout.archiveHint')}</p>
              </>
            )}
          </div>

          <div className="co-card co-detail-section">
            <div style={sectionTitleStyle}>{t('consultingUx.detail.areas')}</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
              {session.areas_of_help && session.areas_of_help.length > 0 ? (
                session.areas_of_help.map((area, idx) => (
                  <span key={idx} style={badgeStyle('var(--color-primary)')}>
                    {area.split('_').join(' ')}
                  </span>
                ))
              ) : (
                <p style={{ color: 'var(--color-text-muted)' }}>{t('consultingUx.detail.noAreas')}</p>
              )}
            </div>
          </div>

          <div className="co-card co-detail-section">
            <div style={sectionTitleStyle}>{t('consultingUx.detail.preference')}</div>
            <p><strong>{t('consultingUx.detail.preferredDate')}</strong> {session.preferred_date?new Date(/^\d{4}-\d{2}-\d{2}$/.test(session.preferred_date)?session.preferred_date+'T12:00:00':session.preferred_date).toLocaleDateString(locale):'—'}</p>
            <p><strong>{t('consultingUx.detail.preferredTime')}</strong> {session.preferred_time_slot||'—'}</p>
            <p><strong>{t('consultingUx.detail.bookingConfirmed')}</strong> {session.booking_confirmed===true?t('common.yes'):session.booking_confirmed===false?t('common.no'):'—'}</p>
          </div>

          <div className="co-card co-detail-section">
            <div style={sectionTitleStyle}>{t('consultingUx.detail.updateStatus')}</div>{readErrors.scheduled&&errorPanel('scheduled')}
            <select
              style={inputStyle}
              value={session.status}
              onChange={e => {
                if (e.target.value === session.status) return;
                // Completion always goes through the confirmation dialog,
                // even when reached from this generic status select.
                if (e.target.value === 'completed') {
                  requestComplete();
                  return;
                }
                // Cancellation always goes through the reason dialog
                // and a dedicated cancel endpoint (unified scheduling
                // cancel, or the admin cancel when there is no
                // appointment row). The status PATCH refuses it.
                if (e.target.value === 'cancelled') {
                  requestCancel();
                  return;
                }
                updateSessionStatus(session.id, e.target.value);
              }}
              disabled={anyBusy||!allowed}
            >
              {/* Only completable moves render: working states the
                  PATCH allowlist accepts from here, plus completed and
                  cancelled, which route to their dedicated dialogs.
                  Archived is absent: it runs the closeout checklist on
                  the archive endpoint, never this dropdown. A current
                  status outside this list renders disabled so the
                  select still tells the truth. */}
              {(() => {
                // Mirrors the server allowlist in
                // adminConsultingController: working-state moves plus
                // the two dedicated-dialog states. Terminal, paused,
                // and archived sessions offer no move here.
                const transitions = {
                  pending: ['contacted'],
                  contacted: ['pending', 'in_progress'],
                  scheduled: ['contacted', 'in_progress'],
                  in_progress: ['scheduled'],
                };
                const working = transitions[session.status] || [];
                const options = working.length
                  ? [session.status, ...working, 'completed', 'cancelled']
                  : [session.status];
                const labels = {
                  pending: 'adminConsultingSessions.status.pending',
                  contacted: 'adminConsultingSessions.status.contacted',
                  scheduled: 'adminConsultingSessions.status.scheduled',
                  in_progress: 'adminConsultingSessions.status.inProgress',
                  completed: 'adminConsultingSessions.status.completed',
                  cancelled: 'adminConsultingSessions.status.cancelled',
                };
                return options.map((value) => (
                  <option key={value} value={value} disabled={value === session.status && !working.length}>
                    {labels[value] ? t(labels[value]) : value}
                  </option>
                ));
              })()}
            </select>
            {allowed && ['pending','contacted'].includes(session.status) && <Link className="co-secondary" to="/admin/consulting/scheduler">{t('consultingUx.initialScheduleOnly')}</Link>}
          </div>

          <div className="co-card co-detail-section">
            <div style={sectionTitleStyle}>{t('consultingUx.detail.notes')}</div>
            <textarea
              style={{
                ...inputStyle,
                minHeight: '120px',
                fontFamily: 'monospace',
                fontSize: '0.9rem',
              }}
              value={notes}
              onChange={e => setNotes(e.target.value)}
              placeholder="Add internal notes about this consultation request..."
              disabled={anyBusy||!allowed}
            />
            <button
              style={{
                ...buttonStyle,
                opacity: notesLoading ? 0.6 : 1,
                cursor: notesLoading ? 'not-allowed' : 'pointer',
              }}
              onClick={saveNotes}
              disabled={anyBusy||!allowed}
            >
              {notesLoading?t('common.loading'):t('consultingUx.detail.saveNotes')}
            </button>
          </div>

          <div className="co-card co-detail-section">
            <div style={sectionTitleStyle}>{t('consultingUx.detail.assign')}</div>
            {consultantsError?<AdminErrorState onRetry={reloadConsultants}/>:consultantsLoading ? (
              <p style={{ color: 'var(--color-text-muted)' }}>{t('consultingUx.detail.loadingConsultants')}</p>
            ) : (
              <>
                <select
                  style={inputStyle}
                  value={selectedConsultant}
                  onChange={e => setSelectedConsultant(e.target.value)}
                  disabled={anyBusy||!allowed}
                >
                  <option value="">{t('consultingUx.detail.chooseConsultant')}</option>
                  {/* F1b: consultant_assigned_id is a UUID user id. The
                      legacy BIGINT consultants.id used to be fed into
                      it and the assign 500d. The list itself is now
                      approved, accepting, grant-holding consultants
                      only, so every option can actually be assigned. */}
                  {consultants.map(consultant => (
                    <option key={consultant.user_id} value={consultant.user_id}>
                      {consultant.first_name} {consultant.last_name} ({consultant.role}) - {consultant.active_sessions} active
                    </option>
                  ))}
                </select>
                <button
                  style={{
                    ...buttonStyle,
                    marginTop: '0.5rem',
                    opacity: assigningConsultant || !selectedConsultant ? 0.6 : 1,
                    cursor: assigningConsultant || !selectedConsultant ? 'not-allowed' : 'pointer',
                  }}
                  onClick={assignConsultant}
                  disabled={anyBusy||!allowed||!selectedConsultant||!consultants.some(c=>String(c.user_id)===String(selectedConsultant))}
                >
                  {assigningConsultant?t('common.loading'):t('consultingUx.detail.assign')}
                </button>
                {session.consultant_assigned_id && consultants.length > 0 && (
                  <p style={{ color: 'var(--color-text-muted)', marginTop: '0.5rem', fontSize: '0.9rem' }}>
                    {t('consultingUx.detail.currentAssignee',{name:consultants.find(c=>String(c.user_id)===String(session.consultant_assigned_id))?.first_name||'—'})}
                  </p>
                )}
              </>
            )}
          </div>

          {session.status === 'scheduled' && (
            <div className="co-card co-detail-section">
              <div style={sectionTitleStyle}>{t('consultingUx.detail.actions')}</div>
              <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                <button
                  style={{
                    ...buttonStyle,
                    backgroundColor: '#10B981',
                    opacity: updateLoading ? 0.6 : 1,
                    cursor: updateLoading ? 'not-allowed' : 'pointer',
                    flex: 1,
                    minWidth: '200px',
                  }}
                  onClick={requestComplete}
                  disabled={anyBusy||!allowed}
                >
                  {updateLoading?t('common.loading'):t('adminConsultingSessions.actions.complete')}
                </button>
                <button
                  style={{
                    ...buttonStyle,
                    backgroundColor: '#EF4444',
                    opacity: updateLoading ? 0.6 : 1,
                    cursor: updateLoading ? 'not-allowed' : 'pointer',
                    flex: 1,
                    minWidth: '200px',
                  }}
                  onClick={requestNoShow}
                  disabled={anyBusy||!allowed}
                >
                  {updateLoading?t('common.loading'):t('consultingUx.detail.noShow')}
                </button>
              </div>
              <p style={{ color: 'var(--color-text-muted)', marginTop: '0.5rem', fontSize: '0.9rem' }}>
                Mark completed if session happened. Mark no-show if customer didn't attend.
              </p>
              {scheduledDetail?.scheduled && ['confirmed', 'pending_confirmation'].includes(scheduledDetail.scheduled.status) && (
                <div className="csd-admin-cancel-wrap">
                  <button
                    className="csd-admin-cancel-btn"
                    onClick={requestCancel}
                    disabled={anyBusy||!allowed||!scheduledReady}
                  >
                    {t('adminConsultingSessionDetail.cancelSession')}
                  </button>
                  <p className="csd-admin-cancel-hint">
                    {t('adminConsultingSessionDetail.cancelHint')}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Timestamps */}
          <div style={{
            fontSize: '0.85rem',
            color: 'var(--color-text-muted)',
            marginBottom: '1.5rem',
            paddingTop: '1rem',
            borderTop: '1px solid var(--color-border)',
          }}>
            <p>Submitted: {new Date(session.created_at).toLocaleString()}</p>
            {session.updated_at && (
              <p>Last Updated: {new Date(session.updated_at).toLocaleString()}</p>
            )}
          </div>
        </div>
      )}

      {/* Action Items Tab */}
      {activeTab === 'action-items' && (
        <div id="action-items-panel" role="tabpanel" aria-labelledby="co-detail-action-items">
          {session?.id && <ActionItemsPanel sessionId={session.id} isEditable={allowed}/>}
        </div>
      )}

      {/* Close Button */}
      <button disabled={anyBusy}
        style={{
          ...buttonStyle,
          width: '100%',
        }}
        onClick={onClose}
      >
        {t('common.close')}
      </button>

      <ConfirmDialog
        open={confirmCompleteOpen} confirmDisabled={!allowed}
        title={t('adminConsultingSessionDetail.confirm.complete')}
        onConfirm={confirmMarkSessionComplete}
        onClose={() => setConfirmCompleteOpen(false)}
      />

      <ConfirmDialog
        open={confirmNoShowOpen} confirmDisabled={!allowed}
        title={t('adminConsultingSessionDetail.confirm.noShow')}
        onConfirm={confirmMarkSessionNoShow}
        onClose={() => setConfirmNoShowOpen(false)}
      />

      <ConfirmDialog
        open={confirmCancelOpen} confirmDisabled={!allowed||!scheduledReady}
        title={t('adminConsultingSessionDetail.confirm.cancel')}
        danger
        requireReason
        onConfirm={confirmCancelSession}
        onClose={() => setConfirmCancelOpen(false)}
      />
    </div>
  );
}
