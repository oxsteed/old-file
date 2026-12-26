import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { adminListPendingOrganizerApprovals, reviewCampaign, getCampaignApprovalHistory } from '../../../api/logistics';
import '../../../styles/logistics/LogisticsHomePage.css';
import '../../../styles/logistics/LogisticsWorkspaces.css';
import {useAuth} from '../../../context/AuthContext';
import {recordRoot,count,dateText,requireRows,useRecordRead,useMutationLock,ReadPanel,LoadedCount} from './LogisticsAdminRecordTools';
import '../../../styles/logistics/LogisticsAdminExperience.css';
import ConfirmDialog from '../../lib/ConfirmDialog';

/**
 * Organizer approvals (Phase 2 review queue).
 *
 * Lists campaigns the organizer submitted for review
 * (approval_state = pending_review). Approving publishes the campaign
 * (fulfillment draft → open); requesting revisions returns it to the
 * organizer with a required reason. Every decision is recorded in the
 * campaign's approval history with reviewer, timestamp, and reason.
 */
export default function OrganizerApprovalsAdmin() {
  const {user}=useAuth();
  return <ApprovalWorkspace key={`${user?.id||'guest'}:${user?.role||''}:${user?.logistics_role||''}:${user?.internal_access_route||''}`} user={user}/>;
}
function ApprovalWorkspace({user}){
  const {t,i18n}=useTranslation();
  const [reviewTarget,setReviewTarget]=useState(null);
  const [expanded,setExpanded]=useState(null);
  const {saving,run}=useMutationLock();
  const read=useRecordRead('approvals',async()=>requireRows((await adminListPendingOrganizerApprovals()).data));
  const campaigns=read.data||[];
  const history=useRecordRead(expanded,async()=>expanded==null?[]:requireRows((await getCampaignApprovalHistory(expanded)).data));
  const toggleHistory=campaign=>setExpanded(expanded===campaign.id?null:campaign.id);
  const canReview=campaign=>campaign?.approval_state==='pending_review'&&user?.id!=null&&campaign?.organizer_user_id!=null&&String(campaign.organizer_user_id)!==String(user.id);
  const doReview = async (dialogReason) => run(async()=>{
    if(read.phase!=='ready'||!reviewTarget||!campaigns.includes(reviewTarget.campaign)||!canReview(reviewTarget.campaign))throw new Error(t('adminOrganizerApprovals.reviewFailed'));
    const { campaign, decision } = reviewTarget;
    const reason = String(dialogReason || '').trim();
    if (decision === 'request_changes' && !reason) {
      throw new Error(t('logistics.campaigns.approval.reasonRequired', 'A reason is required when requesting revisions.'));
    }
    if (decision === 'reject' && !reason) {
      throw new Error(t('logistics.campaigns.approval.rejectReasonRequired', 'A reason is required when rejecting a campaign.'));
    }
    try {
      await reviewCampaign(campaign.id, { decision, reason: reason || undefined });
      toast.success(decision === 'approve'
        ? t('logistics.campaigns.approval.approvedToast', 'Campaign approved and published.')
        : decision === 'reject'
          ? t('logistics.campaigns.approval.rejectToast', 'Campaign rejected. The organizer has been notified.')
          : t('logistics.campaigns.approval.revisionsToast', 'Revision request sent to the organizer.'));
      setReviewTarget(null);
      setExpanded(null);await read.reload();
    } catch (err) {
      throw new Error(err.response?.data?.error || err.message || t('adminOrganizerApprovals.reviewFailed'));
    }
  });

  return (
    <div className={recordRoot}>
      <div className="lx-page-header">
        <h1 className="lx-page-title">{t('adminOrganizerApprovals.title')}</h1>
        <p className="lx-page-sub">{t('adminOrganizerApprovals.subtitle')}</p>
      </div>
      <ReadPanel read={read}><LoadedCount rows={campaigns.length}/>
      <div className="lx-table-wrap">
        <table className="lx-table" role="table">
          <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">{t('adminOrganizerApprovals.table.reference')}</th><th role="columnheader" scope="col">{t('adminOrganizerApprovals.table.campaign')}</th><th role="columnheader" scope="col">{t('adminOrganizerApprovals.table.organizer')}</th><th role="columnheader" scope="col">{t('adminOrganizerApprovals.table.lane')}</th><th role="columnheader" scope="col">{t('adminOrganizerApprovals.table.moq')}</th><th role="columnheader" scope="col">{t('adminOrganizerApprovals.table.submitted', 'Submitted')}</th><th role="columnheader" scope="col">{t('adminOrganizerApprovals.table.actions')}</th></tr></thead>
          <tbody role="rowgroup">
            {campaigns.map((campaign) => (
              <React.Fragment key={campaign.id}>
                <tr role="row">
                  <td role="cell" data-label={t('adminOrganizerApprovals.table.reference')}>{campaign.reference}</td>
                  <td role="cell" data-label={t('adminOrganizerApprovals.table.campaign')}>
                    <button type="button" className="lx-link" style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
                      aria-expanded={expanded===campaign.id} onClick={() => toggleHistory(campaign)} data-track-private>
                      {campaign.title}
                    </button>
                  </td>
                  <td role="cell" data-label={t('adminOrganizerApprovals.table.organizer')}><div>{campaign.organizer_name||'—'}<div style={{ fontSize: '.75rem', color: 'var(--color-text-muted)' }}>{campaign.organizer_email}</div></div></td>
                  <td role="cell" data-label={t('adminOrganizerApprovals.table.lane')}>{campaign.lane_name || campaign.lane_id || '—'}</td>
                  <td role="cell" data-label={t('adminOrganizerApprovals.table.moq')}>{count(campaign.target_moq,i18n.language)}</td>
                  <td role="cell" data-label={t('adminOrganizerApprovals.table.submitted')}>{dateText(campaign.submitted_at,i18n.language)}</td>
                  <td role="cell"><div className="lx-record-actions">
                  {canReview(campaign)? <>
                    <button className="lx-btn-primary"
                      disabled={saving} onClick={() => setReviewTarget({ campaign, decision: 'approve' })} data-track-private>
                      {t('common.approve')}
                    </button>
                    <button className="lx-btn-secondary"
                      disabled={saving} onClick={() => setReviewTarget({ campaign, decision: 'request_changes' })} data-track-private>
                      {t('logistics.campaigns.approval.requestRevisions', 'Request revisions')}
                    </button>
                    <button className="lx-btn-secondary"
                      disabled={saving} onClick={() => setReviewTarget({ campaign, decision: 'reject' })} data-track-private>
                      {t('logistics.campaigns.approval.reject', 'Reject')}
                    </button>
                  </> : <span>{String(campaign.organizer_user_id)===String(user?.id)?t('logistics.staff.selfReviewBlocked'):t('logistics.admin.unknownStatus')}</span>}
                  </div></td>
                </tr>
                {expanded === campaign.id && (
                  <tr role="row">
                    <td role="cell" colSpan={7} style={{ background: 'var(--color-surface)' }}>
                      <strong style={{ fontSize: '.8rem' }}>{t('logistics.campaigns.approval.historyTitle', 'Approval history')}</strong>
                      <ReadPanel read={history}>
                      {(history.data || []).length === 0 && (
                        <div style={{ fontSize: '.8rem', color: 'var(--color-text-muted)' }}>{t('logistics.campaigns.approval.noHistory', 'No review decisions yet.')}</div>
                      )}
                      <ul style={{ listStyle: 'none', margin: '.4rem 0 0', padding: 0, display: 'grid', gap: '.35rem', fontSize: '.8rem' }}>
                        {(history.data || []).map((d) => (
                          <li key={d.id}>
                            <strong>{t(`logistics.campaigns.approval.decision_${d.decision}`,{defaultValue:String(d.decision||'').replace(/_/g,' ')||'—'})}</strong>
                            <span style={{ color: 'var(--color-text-muted)' }}>
                              {' · '}{(d.reviewer_name || '').trim() || '—'}
                              {' · '}{d.created_at ? new Date(d.created_at).toLocaleString(i18n.language) : ''}
                            </span>
                            {d.reason && <div>{d.reason}</div>}
                          </li>
                        ))}
                      </ul>
                      </ReadPanel>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}
            {campaigns.length === 0 && <tr role="row"><td role="cell" colSpan={7} className="lx-table-empty-cell">{t('adminOrganizerApprovals.noApprovals')}</td></tr>}
          </tbody>
        </table>
      </div>
      </ReadPanel>
      <ConfirmDialog
        key={reviewTarget?reviewTarget.campaign.id+':'+reviewTarget.decision:'closed'}
        confirmDisabled={saving||read.phase!=='ready'}
        open={reviewTarget != null}
        title={reviewTarget?.decision === 'request_changes'
          ? t('logistics.campaigns.approval.requestRevisions', 'Request revisions')
          : reviewTarget?.decision === 'reject'
            ? t('logistics.campaigns.approval.reject', 'Reject')
            : t('adminOrganizerApprovals.approveTitle')}
        message={reviewTarget?.decision === 'request_changes'
          ? t('logistics.campaigns.approval.revisionsAdminMessage', 'Send "{{title}}" back to the organizer with a revision note.', { title: reviewTarget?.campaign?.title || '' })
          : reviewTarget?.decision === 'reject'
            ? t('logistics.campaigns.approval.rejectConfirmMessage', 'Reject "{{title}}"? The organizer will be notified with your reason.', { title: reviewTarget?.campaign?.title || '' })
            : t('adminOrganizerApprovals.approveMessage', { title: reviewTarget?.campaign?.title || '' })}
        danger={reviewTarget?.decision === 'request_changes' || reviewTarget?.decision === 'reject'}
        requireReason={reviewTarget?.decision === 'request_changes' || reviewTarget?.decision === 'reject'}
        reasonLabel={t('logistics.campaigns.approval.reasonLabel', 'Review note')}
        reasonPlaceholder={t('logistics.campaigns.approval.reasonPlaceholder', 'Explain what needs to change before this campaign can be published.')}
        confirmLabel={reviewTarget?.decision === 'request_changes'
          ? t('logistics.campaigns.approval.requestRevisions', 'Request revisions')
          : reviewTarget?.decision === 'reject'
            ? t('logistics.campaigns.approval.reject', 'Reject')
            : t('common.approve')}
        onConfirm={doReview}
        onClose={() => setReviewTarget(null)}
      />
    </div>
  );
}
