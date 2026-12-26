import React,{useCallback,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {adminListRestrictions} from '../../../api/logistics';
import {ROOT,ScopedAdmin,Header,ReadState,Table,Status,PageControls,ScopeCount,useCustomsQueues,useRows,REVIEW,statusLabel} from './FulfillmentAdminShared';
const RISK_LABEL_KEY={low:'riskLow',managed:'riskManaged',restricted:'riskRestricted',prohibited:'riskProhibited'};
export default function ComplianceReviewAdmin(){return <ScopedAdmin component={ComplianceReview}/>;}
function ComplianceReview({scope}){
 const {t}=useTranslation();const tx=k=>t('adminComplianceReview.'+k);
 const [status,setStatus]=useState(''),[page,setPage]=useState(0);
 const shipments=useCustomsQueues(scope,status,REVIEW,page);
 const loadRules=useCallback(()=>adminListRestrictions(),[]);
 const rules=useRows(scope,loadRules);
 return <div className={ROOT}>
   <Header title={tx('title')} subtitle={tx('subtitle')}/>
   <section className="lx-card lx-admin-section"><div className="lx-admin-section-head"><h2>{tx('customsShipments')}</h2><ScopeCount read={shipments}/></div>
     <div className="lx-admin-filter"><label htmlFor="compliance-review-status">{t('logistics.shipments.lifecycleLabel')}</label><select id="compliance-review-status" value={status} onChange={e=>{setStatus(e.target.value);setPage(0);}}><option value="">{t('adminCustoms.allStages')}</option>{REVIEW.map(s=><option key={s} value={s}>{statusLabel(t,s)}</option>)}</select></div>
     <ReadState read={shipments} empty={tx('noShipments')}><Table label={tx('customsShipments')} headers={['reference','status','route'].map(k=>tx('table.'+k))}>
      {(shipments.data?.rows||[]).map(s=><tr key={s.id}><td><strong>{s.reference}</strong></td><td><Status value={s.status}/></td><td>{s.origin_country||'—'} → {s.destination_country||'—'}</td></tr>)}
     </Table></ReadState>
     {status&&shipments.status==='ready'&&<PageControls page={page} total={shipments.data.total} setPage={setPage}/>}
   </section>
   <section className="lx-card lx-admin-section"><h2>{tx('countryRestrictions')}</h2><p className="lx-t-muted">{t('logisticsAdminFulfillment.rulesNotice')}</p><ReadState read={rules} empty={tx('noRules')}><Table label={tx('countryRestrictions')} headers={['category','country','approval','risk'].map(k=>tx('rulesTable.'+k))}>
     {(rules.data?.rows||[]).map(r=><tr key={r.id||r.category+'-'+r.country_code}><td>{r.category}</td><td>{r.country_code}</td><td>{r.is_purchasable===false?t('logisticsAdminFulfillment.purchaseBlocked'):r.requires_approval===true?tx('approvalRequired'):r.requires_approval===false?t('logisticsAdminFulfillment.noApprovalRule'):'—'}</td><td>{r.risk_tier?t('adminLogisticsRestrictions.'+RISK_LABEL_KEY[r.risk_tier],{defaultValue:r.risk_tier}):'—'}</td></tr>)}
   </Table></ReadState></section>
 </div>;
}
