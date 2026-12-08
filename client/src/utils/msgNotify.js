// Slice H (items 71-80): pure client helpers for presence, DND, reply
// time, and message deep links. Kept free of React and network I/O so they
// are unit-testable with node:test (client/src/utils/msgNotify.test.mjs).
// The server mirrors isDndActiveNow, medianMinutes, and
// computeReplyLatencies in server/services/msgNotifyService.js; keep the
// two copies in agreement when changing either.

export function parseTimeToMinutes(value) {
  if (typeof value !== 'string') return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function wallClockMinutes(now, timeZone) {
  const date = now instanceof Date ? now : new Date(now);
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: timeZone || 'America/New_York',
    }).formatToParts(date);
    const hour = Number(parts.find((p) => p.type === 'hour').value) % 24;
    const minute = Number(parts.find((p) => p.type === 'minute').value);
    return hour * 60 + minute;
  } catch {
    return date.getUTCHours() * 60 + date.getUTCMinutes();
  }
}

export function isDndActiveNow(schedule, now = new Date()) {
  if (!schedule || !schedule.enabled) return false;
  const start = parseTimeToMinutes(schedule.start_time);
  const end = parseTimeToMinutes(schedule.end_time);
  if (start == null || end == null || start === end) return false;
  const current = wallClockMinutes(now, schedule.timezone);
  if (start < end) return current >= start && current < end;
  return current >= start || current < end;
}

export function medianMinutes(values) {
  const sorted = [...(values || [])]
    .map((v) => Number(v))
    .filter((v) => Number.isFinite(v) && v >= 0)
    .sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[mid]
    : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export function computeReplyLatencies(messages, providerId) {
  const latencies = [];
  let pendingInboundAt = null;
  for (const message of messages || []) {
    if (!message || !message.created_at) continue;
    const at = new Date(message.created_at).getTime();
    if (!Number.isFinite(at)) continue;
    if (String(message.sender_id) === String(providerId)) {
      if (pendingInboundAt != null) {
        latencies.push(Math.round((at - pendingInboundAt) / 60000));
        pendingInboundAt = null;
      }
    } else if (pendingInboundAt == null) {
      pendingInboundAt = at;
    }
  }
  return latencies;
}

export function mentionsRecipient(body, recipientFirstName) {
  const text = String(body || '');
  if (/@all\b/i.test(text)) return true;
  const name = String(recipientFirstName || '').trim();
  if (!name) return false;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`@${escaped}\\b`, 'i').test(text);
}

export function buildMessageDeepLink(conversationId, messageId) {
  if (!conversationId || !messageId) return `/messages/${conversationId || ''}`;
  return `/messages/${conversationId}#msg-${messageId}`;
}

// Splits a last-seen timestamp into a renderable part for the locale
// strings (msgNotify.lastSeenMinutes / lastSeenHours / lastSeenDays /
// lastSeenDate). Returns null when there is no last-seen time.
export function lastSeenParts(lastSeenAt, now = new Date()) {
  if (!lastSeenAt) return null;
  const seen = new Date(lastSeenAt).getTime();
  const current = (now instanceof Date ? now : new Date(now)).getTime();
  if (!Number.isFinite(seen) || !Number.isFinite(current) || seen > current) return null;
  const minutes = Math.floor((current - seen) / 60000);
  if (minutes < 1) return { unit: 'minutes', value: 0 };
  if (minutes < 60) return { unit: 'minutes', value: minutes };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { unit: 'hours', value: hours };
  const days = Math.floor(hours / 24);
  if (days < 7) return { unit: 'days', value: days };
  return { unit: 'date', value: new Date(seen).toLocaleDateString() };
}

// Splits a median reply latency (minutes) into a renderable part for the
// typically-replies locale strings. Returns null when unknown.
export function formatReplyDuration(median) {
  if (median == null || median === '') return null;
  const minutes = Number(median);
  if (!Number.isFinite(minutes) || minutes < 0) return null;
  if (minutes < 60) return { unit: 'minutes', value: Math.max(1, Math.round(minutes)) };
  const hours = minutes / 60;
  if (hours < 24) {
    const rounded = Math.round(hours * 2) / 2;
    return { unit: 'hours', value: rounded };
  }
  const days = Math.round(minutes / 60 / 24);
  return { unit: 'days', value: Math.max(1, days) };
}

export const MSG_SOUND_STORAGE_KEY = 'oxs:msg-sound';

export function isMessageSoundEnabled() {
  try {
    return localStorage.getItem(MSG_SOUND_STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setMessageSoundEnabled(enabled) {
  try {
    localStorage.setItem(MSG_SOUND_STORAGE_KEY, enabled ? 'on' : 'off');
  } catch { /* storage unavailable: sound stays at its default */ }
}
