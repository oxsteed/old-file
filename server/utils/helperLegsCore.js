'use strict';
/**
 * Helper shell/media/availability legs (D-2365..D-2368): one pure
 * validation core for the helper workspace truth layer. Every door that
 * writes availability or gallery media validates through here so the web
 * editor, URL add, upload, and mobile upload cannot drift apart.
 */

const GALLERY_MAX_PHOTOS = 30;
const GALLERY_CAPTION_MAX = 200;
const GALLERY_SORT_ORDER_MAX = 999;
const AVAILABILITY_MAX_SLOTS = 14; // two windows per day, seven days
const OVERRIDE_REASON_MAX = 120;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function isRealHHMM(value, { allowMidnightEnd = false } = {}) {
  if (typeof value !== 'string') return false;
  if (allowMidnightEnd && value === '24:00') return true;
  return HHMM.test(value);
}

function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/**
 * Weekly template slots: real clock times, end after start, at most two
 * windows per day, and no overlapping windows on the same day (an overlap
 * would double-count open hours in every availability computation).
 * Returns an errors object keyed like the controller's field errors.
 */
function validateAvailabilitySlots(slots) {
  const errors = {};
  if (!Array.isArray(slots)) {
    return { slots: 'Required array of { day_of_week, start_time, end_time }' };
  }
  if (slots.length > AVAILABILITY_MAX_SLOTS) {
    errors.slots = `At most ${AVAILABILITY_MAX_SLOTS} slots (two windows per day)`;
  }
  const byDay = new Map();
  slots.forEach((s, i) => {
    if (!s || typeof s !== 'object' || Array.isArray(s)) {
      errors[`slots[${i}]`] = 'Must be an object';
      return;
    }
    if (!Number.isInteger(s.day_of_week) || s.day_of_week < 0 || s.day_of_week > 6) {
      errors[`slots[${i}].day_of_week`] = 'Must be 0-6';
    }
    if (!isRealHHMM(s.start_time)) errors[`slots[${i}].start_time`] = 'Must be HH:MM';
    if (!isRealHHMM(s.end_time, { allowMidnightEnd: true })) {
      errors[`slots[${i}].end_time`] = 'Must be HH:MM';
    }
    if (isRealHHMM(s.start_time) && isRealHHMM(s.end_time, { allowMidnightEnd: true })) {
      if (toMinutes(s.end_time) <= toMinutes(s.start_time)) {
        errors[`slots[${i}]`] = 'end_time must be after start_time';
      } else if (Number.isInteger(s.day_of_week)) {
        const list = byDay.get(s.day_of_week) || [];
        list.push({ start: toMinutes(s.start_time), end: toMinutes(s.end_time), index: i });
        byDay.set(s.day_of_week, list);
      }
    }
  });
  for (const list of byDay.values()) {
    if (list.length > 2) {
      errors[`slots[${list[2].index}]`] = 'At most two windows per day';
    }
    const sorted = [...list].sort((a, b) => a.start - b.start);
    for (let i = 1; i < sorted.length; i += 1) {
      if (sorted[i].start < sorted[i - 1].end) {
        errors[`slots[${sorted[i].index}]`] = 'Windows on the same day must not overlap';
      }
    }
  }
  return errors;
}

function isRealISODate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Dated block (override). `todayISO` is the helper-local today; a block in
 * the past can never change availability, so it is refused instead of
 * stored as a lie. Times are a pair or neither (all day).
 */
function validateOverrideInput(body, todayISO) {
  const errors = {};
  const input = body && typeof body === 'object' ? body : {};
  const kind = input.kind === undefined ? 'time_off' : input.kind;
  if (!['time_off', 'travel'].includes(kind)) errors.kind = 'Must be time_off or travel';
  if (!isRealISODate(input.override_date)) {
    errors.override_date = 'Required, format YYYY-MM-DD';
  } else if (todayISO && input.override_date < todayISO) {
    errors.override_date = 'Must not be in the past';
  }
  if (input.is_blocked !== undefined && typeof input.is_blocked !== 'boolean') {
    errors.is_blocked = 'Must be a boolean';
  }
  const hasStart = input.start_time !== undefined && input.start_time !== null && input.start_time !== '';
  const hasEnd = input.end_time !== undefined && input.end_time !== null && input.end_time !== '';
  if (hasStart !== hasEnd) {
    errors[hasStart ? 'end_time' : 'start_time'] = 'Start and end times must be sent together';
  }
  if (hasStart && !isRealHHMM(input.start_time)) errors.start_time = 'Must be HH:MM';
  if (hasEnd && !isRealHHMM(input.end_time, { allowMidnightEnd: true })) {
    errors.end_time = 'Must be HH:MM';
  }
  if (hasStart && hasEnd && isRealHHMM(input.start_time)
    && isRealHHMM(input.end_time, { allowMidnightEnd: true })
    && toMinutes(input.end_time) <= toMinutes(input.start_time)) {
    errors.end_time = 'Must be after start_time';
  }
  let reason = null;
  if (input.reason !== undefined && input.reason !== null && input.reason !== '') {
    if (typeof input.reason !== 'string' || input.reason.trim().length > OVERRIDE_REASON_MAX) {
      errors.reason = `Must be at most ${OVERRIDE_REASON_MAX} characters`;
    } else {
      reason = input.reason.trim() || null;
    }
  }
  return {
    errors,
    value: {
      kind,
      override_date: input.override_date,
      is_blocked: input.is_blocked === undefined ? true : input.is_blocked,
      start_time: hasStart ? input.start_time : null,
      end_time: hasEnd ? input.end_time : null,
      reason,
    },
  };
}

/**
 * Gallery write fields. Caption is trimmed and bounded (the mobile door
 * already normalized to 200); sort_order is a bounded non-negative int.
 * Multipart bodies arrive as strings, so numeric strings are accepted.
 */
function validateGalleryInput(body) {
  const errors = {};
  const input = body && typeof body === 'object' ? body : {};
  let caption = null;
  if (input.caption !== undefined && input.caption !== null && input.caption !== '') {
    if (typeof input.caption !== 'string' || input.caption.trim().length > GALLERY_CAPTION_MAX) {
      errors.caption = `Must be at most ${GALLERY_CAPTION_MAX} characters`;
    } else {
      caption = input.caption.trim() || null;
    }
  }
  let sortOrder = 0;
  if (input.sort_order !== undefined && input.sort_order !== null && input.sort_order !== '') {
    const parsed = typeof input.sort_order === 'string'
      ? (/^\d+$/.test(input.sort_order.trim()) ? Number(input.sort_order.trim()) : NaN)
      : input.sort_order;
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > GALLERY_SORT_ORDER_MAX) {
      errors.sort_order = `Must be an integer 0-${GALLERY_SORT_ORDER_MAX}`;
    } else {
      sortOrder = parsed;
    }
  }
  return { errors, value: { caption, sort_order: sortOrder } };
}

module.exports = {
  GALLERY_MAX_PHOTOS,
  GALLERY_CAPTION_MAX,
  GALLERY_SORT_ORDER_MAX,
  AVAILABILITY_MAX_SLOTS,
  OVERRIDE_REASON_MAX,
  isRealHHMM,
  isRealISODate,
  validateAvailabilitySlots,
  validateOverrideInput,
  validateGalleryInput,
};
