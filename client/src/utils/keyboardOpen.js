import { useEffect, useState } from 'react';

// True while the on-screen keyboard is open (visual viewport shrinks
// well below the layout viewport). Bottom bars yield to it so they
// never ride over the field being typed in (Mobile/PWA audit MED17).
export function useKeyboardOpen() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return undefined;
    const onResize = () => setOpen(window.innerHeight - vv.height > 150);
    vv.addEventListener('resize', onResize);
    onResize();
    return () => vv.removeEventListener('resize', onResize);
  }, []);
  return open;
}

// Money routes own the bottom of the screen: persona/guest bars yield
// entirely there, not only when a page sticky bar registered.
export const MONEY_ROUTE_PREFIXES = [
  '/checkout', '/cart', '/wallet', '/oxsteed-credit', '/restaurant-credit',
  '/qr-payments', '/pay', '/credit',
];
