import { useEffect, useId, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

// Native disclosure controls use Tab to reach links/buttons, without a custom
// ARIA menu keyboard model. Nested disclosures dismiss from the inside out.
// The panel may be portaled outside the trigger container (the account menu
// bottom sheet), so outside-click and Escape also recognize the panel by id.
export function useNavDisclosure(mode) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);
  const triggerRef = useRef(null);
  const panelId = useId();
  const location = useLocation();
  useEffect(() => { setOpen(false); }, [location.pathname, location.search, mode]);
  useEffect(() => {
    if (!open) return undefined;
    const panel = () => document.getElementById(panelId);
    const inside = (target) => Boolean(
      containerRef.current?.contains(target) || panel()?.contains(target),
    );
    const onOutside = event => {
      if (!inside(event.target)) setOpen(false);
    };
    const onKey = event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (!inside(event.target)) return;
      // A nested disclosure inside the panel (for example the business
      // switcher) dismisses first; only the outermost one closes here.
      const closest = event.target.closest?.('[data-nav-disclosure]');
      if (closest && closest !== containerRef.current && closest !== panel()) return;
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('focusin', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('focusin', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, panelId]);
  return { open, setOpen, containerRef, triggerRef, panelId };
}
