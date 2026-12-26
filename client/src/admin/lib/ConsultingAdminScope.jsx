import React,{useEffect,useRef,useId} from 'react';
import { useTranslation } from 'react-i18next';
import { currentAuthEpoch,isCurrentAuthEpoch } from '../../api/authSessionEpoch';
import { useAuth } from '../../hooks/useAuth';
import '../../styles/ConsultingExperience.css';

export function useConsultingScopeKey(){const {user}=useAuth();return JSON.stringify([user?.id??null,user?.role??null,currentAuthEpoch()]);}
export function useConsultingCurrent(eligible=true){
 const epoch=useRef(currentAuthEpoch()).current,alive=useRef(true),latest=useRef(eligible);latest.current=eligible;
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 return ()=>alive.current&&latest.current&&isCurrentAuthEpoch(epoch);
}
export function localConsultingDateTime(date,time){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^\d{2}:\d{2}$/.test(time))return null;
 const d=new Date(date+'T'+time);
 if(!Number.isFinite(d.getTime()))return null;
 const y=String(d.getFullYear()).padStart(4,'0'),m=String(d.getMonth()+1).padStart(2,'0'),day=String(d.getDate()).padStart(2,'0'),h=String(d.getHours()).padStart(2,'0'),min=String(d.getMinutes()).padStart(2,'0');
 return `${y}-${m}-${day}T${h}:${min}`===date+'T'+time?d:null;
}
export function safeConsultingLink(value){
 try{const url=new URL(value);return ['https:','http:'].includes(url.protocol)?url.href:null;}catch{return null;}
}
export function consultingStatusTone(status){
 if(['completed','confirmed','approved','active','paid','accepted'].includes(status))return 'success';
 if(['pending','scheduled','pending_confirmation','in_progress','submitted'].includes(status))return 'warning';
 if(['cancelled','canceled','declined','rejected','no_show','failed'].includes(status))return 'danger';
 return 'active';
}
export function ConsultingBadge({status,label}){return <span className="co-badge" data-tone={consultingStatusTone(status)}>{label||status||'—'}</span>;}
export function ConsultingModal({title,onClose,busy=false,children,wide=false,hideTitle=false}){
 const {t}=useTranslation(),labelId=useId(),panel=useRef(null),overlay=useRef(null),latest=useRef({busy,onClose});latest.current={busy,onClose};
 useEffect(()=>{
  const prior=document.activeElement,body=document.body,priorOverflow=body.style.overflow;
  body.style.overflow='hidden';
  const scope=panel.current;
  const find=()=>[...scope.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])')].filter(el=>el.getClientRects().length&&el.tabIndex!==-1);
  const frame=requestAnimationFrame(()=>{(find()[0]||scope).focus();});
  const key=e=>{
   if(!scope.contains(document.activeElement))return;
   if(e.key==='Escape'&&!latest.current.busy){e.preventDefault();latest.current.onClose();return;}
   if(e.key!=='Tab')return;
   const items=find();if(items.length===0){e.preventDefault();scope.focus();return;}
   if(e.shiftKey&&document.activeElement===items[0]){e.preventDefault();items.at(-1).focus();}
   else if(!e.shiftKey&&document.activeElement===items.at(-1)){e.preventDefault();items[0].focus();}
  };
  // Keyboard-safe viewport bounds for mobile browser zoom / IME.
  const sync=()=>{const vv=window.visualViewport;if(vv&&overlay.current){overlay.current.style.setProperty('--co-vv-top',vv.offsetTop+'px');overlay.current.style.setProperty('--co-vv-height',vv.height+'px');}};
  sync();window.visualViewport?.addEventListener('resize',sync);window.visualViewport?.addEventListener('scroll',sync);
  scope.addEventListener('keydown',key);
  return()=>{cancelAnimationFrame(frame);scope.removeEventListener('keydown',key);window.visualViewport?.removeEventListener('resize',sync);window.visualViewport?.removeEventListener('scroll',sync);body.style.overflow=priorOverflow;if(prior?.isConnected)prior.focus();};
 },[]);
 return <div ref={overlay} className="co-modal-overlay" onMouseDown={e=>{if(e.target===e.currentTarget&&!latest.current.busy)latest.current.onClose();}}>
  <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={labelId} tabIndex={-1} className={`co-modal ${wide?'co-modal-wide':''}`}>
   <header className={`co-modal-heading ${hideTitle?'sr-only':''}`}><h2 id={labelId}>{title}</h2><button type="button" className="co-secondary co-icon" disabled={busy} aria-label={t('common.aria.closeButton')} onClick={onClose}>×</button></header>
   {children}
  </div>
 </div>;
}
