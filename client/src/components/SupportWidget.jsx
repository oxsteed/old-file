import { useState, useEffect, useRef, useCallback, useContext } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import api from '../api/axios';
import { useTranslation } from 'react-i18next';
import SpeechToTextInput from './SpeechToTextInput';
import SupportLauncher from './SupportLauncher';
import { useCapabilities } from '../hooks/useCapabilities';
import { useIsMobile } from '../hooks/useIsMobile';
import { useAuth } from '../context/AuthContext';
import {
  chatHistoryKey,
  chatStorageScope,
  clearEscalation,
  ensureEscalationRequest,
  pruneSupportChatStorage,
  readEscalation,
  writeEscalation,
} from '../lib/supportChatStorage';
import { createMessageRequestId } from '../lib/messageRequestId';
import {
  SUPPORT_CHAT_MAX_IMAGE_BYTES,
  SUPPORT_CHAT_PATH,
  canLeaveSupportSurface,
  formatTicketNumberForCopy,
  isFocusInside,
  isSupportChatPath,
  mergeIncomingSupportMessage,
  prepareRetry,
  sendErrorMessageKey,
  supportChatBackTarget,
} from './supportWidgetState';
import {
  FEEDBACK_REASONS,
  actionLabel,
  actionStatusKey,
  buildGuestHandoffPrefill,
  confirmErrorState,
  dismissNudge,
  focusableWithin,
  isRenderableAction,
  latestReplyId,
  latestUserImage,
  markNudgeShown,
  mergeServerThread,
  nextFeedback,
  pickNudge,
  runActionPlan,
  trapFocus,
} from './supportChatActionState';
import { CookieConsentContext } from '../context/CookieConsentContext';
import { displayRoute, displayRoutesInText, linkSegments, siteHost } from './supportChatLinks';

// History lives under a per-user (or guest) key; see lib/supportChatStorage.
const MAX_HISTORY = 40;
// Server-side context window for /chat/message: never send more than this.
const MAX_CONTEXT_MESSAGES = 12;
// Proactive auto-open dismissals are remembered so the widget never nags twice.
const PROACTIVE_DISMISS_KEY = 'oxsteed_support_proactive_dismissed';

// Pages that get the proactive auto-open trigger after 45s
const PROACTIVE_PATHS = ['/post-job', '/helpers'];
const PROACTIVE_DELAY_MS = 45_000;
const PROACTIVE_RETRY_DELAY_MS = 15_000;

/** Public helper profile `/helpers/:uuid` — page has built-in chat; hide floating widget */
function isHelperPublicProfilePath(pathname) {
  return /^\/helpers\/[^/]+\/?$/.test(pathname || '');
}

function formatTime(iso, locale) {
  const d = new Date(iso);
  return d.toLocaleTimeString(locale || undefined, { hour: 'numeric', minute: '2-digit' });
}

function loadHistory(storageKey) {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    return parsed;
  } catch { return null; }
}

function saveHistory(storageKey, msgs) {
  try {
    // Gap #3: image data URLs are display-only; persisting them would blow
    // the localStorage quota, so they are stripped from saved history.
    const slim = msgs.slice(-MAX_HISTORY).map(({ image, ...rest }) => rest);
    localStorage.setItem(storageKey, JSON.stringify(slim));
  } catch { /* storage full */ }
}

// ── 1. Markdown renderer (no dangerouslySetInnerHTML) ─────────────────────────
// Also linkifies site routes (/post-job, oxsteed.com/post-job and
// https://<this host>/...) and external URLs in AI answers. Internal links show
// the full address without the scheme ("oxsteed.com/post-job", or the staging
// host) and route through the SPA navigator instead of a full reload. Link text
// is bidi-isolated LTR so it reads correctly inside Arabic sentences.
const LINK_CLASS = 'text-orange-400 underline underline-offset-2 hover:text-orange-300 break-all';

function RouteText({ children }) {
  return <bdi dir="ltr">{children}</bdi>;
}

/** A single internal route shown as its full site address (nudges, action cards). */
function RouteLink({ path, onNav }) {
  const href = linkSegments(path, { host: siteHost() }).find((seg) => seg.type === 'internal')?.path;
  if (!href) return null;
  return (
    <a
      href={href}
      onClick={(e) => { e.preventDefault(); onNav(href); }}
      className={`${LINK_CLASS} text-xs`}
    >
      <RouteText>{displayRoute(href, siteHost())}</RouteText>
    </a>
  );
}

function renderLinks(text, prefix, onInternalNav, nextKey) {
  return linkSegments(text, { host: siteHost() }).map((seg) => {
    if (seg.type === 'text') return seg.text;
    const key = `${prefix}-l${nextKey()}`;
    if (seg.type === 'external') {
      return (
        <a key={key} href={seg.href} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
          <RouteText>{seg.display}</RouteText>
        </a>
      );
    }
    return (
      <a
        key={key}
        href={seg.path}
        onClick={(e) => {
          e.preventDefault();
          if (onInternalNav) onInternalNav(seg.path);
          else window.location.assign(seg.path);
        }}
        className={LINK_CLASS}
      >
        <RouteText>{seg.display}</RouteText>
      </a>
    );
  });
}

function renderInline(text, prefix = '', onInternalNav) {
  const parts = [];
  const regex = /(\*\*(.+?)\*\*|\*(.+?)\*|`(.+?)`)/g;
  let last = 0;
  let m;
  let k = 0;
  const nextKey = () => k++;
  const pushPlain = (s) => { if (s) parts.push(...renderLinks(s, prefix, onInternalNav, nextKey)); };
  while ((m = regex.exec(text)) !== null) {
    if (m.index > last) pushPlain(text.slice(last, m.index));
    if (m[2] !== undefined) {
      const key = `${prefix}-b${k++}`;
      parts.push(
        <strong key={key} className="font-semibold text-white">
          {renderInline(m[2], `${key}-inline`, onInternalNav)}
        </strong>
      );
    } else if (m[3] !== undefined) {
      const key = `${prefix}-i${k++}`;
      parts.push(<em key={key}>{renderInline(m[3], `${key}-inline`, onInternalNav)}</em>);
    } else if (m[4] !== undefined) {
      parts.push(<code key={`${prefix}-c${k++}`} className="px-1 py-0.5 bg-gray-700/80 rounded text-orange-300 text-xs font-mono">{m[4]}</code>);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) pushPlain(text.slice(last));
  return parts;
}

function renderMarkdown(text, onInternalNav) {
  if (!text) return null;
  const lines = text.split('\n');
  const result = [];
  let bullets = [];
  let bulletIdx = 0;

  const flushBullets = (key) => {
    if (!bullets.length) return;
    result.push(
      <ul key={`ul-${key}`} className="list-disc list-inside space-y-0.5 my-1 ms-0.5">
        {bullets.map((item, i) => (
          <li key={i} className="leading-relaxed">{renderInline(item, `b${key}-${i}`, onInternalNav)}</li>
        ))}
      </ul>
    );
    bullets = [];
    bulletIdx++;
  };

  lines.forEach((line, idx) => {
    const bulletM = line.match(/^[-*•]\s+(.+)/);
    if (bulletM) {
      bullets.push(bulletM[1]);
      return;
    }
    flushBullets(idx);
    if (line.trim() === '') {
      if (result.length > 0) result.push(<br key={`br-${idx}`} />);
    } else {
      result.push(
        <span key={`ln-${idx}`} className="block leading-relaxed">
          {renderInline(line, `ln-${idx}`, onInternalNav)}
        </span>
      );
    }
  });
  flushBullets('end');

  return <>{result}</>;
}

// ── 9. Notification ping (Web Audio API) ──────────────────────────────────────
function playPing() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(440, ctx.currentTime + 0.15);
    gain.gain.setValueAtTime(0.2, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.4);
  } catch { /* AudioContext unavailable */ }
}

