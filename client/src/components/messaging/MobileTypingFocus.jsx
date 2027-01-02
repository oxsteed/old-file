import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { MOBILE_VIEWPORT_EVENT } from '../../utils/mobileViewport.js';

// The app-wide viewport observer alone decides if a software keyboard is
// actually occluding this composer. Native fullscreen is an enhancement,
// never a prerequisite, and is only requested during a valid user activation.
export function useMobileTypingFocus(workspaceRef, threadKey) {
  const exitRef = useRef(null);
  useEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace || !threadKey) return undefined;
    const root = document.documentElement;
    let attempted = false;
    let owned = false;
    let requesting = false;
    let disposed = false;
    let open = false;
    let fullscreenDisabled = false;
    let requestedAt = 0;

    const activeComposer = () => workspace.querySelector('[data-mobile-composer-active]');
    const leaveNative = () => {
      if (!owned) return;
      owned = false;
      if (document.fullscreenElement === root) {
        try { Promise.resolve(document.exitFullscreen()).catch(() => {}); } catch { /* browser controls remain available */ }
      }
    };
    const close = () => {
      const field = document.activeElement;
      // Keep the same mounted editor, draft and scroll container; never
      // navigate backwards or refocus an input that would reopen the keyboard.
      if (activeComposer()?.contains(field)) field.blur();
      workspace.querySelector(':is(.messages-thread-head,.messages-guest-thread-head) [aria-haspopup="dialog"]')
        ?.focus({ preventScroll: true });
      open = false;
      leaveNative();
    };
    exitRef.current = close;

    const sync = (event) => {
      const composer = activeComposer();
      const nextOpen = Boolean(event.detail?.open && composer && window.innerWidth <= 1023);
      if (!nextOpen) {
        // Some browsers hide the docked keyboard during fullscreen entry.
        // Don't retrigger that transition on every tap: future sessions in
        // this thread keep the reliable in-page focus mode.
        if (open && (requesting || owned) && performance.now() - requestedAt < 350) {
          fullscreenDisabled = true;
        }
        open = false;
        attempted = false;
        leaveNative();
        return;
      }
      open = true;
      // Only a real touch-oriented browser with a live activation may enter.
      // Installed apps or fullscreen owned by another feature are left alone.
      if (fullscreenDisabled || attempted || requesting || owned || document.fullscreenElement ||
          !document.fullscreenEnabled || !navigator.userActivation?.isActive ||
          !window.matchMedia('(pointer: coarse)').matches ||
          window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches ||
          typeof root.requestFullscreen !== 'function' ||
          !composer.contains(document.activeElement)) return;
      attempted = true;
      requesting = true;
      requestedAt = performance.now();
      try {
        Promise.resolve(root.requestFullscreen({ navigationUI: 'hide' })).then(() => {
          requesting = false;
          owned = document.fullscreenElement === root;
          // A route change or a keyboard closure may win the request race.
          if (disposed || !open || !activeComposer()) leaveNative();
        }, () => { requesting = false; fullscreenDisabled = true; });
      } catch { requesting = false; fullscreenDisabled = true; }
    };
    const onFullscreenChange = () => {
      // Browser Back/Escape may dismiss native fullscreen independently.
      if (owned && document.fullscreenElement !== root) {
        owned = false;
        if (open) close();
      }
    };
    document.addEventListener(MOBILE_VIEWPORT_EVENT, sync);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      disposed = true;
      open = false;
      exitRef.current = null;
      document.removeEventListener(MOBILE_VIEWPORT_EVENT, sync);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      leaveNative();
    };
  }, [workspaceRef, threadKey]);
  return () => exitRef.current?.();
}

export function TypingFocusExit({ onExit }) {
  const { t } = useTranslation('common');
  if (!onExit) return null;
  const label = t('common:messagingV2.exitTypingFocus');
  return (
    <button type="button" className="msg-typing-focus-exit" aria-label={label} title={label}
      onPointerDown={(event) => event.preventDefault()} onClick={onExit} data-track-private>
      <X size={18} aria-hidden />
    </button>
  );
}
