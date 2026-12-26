import React from 'react';
import { Link } from 'react-router-dom';
import {useTranslation} from 'react-i18next';
import axios from '../../../api/axios';
import {useHasGrant} from '../../lib/GrantGuard';
import LogisticsStatusPill from '../../../components/logistics/LogisticsStatusPill';
import { Header,Metric,RecordTable,ReadState,ScopedAdminPage,countRows,formatCount,formatUSD,rootClass,usePolicyRead } from './LogisticsAdminRecords';
const ADMIN_LINKS = [
  { labelKey:'sourcingOps', path:'/admin/logistics/sourcing-ops', icon:'🔍' },
  { labelKey:'organizerApprovals', path:'/admin/logistics/organizer-approvals', icon:'🧭' },
  { labelKey:'lanes', path:'/admin/logistics/lanes', icon:'🛣' },
  { labelKey:'suppliers', path:'/admin/logistics/suppliers', icon:'🏭' },
  { labelKey:'quotes', path:'/admin/logistics/quotes', icon:'💬' },
  { labelKey:'campaigns', path:'/admin/logistics/campaigns', icon:'🤝' },
  { labelKey:'purchaseOrders', path:'/admin/logistics/purchase-orders', icon:'📦' },
  { labelKey:'shipmentOps', path:'/admin/logistics/shipment-ops', icon:'🚦' },
  { labelKey:'shipments', path:'/admin/logistics/shipments', icon:'🚢' },
  { labelKey:'complianceReview', path:'/admin/logistics/compliance-review', icon:'🧪' },
  { labelKey:'customs', path:'/admin/logistics/customs', icon:'📋' },
  { labelKey:'warehouseOps', path:'/admin/logistics/warehouse-ops', icon:'🏬' },
  { labelKey:'warehouses', path:'/admin/logistics/warehouses', icon:'🏗' },
  { labelKey:'allocations', path:'/admin/logistics/allocations', icon:'📊' },
  { labelKey:'pricing', path:'/admin/logistics/pricing', icon:'💰' },
  { labelKey:'restrictions', path:'/admin/logistics/restrictions', icon:'⛔' },
  { labelKey:'disputes', path:'/admin/logistics/disputes', icon:'⚖' },
  { labelKey:'refunds', path:'/admin/logistics/refunds', icon:'↩' },
  { labelKey:'superControl', path:'/admin/logistics/control', icon:'👑' },
];


function StatBar({label,rows,t,lang}){
 return <section className="lx-card lx-policy-section"><div className="lx-policy-table-heading"><h2>{label}</h2><strong className="lx-kpi-value">{formatCount(countRows(rows),lang)}</strong></div>
  {!Array.isArray(rows)?<div className="lx-policy-sub">{t('logistics.workspace.dataError.title')}</div>:rows.length?rows.map(r=><div className="lx-policy-status-row" key={r.status}>
   <LogisticsStatusPill status={r.status} label={t(`logistics.status.${r.status}`,{defaultValue:r.status?.replace(/_/g,' ')||t('logistics.admin.unknownStatus')})}/><div><strong>{formatCount(r.count,lang)}</strong>{r.total_value!=null&&<small className="lx-policy-sub">{formatUSD(r.total_value,lang)}</small>}</div>
  </div>):<p className="lx-policy-sub">{t('logistics.marketplace.loadedRecords')}: 0</p>}
 </section>;
}
export default function LogisticsAdminDashboard(){return <ScopedAdminPage component={DashboardBody}/>;}
function DashboardBody({user}){
 const {t,i18n}=useTranslation(),lang=i18n.language;
 const refundGrant=useHasGrant('issue_refunds');
 const read=usePolicyRead(async signal=>{
  const stats=(await axios.get('/admin/logistics/stats',{signal})).data.data;
  if(!stats||typeof stats!=='object')throw new Error('Statistics unavailable');return stats;
 });
 const stats=read.value;
 const links=ADMIN_LINKS.filter(l=>(l.labelKey!=='superControl'||user?.role==='super_admin')&&(l.labelKey!=='refunds'||user?.role==='super_admin'||(!refundGrant.loading&&refundGrant.allowed)));
 const metrics=[['purchaseOrders','purchaseOrders'],['shipments','shipments'],['pooledOrders','pooledCampaigns'],['sourcingRequests','sourcingRequests'],['claims','claims']];
 return <div className={rootClass}>
  <Header title={t('logistics.admin.title')} subtitle={t('logistics.admin.subtitle')}/>
  <ReadState read={read}/>
  {read.current&&<><div className="lx-kpi-grid">{metrics.map(([key,label])=><Metric key={key} label={t(`logistics.admin.metrics.${label}`)} value={formatCount(countRows(stats[key]),lang)}/>)}</div>
   <div className="lx-policy-status-grid">{metrics.map(([key,label])=><StatBar key={key} label={t(`logistics.admin.metrics.${label}`)} rows={stats[key]} t={t} lang={lang}/>)}</div></>}
  <section className="lx-card lx-policy-section"><h2>{t('logistics.admin.title')}</h2><div className="lx-nav-grid">{links.map(l=><Link key={l.path} to={l.path} className="lx-nav-tile"><span className="lx-nav-icon" aria-hidden="true">{l.icon}</span><span className="lx-nav-label">{t(`logistics.admin.links.${l.labelKey}`)}</span></Link>)}</div></section>
  {read.current&&<section className="lx-card lx-policy-section"><h2>{t('logistics.admin.warehouseTable.title')}</h2>{Array.isArray(stats.warehouses)?<RecordTable columns={[t('logistics.admin.warehouseTable.warehouse'),t('logistics.admin.warehouseTable.totalReceipts'),t('logistics.admin.warehouseTable.totalUnits')]} rows={stats.warehouses} rowKey={w=>w.name} empty={t('logistics.marketplace.loadedRecords')+': 0'} render={w=>[<strong>{w.name}</strong>,formatCount(w.receipts,lang),formatCount(w.total_units,lang)]}/>:<p className="lx-policy-sub">{t('logistics.workspace.dataError.title')}</p>}</section>}
 </div>;
}
