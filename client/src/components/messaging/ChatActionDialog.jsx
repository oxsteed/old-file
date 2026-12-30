import { useLayoutEffect, useRef } from 'react';
import { CallControls } from './MessageCalls';
import './ChatActionDialog.css';

// The browser top layer escapes overflow/transform on thread and dock panes.
// Keep media mounted in the workspace and expose its controls inside the
// modal so hanging up never requires discarding a half-written form.
export default function ChatActionDialog({ children, onClose, busy, className, ...label }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    const viewport = window.visualViewport;
    const fit = () => {
      const { height, width, offsetTop, offsetLeft } = viewport || {
        width: window.innerWidth, height: window.innerHeight, offsetTop: 0, offsetLeft: 0,
      };
      Object.assign(dialog.style, {
        top: offsetTop + 'px', left: offsetLeft + 'px', width: width + 'px', height: height + 'px',
      });
      const field = document.activeElement;
      if (dialog.contains(field) && field !== dialog) field.scrollIntoView({ block: 'nearest' });
    };
    dialog.showModal();
    fit();
    viewport?.addEventListener('resize', fit);
    viewport?.addEventListener('scroll', fit);
    window.addEventListener('resize', fit);
    return () => {
      viewport?.removeEventListener('resize', fit);
      viewport?.removeEventListener('scroll', fit);
      window.removeEventListener('resize', fit);
      dialog.close();
    };
  }, []);
  const close = () => { if (!busy) onClose?.(); };
  return (
    <dialog ref={ref} className="chat-action-dialog" {...label} aria-modal="true" data-track-private
      onCancel={event => { event.preventDefault(); close(); }}
      onKeyDown={event => event.stopPropagation()}
      onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <div className={className} aria-busy={busy}>
        <CallControls compact />
        {children}
      </div>
    </dialog>
  );
}
