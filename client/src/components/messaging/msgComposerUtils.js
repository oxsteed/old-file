/**
 * Slice C (msg 21-30): pure composer helpers. No DOM, no React, so they are
 * covered by plain node:test cases. The JSX components in this folder are
 * thin shells over these functions.
 */

// ── Emoji picker (msg 21) ────────────────────────────────────────────

export const EMOJI_CATEGORIES = [
  {
    id: 'smileys',
    label: 'Smileys',
    emojis: ['😀', '😃', '😄', '😁', '😆', '😅', '😂', '🙂', '😉', '😊', '😍', '😘', '😎', '🤔', '😴', '😢', '😭', '😡', '🤯', '🥳'],
  },
  {
    id: 'gestures',
    label: 'Gestures',
    emojis: ['👍', '👎', '👏', '🙌', '🤝', '🙏', '💪', '👌', '✌️', '🤞', '👋', '🖐️'],
  },
  {
    id: 'hearts',
    label: 'Hearts',
    emojis: ['❤️', '🧡', '💛', '💚', '💙', '💜', '💔', '💯', '💥', '✨', '⭐', '🔥'],
  },
  {
    id: 'objects',
    label: 'Objects',
    emojis: ['📅', '📍', '🔑', '🔧', '🛠️', '💡', '📦', '🧰', '🚗', '🏠', '💰', '🧾'],
  },
  {
    id: 'nature',
    label: 'Nature and animals',
    emojis: ['🐶', '🐱', '🐰', '🌸', '🌞', '🌧️', '❄️', '🍀', '🌻', '🐝'],
  },
  {
    id: 'food',
    label: 'Food',
    emojis: ['☕', '🍕', '🍔', '🥗', '🍰', '🎂', '🍎', '🥤'],
  },
];

/** Insert text at the caret, replacing any selection. */
export function insertAtCaret(text, selectionStart, selectionEnd, insertion) {
  const safeText = typeof text === 'string' ? text : '';
  const start = Math.max(0, Math.min(selectionStart ?? safeText.length, safeText.length));
  const end = Math.max(start, Math.min(selectionEnd ?? start, safeText.length));
  const next = `${safeText.slice(0, start)}${insertion}${safeText.slice(end)}`;
  return { text: next, caret: start + insertion.length };
}

// ── @mentions (msg 27) ──────────────────────────────────────────────

/**
 * Find an in-progress @mention ending at the caret: the nearest '@' before
 * the caret whose query holds only word characters, spaces, and hyphens.
 * Returns { query, start } or null.
 */
export function parseMentionQuery(text, caretPos) {
  if (typeof text !== 'string' || caretPos == null) return null;
  const before = text.slice(0, Math.min(caretPos, text.length));
  const at = before.lastIndexOf('@');
  if (at === -1) return null;
  // The '@' must start a word: start of text, or preceded by whitespace.
  if (at > 0 && !/\s/.test(before[at - 1])) return null;
  const query = before.slice(at + 1);
  if (!/^[\p{L}\p{N} _-]{0,60}$/u.test(query)) return null;
  if (query.includes('  ')) return null;
  return { query, start: at };
}

/** Members whose display name contains the query (case-insensitive). */
export function filterMembers(members, query) {
  const list = Array.isArray(members) ? members : [];
  const q = (query || '').trim().toLowerCase();
  if (!q) return list.slice(0, 8);
  return list.filter((member) => (member?.name || '').toLowerCase().includes(q)).slice(0, 8);
}

/**
 * Resolve @Name tokens in the sent text against the member list, so the
 * server stores durable member ids instead of bare display names.
 * Matches each known display name as a whole token (case-insensitive),
 * so "@Mary Jane can you check?" resolves to Mary Jane, not to the whole
 * sentence.
 */
export function extractMentions(text, members) {
  if (typeof text !== 'string' || !Array.isArray(members)) return [];
  const found = [];
  for (const member of members) {
    const name = member?.name;
    if (!name) continue;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`@${escaped}(?![\\p{L}\\p{N}_-])`, 'iu');
    if (pattern.test(text)) found.push({ userId: String(member.id), name });
  }
  return found;
}

