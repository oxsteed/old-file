'use strict';

// Group 10 Slice E (G10-31 residual, D-1429): capacity check at referral
// assignment. The referral-limit count alone never looked at whether the
// consultant can actually take a booking, so assignment could strand a
// client with a consultant who has no bookable time. A consultant has
// capacity when at least one day inside the window carries an active
// recurring-availability row for that weekday and is not blocked by a
// blocked date or an all-day schedule exception.
//
// hasBookableDay is pure (no DB) so it is unit-testable without the
// shared test database; checkConsultantCapacity runs the three reads
// against the caller's queryable (a transaction client at assignment).

const DEFAULT_WINDOW_DAYS = 14;

// pg returns DATE columns as Date objects, while callers may pass ISO
// strings; normalize both to 'YYYY-MM-DD'.
function dayString(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function toDayStr(date) {
  return date.toISOString().slice(0, 10);
}

function addDays(date, days) {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

// templates: [{ day_of_week: 0-6 (Sunday=0), is_active: bool }]
// blockedDates: iterable of 'YYYY-MM-DD' strings.
// exceptions: [{ exception_date: 'YYYY-MM-DD' | Date, is_available: bool }]
// fromDate: Date; the window starts on its UTC calendar day.
// Returns { bookable: boolean, date: 'YYYY-MM-DD' | null }.
function hasBookableDay({ templates = [], blockedDates = [], exceptions = [] } = {}, fromDate = new Date(), daysAhead = DEFAULT_WINDOW_DAYS) {
  const activeWeekdays = new Set(
    (templates || [])
      .filter((row) => row && row.is_active !== false)
      .map((row) => Number(row.day_of_week))
      .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6),
  );
  if (activeWeekdays.size === 0) return { bookable: false, date: null };
  const blocked = new Set(
    [...(blockedDates || [])].map((value) => dayString(value)),
  );
  const exceptionBlocked = new Set(
    (exceptions || [])
      .filter((row) => row && row.is_available === false)
      .map((row) => dayString(row.exception_date)),
  );
  const start = new Date(Date.UTC(
    fromDate.getUTCFullYear(), fromDate.getUTCMonth(), fromDate.getUTCDate(),
  ));
  for (let offset = 0; offset < daysAhead; offset += 1) {
    const day = addDays(start, offset);
    const dayStr = toDayStr(day);
    if (!activeWeekdays.has(day.getUTCDay())) continue;
    if (blocked.has(dayStr)) continue;
    if (exceptionBlocked.has(dayStr)) continue;
    return { bookable: true, date: dayStr };
  }
  return { bookable: false, date: null };
}

async function checkConsultantCapacity(queryable, consultantId, { fromDate = new Date(), daysAhead = DEFAULT_WINDOW_DAYS } = {}) {
  const [{ rows: templates }, { rows: blockedRows }, { rows: exceptionRows }] = await Promise.all([
    queryable.query(
      `SELECT day_of_week, is_active FROM consultant_availability
        WHERE consultant_id = $1`,
      [consultantId],
    ),
    queryable.query(
      `SELECT blocked_date FROM consultant_blocked_dates
        WHERE consultant_id = $1 AND blocked_date >= CURRENT_DATE
          AND blocked_date < CURRENT_DATE + ($2 || ' days')::interval`,
      [consultantId, String(daysAhead)],
    ),
    queryable.query(
      `SELECT exception_date, is_available FROM consultant_schedule_exceptions
        WHERE consultant_id = $1 AND exception_date >= CURRENT_DATE
          AND exception_date < CURRENT_DATE + ($2 || ' days')::interval`,
      [consultantId, String(daysAhead)],
    ),
  ]);
  const result = hasBookableDay({
    templates,
    blockedDates: blockedRows.map((row) => row.blocked_date),
    exceptions: exceptionRows,
  }, fromDate, daysAhead);
  return { available: result.bookable, nextBookableDate: result.date };
}

module.exports = { DEFAULT_WINDOW_DAYS, hasBookableDay, checkConsultantCapacity };
