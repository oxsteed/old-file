import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { adminListSourcingRequests, adminListQuotes, adminAssignSourcingOperator, adminUpdateSourcingRequestStatus, adminListRecurringPrograms } from '../../../api/logistics';
import '../../../styles/logistics/LogisticsHomePage.css';
import '../../../styles/logistics/LogisticsWorkspaces.css';
import {useAuth} from '../../../context/AuthContext';
import {recordRoot,statusLabel,count,dateText,requireRows,useRecordRead,useMutationLock,ReadPanel,LoadedCount,ReviewBody,ReviewError} from './LogisticsAdminRecordTools';
import '../../../styles/logistics/LogisticsAdminExperience.css';
import LogisticsModal from '../../../components/logistics/LogisticsModal';
import LogisticsStatusPill from '../../../components/logistics/LogisticsStatusPill';
import RequestPreview from '../../../components/logistics/RequestPreview';

const REQUEST_STATUSES = {draft:['open','cancelled'],open:['quoting','cancelled'],quoting:['quoted','open','cancelled'],quoted:['converting','quoting','cancelled'],converting:['direct_order','pooled','procurement','private_label','quoted','cancelled'],direct_order:['closed'],pooled:['closed'],procurement:['closed'],private_label:['closed']};
const initialForm={operator_user_id:'',status:'',notes:''};

