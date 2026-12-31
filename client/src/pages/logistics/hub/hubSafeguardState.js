import {useEffect,useRef,useState} from 'react';
import api from '../../../api/axios';

// The enclosing owner/operator/actor keyed workspace supplies the scope. Every
// write retains its exact command in memory until a fresh, authorized read
// confirms it or an explicit same-command retry resolves the uncertainty.
export function useSafeguardState(path,valid){
 const [data,setData]=useState(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[pending,setPending]=useState(null);
 const alive=useRef(false),lock=useRef(false),seq=useRef(0),abort=useRef(null),pendingRef=useRef(null);
 function retain(value){pendingRef.current=value;setPending(value);}
 async function read(){
  const n=++seq.current;abort.current?.abort();const controller=new AbortController();abort.current=controller;
  if(alive.current)setLoading(true);
  try{const response=await api.get(path,{signal:controller.signal});const next=response?.data?.data;
   if(!valid(next))throw Error('invalid response');
   if(!alive.current||n!==seq.current||controller.signal.aborted)return null;
   setData(next);return next;
  }catch{if(alive.current&&n===seq.current&&!controller.signal.aborted)setData(null);return null;}
  finally{if(alive.current&&n===seq.current)setLoading(false);}
 }
 useEffect(()=>{alive.current=true;setData(null);setMessage('');retain(null);const n=seq.current+1;read().then(result=>{if(alive.current&&n===seq.current&&!result)setMessage('unavailable');});
  return()=>{alive.current=false;seq.current++;abort.current?.abort();pendingRef.current=null;};
 },[path]);
 async function refresh(){if(lock.current||pendingRef.current)return;setMessage('');const result=await read();if(alive.current&&!result)setMessage('unavailable');}
 async function perform(attempt){
  if(lock.current||!alive.current)return;lock.current=true;setBusy(true);setMessage('');
  let acknowledged=false;
  try{const result=(await api.post(attempt.route,attempt.body))?.data?.data;
   if(!result||typeof result!=='object')throw Error('unconfirmed response');
   acknowledged=true;
   if(!alive.current)return;
   const next=await read();if(!alive.current)return;
   const outcome=next&&(!attempt.confirmed||attempt.confirmed(next,result));
   if(outcome){retain(null);setMessage(typeof outcome==='string'?outcome:'recorded');}
   else {retain(null);setMessage('refreshUnconfirmed');}
  }catch(error){
   if(!alive.current)return;
   const status=error?.response?.status;
   const ambiguous=!acknowledged&&(!status||status>=500||status===408||status===429);
   const next=await read();if(!alive.current)return;
   if(ambiguous&&next&&attempt.confirmed?.(next,null)){retain(null);setMessage('recorded');}
   else if(ambiguous&&!attempt.sensitive){retain(attempt);setMessage('uncertain');}
   else if(ambiguous){retain(null);setMessage('refreshUnconfirmed');}
   else{retain(null);setMessage('refused');}
  }finally{lock.current=false;if(alive.current)setBusy(false);}
 }
 function submit(route,body,confirmed){if(!pendingRef.current)perform({route,body,confirmed});}
 function submitSensitive(route,body,confirmed){if(!pendingRef.current)perform({route,body,confirmed,sensitive:true});}
 return {data,loading,busy,message,pending,refresh,submit,submitSensitive,retry:()=>{if(pendingRef.current)perform(pendingRef.current);}};
}
export function safeguardMoney(value){
 if(typeof value!=='string'&&!(typeof value==='number'&&Number.isSafeInteger(value)))return '—';
 if(!/^-?\d+$/.test(String(value)))return '—';
 const n=BigInt(value),a=n<0n?-n:n;return 'HTG '+(n<0n?'−':'')+(a/100n)+'.'+String(a%100n).padStart(2,'0');
}
export const shortSafeguardRef=id=>String(id||'').slice(0,8).toUpperCase();
