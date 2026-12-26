import React,{useCallback,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {useFulfillmentRead} from '../../../components/logistics/fulfillmentReads';
import {ROOT,ScopedAdmin,Header,Metrics,ReadState,Table,Status,PageControls,ScopeCount,useShipments,exactShipmentCount,CUSTOMS,freightLabel,date} from './FulfillmentAdminShared';
export default function ShipmentOpsAdmin(){return <ScopedAdmin component={ShipmentOps}/>;}
function ShipmentOps({scope}){
 const {t,i18n}=useTranslation();const tx=k=>t('logistics.admin.shipmentOps.'+k);
 const [page,setPage]=useState(0);
 const shipments=useShipments(scope,'',page);
 const countsQuery=useCallback(async()=>{
   const [total,complete,...rest]=await Promise.all([exactShipmentCount(undefined),exactShipmentCount('completed'),...CUSTOMS.map(exactShipmentCount),exactShipmentCount('exception')]);
   if(complete>total)throw Error('Inconsistent shipment counts');
   return {active:total-complete,customs:rest.slice(0,3).reduce((a,b)=>a+b,0),exceptions:rest[3]};
 },[]);
 const counts=useFulfillmentRead(scope,countsQuery);
 return <div className={ROOT}>
   <Header title={tx('title')} subtitle={tx('subtitle')}/>
   <ReadState read={counts}><Metrics items={[[tx('activeShipments'),counts.data?.active],[tx('customsQueue'),counts.data?.customs],[tx('exceptions'),counts.data?.exceptions]]}/></ReadState>
   <section className="lx-card lx-admin-section"><div className="lx-admin-section-head"><h2>{t('logistics.shipments.title')}</h2><ScopeCount read={shipments}/></div>
     <ReadState read={shipments} empty={tx('empty')}><Table label={t('logistics.shipments.title')} headers={['reference','route','freight','status','eta'].map(tx)}>
       {(shipments.data?.rows||[]).map(s=><tr key={s.id}><td><strong dir="auto">{s.reference}</strong></td><td>{s.origin_country||'—'} → {s.destination_country||'—'}</td><td>{freightLabel(t,s.freight_option)}</td><td><Status value={s.status}/></td><td>{date(s.eta,i18n.language)}</td></tr>)}
     </Table></ReadState>
     {shipments.status==='ready'&&<PageControls page={page} total={shipments.data.total} setPage={setPage}/>}
   </section>
 </div>;
}
