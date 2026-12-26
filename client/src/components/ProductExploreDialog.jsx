import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/** Scoped modal shell for the product browser, details, cart and filters. */
export default function ProductExploreDialog({title,onClose,busy=false,drawer=false,wide=false,children,footer=null}){
  const {t}=useTranslation();
  const ref=useRef(null),closeRef=useRef(onClose),busyRef=useRef(busy);
  closeRef.current=onClose;busyRef.current=busy;
  useEffect(()=>{
    const panel=ref.current,opener=document.activeElement;
    if(!panel)return;
    const priorOverflow=document.body.style.overflow;
    document.body.style.overflow='hidden';
    const frame=requestAnimationFrame(()=>{if(!panel.contains(document.activeElement))panel.focus({preventScroll:true});});
    const onKey=e=>{
      const visibleDialogs=Array.from(document.querySelectorAll('[role=dialog][aria-modal=true]')).filter(d=>d.getClientRects().length);
      if(visibleDialogs.at(-1)!==panel)return;
      if(e.key==='Escape'){e.preventDefault();if(!busyRef.current)closeRef.current();return;}
      if(e.key!=='Tab')return;
      const nodes=[...panel.querySelectorAll('button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex="0"]')].filter(n=>n.getClientRects().length&&n.getAttribute('aria-hidden')!=='true');
      const first=nodes[0],last=nodes.at(-1),active=document.activeElement;
      if(!nodes.length){e.preventDefault();panel.focus();return;}
      if(active===panel||!panel.contains(active)){e.preventDefault();(e.shiftKey?last:first).focus();}
      else if(e.shiftKey&&active===first){e.preventDefault();last.focus();}
      else if(!e.shiftKey&&active===last){e.preventDefault();first.focus();}
    };
    document.addEventListener('keydown',onKey);
    return()=>{cancelAnimationFrame(frame);document.removeEventListener('keydown',onKey);document.body.style.overflow=priorOverflow;if(opener?.isConnected)opener.focus({preventScroll:true});};
  },[]);
  return createPortal(<div className={`ox-products-overlay ${drawer?'ox-products-overlay--drawer':''}`} onClick={()=>{if(!busy)onClose();}}>
    <section ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={`ox-products-dialog ${wide?'ox-products-dialog--wide':''}`} onClick={e=>e.stopPropagation()}>
      <header className="ox-products-dialog-header"><h2 className="ox-explore-section-title">{title}</h2><button type="button" className="ox-explore-action ox-explore-action--secondary ox-products-icon" aria-label={t('common.close')} disabled={busy} onClick={onClose} data-track="product_explore_dialog_close"><X size={21}/></button></header>
      <div className="ox-products-dialog-body">{children}</div>
      {footer&&<footer className="ox-products-dialog-footer">{footer}</footer>}
    </section>
  </div>,document.body);
}
