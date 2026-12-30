import { useEffect, useRef } from 'react';

export function useModalFocus(open, close) {
  const ref = useRef(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open || !ref.current) return;
    const node = ref.current;
    const opener = document.activeElement;
    const focusable = () => [...node.querySelectorAll('button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),a[href],[tabindex="0"]')].filter(el=>el.getClientRects().length);
    node.focus({preventScroll:true});
    const keydown = e => {
      if(e.key==='Escape'){e.preventDefault();closeRef.current();return;}
      if(e.key!=='Tab')return;
      const nodes=focusable(),first=nodes[0],last=nodes.at(-1);
      if(!first){e.preventDefault();return;}
      if(document.activeElement===node || !node.contains(document.activeElement)){e.preventDefault();(e.shiftKey?last:first).focus();}
      else if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
      else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
    };
    document.addEventListener('keydown',keydown);
    return()=>{document.removeEventListener('keydown',keydown);if(opener?.isConnected)opener.focus({preventScroll:true});};
  },[open]);
  return ref;
}
