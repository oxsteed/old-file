'use strict';

/**
 * One response shape for every job endpoint.
 *
 * Exact coordinates and the PostGIS point never leave the server; viewers see
 * only the fuzzed approx coordinates. Private fields (full address, escrow,
 * owner id, private notes, payment bookkeeping) are only for the owner, the
 * assigned helper, and admins.
 */

const ALWAYS_STRIPPED = Object.freeze([
  'location_lat', 'location_lng', 'location_point', 'search_document',
]);

const PARTY_ONLY = Object.freeze([
  'location_address', 'escrow_status', 'client_id', 'private_notes', 'metadata',
  'stripe_payment_intent_id', 'customer_total', 'customer_total_cents', 'platform_fee',
  'platform_fee_cents', 'protection_fee', 'protection_fee_cents', 'broker_fee', 'broker_fee_cents',
  'helper_payout', 'helper_payout_cents', 'material_edit_count', 'last_material_edit_at',
  // D-1433 (P1-1): the recipient/site-contact names + phones, the site
  // access type, and the client's job notes are party-only too. They used
  // to leak to any signed-in user: getJob selects them and the old
  // PARTY_ONLY did not list them, so the public view kept them.
  'recipient_name', 'recipient_phone', 'site_contact_name', 'site_contact_phone',
  'site_access', 'notes',
  // G1R2-B2: timeline event timestamps for parties only. A refund or a
  // change order on someone else's job is not public information.
  'no_show_at', 'no_show_by', 'no_show_subject_id', 'no_show_reason', 'no_show_pending_report',
  'change_order_proposed_at', 'change_order_approved_at',
  'refund_requested_at', 'refund_issued_at',
  // G1R3-B4/B6: the rest of the party timeline. Accepted, started,
  // attendance, completion requested (and its derived auto-confirm
  // time, which would otherwise reveal the request time), dispute
  // opened, change order rejected, and rescheduled are party events,
  // not public payload.
  'accepted_at', 'started_at', 'attendance_confirmed_at',
  'completion_requested_at', 'completion_auto_confirm_at',
  'dispute_opened_at', 'change_order_rejected_at', 'rescheduled_at',
]);

const OWNER_ONLY = Object.freeze(['private_notes', 'material_edit_count', 'last_material_edit_at']);

// Open build list C-4: the public job board must not expose the customer's
// full name or postal code to anonymous visitors.
const PUBLIC_ONLY = Object.freeze(['client_name', 'location_zip']);

function isAdminUser(user) {
  return Boolean(user && ['admin', 'super_admin'].includes(user.role));
}

function viewerRole(job, user) {
  if (!user) return 'public';
  if (isAdminUser(user)) return 'admin';
  if (job.client_id != null && String(job.client_id) === String(user.id)) return 'owner';
  if (job.assigned_helper_id != null && String(job.assigned_helper_id) === String(user.id)) return 'helper';
  // G-6/G-7: the recipient the work is for and the site contact see the
  // job they are attached to, scoped (address yes, money no).
  if (job.recipient_user_id != null && String(job.recipient_user_id) === String(user.id)) return 'linked';
  if (job.site_contact_user_id != null && String(job.site_contact_user_id) === String(user.id)) return 'linked';
  return 'public';
}

function toIso(value) {
  if (value === null || value === undefined) return value;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toISOString();
}

/**
 * @param {object} row  jobs row (any subset of columns)
 * @param {{ user?: object, role?: 'owner'|'helper'|'admin'|'public'|'linked' }} [options]
 */
function serializeJob(row, { user = null, role = null } = {}) {
  if (!row || typeof row !== 'object') return row;
  const viewer = role || viewerRole(row, user);
  const out = { ...row };
  for (const key of ALWAYS_STRIPPED) delete out[key];
  if (viewer === 'public') {
    for (const key of PARTY_ONLY) delete out[key];
    for (const key of PUBLIC_ONLY) delete out[key];
  } else if (viewer === 'helper') {
    for (const key of OWNER_ONLY) delete out[key];
    // D-451 (270, G5-4): the assigned helper sees the exact address only
    // after confirming attendance. The column the gate reads must be
    // selected by every helper-visible read (getJob, getMyJobs); a row
    // without it fails closed and the address stays hidden. City/state/
    // zip are coarse planning data and stay visible.
    if (!row.attendance_confirmed_at) delete out.location_address;
  } else if (viewer === 'linked') {
    // G-6/G-7: a linked recipient/site contact sees the site (address)
    // and who posted it, but no escrow, payment bookkeeping, fees, or
    // private notes. Budget stays: the public feed already shows it.
    // D-1433 (P1-1): the linked parties keep the contact fields and the
    // site access type (they are the people attached to the job and need
    // to coordinate), but not the client's job notes.
    const LINKED_KEPT = new Set(['location_address', 'client_id',
      'recipient_name', 'recipient_phone', 'site_contact_name', 'site_contact_phone', 'site_access']);
    for (const key of PARTY_ONLY) {
      if (LINKED_KEPT.has(key)) continue;
      delete out[key];
    }
  }
  if (out.metadata && typeof out.metadata === 'object' && viewer !== 'admin') {
    // Internal credit/escrow keys are not part of the client contract.
    const { creditCollateralHoldId, creditCollateralKey, ...rest } = out.metadata;
    out.metadata = rest;
  }
  // D-1855 (G5-R23): how the attendance stamp was attested is visible to
  // the parties, so a self-attested completion is distinguishable from a
  // customer-confirmed one. Public viewers never see it.
  if (viewer !== 'public' && row.metadata && typeof row.metadata === 'object'
    && ['self_attested', 'customer_confirmed'].includes(row.metadata.attendance_attestation_method)) {
    out.attestation_method = row.metadata.attendance_attestation_method;
  }
  if (Object.prototype.hasOwnProperty.call(out, 'scheduled_start_at')) {
    out.scheduled_start_at = toIso(out.scheduled_start_at);
  }
  return out;
}

function serializeJobs(rows, options) {
  return (rows || []).map((row) => serializeJob(row, options));
}

/** Weak ETag for a job version, e.g. W/"job-<id>-v7". */
function jobEtag(row) {
  if (!row || row.version === undefined || row.version === null) return null;
  return `W/"job-${row.id}-v${row.version}"`;
}

/** Parse If-Match into a version number; null when absent, NaN when malformed. */
function parseIfMatch(header, jobId) {
  if (header === undefined || header === null || String(header).trim() === '') return null;
  const value = String(header).trim();
  if (value === '*') return '*';
  const match = value.match(/^(?:W\/)?"(?:job-([^"]+)-v)?(\d+)"$/) || value.match(/^(\d+)$/);
  if (!match) return Number.NaN;
  if (match.length === 3 && match[1] && jobId && String(match[1]) !== String(jobId)) return Number.NaN;
  return Number(match[match.length - 1]);
}

module.exports = { serializeJob, serializeJobs, viewerRole, jobEtag, parseIfMatch, ALWAYS_STRIPPED, PARTY_ONLY };