export default function SourcingOpsAdmin() {
  const {user}=useAuth();
  return <SourcingWorkspace key={`${user?.id||'guest'}:${user?.role||''}:${user?.logistics_role||''}:${user?.internal_access_route||''}`}/>;
}
function SourcingWorkspace(){
  const {t,i18n}=useTranslation();
  const [selected,setSelected]=useState(null);
  const [previewId,setPreviewId]=useState(null);
  const [form,setForm]=useState(initialForm);
  const [error,setError]=useState('');
  const {saving,run,isCurrent}=useMutationLock();
  const requestRead=useRecordRead('requests',async()=>{const r=await adminListSourcingRequests({limit:100});return {rows:requireRows(r.requests),total:r.total};});
  const quoteRead=useRecordRead('quotes',async()=>requireRows((await adminListQuotes({limit:50})).data));
  const programRead=useRecordRead('programs',async()=>requireRows((await adminListRecurringPrograms({status:'active'})).data));
  const requests=requestRead.data?.rows||[], quotes=quoteRead.data||[], programs=programRead.data||[];
  const allowed=REQUEST_STATUSES[selected?.status]||[];
  const apply=()=>run(async()=>{
    if(requestRead.phase!=='ready'||!selected||!requests.includes(selected)||(!form.operator_user_id.trim()&&!form.status)|| (form.status&&!allowed.includes(form.status)))return;
    setError('');
    let assigned=false;
    try{
      if(form.operator_user_id.trim()){
        await adminAssignSourcingOperator(selected.id,form.operator_user_id.trim());assigned=true;
        if(!isCurrent())return;
        setForm(prev=>({...prev,operator_user_id:''}));
      }
      if(form.status)await adminUpdateSourcingRequestStatus(selected.id,{status:form.status,notes:form.notes});
      toast.success(t('adminSourcingOps.sourcingUpdated'));setSelected(null);setForm(initialForm);await requestRead.reload();
    }catch(err){
      const message=err.response?.data?.message||err.response?.data?.error||err.message;
      if(assigned){toast.success(t('logistics.staff.actionRecorded'));toast.error(message);setSelected(null);setForm(initialForm);await requestRead.reload();}
      else setError(message);
    }
  });

  return (
    <div className={recordRoot}>
      <div className="lx-page-header">
        <h1 className="lx-page-title">{t('adminSourcingOps.title')}</h1>
        <p className="lx-page-sub">{t('adminSourcingOps.subtitle')}</p>
      </div>

      <div className="lx-record-metrics">
      {[
        [t('adminSourcingOps.stats.openRequests'),requestRead,requests.filter(row=>!['draft','closed','cancelled'].includes(row.status)).length],
        [t('adminSourcingOps.stats.submittedQuotes'),quoteRead,quotes.filter(row=>row.status==='submitted').length],
        [t('adminSourcingOps.stats.activePrograms'),programRead,programs.length],
      ].map(([label,read,value])=><section key={label} className="lx-card"><h2>{label}</h2><ReadPanel read={read}><strong>{count(value,i18n.language)}</strong><LoadedCount rows={read===requestRead?requests.length:read===quoteRead?quotes.length:programs.length} total={read===requestRead?requestRead.data?.total:undefined}/></ReadPanel></section>)}
      </div>
      <div className="lx-card" style={{ marginBottom:'1.5rem' }}>
        <div className="lx-section-header"><h2>{t('adminSourcingOps.queueTitle')}</h2></div>
        <ReadPanel read={requestRead}><LoadedCount rows={requests.length} total={requestRead.data?.total}/>
        <div className="lx-table-wrap">
          <table className="lx-table" role="table">
            <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">{t('adminSourcingOps.queueTable.reference')}</th><th role="columnheader" scope="col">{t('adminSourcingOps.queueTable.request')}</th><th role="columnheader" scope="col">{t('adminSourcingOps.queueTable.status')}</th><th role="columnheader" scope="col">{t('adminSourcingOps.queueTable.quotes')}</th><th role="columnheader" scope="col">{t('adminSourcingOps.queueTable.operator')}</th><th role="columnheader" scope="col"></th></tr></thead>
            <tbody role="rowgroup">
              {requests.map((request) => (
                <tr role="row" key={request.id}>
                  <td role="cell" data-label={t('adminSourcingOps.queueTable.reference')}>{request.reference}</td>
                  <td role="cell" data-label={t('adminSourcingOps.queueTable.request')}>{request.title}</td>
                  <td role="cell" data-label={t('adminSourcingOps.queueTable.status')}><LogisticsStatusPill status={request.status} label={statusLabel(t,request.status)} /></td>
                  <td role="cell" data-label={t('adminSourcingOps.queueTable.quotes')}>{count(request.quote_count,i18n.language)}</td>
                  <td role="cell" data-label={t('adminSourcingOps.queueTable.operator')}>{request.assigned_operator || '—'}</td>
                  <td role="cell">
                    <button className="lx-btn-secondary" onClick={() => setPreviewId(request.id)} data-track-private>{t('logistics.tables.preview')}</button>
                    <button className="lx-btn-secondary" onClick={() => {setSelected(request);setForm(initialForm);setError('');}} data-track-private>{t('adminSourcingOps.manage')}</button>
                  </td>
                </tr>
              ))}
              {requests.length === 0 && <tr role="row"><td role="cell" colSpan={6} className="lx-table-empty-cell">{t('adminSourcingOps.noRequests')}</td></tr>}
            </tbody>
          </table>
        </div>
        </ReadPanel>
      </div>

      <div className="lx-card">
        <div className="lx-section-header"><h2>{t('adminSourcingOps.programsTitle')}</h2></div>
        <ReadPanel read={programRead}><LoadedCount rows={Math.min(programs.length,12)} total={programs.length}/>
        <div className="lx-table-wrap">
          <table className="lx-table" role="table">
            <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">{t('adminSourcingOps.programsTable.program')}</th><th role="columnheader" scope="col">{t('adminSourcingOps.programsTable.cadence')}</th><th role="columnheader" scope="col">{t('adminSourcingOps.programsTable.nextRun')}</th><th role="columnheader" scope="col">{t('adminSourcingOps.programsTable.lane')}</th><th role="columnheader" scope="col">{t('adminSourcingOps.programsTable.status')}</th></tr></thead>
            <tbody role="rowgroup">
              {programs.slice(0, 12).map((program) => (
                <tr role="row" key={program.id}>
                  <td role="cell" data-label={t('adminSourcingOps.programsTable.program')}>{program.title}</td>
                  <td role="cell" data-label={t('adminSourcingOps.programsTable.cadence')}>{program.cadence}</td>
                  <td role="cell" data-label={t('adminSourcingOps.programsTable.nextRun')}>{dateText(program.next_run_date,i18n.language)}</td>
                  <td role="cell" data-label={t('adminSourcingOps.programsTable.lane')}>{program.lane_name || t('adminSourcingOps.unassigned')}</td>
                  <td role="cell" data-label={t('adminSourcingOps.programsTable.status')}><LogisticsStatusPill status={program.status} label={statusLabel(t,program.status)}/></td>
                </tr>
              ))}
              {programs.length === 0 && <tr role="row"><td role="cell" colSpan={5} className="lx-table-empty-cell">{t('adminSourcingOps.noPrograms')}</td></tr>}
            </tbody>
          </table>
        </div>
        </ReadPanel>
      </div>

      <LogisticsModal
        open={!!selected && requestRead.phase==='ready'}
        dismissable={!saving}
        title={selected && t('adminSourcingOps.modal.manageTitle', { reference: selected.reference })}
        onClose={() => {if(!saving)setSelected(null);}}
      >
        {selected && (
          <ReviewBody>
          <ReviewError error={error}/>
            <div className="lx-form-group">
              <label className="lx-label" htmlFor="sourcing-operator_user_id">{t('adminSourcingOps.modal.assignOperator')}</label>
              <input id="sourcing-operator_user_id" disabled={saving} className="lx-input" value={form.operator_user_id} onChange={(e) => setForm((f) => ({ ...f, operator_user_id: e.target.value }))} placeholder={t('adminSourcingOps.modal.operatorPlaceholder')} />
            </div>
            <div className="lx-form-group">
              <label className="lx-label" htmlFor="sourcing-status">{t('adminSourcingOps.modal.updateStatus')}</label>
              <select id="sourcing-status" disabled={saving} className="lx-select" value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}>
                <option value="">{t('adminSourcingOps.modal.noStatusChange')}</option>
                {allowed.map((status) => <option key={status} value={status}>{statusLabel(t,status)}</option>)}
              </select>
            </div>
            <div className="lx-form-group">
              <label className="lx-label" htmlFor="sourcing-notes">{t('adminSourcingOps.modal.notes')}</label>
              <textarea id="sourcing-notes" disabled={saving} className="lx-textarea" rows={3} value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
            </div>
            <div style={{ display:'flex', gap:'.75rem' }}>
              <button className="lx-btn-primary" disabled={saving||(!form.operator_user_id.trim()&&!form.status)} onClick={apply} data-track-private>{t('adminSourcingOps.modal.apply')}</button>
              <button className="lx-btn-secondary" disabled={saving} onClick={() => setSelected(null)} data-track-private>{t('common.cancel')}</button>
            </div>
          </ReviewBody>
        )}
      </LogisticsModal>
      <RequestPreview
        key={previewId} id={previewId}
        open={previewId !== null}
        onClose={() => setPreviewId(null)}
      />
    </div>
  );
}
