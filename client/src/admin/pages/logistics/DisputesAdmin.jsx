import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { adminListClaims, adminUpdateClaim, adminListRefundCases } from '../../../api/logistics';
import toast from 'react-hot-toast';
import '../../../styles/logistics/LogisticsHomePage.css';
import '../../../styles/logistics/LogisticsWorkspaces.css';
import '../../../styles/logistics/LogisticsAdminExperience.css';
import {useAuth} from '../../../hooks/useAuth';
import {formatMajorUsd,parseMajorUsd} from '../../../pages/logistics/logisticsFinanceDisplay';
import AdminErrorState from '../../lib/AdminErrorState';
import LogisticsModal from '../../../components/logistics/LogisticsModal';
import LogisticsStatusPill from '../../../components/logistics/LogisticsStatusPill';

const NS = 'adminLogisticsDisputes';
const CLAIM_STATUS_I18N = { open:'statusOpen', under_review:'statusUnderReview', approved:'statusApproved', rejected:'statusRejected', resolved:'statusResolved', escalated:'statusEscalated' };
const REFUND_STATUS_I18N = { pending:'statusPending', reviewing:'statusReviewing', approved:'statusApproved', processed:'statusProcessed', rejected:'statusRejected' };

export default function DisputesAdmin(){const {user}=useAuth();return <DisputesWorkspace key={JSON.stringify([user?.id,user?.role,user?.logistics_role,user?.internal_access_route])}/>;}
function DisputesWorkspace() {
  const { t,i18n } = useTranslation();
  const revision=useRef(0),live=useRef(true),saveLock=useRef(false);
  const [busy,setBusy]=useState(false),[reload,setReload]=useState(0);
  useEffect(()=>{live.current=true;return()=>{live.current=false;revision.current++;}},[]);
  const [tab, setTab] = useState('claims');
  const [claims, setClaims]   = useState([]);
  const [refunds, setRefunds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState(null);
  const [form, setForm]         = useState({});

  const statusLabel = (value) => {
    const map = tab === 'claims' ? CLAIM_STATUS_I18N : REFUND_STATUS_I18N;
    return map[value] ? t(`${NS}.${map[value]}`) : value;
  };

  const reloadRows=()=>{revision.current++;setLoading(true);setLoadError(null);setClaims([]);setRefunds([]);setSelected(null);setReload(n=>n+1);};
  useEffect(()=>{
    const v=++revision.current;setLoading(true);setLoadError(null);setClaims([]);setRefunds([]);setSelected(null);
    const read=tab==='claims'?adminListClaims:adminListRefundCases;
    read({status:status||undefined}).then(r=>{
      if(!live.current||revision.current!==v)return;
      if(!Array.isArray(r?.data))throw Error('Unavailable records');
      if(tab==='claims')setClaims(r.data);else setRefunds(r.data);
    }).catch(err=>{if(live.current&&revision.current===v)setLoadError(err);}).finally(()=>{if(live.current&&revision.current===v)setLoading(false);});
    return()=>{revision.current++;};
  },[tab,status,reload]);

  const save = async () => {
    if(!selected||tab!=='claims'||loading||loadError||saveLock.current)return;
    const entered=String(form.approved_amount_usd??'').trim();
    const cents=entered?parseMajorUsd(entered):null;
    if(entered&&(cents===null||cents<0n||cents>999999999999n)){toast.error(t('logistics.admin.claimInvalidAmount'));return;}
    if(!Object.hasOwn(CLAIM_STATUS_I18N,form.status))return;
    saveLock.current=true;setBusy(true);
    try {
      const result=await adminUpdateClaim(selected.id,{status:form.status,approved_amount_usd:entered?entered:null,resolution_notes:form.resolution_notes});
      if(!live.current)return;
      if(!result?.data||String(result.data.id)!==String(selected.id)){toast.error(t('common.failedToUpdate'));reloadRows();return;}
      toast.success(t(`${NS}.toastClaimUpdated`));reloadRows();
    } catch {if(live.current)toast.error(t('common.failedToUpdate'));}
    finally{saveLock.current=false;if(live.current)setBusy(false);}
  };

  return (
    <div className="lx-page logistics-experience logistics-operator logistics-admin-experience lx-risk-admin">
      <div className="lx-page-header">
        <h1 className="lx-page-title">⚖️ {t(`${NS}.title`)}</h1>
        <p className="lx-page-sub">{t(`${NS}.subtitle`)}</p>
      </div>

      <div className="lx-filter-bar">
        <select className="lx-select" value={tab} aria-label={t(`${NS}.tabClaims`)} disabled={busy} onChange={e => { revision.current++;setLoading(true);setClaims([]);setRefunds([]);setSelected(null);setTab(e.target.value);setStatus(''); }}>
          <option value="claims">{t(`${NS}.tabClaims`)}</option>
          <option value="refunds">{t(`${NS}.tabRefunds`)}</option>
        </select>
        <select className="lx-select" value={status} aria-label={t(`${NS}.allStatuses`)} disabled={busy} onChange={e => {revision.current++;setLoading(true);setClaims([]);setRefunds([]);setSelected(null);setStatus(e.target.value);}}>
          <option value="">{t(`${NS}.allStatuses`)}</option>
          {(tab === 'claims' ? Object.keys(CLAIM_STATUS_I18N) : Object.keys(REFUND_STATUS_I18N)).map(s => <option key={s} value={s}>{statusLabel(s)}</option>)}
        </select>
      </div>

      {loading && <div className="lx-loading">{t(`${NS}.loading`)}</div>}
      {!loading && loadError && <AdminErrorState onRetry={reloadRows} />}

      {tab === 'claims' && !loading && !loadError && <div className="lx-table-wrap">
        <table className="lx-table" role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th scope="col" role="columnheader">{t(`${NS}.thReference`)}</th><th scope="col" role="columnheader">{t(`${NS}.thType`)}</th><th scope="col" role="columnheader">{t(`${NS}.thClaimant`)}</th>
              <th scope="col" role="columnheader">{t(`${NS}.thAmount`)}</th><th scope="col" role="columnheader">{t(`${NS}.thStatus`)}</th><th scope="col" role="columnheader">{t(`${NS}.thCreated`)}</th><th scope="col" role="columnheader"></th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {claims.map(c => (
              <tr key={c.id} role="row">
                <td role="cell" data-label={t(`${NS}.thReference`)}><code style={{ fontSize:'.78rem' }}>{c.reference}</code></td>
                <td role="cell" data-label={t(`${NS}.thType`)}>
                  <span style={{ background:'var(--color-surface-2)', borderRadius:'.375rem', padding:'.15rem .5rem', fontSize:'.72rem', fontWeight:700 }}>
                    {t(`${NS}.claimType.${c.claim_type}`, { defaultValue: c.claim_type?.replace(/_/g,' ') || '' })}
                  </span>
                </td>
                <td role="cell" data-label={t(`${NS}.thClaimant`)} style={{ fontSize:'.82rem' }}>{c.claimant_name || '—'}</td>
                <td role="cell" data-label={t(`${NS}.thAmount`)} style={{ fontWeight:700, color:'var(--color-primary)' }}>
                  {formatMajorUsd(c.claimed_amount_usd,i18n.language)}
                </td>
                <td role="cell" data-label={t(`${NS}.thStatus`)}>
                  <LogisticsStatusPill status={c.status} label={statusLabel(c.status)} />
                </td>
                <td role="cell" data-label={t(`${NS}.thCreated`)} style={{ fontSize:'.8rem' }}>{new Date(c.created_at).toLocaleDateString()}</td>
                <td role="cell" className="lx-risk-row-action">
                  <button className="lx-btn-secondary" style={{ fontSize:'.72rem', padding:'.25rem .65rem' }}
                    onClick={() => { setSelected(c); setForm({ status: c.status, approved_amount_usd: c.approved_amount_usd ?? '', resolution_notes: c.resolution_notes||'' }); }}>
                    {t(`${NS}.review`)}
                  </button>
                </td>
              </tr>
            ))}
            {claims.length === 0 && !loading && !loadError && (
              <tr role="row"><td colSpan={7} className="lx-table-empty-cell">{t(`${NS}.noClaims`)}</td></tr>
            )}
          </tbody>
        </table>
      </div>}

      {tab === 'refunds' && !loading && !loadError && (
        <div className="lx-table-wrap">
          <div className="lx-alert" role="note" style={{ marginBottom: '1rem' }}>
            {t('logistics.refunds.movedNotice')}{' '}
            <Link to="/admin/logistics/refunds">{t('logistics.refunds.openReviewPage')}</Link>
          </div>
          <table className="lx-table" role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">{t(`${NS}.thReference`)}</th><th scope="col" role="columnheader">{t(`${NS}.thReason`)}</th><th scope="col" role="columnheader">{t(`${NS}.thRequester`)}</th><th scope="col" role="columnheader">{t(`${NS}.thRequested`)}</th><th scope="col" role="columnheader">{t(`${NS}.thStatus`)}</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {refunds.map((r) => (
                <tr key={r.id} role="row">
                  <td role="cell" data-label={t(`${NS}.thReference`)}><code style={{ fontSize:'.78rem' }}>{r.reference}</code></td>
                  <td role="cell" data-label={t(`${NS}.thReason`)}>{r.refund_reason}</td>
                  <td role="cell" data-label={t(`${NS}.thRequester`)} style={{ fontSize:'.82rem' }}>{r.requester_name || '—'}</td>
                  <td role="cell" data-label={t(`${NS}.thRequested`)} style={{ fontWeight:700, color:'var(--color-primary)' }}>{formatMajorUsd(r.requested_amount_usd,i18n.language)}</td>
                  <td role="cell" data-label={t(`${NS}.thStatus`)}><LogisticsStatusPill status={r.status} label={statusLabel(r.status)} /></td>
                </tr>
              ))}
              {refunds.length === 0 && !loading && !loadError && (
                <tr role="row"><td colSpan={5} className="lx-table-empty-cell">{t(`${NS}.noRefunds`)}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'claims' && (
      <LogisticsModal
        open={!!selected}
        title={selected?.reference}
        onClose={() => {if(!saveLock.current)setSelected(null);}}
      >
        {selected && (
          <>
            <div style={{ fontSize:'.82rem', color:'var(--color-text-muted)', marginBottom:'1rem' }}>
              <>
                <strong>{t(`${NS}.modalClaimType`)}</strong> {t(`${NS}.claimType.${selected.claim_type}`, { defaultValue: selected.claim_type?.replace(/_/g,' ') || '' })}<br/>
                <strong>{t(`${NS}.modalDescription`)}</strong> {selected.description}
              </>
            </div>
            <div className="lx-form-group">
              <label className="lx-label">{t(`${NS}.updateStatus`)}</label>
              <select className="lx-select" value={form.status} onChange={e => setForm(f=>({...f,status:e.target.value}))}>
                {Object.keys(CLAIM_STATUS_I18N).map(s => <option key={s} value={s}>{statusLabel(s)}</option>)}
              </select>
            </div>
            <div className="lx-form-group">
              <label className="lx-label">{t(`${NS}.approvedAmount`)}</label>
              <input type="number" className="lx-input" min="0" step="0.01" value={form.approved_amount_usd??''}
                onChange={e => setForm(f=>({...f,approved_amount_usd:e.target.value}))} />
            </div>
            <div className="lx-form-group">
              <label className="lx-label">{t(`${NS}.resolutionNotes`)}</label>
              <textarea className="lx-textarea" value={form.resolution_notes||''}
                onChange={e => setForm(f=>({...f,resolution_notes:e.target.value}))} />
            </div>
            <div style={{ display:'flex', gap:'.75rem' }}>
              <button className="lx-btn-primary" disabled={busy} onClick={save}>{t(`${NS}.saveDecision`)}</button>
              <button className="lx-btn-secondary" disabled={busy} onClick={() => setSelected(null)}>{t(`${NS}.cancel`)}</button>
            </div>
          </>
        )}
      </LogisticsModal>
      )}
    </div>
  );
}
