'use strict';

const crypto = require('crypto');
const db = require('../db');
const logger = require('../utils/logger');

const MAX_LIST_LIMIT = 500;
const DEFAULT_NOTIFICATION_COOLDOWN_MINUTES = 15;
// Operator-only integrity repair aliases are never valid occurrence or
// automatic recovery inputs. Ordinary exact keys remain case-sensitive.
const INTEGRITY_DUPLICATE_PREFIX = 'integrity-duplicate:';
const INTEGRITY_DUPLICATE_MARKER = 'integrityDuplicate';

function reservedIntegrityKey(key) {
  return key.startsWith(INTEGRITY_DUPLICATE_PREFIX);
}

// Item 22 + 46 (one shared set, used by the store, the dispatcher, and
// the email/Slack legs): only these severities ever reach an operator.
// Anything else is persisted as a durable record but never claims a
// notification window — claiming one for a warning just pushed its lease
// +5 minutes forever while no leg would ever send it.
const DISPATCHABLE_SEVERITIES = Object.freeze(['critical', 'high']);

function incidentDedupeKey(type, severity, suppliedKey) {
  const key = String(suppliedKey || '').trim();
  if (key) return key.slice(0, 128);
  return crypto
    .createHash('sha256')
    .update(`${String(type || '').trim()}:${String(severity || '').trim()}`)
    .digest('hex');
}

function normalizeDetails(details) {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return {};
  return details;
}

async function recordIncident({ type, severity, message, details = {}, dedupeKey = null }) {
  const normalizedType = String(type || '').trim().slice(0, 100);
  const normalizedSeverity = String(severity || '').trim().slice(0, 20);
  const normalizedMessage = String(message || '').trim().slice(0, 10000);
  if (!normalizedType || !normalizedSeverity || !normalizedMessage) {
    return { persisted: false, error: 'Incident type, severity, and message are required' };
  }

  const normalizedKey = incidentDedupeKey(normalizedType, normalizedSeverity, dedupeKey);
  const normalizedDetails = normalizeDetails(details);
  if (reservedIntegrityKey(normalizedKey) || Object.hasOwn(normalizedDetails, INTEGRITY_DUPLICATE_MARKER)) {
    return { persisted: false, error: 'Reserved incident integrity metadata' };
  }

  try {
    const result = await db.query(
      `INSERT INTO incident_log
         (type, severity, message, details, dedupe_key, occurrence_count, created_at, last_seen_at)
       VALUES ($1, $2, $3, $4, $5, 1, NOW(), NOW())
       ON CONFLICT (dedupe_key) WHERE resolved_at IS NULL AND dedupe_key IS NOT NULL
       DO UPDATE SET
         severity = EXCLUDED.severity,
         message = EXCLUDED.message,
         details = EXCLUDED.details,
         occurrence_count = incident_log.occurrence_count + 1,
         last_seen_at = NOW()
       RETURNING id, type, severity, message, details, dedupe_key,
                 occurrence_count, created_at, last_seen_at,
                 acknowledged_at, acknowledged_by, resolved_at, resolution_notes,
                 last_notified_at, notification_count`,
      [
        normalizedType,
        normalizedSeverity,
        normalizedMessage,
        JSON.stringify(normalizedDetails),
        normalizedKey,
      ]
    );
    const incident = result.rows[0] || null;
    if (!incident?.id) return { persisted: true, incident, notificationClaimed: false };

    // Item 22: only dispatchable severities claim a notification window.
    // A warning (or info) incident is durable but has no operator leg,
    // so claiming would push its lease forever with nothing ever sent.
    if (!DISPATCHABLE_SEVERITIES.includes(normalizedSeverity)) {
      return { persisted: true, incident, notificationClaimed: false };
    }

    // Claiming is conditional, so only one replica can dispatch notifications
    // during the cooldown window for a given open incident.
    const claim = await db.query(
      `UPDATE incident_log
       SET notification_claimed_at = NOW()
       WHERE id = $1 AND resolved_at IS NULL
         AND (notification_claimed_at IS NULL OR notification_claimed_at <= NOW() - ($2::integer * INTERVAL '1 minute'))
       RETURNING id, last_notified_at, notification_count`,
      [incident.id, DEFAULT_NOTIFICATION_COOLDOWN_MINUTES]
    );
    return {
      persisted: true,
      incident,
      notificationClaimed: Boolean(claim.rows[0]),
    };
  } catch (error) {
    // Monitoring must never take down the request or alert loop when the
    // optional durability migration is still rolling out.
    logger.error('Failed to persist incident alert', {
      type: normalizedType,
      error: error.message,
    });
    return { persisted: false, error: error.message };
  }
}

