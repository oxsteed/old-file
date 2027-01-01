import {useCallback,useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {Link} from 'react-router-dom';
import {getDeliveryAssignmentMessages,sendDeliveryAssignmentMessage,deliveryDate} from '../../api/delivery';
import {currentAuthEpoch,isCurrentAuthEpoch} from '../../api/authSessionEpoch';
import {createMessageRequestId} from '../../lib/messageRequestId';

const validPage=response=>response&&typeof response.enabled==='boolean'&&typeof response.available==='boolean'
  &&(!response.available||(/^[1-9]\d*$/.test(String(response.reservationId))&&Array.isArray(response.messages)&&response.messages.every(m=>typeof m.id==='string'&&typeof m.mine==='boolean'&&(m.erased===true||typeof m.content==='string'))));
const sort=rows=>[...new Map(rows.map(row=>[row.id,row])).values()].sort((a,b)=>String(a.createdAt).localeCompare(String(b.createdAt))||String(a.id).localeCompare(String(b.id)));

export default function DeliveryAssignmentChat({jobId,expectedReservationId=null}){
  const {t,i18n}=useTranslation();
  const [state,setState]=useState(null),[draft,setDraft]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(false),[sendError,setSendError]=useState(false),[uncertain,setUncertain]=useState(false);
  const alive=useRef(true),sequence=useRef(0),scope=useRef(null),pending=useRef(null),inFlight=useRef(false),loadLock=useRef(false),everEnabled=useRef(expectedReservationId!=null);
  const sectionRef=useRef(null),scrolled=useRef(false);
  const epoch=useRef(currentAuthEpoch()).current;
  const current=()=>alive.current&&isCurrentAuthEpoch(epoch);
  const clear=useCallback(()=>{scope.current=null;pending.current=null;setDraft('');setUncertain(false);setState(null);},[]);
  const load=useCallback(async (older=null)=>{
    if(!current()||loadLock.current||inFlight.current)return;
    loadLock.current=true;const seq=++sequence.current;
    const expected=expectedReservationId??scope.current;
    try{
      if(expectedReservationId!=null&&(!/^[1-9]\d{0,18}$/.test(String(expectedReservationId))||BigInt(expectedReservationId)>9223372036854775807n))throw Error();
      const page=await getDeliveryAssignmentMessages(jobId,older?{beforeId:older,expectedReservationId:expected}:expectedReservationId!=null?{expectedReservationId}:{});
      if(!current()||seq!==sequence.current)return;
      if(!validPage(page))throw Error();
      everEnabled.current ||= page.enabled;
      if(!page.available){clear();setState(page);setError(false);return;}
      const reservationId=String(page.reservationId);
      if(expectedReservationId!=null&&reservationId!==String(expectedReservationId)){clear();setError(true);return;}
      if(expected&&expected!==reservationId){clear();setSendError(true);}
      scope.current=reservationId;
      setState(previous=>{
        if(!previous?.available||String(previous.reservationId)!==reservationId)return page;
        if(older)return {...page,messages:sort([...page.messages,...previous.messages])};
        const hasOverlap=page.messages.some(m=>previous.messages.some(old=>old.id===m.id));
        if(!hasOverlap||page.messages.length<50)return page;
        return {...page,messages:sort([...previous.messages,...page.messages]),nextBeforeId:previous.nextBeforeId};
      });setError(false);
    }catch(error){
      if(!current()||seq!==sequence.current)return;
      if([401,403,404,409,410].includes(error?.response?.status))clear();
      else setState(previous=>previous?{enabled:previous.enabled,available:false}:null);
      if(everEnabled.current)setError(true);
    }finally{loadLock.current=false;}
  // The parent keys this component by authenticated actor+delivery, and
  // the captured auth epoch fences every late response.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[jobId,epoch,clear,expectedReservationId]);
  useEffect(()=>{
    alive.current=true;load();
    const timer=setInterval(()=>{if(document.visibilityState==='visible')load();},10000);
    const visible=()=>{if(document.visibilityState==='visible')load();};
    document.addEventListener('visibilitychange',visible);
    return()=>{alive.current=false;sequence.current++;clearInterval(timer);document.removeEventListener('visibilitychange',visible);};
  },[load]);
  useEffect(()=>{
    if(expectedReservationId!=null&&!scrolled.current&&sectionRef.current&&(state||error)){
      scrolled.current=true;sectionRef.current.scrollIntoView({block:'start'});
    }
  },[expectedReservationId,state,error]);
  async function send(event){
    event.preventDefault();
    if(!current()||inFlight.current||!state?.available||!draft.trim()||!scope.current)return;
    const reservationId=scope.current,content=draft.trim();
    const operation=pending.current||{reservationId,content,clientMessageId:createMessageRequestId()};
    if(operation.reservationId!==reservationId||operation.content!==content)return;
    pending.current=operation;inFlight.current=true;sequence.current++;setBusy(true);setSendError(false);
    try{
      const result=await sendDeliveryAssignmentMessage(jobId,{expectedReservationId:reservationId,content,clientMessageId:operation.clientMessageId});
      if(!current()||scope.current!==reservationId)return;
      if(String(result?.reservationId)!==reservationId||result?.message?.clientMessageId!==operation.clientMessageId||!result.message.id||result.message.mine!==true||typeof result.message.content!=='string')throw Error();
      setState(previous=>previous?.available&&String(previous.reservationId)===reservationId?{...previous,messages:sort([...previous.messages,result.message])}:previous);
      pending.current=null;setDraft('');setUncertain(false);
    }catch(error){
      if(!current())return;
      if([401,403,404,409,410].includes(error?.response?.status)){clear();setError(true);}
      else{setUncertain(true);setSendError(true);}
    }finally{
      inFlight.current=false;
      if(current()){setBusy(false);load();}
    }
  }
  if(!state?.enabled&&!everEnabled.current)return null;
  return <section id="delivery-assignment-chat" ref={sectionRef} className="delivery-panel" data-track-private aria-label={t('messages.title')}>
    <h2>{t('messages.title')}</h2>
    {expectedReservationId!=null&&(error||!state?.available)&&<p><Link to={`/delivery/jobs/${jobId}`} data-track-private>{t('delivery.operations.viewDelivery')}</Link></p>}
    {error?<p role="alert">{t('messages.loadFailed')} <button type="button" className="delivery-button delivery-button--secondary" onClick={()=>load()} data-track-private>{t('common.retry')}</button></p>:!state?.available?<p>{t('common.unavailable')}</p>:<>
      {state.nextBeforeId&&<button type="button" className="delivery-button delivery-button--secondary" onClick={()=>load(state.nextBeforeId)} data-track-private>{t('messages.loadOlderMessages')}</button>}
      {!state.messages.length&&<p>{t('messages.noMessages')}</p>}
      <ol className="delivery-timeline">{state.messages.map(message=><li key={message.id}><div>
        {message.mine&&<strong>{t('common.you')}</strong>} <time dateTime={message.createdAt}>{deliveryDate(message.createdAt,i18n.language)}</time>
        <p>{message.erased?t('common.unavailable'):message.content}</p>
      </div></li>)}</ol>
      {sendError&&<p role="alert">{uncertain?t('messages.sendFailedRetry'):t('messages.loadFailed')}</p>}
      <form onSubmit={send} data-track-private><label className="delivery-field">{t('messages.messageInput')}<textarea className="delivery-input" value={draft} maxLength={4000} required disabled={busy||uncertain} onChange={event=>setDraft(event.target.value)} /></label>
        <button type="submit" className="delivery-button delivery-button--secondary" disabled={busy||!draft.trim()} data-track-private>{t(busy?'messages.sending':uncertain?'common.retry':'messages.sendMessage')}</button>
      </form>
    </>}
  </section>;
}
