import React,{useLayoutEffect,useRef,useState} from 'react';
import api from '../../api/axios';
import {currentAuthEpoch,isCurrentAuthEpoch} from '../../api/authSessionEpoch';

export default function SopSignatureDownload({restaurantId,ack,isManager,t}){
 const scope=JSON.stringify([String(restaurantId),String(ack.id),Boolean(isManager)]);
 const request=useRef(null),currentScope=useRef(scope),[busy,setBusy]=useState(false),[failed,setFailed]=useState(false);
 currentScope.current=scope;
 const eligible=ack.signature_authenticated===true&&String(ack.restaurant_id)===String(restaurantId)&&(isManager||ack.is_mine===true);
 useLayoutEffect(()=>{setBusy(false);setFailed(false);return()=>{request.current?.abort();request.current=null;};},[scope,eligible]);
 async function download(){
  if(!eligible||request.current)return;
  const controller=new AbortController(),epoch=currentAuthEpoch();
  request.current=controller;setBusy(true);setFailed(false);
  const current=()=>request.current===controller&&!controller.signal.aborted&&scope===currentScope.current&&isCurrentAuthEpoch(epoch);
  try{
   const {data}=await api.get(`/restaurants/${encodeURIComponent(restaurantId)}/sop-acknowledgements/${encodeURIComponent(ack.id)}/signature`,{responseType:'blob',signal:controller.signal,timeout:120000});
   if(!current())return;
   if(!(data instanceof Blob)||data.type!=='image/png'||data.size<8||data.size>2*1024*1024)throw Error('invalid signature');
   const url=URL.createObjectURL(data);
   try{const a=document.createElement('a');a.href=url;a.download='sop-signature.png';a.click();}
   finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
  }catch{if(current())setFailed(true);}
  finally{if(request.current===controller){request.current=null;setBusy(false);}}
 }
 // Explicit strict capability never falls back to a bearer link.
 if(!Object.prototype.hasOwnProperty.call(ack,'signature_authenticated'))
  return ack.signature_url?<a href={ack.signature_url} target="_blank" rel="noreferrer" data-track="ui.2265f208ce.44">{t('restaurants.ops.shared.signedVersion')}</a>:null;
 return eligible?<><button type="button" className="fd-btn" disabled={busy} onClick={download} data-track-private>{t('restaurants.ops.shared.signedVersion')}</button>{failed&&<p role="alert">{t('common.failedToLoad')}</p>}</>:null;
}
