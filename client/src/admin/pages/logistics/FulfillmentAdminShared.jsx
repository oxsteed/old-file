import React,{useCallback,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {useAuth} from '../../../context/AuthContext';
import {actualCount,actualDate,actualNumber,actualRecord,actualRows,useFulfillmentRead,viewerScope} from '../../../components/logistics/fulfillmentReads';
import SectionLoadError from '../../../components/SectionLoadError';
import LogisticsStatusPill from '../../../components/logistics/LogisticsStatusPill';
import axios from '../../../api/axios';
import {getShipment,adminListShipments} from '../../../api/logistics';
import '../../../styles/logistics/LogisticsHomePage.css';
import '../../../styles/logistics/LogisticsWorkspaces.css';
import '../../../styles/logistics/LogisticsAdminExperience.css';
import '../../../styles/logistics/FulfillmentAdminPages.css';

export const ROOT='lx-page logistics-experience logistics-operator logistics-admin-experience lx-admin-fulfillment';
export const SHIPMENT_STATUSES=['planned','booked','origin_received','consolidating','departed_origin','transshipment','arrived_destination','customs_hold','customs_cleared','delivered_to_warehouse','receiving','allocation_ready','distributed','completed','exception'];
export const CUSTOMS=['arrived_destination','customs_hold','customs_cleared'];
export const REVIEW=[...CUSTOMS,'exception'];
export const PAGE=50;

export function ScopedAdmin({component:Component}) {
 const {user}=useAuth();
 const scope=JSON.stringify([viewerScope(user),user?.internal_access_route??null]);
 return <Component key={scope} scope={scope} user={user}/>;
}
export function operationsWrite(user){
 return ['admin','super_admin'].includes(user?.role) || (user?.role==='employee'&&user?.internal_access_route==='operations'&&['sourcing_operator','logistics_coordinator','warehouse_operator'].includes(user?.logistics_role));
}
export function useWarehouseCapability(scope){
 const load=useCallback(async()=>{
   const res=await axios.get('/logistics/capabilities');
   if(typeof res.data?.data?.warehouse?.manage!=='boolean')throw Error('Unknown warehouse capability');
   return res.data.data.warehouse.manage;
 },[]);
 return useFulfillmentRead(scope,load);
}
export function useRows(scope,loader,key='data'){
 const query=useCallback(async()=>{
   const res=await loader();
   return {rows:actualRows(res,key),total:actualCount(res.total)};
 },[loader,key]);
 return useFulfillmentRead(scope,query);
}
export function useShipments(scope,status,page=0){
 const load=useCallback(async()=>{
   const res=await adminListShipments({status:status||undefined,limit:PAGE,offset:page*PAGE});
   const rows=actualRows(res,'shipments');
   if(status&&rows.some(r=>r.status!==status))throw Error('Shipment filter mismatch');
   return {rows,total:actualCount(res.total)};
 },[status,page]);
 return useFulfillmentRead(JSON.stringify([scope,status,page]),load);
}
export function useCustomsQueues(scope,status,states,page=0){
 const load=useCallback(async()=>{
   const selected=status?[status]:states;
   const results=await Promise.all(selected.map(async stage=>{
     const r=await adminListShipments({status:stage,limit:PAGE,offset:status?page*PAGE:0});
     const rows=actualRows(r,'shipments');
     if(rows.some(row=>row.status!==stage))throw Error('Shipment queue scope mismatch');
     return {rows,total:actualCount(r.total)};
   }));
   return {rows:results.flatMap(r=>r.rows),total:results.every(r=>r.total!=null)?results.reduce((n,r)=>n+r.total,0):null};
 },[status,states,page]);
 return useFulfillmentRead(JSON.stringify([scope,status,page]),load);
}
export async function exactShipmentCount(status){
 const res=await adminListShipments({limit:1,status});
 actualRows(res,'shipments');
 const total=actualCount(res.total);
 if(total==null)throw Error('Unknown shipment total');
 return total;
}
export function useShipmentRecord(scope,id){
 const query=useCallback(async()=>{
   const r=await getShipment(id);return {record:actualRecord(r,id),actions:Array.isArray(r.availableActions?.actions)?r.availableActions.actions:null};
 },[id]);
 return useFulfillmentRead(JSON.stringify([scope,id]),query,id!=null);
}
export function useWrite(){
 const lock=useRef(false),[busy,setBusy]=useState(false);
 const [error,setError]=useState(false);
 const run=async(work)=>{
   if(lock.current)return false;
   lock.current=true;setBusy(true);setError(false);
   try{await work();return true;}catch(err){setError(true);throw err;}
   finally{lock.current=false;setBusy(false);}
 };
 return {busy,error,setError,run};
}
export function ReadState({read,empty,children}){
 const {t}=useTranslation();
 if(read.status==='loading')return <div className="lx-loading" role="status">{t('common.loading')}</div>;
 if(read.status!=='ready')return <SectionLoadError onRetry={read.refresh}/>;
 if(read.data?.rows?.length===0&&empty)return <p className="lx-empty">{empty}</p>;
 return children;
}
export function Metrics({items}){
 return <div className="lx-kpi-grid">{items.map(([label,val])=><div key={label} className="lx-card"><p className="lx-kpi-label">{label}</p><strong className="lx-kpi-value">{val??'—'}</strong></div>)}</div>;
}
function hasButton(nodes){
 return React.Children.toArray(nodes).some(node=>React.isValidElement(node)&&(node.type==='button'||hasButton(node.props.children)));
}
export function Table({label,headers,children}){
 const rows=React.Children.map(children,row=>{
   if(!React.isValidElement(row)||row.type!=='tr')return row;
   return React.cloneElement(row,{role:'row'},React.Children.map(row.props.children,(cell,index)=>React.isValidElement(cell)?React.cloneElement(cell,{role:'cell','data-label':headers[index],'data-actions':hasButton(cell.props.children)||undefined}):cell));
 });
 return <div className="lx-table-wrap lx-admin-scroll" tabIndex={0} role="region" aria-label={label}><table className="lx-table" role="table"><thead role="rowgroup"><tr role="row">{headers.map((h,i)=><th scope="col" role="columnheader" key={i}>{h}</th>)}</tr></thead><tbody role="rowgroup">{rows}</tbody></table></div>;
}

export function Header({title,subtitle,actions}){
 return <header className="lx-page-header"><div><h1 className="lx-page-title">{title}</h1><p className="lx-page-sub">{subtitle}</p></div>{actions}</header>;
}
export function PageControls({page,total,setPage,size=PAGE}){
 const {t}=useTranslation();
 if(page===0&&(total==null||total<=size))return null;
 return <div className="lx-admin-pager"><button type="button" className="lx-btn-secondary" disabled={page<=0} onClick={()=>setPage(p=>p-1)} data-track-private>{t('logisticsAdminFulfillment.previousPage')}</button><button type="button" className="lx-btn-secondary" disabled={total==null||(page+1)*size>=total} onClick={()=>setPage(p=>p+1)} data-track-private>{t('logisticsAdminFulfillment.nextPage')}</button></div>;
}
export function ScopeCount({read}){
 const {t}=useTranslation();
 if(read.status!=='ready')return null;
 const {rows,total}=read.data;
 return <p className="lx-t-muted">{total==null?t('logisticsAdminFulfillment.loaded',{count:rows.length}):t('logisticsAdminFulfillment.showing',{shown:rows.length,total})}</p>;
}
export function Status({value}){
 const {t}=useTranslation();
 return <LogisticsStatusPill status={value} label={value?t('logistics.status.'+value,{defaultValue:t('logisticsFulfillment.status.'+value,{defaultValue:value.replace(/_/g,' ')})}):t('logistics.admin.unknownStatus')}/>;
}
export const statusLabel=(t,value)=>value?t('logistics.status.'+value,{defaultValue:t('logisticsFulfillment.status.'+value,{defaultValue:value.replace(/_/g,' ')})}):'—';
export const freightLabel=(t,value)=>value?t('logisticsFulfillment.freight.'+value,{defaultValue:value.replace(/_/g,' ')}):'—';
export const date=actualDate,number=actualNumber,count=actualCount;
export const intQty=v=>/^\d+$/.test(String(v))&&Number.isSafeInteger(Number(v))&&Number(v)>=0&&Number(v)<=2147483647;
export const adminReadOnly=(t)=> <p className="lx-admin-notice" role="status">{t('logisticsAdminFulfillment.readOnly')}</p>;
export function Notice({kind='error',children}){return <p className={'lx-admin-notice lx-admin-notice--'+kind} role={kind==='error'?'alert':'status'}>{children}</p>}
