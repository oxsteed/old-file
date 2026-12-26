import { useCallback, useEffect, useRef, useState } from 'react';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../../api/authSessionEpoch';

// Reads never publish across a case/account/token scope or newer retry.
export function useSupportRead(scope, read, enabled = true) {
  const epoch=currentAuthEpoch();
  const [state,setState]=useState({scope:null,status:'loading',data:null});
  const mounted=useRef(false),sequence=useRef(0),scopeRef=useRef(scope);
  scopeRef.current=scope;
  const current=useCallback(()=>mounted.current&&scopeRef.current===scope&&isCurrentAuthEpoch(epoch),[scope,epoch]);
  const load=useCallback(async()=>{
    if(!enabled||!current())return null;
    const version=++sequence.current;
    setState({scope,status:'loading',data:null});
    try {
      const data=await read();
      if(current()&&version===sequence.current){setState({scope,status:'ready',data});return data;}
    }catch(error){
      if(current()&&version===sequence.current)setState({scope,status:error?.response?.status===404?'not_found':'error',data:null});
    }
    return null;
  },[scope,read,enabled,current]);
  useEffect(()=>{mounted.current=true;if(enabled)load();return()=>{mounted.current=false;sequence.current++;};},[load,enabled]);
  const visible=enabled&&state.scope===scope?state:{scope,status:enabled?'loading':'idle',data:null};
  const replace=useCallback(data=>{if(current())setState({scope,status:'ready',data});},[scope,current]);
  return {...visible,load,current,replace};
}

export function requireCaseList(data) {
  if(!Array.isArray(data?.cases))throw new Error('Invalid case list');
  return data.cases;
}
export function requireCaseThread(data,caseId) {
  if(!data?.case||String(data.case.id)!==String(caseId)||!Array.isArray(data.messages))throw new Error('Invalid case detail');
  return {caseData:data.case,messages:data.messages};
}
