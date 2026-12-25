/** Relative label for conversation list rows (shared by customer + helper inboxes). */
export function formatInboxTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const diffDays = Math.floor((now - d) / 86400000);
  if (diffDays === 0) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return d.toLocaleDateString([], { weekday: 'short' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function formatRelativeInboxTime(ts, locale, now = Date.now()) {
  if (!ts) return '';
  const date = new Date(ts);
  if (!Number.isFinite(+date)) return '';
  const minutes = Math.max(0, Math.floor((now - date) / 60000));
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' });
  if (!minutes) return relative.format(0, 'second');
  if (minutes < 60) return relative.format(-minutes, 'minute');
  if (minutes < 1440) return relative.format(-Math.floor(minutes / 60), 'hour');
  if (minutes < 2880) return relative.format(-1, 'day');
  return date.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}
