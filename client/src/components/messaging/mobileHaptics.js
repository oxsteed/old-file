/**
 * Slice J, item 98: haptic feedback on send and on new-message arrival.
 * navigator.vibrate only; a no-op wherever it is unsupported (desktop,
 * non-mobile browsers, server-side rendering). No sound, no permission.
 */

const PATTERNS = {
  /** Short tap on send. */
  send: 15,
  /** Double tap on new inbound message arrival. */
  receive: [12, 40, 12],
  /** Error / failed send. */
  error: [20, 30, 20],
};

export function triggerHaptic(kind = 'send') {
  try {
    if (typeof navigator === 'undefined') return false;
    if (typeof navigator.vibrate !== 'function') return false;
    const pattern = PATTERNS[kind] || PATTERNS.send;
    return navigator.vibrate(pattern);
  } catch {
    return false;
  }
}
