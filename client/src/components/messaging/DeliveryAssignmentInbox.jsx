import {useCallback,useEffect,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {useTranslation} from 'react-i18next';
import api from '../../api/axios';
import {currentAuthEpoch,isCurrentAuthEpoch} from '../../api/authSessionEpoch';
import './DeliveryAssignmentInbox.css';
import titles from './deliveryAssignmentInboxText';

const ACTIVE=new Set(['assigned','picked_up','in_transit','failed']);
const id=v=>typeof v==='string'&&/^[1-9]\d{0,18}$/.test(v)&&BigInt(v)<=9223372036854775807n;
const empty={assignments:[],hasMore:false,loading:false,error:false};
function valid(result,side){
 return result&&typeof result.enabled==='boolean'&&typeof result.hasMore==='boolean'&&Array.isArray(result.assignments)&&result.assignments.length<=50&&
   (!result.enabled?result.assignments.length===0&&!result.hasMore:result.assignments.every(row=>
    id(row.jobId)&&id(row.reservationId)&&typeof row.reference==='string'&&row.reference.length>0&&row.reference.length<=40&&
    ACTIVE.has(row.status)&&['customer','driver'].includes(row.role)&&(side==='all'||side===row.role)));
}

// Scoped metadata only, isolated from generic inbox conversation data,
// draft storage, unread, search history, pin, archive and socket previews.
export function useDeliveryAssignmentInbox({enabled,userId,side,socket}) {
 const authEpoch=currentAuthEpoch();
 const key=enabled&&userId?JSON.stringify([userId,authEpoch,side]):null;
 const [state,setState]=useState(null);
 const flight=useRef(null),scope=useRef(null);
 const refresh=useCallback((clear=false)=>{
  if(!key||scope.current!==key)return;
  if(!isCurrentAuthEpoch(authEpoch)){flight.current?.abort();flight.current=null;setState(null);return;}
  if(document.visibilityState!=='visible')return;
  if(clear){
   flight.current?.abort();flight.current=null;
   setState({key,...empty,loading:true});
  }
  if(flight.current)return;
  const request=new AbortController();flight.current=request;
  api.get('/delivery/assignment-chats',{params:{side},signal:request.signal,_authEpoch:authEpoch}).then(response=>{
   if(flight.current!==request||request.signal.aborted||scope.current!==key||!isCurrentAuthEpoch(authEpoch))return;
   if(!valid(response.data,side))throw Error('Invalid assignment list');
   setState({key,...empty,assignments:response.data.assignments,hasMore:response.data.hasMore});
  }).catch(()=>{
   if(flight.current===request&&!request.signal.aborted&&scope.current===key&&isCurrentAuthEpoch(authEpoch))setState({key,...empty,error:true});
  }).finally(()=>{if(flight.current===request)flight.current=null;});
 },[key,side,authEpoch]);
 useEffect(()=>{
  scope.current=key;
  if(!key){setState(null);return;}
  setState({key,...empty,loading:true});refresh();
  const timer=setInterval(()=>refresh(),10000);
  const visibility=()=>{
   if(document.visibilityState==='visible')refresh(true);
   else{flight.current?.abort();flight.current=null;setState({key,...empty,loading:true});}
  };
  const changed=()=>refresh(true);
  document.addEventListener('visibilitychange',visibility);
  window.addEventListener('focus',changed);
  socket?.on?.('delivery:updated',changed);
  return()=>{
   scope.current=null;flight.current?.abort();flight.current=null;clearInterval(timer);
   document.removeEventListener('visibilitychange',visibility);window.removeEventListener('focus',changed);
   socket?.off?.('delivery:updated',changed);
  };
 },[key,refresh,socket]);
 const scoped=key&&state?.key===key&&isCurrentAuthEpoch(authEpoch)?state:key?{...empty,loading:true}:empty;
 return {...scoped,retry:()=>refresh(true)};
}

export function DeliveryAssignmentInbox({assignments,hasMore,loading,error,retry}) {
 const {t,i18n}=useTranslation();
 const title=titles[(i18n.resolvedLanguage||i18n.language||'en').split('-')[0]]||titles.en;
 if(!assignments.length&&!hasMore&&!loading&&!error)return null;
 return <section className="delivery-assignment-inbox" aria-label={title} data-track-private>
  <h2>{title}</h2>
  {loading?<p role="status">{t('common.loading')}</p>:error?<div role="alert"><p>{t('messages.loadFailed')}</p><button type="button" onClick={retry} data-track-private>{t('common.retry')}</button></div>:<>
    <ul>{assignments.map(row=><li key={row.reservationId}>
      <Link to={`/delivery/jobs/${row.jobId}?chatAssignment=${row.reservationId}#delivery-assignment-chat`} data-track-private>
        <span className="delivery-assignment-inbox__reference"><bdi>{row.reference}</bdi></span>
        <span className="delivery-assignment-inbox__status">{t('delivery.helper.status.'+row.status)} · {t(row.role==='driver'?'delivery.routePreview.driver':'delivery.tracking.ops.header.customer')}</span>
      </Link>
    </li>)}</ul>
    {hasMore&&<Link to="/delivery" data-track-private>{t('delivery.myDeliveries.active')}</Link>}
  </>}
 </section>;
}
