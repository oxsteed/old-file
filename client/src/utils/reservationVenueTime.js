// Reservation inputs are wall-clock times at the venue, not the device.
// Refuse skipped and repeated local minutes rather than silently choosing
// an occurrence on a daylight-saving transition.
function partsAt(instant, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const parts = Object.fromEntries(formatter.formatToParts(instant).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export function venueWallTime(instant, zone) {
  try { return zone ? partsAt(new Date(instant), zone) : ''; }
  catch { return ''; }
}

export function venueWallToInstant(value, zone) {
  if (!zone || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const reference = Date.parse(`${value}:00Z`);
  if (!Number.isFinite(reference) || new Date(reference).toISOString().slice(0, 16) !== value) return null;
  const candidates = new Set();
  // Sample offsets on both sides of a possible zone transition (including
  // half-hour DST transitions), then round-trip each candidate.
  for (const hours of [-36, -12, 0, 12, 36]) {
    const sample = reference + hours * 3600000;
    const wall = venueWallTime(sample, zone);
    if (!wall) return null;
    const offset = Date.parse(`${wall}:00Z`) - sample;
    const candidate = reference - offset;
    if (venueWallTime(candidate, zone) === value) candidates.add(candidate);
  }
  return candidates.size === 1 ? new Date([...candidates][0]) : null;
}
