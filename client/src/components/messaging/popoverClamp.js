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