// ── 10. Export transcript ─────────────────────────────────────────────────────
function exportTranscript(messages, locale, labels) {
  const lines = messages.map(m => {
    const who = m.role === 'user' ? labels.you : labels.assistant;
    const time = new Date(m.ts).toLocaleString(locale || undefined);
    return `[${time}] ${who}:\n${displayRoutesInText(m.content || '', { host: siteHost() })}`;
  });
  const text = `${labels.title}\n${labels.exported}: ${new Date().toLocaleString(locale || undefined)}\n${'─'.repeat(40)}\n\n${lines.join('\n\n')}`;
  const blob = new Blob([text], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `oxsteed-support-${Date.now()}.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ── Main widget ───────────────────────────────────────────────────────────────
// Item 12: one conversation, two surfaces. The panel (default) and the
// full page at /support/chat share this component, the per-user history
// key and the server thread, so expanding never starts a new chat.
function AISupportWidget({ storageScope, signedIn, initialRequest, variant = 'panel' }) {
  const isPage = variant === 'page';
  const storageKey = chatHistoryKey(storageScope);
  const location = useLocation();
  const isMediaPage = /^\/media(?:\/|$)/.test(location.pathname);
  const hideOnHelperProfile = isHelperPublicProfilePath(location.pathname);
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();

  // 8. Welcome-back: show different greeting if prior history exists
  const [existingHistory] = useState(() => loadHistory(storageKey));
  const initialMsg = existingHistory
    ? { role: 'assistant', content: t('supportWidget.welcomeBack'), ts: new Date().toISOString() }
    : { role: 'assistant', content: t('supportWidget.aiGreeting'), ts: new Date().toISOString() };

  const [open,         setOpen]         = useState(isPage || Boolean(initialRequest));
  const [minimized,    setMinimized]    = useState(false);
  const [messages,     setMessages]     = useState(() => existingHistory || [initialMsg]);
  const [input,        setInput]        = useState(() => (typeof location.state?.supportDraft === 'string' ? location.state.supportDraft : ''));
  const [loading,      setLoading]      = useState(false);
  const [copied,       setCopied]       = useState(null);
  const [unread,       setUnread]       = useState(0);
  // Mobile/PWA M8: one shared 1024px breakpoint (useIsMobile) drives the
  // fullscreen chat and the FAB colour; the old private <640px check is gone.
  const isMobile = useIsMobile();
  // Gap #3: one image may ride along with the next message.
  const [pendingImage, setPendingImage] = useState(null);
  const [imageError,   setImageError]   = useState(null);
  const fileInputRef = useRef(null);
  // Item 8: voice input through SpeechToTextInput (browser Web Speech).
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [voiceError, setVoiceError] = useState(null);
  const webSpeechSupported = typeof window !== 'undefined'
    && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  // Gap #8: one-click handoff state. The handoff record (idempotency key and
  // ticket number) survives reloads, so one conversation opens one ticket.
  const [escalating,   setEscalating]   = useState(false);
  // Slice C item 29 (G18-A6): callback request form state. In-app first;
  // phone only when the user asks. No phone-call integration: this is
  // the request, the agent queue, and the record.
  const [callbackOpen, setCallbackOpen] = useState(false);
  const [callbackPhone, setCallbackPhone] = useState('');
  const [callbackWindow, setCallbackWindow] = useState('');
  const [callbackChannel, setCallbackChannel] = useState('in_app');
  const [callbackTimezone, setCallbackTimezone] = useState(() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
  });
  const [callbackSubmitting, setCallbackSubmitting] = useState(false);
  const [callbackDone, setCallbackDone] = useState(false);
  const [callbackError, setCallbackError] = useState(null);

  const handleSubmitCallback = async (e) => {
    e.preventDefault();
    if (callbackPhone.trim().length < 7 || callbackWindow.trim().length < 3) {
      setCallbackError(t('supportWidget.callbackInvalid'));
      return;
    }
    setCallbackSubmitting(true);
    setCallbackError(null);
    try {
      await api.post('/support/callbacks', {
        phone: callbackPhone.trim(),
        timezone: callbackTimezone,
        requested_window: callbackWindow.trim(),
        channel: callbackChannel,
      });
      setCallbackDone(true);
      setCallbackPhone('');
      setCallbackWindow('');
    } catch (err) {
      setCallbackError(err.response?.data?.error || t('supportWidget.callbackFailed'));
    } finally {
      setCallbackSubmitting(false);
    }
  };
  const [escalation,   setEscalation]   = useState(() => readEscalation(storageScope));
  // Gap #7: suggestion chips follow the page instead of one-size-fits-all.
  const SUGGESTION_KEYS_BY_PATH = [
    { match: (p) => p.startsWith('/post-job'), keys: ['suggestionPostJob', 'suggestionBidding', 'suggestionPayments'] },
    { match: (p) => p.startsWith('/jobs') || p.startsWith('/my-bids'), keys: ['suggestionBidding', 'suggestionHelper', 'suggestionDispute'] },
    { match: (p) => p.startsWith('/helpers'), keys: ['suggestionHelper', 'suggestionBidding', 'suggestionPayments'] },
    { match: (p) => p.startsWith('/wallet') || p.startsWith('/oxsteed-credit') || p.startsWith('/statements') || p.startsWith('/invoices'), keys: ['suggestionPayments', 'suggestionCredit', 'suggestionDispute'] },
    { match: (p) => p.startsWith('/disputes'), keys: ['suggestionDispute', 'suggestionPayments', 'suggestionHelper'] },
    { match: (p) => p.startsWith('/verify-identity'), keys: ['suggestionHelper', 'suggestionDispute', 'suggestionPayments'] },
  ];
  const suggestions = (() => {
    const path = location.pathname || '';
    const hit = SUGGESTION_KEYS_BY_PATH.find((s) => s.match(path));
    const keys = hit
      ? hit.keys
      : ['suggestionPostJob', 'suggestionPayments', 'suggestionHelper', 'suggestionCredit', 'suggestionDispute', 'suggestionBidding'];
    return keys.map((k) => t(`supportWidget.${k}`));
  })();
  const transcriptLabels = {
    title: t('supportWidget.transcriptTitle'),
    exported: t('supportWidget.transcriptExported'),
    you: t('supportWidget.transcriptYou'),
    assistant: t('supportWidget.transcriptAssistant'),
  };

  // Close floating widget when navigating to a helper profile (in-page chat replaces it)
  useEffect(() => {
    if (!hideOnHelperProfile) return;
    setOpen(false);
    setMinimized(false);
    setUnread(0);
  }, [hideOnHelperProfile]);

  const endRef      = useRef(null);
  const inputRef    = useRef(null);
  const atBottomRef = useRef(true);
  const scrollRef   = useRef(null);
  // One-shot Learn guide context: set by the `oxsteed:open-support` event when
  // the Learn page prefills the composer. Consumed by the next send so the
  // server can serve the cached per-guide AI answer.
  const guideHelpRef  = useRef(null);
  const windowFocused     = useRef(true);
  const proactiveTriggered = useRef(false);

  // 9. Track window focus for notification ping
  useEffect(() => {
    const onFocus = () => { windowFocused.current = true; };
    const onBlur  = () => { windowFocused.current = false; };
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur',  onBlur);
    return () => { window.removeEventListener('focus', onFocus); window.removeEventListener('blur', onBlur); };
  }, []);

// ── 7. Proactive trigger on /post-job and /helpers after 45 seconds ──
// Dismissals are remembered in localStorage so the widget never nags twice.
function isProactiveDismissed() {
  try { return localStorage.getItem(PROACTIVE_DISMISS_KEY) === '1'; } catch { return false; }
}
function markProactiveDismissed() {
  try { localStorage.setItem(PROACTIVE_DISMISS_KEY, '1'); } catch { /* storage unavailable */ }
}

  // Gap #6: the proactive nudge only fires when the user is genuinely idle.
  // Any recent interaction, or focus in a form field, means they are busy
  // (often mid-form on /post-job) and the widget stays quiet. Skipped cycles
  // do not count as dismissals; the nudge simply waits for a quiet moment.
  const lastActivityRef = useRef(Date.now());
  useEffect(() => {
    const bump = () => { lastActivityRef.current = Date.now(); };
    const events = ['keydown', 'pointerdown', 'touchstart', 'wheel', 'scroll'];
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    return () => events.forEach((e) => window.removeEventListener(e, bump));
  }, []);

  // 7. Proactive trigger on /post-job and /helpers after 45 seconds
  useEffect(() => {
    const path = location.pathname;
    if (isPage || isHelperPublicProfilePath(path)) return;
    const isMatch = PROACTIVE_PATHS.some(p => path.startsWith(p));
    if (!isMatch || proactiveTriggered.current || open || isProactiveDismissed()) return;

    let timer;
    const schedule = (delay) => {
      timer = setTimeout(() => {
        if (proactiveTriggered.current || open || isProactiveDismissed()) return;
        const activeEl = document.activeElement;
        const inForm = activeEl && /^(INPUT|TEXTAREA|SELECT)$/.test(activeEl.tagName);
        const idleMs = Date.now() - lastActivityRef.current;
        // Busy or mid-form: defer instead of losing the nudge for this visit.
        if (inForm || idleMs < 30000) {
          schedule(PROACTIVE_RETRY_DELAY_MS);
          return;
        }
        proactiveTriggered.current = true;
        markProactiveDismissed();
        const msg = path.startsWith('/post-job')
          ? t('supportWidget.proactivePostJob')
          : t('supportWidget.proactiveHelpers');
        setMessages(prev => [...prev, { role: 'assistant', content: msg, ts: new Date().toISOString() }]);
        setOpen(true);
        setMinimized(false);
      }, delay);
    };
    schedule(PROACTIVE_DELAY_MS);

    return () => clearTimeout(timer);
  }, [open, location.pathname, t]);

  // Persist history under this user's (or the guest) key.
  useEffect(() => { saveHistory(storageKey, messages); }, [storageKey, messages]);

  // Item 12 continuity backstop: an incoming reply is written straight to
  // the shared history key and announced, so if its surface unmounted
  // mid-request (browser back, route change) the reply still lands in
  // whichever surface is mounted now, exactly once. The expand/back
  // controls are also disabled while a request is in flight, so the
  // normal path never needs this.
  const persistIncomingMessage = useCallback((message) => {
    const stored = loadHistory(storageKey) || [];
    saveHistory(storageKey, mergeIncomingSupportMessage(stored, message));
    try {
      window.dispatchEvent(new CustomEvent('oxsteed:support-history', {
        detail: { storageKey, message },
      }));
    } catch { /* announcement is best-effort; storage already holds it */ }
    setMessages((prev) => mergeIncomingSupportMessage(prev, message));
  }, [storageKey]);

  useEffect(() => {
    const handler = (event) => {
      if (event?.detail?.storageKey !== storageKey) return;
      const message = event.detail.message;
      if (message) setMessages((prev) => mergeIncomingSupportMessage(prev, message));
    };
    window.addEventListener('oxsteed:support-history', handler);
    return () => window.removeEventListener('oxsteed:support-history', handler);
  }, [storageKey]);

  // Item 10: signed-in users see the conversation the assistant remembers
  // (server thread), e.g. after switching devices. Local history is kept
  // when it already contains every saved turn. Clear deletes both.
  useEffect(() => {
    if (!signedIn) return undefined;
    let cancelled = false;
    Promise.resolve()
      .then(() => api.get('/chat/support-thread'))
      .then(({ data }) => {
        if (cancelled) return;
        setMessages((prev) => {
          const merged = mergeServerThread(prev, data?.messages, {
            role: 'assistant', content: t('supportWidget.welcomeBack'), ts: new Date().toISOString(),
          });
          return merged || prev;
        });
      })
      .catch(() => { /* memory is best-effort */ });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, storageScope]);

  // Item 9: proactive nudges from the user's own state (failed payment,
  // dispute waiting on them, stalled verification, job with no bids). At
  // most one per day per user on this device, each dismissible for good.
  // Uses functional storage only, so it never depends on analytics consent.
  useEffect(() => {
    if (!signedIn) return undefined;
    let cancelled = false;
    Promise.resolve()
      .then(() => api.get('/chat/nudges'))
      .then(({ data }) => {
        if (cancelled) return;
        const nudge = pickNudge(data?.nudges, { storage: window.localStorage, scope: storageScope });
        if (!nudge) return;
        markNudgeShown({ storage: window.localStorage, scope: storageScope });
        setMessages(prev => (prev.some(m => m.nudge?.key === nudge.key) ? prev : [...prev, {
          role: 'assistant',
          content: t(`supportWidget.nudge_${nudge.trigger}`, { days: nudge.days ?? 3 }),
          ts: new Date().toISOString(),
          nudge,
        }]));
        setUnread(n => n + 1);
      })
      .catch(() => { /* nudges are optional */ });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, storageScope]);

  const handleDismissNudge = useCallback((key) => {
    dismissNudge(key, { storage: window.localStorage, scope: storageScope });
    setMessages(prev => prev.filter(m => m.nudge?.key !== key));
  }, [storageScope]);

  // Drop the unscoped pre-fix history (it may belong to anyone) and, once
  // signed in, the guest bucket left by the signed-out session.
  useEffect(() => { pruneSupportChatStorage(storageScope); }, [storageScope]);

  // Custom open event from other components. The event may carry a
  // `detail.prefill` string (e.g. the Learn page's per-step support prompt);
  // it fills the composer only when the user has not already typed something.
  useEffect(() => {
    const handler = (event) => {
      if (!isPage && isHelperPublicProfilePath(window.location.pathname)) return;
      const prefill = event?.detail?.prefill;
      if (typeof prefill === 'string' && prefill.trim()) {
        setInput((prev) => (prev && prev.trim() ? prev : prefill));
      }
      // Remember the Learn guide context for the next send only. The server
      // uses it to serve the cached per-guide AI answer from Redis.
      if (event?.detail?.guide_id) {
        guideHelpRef.current = {
          prefill: typeof prefill === 'string' ? prefill : '',
          guide_id: event.detail.guide_id,
          step: event.detail.step ?? 0,
        };
      }
      setOpen(true); setMinimized(false); setUnread(0);
    };
    if (initialRequest) handler({detail:initialRequest});
    window.addEventListener('oxsteed:open-support', handler);
    return () => window.removeEventListener('oxsteed:open-support', handler);
  }, []);

  // Auto-scroll when near bottom
  useEffect(() => {
    if (atBottomRef.current) endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }, []);

  // Focus input when chat opens
  useEffect(() => {
    if (open && !minimized) {
      setTimeout(() => inputRef.current?.focus(), 50);
      setUnread(0);
    }
  }, [open, minimized]);

  // Escape closes the chat only while focus is inside the widget, so Escape
  // in another dialog, menu or field on the page never closes it as well.
  const panelRef = useRef(null);
  useEffect(() => {
    const handler = (e) => {
      if (!isPage && e.key === 'Escape' && open && isFocusInside(panelRef.current, e.target)) {
        markProactiveDismissed();
        setOpen(false);
        return;
      }
      // Item 8: Tab and Shift+Tab stay inside the open dialog.
      if (!isPage && e.key === 'Tab' && open && !minimized && isFocusInside(panelRef.current, e.target)) {
        trapFocus(e, focusableWithin(panelRef.current), document.activeElement);
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, minimized, isPage]);

  // Item 8: focus returns to whatever opened the chat (usually the FAB).
  const returnFocusRef = useRef(null);
  useEffect(() => {
    if (open) {
      const active = document.activeElement;
      if (active && active !== document.body && !isFocusInside(panelRef.current, active)) returnFocusRef.current = active;
      return undefined;
    }
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    if (target && typeof target.focus === 'function' && document.contains(target)) {
      setTimeout(() => target.focus(), 0);
    }
    return undefined;
  }, [open]);

  // Item 3: the escalation page opens with this conversation prefilled, so
  // a guest (or anyone using the header button) never retypes it.
  const escalationState = useCallback(() => ({
    from: 'support_chat',
    prefillMessage: buildGuestHandoffPrefill(messages, {
      header: t('supportWidget.handoffPrefillHeader'),
      // Raw {{page}} placeholder: the helper fills in the full site address.
      pageLabel: t('supportWidget.handoffPrefillPage', { page: '{{page}}', interpolation: { escapeValue: false } }),
      recentLabel: t('supportWidget.handoffPrefillRecent'),
      you: t('supportWidget.transcriptYou'),
      assistant: t('supportWidget.transcriptAssistant'),
      page: window.location.pathname,
      host: siteHost(),
    }),
  }), [messages, t]);

  // Navigate to escalation page
  const handleEscalate = useCallback(() => {
    // If already on the escalation page, just close the chat like the X does.
    if (location.pathname === '/support/escalation') {
      markProactiveDismissed();
      setOpen(false);
      return;
    }
    navigate('/support/escalation', { state: escalationState() });
  }, [navigate, location.pathname, escalationState]);

  // Item 12: expand the panel into the full page (and back) without losing
  // the conversation. History is flushed to the shared per-user key first;
  // the unsent draft rides in route state both ways.
  const handleExpandToFullPage = useCallback(() => {
    // Switching surfaces unmounts this one; never strand an in-flight
    // reply or escalation on it.
    if (!canLeaveSupportSurface({ loading, escalating })) return;
    saveHistory(storageKey, messages);
    navigate(SUPPORT_CHAT_PATH, {
      state: { from: `${location.pathname}${location.search}`, supportDraft: input },
    });
  }, [storageKey, messages, navigate, location.pathname, location.search, input, loading, escalating]);

  const handleBackFromFullPage = useCallback(() => {
    if (!canLeaveSupportSurface({ loading, escalating })) return;
    saveHistory(storageKey, messages);
    navigate(supportChatBackTarget(location.state), { state: { supportDraft: input } });
  }, [storageKey, messages, navigate, location.state, input, loading, escalating]);

  // Gap #8: one-click handoff that carries the transcript. Signed-in users
  // get a ticket instantly; guests fall back to the escalation page.
  const handleChatEscalation = useCallback(async () => {
    if (escalating) return false;
    // Guests cannot open a ticket from here: hand the transcript to the
    // escalation page instead of losing it.
    const fromReplyId = latestReplyId(messages);
    if (!signedIn) {
      // Item 5: count the guest handoff for the reply it followed.
      if (fromReplyId) api.post('/chat/feedback', { reply_id: fromReplyId, handoff_followed: true }).catch(() => {});
      navigate('/support/escalation', { state: escalationState() });
      return true;
    }
    const handedOffMessage = (ticketNumber) => ({
      role: 'assistant',
      content: ticketNumber
        ? t('supportWidget.escalatedWithTicket', { ticketNumber: formatTicketNumberForCopy(ticketNumber) })
        : t('supportWidget.escalated'),
      ts: new Date().toISOString(),
    });
    // Already handed off: repeat the ticket number instead of opening another.
    if (escalation?.ticketNumber) {
      persistIncomingMessage(handedOffMessage(escalation.ticketNumber));
      return true;
    }
    setEscalating(true);
    // Persisted before the request so a reload or retry reuses the same key.
    const record = ensureEscalationRequest(storageScope, createMessageRequestId);
    setEscalation(record);
    try {
      const transcript = messages
        .filter(m => !m.handoff && !m.isError)
        .slice(-20)
        .map(m => ({ role: m.role, content: displayRoutesInText(String(m.content || ''), { host: siteHost() }).slice(0, 1500) }));
      const { data } = await api.post('/support/chat-escalation', {
        subject: `Chat escalation from ${window.location.pathname}`,
        transcript,
        page: window.location.pathname,
        // Item 3: the newest screenshot from this chat rides along (≤2 MB).
        image: latestUserImage(messages) || undefined,
        reply_id: fromReplyId || undefined,
        clientRequestId: record.requestId,
        sender_language: i18n.language || localStorage.getItem('oxs:language') || 'en',
      });
      const ticketNumber = data?.ticket_number ?? null;
      const next = { ...record, ticketNumber };
      writeEscalation(storageScope, next);
      setEscalation(next);
      persistIncomingMessage(handedOffMessage(ticketNumber));
      return true;
    } catch (err) {
      if (err?.response?.status === 401) {
        navigate('/support/escalation', { state: escalationState() });
        return true;
      }
      persistIncomingMessage({
        role: 'assistant',
        content: t('supportWidget.escalateFailed'),
        ts: new Date().toISOString(),
        isError: true,
      });
      return false;
    } finally {
      setEscalating(false);
    }
  }, [messages, escalating, escalation, storageScope, navigate, t, i18n.language, signedIn, escalationState, persistIncomingMessage]);

  // Item 4: confirm-card actions. The server re-checks ownership/state on
  // confirm and returns the existing endpoint to call with this session;
  // the outcome is reported back for the audit log.
  // Optional: the widget also renders in harnesses without the provider.
  const cookieConsent = useContext(CookieConsentContext);
  const openCookiePreferences = cookieConsent?.openSettings;
  const setActionState = useCallback((actionId, actionState) => {
    setMessages(prev => prev.map(m => (m.action?.id === actionId ? { ...m, actionState } : m)));
  }, []);
  const handleConfirmAction = useCallback(async (action) => {
    if (!isRenderableAction(action)) return;
    setActionState(action.id, 'running');
    let plan;
    try {
      const { data } = await api.post(`/chat/actions/${encodeURIComponent(action.id)}/confirm`);
      plan = data?.plan;
    } catch (err) {
      setActionState(action.id, confirmErrorState(err));
      return;
    }
    const outcome = await runActionPlan(plan, {
      api,
      navigate,
      openCookiePreferences: () => openCookiePreferences?.(),
      handoff: () => handleChatEscalation(),
    });
    setActionState(action.id, outcome.ok ? 'done' : 'failed');
    api.post(`/chat/actions/${encodeURIComponent(action.id)}/result`, {
      ok: outcome.ok,
      status_code: outcome.statusCode ?? undefined,
    }).catch(() => { /* audit is best-effort from the client */ });
  }, [navigate, openCookiePreferences, handleChatEscalation, setActionState]);
  const handleDismissAction = useCallback((action) => {
    if (!isRenderableAction(action)) return;
    setActionState(action.id, 'dismissed');
    api.post(`/chat/actions/${encodeURIComponent(action.id)}/dismiss`).catch(() => {});
  }, [setActionState]);

  // Gap #3: attach a screenshot or photo to the next message.
  const handleImageSelect = useCallback((e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/^image\/(png|jpe?g|webp)$/.test(file.type) || file.size > SUPPORT_CHAT_MAX_IMAGE_BYTES) {
      setImageError(t('supportWidget.imageTooLarge'));
      return;
    }
    setImageError(null);
    const reader = new FileReader();
    reader.onload = () => setPendingImage(String(reader.result));
    reader.onerror = () => setImageError(t('supportWidget.imageTooLarge'));
    reader.readAsDataURL(file);
  }, [t]);

  const send = useCallback(async (text, isRetry = false) => {
    if (loading) return;

    let updated;
    let outgoingImage;
    let guideHelpPayload = {};
    if (isRetry) {
      // 5. Retry re-sends the failed message (and its image) in place: only
      // the error bubble is removed, so the user turn is never duplicated
      // and the server's repeated-question handoff signal is not tripped.
      const retry = prepareRetry(messages);
      if (!retry) return;
      updated = retry.base;
      outgoingImage = retry.failedUser.image || null;
    } else {
      if (!text.trim() && !pendingImage) return;

      // One-shot Learn guide tag: when this send carries the prefill the Learn
      // page set, tell the server which guide+step it is about so the cached
      // per-guide AI answer can be served instead of calling the provider again.
      // Cleared on every send so follow-up messages are never cached.
      const pendingGuideHelp = guideHelpRef.current;
      guideHelpRef.current = null;
      const trimmed = text.trim() || (pendingImage ? '[image]' : '');
      guideHelpPayload = (
        pendingGuideHelp?.guide_id &&
        pendingGuideHelp.prefill.trim() &&
        trimmed.startsWith(pendingGuideHelp.prefill.trim())
      ) ? { guide_help: { guide_id: pendingGuideHelp.guide_id, step: pendingGuideHelp.step ?? 0 } } : {};

      // Gap #3: the image rides on the dedicated field and renders from the
      // message record; it is never duplicated into the text history.
      outgoingImage = pendingImage;
      const userMsg = { role: 'user', content: trimmed, image: outgoingImage, ts: new Date().toISOString() };
      updated = [...messages, userMsg];
      setInput('');
      setPendingImage(null);
      setImageError(null);
    }

    setMessages(updated);
    setLoading(true);
    atBottomRef.current = true;

    // 4. Page context passed to AI
    const pageContext = {
      path:  window.location.pathname,
      title: document.title,
    };

    try {
      const { data } = await api.post('/chat/message', {
        // Cap the history per turn to the server's context window. The
        // handoff card and error bubbles are UI chrome, not conversation.
        messages:    updated.filter(m => !m.handoff && !m.isError).slice(-MAX_CONTEXT_MESSAGES).map(m => ({ role: m.role, content: m.content })),
        images:      outgoingImage ? [outgoingImage] : undefined,
        pageContext,
        language:    localStorage.getItem('oxs:language') || 'en',
        ...guideHelpPayload,
      });
      const reply = { role: 'assistant', content: data.reply || '', ts: new Date().toISOString() };
      // Item 5: the server's reply id ties thumbs feedback to its log row.
      if (typeof data?.reply_id === 'string') reply.replyId = data.reply_id;
      // Item 4: a server-validated action proposal renders as a confirm card.
      if (isRenderableAction(data?.proposed_action)) {
        reply.action = data.proposed_action;
        reply.actionState = 'proposed';
      }
      persistIncomingMessage(reply);

      // Handoff nudge: the server suggests a human take over. Render a calm
      // inline card linking to the escalation flow. Never auto-redirect, and
      // only ever show one card per conversation.
      if (data?.handoff_suggested === true) {
        if (!messages.some(m => m.handoff)) {
          persistIncomingMessage({
            role: 'assistant',
            content: t('supportWidget.handoffText'),
            ts: new Date().toISOString(),
            handoff: true,
          });
        }
      }

      if (!open || minimized) {
        setUnread(n => n + 1);
        // 9. Play ping when window is not focused
        if (!windowFocused.current) playPing();
      }
    } catch (err) {
      persistIncomingMessage({
        role:      'assistant',
        content:   t(sendErrorMessageKey(err)),
        ts:        new Date().toISOString(),
        isError:   true,
        retryable: true, // 5. Retry re-sends the failed message in place
      });
    } finally {
      setLoading(false);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [messages, loading, open, minimized, pendingImage, t, persistIncomingMessage]);

  const handleSubmit = (e) => { e.preventDefault(); send(input); };

  const appendTranscript = useCallback((text) => {
    const clean = String(text || '').trim();
    if (!clean) return;
    setInput(prev => (prev && prev.trim() ? `${prev.trim()} ${clean}` : clean).slice(0, 1000));
    setVoiceOpen(false);
    setVoiceError(null);
    setTimeout(() => inputRef.current?.focus(), 50);
  }, []);
  // /api/chat/transcribe is still a server stub (utils/speechToText.js), so
  // browsers without Web Speech get no mic rather than a button that fails.
  const voiceAvailable = webSpeechSupported;

  const handleCopy = (content, idx) => {
    navigator.clipboard.writeText(content).then(() => {
      setCopied(idx);
      setTimeout(() => setCopied(null), 2000);
    });
  };

  // 2. Thumbs feedback (item 5): stored per reply; clicking the same thumb
  // again removes it; thumbs-down offers an optional reason.
  const sendFeedback = (replyId, value, reason) => {
    if (!replyId) return;
    api.post('/chat/feedback', { reply_id: replyId, value, ...(reason ? { reason } : {}) })
      .catch(() => { /* non-critical */ });
  };
  const handleFeedback = (idx, value) => {
    const msg = messages[idx];
    const next = nextFeedback(msg?.feedback, value);
    setMessages(prev => prev.map((m, i) => i === idx ? { ...m, feedback: next, feedbackReason: null } : m));
    sendFeedback(msg?.replyId, next);
  };
  const handleFeedbackReason = (idx, reason) => {
    const msg = messages[idx];
    setMessages(prev => prev.map((m, i) => i === idx ? { ...m, feedbackReason: reason } : m));
    sendFeedback(msg?.replyId, 'down', reason);
  };

  const handleClearChat = () => {
    const fresh = [{ ...initialMsg, ts: new Date().toISOString() }];
    setMessages(fresh);
    saveHistory(storageKey, fresh);
    // A cleared conversation is a new conversation: its handoff opens a new ticket.
    clearEscalation(storageScope);
    setEscalation(null);
    // Signed-in users also have server-side memory; clear it so the
    // assistant does not keep using a conversation the user just erased.
    if (signedIn) {
      Promise.resolve()
        .then(() => api.delete('/chat/support-thread'))
        .catch(() => { /* best-effort */ });
    }
  };

  const showSuggestions = messages.length <= 1 && !loading;

  // 6. Mobile full-screen vs desktop popup layout
  const isFullScreen = !isPage && isMobile && open;

  if (!isPage && (hideOnHelperProfile || isSupportChatPath(location.pathname))) return null;

  return (
    <>
      {/* ── FAB ──
        Mobile/PWA M20: no bottom utilities here. The offset lives in
        PwaExperience.css (.fixed[data-pwa-support-launcher], 5.5rem), which
        beats any Tailwind bottom class on specificity. */}
      {!isPage && (!open || !isMobile) && (
        <SupportLauncher
          yieldToPage={!open}
          onClick={() => { setOpen(true); setMinimized(false); setUnread(0); }}
          aria-label={t('supportWidget.openAssistant')}
          className={`${isMediaPage ? 'media-support-launcher ' : ''}fixed end-4 sm:end-6 z-40 flex items-center gap-2 px-3.5 py-3 min-h-[44px] ${isMobile ? 'bg-green-600 hover:bg-green-700 shadow-green-600/20' : 'bg-gray-900 hover:bg-gray-950 shadow-black/30'} text-white rounded-full shadow-md font-semibold text-xs transition-all hover:scale-105 active:scale-95 backdrop-blur-sm`}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>
          </svg>
          {t('supportWidget.askAi')}
          {unread > 0 && !open && (
            <span className="absolute -top-1 -end-1 w-5 h-5 bg-red-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center">
              {unread}
            </span>
          )}
        </SupportLauncher>
      )}

      {/* ── Chat panel ── */}
      {(isPage || open) && (
        <div
          className={isPage
            ? 'flex justify-center w-full h-dvh bg-gray-950'
            : (isMediaPage ? 'media-support-panel ' : '') + (isFullScreen
              ? 'fixed inset-0 z-[55]'
              : 'fixed inset-0 z-[45] flex items-end justify-end p-4 sm:p-6 pointer-events-none'
            )}
          onClick={isPage || isFullScreen ? undefined : (e => { if (e.target === e.currentTarget) { markProactiveDismissed(); setOpen(false); } })}
        >
          <div
            ref={panelRef}
            // Item 8: the panel is a labelled modal dialog with a focus
            // trap. Item 12: the full page is a plain labelled region.
            role={isPage ? 'region' : 'dialog'}
            aria-modal={isPage ? undefined : 'true'}
            aria-labelledby="support-widget-title"
            // Focusable container: a click on non-interactive chat content
            // keeps focus inside the widget, so Escape still closes it.
            tabIndex={-1}
            className={isPage
              // Centered column on desktop, full width on mobile. The
              // gray-900/gray-950 surfaces remap in light mode (index.css),
              // so the page follows the site theme like the panel does.
              ? 'w-full max-w-[760px] h-full bg-gray-900 sm:border-x border-gray-800 flex flex-col focus:outline-none'
              : isFullScreen
              ? 'w-full h-full bg-gray-900 flex flex-col focus:outline-none'
              : 'pointer-events-auto bg-gray-900 border border-gray-700 rounded-2xl shadow-2xl w-full max-w-sm flex flex-col transition-all focus:outline-none'
            }
            style={isPage || isFullScreen ? {} : { maxHeight: minimized ? 'auto' : '82vh' }}
          >
            {/* Header */}
            <div className={`flex items-center justify-between gap-2 px-4 py-3 border-b border-gray-800 flex-shrink-0 ${isPage || isFullScreen ? '' : 'rounded-t-2xl bg-gray-900'}`}>
              <div className="flex items-center gap-2 min-w-0">
                {isPage && (
                  <button
                    type="button"
                    onClick={handleBackFromFullPage}
                    disabled={!canLeaveSupportSurface({ loading, escalating })}
                    className="flex items-center gap-1.5 flex-shrink-0 px-3 py-1.5 rounded-full border border-orange-500/50 bg-orange-500/10 text-orange-400 text-xs font-semibold transition hover:bg-orange-500/20 active:scale-95 disabled:opacity-50 disabled:pointer-events-none"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="rtl:-scale-x-100" aria-hidden="true">
                      <polyline points="15 18 9 12 15 6"/>
                    </svg>
                    {t('supportWidget.backFromFullPage')}
                  </button>
                )}
                <div className={`relative flex-shrink-0 ${isPage ? 'hidden sm:block' : ''}`}>
                  <div className="w-8 h-8 bg-orange-500/20 rounded-full flex items-center justify-center">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-orange-400">
                      <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>
                    </svg>
                  </div>
                  <span className="absolute -bottom-0.5 -end-0.5 w-2.5 h-2.5 rounded-full bg-green-400 border-2 border-gray-900"/>
                </div>
                <div>
                  <p id="support-widget-title" className="font-semibold text-white text-sm leading-none truncate">{t('supportWidget.assistantTitle')}</p>
                  <p className="text-[10px] text-green-400 mt-0.5 truncate">{t('supportWidget.assistantStatus')}</p>
                </div>
              </div>

              <div className="flex items-center gap-1 flex-shrink-0">
                {isPage && (
                  <>
                    <span className="hidden md:inline-flex px-2.5 py-1 rounded-full bg-gray-800 text-[11px] text-gray-500 me-1">
                      <bdi dir="ltr">{displayRoute(SUPPORT_CHAT_PATH, siteHost())}</bdi>
                    </span>
                    <button
                      type="button"
                      onClick={() => handleChatEscalation()}
                      disabled={escalating}
                      className="px-3 py-1.5 rounded-full border border-gray-700 text-xs font-semibold text-gray-300 transition hover:border-orange-500/50 hover:text-orange-400 active:scale-95 disabled:opacity-50"
                    >
                      {escalating ? t('supportWidget.escalating') : t('supportWidget.escalateSpecialist')}
                    </button>
                  </>
                )}
                {/* Keep the human-support path visually distinct from the AI assistant.
                    On the full page the labelled escalate button covers this. */}
                {!isPage && (
                <button
                  onClick={() => handleEscalate()}
                  title={t('supportWidget.contactHuman')}
                  className="p-1.5 text-gray-500 hover:text-orange-400 transition rounded-lg hover:bg-gray-800"
                  aria-label={t('supportWidget.contactHumanAria')}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/>
                    <circle cx="12" cy="7" r="4"/>
                  </svg>
                </button>
                )}

                {/* 10. Export transcript */}
                {messages.length > 1 && (
                  <button
                    onClick={() => exportTranscript(messages, i18n.language, transcriptLabels)}
                    title={t('supportWidget.exportTranscript')}
                    className="p-1.5 text-gray-500 hover:text-gray-300 transition rounded-lg hover:bg-gray-800"
                    aria-label={t('supportWidget.exportTranscript')}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/>
                      <polyline points="7 10 12 15 17 10"/>
                      <line x1="12" y1="15" x2="12" y2="3"/>
                    </svg>
                  </button>
                )}

                {/* Clear */}
                {messages.length > 1 && (
                  <button
                    onClick={handleClearChat}
                    title={t('supportWidget.clearConversation')}
                    className="p-1.5 text-gray-500 hover:text-gray-300 transition rounded-lg hover:bg-gray-800"
                    aria-label={t('supportWidget.clearConversation')}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <polyline points="3 6 5 6 21 6"/>
                      <path d="M19 6l-1 14H6L5 6"/>
                      <path d="M10 11v6M14 11v6"/>
                      <path d="M9 6V4h6v2"/>
                    </svg>
                  </button>
                )}

                {/* Item 12: expand into the full page, beside minimize/close. */}
                {!isPage && (
                  <button
                    type="button"
                    onClick={handleExpandToFullPage}
                    disabled={!canLeaveSupportSurface({ loading, escalating })}
                    title={t('supportWidget.openFullPage')}
                    className="p-1.5 text-gray-500 hover:text-orange-400 transition rounded-lg hover:bg-gray-800 disabled:opacity-50 disabled:pointer-events-none"
                    aria-label={t('supportWidget.openFullPage')}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <polyline points="15 3 21 3 21 9"/>
                      <polyline points="9 21 3 21 3 15"/>
                      <line x1="21" y1="3" x2="14" y2="10"/>
                      <line x1="3" y1="21" x2="10" y2="14"/>
                    </svg>
                  </button>
                )}

                {/* Minimize (desktop only, panel only) */}
                {!isPage && !isMobile && (
                  <button
                    onClick={() => setMinimized(m => !m)}
                    title={minimized ? t('supportWidget.expand') : t('supportWidget.minimize')}
                    className="p-1.5 text-gray-500 hover:text-gray-300 transition rounded-lg hover:bg-gray-800"
                    aria-label={minimized ? t('supportWidget.expandChat') : t('supportWidget.minimizeChat')}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      {minimized
                        ? <polyline points="6 9 12 15 18 9"/>
                        : <polyline points="18 15 12 9 6 15"/>
                      }
                    </svg>
                  </button>
                )}

                {/* Close (panel only; the full page exits via Back) */}
                {!isPage && (
                <button
                  onClick={() => { markProactiveDismissed(); setOpen(false); }}
                  className="p-1.5 text-gray-500 hover:text-white transition rounded-lg hover:bg-gray-800"
                  aria-label={t('supportWidget.closeChat')}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <line x1="18" y1="6" x2="6" y2="18"/>
                    <line x1="6" y1="6" x2="18" y2="18"/>
                  </svg>
                </button>
                )}
              </div>
            </div>

            {/* Body - hidden when minimized */}
            {!minimized && (
              <>
                {/* Messages */}
                <div
                  ref={scrollRef}
                  onScroll={handleScroll}
                  role="log"
                  aria-live="polite"
                  aria-relevant="additions"
                  aria-label={t('supportWidget.messageLog')}
                  className="flex-1 overflow-y-auto px-4 py-3 space-y-4"
                  style={isPage || isFullScreen ? {} : { minHeight: '260px', maxHeight: '52vh' }}
                >
                  {messages.map((m, i) => (
                    <div key={i} className={`flex items-end gap-2 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                      {m.role === 'assistant' && (
                        <div className="w-6 h-6 bg-orange-500/20 rounded-full flex-shrink-0 flex items-center justify-center mb-1">
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-orange-400">
                            <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>
                          </svg>
                        </div>
                      )}

                      <div className={`group relative max-w-[78%] flex flex-col gap-1 ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                        {/* Handoff nudge: calm inline card, never auto-redirects. */}
                        {m.handoff ? (
                          <div className="px-3.5 py-3 rounded-2xl rounded-bl-sm text-sm bg-orange-500/10 border border-orange-500/40">
                            <p className="font-semibold text-orange-300 mb-1">{t('supportWidget.handoffTitle')}</p>
                            <p className="text-gray-300 leading-relaxed mb-2.5">{m.content}</p>
                            <div className="flex items-center gap-2 flex-wrap">
                              <button
                                onClick={() => handleChatEscalation()}
                                disabled={escalating}
                                className="px-3 py-1.5 bg-action hover:bg-action-hover text-on-action rounded-full text-xs font-semibold transition active:scale-95 disabled:opacity-50"
                              >
                                {escalating ? t('supportWidget.escalating') : t('supportWidget.handoffTitle')}
                              </button>
                              <span className="text-[10px] text-gray-600">{formatTime(m.ts, i18n.language)}</span>
                            </div>
                          </div>
                        ) : (
                        <>
                        {/* Bubble (an action-only reply shows just its card) */}
                        {(m.content || m.image || !m.action) && (
                        <div className={`px-3.5 py-3 min-h-[44px] rounded-2xl text-sm ${
                          m.role === 'user'
                            ? 'bg-action text-on-action rounded-br-sm whitespace-pre-wrap leading-relaxed'
                            : m.isError
                            ? 'bg-red-900/40 text-red-200 border border-red-800/50 rounded-bl-sm leading-relaxed'
                            : 'bg-gray-800 text-gray-100 rounded-bl-sm'
                        }`}>
                          {/* Gap #3: attached screenshot renders above the message text. */}
                          {m.role === 'user' && m.image && (
                            <img
                              src={m.image}
                              alt={t('supportWidget.userImageAlt')}
                              className="mb-1.5 max-w-full rounded-lg max-h-40 object-contain bg-black/20"
                            />
                          )}
                          {m.role === 'assistant' && !m.isError
                            ? renderMarkdown(m.content, (path) => navigate(path))
                            : m.content
                          }
                        </div>
                        )}

                        {/* Item 9: state nudge with its record link and a per-trigger dismiss. */}
                        {m.role === 'assistant' && m.nudge && (
                          <div className="flex items-center gap-2 flex-wrap">
                            <RouteLink path={m.nudge.path} onNav={navigate} />
                            <button
                              type="button"
                              onClick={() => navigate(m.nudge.path)}
                              className="px-3 py-1.5 bg-action hover:bg-action-hover text-on-action rounded-full text-xs font-semibold transition active:scale-95"
                            >
                              {t('supportWidget.nudgeOpen')}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDismissNudge(m.nudge.key)}
                              className="px-3 py-1.5 rounded-full text-xs text-gray-300 border border-gray-600 hover:bg-gray-800 transition"
                            >
                              {t('supportWidget.nudgeDismiss')}
                            </button>
                          </div>
                        )}

                        {/* Item 4: confirm card for a proposed in-chat action. */}
                        {m.role === 'assistant' && isRenderableAction(m.action) && (() => {
                          const label = actionLabel(m.action);
                          const statusKey = actionStatusKey(m.actionState);
                          const pending = !m.actionState || m.actionState === 'proposed';
                          return (
                            <div
                              role="group"
                              aria-label={t('supportWidget.actionCardLabel')}
                              className="w-full px-3.5 py-3 rounded-2xl text-sm bg-gray-900 border border-orange-500/40"
                            >
                              <p className="font-semibold text-orange-300 mb-1">{t('supportWidget.actionCardLabel')}</p>
                              <p className="text-gray-200 leading-relaxed">{t(label.key, label.params)}</p>
                              {m.action.type === 'navigate' && typeof m.action.display?.path === 'string' && (
                                // Text only: the navigation itself is the confirmed action.
                                <p className="mt-1 text-xs text-gray-400 break-all"><RouteText>{displayRoute(m.action.display.path, siteHost())}</RouteText></p>
                              )}
                              {m.action.type === 'reply_ticket' && m.action.params?.message && (
                                <blockquote dir="auto" className="mt-1.5 border-s-2 border-orange-500/50 ps-2 text-gray-400 whitespace-pre-wrap">
                                  {m.action.params.message}
                                </blockquote>
                              )}
                              {pending ? (
                                <div className="mt-2.5 flex items-center gap-2 flex-wrap">
                                  <button
                                    type="button"
                                    onClick={() => handleConfirmAction(m.action)}
                                    className="px-3 py-1.5 bg-action hover:bg-action-hover text-on-action rounded-full text-xs font-semibold transition active:scale-95"
                                  >
                                    {t('supportWidget.actionConfirm')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDismissAction(m.action)}
                                    className="px-3 py-1.5 rounded-full text-xs text-gray-300 border border-gray-600 hover:bg-gray-800 transition"
                                  >
                                    {t('supportWidget.actionDismiss')}
                                  </button>
                                </div>
                              ) : statusKey && (
                                <p role="status" className="mt-2 text-xs text-gray-400">{t(statusKey)}</p>
                              )}
                            </div>
                          );
                        })()}

                        {/* Meta row: timestamp + actions */}
                        <div className={`flex items-center gap-2 flex-wrap ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                          <span className="text-[10px] text-gray-600">{formatTime(m.ts, i18n.language)}</span>

                          {/* 5. Retry button on error */}
                          {m.isError && m.retryable && i === messages.length - 1 && (
                            <button
                              onClick={() => send('', true)}
                              className="text-[10px] text-orange-400 hover:text-orange-300 transition flex items-center gap-1"
                            >
                              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                                <polyline points="1 4 1 10 7 10"/>
                                <path d="M3.51 15a9 9 0 1 0 .49-3.07"/>
                              </svg>
                              {t('supportWidget.retry')}
                            </button>
                          )}

                          {/* Copy + 2. Thumbs feedback (AI non-error only) */}
                          {m.role === 'assistant' && !m.isError && (
                            <>
                              <button
                                onClick={() => handleCopy(m.content, i)}
                                className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 text-[10px] text-gray-500 hover:text-gray-300 transition flex items-center gap-1"
                                title={t('supportWidget.copyResponse')}
                              >
                                {copied === i
                                  ? <><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><polyline points="20 6 9 17 4 12"/></svg> {t('supportWidget.copied')}</>
                                  : <><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg> {t('supportWidget.copy')}</>
                                }
                              </button>

                              {/* Thumbs up */}
                              <button
                                onClick={() => handleFeedback(i, 'up')}
                                title={t('supportWidget.helpful')}
                                aria-label={t('supportWidget.helpful')}
                                aria-pressed={m.feedback === 'up'}
                                className={`transition flex items-center ${m.feedback === 'up' ? 'text-green-400' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 text-gray-600 hover:text-green-400'}`}
                              >
                                <svg width="11" height="11" viewBox="0 0 24 24" fill={m.feedback === 'up' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2">
                                  <path d="M14 9V5a3 3 0 00-3-3l-4 9v11h11.28a2 2 0 002-1.7l1.38-9a2 2 0 00-2-2.3H14z"/>
                                  <path d="M7 22H4a2 2 0 01-2-2v-7a2 2 0 012-2h3"/>
                                </svg>
                              </button>

                              {/* Thumbs down */}
                              <button
                                onClick={() => handleFeedback(i, 'down')}
                                title={t('supportWidget.notHelpful')}
                                aria-label={t('supportWidget.notHelpful')}
                                aria-pressed={m.feedback === 'down'}
                                className={`transition flex items-center ${m.feedback === 'down' ? 'text-red-400' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 text-gray-600 hover:text-red-400'}`}
                              >
                                <svg width="11" height="11" viewBox="0 0 24 24" fill={m.feedback === 'down' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2">
                                  <path d="M10 15v4a3 3 0 003 3l4-9V2H5.72a2 2 0 00-2 1.7l-1.38 9a2 2 0 002 2.3H10z"/>
                                  <path d="M17 2h2.67A2.31 2.31 0 0122 4v7a2.31 2.31 0 01-2.33 2H17"/>
                                </svg>
                              </button>
                            </>
                          )}
                        </div>

                        {/* Item 5: optional reason after a thumbs-down. */}
                        {m.role === 'assistant' && m.feedback === 'down' && m.replyId && (
                          <div role="group" aria-label={t('supportWidget.feedbackReasonPrompt')} className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] text-gray-500">{t('supportWidget.feedbackReasonPrompt')}</span>
                            {FEEDBACK_REASONS.map((r) => (
                              <button
                                key={r}
                                type="button"
                                onClick={() => handleFeedbackReason(i, r)}
                                aria-pressed={m.feedbackReason === r}
                                className={`text-[10px] px-2 py-0.5 rounded-full border transition ${m.feedbackReason === r ? 'border-red-400 text-red-300' : 'border-gray-700 text-gray-400 hover:border-gray-500'}`}
                              >
                                {t(`supportWidget.feedbackReason_${r}`)}
                              </button>
                            ))}
                          </div>
                        )}
                        </>
                      )}
                      </div>
                    </div>
                  ))}

                  {/* Typing indicator */}
                  {loading && (
                    <div className="flex items-end gap-2" role="status" aria-label={t('supportWidget.typing')}>
                      <div className="w-6 h-6 bg-orange-500/20 rounded-full flex-shrink-0 flex items-center justify-center">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-orange-400">
                          <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>
                        </svg>
                      </div>
                      <div className="bg-gray-800 px-4 py-3 rounded-2xl rounded-bl-sm">
                        <div className="flex gap-1 items-center">
                          <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }}/>
                          <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '150ms' }}/>
                          <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '300ms' }}/>
                        </div>
                      </div>
                    </div>
                  )}
                  <div ref={endRef} />
                </div>

                {/* Suggestion chips */}
                {showSuggestions && (
                  <div className="px-4 pb-2 flex flex-wrap gap-1.5 flex-shrink-0">
                    {suggestions.map(s => (
                      <button
                        key={s}
                        onClick={() => send(s)}
                        className="text-xs px-2.5 py-1.5 bg-gray-800 hover:bg-orange-500/10 text-gray-400 hover:text-orange-300 rounded-full border border-gray-700 hover:border-orange-500/40 transition"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                )}

                {/* Gap #3: pending image preview with remove. */}
                {pendingImage && (
                  <div className="px-4 pt-2 flex-shrink-0">
                    <div className="relative inline-block">
                      <img src={pendingImage} alt={t('supportWidget.pendingImageAlt')} className="h-16 rounded-lg object-contain bg-black/20 border border-gray-700" />
                      <button
                        type="button"
                        onClick={() => setPendingImage(null)}
                        aria-label={t('supportWidget.removeImage')}
                        className="absolute -top-2 -end-2 w-5 h-5 bg-gray-700 hover:bg-red-600 text-white rounded-full text-[10px] leading-none transition"
                      >
                        ×
                      </button>
                    </div>
                  </div>
                )}
                {imageError && (
                  <div className="px-4 pt-1 flex-shrink-0">
                    <p className="text-[11px] text-red-400">{imageError}</p>
                  </div>
                )}

                {/* Item 8: voice input panel. */}
                {voiceOpen && voiceAvailable && (
                  <div className="px-4 pt-2 flex-shrink-0" aria-label={t('supportWidget.voiceInput')} role="group">
                    <SpeechToTextInput
                      language={(i18n.language || 'en').slice(0, 2)}
                      onTranscriptReady={appendTranscript}
                      onError={(msg) => setVoiceError(msg)}
                    />
                    {voiceError && (
                      <p role="status" className="mt-1 text-[11px] text-red-400">{voiceError}</p>
                    )}
                  </div>
                )}

                {/* Slice C item 29: callback request panel. */}
                {callbackOpen && (
                  <div className="px-4 pt-2 flex-shrink-0">
                    <form onSubmit={handleSubmitCallback} className="bg-gray-800 border border-gray-700 rounded-xl p-3 space-y-2">
                      <p className="text-xs font-semibold text-white">{t('supportWidget.callbackTitle')}</p>
                      <p className="text-[11px] text-gray-400">{t('supportWidget.callbackBody')}</p>
                      {callbackDone ? (
                        <p className="text-xs font-semibold text-green-400">{t('supportWidget.callbackDone')}</p>
                      ) : (
                        <>
                          <input
                            type="tel"
                            value={callbackPhone}
                            onChange={e => setCallbackPhone(e.target.value)}
                            placeholder={t('supportWidget.callbackPhonePh')}
                            maxLength={40}
                            className="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded-lg text-sm text-white placeholder-gray-500 focus:outline-none focus:border-orange-500"
                          />
                          <input
                            type="text"
                            value={callbackWindow}
                            onChange={e => setCallbackWindow(e.target.value)}
                            placeholder={t('supportWidget.callbackWindowPh')}
                            maxLength={120}
                            className="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded-lg text-sm text-white placeholder-gray-500 focus:outline-none focus:border-orange-500"
                          />
                          <div className="flex gap-3 text-xs text-gray-300">
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input type="radio" name="callback-channel" value="in_app" checked={callbackChannel === 'in_app'} onChange={() => setCallbackChannel('in_app')} className="accent-orange-500" />
                              {t('supportWidget.callbackInApp')}
                            </label>
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input type="radio" name="callback-channel" value="phone" checked={callbackChannel === 'phone'} onChange={() => setCallbackChannel('phone')} className="accent-orange-500" />
                              {t('supportWidget.callbackByPhone')}
                            </label>
                          </div>
                          {callbackError && (
                            <p className="text-[11px] text-red-400">{callbackError}</p>
                          )}
                          <button
                            type="submit"
                            disabled={callbackSubmitting}
                            className="w-full py-2 bg-orange-500 text-white text-xs font-semibold rounded-lg hover:bg-orange-600 disabled:opacity-50 transition"
                          >
                            {callbackSubmitting ? t('supportWidget.callbackSubmitting') : t('supportWidget.callbackSubmit')}
                          </button>
                        </>
                      )}
                    </form>
                  </div>
                )}

                {/* Item 12: escalate to a specialist from either surface;
                    the same conversation is carried into the handoff. */}
                {messages.length > 1 && (
                  <div className="px-4 pt-2 flex-shrink-0">
                    <div className="flex items-center justify-between gap-3 px-3.5 py-3 rounded-xl bg-orange-500/10 border border-orange-500/40">
                      <p className="text-xs text-gray-300 leading-relaxed">{t('supportWidget.escalateSpecialistHint')}</p>
                      <button
                        type="button"
                        onClick={() => handleChatEscalation()}
                        disabled={escalating}
                        className="flex-shrink-0 px-3 py-1.5 bg-action hover:bg-action-hover text-on-action rounded-full text-xs font-semibold transition active:scale-95 disabled:opacity-50"
                      >
                        {escalating ? t('supportWidget.escalating') : t('supportWidget.escalateSpecialist')}
                      </button>
                    </div>
                  </div>
                )}

                {/* Input composer */}
                <form onSubmit={handleSubmit} className="flex items-end gap-2 px-4 py-3 border-t border-gray-800 flex-shrink-0">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    aria-hidden="true"
                    tabIndex={-1}
                    onChange={handleImageSelect}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={loading}
                    aria-label={t('supportWidget.attachImage')}
                    title={t('supportWidget.attachImage')}
                    className="flex-shrink-0 p-2.5 text-gray-500 hover:text-orange-400 rounded-xl transition disabled:opacity-40 active:scale-95"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48"/>
                    </svg>
                  </button>
                  {voiceAvailable && (
                    <button
                      type="button"
                      onClick={() => { setVoiceOpen(v => !v); setVoiceError(null); }}
                      disabled={loading}
                      aria-label={t('supportWidget.voiceInput')}
                      aria-pressed={voiceOpen}
                      title={t('supportWidget.voiceInput')}
                      className={`flex-shrink-0 p-2.5 rounded-xl transition disabled:opacity-40 active:scale-95 ${voiceOpen ? 'text-orange-400' : 'text-gray-500 hover:text-orange-400'}`}
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="9" y="2" width="6" height="12" rx="3"/>
                        <path d="M5 10a7 7 0 0014 0M12 17v5"/>
                      </svg>
                    </button>
                  )}
                  <div className="flex-1 relative">
                    <textarea
                      ref={inputRef}
                      aria-label={t('supportWidget.messageInput')}
                      value={input}
                      onChange={e => setInput(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(input); }
                      }}
                      placeholder={t('support.placeholder')}
                      disabled={loading}
                      maxLength={1000}
                      rows={1}
                      style={{ resize: 'none', minHeight: '38px', maxHeight: '120px', overflowY: 'auto' }}
                      className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-white text-sm focus:outline-none focus:border-orange-500 disabled:opacity-50 placeholder-gray-500 transition"
                    />
                    {input.length > 400 && (
                      <span className={`absolute bottom-1 end-2 text-[10px] ${input.length > 900 ? 'text-red-400' : 'text-gray-500'}`}>
                        {input.length}/1000
                      </span>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={loading || (!input.trim() && !pendingImage)}
                    className="flex-shrink-0 p-2.5 bg-action hover:bg-action-hover text-on-action rounded-xl transition disabled:opacity-40 active:scale-95"
                    aria-label={t('supportWidget.sendMessage')}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <line x1="22" y1="2" x2="11" y2="13"/>
                      <polygon points="22 2 15 22 11 13 2 9 22 2"/>
                    </svg>
                  </button>
                </form>

                {/* Footer */}
                <div className="px-4 pb-3 text-center flex-shrink-0">
                  <p className="text-[10px] text-gray-600">
                    {t('supportWidget.footerNotice')}{' '}
                    <button
                      onClick={() => handleEscalate()}
                      className="text-orange-500/70 hover:text-orange-400 underline transition"
                    >
                      {t('supportWidget.contactHuman')}
                    </button>
                    {' · '}
                    <button
                      onClick={() => { setCallbackOpen(v => !v); setCallbackDone(false); setCallbackError(null); }}
                      className="text-orange-500/70 hover:text-orange-400 underline transition"
                    >
                      {t('supportWidget.requestCallback')}
                    </button>
                    {' '}{t('supportWidget.emailSupport')}{' '}
                    <a href="mailto:support@oxsteed.com" className="text-orange-500/70 hover:text-orange-500 underline transition">
                      support@oxsteed.com
                    </a>
                  </p>
                </div>
              </>
            )}
          </div>
        </div>
      )}

    </>
  );
}

