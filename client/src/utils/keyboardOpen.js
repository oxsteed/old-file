import { useEffect, useState } from 'react';

import { MOBILE_VIEWPORT_EVENT } from './mobileViewport.js';

// Read the same keyboard state that owns composer and visible-bottom geometry.
export function useKeyboardOpen() {
  const read = () => typeof document !== 'undefined' && document.documentElement.classList.contains('pwa-keyboard-open');
  const [open,setOpen] = useState(read);
  useEffect(() => {
    const sync = (event) => setOpen(event.detail?.open ?? read());
    document.addEventListener(MOBILE_VIEWPORT_EVENT,sync);
    setOpen(read());
    return () => document.removeEventListener(MOBILE_VIEWPORT_EVENT,sync);
  },[]);
  return open;
}

// Money routes own the bottom of the screen: persona/guest bars yield
// entirely there, not only when a page sticky bar registered.
export const MONEY_ROUTE_PREFIXES = [
  '/checkout', '/cart', '/wallet', '/oxsteed-credit', '/restaurant-credit',
  '/qr-payments', '/pay', '/credit',
];
