// Zoned rendering for consulting sessions (Group 10 item 517 / G10-12).
//
// Booked sessions are stored as a wall-clock date/time in a zone (the
// scheduled row's `timezone`, the consultant's canonical zone). Rendering
// them with `new Date(`${date}T${time}`)` reads the wall clock in the
// *viewer's* browser-local zone, so a Paris client booking 14:00 New York
// sees "2:00 PM" read as Paris time and the attendance button enables
// ~6h early. These helpers interpret the stored wall clock in its stored
// zone, mirroring server/utils/consultingTimezone.js (zonedWallToUtc +
// Intl formatting with the timeZone option).

function wallClockParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const get = (type) => Number(parts.find((p) => p.type === type).value);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
}

// The UTC instant of a wall-clock date/time in a zone. Uses the standard
// offset-guess: format the UTC-guess in the zone, measure how far the
// zone's wall clock sits from the guess, and shift by that offset.
export function zonedWallToUtcMs(dateStr, timeStr, timeZone) {
  if (!dateStr || !timeStr) return NaN;
  const zone = timeZone || 'America/New_York';
  const [year, month, day] = String(dateStr).split('-').map(Number);
  const [hour, minute] = String(timeStr).split(':').map(Number);
  if ([year, month, day, hour, minute].some((n) => Number.isNaN(n))) return NaN;
  const guess = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));
  let wall;
  try {
    wall = wallClockParts(guess, zone);
  } catch {
    return NaN;
  }
  const wallAsUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  return guess.getTime() - (wallAsUtc - guess.getTime());
}

// Format a stored wall-clock date/time for the viewer: the instant is
// computed in the stored zone (so a 14:00 New York session is 20:00 for
// a Paris viewer), then rendered in the viewer's local zone — the same
// convention as the slot picker (517), which converts canonical slots to
// the client's zone for display. Falls back to the naive local rendering
// when the zone is unknown or invalid, so a bad zone never blanks the UI.
export function formatSessionDateTime(dateStr, timeStr, timeZone, locale, options = {}) {
  if (!dateStr) return '—';
  const { includeTime = true } = options;
  const ms = zonedWallToUtcMs(dateStr, timeStr || '09:00', timeZone);
  if (Number.isNaN(ms)) {
    try {
      return new Date(`${dateStr}T${timeStr || '09:00'}`).toLocaleString(locale, {
        weekday: 'short', month: 'short', day: 'numeric',
        ...(includeTime ? { hour: 'numeric', minute: '2-digit' } : {}),
      });
    } catch { return dateStr; }
  }
  return new Date(ms).toLocaleString(locale, {
    weekday: 'short', month: 'short', day: 'numeric',
    ...(includeTime ? { hour: 'numeric', minute: '2-digit' } : {}),
  });
}

// Has the stored session start passed, read in its stored zone?
export function sessionStartHasPassed(dateStr, timeStr, timeZone) {
  if (!dateStr) return false;
  const ms = zonedWallToUtcMs(dateStr, timeStr || '00:00', timeZone);
  if (Number.isNaN(ms)) {
    return new Date(`${dateStr}T${timeStr || '00:00'}`).getTime() <= Date.now();
  }
  return ms <= Date.now();
}

// The viewer-local time of a stored wall-clock appointment, e.g.
// "2:00 PM". Used where a template splits date and time apart.
export function formatSessionTime(dateStr, timeStr, timeZone, locale) {
  const ms = zonedWallToUtcMs(dateStr, timeStr || '09:00', timeZone);
  if (Number.isNaN(ms)) return String(timeStr || '').slice(0, 5);
  return new Date(ms).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
}

// Prettify an IANA zone for a picker option, e.g. "America/New_York" ->
// "New York", "Europe/Paris" -> "Paris".
export function prettifyTimeZone(zone) {
  const city = String(zone).split('/').pop() || zone;
  return city.replace(/_/g, ' ');
}

// Group IANA zones by region for the picker, e.g. { America: [...] }.
export function groupTimeZones(zones) {
  const groups = {};
  for (const zone of zones) {
    const region = String(zone).includes('/') ? String(zone).split('/')[0] : 'Other';
    if (!groups[region]) groups[region] = [];
    groups[region].push(zone);
  }
  return groups;
}
