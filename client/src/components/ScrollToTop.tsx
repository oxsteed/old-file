import { useLayoutEffect } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import {
  readNavigationState,
  saveNavigationState,
} from '../utils/navigationMemory';

/** Restore history-entry positions after lazy content becomes tall enough. */
export default function ScrollToTop() {
  const location = useLocation(),
    navigationType = useNavigationType();
  useLayoutEffect(() => {
    const previous = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    return () => {
      history.scrollRestoration = previous;
    };
  }, []);
  // Remove the previous entry's listener during commit, before new route
  // layout effects or a shrinking document can publish a scroll event.
  useLayoutEffect(() => {
    const key = 'scroll:' + location.key;
    const position = navigationType === 'POP' ? readNavigationState(key) : null;
    let frame = 0,
      timer = 0,
      attempt = 0,
      stopped = false;
    let lastPosition = position || { x: window.scrollX, y: window.scrollY };
    const mountPosition = { x: window.scrollX, y: window.scrollY };
    const started = performance.now();
    // rAF can be throttled indefinitely in a backgrounded/headless tab, so
    // every restore attempt also arms a timer fallback; the attempt token
    // keeps the two from double-running.
    function schedule() {
      const id = ++attempt;
      frame = requestAnimationFrame(() => restore(id));
      timer = window.setTimeout(() => restore(id), 100);
    }
    function restore(id: number) {
      if (stopped || id !== attempt) return;
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      const ready =
        document.documentElement.scrollHeight - window.innerHeight >=
        (position?.y || 0);
      if (ready || performance.now() - started > 5000) {
        stopped = true;
        window.scrollTo(position?.x || 0, position?.y || 0);
        return;
      }
      schedule();
    }
    if (position) schedule();
    else if (navigationType === 'PUSH') window.scrollTo(0, 0);
    const stop = () => {
      stopped = true;
      attempt++;
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
    const save = () => {
      lastPosition = { x: window.scrollX, y: window.scrollY };
      saveNavigationState(key, lastPosition);
    };
    const scrolled = () => {
      if (!stopped && position) return;
      save();
    };
    // Scroll events arrive asynchronously (after the next frame), so a click or
    // key press that navigates right after a scroll could leave lastPosition
    // stale. Record the live position at the start of every interaction, while
    // this page is still rendered, unless a restore is still pending.
    const intent = () => {
      if (stopped || !position) {
        save();
        return;
      }
      // Restore still pending. A live position moved away from where this
      // entry mounted means the user already scrolled (possibly in the
      // same task as this interaction, before any scroll event): record
      // that position and cancel the pending restore. An unmoved live
      // position is just the pre-restore state and must not overwrite
      // the saved target.
      if (
        Math.abs(window.scrollX - mountPosition.x) > 4 ||
        Math.abs(window.scrollY - mountPosition.y) > 4
      ) {
        stop();
        save();
      }
    };
    window.addEventListener('scroll', scrolled, { passive: true });
    window.addEventListener('pagehide', save);
    for (const event of ['pointerdown', 'keydown', 'touchstart'])
      window.addEventListener(event, intent, { capture: true, passive: true });
    for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown'])
      window.addEventListener(event, stop, { once: true, passive: true });
    return () => {
      stop();
      saveNavigationState(key, lastPosition);
      window.removeEventListener('scroll', scrolled);
      window.removeEventListener('pagehide', save);
      for (const event of ['pointerdown', 'keydown', 'touchstart'])
        window.removeEventListener(event, intent, { capture: true });
      for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown'])
        window.removeEventListener(event, stop);
    };
  }, [location.key, navigationType]);
  return null;
}
