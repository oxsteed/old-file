/**
 * Slice J (items 91-100): pure, DOM-free helpers for the mobile and
 * performance work. Kept in a plain .js module so node:test can cover them
 * without a JSX transform.
 */

/** Estimated height (px) of one unmeasured message bubble. */
export const ESTIMATED_MESSAGE_HEIGHT = 96;

/**
 * Build the cumulative top offset of every item from measured heights.
 * Unmeasured items use the estimated height (or the running average of
 * measured heights when one is available, which tightens the estimate).
 */
export function computeOffsets(heights, count, estimatedHeight = ESTIMATED_MESSAGE_HEIGHT) {
  const offsets = new Array(count + 1);
  let top = 0;
  for (let i = 0; i < count; i += 1) {
    offsets[i] = top;
    top += heights[i] ?? estimatedHeight;
  }
  offsets[count] = top;
  return offsets;
}

/** Average of the measured heights, or null when nothing is measured yet. */
export function averageMeasuredHeight(heights) {
  let sum = 0;
  let count = 0;
  for (const height of Object.values(heights || {})) {
    if (Number.isFinite(height) && height > 0) {
      sum += height;
      count += 1;
    }
  }
  return count > 0 ? sum / count : null;
}

/**
 * Binary-search the first item whose bottom edge is below `position`.
 * Returns count when every item ends at or above the position.
 */
export function findFirstVisibleIndex(offsets, position) {
  let low = 0;
  let high = offsets.length - 2;
  if (high < 0) return 0;
  if (position <= 0) return 0;
  let answer = offsets.length - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (offsets[mid + 1] > position) {
      answer = mid;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }
  return Math.min(answer, offsets.length - 2);
}

/**
 * Visible window [start, end) for a scroll position, with overscan rows
 * rendered above and below so fast scrolling never shows a gap.
 */
export function computeVisibleRange({
  offsets,
  scrollTop = 0,
  viewportHeight = 600,
  overscan = 5,
}) {
  const count = Math.max(offsets.length - 1, 0);
  if (count === 0) return { start: 0, end: 0, totalHeight: 0 };
  const first = findFirstVisibleIndex(offsets, Math.max(scrollTop, 0));
  const last = findFirstVisibleIndex(
    offsets,
    Math.max(scrollTop, 0) + Math.max(viewportHeight, 0),
  );
  return {
    start: Math.max(first - overscan, 0),
    end: Math.min(last + overscan + 1, count),
    totalHeight: offsets[count],
  };
}

/**
 * True when a pull gesture has passed the refresh threshold. The caller
 * owns the touch tracking; this is the only decision point, so it is the
 * part covered by tests (item 92).
 */
export function shouldTriggerRefresh(pullDistancePx, thresholdPx = 70) {
  return Number.isFinite(pullDistancePx) && pullDistancePx >= thresholdPx;
}

/**
 * Pick a MediaRecorder mime type the browser can record and the server
 * upload allowlist already accepts (D-1545). `isTypeSupported` is injected
 * so the choice is testable without a browser. Returns
 * { mimeType, extension } or null when nothing usable is supported.
 */
export function pickVoiceMimeType(isTypeSupported) {
  const candidates = [
    { mimeType: 'audio/ogg', extension: 'ogg' },
    { mimeType: 'video/webm', extension: 'webm' },
    { mimeType: 'video/mp4', extension: 'mp4' },
  ];
  const supported = typeof isTypeSupported === 'function'
    ? isTypeSupported
    : () => false;
  for (const candidate of candidates) {
    try {
      if (supported(candidate.mimeType)) return candidate;
    } catch {
      // A throwing MediaRecorder probe must not break the composer.
    }
  }
  return null;
}

/** Format a recording duration in seconds as m:ss. */
export function formatRecordingTime(totalSeconds) {
  const seconds = Math.max(Math.floor(totalSeconds || 0), 0);
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}:${String(remainder).padStart(2, '0')}`;
}

/** True when the incoming page is older than everything already shown. */
export function isOlderPage(incoming, current) {
  if (!Array.isArray(incoming) || incoming.length === 0) return false;
  if (!Array.isArray(current) || current.length === 0) return false;
  const incomingFirst = new Date(incoming[0]?.created_at).getTime();
  const currentFirst = new Date(current[0]?.created_at).getTime();
  return Number.isFinite(incomingFirst)
    && Number.isFinite(currentFirst)
    && incomingFirst < currentFirst;
}
