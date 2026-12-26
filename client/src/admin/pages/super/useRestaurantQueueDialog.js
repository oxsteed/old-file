import { useEffect, useRef } from 'react';

// Keep keyboard focus within the existing privileged confirmation dialogs.
// Escape cancels only when their original onClose handler allows it.
export function useRestaurantQueueDialog(open, onClose) {
  const dialogRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return undefined;
    const previous = document.activeElement;
    const focusable = () => [...(dialogRef.current?.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[href],[tabindex]:not([tabindex="-1"])') || [])];
    const frame = requestAnimationFrame(() => (focusable()[0] || dialogRef.current)?.focus());
    const onKey = event => {
      const visibleDialogs = [...document.querySelectorAll('[role=dialog],[role=alertdialog]')].filter(node=>node.getClientRects().length);
      if (visibleDialogs.at(-1) !== dialogRef.current && !dialogRef.current?.contains(document.activeElement)) return;
      if (event.key === 'Escape') { event.preventDefault(); closeRef.current?.(); }
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (!items.length) { event.preventDefault(); return; }
      if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items.at(-1).focus(); }
      else if (!event.shiftKey && document.activeElement === items.at(-1)) { event.preventDefault(); items[0].focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { cancelAnimationFrame(frame); document.removeEventListener('keydown', onKey); previous?.focus?.(); };
  }, [open]);
  return dialogRef;
}
