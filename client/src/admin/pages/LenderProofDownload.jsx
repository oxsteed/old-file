import React,{useLayoutEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import api from '../../api/axios';
import {currentAuthEpoch,isCurrentAuthEpoch} from '../../api/authSessionEpoch';

export default function LenderProofDownload({id,allowed}){
 const {t}=useTranslation();
 const request=useRef(null),eligible=useRef(allowed),[busy,setBusy]=useState(false),[failed,setFailed]=useState(false);
 eligible.current=allowed;
 useLayoutEffect(()=>{setBusy(false);setFailed(false);return()=>{request.current?.abort();request.current=null;};},[id,allowed]);
 async function download(){
  if(!eligible.current||request.current)return;
  const controller=new AbortController(),epoch=currentAuthEpoch();
  request.current=controller;setBusy(true);setFailed(false);
  const current=()=>request.current===controller&&!controller.signal.aborted&&eligible.current&&isCurrentAuthEpoch(epoch);
  try{
   const {data}=await api.get(`/admin/lender/commitments/${encodeURIComponent(id)}/proof`,{responseType:'blob',signal:controller.signal});
   if(!current())return;
   const ext={'application/pdf':'pdf','image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[data?.type];
   if(!(data instanceof Blob)||!ext||!data.size||data.size>10*1024*1024)throw Error('invalid proof');
   const url=URL.createObjectURL(data);
   try{const a=document.createElement('a');a.href=url;a.download=`lender-proof.${ext}`;a.click();}
   finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
  }catch{if(current())setFailed(true);}
  finally{if(current()){request.current=null;setBusy(false);}}
 }
 return <><button type="button" disabled={!allowed||busy} onClick={download} data-track-private className="font-medium text-orange-800 underline dark:text-orange-300 min-h-11">{t('lender.admin.viewProof')}</button>{failed&&<p role="alert">{t('lender.common.loadFailed')}</p>}</>;
}
