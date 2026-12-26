import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { adminListQuotes, adminReviewQuote } from '../../../api/logistics';
import toast from 'react-hot-toast';
import '../../../styles/logistics/LogisticsHomePage.css';
import '../../../styles/logistics/LogisticsWorkspaces.css';
import {useAuth} from '../../../context/AuthContext';
import {recordRoot,count,unitMoney,money,requireRows,useRecordRead,useMutationLock,ReadPanel,LoadedCount,ReviewBody,ReviewError} from './LogisticsAdminRecordTools';
import '../../../styles/logistics/LogisticsAdminExperience.css';
import LogisticsModal from '../../../components/logistics/LogisticsModal';
import LogisticsStatusPill from '../../../components/logistics/LogisticsStatusPill';

const QUOTE_STATUSES = ['submitted','under_review','accepted','rejected','expired'];

export default function QuotesManagement() {
  const {user}=useAuth();
  return <QuotesWorkspace key={`${user?.id||'guest'}:${user?.role||''}:${user?.logistics_role||''}:${user?.internal_access_route||''}`}/>;
}
function QuotesWorkspace(){
  const { t,i18n }=useTranslation();
  const [status,setStatus]=useState('');
  const [selected,setSelected]=useState(null);
  const [form,setForm]=useState({action:'',admin_notes:''});
  const [error,setError]=useState('');
  const {saving,run}=useMutationLock();
  const read=useRecordRead(status,async()=>requireRows((await adminListQuotes({status:status||undefined})).data));
  const quotes=read.data||[];
  const review=()=>run(async()=>{
    if(read.phase!=='ready'||!selected||!quotes.includes(selected)||selected.status!=='submitted'||!['accepted','rejected'].includes(form.action))return;
    setError('');
    try {
      await adminReviewQuote(selected.id,form);
      toast.success(t(form.action==='accepted'?'logistics.admin.quotes.reviewAccepted':'logistics.admin.quotes.reviewRejected'));
      setSelected(null);await read.reload();
    } catch(err){setError(err?.response?.data?.message||err?.response?.data?.error||t('logistics.admin.quotes.reviewFailed'));}
  });

  return (
    <div className={recordRoot}>
      <div className="lx-page-header">
        <h1 className="lx-page-title">{t('logistics.admin.quotes.title')}</h1>
        <p className="lx-page-sub">{t('logistics.admin.quotes.subtitle')}</p>
      </div>

      <div className="lx-filter-bar">
        <select className="lx-select" aria-label={t('logistics.admin.quotes.allStatuses')} disabled={saving} value={status} onChange={e => {setSelected(null);setStatus(e.target.value);}}>
          <option value="">{t('logistics.admin.quotes.allStatuses')}</option>
          {QUOTE_STATUSES.map(s => <option key={s} value={s}>{t(`logistics.admin.quotes.statuses.${s}`, { defaultValue: s })}</option>)}
        </select>
      </div>

      <ReadPanel read={read}><LoadedCount rows={quotes.length}/>
      <div className="lx-table-wrap">
        <table className="lx-table" role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">{t('logistics.admin.quotes.reference')}</th><th role="columnheader" scope="col">{t('logistics.admin.quotes.sourcingRequest')}</th><th role="columnheader" scope="col">{t('logistics.admin.quotes.supplier')}</th>
              <th role="columnheader" scope="col">{t('logistics.admin.quotes.unitPrice')}</th><th role="columnheader" scope="col">{t('adminPurchaseOrders.table.qty')}</th><th role="columnheader" scope="col">{t('logistics.admin.quotes.leadDays')}</th><th role="columnheader" scope="col">{t('logistics.admin.quotes.status')}</th><th role="columnheader" scope="col">{t('logistics.admin.quotes.submitted')}</th><th role="columnheader" scope="col"></th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {quotes.map(q => (
              <tr role="row" key={q.id}>
                <td role="cell" data-label={t('logistics.admin.quotes.reference')}><code style={{ fontSize:'.78rem' }}>{q.reference || `QT-${q.id}`}</code></td>
                <td role="cell" data-label={t('logistics.admin.quotes.sourcingRequest')} style={{ fontSize:'.82rem', color:'var(--color-text-muted)' }}>{q.sourcing_ref || q.sourcing_request_id}</td>
                <td role="cell" data-label={t('logistics.admin.quotes.supplier')} style={{ fontWeight:600 }}>{q.supplier_name || '—'}</td>
                <td role="cell" data-label={t('logistics.admin.quotes.unitPrice')} style={{ fontWeight:700, color:'var(--color-primary)' }}>
                  {unitMoney(q.unit_price_usd,i18n.language)}
                </td>
                <td role="cell" data-label={t('adminPurchaseOrders.table.qty')}>{count(q.qty_quoted,i18n.language)}</td>
                <td role="cell" data-label={t('logistics.admin.quotes.leadDays')}>{count(q.lead_time_days,i18n.language)}</td>
                <td role="cell" data-label={t('logistics.admin.quotes.status')}>
                  <LogisticsStatusPill
                    status={q.status}
                    label={t(`logistics.admin.quotes.statuses.${q.status}`, { defaultValue: q.status || t('logistics.admin.unknownStatus') })}
                  />
                </td>
                <td role="cell" data-label={t('logistics.admin.quotes.submitted')} style={{ fontSize:'.8rem' }}>{q.created_at ? new Date(q.created_at).toLocaleDateString(i18n.language) : '—'}</td>
                <td role="cell">
                  {q.status === 'submitted' && (
                    <button className="lx-btn-secondary"
                      onClick={() => { setSelected(q); setForm({ action:'', admin_notes:'' });setError(''); }}>
                      {t('logistics.admin.quotes.review')}
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {quotes.length === 0 && (
              <tr role="row"><td role="cell" colSpan={9} className="lx-table-empty-cell">{t('logistics.admin.quotes.empty')}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      </ReadPanel>
      <LogisticsModal
        open={!!selected && read.phase==='ready'}
        dismissable={!saving}
        title={selected && t('logistics.admin.quotes.reviewTitle')}
        onClose={() => {if(!saving)setSelected(null);}}
      >
        {selected && (
          <ReviewBody>
          <ReviewError error={error}/>
            <div style={{ fontSize:'.82rem', color:'var(--color-text-muted)', marginBottom:'1rem' }}>
              <strong>{t('logistics.admin.quotes.supplierLabel')}:</strong> {selected.supplier_name}<br/>
              <strong>{t('logistics.admin.quotes.unitPriceLabel')}:</strong> {unitMoney(selected.unit_price_usd,i18n.language)}<br/>
              <strong>{t('adminPurchaseOrders.table.qty')}:</strong> {count(selected.qty_quoted,i18n.language)}<br/>
              <strong>{t('logistics.admin.quotes.leadTime')}:</strong> {count(selected.lead_time_days,i18n.language)} {t('logistics.admin.quotes.days')}<br/>
              {selected.freight_included && <><strong>{t('logistics.admin.quotes.freightIncluded')}:</strong> {t('logistics.admin.quotes.yes')}<br/></>}
              {selected.notes && <><strong>{t('logistics.admin.quotes.supplierNotes')}:</strong> {selected.notes}</>}
            </div>
            {selected.sample_available === true && (
              <div style={{ background:'var(--color-success-bg)', borderRadius:'.5rem', padding:'.75rem', marginBottom:'1rem', fontSize:'.82rem' }}>
                {t('logistics.admin.quotes.sampleAvailable')}: <strong>{money(selected.sample_price_usd,i18n.language)}</strong>
                {selected.sample_lead_days && ` (${selected.sample_lead_days}${t('logistics.admin.quotes.dayAbbrev')} ${t('logistics.admin.quotes.leadShort')})`}
              </div>
            )}
            <div className="lx-form-group">
              <label className="lx-label" htmlFor="quote-decision">{t('logistics.admin.quotes.decision')}</label>
              <select id="quote-decision" disabled={saving} className="lx-select" value={form.action} onChange={e => setForm(f=>({...f,action:e.target.value}))}>
                <option value="">— {t('logistics.admin.quotes.choose')} —</option>
                <option value="accepted">{t('logistics.admin.quotes.accept')}</option>
                <option value="rejected">{t('logistics.admin.quotes.reject')}</option>
              </select>
            </div>
            <div className="lx-form-group">
              <label className="lx-label" htmlFor="quote-notes">{t('logistics.admin.quotes.adminNotes')}</label>
              <textarea id="quote-notes" disabled={saving} className="lx-textarea" value={form.admin_notes}
                onChange={e => setForm(f=>({...f,admin_notes:e.target.value}))} />
            </div>
            <div style={{ display:'flex', gap:'.75rem' }}>
              <button className="lx-btn-primary" disabled={saving || !form.action} onClick={review}>{t('logistics.admin.quotes.submitDecision')}</button>
              <button className="lx-btn-secondary" disabled={saving} onClick={() => setSelected(null)}>{t('logistics.admin.quotes.cancel')}</button>
            </div>
          </ReviewBody>
        )}
      </LogisticsModal>
    </div>
  );
}