const INCIDENT_STATUSES = Object.freeze(['open', 'acknowledged', 'resolved']);

function invalidStatusError() {
  const err = new Error('Invalid status filter.');
  err.statusCode = 400;
  err.code = 'invalid_status';
  return err;
}

// G18-B1 (D-1956): includeUnresolved keeps every unresolved incident in
// the list no matter how old its last_seen_at is. Without it an incident
// nobody resolved silently vanished from the admin page once it aged out
// of the lookback window, which is exactly when it most needs attention.
// Unresolved rows also sort first so the LIMIT cannot crowd them out
// behind a burst of recent resolved rows.
async function listIncidents({ hours = 24, limit = 100, status, includeUnresolved = false } = {}) {
  const safeHours = Math.min(720, Math.max(1, Number.parseInt(hours, 10) || 24));
  const safeLimit = Math.min(MAX_LIST_LIMIT, Math.max(1, Number.parseInt(limit, 10) || 100));
  if (status !== undefined && !INCIDENT_STATUSES.includes(status)) {
    throw invalidStatusError();
  }
  const statusClause = status === 'resolved'
    ? 'AND resolved_at IS NOT NULL'
    : status === 'acknowledged'
      ? 'AND resolved_at IS NULL AND acknowledged_at IS NOT NULL'
      : status === 'open'
        ? 'AND resolved_at IS NULL AND acknowledged_at IS NULL'
        : '';
  const result = await db.query(
    `SELECT id, type, severity, message, details, dedupe_key,
            occurrence_count, created_at, last_seen_at,
            acknowledged_at, acknowledged_by, resolved_at, resolution_notes,
            commander_id, verified_by, verified_at,
            last_notified_at, notification_count
     FROM incident_log
     WHERE (last_seen_at >= NOW() - ($1::integer * INTERVAL '1 hour')
            ${includeUnresolved ? 'OR resolved_at IS NULL' : ''})
     ${statusClause}
     ORDER BY ${includeUnresolved ? '(resolved_at IS NULL) DESC, ' : ''}last_seen_at DESC, id DESC
     LIMIT $2`,
    [safeHours, safeLimit]
  );
  return result.rows || [];
}

