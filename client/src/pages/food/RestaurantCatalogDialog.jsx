import { useEffect, useRef } from 'react';

// Keep focus and Escape on the topmost catalog editor, including nested
// modifier editors. Do not remount form controls or reset their drafts.
export function useCatalogDialog(onClose) {
  const panel = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const node = panel.current;
    if (!node) return undefined;
    const previous = document.activeElement;
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusable = () => Array.from(node.querySelectorAll('button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), a[href], summary, [tabindex]:not([tabindex="-1"])')).filter(el => el.getClientRects().length > 0);
    const initial = node.querySelector('input:not([type=hidden]):not([type=checkbox]), select, textarea') || focusable()[0];
    initial?.focus();
    const onKey = (event) => {
      const dialogs = document.querySelectorAll('[data-catalog-dialog]');
      if (dialogs[dialogs.length - 1] !== node) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeRef.current();
      } else if (event.key === 'Tab') {
        const items = focusable();
        if (!items.length) return;
        const first = items[0], last = items[items.length - 1];
        if (event.shiftKey && (document.activeElement === first || !node.contains(document.activeElement))) {
          event.preventDefault(); last.focus();
        } else if (!event.shiftKey && (document.activeElement === last || !node.contains(document.activeElement))) {
          event.preventDefault(); first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = oldOverflow;
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return panel;
}
