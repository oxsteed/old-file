/**
 * Single speech channel for message read-aloud (browser SpeechSynthesis).
 *
 * One controller for the whole thread: only one utterance can play at a
 * time, and the speaking state must survive the per-message context menu
 * closing (the menu unmounts, the voice must not). Components subscribe to
 * the current speaking id and render Start/Stop from it.
 */
let speakingId = null;
const listeners = new Set();

function emit() {
  listeners.forEach((fn) => {
    try { fn(speakingId); } catch { /* ignore */ }
  });
}

export function subscribeReadAloud(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getSpeakingId() {
  return speakingId;
}

export function readAloudSupported() {
  return typeof window !== 'undefined'
    && 'speechSynthesis' in window
    && typeof window.speechSynthesis?.speak === 'function';
}

export function stopReadAloud() {
  try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
  if (speakingId !== null) {
    speakingId = null;
    emit();
  }
}

export function startReadAloud(id, text, lang) {
  if (!readAloudSupported()) return;
  const plain = String(text || '').replace(/\s+/g, ' ').trim();
  if (!plain) return;
  try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
  const utterance = new SpeechSynthesisUtterance(plain);
  if (lang) utterance.lang = lang;
  const done = () => {
    if (speakingId === id) {
      speakingId = null;
      emit();
    }
  };
  utterance.onend = done;
  utterance.onerror = done;
  speakingId = id;
  emit();
  try {
    window.speechSynthesis.speak(utterance);
  } catch {
    done();
  }
}