// ── GIF catalog (msg 24) ────────────────────────────────────────────
// Curated fallback catalog: public Giphy media URLs verified in public
// sources. The live Giphy search API (public beta key) is tried first by
// GifPicker; when it is unreachable or rate-limited, search runs over
// this catalog instead, so the picker never renders empty.

export const GIF_CATALOG = [
  { id: 'giphy-thanks-cat', url: 'https://media.giphy.com/media/YaOxRsmrv9IeA/giphy.gif', title: 'Thank you cat', tags: ['thanks', 'thank you', 'cat', 'cute'] },
  { id: 'giphy-thumbs-up', url: 'https://media.giphy.com/media/3o7btPCcdNniyf0ArS/giphy.gif', title: 'Thumbs up, correct', tags: ['thumbs up', 'yes', 'correct', 'agree', 'ok', 'good'] },
  { id: 'giphy-emma-thumbs', url: 'https://media.giphy.com/media/b5WsjNpMc35za/giphy.gif', title: 'Emma Stone thumbs up', tags: ['thumbs up', 'agree', 'ok', 'good', 'thanks'] },
  { id: 'giphy-happy-excited', url: 'https://media.giphy.com/media/l4pTfx2qLszoacZRS/giphy.gif', title: 'So excited', tags: ['happy', 'excited', 'dance', 'party', 'joy'] },
  { id: 'giphy-wonder-happy', url: 'https://media.giphy.com/media/e1BxgoFxAOmbK/giphy.gif', title: 'Happy dance', tags: ['happy', 'dance', 'excited', 'yay', 'cheer'] },
  { id: 'giphy-holidays', url: 'https://media.giphy.com/media/jTf3iyO5d66SCtMDhH/giphy.gif', title: 'Happy holidays', tags: ['happy', 'holidays', 'celebrate', 'party'] },
  { id: 'giphy-reaction-1', url: 'https://media.giphy.com/media/g9582DNuQppxC/giphy.gif', title: 'Reaction', tags: ['reaction', 'wow', 'surprised'] },
  { id: 'giphy-reaction-2', url: 'https://media3.giphy.com/media/q9WSYOP1KUlgc/giphy.gif', title: 'Reaction', tags: ['reaction', 'excited', 'happy'] },
  { id: 'giphy-nod', url: 'https://media.giphy.com/media/WJjLyXCVvro2I/giphy.gif', title: 'Nodding yes', tags: ['yes', 'nod', 'agree', 'ok', 'thanks'] },
];

