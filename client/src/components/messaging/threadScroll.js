/**
 * Container-scoped thread scrolling.
 *
 * Thread auto-scroll and jump-to-message must only ever move the thread's
 * own scroll container. Element.scrollIntoView also scrolls every other
 * scrollable ancestor, including the window: on send, the guest thread's
 * scroll-to-bottom dragged the whole page down and uncovered the site
 * footer while the user was typing (live check 2026-12-24). These helpers
 * walk up to the nearest scrollable ancestor and scroll only that box.
 */

export function findScrollContainer(el, getStyle) {
  const styleOf = getStyle || ((node) => {
    try {
      return globalThis.getComputedStyle ? globalThis.getComputedStyle(node) : null;
    } catch {
      return null;
    }
  });
  let node = el?.parentElement || null;
  while (node) {
    // Body/HTML overflow is the page, never a message list. Short guest
    // histories have no inner overflow; falling through to the document
    // moved the whole desktop guest thread below the fixed navbar.
    if (node.tagName === 'BODY' || node.tagName === 'HTML') return null;
    if (node.classList?.contains?.('messages-thread-scroll')) return node;
    const style = styleOf(node);
    const overflowY = style?.overflowY || style?.overflow || '';
    const scrollable=overflowY === 'auto' || overflowY === 'scroll';
    // Desktop guest thread itself scrolls; the mobile wrapper scrolls
    // instead. Both are explicit boundaries even with few messages.
    if (scrollable && (node.classList?.contains?.('messages-guest-thread') || node.classList?.contains?.('messages-guest-scroll'))) return node;
    if (scrollable && node.scrollHeight > node.clientHeight) {
      return node;
    }
    if (node.classList?.contains?.('messages-guest-card')) return null;
    node = node.parentElement || null;
  }
  return null;
}

/** Scroll the thread container so its content bottom is in view. */
export function scrollContainerToBottom(el, behavior = 'auto') {
  const scroller = findScrollContainer(el);
  if (!scroller) return false;
  scroller.scrollTo({ top: scroller.scrollHeight, behavior });
  return true;
}

/** Scroll the thread container so `el` sits centered inside it. */
export function scrollContainerToElement(el, behavior = 'auto') {
  const scroller = findScrollContainer(el);
  if (!scroller || typeof el.getBoundingClientRect !== 'function') return false;
  const elRect = el.getBoundingClientRect();
  const scrollerRect = scroller.getBoundingClientRect();
  const delta = elRect.top - scrollerRect.top - (scroller.clientHeight - elRect.height) / 2;
  scroller.scrollTo({ top: scroller.scrollTop + delta, behavior });
  return true;
}