export default function SupportWidget({initialRequest, variant = 'panel'}) {
  const isPage = variant === 'page';
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const isMediaPage = /^\/media(?:\/|$)/.test(pathname);
  const { t } = useTranslation();
  const { isAvailable, loading } = useCapabilities();
  const { user, loading: authLoading } = useAuth();
  // Mobile/PWA M8: the no-AI fallback FAB shares the 1024px breakpoint, so
  // it is green below 1024px and dark above, like the main FAB.
  const isMobile = useIsMobile();

  useEffect(() => { if (initialRequest && !loading && !isAvailable('aiSupport')) navigate('/support'); }, [initialRequest, loading, isAvailable, navigate]);

  if (loading) return null;
  if (!isAvailable('aiSupport')) {
    // AI unavailable: no AI surface on either variant. The full page offers
    // the human path in page form instead of a floating button.
    if (isPage) {
      return (
        <div className="flex justify-center w-full h-dvh bg-gray-950">
          <div className="w-full max-w-[760px] h-full bg-gray-900 sm:border-x border-gray-800 flex flex-col items-center justify-center gap-4 px-6 text-center">
            <button
              type="button"
              onClick={() => navigate(supportChatBackTarget(location.state))}
              className="px-3 py-1.5 rounded-full border border-orange-500/50 bg-orange-500/10 text-orange-400 text-xs font-semibold transition hover:bg-orange-500/20 active:scale-95"
            >
              {t('supportWidget.backFromFullPage')}
            </button>
            <button
              type="button"
              onClick={() => navigate('/support/escalation')}
              className="px-5 py-3 min-h-[44px] rounded-full bg-action hover:bg-action-hover text-on-action text-sm font-semibold transition active:scale-95"
            >
              {t('supportWidget.talkToHuman')}
            </button>
          </div>
        </div>
      );
    }
    return (
      <SupportLauncher
        type="button"
        onClick={() => navigate('/support/escalation')}
        className={`${isMediaPage ? 'media-support-launcher ' : ''}support-contact-fab fixed bottom-[4.75rem] lg:bottom-5 end-5 z-40 rounded-full ${isMobile ? 'bg-green-600 hover:bg-green-700' : 'bg-gray-900 hover:bg-gray-950'} px-4 py-3 min-h-[44px] text-sm font-semibold text-white shadow-xl transition`}
        aria-label={t('supportWidget.talkToHuman')}
      >
        {t('supportWidget.talkToHuman')}
      </SupportLauncher>
    );
  }

  // Wait for auth so history is never read from or written to the wrong
  // user's key. Keying by scope remounts the widget on login/logout.
  if (authLoading) return null;
  const scope = chatStorageScope(user);
  return <AISupportWidget key={scope} storageScope={scope} initialRequest={initialRequest} signedIn={Boolean(user)} variant={variant} />;
}
