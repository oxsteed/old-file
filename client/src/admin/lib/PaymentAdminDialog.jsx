import { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';

// Native modal supplies focus confinement, Escape and focus restoration.
export default function PaymentAdminDialog({ title, closeLabel, onClose, busy = false, children }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    const previous = document.activeElement;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return (
    <dialog className="ca-dialog-panel" ref={ref} aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
      onClick={event => { if (event.target === ref.current && !busy) {
        const rect = ref.current.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
      } }}>
      <div className="ca-record-head">
        <h2 id={titleId} className="ca-section-heading">{title}</h2>
        <button type="button" className="ca-secondary" aria-label={closeLabel} onClick={onClose} disabled={busy} autoFocus><X size={20} /></button>
      </div>
      {children}
    </dialog>
  );
}
