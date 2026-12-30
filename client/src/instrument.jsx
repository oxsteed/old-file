/**
 * Sentry must load before React / App (see sentry-for-ai sentry-react-sdk skill).
 * Imported as the first line in main.jsx and admin/main.jsx.
 */
import * as Sentry from '@sentry/react';
import React from 'react';
import {
  createRoutesFromChildren,
  matchRoutes,
  useLocation,
  useNavigationType,
} from 'react-router-dom';

import { createReplayAttachment } from './utils/deferredReplay.mjs';
import { browserHomepageBootCandidate } from './i18n/homepageBoot.mjs';
import { clinicTelemetryPrivate, clinicPrivateTransport, clinicReference, registerClinicRecordingStop } from './utils/clinicPrivacy.mjs';

const dsn = import.meta.env.VITE_SENTRY_DSN;

// H8c: scrub sensitive query params (auth/impersonation/reset tokens) from
// every URL Sentry captures. Tokens in ?token= / ?code= must never leave the
// browser inside an error report.
const SENSITIVE_QUERY_PARAMS = new Set([
  'token', 'access_token', 'accesstoken', 'refresh_token', 'refreshtoken',
  'code', 'otp', 'password', 'reset_token', 'mfa_token', 'mfatoken',
  'exchange_code', 'guest_token', 'guesttoken',
]);

function scrubUrl(raw) {
  if (typeof raw !== 'string' || !raw) return raw;
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'https://oxsteed.com';
    const url = new URL(raw, base);
    let changed = false;
    for (const key of Array.from(url.searchParams.keys())) {
      if (SENSITIVE_QUERY_PARAMS.has(key.toLowerCase())) {
        url.searchParams.set(key, '[REDACTED]');
        changed = true;
      }
    }
    return changed ? url.toString() : raw;
  } catch {
    return raw;
  }
}

function scrubEvent(event) {
  if (clinicTelemetryPrivate() || clinicReference(event?.request?.url) || clinicReference(event?.transaction)) return null;
  try {
    // FRONTEND-1D: Axios 400s are client validation failures (bad login
    // input, unchecked terms, etc.) — expected user behavior, not app
    // errors. Drop them so they don't spam Sentry.
    const values = event?.exception?.values || [];
    for (const value of values) {
      if (typeof value?.value === 'string' && /status code 400\b/.test(value.value)) {
        return null;
      }
    }
    if (event?.request?.url) event.request.url = scrubUrl(event.request.url);
    for (const breadcrumb of event?.breadcrumbs?.values || []) {
      if (breadcrumb?.data?.url) breadcrumb.data.url = scrubUrl(breadcrumb.data.url);
      if (typeof breadcrumb?.message === 'string' && breadcrumb.message.includes('?')) {
        breadcrumb.message = scrubUrl(breadcrumb.message);
      }
    }
    for (const value of event?.exception?.values || []) {
      if (typeof value?.value === 'string' && value.value.includes('?')) {
        value.value = scrubUrl(value.value);
      }
    }
  } catch {
    // Scrubbing must never break error reporting.
  }
  return event;
}

if (!dsn) {
  // No-op when DSN unset (local dev without Sentry)
} else {
  const apiBase = import.meta.env.VITE_API_URL || '';
  const tracePropagationTargets = ['localhost', '127.0.0.1'];
  if (apiBase.startsWith('http')) {
    tracePropagationTargets.push(apiBase);
  }

  const clinicInitial = clinicTelemetryPrivate();
  const deferPublicReplay = !clinicInitial && Boolean(browserHomepageBootCandidate());
  const recorder = createReplayAttachment({
    blocked: clinicTelemetryPrivate,
    load: () => import('./utils/maskedReplay'),
    add: replay => Sentry.addIntegration(replay),
  });
  // This callback is installed before React mounts; the route gate waits
  // for stop() and cannot expose any clinic data if it fails.
  registerClinicRecordingStop(recorder.stop);
  Sentry.init({
    dsn,
    transport: options => clinicPrivateTransport(Sentry.makeFetchTransport(options)),
    environment: import.meta.env.MODE,
    release: import.meta.env.VITE_SENTRY_RELEASE || import.meta.env.VITE_APP_VERSION || undefined,

    // Skill default is true; keep false unless explicitly enabled (privacy)
    sendDefaultPii: import.meta.env.VITE_SENTRY_SEND_DEFAULT_PII === 'true',

    integrations: [
      Sentry.browserTracingIntegration(),
      Sentry.reactRouterV6BrowserTracingIntegration({
        useEffect: React.useEffect,
        useLocation,
        useNavigationType,
        createRoutesFromChildren,
        matchRoutes,
      }),
    ],

    tracesSampleRate: import.meta.env.PROD ? 0.2 : 1.0,
    tracePropagationTargets,

    // H8c: redact tokens from captured URLs (impersonation ?token=, reset
    // links, OTP codes) before they leave the browser.
    beforeSend: scrubEvent,
    beforeSendTransaction: scrubEvent,
    beforeBreadcrumb: breadcrumb => clinicTelemetryPrivate()
      || clinicReference(breadcrumb?.data?.url) || clinicReference(breadcrumb?.data?.to)
      || clinicReference(breadcrumb?.data?.from) ? null : breadcrumb,

    replaysSessionSampleRate: clinicInitial ? 0 : 0.1,
    replaysOnErrorSampleRate: clinicInitial ? 0 : 1.0,
  });
  // Error reporting/tracing is already installed. The optional Replay SDK
  // must not enter the critical bundle or capture a loading/auth shell.
  const attachReplay = recorder.attach;
  if (deferPublicReplay) {
    const afterPaint = () => {
      if (window.requestIdleCallback) window.requestIdleCallback(attachReplay, { timeout: 3000 });
      else window.setTimeout(attachReplay, 0);
    };
    window.addEventListener('oxsteed:homepage-painted', afterPaint, { once: true });
    window.addEventListener('oxsteed:auth-form-painted', afterPaint, { once: true });
    // A visitor may leave before the form or hero mounts.
    window.setTimeout(() => {
      // Do not start recording a slow guest loading shell; the real paint
      // signal still owns its recorder. A different route can opt back in.
      if (!['/', '/login', '/join'].includes(window.location.pathname)) attachReplay();
    }, 10000);
  } else if (!clinicInitial) {
    attachReplay();
  }
}
