// Shared async honest state (D-2480).
//
// One rule for every multi-section surface (dashboard, messages workspace,
// notification and unread stores): a failed section is never silently
// rewritten as an empty section. Callers settle their sections together,
// keep the sections that loaded, and surface the failed keys so the UI can
// show an error with retry instead of a false empty state or a false zero.
//
// This module is pure so the rule is unit-testable without a DOM.

/**
 * Settle named sections together.
 *
 * @param {Record<string, Promise<unknown>>} sections
 * @returns {Promise<{values: Record<string, unknown>, failed: string[],
 *   errors: Record<string, unknown>, hasFailure: boolean,
 *   allFailed: boolean}>}
 *   `values` holds only fulfilled sections. A failed section is absent
 *   from `values` (never replaced with [] / 0 / null), listed in `failed`,
 *   and its rejection is kept in `errors`.
 */
export async function settleSections(sections) {
  const keys = Object.keys(sections || {});
  const results = await Promise.allSettled(keys.map((key) => sections[key]));
  const values = {};
  const errors = {};
  const failed = [];
  results.forEach((result, index) => {
    const key = keys[index];
    if (result.status === 'fulfilled') {
      values[key] = result.value;
    } else {
      failed.push(key);
      errors[key] = result.reason;
    }
  });
  return {
    values,
    errors,
    failed,
    hasFailure: failed.length > 0,
    allFailed: keys.length > 0 && failed.length === keys.length,
  };
}

/**
 * The display state for one section. `empty` is only honest after a
 * successful load with no rows; a failure is `error` even when the last
 * known rows are empty, and stale rows stay visible as `ready` with the
 * error surfaced separately by the caller.
 */
export function sectionDisplayState({ loading = false, error = null, hasRows = false } = {}) {
  if (hasRows) return 'ready';
  if (loading) return 'loading';
  if (error) return 'error';
  return 'empty';
}

/** True when an error is the shared rate-limit waiting state (HTTP 429). */
export function isRateLimited(error) {
  return Number(error?.response?.status || error?.status || 0) === 429;
}
