import { useLayoutEffect, useRef } from 'react';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../../api/authSessionEpoch';

// The action is fenced even before React commits an account/session
// change, and across same-page application switches. No object URL persists.
export default function useResumeObjectDownload(scope) {
  const currentScope=useRef(scope),request=useRef(null);
  currentScope.current=scope;
  useLayoutEffect(()=>()=>{request.current?.abort();request.current=null;},[scope]);
  return async ({metadata,download,allowed=()=>true})=>{
    if(request.current||scope!==currentScope.current||!allowed())return;
    const controller=new AbortController(),epoch=currentAuthEpoch();
    request.current=controller;
    const current=()=>!controller.signal.aborted&&request.current===controller&&scope===currentScope.current
      &&isCurrentAuthEpoch(epoch)&&allowed();
    try{
      const result=await metadata(controller.signal);
      if(!current())return;
      if(!result?.download_authenticated){
        // Existing legacy bearer link flow is intentionally unchanged.
        if(result?.url)window.open(result.url,'_blank','noopener');
        return;
      }
      const size=Number(result.size_bytes);
      if(!Number.isSafeInteger(size)||size<1||size>5*1024*1024)throw Error('invalid_resume');
      const blob=await download(controller.signal);
      if(!current())return;
      if(!(blob instanceof Blob)||blob.size!==size)throw Error('invalid_resume');
      const url=URL.createObjectURL(blob),anchor=document.createElement('a');
      try{
        anchor.href=url;
        anchor.download=String(result.filename||'resume').replace(/[\/\\\u0000-\u001f\u007f]/g,'_').replace(/\.{2,}/g,'.').slice(0,160);
        document.body.appendChild(anchor);anchor.click();
      }finally{anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
    }catch(error){if(current())throw error;}
    finally{if(request.current===controller)request.current=null;}
  };
}
