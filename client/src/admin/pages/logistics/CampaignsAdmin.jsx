import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { adminListCampaigns, adminUpdateCampaignStatus } from '../../../api/logistics';
import toast from 'react-hot-toast';
import '../../../styles/logistics/LogisticsHomePage.css';
import '../../../styles/logistics/LogisticsWorkspaces.css';
import {useAuth} from '../../../context/AuthContext';
import {recordRoot,statusLabel,count,dateText,requireRows,useRecordRead,useMutationLock,ReadPanel,LoadedCount,ReviewBody,ReviewError} from './LogisticsAdminRecordTools';
import '../../../styles/logistics/LogisticsAdminExperience.css';
import LogisticsModal from '../../../components/logistics/LogisticsModal';
import LogisticsStatusPill from '../../../components/logistics/LogisticsStatusPill';
import CampaignPreview from '../../../components/logistics/CampaignPreview';

const CAMPAIGN_STATUSES = [
  'draft', 'open', 'pledging', 'deposit_phase', 'locked', 'placed',
  'in_transit', 'receiving', 'distributing', 'completed', 'refunding', 'cancelled',
];

const NEXT_STATUS = {
  draft:['open','cancelled'], open:['pledging','cancelled'], pledging:['deposit_phase','cancelled'],
  deposit_phase:['locked','cancelled'], locked:['placed'], placed:['in_transit'],
  in_transit:['receiving'], receiving:['distributing'], distributing:['completed'], refunding:['cancelled'],
};

