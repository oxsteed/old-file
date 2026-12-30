import React,{lazy,Suspense,useCallback,useState} from 'react';
import {useTranslation} from 'react-i18next';
import axios from '../../../api/axios';
import {adminListWarehouses,adminListAllocations} from '../../../api/logistics';
import {actualCount,actualRows,useFulfillmentRead} from '../../../components/logistics/fulfillmentReads';
import SectionLoadError from '../../../components/SectionLoadError';
import {ROOT,ScopedAdmin,Header,ReadState,Metrics,Table,PageControls,useRows,useWarehouseCapability,Notice,number} from './FulfillmentAdminShared';
import PageLoadingState from '../../../components/PageLoadingState';
import RouteErrorBoundary from '../../../components/RouteErrorBoundary';
// The existing exact capability decision remains authoritative. A read-only
// dashboard does not need the scanner/label/custody module or its barcode
// library. Start this chunk only inside the already-authorized branch.
const WarehouseCustody=lazy(()=>import('./WarehouseCustody'));
const SIZE=10;
export default function WarehouseOpsDashboard(){return <ScopedAdmin component={WarehouseOps}/>;}
function WarehouseOps({scope,user}){
 const {t,i18n}=useTranslation();const tx=k=>t('adminWarehouseOps.'+k);
 const [page,setPage]=useState(0);
 const loadWarehouses=useCallback(()=>adminListWarehouses(),[]);
 const warehouses=useRows(scope,loadWarehouses);
 const loadCounts=useCallback(async()=>{
   const r=await axios.get('/logistics/dashboard/warehouse-counts');
   if(!r.data?.counts||typeof r.data.counts!=='object')throw Error('Unknown warehouse totals');
   return r.data.counts;
 },[]);
 const counts=useFulfillmentRead(scope,loadCounts);
 const caps=useWarehouseCapability(scope);
 const rows=warehouses.data?.rows||[];
 const visible=rows.slice(page*SIZE,(page+1)*SIZE);
 return <div className={ROOT}>
   <Header title={tx('title')} subtitle={tx('subtitle')}/>
   <ReadState read={counts}><Metrics items={[
     [tx('stats.warehouses'),actualCount(counts.data?.totalWarehouses)],
     [tx('stats.openReceipts'),actualCount(counts.data?.openReceipts)],
     [tx('stats.allocations'),actualCount(counts.data?.totalAllocations)],
     [tx('stats.deliveries'),actualCount(counts.data?.totalDeliveries)],
   ]}/></ReadState>
   <ReadState read={caps}>{caps.data===false&&<Notice kind="info">{t('logisticsAdminFulfillment.readOnly')}</Notice>}</ReadState>
   {caps.status==='ready'&&caps.data===true&&
     <RouteErrorBoundary><Suspense fallback={<PageLoadingState/>}><WarehouseCustody scope={scope} viewerId={user?.id}/></Suspense></RouteErrorBoundary>}
   <section className="lx-card lx-admin-section"><h2>{tx('stats.warehouses')}</h2>
    <ReadState read={warehouses} empty={tx('noWarehouses')}><Table label={tx('title')} headers={[tx('table.warehouse'),tx('table.country'),t('logisticsAdminFulfillment.receiptsNotClosed'),tx('table.pendingAllocations')]}>
      {visible.map(w=><WarehouseLine key={w.id} warehouse={w} scope={scope} locale={i18n.language} canRead={caps.status==='ready'&&caps.data===true}/>)}
    </Table></ReadState>
    {warehouses.status==='ready'&&<PageControls total={rows.length} page={page} setPage={setPage} size={SIZE}/>}
   </section>
 </div>;
}
function WarehouseLine({warehouse:w,scope,locale,canRead}){
 const {t}=useTranslation();
 const loader=useCallback(async()=>{
   const r=await adminListAllocations({warehouse_id:w.id,status:'pending'});
   actualRows(r,'data');const total=actualCount(r.total);if(total===null)throw Error('Unknown allocation count');return total;
 },[w.id]);
 const read=useFulfillmentRead(JSON.stringify([scope,w.id]),loader,canRead);
 return <tr role="row"><td role="cell" data-label={t('adminWarehouseOps.table.warehouse')}><strong>{w.name}</strong></td><td role="cell" data-label={t('adminWarehouseOps.table.country')}>{w.country||'—'}</td><td role="cell" data-label={t('logisticsAdminFulfillment.receiptsNotClosed')}>{number(w.active_receipts,locale)}</td><td role="cell" data-label={t('adminWarehouseOps.table.pendingAllocations')}>{!canRead?'—':read.status==='loading'?t('common.loading'):read.status==='ready'?number(read.data,locale):<SectionLoadError compact onRetry={read.refresh}/>}</td></tr>;
}
