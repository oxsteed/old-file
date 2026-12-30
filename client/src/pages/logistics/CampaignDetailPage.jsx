import React, { useCallback,useEffect,useRef,useState } from 'react';
import { useParams, Link, useNavigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/AuthContext';
import { getCampaign, joinCampaign, checkLaneAccess, submitCampaignForReview, withdrawCampaign, reviewCampaign } from '../../api/logistics';
import PageShell from '../../components/PageShell';
import PageMeta from '../../components/PageMeta';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import { campaignNumber,campaignUsd,campaignPercent,campaignDepositRate,campaignProgress,campaignDate } from '../../components/logistics/campaignPresentation';
import SectionLoadError from '../../components/SectionLoadError';
import '../../styles/LogisticsExperience.css';
import '../../styles/logistics/CampaignExperience.css';
import LogisticsStatusPill from '../../components/logistics/LogisticsStatusPill';
import { APPROVAL_BLOCKER_KEYS, APPROVAL_DECISION_KEYS, REVIEW_OPS_LOGISTICS_ROLES } from '../../components/logistics/approvalLabels';
import toast from 'react-hot-toast';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';

/**
 * CampaignDetailPage - pooled campaign detail (Phase 2 refactor).
 *
 * Now renders inside PageShell + the shared LogisticsLayout (previously it
 * skipped the site chrome entirely). MOQ progress, lane-gating callouts,
 * unit economics, and the join form use token-based classes and pills.
 */
export default function CampaignDetailPage() {
  const {id}=useParams(); const {user}=useAuth();
  return <CampaignDetailRecord key={`${user?.id||'guest'}:${id}`}/>;
}
function CampaignDetailRecord() {
  const { id }       = useParams();
  const { t,i18n }        = useTranslation();
  const tx = (key, fallback, opts = {}) => t(key, { defaultValue: fallback, ...opts });
  const { user }     = useAuth();
  const navigate     = useNavigate();
  const location = useLocation();

  const [campaign, setCampaign]     = useState(null);
  const [loading, setLoading]       = useState(true);
  const fetchSequence=useRef(0);
  const [loadError,setLoadError]=useState(false);
  const [laneState,setLaneState]=useState(null);
  const [laneRetry,setLaneRetry]=useState(0);
  const [joinError,setJoinError]=useState('');
  const [laneAccess, setLaneAccess] = useState(null);
  const [joining, setJoining]       = useState(false);
  const [showJoinForm, setShowJoinForm] = useState(false);
  const [joinData, setJoinData]     = useState({ committed_qty: 1, delivery_preference: 'warehouse_pickup' });
  // Phase 2 draft approval lifecycle
  const [submitting, setSubmitting] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [reviewReason, setReviewReason] = useState('');
  const [reviewError, setReviewError] = useState(null);

  const load=useCallback(async()=>{
    const sequence=++fetchSequence.current;
    setLoading(true);setLoadError(false);
    try{
      const r=await getCampaign(id);
      if(sequence!==fetchSequence.current)return;
      if(r?.data && String(r.data.id)!==String(id))throw new Error('Wrong campaign scope');
      setCampaign(r?.data||null);
    }catch(err){
      if(sequence!==fetchSequence.current)return;
      setCampaign(null);setLoadError(err?.response?.status!==404);
    }finally{if(sequence===fetchSequence.current)setLoading(false);}
  },[id]);
  const reload=load;
  useEffect(()=>{load();return()=>{fetchSequence.current++;};},[load]);
  useEffect(() => {
    if (!user?.id || !campaign) return;
    try {
      const key = `ox:campaign-join:${id}`;
      const cached = JSON.parse(sessionStorage.getItem(key) || 'null');
      sessionStorage.removeItem(key);
      if (cached && cached.expiresAt > Date.now() && Number.isSafeInteger(cached.qty) && cached.qty >= 1
          && campaign.approval_state === 'approved' && ['open','pledging'].includes(campaign.status)
          && !campaign.my_participation) {
        setJoinData(current => ({ ...current, committed_qty: cached.qty }));
        setShowJoinForm(true);
      }
    } catch { /* optional storage */ }
  }, [user?.id, campaign, id]);
  const laneCountry=String(joinData.destination_country||user?.country_code||user?.country||campaign?.destination_country||'').trim().toUpperCase();
  const laneRole=user?.logistics_role||user?.role;
  const verified=String(Boolean(user?.business_verified||user?.is_business_verified));
  const laneScope=JSON.stringify([id,user?.id,campaign?.lane_id,laneCountry,laneRole,verified]);
  const countryInvalid=!!joinData.destination_country&&!/^[A-Z]{2}$/.test(joinData.destination_country);
  useEffect(()=>{
    if(!campaign?.lane_id||!user?.id||countryInvalid){setLaneAccess(null);setLaneState(null);return;}
    let cancelled=false;
    setLaneAccess(null);setLaneState({scope:laneScope,status:'loading'});
    checkLaneAccess(campaign.lane_id,{role:laneRole,country:laneCountry,business_verified:verified})
      .then(res=>{
        if(cancelled)return;
        if(typeof res?.data?.allowed!=='boolean'){setLaneState({scope:laneScope,status:'error'});return;}
        setLaneAccess(res.data);setLaneState({scope:laneScope,status:'ready'});
      }).catch(()=>{if(!cancelled)setLaneState({scope:laneScope,status:'error'});});
    return()=>{cancelled=true;};
  },[laneScope,laneRetry,countryInvalid]);
  const laneReady=laneState?.scope===laneScope&&laneState.status==='ready';
  const laneFailed=!!user&&(!campaign?.lane_id||(laneState?.scope===laneScope&&laneState.status==='error'));
  const laneAllowed=laneReady&&laneAccess?.allowed===true;
  const qty=Number(joinData.committed_qty);
  const qtyValid=Number.isSafeInteger(qty)&&qty>=1;
  const handleJoin = async () => {
    if (!user) {
      // Non-sensitive quantity only, tab-scoped and short-lived. Do not
      // persist destination/address details or automatically commit on return.
      try { sessionStorage.setItem(`ox:campaign-join:${id}`, JSON.stringify({ qty, expiresAt: Date.now() + 15 * 60 * 1000 })); } catch { /* optional storage */ }
      navigate('/login', { state: { from: { pathname: location.pathname, search: location.search, hash: location.hash } } });
      return;
    }
    if(!canConfirmJoin)return;
    setJoining(true);setJoinError('');
    try {
      await joinCampaign(id, {...joinData,committed_qty:qty});
      toast.success(tx('logistics.campaigns.joinSuccess', "You've joined the campaign!"));
      await reload();
      setShowJoinForm(false);
    } catch (err) {
      const msg=t('logisticsCampaignRedesign.joinFailed');
      setJoinError(msg);toast.error(msg);
    } finally {
      setJoining(false);
    }
  };

  const myParticipation = campaign?.my_participation || null;
  const moqPct=campaignProgress(campaign);
  const canJoin=campaign&&campaign.approval_state==='approved'&&['open','pledging'].includes(campaign.status)&&!myParticipation;
  const canConfirmJoin=canJoin&&!joining&&qtyValid&&!countryInvalid&&(!user||laneAllowed);
  const depositRate=campaignDepositRate(campaign?.deposit_pct);
  const landed=campaignNumber(campaign?.unit_landed_cost_usd);
  const deposit=landed!==null&&depositRate!==null?landed*depositRate:null;

  // Phase 2 approval lifecycle (approval state is separate from fulfillment status)
  const approvalState = campaign?.approval_state || 'unknown';
  const isOwner = Boolean(user && campaign && String(campaign.organizer_user_id) === String(user.id));
  const isOpsReviewer = Boolean(user && !isOwner && (
    ['admin', 'super_admin'].includes(user.role) ||
    REVIEW_OPS_LOGISTICS_ROLES.includes(user.logistics_role)
  ));
  const availableActions = campaign?.available_actions?.actions || [];
  const submitBlockers = campaign?.available_actions?.blockers || [];
  const approvalHistory = campaign?.approval_history || [];

  const handleSubmitForReview = async () => {
    setSubmitting(true);
    try {
      await submitCampaignForReview(id);
      toast.success(tx('logistics.campaigns.approval.submitted', 'Submitted for review.'));
      await reload();
    } catch (err) {
      const data = err.response?.data;
      const blockers = data?.fields?.blockers || [];
      if (blockers.length) {
        toast.error(tx('logistics.campaigns.approval.blockersTitle', 'Fix these before submitting'), { duration: 6000 });
      } else {
        toast.error(data?.error || tx('logistics.campaigns.approval.submitFailed', 'Submission failed. Please try again.'));
      }
      await reload(); // refresh server-computed blockers
    } finally {
      setSubmitting(false);
    }
  };

  const handleWithdraw = async () => {
    const confirmed = window.confirm(tx(
      'logistics.campaigns.approval.withdrawConfirm',
      'Withdraw this campaign from review? It will return to draft so you can edit it and resubmit.'
    ));
    if (!confirmed) return;
    setWithdrawing(true);
    try {
      await withdrawCampaign(id);
      toast.success(tx('logistics.campaigns.approval.withdrawnToast', 'Campaign withdrawn from review.'));
      await reload();
    } catch (err) {
      const data = err.response?.data;
      toast.error(data?.error || tx('logistics.campaigns.approval.withdrawFailed', 'Withdrawal failed. Please try again.'));
    } finally {
      setWithdrawing(false);
    }
  };

  const handleReview = async (decision) => {
    const reason = reviewReason.trim();
    if (decision === 'request_changes' && !reason) {
      setReviewError(tx('logistics.campaigns.approval.reasonRequired', 'A reason is required when requesting revisions.'));
      return;
    }
    if (decision === 'reject' && !reason) {
      setReviewError(tx('logistics.campaigns.approval.rejectReasonRequired', 'A reason is required when rejecting a campaign.'));
      return;
    }
    setReviewing(true);
    setReviewError(null);
    try {
      await reviewCampaign(id, { decision, reason: reason || undefined });
      toast.success(decision === 'approve'
        ? tx('logistics.campaigns.approval.approvedToast', 'Campaign approved and published.')
        : decision === 'reject'
          ? tx('logistics.campaigns.approval.rejectToast', 'Campaign rejected. The organizer has been notified.')
          : tx('logistics.campaigns.approval.revisionsToast', 'Revision request sent to the organizer.'));
      setReviewReason('');
      await reload();
    } catch (err) {
      const data = err.response?.data;
      setReviewError(data?.error || (decision === 'reject'
        ? tx('logistics.campaigns.approval.rejectFailed', 'Rejection failed. Please try again.')
        : tx('logistics.campaigns.approval.reviewFailed', 'Review failed. Please try again.')));
    } finally {
      setReviewing(false);
    }
  };

  const renderBody = () => {
    if (loading) {
      return (
        <div className="lx-loading" role="status" aria-live="polite">
          <span className="lx-spinner" aria-hidden="true" />
          {tx('logistics.modal.loading', 'Loading…')}
        </div>
      );
    }
    if(loadError){return <SectionLoadError onRetry={load}/>;}
    if (!campaign) {
      return (
        <div className="lx-empty" role="alert">
          <p>{tx('logistics.campaignDetail.notFound', 'Campaign not found.')}</p>
          <Link to="/logistics/campaigns" className="lx-link">{tx('logistics.campaigns.allCampaigns', 'All Campaigns')}</Link>
        </div>
      );
    }

    const economics = [
      [tx('logistics.campaignDetail.economics.productCost', 'Product Cost'), campaign.unit_product_cost_usd],
      [tx('logistics.campaignDetail.economics.freightEst', 'Freight (est.)'), campaign.unit_freight_est_usd],
      [tx('logistics.campaignDetail.economics.markup', 'OxSteed Markup'), campaign.unit_markup_usd],
      [tx('logistics.campaignDetail.economics.fees', 'Fees'), campaign.unit_fees_usd],
      [tx('logistics.campaignDetail.economics.landedCost', 'Landed Cost / unit'), campaign.unit_landed_cost_usd, true],
      [t('logisticsCampaignRedesign.depositRate',{rate:campaignPercent(depositRate,i18n.language)}), deposit],
    ].filter(([,val],index)=>index>=4 || campaignNumber(val)!==null);

    const timeline = [
      [tx('logistics.campaignDetail.timeline.openDate', 'Open Date'), campaign.open_date],
      [tx('logistics.campaignDetail.timeline.closeDate', 'Close Date'), campaign.close_date],
      [tx('logistics.campaignDetail.timeline.lockDate', 'Lock Date'), campaign.lock_date],
      [tx('logistics.campaignDetail.timeline.expectedShip', 'Expected Ship'), campaign.expected_ship_date],
      [tx('logistics.campaignDetail.timeline.expectedArrival', 'Expected Arrival'), campaign.expected_arrival_date],
    ].filter(([, val]) => val);

    return (
      <>
        <div className="lx-card lx-mb-6">
          <div className="lx-detail-head">
            <div style={{ flex: 1, minWidth: 0 }}>
              <p className="lx-detail-kicker">
                {campaign.origin_country} → {campaign.destination_country} · {campaign.lane_name}
              </p>
              <h1 className="lx-detail-title logistics-heading">{campaign.title}</h1>
              <div className="lx-btn-row" style={{ marginBlock: 'var(--space-2)' }}>
                <LogisticsStatusPill status={campaign.status} />
                {/* Approval state stays separate from the fulfillment status */}
                <LogisticsStatusPill status={approvalState} />
                {myParticipation && (
                  <span className="lx-tag">
                    {tx('logistics.campaigns.myStatus', 'My status')}: {myParticipation.status?.replace(/_/g, ' ')}
                  </span>
                )}
              </div>
              {campaign.description && (
                <p className="lx-detail-sub" style={{ marginTop: 'var(--space-3)', lineHeight: 1.6 }}>{campaign.description}</p>
              )}
            </div>
            {canJoin && (
              <button type="button" className="lx-btn-primary lx-next-step-action" onClick={() => setShowJoinForm(true)} data-track="ui.6a7fa3bbd0.1">
                {tx('logistics.campaigns.joinCampaign', 'Join Campaign')}
              </button>
            )}
          </div>

          {/* MOQ progress */}
          <div className="lx-mt-6">
            <div className="lx-kv-row lx-t-small lx-t-bold lx-mb-4">
              <span>{tx('logistics.campaignDetail.moq.units', '{{committed}} / {{target}} units committed', { committed: campaign.current_committed_qty ?? '—', target: campaign.target_moq ?? '—' })}</span>
              <span className="lx-kv-total">{moqPct===null?'—':moqPct+'%'}</span>
            </div>
            {moqPct!==null&&<div className="lx-progress-wrap" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={moqPct} aria-label={tx('logistics.campaignDetail.moq.progressLabel', 'MOQ progress: {{pct}} percent', { pct: moqPct })}>
              <div className="lx-progress-bar" style={{ width: `${moqPct}%` }} />
            </div>}
            {moqPct >= 100 && (
              <div className="lx-t-small lx-t-bold lx-mt-6" style={{ color: 'var(--color-success)' }}>
                ✓ {tx('logistics.campaigns.moqReached', 'MOQ Reached!')}
              </div>
            )}
          </div>

          {canJoin&&user&&laneFailed&&<SectionLoadError compact onRetry={()=>setLaneRetry(n=>n+1)}/>}
          {(campaign.requires_business_verification || campaign.requires_manual_approval || campaign.requires_reseller_approval || (laneReady && laneAccess?.allowed === false)) && (
            <div className="lx-callout lx-mt-6">
              <strong>{tx('logistics.campaignDetail.laneGating.title', 'Lane gating')}</strong>
              <div className="lx-callout-row">
                {campaign.requires_business_verification && <div style={{ color: 'var(--color-warning)' }}>{tx('logistics.campaignDetail.laneGating.businessVerification', 'Verified business context is required for this campaign lane.')}</div>}
                {campaign.requires_reseller_approval && <div style={{ color: 'var(--color-info)' }}>{tx('logistics.campaignDetail.laneGating.resellerApproval', 'Reseller/distributor approval is required for resale participation on this lane.')}</div>}
                {(campaign.requires_manual_approval || laneAccess?.requiresManualApproval) && <div style={{ color: 'var(--color-error)' }}>{tx('logistics.campaignDetail.laneGating.manualApproval', 'Manual compliance approval is required before the campaign can move through all downstream logistics steps.')}</div>}
                {laneReady && laneAccess?.allowed === false && <div style={{ color: 'var(--color-error)', fontWeight: 700 }}>{tx('logistics.campaignDetail.laneGating.blocked', 'Your current role or destination context is blocked for this lane: {{reason}}', { reason: laneAccess.reason })}</div>}
              </div>
            </div>
          )}
        </div>

        {/* ── Phase 2: approval lifecycle ─────────────────────────── */}
        {(isOwner || isOpsReviewer || approvalState !== 'approved') && (
          <div className="lx-card lx-mb-6">
            <div className="lx-btn-row lx-mb-4">
              <h3 className="lx-card-title">{tx('logistics.campaigns.approval.title', 'Approval')}</h3>
              <LogisticsStatusPill status={approvalState} />
            </div>

            {approvalState === 'approved' && (
              <p className="lx-t-small" style={{ color: 'var(--color-success)' }}>
                {tx('logistics.campaigns.approval.publishedNote', 'Approved and published. Buyers can now pledge.')}
              </p>
            )}

            {/* Organizer: submit a draft / revised draft for review */}
            {isOwner && availableActions.includes('edit_draft') && (
              <div style={{ marginBottom: '.75rem' }}>
                <Link to={`/logistics/campaigns/${id}/edit`} className="lx-btn-secondary">
                  {tx('logistics.campaigns.edit.editDraft', 'Edit draft')}
                </Link>
              </div>
            )}
            {isOwner && availableActions.includes('submit_for_review') && (
              <div>
                {submitBlockers.length > 0 && (
                  <div className="lx-callout lx-callout--warning lx-mb-4" role="alert">
                    <strong>{tx('logistics.campaigns.approval.blockersTitle', 'Fix these before submitting')}</strong>
                    <ul style={{ margin: '.4rem 0 0', paddingInlineStart: '1.2rem' }}>
                      {submitBlockers.map((b) => (
                        <li key={b.code}>
                          {APPROVAL_BLOCKER_KEYS[b.code]
                            ? tx(APPROVAL_BLOCKER_KEYS[b.code], b.message || b.code)
                            : (b.message || b.code)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <button type="button" className="lx-btn-primary" onClick={handleSubmitForReview} disabled={submitting} data-track="ui.6a7fa3bbd0.2">
                  {submitting
                    ? tx('logistics.campaigns.approval.submitting', 'Submitting…')
                    : tx('logistics.campaigns.approval.submitForReview', 'Submit for review')}
                </button>
              </div>
            )}
            {isOwner && approvalState === 'pending_review' && (
              <p className="lx-t-small" style={{ color: 'var(--color-warning)' }}>
                {tx('logistics.campaigns.approval.awaitingReview', 'Awaiting Operations review. You will be notified when a decision is made.')}
              </p>
            )}

            {/* Organizer: withdraw a submitted draft back to draft */}
            {isOwner && availableActions.includes('withdraw_from_review') && (
              <div className="lx-mt-4">
                <button type="button" className="lx-btn-secondary" onClick={handleWithdraw} disabled={withdrawing} data-track="ui.6a7fa3bbd0.3">
                  {withdrawing
                    ? tx('logistics.campaigns.approval.withdrawing', 'Withdrawing…')
                    : tx('logistics.campaigns.approval.withdraw', 'Withdraw from review')}
                </button>
              </div>
            )}

            {/* Operations: approve, request revisions, or reject */}
            {isOpsReviewer && approvalState === 'pending_review' && availableActions.some(action=>['approve_campaign','request_revisions','reject_campaign'].includes(action)) && (
              <div className="lx-mt-6">
                <div className="lx-form-group">
                  <label className="lx-label" htmlFor="lx-review-reason">{tx('logistics.campaigns.approval.reasonLabel', 'Review note')}</label>
                  <textarea id="lx-review-reason" className="lx-textarea" rows={3} value={reviewReason}
                    placeholder={tx('logistics.campaigns.approval.reasonPlaceholder', 'Explain what needs to change before this campaign can be published.')}
                    onChange={(e) => { setReviewReason(e.target.value); setReviewError(null); }} />
                </div>
                {reviewError && (
                  <div className="lx-t-small lx-t-bold lx-mb-4" role="alert" style={{ color: 'var(--color-error)' }}>
                    {reviewError}
                  </div>
                )}
                <div className="lx-btn-row">
                  <button type="button" className="lx-btn-primary" onClick={() => handleReview('approve')} disabled={reviewing||!availableActions.includes('approve_campaign')} data-track="ui.6a7fa3bbd0.4">
                    {reviewing
                      ? tx('logistics.campaigns.approval.reviewing', 'Reviewing…')
                      : tx('logistics.campaigns.approval.approve', 'Approve and publish')}
                  </button>
                  <button type="button" className="lx-btn-secondary" onClick={() => handleReview('request_changes')} disabled={reviewing||!availableActions.includes('request_revisions')} data-track="ui.6a7fa3bbd0.5">
                    {tx('logistics.campaigns.approval.requestRevisions', 'Request revisions')}
                  </button>
                  <button type="button" className="lx-btn-secondary" style={{ color: 'var(--color-error)', borderColor: 'var(--color-error)' }} onClick={() => handleReview('reject')} disabled={reviewing||!availableActions.includes('reject_campaign')} data-track="ui.6a7fa3bbd0.6">
                    {tx('logistics.campaigns.approval.reject', 'Reject')}
                  </button>
                </div>
              </div>
            )}

            {/* Approval history: every decision with who / when / reason */}
            {approvalHistory.length > 0 && (
              <div className="lx-mt-6">
                <h4 className="lx-card-title lx-mb-4" style={{ fontSize: 'var(--text-sm)' }}>
                  {tx('logistics.campaigns.approval.historyTitle', 'Approval history')}
                </h4>
                <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: '.5rem' }}>
                  {approvalHistory.map((d) => (
                    <li key={d.id} className="lx-t-small" style={{ borderLeft: '3px solid var(--border-subtle, #e2e8f0)', paddingInlineStart: '.75rem' }}>
                      <strong>
                        {APPROVAL_DECISION_KEYS[d.decision]
                          ? tx(APPROVAL_DECISION_KEYS[d.decision], d.decision?.replace(/_/g, ' '))
                          : (d.decision?.replace(/_/g, ' '))}
                      </strong>
                      <span className="lx-t-faint">
                        {' · '}{d.reviewer_name?.trim() || tx('logistics.campaigns.approval.unknownReviewer', 'Unknown reviewer')}
                        {' · '}{d.created_at ? new Date(d.created_at).toLocaleString() : ''}
                      </span>
                      {d.reason && <div className="lx-mt-4">{d.reason}</div>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <div className="lx-two-col lx-mb-6">
          {/* Economics */}
          <div className="lx-card">
            <h3 className="lx-card-title lx-mb-4">{tx('logistics.campaignDetail.economics.title', 'Unit Economics')}</h3>
            <div className="lx-kv-list">
              {economics.map(([label, val, highlight]) => (
                <div key={label} className="lx-kv-row">
                  <span className="lx-kv-label">{label}</span>
                  <span className={highlight ? 'lx-kv-value lx-kv-total' : 'lx-kv-value'}>
                    <bdi>{campaignUsd(val,i18n.language)}</bdi>
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Dates & Info */}
          <div className="lx-card">
            <h3 className="lx-card-title lx-mb-4">{tx('logistics.campaignDetail.timeline.title', 'Timeline')}</h3>
            <div className="lx-kv-list">
              {timeline.map(([label, val]) => (
                <div key={label} className="lx-kv-row">
                  <span className="lx-kv-label">{label}</span>
                  <span className="lx-kv-value">{campaignDate(val,i18n.language)}</span>
                </div>
              ))}
              <div className="lx-kv-row">
                <span className="lx-kv-label">{tx('logistics.campaignDetail.timeline.organizer', 'Organizer')}</span>
                <span className="lx-kv-value">{campaign.organizer_name}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Join form */}
        {showJoinForm && canJoin && (
          <div className="lx-card lx-login-accent lx-mb-6">
            <h3 className="lx-card-title lx-mb-4">{tx('logistics.campaignDetail.join.title', 'Join This Campaign')}</h3>
            <div className="lx-form-grid-2">
              <div className="lx-form-group">
                <label className="lx-label" htmlFor="lx-join-qty">{tx('logistics.campaignDetail.join.committedQty', 'Quantity to commit')}</label>
                <input id="lx-join-qty" type="number" min="1" className="lx-input"
                  value={joinData.committed_qty}
                  onChange={(e) => setJoinData((d) => ({ ...d, committed_qty: e.target.value }))}
                />
                {qtyValid&&landed!==null&&(
                  <div className="lx-t-small lx-t-bold lx-mt-6">
                    {tx('logistics.campaignDetail.join.subtotal','Subtotal')}: <bdi>{campaignUsd(qty*landed,i18n.language)}</bdi>
                    {' · '}{tx('logistics.campaignDetail.join.deposit','Deposit')}: <bdi>{campaignUsd(deposit===null?null:qty*deposit,i18n.language)}</bdi>
                  </div>
                )}
              </div>
              <div className="lx-form-group">
                <label className="lx-label" htmlFor="lx-join-delivery">{tx('logistics.campaignDetail.join.deliveryPreference', 'Delivery Preference')}</label>
                <select id="lx-join-delivery" className="lx-select" value={joinData.delivery_preference}
                  onChange={(e) => setJoinData((d) => ({ ...d, delivery_preference: e.target.value }))}>
                  <option value="warehouse_pickup">{tx('logistics.campaignDetail.delivery.warehousePickup', 'Warehouse Pickup')}</option>
                  <option value="ship_to_buyer">{tx('logistics.campaignDetail.delivery.shipToBuyer', 'Ship to Me')}</option>
                  <option value="freight_forward">{tx('logistics.campaignDetail.delivery.freightForward', 'Freight Forward')}</option>
                </select>
              </div>
              <div className="lx-form-group lx-form-group--full">
                <label className="lx-label" htmlFor="lx-join-country">{tx('logistics.campaignDetail.join.destCountry', 'Destination country')}</label>
                <input id="lx-join-country" className="lx-input" maxLength={2} value={joinData.destination_country || ''}
                  onChange={(e) => setJoinData((d) => ({ ...d, destination_country: e.target.value.toUpperCase() }))} aria-invalid={countryInvalid} placeholder={campaign.destination_country || tx('logistics.campaignDetail.join.countryCode', 'Country code')} />
              </div>
            </div>
            {campaign.cancellation_policy && (
              <div className="lx-callout lx-callout--warning lx-mb-4">
                <strong>{tx('logistics.campaignDetail.join.cancellationPolicy', 'Cancellation Policy')}:</strong> {campaign.cancellation_policy}
              </div>
            )}
            {joinError&&<p role="alert">{joinError}</p>}
            {user&&!countryInvalid&&!laneReady&&!laneFailed&&<p role="status">{t('logistics.modal.loading')}</p>}
            {user&&laneFailed&&<SectionLoadError compact onRetry={()=>setLaneRetry(n=>n+1)}/>}
            {user&&laneReady&&!laneAllowed&&<p role="alert">{tx('logistics.campaignDetail.laneGating.blocked','Your current role or destination context is blocked for this lane: {{reason}}',{reason:laneAccess?.reason||'—'})}</p>}
            {(!qtyValid||countryInvalid)&&<p role="alert">{t('logisticsCampaignRedesign.joinInvalid')}</p>}
            <div className="lx-btn-row">
              <button type="button" className="lx-btn-primary" onClick={handleJoin} disabled={!canConfirmJoin} data-track="ui.6a7fa3bbd0.7">
                {joining ? tx('common.loading', 'Loading…') : tx('logistics.campaignDetail.join.confirm', 'Confirm Commitment')}
              </button>
              <button type="button" className="lx-btn-secondary" onClick={() => setShowJoinForm(false)} data-track="ui.6a7fa3bbd0.8">
                {tx('common.cancel', 'Cancel')}
              </button>
            </div>
          </div>
        )}

        {/* Participants table (admin / organizer) */}
        {campaign.participants?.length > 0 && (
          <div className="lx-card">
            <h3 className="lx-card-title lx-mb-4">
              {tx('logistics.campaignDetail.participants.title', 'Participants ({{count}})', { count: campaign.participants.length })}
            </h3>
            <div className="lx-table-wrap">
              <table className="lx-table lx-t-small">
                <thead>
                  <tr>
                    <th>{tx('logistics.campaignDetail.participants.headers.user', 'User')}</th>
                    <th>{tx('logistics.campaignDetail.participants.headers.qty', 'Qty')}</th>
                    <th>{tx('logistics.campaignDetail.participants.headers.status', 'Status')}</th>
                    <th>{tx('logistics.campaignDetail.participants.headers.deposit', 'Deposit')}</th>
                    <th>{tx('logistics.campaignDetail.participants.headers.delivery', 'Delivery')}</th>
                  </tr>
                </thead>
                <tbody>
                  {campaign.participants.map((p) => (
                    <tr key={p.id}>
                      <td>{tx('logistics.campaignDetail.participants.participant', 'Participant')}</td>
                      <td>{p.committed_qty}</td>
                      <td><LogisticsStatusPill status={p.status} /></td>
                      <td>—</td>
                      <td>{p.delivery_preference?.replace(/_/g, ' ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </>
    );
  };

  return (
    <PageShell>
      <PageMeta
        title={`${campaign?.title || tx('logistics.campaignDetail.meta.fallbackTitle', 'Campaign')} | OxSteed Logistics`}
        description={campaign?.description || tx('logistics.campaignDetail.meta.fallbackDescription', 'Pooled buying campaign on OxSteed Logistics.')}
        url={`https://oxsteed.com/logistics/campaigns/${id}`}
      />
      <LogisticsLayout showNav={false} className="logistics-experience lx-campaign-experience lx-campaign-detail">
        <div className="lx-workspaces">
          <div className="lx-back-row">
            <Link to="/logistics/campaigns" className="lx-link">← {tx('logistics.campaigns.allCampaigns', 'All Campaigns')}</Link>
          </div>
          {renderBody()}
        </div>
      </LogisticsLayout>
    </PageShell>
  );
}
