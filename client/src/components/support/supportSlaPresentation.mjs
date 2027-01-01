// Only stored, currently outstanding obligations have an active clock.
// Claim and public response are independent, and resolution/merge closes
// all work. A legacy case without a target has no invented deadline.
const TERMINAL = new Set(['resolved', 'closed', 'merged', 'pending_verification']);

function validTarget(value) {
  if (value == null || value === '') return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

export function activeSupportSlaTargets(row, { includeClaim = false } = {}) {
  if (!row || !row.status || TERMINAL.has(row.status)) return [];
  const targets = [];
  const add = (kind, value) => {
    const target = validTarget(value);
    if (target) targets.push({ kind, target });
  };
  // Mirrors the unclaimed-case worker, not the first-response promise.
  if (includeClaim && row.status === 'open' && row.agent_id == null && row.case_number != null) {
    add('claim', row.sla_due_at);
  }
  if (row.first_response_at == null) add('firstResponse', row.sla_first_response_target);
  if (row.resolved_at == null) add('resolution', row.sla_resolution_target);
  return targets;
}

// Intl provides direction-aware, localized time units and relative wording.
export function relativeSlaTime(target, now, locale) {
  const milliseconds = Date.parse(target) - now;
  if (!Number.isFinite(milliseconds)) return null;
  const absolute = Math.abs(milliseconds);
  const unit = absolute >= 86400000 ? 'day' : absolute >= 3600000 ? 'hour' : 'minute';
  const size = unit === 'day' ? 86400000 : unit === 'hour' ? 3600000 : 60000;
  const value = Math.sign(milliseconds) * Math.max(1, Math.floor(absolute / size));
  return {
    text: new Intl.RelativeTimeFormat(locale || undefined, { numeric: 'always' }).format(value, unit),
    overdue: milliseconds <= 0,
  };
}
