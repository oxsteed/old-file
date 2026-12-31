import { useCallback, useEffect, useRef } from 'react';

/**
 * D-2410 popover positioning primitive: after a details popover opens,
 * shift its menu the minimum amount needed to stay inside the viewport.
 * Works in LTR and RTL because it measures physical rects.
 */
export function clampDetailsPopover(event) {
  const details = event?.currentTarget;
  if (!details?.open || typeof window === 'undefined') return;
  const menu = details.querySelector('[class*="overflow-menu"]');
  if (!menu) return;
  menu.style.transform = '';
  requestAnimationFrame(() => {
    const rect = menu.getBoundingClientRect();
    let shift = 0;
    if (rect.left < 8) shift = 8 - rect.left;
    else if (rect.right > window.innerWidth - 8) shift = window.innerWidth - 8 - rect.right;
    menu.style.transform = shift ? `translateX(${shift}px)` : '';
  });
}

/** Close a disclosure before the surrounding inbox interprets Escape as Back. */
export function closeDetailsOnEscape(event) {
  const details = event.currentTarget;
  if (event.key !== 'Escape' || !details?.open || event.nativeEvent?.isComposing) return;
  event.preventDefault();
  event.stopPropagation();
  details.open = false;
  details.querySelector('summary')?.focus();
}

/** Header menus must leave the composer visible. Track the actual visible
 * composer and viewport (including mobile keyboard/rotation), not a fixed
 * guessed composer height. Observers belong to this mounted conversation. */
export function useConversationMenuFit(scope) {
  const cleanup = useRef(null);
  useEffect(() => () => { cleanup.current?.(); cleanup.current = null; }, [scope]);
  return useCallback((event) => {
    cleanup.current?.();
    cleanup.current = null;
    clampDetailsPopover(event);
    const details = event.currentTarget;
    if (!details?.open) return;
    const menu = details.querySelector('.messages-thread-overflow-menu');
    const thread = details.closest('.messages-thread, .messages-guest-card');
    if (!menu || !thread) return;
    const composers = [...thread.querySelectorAll('.msg-mobile-sheet, .msg-desktop-composer, .messages-guest-composer')];
    const view = window.visualViewport;
    let frame;
    const fit = () => {
      if (!details.open || !details.isConnected) return;
      const top = menu.getBoundingClientRect().top;
      const bottom = view ? view.offsetTop + view.height : window.innerHeight;
      let limit = bottom - 8;
      for (const composer of composers) {
        const rect = composer.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0 && composer.getClientRects().length && rect.top >= top) {
          limit = Math.min(limit, rect.top - 8);
        }
      }
      // One row remains usable in extremely short transient viewports.
      menu.style.setProperty('--msg-menu-available', `${Math.max(44, Math.floor(limit - top))}px`);
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    };
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    for (const composer of composers) observer?.observe(composer);
    observer?.observe(thread);
    window.addEventListener('resize', schedule);
    view?.addEventListener('resize', schedule);
    view?.addEventListener('scroll', schedule);
    schedule();
    cleanup.current = () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', schedule);
      view?.removeEventListener('resize', schedule);
      view?.removeEventListener('scroll', schedule);
      menu.style.removeProperty('--msg-menu-available');
    };
  }, []);
}
