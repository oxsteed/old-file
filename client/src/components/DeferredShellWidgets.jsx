import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ensureFullHomepageLocales, hasPartialHomepageLocales } from '../i18n/homepageLocaleAccess.mjs';
// Optional widgets must never trigger automatic chunk-recovery reloads over forms.
function useDeferredModule(load, enabled) {
  const [component, setComponent] = useState(null),
    [error, setError] = useState(false),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setError(false);
    Promise.all([ensureFullHomepageLocales(), load()])
      .then(([, module]) => {
        if (active) setComponent(() => module.default);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [load, enabled, attempt]);
  return {
    Component: component,
    error,
    retry: () => setAttempt((value) => value + 1),
  };
}
const loadSupport = () => import('./SupportWidget'),
  loadPalette = () => import('./CommandPaletteExperience');

export function DeferredSupportWidget() {
  const { t } = useTranslation();
  const [ready, setReady] = useState(false),
    [request, setRequest] = useState(null);
  const { Component, error, retry } = useDeferredModule(loadSupport, ready);
  useEffect(() => {
    let idle;
    const timer = hasPartialHomepageLocales() ? null : setTimeout(() => {
      idle = window.requestIdleCallback
        ? window.requestIdleCallback(() => setReady(true), { timeout: 4000 })
        : setTimeout(() => setReady(true), 0);
    }, 2500);
    const open = (event) => {
      setRequest(event.detail || {});
      setReady(true);
    };
    window.addEventListener('oxsteed:open-support', open);
    return () => {
      clearTimeout(timer);
      if (window.cancelIdleCallback) window.cancelIdleCallback(idle);
      else clearTimeout(idle);
      window.removeEventListener('oxsteed:open-support', open);
    };
  }, []);
  if (Component) return <Component initialRequest={request} />;
  return (
    <button
      type="button"
      className="fixed end-5 bottom-[4.75rem] lg:bottom-5 z-40 min-h-[44px] rounded-full bg-solid-orange px-4 py-3 text-sm font-semibold text-on-solid"
      onClick={() => {
        setRequest({});
        setReady(true);
        if (error) retry();
      }}
      data-track="pwa.open-support"
    >
      {t('supportWidget.talkToHuman')}
    </button>
  );
}
export function DeferredCommandPalette() {
  const { t } = useTranslation();
  const [ready, setReady] = useState(false);
  const { Component, error, retry } = useDeferredModule(loadPalette, ready);
  useEffect(() => {
    if (ready) return;
    const openOnHotkey = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setReady(true);
      }
    };
    // The navbar palette trigger dispatches this event, but the only other
    // listener lives inside the lazily loaded palette itself, so without
    // this the first click fires into nothing (and on mobile, where there
    // is no hotkey, the button never works). Loading mounts the palette
    // with initialOpen, so the click opens it, not just loads it.
    const openOnEvent = () => setReady(true);
    window.addEventListener('keydown', openOnHotkey);
    window.addEventListener('oxsteed:open-command-palette', openOnEvent);
    return () => {
      window.removeEventListener('keydown', openOnHotkey);
      window.removeEventListener('oxsteed:open-command-palette', openOnEvent);
    };
  }, [ready]);
  if (Component) return <Component initialOpen />;
  return ready && error ? (
    <aside className="pwa-widget-recovery" role="alert">
      <p>{t('pwaExperience.searchUnavailable')}</p>
      <button type="button" onClick={retry} data-track="pwa.retry-search">
        {t('pwaExperience.retry')}
      </button>
      <button
        type="button"
        onClick={() => setReady(false)}
        data-track="pwa.close-search"
      >
        {t('common.close')}
      </button>
    </aside>
  ) : null;
}