export function searchGifCatalog(query) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return GIF_CATALOG.slice();
  const words = q.split(/\s+/);
  return GIF_CATALOG.filter((gif) => {
    const haystack = `${gif.title} ${gif.tags.join(' ')}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

/** Normalize a Giphy API result row to the catalog shape. */
export function normalizeGiphyResult(item) {
  if (!item || typeof item !== 'object') return null;
  const url = item?.images?.fixed_height?.url
    || item?.images?.original?.url
    || item?.images?.downsized?.url
    || '';
  if (!url || typeof url !== 'string') return null;
  return {
    id: typeof item.id === 'string' ? item.id : url,
    url,
    title: typeof item.title === 'string' && item.title ? item.title : 'GIF',
    tags: [],
  };
}

// ── Voice notes (msg 22) ────────────────────────────────────────────

export function isVoiceAttachment(att) {
  if (!att) return false;
  const name = (att.filename || att.name || '').toLowerCase();
  if (name.startsWith('voice-note')) return true;
  const type = (att.type || att.mimeType || '').toLowerCase();
  return type.startsWith('audio/');
}

export function isGifAttachment(att) {
  if (!att) return false;
  const type = (att.type || att.mimeType || '').toLowerCase();
  if (type === 'image/gif') return true;
  return /\.(gif)(\?|$)/i.test(att?.filename || att?.name || att?.url || '');
}

export function formatVoiceDuration(totalSeconds) {
  const seconds = Math.max(0, Math.round(Number(totalSeconds) || 0));
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

/** File name for a recorded voice note (see D-1475). */
export function voiceNoteFileName(extension = 'webm') {
  const safe = ['webm', 'ogg', 'mp4'].includes(extension) ? extension : 'webm';
  return `voice-note-${Date.now()}.${safe}`;
}

// ── Location sharing (msg 25) ───────────────────────────────────────

export const LIVE_LOCATION_MINUTES = [15, 30, 60];

/** Plain-text body stored alongside a location message. */
export function locationMessageText({ live = false, label = '' } = {}) {
  const trimmed = (label || '').trim();
  if (trimmed) return trimmed;
  return live ? 'Shared a live location' : 'Shared a location';
}

/** OpenStreetMap link for a stored location (no API key). */
export function locationMapUrl(latitude, longitude) {
  if (typeof latitude !== 'number' || typeof longitude !== 'number') return null;
  return `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=16/${latitude}/${longitude}`;
}

export function isLiveLocationActive(metadata, now = new Date()) {
  if (!metadata || metadata.kind !== 'location') return false;
  const location = metadata.location;
  if (!location || location.live !== true || !location.liveUntil) return false;
  const until = new Date(location.liveUntil);
  return !Number.isNaN(until.getTime()) && until.getTime() > new Date(now).getTime();
}

// ── Draft preview (msg 29) ──────────────────────────────────────────

/** Short preview for the conversation list row; empty when there is no draft. */
export function formatDraftPreview(text, maxLength = 60) {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

// ── Composer footer (D-1632) ────────────────────────────────────────

/**
 * D-1632: composer footer rule (message-page mockup: "Draft saved ·
 * Shift+Enter for a new line · 4,000 characters max").
 *
 * "Draft saved" shows exactly when a draft is persisted for this thread.
 * Drafts live in localStorage (see messageDrafts.js): saveMessageDraft
 * writes on every keystroke and removes the key when the text trims empty,
 * and the composer value is restored from that key on mount, so a
 * non-empty trimmed value is the persisted-draft signal — typed and
 * restored drafts alike. An empty composer with no saved draft never
 * claims "Draft saved".
 *
 * The character hint is persistent too: the max while there is room, the
 * live countdown once the user is within 500 of the limit (the previous
 * countdown behavior, kept).
 */
export function composerFooterState(value, maxChars = 4000) {
  const text = typeof value === 'string' ? value : '';
  const max = Number.isFinite(maxChars) && maxChars > 0 ? maxChars : 4000;
  const remaining = max - text.length;
  return {
    showDraftSaved: text.trim().length > 0,
    characterHint: remaining < 500
      ? { kind: 'remaining', count: remaining }
      : { kind: 'max', max },
    remaining,
  };
}

// ── Scheduled send (msg 26) ─────────────────────────────────────────

/** Format a Date for a datetime-local input (local time, no seconds). */
export function toLocalInputValue(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Parse a datetime-local input value back to a Date (local time). */
export function fromLocalInputValue(value) {
  if (typeof value !== 'string' || !value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Default schedule time: 30 minutes from now. */
export function defaultScheduleTime(now = new Date()) {
  return new Date(now.getTime() + 30 * 60 * 1000);
}

// ── Composer metadata (msg 22/24/27) ───────────────────────────────

/**
 * Build the message metadata for a send from the pending attachments and
 * the @mentions in the text. Voice wins over GIF when both are present;
 * mentions attach to any kind.
 */
export function buildSendMetadata({ attachments = [], mentions = [] } = {}) {
  const metadata = {};
  const voice = (attachments || []).find(isVoiceAttachment);
  if (voice && Number.isFinite(voice.durationSeconds)) {
    metadata.kind = 'voice';
    metadata.durationSeconds = Math.round(voice.durationSeconds);
  } else if ((attachments || []).some(isGifAttachment)) {
    metadata.kind = 'gif';
  }
  if (Array.isArray(mentions) && mentions.length) metadata.mentions = mentions;
  return metadata;
}
