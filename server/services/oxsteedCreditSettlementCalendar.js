/**
 * Settlement calendar helpers (Phase 3: automated settlement cycle).
 *
 * Pure date functions used to derive settlement_date (the next business
 * day on or after a cycle's period_end). Weekends and per-currency public
 * holidays shift to the next business day.
 *
 * RC-13: the calendar used to be weekend-only and implicitly UTC.
 *  - Holidays: USD settles on the observed US federal holidays (computed by
 *    rule, so no yearly table to maintain). HTG settles on Haiti's fixed-date
 *    public holidays; its Easter-dependent days (Carnival, Good Friday) are
 *    supplied through `extraHolidays` until a per-currency table exists. Any
 *    other currency stays weekend-only, which is documented on every
 *    surface that consumes it, and callers can pass `extraHolidays`
 *    (YYYY-MM-DD strings) for partner- or jurisdiction-specific closures.
 *  - Time zone: a settlement_date is a calendar date. By contract it is the
 *    UTC date unless a caller passes `timeZone` (an IANA name) to evaluate the
 *    weekday and holiday in that zone; the default stays UTC so stored
 *    settlement dates do not move.
 */

function pad2(n) {
  return String(n).padStart(2, '0');
}

// The y-m-d calendar date of an instant in the requested zone.
function calendarDateParts(date, timeZone = 'UTC') {
  if (!timeZone || timeZone === 'UTC') {
    return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate(), dow: date.getUTCDay() };
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short',
  }).formatToParts(date);
  const pick = (type) => parts.find((p) => p.type === type).value;
  const dows = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { y: Number(pick('year')), m: Number(pick('month')), d: Number(pick('day')), dow: dows[pick('weekday')] };
}

function isoKey(y, m, d) {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

// nth weekday (1 = Monday ... 0 = Sunday) of a month; n = -1 means the last one.
function nthWeekdayOfMonth(year, month, weekday, n) {
  if (n > 0) {
    const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
  }
  const last = new Date(Date.UTC(year, month, 0));
  return last.getUTCDate() - ((last.getUTCDay() - weekday + 7) % 7);
}

// A fixed-date holiday that falls on a weekend is observed on the nearest
// weekday (Saturday -> Friday, Sunday -> Monday), the US federal rule.
function observedKey(year, month, day) {
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const shift = dow === 6 ? -1 : dow === 0 ? 1 : 0;
  const date = new Date(Date.UTC(year, month - 1, day + shift));
  return isoKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

function usFederalHolidayKeys(year) {
  const keys = new Set();
  // New Year's Day of the following year can be observed on Dec 31.
  for (const y of [year, year + 1]) {
    const observed = observedKey(y, 1, 1);
    if (observed.startsWith(String(year))) keys.add(observed);
  }
  keys.add(isoKey(year, 1, nthWeekdayOfMonth(year, 1, 1, 3))); // MLK Day
  keys.add(isoKey(year, 2, nthWeekdayOfMonth(year, 2, 1, 3))); // Presidents Day
  keys.add(isoKey(year, 5, nthWeekdayOfMonth(year, 5, 1, -1))); // Memorial Day
  keys.add(observedKey(year, 6, 19)); // Juneteenth
  keys.add(observedKey(year, 7, 4)); // Independence Day
  keys.add(isoKey(year, 9, nthWeekdayOfMonth(year, 9, 1, 1))); // Labor Day
  keys.add(isoKey(year, 10, nthWeekdayOfMonth(year, 10, 1, 2))); // Columbus Day
  keys.add(observedKey(year, 11, 11)); // Veterans Day
  keys.add(isoKey(year, 11, nthWeekdayOfMonth(year, 11, 4, 4))); // Thanksgiving
  keys.add(observedKey(year, 12, 25)); // Christmas
  return keys;
}

// Haiti's fixed-date public holidays. Carnival and Good Friday move with
// Easter and are passed in through extraHolidays.
function haitiFixedHolidayKeys(year) {
  return new Set([
    [1, 1], [1, 2], [5, 1], [5, 18], [8, 15], [10, 17], [11, 1], [11, 2], [11, 18], [12, 25],
  ].map(([m, d]) => isoKey(year, m, d)));
}

const HOLIDAY_RULES = {
  USD: usFederalHolidayKeys,
  HTG: haitiFixedHolidayKeys,
};

function isHoliday(parts, { currencyCode = null, extraHolidays = null } = {}) {
  const key = isoKey(parts.y, parts.m, parts.d);
  if (extraHolidays && [...extraHolidays].includes(key)) return true;
  const rule = HOLIDAY_RULES[String(currencyCode || '').toUpperCase()];
  return rule ? rule(parts.y).has(key) : false;
}

function toUtcDate(value) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('Invalid date for settlement calendar');
  return date;
}

function startOfUtcDay(value) {
  const date = toUtcDate(value);
  date.setUTCHours(0, 0, 0, 0);
  return date;
}

/**
 * True when the day is Saturday (6) or Sunday (0) in the zone (UTC default).
 */
function isWeekend(value, { timeZone = 'UTC' } = {}) {
  const { dow } = calendarDateParts(toUtcDate(value), timeZone);
  return dow === 0 || dow === 6;
}

function isBusinessDay(value, options = {}) {
  const parts = calendarDateParts(toUtcDate(value), options.timeZone || 'UTC');
  return !(parts.dow === 0 || parts.dow === 6) && !isHoliday(parts, options);
}

/**
 * The same calendar day when it is a business day, otherwise the next
 * business day. Time-of-day is preserved.
 */
function nextBusinessDay(value, options = {}) {
  const date = toUtcDate(value);
  // A year of consecutive closures cannot happen; the bound only guards
  // against a bad holiday list looping forever.
  for (let i = 0; i < 366 && !isBusinessDay(date, options); i += 1) {
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return date;
}

/**
 * Add (or subtract, when n is negative) n business days, skipping weekends
 * and the currency's holidays. n = 0 returns the input unchanged.
 */
function addBusinessDays(value, n, options = {}) {
  if (!Number.isSafeInteger(n)) throw new Error('Business-day offset must be an integer');
  const date = toUtcDate(value);
  const step = n < 0 ? -1 : 1;
  let remaining = Math.abs(n);
  while (remaining > 0) {
    date.setUTCDate(date.getUTCDate() + step);
    if (isBusinessDay(date, options)) remaining -= 1;
  }
  return date;
}

module.exports = {
  isWeekend,
  isBusinessDay,
  nextBusinessDay,
  addBusinessDays,
  startOfUtcDay,
  usFederalHolidayKeys,
};
