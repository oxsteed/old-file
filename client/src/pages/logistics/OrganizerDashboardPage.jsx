import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/AuthContext';
import { listOrganizerCampaigns, getMyParticipation, listShipments, listDeliveries, submitCampaignForReview, getCampaignApprovalHistory, getDashboardCounts } from '../../api/logistics';
import PageShell from '../../components/PageShell';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import LogisticsStatusPill from '../../components/logistics/LogisticsStatusPill';
import WorkspaceOverviewStrip, { WorkspaceDataErrorBanner } from '../../components/logistics/LogisticsWorkspacePanels';
import toast from 'react-hot-toast';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';
import '../../styles/LogisticsExperience.css';
import '../../styles/logistics/CampaignExperience.css';
import {campaignProgress} from '../../components/logistics/campaignPresentation';
import SectionLoadError from '../../components/SectionLoadError';
import {Users,Package,Ship,Truck,Clock3} from 'lucide-react';

/**
 * OrganizerDashboardPage - organizer workspace overview (Phase 2 refactor).
 *
 * Shared LogisticsLayout replaces the workspace tile grid; the overview
 * strip carries the one clear next step and recent activity; status pills
 * use theme tokens. Data errors and zero-activity states stay distinct.
 */
export default function OrganizerDashboardPage(){
  const {user}=useAuth();
  return <OrganizerWorkspace key={user?.id||'guest'}/>;
}
function OrganizerWorkspace(){
  const { user } = useAuth();
  const { t } = useTranslation();
  const tx = (key, fallback, opts = {}) => t(key, { defaultValue: fallback, ...opts });
  const [campaigns, setCampaigns] = useState([]);
  const [participation, setParticipation] = useState([]);
  const [shipments, setShipments] = useState([]);
  const [deliveries, setDeliveries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [sectionErrors,setSectionErrors]=useState({});
  const [revisionErrors,setRevisionErrors]=useState({});
  const [campaignPage,setCampaignPage]=useState(1);
  const [campaignTotal,setCampaignTotal]=useState(null);
  const [participationLimit,setParticipationLimit]=useState(10);
  const pageSize=12;
  // Authoritative workspace metrics (see BuyerDashboardPage): headline
  // counts must not be derived from `limit: N` list responses.
  const [counts, setCounts] = useState(null);
  const [countsError, setCountsError] = useState(false);
  // campaignId -> latest review reason (for revisions_requested campaigns)
  const [revisionNotes, setRevisionNotes] = useState({});
  const [submitting, setSubmitting] = useState(null); // campaign id being submitted

  const loadVersion = useRef(0);
  const load=async()=>{
    const version=++loadVersion.current;
    setLoading(true);setLoadError(false);setSectionErrors({});setCounts(null);setCountsError(false);setRevisionNotes({});setRevisionErrors({});
    const results=await Promise.allSettled([
      getDashboardCounts('organizer'),
      listOrganizerCampaigns({limit:pageSize,offset:(campaignPage-1)*pageSize}),
      getMyParticipation(),listShipments({limit:20}),listDeliveries({limit:20}),
    ]);
    if(version!==loadVersion.current)return;
    const errors={};
    const countResult=results[0];
    if(countResult.status==='fulfilled'&&countResult.value?.counts)setCounts(countResult.value.counts);
    else setCountsError(true);
    const campaignResult=results[1],response=campaignResult.status==='fulfilled'?campaignResult.value:null;
    const rows=response?.orders??response?.data;
    if(Array.isArray(rows)){
      setCampaigns(rows);
      const total=response.total??response.pagination?.total;
      setCampaignTotal(total!=null&&Number.isSafeInteger(Number(total))?Number(total):null);
      if(rows.length===0&&Number(total)>0&&campaignPage>1){setCampaignPage(Math.max(1,Math.ceil(Number(total)/pageSize)));}
      const needingNotes=rows.filter(row=>row.approval_state==='revisions_requested');
      Promise.allSettled(needingNotes.map(row=>getCampaignApprovalHistory(row.id))).then(all=>{
        if(version!==loadVersion.current)return;
        const notes={}, failures={};
        all.forEach((result,index)=>{
          const id=needingNotes[index].id;
          if(result.status!=='fulfilled'||!Array.isArray(result.value?.data)){failures[id]=true;return;}
          const latest=[...result.value.data].reverse().find(d=>d.reason);
          if(latest)notes[id]={reason:latest.reason,by:latest.reviewer_name};
        });
        setRevisionNotes(notes);setRevisionErrors(failures);
      });
    }else{errors.campaigns=true;setCampaigns([]);setCampaignTotal(null);}
    for(const [index,key,selector,apply] of [
      [2,'participation','data',setParticipation],[3,'shipments','shipments',setShipments],[4,'deliveries','data',setDeliveries]
    ]){
      const result=results[index];
      const data=result.status==='fulfilled'?result.value?.[selector]:null;
      if(Array.isArray(data))apply(data);else{errors[key]=true;apply([]);}
    }
    setSectionErrors(errors);setLoadError(Object.keys(errors).length>0);setLoading(false);
  };
  useEffect(()=>{load();return()=>{loadVersion.current++;};},[user?.id,campaignPage]);

  // Submit a draft for Operations review. Server returns 422 + blockers when
  // the draft is not ready; each blocker is localized by its code.
  const handleSubmitForReview = async (campaign) => {
    if(loading||sectionErrors.campaigns||submitting!==null)return;
    setSubmitting(campaign.id);
    try {
      await submitCampaignForReview(campaign.id);
      toast.success(tx('logistics.campaigns.approval.submitted', 'Submitted for review.'));
      load();
    } catch (err) {
      const data = err.response?.data;
      const blockers = data?.fields?.blockers || [];
      if (blockers.length) {
        const lines = blockers.map((b) =>
          tx(`logistics.campaigns.approval.blocker_${b.code}`, b.message || b.code)
        );
        toast.error(`${tx('logistics.campaigns.approval.blockersTitle', 'Fix these before submitting')}: ${lines.join(' ')}`, { duration: 6000 });
      } else {
        toast.error(data?.error || tx('logistics.campaigns.approval.submitFailed', 'Submission failed. Please try again.'));
      }
    } finally {
      setSubmitting(null);
    }
  };

  const listCommittedUnits = campaigns.reduce((sum, row) => sum + Number(row.current_committed_qty || 0), 0);
  const listActiveCampaigns = campaigns.filter((row) => ['open', 'pledging', 'deposit_phase', 'locked', 'placed'].includes(row.status)).length;
  const listCampaignsNeedingMomentum = campaigns.filter((row) => Number(row.moq_pct || 0) < 50 && row.status === 'open').length;
  const listHandoffDeliveries = deliveries.filter((row) => ['pending', 'assigned', 'in_transit'].includes(row.status)).length;
  const listParticipantCommitments = participation.filter((row) => row.status !== 'fulfilled').length;

  // Authoritative counts win once loaded; the list derivations are only a
  // transient fallback. On a counts error the metrics render '—', never zeros.
  const committedUnits = counts ? counts.committedUnits : listCommittedUnits;
  const activeCampaigns = counts ? counts.activeCampaigns : listActiveCampaigns;
  const campaignsNeedingMomentum = counts ? counts.needingMomentum : listCampaignsNeedingMomentum;
  const handoffDeliveries = counts ? counts.handoffDeliveries : listHandoffDeliveries;
  const participantCommitments = counts ? counts.openCommitments : listParticipantCommitments;
  const totalCampaigns = counts ? counts.totalCampaigns : campaigns.length;
  const totalShipments = counts ? counts.totalShipments : shipments.length;
  const totalDeliveries = counts ? counts.totalDeliveries : deliveries.length;
  const metricValue = (value) => counts && value!=null ? value : '—';

  // One clear next step, driven by workspace state. Suppressed while any
  // data source failed.
  const nextStep = (loading || !counts || loadError || countsError)
    ? null
    : campaignsNeedingMomentum > 0
      ? {
          kind: 'link',
          href: '/logistics/campaigns',
          label: tx('logistics.workspace.organizer.nextStep.momentum.label', 'Push MOQ momentum'),
          hint: tx(
            'logistics.workspace.organizer.nextStep.momentum.hint',
            '{{count}} campaigns are below half of MOQ and need another recruiting push.',
            { count: campaignsNeedingMomentum }
          ),
        }
      : totalCampaigns === 0
        ? {
            kind: 'link',
            href: '/logistics/campaigns/new',
            label: tx('logistics.campaigns.new.nextStepLabel', 'Start a campaign'),
            hint: tx(
              'logistics.campaigns.new.nextStepHint',
              'Draft your first pooled campaign and submit it for Operations approval.'
            ),
          }
        : {
            kind: 'link',
            href: '/logistics/distribution',
            label: tx('logistics.workspace.organizer.nextStep.handoffs.label', 'Coordinate handoffs'),
            hint: tx(
              'logistics.workspace.organizer.nextStep.handoffs.hint',
              'Demand is captured. Keep delivery handoffs moving toward recipients.'
            ),
          };

  const recentActivity = [
    ...campaigns.map((row) => ({
      key: `campaign-${row.id}`,
      label: row.title,
      href: `/logistics/campaigns/${row.id}`,
      date: row.created_at || row.updated_at,
    })),
    ...deliveries.map((row) => ({
      key: `delivery-${row.id}`,
      label: row.recipient_name || tx('logistics.organizer.activity.deliveryFallback', 'Delivery #{{id}}', { id: row.id }),
      href: '/logistics/distribution',
      date: row.created_at || row.updated_at || row.scheduled_date,
    })),
    ...participation.map((row) => ({
      key: `participation-${row.id}`,
      label: row.order_title || tx('logistics.organizer.activity.campaignFallback', 'Campaign #{{id}}', { id: row.pooled_order_id }),
      href: `/logistics/campaigns/${row.pooled_order_id}`,
      date: row.created_at || row.updated_at,
    })),
  ]
    .filter((item) => item.date && !Number.isNaN(new Date(item.date).getTime()))
    .sort((a, b) => new Date(b.date) - new Date(a.date))
    .slice(0, 5);

  return (
    <PageShell>
      <LogisticsLayout
        className="logistics-experience lx-campaign-experience lx-organizer-experience"
        title={tx('logistics.organizer.title', 'Organizer Dashboard')}
        subtitle={tx('logistics.organizer.subtitle', 'Run pooled campaigns like a coordinator, keep MOQ momentum visible, and move locked orders cleanly into shipping and community handoff.')}
        actions={
          <>
            <Link to="/logistics/campaigns/new" className="lx-btn-primary lx-next-step-action">
              {tx('logistics.campaigns.newCampaign', 'Start a new campaign')}
            </Link>
            <Link to="/logistics/campaigns" className="lx-action-ghost">
              {tx('logistics.organizer.actions.openBoard', 'Open campaign board')}
            </Link>
            <Link to="/logistics/distribution" className="lx-action-ghost">
              {tx('logistics.organizer.actions.coordinateHandoffs', 'Coordinate handoffs')}
            </Link>
          </>
        }
      >
        <div className="lx-workspaces">
          {(loadError || countsError) && !loading && <WorkspaceDataErrorBanner onRetry={load} />}

          <WorkspaceOverviewStrip
            loading={loading}
            loadError={loadError || countsError}
            nextStep={nextStep}
            recentActivity={recentActivity}
            emptyActivityText={t('logistics.workspace.organizer.recentActivity.empty')}
          />

          <div className="lx-key-metrics">
            {[
              {
                label: tx('logistics.organizer.metrics.campaigns.label', 'Organizer campaigns'),
                value: metricValue(totalCampaigns),
                icon: Users,
                note: tx('logistics.organizer.metrics.campaigns.note', 'Total campaigns you currently own or coordinate.'),
              },
              {label:tx('logistics.organizer.stats.inMotion.label','Campaigns still in motion'),value:metricValue(activeCampaigns),icon:Clock3,note:tx('logistics.organizer.stats.inMotion.meta','Across open, deposit, lock, and placement phases.')},
              {
                label: tx('logistics.organizer.metrics.committedUnits.label', 'Committed units'),
                value: metricValue(committedUnits),
                icon: Package,
                note: tx('logistics.organizer.metrics.committedUnits.note', 'Useful for judging network buying power across all campaigns.'),
              },
              {
                label: tx('logistics.organizer.metrics.shipments.label', 'Tracked shipments'),
                value: metricValue(totalShipments),
                icon: Ship,
                note: tx('logistics.organizer.metrics.shipments.note', 'Movement that now affects organizer updates and handoffs.'),
              },
              {
                label: tx('logistics.organizer.metrics.deliveries.label', 'Delivery handoffs'),
                value: metricValue(totalDeliveries),
                icon: Truck,
                note: tx('logistics.organizer.metrics.deliveries.note', 'Final-mile coordination you may need to message around.'),
              },
            ].map((metric) => (
              <div key={metric.label} className="lx-key-metric-card">
                <div className="lx-key-metric-top">
                  <div className="lx-key-metric-value">{metric.value}</div>
                  <div className="lx-key-metric-icon" aria-hidden="true"><metric.icon size={21}/></div>
                </div>
                <div className="lx-key-metric-label">{metric.label}</div>
                <div className="lx-key-metric-note">{metric.note}</div>
              </div>
            ))}
          </div>

          <div className="lx-campaign-pressure-grid">
            <div className="lx-campaign-pressure-items">
              <div className="lx-card">
                <h2 className="lx-dashboard-panel-title">{tx('logistics.organizer.pressure.title', 'Organizer pressure points')}</h2>
                <p className="lx-dashboard-panel-copy">{tx('logistics.organizer.pressure.copy', 'This is the fast read on where organizer energy should go next: recruiting, deposits, or handoff execution.')}</p>
                <div className="lx-alert-list">
                  <div className="lx-alert-item">
                    <div>
                      <strong>{tx('logistics.organizer.pressure.momentum.label', 'MOQ momentum gaps')}</strong>
                      <span>{tx('logistics.organizer.pressure.momentum.hint', 'Campaigns below halfway to MOQ usually need another recruitment push or a lane/pricing rethink.')}</span>
                    </div>
                    <div className="lx-alert-count">{metricValue(campaignsNeedingMomentum)}</div>
                  </div>
                  <div className="lx-alert-item">
                    <div>
                      <strong>{tx('logistics.organizer.pressure.commitments.label', 'Participant commitments open')}</strong>
                      <span>{tx('logistics.organizer.pressure.commitments.hint', 'These are your own live commitments inside pooled orders that still need watching.')}</span>
                    </div>
                    <div className="lx-alert-count">{metricValue(participantCommitments)}</div>
                  </div>
                  <div className="lx-alert-item">
                    <div>
                      <strong>{tx('logistics.organizer.pressure.shipments.label', 'Shipments tied to campaigns')}</strong>
                      <span>{tx('logistics.organizer.pressure.shipments.hint', 'Keep organizer messaging aligned with freight movement so downstream buyers know what is next.')}</span>
                    </div>
                    <div className="lx-alert-count">{metricValue(totalShipments)}</div>
                  </div>
                </div>
              </div>

              <div className="lx-card">
                <h2 className="lx-dashboard-panel-title">{tx('logistics.organizer.rhythm.title', 'Organizer operating rhythm')}</h2>
                <div className="lx-checklist">
                  <div className="lx-checklist-item">
                    <div>
                      <strong>{tx('logistics.organizer.rhythm.recruit.label', 'Recruit before lock')}</strong>
                      <span>{tx('logistics.organizer.rhythm.recruit.hint', 'If MOQ is low, spend time recruiting participants before pushing operational complexity downstream.')}</span>
                    </div>
                  </div>
                  <div className="lx-checklist-item">
                    <div>
                      <strong>{tx('logistics.organizer.rhythm.communicate.label', 'Communicate after placement')}</strong>
                      <span>{tx('logistics.organizer.rhythm.communicate.hint', 'Once orders place, switch from demand building to shipment visibility and delivery expectations.')}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="lx-card lx-mb-6">
            <div className="lx-section-header">
              <h2 className="lx-section-title">{tx('logistics.organizer.campaigns.title', 'Organizer campaigns')}</h2>
              <Link to="/logistics/campaigns" className="lx-link">{tx('logistics.organizer.campaigns.browse', 'Browse campaigns')}</Link>
            </div>
            <div className="lx-campaign-grid">
              {loading&&<p role="status">{t('logistics.modal.loading')}</p>}
              {!loading&&sectionErrors.campaigns&&<SectionLoadError compact onRetry={load}/>}
              {!loading&&!sectionErrors.campaigns&&campaigns.map((campaign) => {
                const approvalState = campaign.approval_state || 'unknown';
                const pct=campaignProgress(campaign);
                const canSubmit = ['draft', 'revisions_requested'].includes(approvalState);
                const note = revisionNotes[campaign.id];
                return (
                  <div key={campaign.id} className="lx-campaign-card">
                    <div className="lx-campaign-lane">{campaign.origin_country} → {campaign.destination_country} · {campaign.lane_name}</div>
                    <h3 className="lx-campaign-title">
                      <Link to={`/logistics/campaigns/${campaign.id}`} className="lx-link">{campaign.title}</Link>
                    </h3>
                    {pct===null?<p className="logistics-muted">—</p>:<div className="lx-progress-wrap" role="progressbar" aria-label={tx('logistics.organizer.campaigns.moqProgress', 'MOQ progress: {{pct}} percent', { pct })} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div className="lx-progress-bar" style={{ width: `${pct}%` }} /></div>}
                    <div className="lx-campaign-meta">
                      <span>{tx('logistics.organizer.campaigns.participants', '{{count}} participants', { count: campaign.participant_count ?? '—' })}</span>
                      <LogisticsStatusPill status={campaign.status} />
                    </div>
                    <div className="lx-campaign-meta" style={{ marginTop: '.5rem' }}>
                      <LogisticsStatusPill status={approvalState} />
                      {canSubmit && (
                        <button
                          type="button"
                          className="lx-action-secondary"
                          style={{ fontSize: '.78rem', padding: '.35rem .8rem' }}
                          disabled={submitting!==null||loading||sectionErrors.campaigns}
                          onClick={() => handleSubmitForReview(campaign)} data-track="ui.2bf9d4fd33.1"
                        >
                          {submitting === campaign.id
                            ? tx('logistics.campaigns.approval.submitting', 'Submitting…')
                            : tx('logistics.campaigns.approval.submitForReview', 'Submit for review')}
                        </button>
                      )}
                      {canSubmit && (
                        <Link
                          to={`/logistics/campaigns/${campaign.id}/edit`}
                          className="lx-link"
                          style={{ fontSize: '.78rem' }}
                        >
                          {tx('logistics.campaigns.edit.editDraft', 'Edit draft')}
                        </Link>
                      )}
                    </div>
                    {revisionErrors[campaign.id]&&<div role="alert" className="lx-campaign-revision-note">{t('logisticsCampaignRedesign.revisionUnavailable')}</div>}
                    {note && (
                      <div className="lx-campaign-revision-note">
                        <strong>{tx('logistics.campaigns.approval.latestRevisionNote', 'Latest review note')}</strong>
                        {note.by ? ` (${note.by})` : ''}: {note.reason}
                      </div>
                    )}
                  </div>
                );
              })}
              {!loading && !sectionErrors.campaigns && campaigns.length === 0 && (
                <div className="lx-card lx-t-faint">{tx('logistics.organizer.campaigns.empty', 'No organizer campaigns yet. Start one from the campaigns workspace.')}</div>
              )}
            </div>
            {!loading&&!sectionErrors.campaigns&&campaignTotal!=null&&campaignTotal>pageSize&&<nav className="logistics-toolbar lx-campaign-pager" aria-label={t('logistics.hub.pageOf',{page:campaignPage,pages:Math.ceil(campaignTotal/pageSize)})}>
              <button className="lx-btn-secondary" type="button" disabled={campaignPage<=1} onClick={()=>setCampaignPage(p=>p-1)} data-track="ui.2bf9d4fd33.2">{t('common.previous')}</button><span>{t('logistics.hub.pageOf',{page:campaignPage,pages:Math.ceil(campaignTotal/pageSize)})}</span><button className="lx-btn-secondary" type="button" disabled={campaignPage*pageSize>=campaignTotal} onClick={()=>setCampaignPage(p=>p+1)} data-track="ui.2bf9d4fd33.3">{t('common.next')}</button>
            </nav>}
          </div>

          <div className="lx-dashboard-grid">
            <div className="lx-card">
              <div className="lx-section-header">
                <h2 className="lx-section-title">{tx('logistics.organizer.commitments.title', 'My commitments as participant')}</h2>
                <Link to="/logistics/campaigns" className="lx-link">{tx('logistics.organizer.commitments.open', 'Open participation')}</Link>
              </div>
              {loading&&<p role="status">{t('logistics.modal.loading')}</p>}{sectionErrors.participation&&<SectionLoadError compact onRetry={load}/>}
              <div className="lx-table-wrap">
                <table className="lx-table">
                  <thead>
                    <tr>
                      <th>{tx('logistics.organizer.commitments.headers.campaign', 'Campaign')}</th>
                      <th>{tx('logistics.organizer.commitments.headers.qty', 'Qty')}</th>
                      <th>{tx('logistics.organizer.commitments.headers.status', 'Status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!loading&&!sectionErrors.participation&&participation.slice(0,participationLimit).map((row) => (
                      <tr key={row.id}>
                        <td><Link to={`/logistics/campaigns/${row.pooled_order_id}`} className="lx-link">{row.order_title}</Link></td>
                        <td>{row.committed_qty}</td>
                        <td><LogisticsStatusPill status={row.order_status || row.status} /></td>
                      </tr>
                    ))}
                    {!loading && !sectionErrors.participation && participation.length === 0 && (
                      <tr><td colSpan={3} className="lx-table-empty-cell">{tx('logistics.organizer.commitments.empty', 'No campaign commitments yet.')}</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              {!loading&&!sectionErrors.participation&&participation.length>participationLimit&&<button type="button" className="lx-btn-secondary" onClick={()=>setParticipationLimit(n=>n+10)} data-track="ui.2bf9d4fd33.4">{t('common.loadMore','Load more')}</button>}
            </div>

            <div className="lx-card">
              <div className="lx-section-header">
                <h2 className="lx-section-title">{tx('logistics.organizer.readiness.title', 'Distribution readiness')}</h2>
                <Link to="/logistics/shipments" className="lx-link">{tx('logistics.organizer.readiness.shipments', 'Shipment timeline')}</Link>
              </div>
              <div className="lx-mini-list">
                <div className="lx-mini-list-item">
                  <strong>{counts ? tx('logistics.organizer.readiness.posture', '{{count}} campaigns can still change participant posture', { count: activeCampaigns }) : '—'}</strong>
                  <span>{tx('logistics.organizer.readiness.postureHint', 'Use this to decide whether to keep recruiting demand or start preparing buyer-facing distribution expectations.')}</span>
                </div>
                <div className="lx-mini-list-item">
                  <strong>{counts ? tx('logistics.organizer.readiness.handoffs', '{{count}} delivery handoffs are still active', { count: handoffDeliveries }) : '—'}</strong>
                  <span>{tx('logistics.organizer.readiness.handoffsHint', 'These are the legs where organizer communication often matters most to avoid confusion at pickup or last-mile release.')}</span>
                </div>
              </div>
              <div className="lx-btn-row lx-mt-6">
                <Link to="/logistics/shipments" className="lx-action-secondary">{tx('logistics.organizer.readiness.openShipments', 'Open shipment timeline')}</Link>
                <Link to="/logistics/distribution" className="lx-action-secondary">{tx('logistics.organizer.readiness.openDistribution', 'Open distribution workspace')}</Link>
              </div>
            </div>
          </div>
        </div>
      </LogisticsLayout>
    </PageShell>
  );
}
