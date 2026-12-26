import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export default function DirectoryDrawer({ open, onClose, children, activeCount, namespace }) {
  const { t } = useTranslation();
  const dialog = useRef(null);
  const gestureStart = useRef(null);
  const [viewport, setViewport] = useState(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.current?.focus();
    const visual = window.visualViewport;
    const size = () => setViewport(visual ? { top: visual.offsetTop, height: visual.height } : null);
    size(); visual?.addEventListener('resize', size); visual?.addEventListener('scroll', size);
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); closeRef.current(); }
      if (e.key !== 'Tab') return;
      const candidates = Array.from(dialog.current?.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]') || []).filter(el => el.getClientRects().length);
      const first = candidates[0], last = candidates[candidates.length-1];
      if (!first) { e.preventDefault(); return; }
      if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { visual?.removeEventListener('resize', size); visual?.removeEventListener('scroll', size); document.body.style.overflow = overflow; document.removeEventListener('keydown', onKey); if (previous?.isConnected) previous.focus(); };
  }, [open]);
  if (!open) return null;
  return <div className="ox-directory-drawer fixed inset-0 z-50 flex flex-col" style={viewport ? { top: viewport.top, height: viewport.height, bottom: "auto" } : undefined}>
    <div className="absolute inset-0 bg-black/70" aria-hidden="true" onClick={onClose}/>
    <section ref={dialog} tabIndex={-1} className="ox-directory-drawer-sheet relative mt-auto flex flex-col" role="dialog" aria-modal="true" aria-label={t(namespace+'.filters')}>
      <header className="ox-directory-drawer-header"
        onTouchStart={e => { gestureStart.current = e.touches[0].clientY; }}
        onTouchEnd={e => { if (gestureStart.current != null && e.changedTouches[0].clientY - gestureStart.current > 80) onClose(); gestureStart.current = null; }}
        onTouchCancel={() => { gestureStart.current = null; }}>
        <h2 className="ox-explore-section-title">{t(namespace+'.filters')}{activeCount > 0 && <span className="ox-directory-count-badge">{activeCount}</span>}</h2>
        <button type="button" className="ox-explore-action ox-explore-action--secondary" aria-label={t('common.close')} onClick={onClose} data-track="ui.619ea21eb0.1"><X size={20} aria-hidden="true"/></button>
      </header>
      <div className="ox-directory-drawer-body">{children}</div>
      <footer className="ox-directory-drawer-footer"><button type="button" onClick={onClose} className="ox-explore-action ox-explore-action--primary" data-track="ui.619ea21eb0.2">{t(namespace+'.showResults')}</button></footer>
    </section>
  </div>;
}
