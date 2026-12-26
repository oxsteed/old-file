import {useEffect,useRef,useState} from 'react';

// One top-most dialog owns keyboard handling; stacked detail/booking
// dialogs keep the body locked until the final dialog closes.
const dialogs=[];
let oldOverflow='';
export default function useToolDialog(open,onClose,ref,canClose=true){
 const close=useRef(onClose),allowed=useRef(canClose);
 close.current=onClose;allowed.current=canClose;
 const [viewport,setViewport]=useState(null);
 useEffect(()=>{
  if(!open)return;
  const panel=ref.current,previous=document.activeElement;
  if(!panel)return;
  if(!dialogs.length){oldOverflow=document.body.style.overflow;document.body.style.overflow='hidden';}
  dialogs.push(panel);panel.focus();
  const vv=window.visualViewport;
  const resize=()=>setViewport(vv?{top:vv.offsetTop,height:vv.height,bottom:'auto'}:null);
  resize();vv?.addEventListener('resize',resize);vv?.addEventListener('scroll',resize);
  const handle=e=>{
   if(dialogs[dialogs.length-1]!==panel)return;
   if(e.key==='Escape'){e.preventDefault();e.stopPropagation();if(allowed.current)close.current();return;}
   if(e.key!=='Tab')return;
   const list=[...panel.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]')].filter(el=>el.getClientRects().length&& !el.closest('[inert]'));
   if(!list.length){e.preventDefault();panel.focus();return;}
   const first=list[0],last=list[list.length-1];
   if(e.shiftKey&&(document.activeElement===first||document.activeElement===panel||!panel.contains(document.activeElement))){e.preventDefault();last.focus();}
   else if(!e.shiftKey&&(document.activeElement===last||!panel.contains(document.activeElement))){e.preventDefault();first.focus();}
  };
  document.addEventListener('keydown',handle);
  return ()=>{
   document.removeEventListener('keydown',handle);vv?.removeEventListener('resize',resize);vv?.removeEventListener('scroll',resize);
   const index=dialogs.indexOf(panel);if(index>=0)dialogs.splice(index,1);
   if(!dialogs.length)document.body.style.overflow=oldOverflow;
   requestAnimationFrame(()=>{const top=dialogs[dialogs.length-1];if(previous?.isConnected&&!previous.closest('[inert]')&&(!top||top.contains(previous)))previous.focus();});
  };
 },[open,ref]);
 return viewport;
}
