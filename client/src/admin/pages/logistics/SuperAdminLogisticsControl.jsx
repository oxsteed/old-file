import React from 'react';
import {Link} from 'react-router-dom';
import {useTranslation} from 'react-i18next';
import axios from '../../../api/axios';
import { Header,Metric,RecordTable,ReadState,ScopedAdminPage,Status,countRows,expectRecords,formatCount,formatPercent,formatUSD,rootClass,usePolicyRead } from './LogisticsAdminRecords';
export default function SuperAdminLogisticsControl(){return <ScopedAdminPage component={ControlBody}/>;}
function ControlBody(){
 const {t,i18n}=useTranslation(),lang=i18n.language,tx=k=>t(`adminLogisticsControl.${k}`);
 const markup=usePolicyRead(async signal=>expectRecords((await axios.get('/admin/logistics/markup-rules',{signal})).data.data));
 const fees=usePolicyRead(async signal=>expectRecords((await axios.get('/admin/logistics/fee-rules',{signal})).data.data));
 const restrictions=usePolicyRead(async signal=>expectRecords((await axios.get('/admin/logistics/restrictions',{signal})).data.data));
 const stats=usePolicyRead(async signal=>{const s=(await axios.get('/admin/logistics/stats',{signal})).data.data;if(!s||typeof s!=='object')throw new Error('Statistics unavailable');return s;});
 const count=read=>read.current?formatCount(read.value.length,lang):'—';
 const active=r=><Status value={r.is_active} yes={t('common.yes')} no={t('common.no')}/>;
 const preview=(rows,n)=>rows.length>n?t('logistics.operatorOverview.previewCount',{shown:n,total:rows.length}):null;
 return <div className={rootClass}>
  <Header title={tx('title')} subtitle={tx('subtitle')}/>
  <div className="lx-kpi-grid"><Metric label={tx('stats.markupRules')} value={count(markup)}/><Metric label={tx('stats.feeRules')} value={count(fees)}/><Metric label={tx('stats.countryRestrictions')} value={count(restrictions)}/><Metric label={t('logistics.admin.metrics.purchaseOrders')} value={stats.current?formatCount(countRows(stats.value.purchaseOrders),lang):'—'}/></div>
  <ReadState read={stats}/>
  <section className="lx-card lx-policy-section"><div className="lx-policy-table-heading"><h2>{tx('markupTitle')}</h2><Link to="/admin/logistics/pricing" className="lx-btn-secondary">{t('adminPricing.title')}</Link></div><ReadState read={markup}/>
   {markup.current&&<><RecordTable columns={[tx('markupTable.scope'),tx('markupTable.category'),tx('markupTable.markupPct'),tx('markupTable.priority'),t('adminPricing.thActive')]} rows={markup.value.slice(0,12)} empty={tx('noMarkupRules')} render={r=>[r.scope,r.category||'—',formatPercent(r.markup_pct,lang),r.priority??'—',active(r)]}/>{preview(markup.value,12)&&<small className="lx-policy-sub">{preview(markup.value,12)}</small>}</>}
  </section>
  <section className="lx-card lx-policy-section"><div className="lx-policy-table-heading"><h2>{t('adminPricing.tabFees')}</h2><Link to="/admin/logistics/pricing" className="lx-btn-secondary">{t('logistics.operatorOverview.viewAll')}</Link></div><ReadState read={fees}/>
   {fees.current&&<><RecordTable columns={[t('adminPricing.thFeeType'),tx('feesTable.scope'),t('adminPricing.thPctOfProduct'),t('adminPricing.fixedUsd'),tx('feesTable.active')]} rows={fees.value.slice(0,12)} empty={t('adminPricing.emptyFees')} render={f=>[f.fee_type?.replace(/_/g,' '),f.scope,formatPercent(f.pct_of_product,lang),formatUSD(f.amount_cents,lang,true),active(f)]}/>{preview(fees.value,12)&&<small className="lx-policy-sub">{preview(fees.value,12)}</small>}</>}
  </section>
  <section className="lx-card lx-policy-section"><div className="lx-policy-table-heading"><h2>{t('adminLogisticsRestrictions.title')}</h2><Link to="/admin/logistics/restrictions" className="lx-btn-secondary">{t('logistics.operatorOverview.viewAll')}</Link></div><ReadState read={restrictions}/>
   {restrictions.current&&<><RecordTable columns={[t('adminLogisticsRestrictions.category'),t('adminLogisticsRestrictions.thCountry'),t('adminLogisticsRestrictions.visible'),t('adminLogisticsRestrictions.purchasable'),t('adminLogisticsRestrictions.approvalRequired')]} rows={restrictions.value.slice(0,12)} empty={t('adminLogisticsRestrictions.noCountryRules')} rowKey={r=>r.id??`${r.category}:${r.country_code}`} render={r=>[r.category,r.country_code,<Status value={r.is_visible} yes={t('common.yes')} no={t('common.no')}/>,<Status value={r.is_purchasable} yes={t('common.yes')} no={t('common.no')}/>,r.requires_approval===true?t('common.yes'):r.requires_approval===false?t('common.no'):'—']}/>{preview(restrictions.value,12)&&<small className="lx-policy-sub">{preview(restrictions.value,12)}</small>}</>}
  </section>
 </div>;
}