export default function CampaignsAdmin() {
  const { t, i18n } = useTranslation();
  const {user}=useAuth();
  return <CampaignWorkspace key={`${user?.id||'guest'}:${user?.role||''}:${user?.logistics_role||''}:${user?.internal_access_route||''}`}/>;
}
function CampaignWorkspace(){
  const { t,i18n }=useTranslation();
  const [statusFilter,setStatusFilter]=useState('');
  const [selected,setSelected]=useState(null);
  const [previewId,setPreviewId]=useState(null);
  const [transition,setTransition]=useState('');
  const [deadline,setDeadline]=useState('');
  const [error,setError]=useState('');
  const {saving,run}=useMutationLock();
  const read=useRecordRead(statusFilter,async()=>{
    const res=await adminListCampaigns({status:statusFilter||undefined});
    return {rows:requireRows(res.orders??res.data),total:res.total??res.pagination?.total};
  });
  const campaigns=read.data?.rows||[];
  const doTransition=()=>run(async()=>{
    if(read.phase!=='ready'||!selected||!campaigns.includes(selected)||!NEXT_STATUS[selected.status]?.includes(transition))return;
    if(transition==='open'&&selected.approval_state!=='approved')return;
    if(transition==='deposit_phase'&&!deadline&&!selected.deposit_deadline)return;
    setError('');
    try{
      await adminUpdateCampaignStatus(selected.id,transition==='deposit_phase'&&deadline?{status:transition,deposit_deadline:deadline}:transition);
      toast.success(t('adminCampaigns.campaignUpdated'));setSelected(null);await read.reload();
    }catch(err){setError(err.response?.data?.message||err.response?.data?.error||err.message);}
  });
  const allowed=selected? (NEXT_STATUS[selected.status]||[]).filter(next=>next!=='open'||selected.approval_state==='approved'):[];
  const moqPct=c=> {
    const committed=Number(c.current_committed_qty),target=Number(c.target_moq);
    return c.current_committed_qty!=null&&c.target_moq!=null&&Number.isSafeInteger(committed)&&committed>=0&&Number.isSafeInteger(target)&&target>0 ? Math.round(committed/target*100):null;
  };

  return (
    <div className={recordRoot}>
      <div className="lx-page-header">
        <h1 className="lx-page-title">{t('adminCampaigns.title').replace(/^🤝\s*/,'')}</h1>
        <p className="lx-page-sub">{t('adminCampaigns.subtitle')}</p>
      </div>

      <div className="lx-filter-bar">
        <select className="lx-select" aria-label={t('adminCampaigns.allStatuses')} value={statusFilter} disabled={saving} onChange={e => {setSelected(null);setPreviewId(null);setStatusFilter(e.target.value);}}>
          <option value="">{t('adminCampaigns.allStatuses')}</option>
          {CAMPAIGN_STATUSES.map(s => <option key={s} value={s}>{statusLabel(t,s)}</option>)}
        </select>
      </div>

      <ReadPanel read={read}>
      <LoadedCount rows={campaigns.length} total={read.data?.total}/>
      <div className="lx-table-wrap">
        <table className="lx-table" role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">{t('adminCampaigns.table.campaign')}</th><th role="columnheader" scope="col">{t('adminCampaigns.table.lane')}</th><th role="columnheader" scope="col">{t('adminCampaigns.table.product')}</th>
              <th role="columnheader" scope="col">{t('adminCampaigns.table.moqProgress')}</th><th role="columnheader" scope="col">{t('adminCampaigns.table.participants')}</th><th role="columnheader" scope="col">{t('adminCampaigns.table.closeDate')}</th><th role="columnheader" scope="col">{t('adminCampaigns.table.status')}</th><th role="columnheader" scope="col"></th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {campaigns.map(c => {
              const pct = moqPct(c);
              return (
                <tr role="row" key={c.id}>
                  <td role="cell" data-label={t('adminCampaigns.table.campaign')}>
                    <div><strong>{c.title}</strong><div style={{ fontSize:'.75rem', color:'var(--color-text-muted)' }}>{c.organizer_name || c.organizer_user_id || '—'}</div></div>
                  </td>
                  <td role="cell" data-label={t('adminCampaigns.table.lane')} style={{ fontSize:'.8rem' }}>{c.lane_name || c.lane_id || '—'}</td>
                  <td role="cell" data-label={t('adminCampaigns.table.product')} style={{ fontSize:'.8rem' }}>{c.product_title || '—'}</td>
                  <td role="cell" data-label={t('adminCampaigns.table.moqProgress')} >
                    <div><div className="lx-moq-bar-wrap">
                      <div className="lx-moq-bar" style={{ width:`${pct===null?0:Math.min(pct,100)}%` }} />
                    </div>
                    <div style={{ fontSize:'.72rem', color:'var(--color-text-muted)', marginTop:'.2rem' }}>
                      {pct===null?'—':t('adminCampaigns.moqProgressText', { committed: count(c.current_committed_qty,i18n.language), moq: count(c.target_moq,i18n.language), pct })}
                    </div></div>
                  </td>
                  <td role="cell" data-label={t('adminCampaigns.table.participants')}>{count(c.participant_count,i18n.language)}</td>
                  <td role="cell" data-label={t('adminCampaigns.table.closeDate')} style={{ fontSize:'.8rem' }}>
                    {dateText(c.close_date,i18n.language)}
                  </td>
                  <td role="cell" data-label={t('adminCampaigns.table.status')}>
                    <LogisticsStatusPill
                      status={c.status}
                      label={statusLabel(t,c.status)}
                    />
                  </td>
                  <td role="cell">
                    <button className="lx-btn-secondary"
                      onClick={() => setPreviewId(c.id)}>
                      {t('logistics.tables.preview')}
                    </button>
                    <button className="lx-btn-secondary"
                      onClick={() => { setSelected(c); setTransition('');setDeadline('');setError(''); }}>
                      {t('adminCampaigns.manage')}
                    </button>
                  </td>
                </tr>
              );
            })}
            {campaigns.length === 0 && (
              <tr role="row"><td role="cell" colSpan={8} className="lx-table-empty-cell">{t('adminCampaigns.noCampaigns')}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      </ReadPanel>
      <LogisticsModal
        open={!!selected && read.phase==='ready'}
        dismissable={!saving}
        title={selected?.title}
        onClose={() => {if(!saving)setSelected(null);}}
      >
        {selected && (
          <ReviewBody>
            <ReviewError error={error}/>
            <div style={{ fontSize:'.82rem', color:'var(--color-text-muted)', marginBottom:'1rem' }}>
              <strong>{t('adminCampaigns.modal.status')}</strong> {statusLabel(t,selected.status)} &nbsp;|&nbsp;
              <strong>{t('adminCampaigns.modal.participants')}</strong> {count(selected.participant_count,i18n.language)} &nbsp;|&nbsp;
              <strong>{t('adminCampaigns.modal.committedQty')}</strong> {count(selected.current_committed_qty,i18n.language)}
            </div>

            {allowed.length > 0 ? (
              <>
                <div className="lx-form-group">
                  <label className="lx-label" htmlFor="campaign-transition">{t('adminCampaigns.modal.transitionTo')}</label>
                  <select id="campaign-transition" disabled={saving} className="lx-select" value={transition} onChange={e => {setTransition(e.target.value);setDeadline('');}}>
                    <option value="">{t('adminCampaigns.modal.selectOption')}</option>
                    {allowed.map(s => (
                      <option key={s} value={s}>{statusLabel(t,s)}</option>
                    ))}
                  </select>
                </div>
                {transition==='deposit_phase'&&<div className="lx-form-group"><label className="lx-label" htmlFor="campaign-deadline">{t('logistics.staff.deadline')}</label>
                  {selected.deposit_deadline&&<p>{dateText(selected.deposit_deadline,i18n.language)}</p>}
                  <input id="campaign-deadline" type="datetime-local" className="lx-input" value={deadline} disabled={saving} onChange={e=>setDeadline(e.target.value)}/>
                </div>}
                <div className="lx-record-actions">
                  <button className="lx-btn-primary" onClick={doTransition} disabled={saving || !transition || (transition==='deposit_phase'&&!deadline&&!selected.deposit_deadline)}>
{saving ? t('common.saving') : t('adminCampaigns.modal.apply')}
                  </button>
                  <button className="lx-btn-secondary" onClick={() => setSelected(null)}>{t('common.close')}</button>
                </div>
              </>
            ) : (
              <div style={{ color:'var(--color-text-faint)', fontSize:'.85rem', marginBottom:'1rem' }}>
                {t('adminCampaigns.modal.noTransitions', { status: selected.status })}
              </div>
            )}
            {!allowed.length && (
              <button className="lx-btn-secondary" onClick={() => setSelected(null)}>{t('common.close')}</button>
            )}
          </ReviewBody>
        )}
      </LogisticsModal>
      <CampaignPreview
        key={previewId} id={previewId}
        open={previewId !== null}
        onClose={() => setPreviewId(null)}
      />
    </div>
  );
}
