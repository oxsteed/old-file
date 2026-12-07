/**
 * Slice I (message page, items 81, 84-86, 90): pure, unit-tested helpers for
 * keyboard navigation, translate targeting, RTL, and attachment alt text.
 * No DOM access here; the hook in useMessageKeyboardNav.js owns events.
 */

export const TRANSLATE_LANGUAGES = [
  { code: 'auto', labelKey: 'msgA11y.translateAuto' },
  { code: 'en', labelKey: 'msgA11y.langEn' },
  { code: 'es', labelKey: 'msgA11y.langEs' },
  { code: 'fr', labelKey: 'msgA11y.langFr' },
  { code: 'ht', labelKey: 'msgA11y.langHt' },
  { code: 'ar', labelKey: 'msgA11y.langAr' },
];

export const RTL_LANGUAGES = ['ar', 'he', 'fa', 'ur'];

/** Primary language tag: 'en-US' -> 'en', '' -> 'en'. */
export function primaryLanguageTag(language) {
  const tag = String(language || 'en').split('-')[0].toLowerCase();
  return tag || 'en';
}

export function isRtlLanguage(language) {
  return RTL_LANGUAGES.includes(primaryLanguageTag(language));
}

/**
 * Resolve the translate target for a thread. The per-conversation pref wins;
 * 'auto' (or an unknown value) falls back to the UI language.
 */
export function resolveTranslateTarget({ prefLanguage, uiLanguage }) {
  const pref = String(prefLanguage || 'auto').toLowerCase();
  if (pref !== 'auto' && TRANSLATE_LANGUAGES.some((entry) => entry.code === pref)) {
    return pref;
  }
  return primaryLanguageTag(uiLanguage);
}

/** Whether the thread view is RTL: conversation target wins, else UI language. */
export function resolveThreadRtl({ prefLanguage, uiLanguage }) {
  return isRtlLanguage(resolveTranslateTarget({ prefLanguage, uiLanguage }));
}

/**
 * Move the focused row index inside the conversation list.
 * ArrowDown/ArrowUp step (clamped, never wraps, so a screen reader does not
 * lose its place at the ends); Home/End jump to the ends.
 * Returns the current index unchanged for any other key or an empty list.
 */
export function moveListIndex({ current, count, key }) {
  if (!count || count <= 0) return current;
  const clamped = Math.max(0, Math.min(current, count - 1));
  if (key === 'ArrowDown') return Math.min(clamped + 1, count - 1);
  if (key === 'ArrowUp') return Math.max(clamped - 1, 0);
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return current;
}

/**
 * Announcement text for a new inbound message: sender name plus the first
 * 200 characters of the body. Returns null when there is nothing to announce.
 */
export function announceTextForMessage({ senderName, text }) {
  const body = String(text || '').replace(/\s+/g, ' ').trim();
  if (!body) return null;
  const preview = body.length > 200 ? `${body.slice(0, 200)}…` : body;
  const name = String(senderName || '').trim();
  return name ? `${name}: ${preview}` : preview;
}

/** Typing announcement: null when nobody is typing or the name is unknown. */
export function announceTypingText({ senderName, typing }) {
  if (!typing) return null;
  const name = String(senderName || '').trim();
  return name || null;
}

/** Alt text for an image attachment: the author-supplied text, else the filename. */
export function altTextForAttachment(attachment) {
  if (!attachment || typeof attachment !== 'object') return 'Attachment';
  const alt = typeof attachment.altText === 'string' ? attachment.altText.trim() : '';
  if (alt) return alt.slice(0, 200);
  return attachment.filename || attachment.name || 'Attachment';
}

/** Display-pref class names applied to the workspace root element. */
export function displayPrefClasses(prefs = {}) {
  const classes = [];
  if (prefs.largerText) classes.push('msg-a11y-large-text');
  if (prefs.highContrastBubbles) classes.push('msg-a11y-high-contrast');
  if (prefs.reducedMotion) classes.push('msg-a11y-reduced-motion');
  return classes.join(' ');
}
