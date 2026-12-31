// A single viewport geometry source for chat, page navigation and PWA notices.
// The visible bottom is in layout-viewport CSS coordinates, not simply height.
const EDITABLE = 'textarea,input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="button"]):not([type="submit"]),select,[contenteditable="true"]';
const COMPOSER = '[data-mobile-composer],.msg-mobile-sheet,.messages-composer,.messages-guest-composer,.chat-panel__composer,.messages-aux-composer,.media-reply-composer,.media-quote-composer';
export const MOBILE_VIEWPORT_EVENT = 'ox:mobileviewport';
const KEYBOARD_THRESHOLD = 80;
const PROPS = ['--pwa-viewport-height','--pwa-viewport-top','--pwa-viewport-bottom','--pwa-keyboard-inset','--msg-visual-height','--msg-keyboard-inset'];
const CLASSES = ['pwa-keyboard-open','msg-keyboard-open','mobile-composer-open'];

export function keyboardGeometry({layoutHeight, width, visibleHeight, offsetTop=0, scale=1, focused, previousHeight=layoutHeight, keyboardRect}) {
  const mobile = width <= 1023;
  // VirtualKeyboard geometry is optional; do not opt pages into overlay mode.
  const dockedOverlay = keyboardRect?.height > KEYBOARD_THRESHOLD && keyboardRect.width >= width * 0.8 && keyboardRect.bottom >= layoutHeight - 2;
  const normalZoom = Math.abs(scale - 1) < 0.01;
  const bottom = Math.max(0, Math.min(layoutHeight, offsetTop + visibleHeight, dockedOverlay ? keyboardRect.top : layoutHeight));
  const inset = Math.max(0, layoutHeight - bottom);
  // Some Android/browser modes resize both the layout and visual viewport.
  // Keep the prior unfocused height at the same width, so that zero delta is
  // not mistaken for a hardware keyboard and nav is still suppressed.
  const open = Boolean(mobile && focused && normalZoom &&
    (inset > KEYBOARD_THRESHOLD || previousHeight - layoutHeight > KEYBOARD_THRESHOLD || dockedOverlay));
  return {open, top:offsetTop, bottom, height:Math.max(0,bottom-offsetTop), inset:open ? inset : 0};
}

export function observeMobileViewport(win = window, doc = document) {
  const viewport = win.visualViewport, root = doc.documentElement;
  const keyboard = win.navigator?.virtualKeyboard;
  let frame, previousWidth = win.innerWidth ?? 390, previousHeight = win.innerHeight;
  let anchor, lastOpen = false, sizeObserver;
  const clearAnchor = () => {
    anchor?.removeAttribute?.('data-mobile-composer-active');
    anchor = null;
    sizeObserver?.disconnect();
  };
  const update = () => {
    const width = win.innerWidth ?? 390;
    const layoutHeight = win.innerHeight;
    const field = doc.activeElement;
    const editable = Boolean(field?.matches?.(EDITABLE) && !field.disabled && !field.readOnly);
    const nextAnchor = editable ? field.closest?.(COMPOSER) : null;
    if (width !== previousWidth) {
      previousWidth = width;
      previousHeight = layoutHeight;
    }
    // A tap on Send/attach can blur the editable before the click handler.
    // Keep its bar in place until the keyboard actually closes.
    const continuing = anchor?.isConnected && (!editable || nextAnchor === anchor) && (!field || field === doc.body || anchor.contains?.(field));
    const focused = editable || continuing;
    if (!focused) previousHeight = layoutHeight;
    const geometry = keyboardGeometry({ layoutHeight, width, visibleHeight:viewport?.height || layoutHeight,
      offsetTop:viewport?.offsetTop || 0, scale:viewport?.scale || 1, focused, previousHeight, keyboardRect:keyboard?.boundingRect });
    if (!geometry.open && !focused) previousHeight = layoutHeight;
    if (!geometry.open || (anchor && editable && nextAnchor !== anchor) || (anchor && !anchor.isConnected)) clearAnchor();
    if (geometry.open && nextAnchor && nextAnchor !== anchor) {
      clearAnchor();
      anchor = nextAnchor;
      anchor.setAttribute('data-mobile-composer-active','true');
      if (win.ResizeObserver) {
        sizeObserver = new win.ResizeObserver(schedule);
        sizeObserver.observe(anchor);
      }
    }
    const h=geometry.height, top=geometry.top, bottom=geometry.bottom;
    for (const [key,value] of [
      ['--pwa-viewport-height',h], ['--pwa-viewport-top',top], ['--pwa-viewport-bottom',bottom],
      ['--pwa-keyboard-inset',geometry.inset], ['--msg-visual-height',h], ['--msg-keyboard-inset',geometry.inset],
    ]) root.style.setProperty(key,`${value}px`);
    root.classList.toggle('pwa-keyboard-open',geometry.open);
    root.classList.toggle('msg-keyboard-open',geometry.open);
    root.classList.toggle('mobile-composer-open',Boolean(anchor && geometry.open));
    // An already visible input should not be centered merely because it is
    // within 32px of the keyboard. Anchored forms scroll internally only
    // if the actual focused field is obscured.
    if (geometry.open && editable) {
      const rect=field.getBoundingClientRect();
      if (rect.bottom > bottom + 2 || rect.top < top - 2) {
        field.scrollIntoView({block:'nearest',behavior:'auto'});
      }
    }
    if (typeof win.CustomEvent === 'function') {
      doc.dispatchEvent(new win.CustomEvent(MOBILE_VIEWPORT_EVENT,{detail:geometry}));
    }
    lastOpen = geometry.open;
    // When layout and visible viewport restore while the editable stays
    // focused, retain the tallest normal height as our baseline.
    if (!lastOpen && layoutHeight > previousHeight) previousHeight = layoutHeight;
  };
  function schedule() {
    win.cancelAnimationFrame(frame);
    frame=win.requestAnimationFrame(update);
  }
  viewport?.addEventListener('resize',schedule);
  viewport?.addEventListener('scroll',schedule);
  keyboard?.addEventListener?.('geometrychange',schedule);
  win.addEventListener('resize',schedule);
  doc.addEventListener('focusin',schedule);
  doc.addEventListener('focusout',schedule);
  update();
  return () => {
    win.cancelAnimationFrame(frame);
    clearAnchor();
    viewport?.removeEventListener('resize',schedule);
    viewport?.removeEventListener('scroll',schedule);
    keyboard?.removeEventListener?.('geometrychange',schedule);
    win.removeEventListener('resize',schedule);
    doc.removeEventListener('focusin',schedule);
    doc.removeEventListener('focusout',schedule);
    for (const prop of PROPS) root.style.removeProperty(prop);
    for (const name of CLASSES) root.classList.remove(name);
  };
}
