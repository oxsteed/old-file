// Shared bits for the Phase 3 Track B employee portal panels (My tips,
// My pay). Periods are local calendar dates (YYYY-MM-DD): the current
// period is the last 30 local days including today, matching the
// server's default report range; recent periods come from the
// employee's finalized pay runs, so a worker can look back at a period
// they were actually paid for.

export function todayIso() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function shiftDays(dateStr, days) {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function currentPeriodRange() {
  const to = todayIso();
  return { from: shiftDays(to, -29), to };
}

// Period select options: the current period first, then one option per
// finalized pay stub (most recent first). A stub period reuses the
// run's own period, so the numbers shown are the numbers that were paid.
export function periodOptionsFromStubs(stubs) {
  const current = currentPeriodRange();
  const options = [{ key: 'current', from: current.from, to: current.to }];
  for (const stub of stubs || []) {
    options.push({
      key: `stub-${stub.pay_run_id}`,
      from: stub.period_from,
      to: stub.period_to,
      payRunId: stub.pay_run_id,
    });
  }
  return options;
}

export function periodRangeForKey(options, key) {
  const found = (options || []).find((option) => option.key === key);
  if (found) return { from: found.from, to: found.to };
  const current = currentPeriodRange();
  return { from: current.from, to: current.to };
}

// A YYYY-MM-DD date formatted in the viewer's locale, parsed at local
// noon so the viewer's timezone can never shift it a day either way.
export function formatPortalDay(value, locale) {
  if (!value) return '';
  const text = String(value).slice(0, 10);
  const d = new Date(`${text}T12:00:00`);
  if (Number.isNaN(d.getTime())) return text;
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(d);
}

// One label/value row in a portal summary. Logical properties only, so
// the Arabic RTL layout mirrors automatically.
export function EpRow({ label, value, strong = false }) {
  return (
    <div className={`ep-row${strong ? ' ep-row-strong' : ''}`}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

// ── Portal Phase 0 helpers ──────────────────────────────────────────

// Brand accent contrast: the stored accent leads, but text drawn in it
// must stay readable on light and dark surfaces. Darken/lighten the
// accent until it clears 4.5:1 against the surface; the raw accent
// still fills decorative tiles, where the initial letter picks black
// or white by luminance. Brand color is never the sole state signal:
// active tabs also carry weight and an underline bar.
function hexToRgb(hex) {
  const text = String(hex || '').replace('#', '');
  const full = text.length === 3 ? text.split('').map((c) => c + c).join('') : text;
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}
function luminance([r, g, b]) {
  const channel = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
export function accentTextColor(hex, darkSurface) {
  const rgb = hexToRgb(hex) || [255, 140, 0];
  const surface = darkSurface ? [24, 24, 27] : [255, 255, 255];
  let [r, g, b] = rgb;
  for (let step = 0; step < 24 && contrastRatio([r, g, b], surface) < 4.5; step += 1) {
    if (darkSurface) {
      r = Math.min(255, r + (255 - r) * 0.12);
      g = Math.min(255, g + (255 - g) * 0.12);
      b = Math.min(255, b + (255 - b) * 0.12);
    } else {
      r *= 0.88; g *= 0.88; b *= 0.88;
    }
  }
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}
export function accentOnColor(hex) {
  const rgb = hexToRgb(hex) || [255, 140, 0];
  return contrastRatio(rgb, [255, 255, 255]) >= contrastRatio(rgb, [0, 0, 0])
    ? '#ffffff' : '#111111';
}

// Restaurant-timezone formatting: portal times are the store's wall
// clock, never the viewer's. An unknown zone falls back to the
// viewer's instead of throwing.
export function formatInTimeZone(value, locale, timeZone, options) {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone: timeZone || undefined }).format(d);
  } catch {
    return new Intl.DateTimeFormat(locale, options).format(d);
  }
}
export function todayInTimeZone(timeZone) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || undefined, year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date());
  } catch {
    return todayIso();
  }
}

// Worked-so-far elapsed (net of breaks, open break counts to now),
// rendered h:mm:ss with Latin digits inside a <bdi> by callers.
export function workedSoFarMs(openEntry, nowMs) {
  if (!openEntry?.clock_in_at) return 0;
  const start = new Date(openEntry.clock_in_at).getTime();
  if (!Number.isFinite(start)) return 0;
  let breakMs = 0;
  for (const b of Array.isArray(openEntry.breaks) ? openEntry.breaks : []) {
    const bs = Date.parse(b?.started_at || '');
    const be = b?.ended_at ? Date.parse(b.ended_at) : nowMs;
    if (Number.isFinite(bs) && Number.isFinite(be) && be > bs) breakMs += be - bs;
  }
  return Math.max(0, nowMs - start - breakMs);
}
export function formatElapsed(ms) {
  const totalSeconds = Math.floor(ms / 1000);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return `${h}:${pad(m)}:${pad(s)}`;
}