// G19R2-B5: exact totals for the same predicate listIncidents pages,
// so a capped list can say how much it is not showing instead of
// silently truncating at the limit.
async function countIncidents({ hours = 24, includeUnresolved = false } = {}) {
  const safeHours = Math.min(720, Math.max(1, Number.parseInt(hours, 10) || 24));
  const result = await db.query(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE resolved_at IS NULL)::int AS unresolved_total
     FROM incident_log
     WHERE (last_seen_at >= NOW() - ($1::integer * INTERVAL '1 hour')
            ${includeUnresolved ? 'OR resolved_at IS NULL' : ''})`,
    [safeHours]
  );
  const row = result.rows[0] || {};
  return { total: row.total || 0, unresolvedTotal: row.unresolved_total || 0 };
}

async function acknowledgeIncident(id, adminId) {
  const result = await db.query(
    `UPDATE incident_log
     SET acknowledged_at = COALESCE(acknowledged_at, NOW()),
         acknowledged_by = COALESCE(acknowledged_by, $2),
         -- Slice C item 33 (Q11): the acknowledger becomes the incident
         -- commander (the named owner) when no commander is set yet.
         commander_id = COALESCE(commander_id, $2)
     WHERE id = $1 AND resolved_at IS NULL
     RETURNING id, type, severity, message, details, dedupe_key,
               occurrence_count, created_at, last_seen_at,
               acknowledged_at, acknowledged_by, resolved_at, resolution_notes,
               last_notified_at, notification_count`,
    [id, adminId]
  );
  return result.rows[0] || null;
}

// Slice C item 33 (Q11): second-person verification before incident
// closure. The verifier must differ from the incident commander; a
// The same verifier may re-verify to complete missing evidence (root
// cause, money accounting); a different verifier cannot replace them.
// Optionally records the root cause and the money-accounted flag in
// details, so verification and the closure evidence land together.
async function verifyIncident(id, adminId, { rootCause = null, moneyAccountedFor = null } = {}) {
  const result = await db.query(
    `UPDATE incident_log
        SET verified_by = $2,
            verified_at = NOW(),
            details = COALESCE(details, '{}'::jsonb)
              || CASE WHEN $3::text IS NOT NULL THEN jsonb_build_object('root_cause', $3) ELSE '{}'::jsonb END
              || CASE WHEN $4::boolean IS NOT NULL THEN jsonb_build_object('money_accounted_for', $4) ELSE '{}'::jsonb END
      WHERE id = $1
        AND resolved_at IS NULL
        AND (verified_by IS NULL OR verified_by = $2)
        AND COALESCE(commander_id, acknowledged_by) IS DISTINCT FROM $2
      RETURNING id, type, severity, message, details, dedupe_key,
                occurrence_count, created_at, last_seen_at,
                acknowledged_at, acknowledged_by, resolved_at, resolution_notes,
                commander_id, verified_by, verified_at,
                last_notified_at, notification_count`,
    [id, adminId,
     rootCause != null ? String(rootCause).slice(0, 2000) : null,
     moneyAccountedFor == null ? null : Boolean(moneyAccountedFor)]
  );
  return result.rows[0] || null;
}

// Slice C item 33 (Q11): reopen a resolved incident. The closure
// record (resolution_notes) stays; verification is cleared so the
// reopened incident needs a fresh second-person verification before
// it can close again.
async function reopenIncident(id, adminId) {
  const result = await db.query(
    `UPDATE incident_log
        SET resolved_at = NULL,
            verified_by = NULL,
            verified_at = NULL
      WHERE id = $1 AND resolved_at IS NOT NULL
      RETURNING id, type, severity, message, details, dedupe_key,
                occurrence_count, created_at, last_seen_at,
                acknowledged_at, acknowledged_by, resolved_at, resolution_notes,
                commander_id, verified_by, verified_at,
                last_notified_at, notification_count`,
    [id]
  );
  return result.rows[0] || null;
}

async function resolveIncident(id, adminId, resolutionNotes = null) {
  const result = await db.query(
    `UPDATE incident_log
     SET resolved_at = COALESCE(resolved_at, NOW()),
         resolution_notes = COALESCE(NULLIF($2, ''), resolution_notes),
         acknowledged_at = COALESCE(acknowledged_at, NOW()),
         acknowledged_by = COALESCE(acknowledged_by, $3)
     WHERE id = $1 AND resolved_at IS NULL
     RETURNING id, type, severity, message, details, dedupe_key,
               occurrence_count, created_at, last_seen_at,
               acknowledged_at, acknowledged_by, resolved_at, resolution_notes,
               commander_id, verified_by, verified_at,
               last_notified_at, notification_count`,
    [id, resolutionNotes == null ? '' : String(resolutionNotes), adminId]
  );
  return result.rows[0] || null;
}

async function resolveOpenIncidentsByDedupeKeys(dedupeKeys, resolutionNotes = null) {
  const keys = Array.from(new Set((Array.isArray(dedupeKeys) ? dedupeKeys : [])
    .map((key) => String(key || '').trim().slice(0, 128))
    .filter(key => key && !reservedIntegrityKey(key))));
  if (!keys.length) return [];
  // G19R-B15: auto-resolve is a closure, so it needs the same evidence
  // a human close records: a system note stating the recovery proof.
  // A noteless auto-resolve fails closed and leaves the incident open.
  const evidenceNote = String(resolutionNotes || '').trim();
  if (!evidenceNote) {
    logger.warn('Refused noteless auto-resolve of recovered incidents', { keyCount: keys.length });
    return [];
  }

  try {
    const result = await db.query(
      // An operator-created alias preserves a separate unresolved row and
      // investigation trail. Recovery for its original key may close it ONLY
      // with the same existing evidence-note gate and an exact marker tied to
      // the alias and its canonical ID/key/type. The canonical row need not
      // still be open; normal/manual closure may precede later recovery.
      // Compare BIGINT IDs as text, never cast untrusted JSON into a number.
      `UPDATE incident_log AS i
          SET resolved_at = COALESCE(i.resolved_at, NOW()),
              resolution_notes = COALESCE(NULLIF($2, ''), i.resolution_notes)
        WHERE i.resolved_at IS NULL
          AND (
            i.dedupe_key = ANY($1::varchar[])
            OR (
              i.dedupe_key = 'integrity-duplicate:' || i.id::text
              AND EXISTS (
                SELECT 1 FROM incident_log c
                 WHERE c.id <> i.id
                   AND c.dedupe_key = ANY($1::varchar[])
                   AND c.type = i.type
                   AND i.details->'integrityDuplicate' = jsonb_build_object(
                     'version', 1,
                     'originalDedupeKey', c.dedupe_key,
                     'canonicalIncidentId', c.id::text,
                     'aliasIncidentId', i.id::text
                   )
              )
            )
          )
      RETURNING id, type, severity, message, details, dedupe_key,
                occurrence_count, created_at, last_seen_at,
                acknowledged_at, acknowledged_by, resolved_at, resolution_notes,
                last_notified_at, notification_count`,
      [keys, evidenceNote.slice(0, 2000)]
    );
    return result.rows || [];
  } catch (error) {
    // Recovery telemetry must not turn a healthy worker into a failed run.
    logger.warn('Failed to auto-resolve recovered incidents', { error: error.message, keyCount: keys.length });
    return [];
  }
}


async function addIncidentNote(incidentId, authorUserId, note) {
  const text = String(note || '').trim().slice(0, 5000);
  if (!text) return { persisted: false, error: 'Note text is required' };
  const result = await db.query(
    `INSERT INTO incident_notes (incident_id, author_user_id, note)
     VALUES ($1, $2, $3) RETURNING id, incident_id, author_user_id, note, created_at`,
    [incidentId, authorUserId || null, text]
  );
  return { persisted: true, note: result.rows[0] };
}

async function listIncidentNotes(incidentId, { limit = 100 } = {}) {
  const result = await db.query(
    `SELECT n.id, n.incident_id, n.author_user_id, n.note, n.created_at,
            u.first_name, u.last_name
       FROM incident_notes n
       LEFT JOIN users u ON u.id = n.author_user_id
      WHERE n.incident_id = $1
      ORDER BY n.created_at DESC
      LIMIT $2`,
    [incidentId, Math.min(limit, 500)]
  );
  return result.rows;
}

async function getWatermark(consumer) {
  const result = await db.query(
    `SELECT consumer, watermark, updated_at FROM incident_watermarks WHERE consumer = $1`,
    [String(consumer)]
  );
  return result.rows[0] || null;
}

async function setWatermark(consumer, watermark) {
  const result = await db.query(
    `INSERT INTO incident_watermarks (consumer, watermark, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (consumer) DO UPDATE SET watermark = EXCLUDED.watermark, updated_at = NOW()
     RETURNING consumer, watermark, updated_at`,
    [String(consumer), watermark]
  );
  return result.rows[0];
}

module.exports = {
  DEFAULT_NOTIFICATION_COOLDOWN_MINUTES,
  DISPATCHABLE_SEVERITIES,
  INCIDENT_STATUSES,
  incidentDedupeKey,
  recordIncident,
  listIncidents,
  countIncidents,
  acknowledgeIncident,
  verifyIncident,
  reopenIncident,
  resolveIncident,
  resolveOpenIncidentsByDedupeKeys,
  addIncidentNote,
  listIncidentNotes,
  getWatermark,
  setWatermark,
};
