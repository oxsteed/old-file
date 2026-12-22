'use strict';

/**
 * Group 17 slice 8 (Review changes, 886-890; D-1064..D-1068).
 *
 * Grant changes are the half of the access story the request queue never
 * showed: a suspend / revoke / reinstate / expire used to survive only as
 * row columns on access_grants plus an outbox event. changeGrant() now
 * writes one append-only access_grant_changes row in the same transaction
 * (see recordGrantChange), and this module reads them back as the
 * reviewer "Review changes" queue.
 *
 * Nothing here changes access itself. The preview (887) is read-only, the
 * related-access check (890) is a report, and the expire transition (888)
 * only aligns the stored status with what the resolver already enforces:
 * a grant past expires_at is denied at read time whether the row says
 * active or expired, so expiry sends no new notice.
 */

const pool = require('../../db');
const registry = require('./policyRegistry');
const resolver = require('./resolver');
const access = require('./accessService');
const { loadReviewer } = require('./reviewService');

const { err } = access._internal;

const EXPIRING_WINDOW_DAYS = 30;
const QUEUE_KINDS = Object.freeze(['suspended', 'expiring', 'expired', 'followups', 'recent']);

function reviewableCapabilities(reviewer) {
  return registry.listCapabilities()
    .filter((c) => resolver.canReview(reviewer, { applicant_id: '__none__', capability: c.key }).allowed)
    .map((c) => c.key);
}

function grantView(g) {
  return {
    id: String(g.id),
    userId: String(g.user_id),
    holderName: g.holder_name || null,
    capability: g.capability,
    subjectType: g.subject_type,
    subjectId: g.subject_id || null,
    subjectKey: g.subject_key,
    status: g.status,
    provenance: g.provenance,
    provenanceReason: g.provenance_reason || null,
    policyVersion: g.policy_version || null,
    grantedAt: g.granted_at || null,
    expiresAt: g.expires_at || null,
    statusChangedAt: g.status_changed_at || null,
    statusChangedBy: g.status_changed_by ? String(g.status_changed_by) : null,
    statusReasonCode: g.status_reason_code || null,
    sourceRequestId: g.source_request_id ? String(g.source_request_id) : null,
    version: g.version,
  };
}

function changeView(c, followup) {
  return {
    id: String(c.id),
    grantId: String(c.grant_id),
    userId: String(c.user_id),
    capability: c.capability,
    action: c.action,
    fromStatus: c.from_status,
    toStatus: c.to_status,
    actorId: c.actor_id ? String(c.actor_id) : null,
    reasonCode: c.reason_code || null,
    note: c.note || null,
    createdAt: c.created_at,
    followup: followup ? {
      id: String(followup.id),
      status: followup.status,
      note: followup.note || null,
      completedBy: followup.completed_by ? String(followup.completed_by) : null,
      completedAt: followup.completed_at || null,
    } : null,
  };
}

const GRANT_SELECT = `
  SELECT g.*,
         NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), '') AS holder_name
    FROM access_grants g
    JOIN users u ON u.id = g.user_id`;

async function loadGrantForReview(user, grantId, db = pool) {
  if (!/^\d{1,18}$/.test(String(grantId))) throw err(404, 'access_grant_not_found', 'Access grant not found.');
  const reviewer = await loadReviewer(user, db);
  const { rows } = await db.query(`${GRANT_SELECT} WHERE g.id = $1`, [grantId]);
  const g = rows[0];
  const authority = g ? resolver.canReview(reviewer, { applicant_id: g.user_id, capability: g.capability }) : { allowed: false };
  if (!g || !authority.allowed) {
    if (g && authority.reason === 'self_review_forbidden') throw err(403, 'self_review_forbidden', 'You cannot change your own access.');
    throw err(404, 'access_grant_not_found', 'Access grant not found.');
  }
  return { grant: g, reviewer };
}

/**
 * D-1064/D-1066/D-1067: the change queue. One kind at a time; every row
 * is scoped to the capabilities the reviewer may decide, so a reviewer
 * with no grant scope reads an empty queue, never a 403.
 */
async function listChangeQueue(user, { kind = 'suspended', limit = 25, after = null } = {}) {
  if (!QUEUE_KINDS.includes(kind)) throw err(400, 'validation_failed', 'Unknown queue kind.', { fields: { kind: 'invalid' } });
  // Reviewer 851-900 re-audit: a malformed cursor is a client bug, never
  // a silent restart at page one (the access and provisioning queues
  // already 400 the same way). Validated before any read so a bad cursor
  // cannot masquerade as an empty or first page.
  if (after != null && after !== '' && !/^\d{1,18}$/.test(String(after))) {
    throw err(400, 'validation_failed', 'Invalid cursor.', { fields: { after: 'invalid' } });
  }
  const lim = Math.max(1, Math.min(100, Number(limit) || 25));
  const reviewer = await loadReviewer(user);
  const caps = reviewableCapabilities(reviewer);
  if (!caps.length) return { items: [], total: 0, nextCursor: null, kind };
  const afterId = after != null && after !== '' ? Number(after) : null;

  if (kind === 'followups') {
    const where = ['f.status = \'pending\'', 'c.capability = ANY($1::text[])'];
    const params = [caps];
    if (afterId != null) { where.push('f.id < $2'); params.push(afterId); }
    const { rows } = await pool.query(
      `SELECT f.id AS followup_id, f.status AS followup_status, f.note AS followup_note,
              f.created_at AS followup_created,
              c.id AS change_id, c.action AS change_action, c.from_status AS change_from, c.to_status AS change_to,
              c.actor_id AS change_actor, c.reason_code AS change_reason, c.note AS change_note, c.created_at AS change_created,
              g.*, NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), '') AS holder_name
         FROM access_grant_change_followups f
         JOIN access_grant_changes c ON c.id = f.change_id
         JOIN access_grants g ON g.id = c.grant_id
         JOIN users u ON u.id = g.user_id
        WHERE ${where.join(' AND ')}
        ORDER BY f.id DESC LIMIT $${params.length + 1}`,
      [...params, lim + 1],
    );
    const { rows: totalRows } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM access_grant_change_followups f
        JOIN access_grant_changes c ON c.id = f.change_id
        WHERE f.status = 'pending' AND c.capability = ANY($1::text[])`,
      [caps],
    );
    const page = rows.slice(0, lim);
    return {
      items: page.map((r) => ({
        kind: 'followup',
        grant: grantView(r),
        change: changeView({
          id: r.change_id, grant_id: r.grant_id, user_id: r.user_id, capability: r.capability,
          action: r.change_action, from_status: r.change_from, to_status: r.change_to,
          actor_id: r.change_actor, reason_code: r.change_reason, note: r.change_note, created_at: r.change_created,
        }, {
          id: r.followup_id, status: r.followup_status, note: r.followup_note,
          completed_by: null, completed_at: null,
        }),
        followup: { id: String(r.followup_id), status: r.followup_status, note: r.followup_note || null, completedBy: null, completedAt: null },
      })),
      total: totalRows[0].n,
      nextCursor: rows.length > lim ? String(page[page.length - 1].followup_id) : null,
      kind,
    };
  }

  if (kind === 'recent') {
    const where = ['c.capability = ANY($1::text[])'];
    const params = [caps];
    if (afterId != null) { where.push('c.id < $2'); params.push(afterId); }
    const { rows } = await pool.query(
      `SELECT c.id AS change_id, c.grant_id AS change_grant_id, c.user_id AS change_user_id,
              c.capability AS change_capability, c.action AS change_action,
              c.from_status AS change_from, c.to_status AS change_to,
              c.actor_id AS change_actor, c.reason_code AS change_reason, c.note AS change_note,
              c.created_at AS change_created,
              f.id AS followup_id, f.status AS followup_status, f.note AS followup_note,
              f.completed_by AS followup_by, f.completed_at AS followup_at,
              g.*, NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), '') AS holder_name
         FROM access_grant_changes c
         JOIN access_grants g ON g.id = c.grant_id
         JOIN users u ON u.id = g.user_id
         LEFT JOIN access_grant_change_followups f ON f.change_id = c.id
        WHERE ${where.join(' AND ')}
        ORDER BY c.id DESC LIMIT $${params.length + 1}`,
      [...params, lim + 1],
    );
    const { rows: totalRows } = await pool.query(
      'SELECT COUNT(*)::int AS n FROM access_grant_changes c WHERE c.capability = ANY($1::text[])',
      [caps],
    );
    const page = rows.slice(0, lim);
    return {
      items: page.map((r) => ({
        kind: 'change',
        grant: grantView(r),
        change: changeView({
          id: r.change_id, grant_id: r.change_grant_id, user_id: r.change_user_id,
          capability: r.change_capability, action: r.change_action,
          from_status: r.change_from, to_status: r.change_to,
          actor_id: r.change_actor, reason_code: r.change_reason, note: r.change_note,
          created_at: r.change_created,
        }, r.followup_id ? {
          id: r.followup_id, status: r.followup_status, note: r.followup_note,
          completed_by: r.followup_by, completed_at: r.followup_at,
        } : null),
        followup: null,
      })),
      total: totalRows[0].n,
      nextCursor: rows.length > lim ? String(page[page.length - 1].change_id) : null,
      kind,
    };
  }

  const grantWhere = {
    suspended: [`g.status = 'suspended'`],
    expiring: [`g.expires_at IS NOT NULL`, `g.expires_at > NOW()`,
      `g.expires_at <= NOW() + ($2::int || ' days')::interval`, `g.status IN ('active', 'suspended')`],
    expired: [`(g.status = 'expired' OR (g.expires_at IS NOT NULL AND g.expires_at <= NOW() AND g.status IN ('active', 'suspended')))`],
  }[kind];
  const where = [...grantWhere, 'g.capability = ANY($1::text[])'];
  const params = [caps];
  if (kind === 'expiring') params.push(EXPIRING_WINDOW_DAYS);
  if (afterId != null) { where.push(`g.id < $${params.length + 1}`); params.push(afterId); }
  const { rows } = await pool.query(
    `${GRANT_SELECT} WHERE ${where.join(' AND ')} ORDER BY g.id DESC LIMIT $${params.length + 1}`,
    [...params, lim + 1],
  );
  const countParams = kind === 'expiring' ? [caps, EXPIRING_WINDOW_DAYS] : [caps];
  const { rows: totalRows } = await pool.query(
    `SELECT COUNT(*)::int AS n FROM access_grants g WHERE ${grantWhere.join(' AND ')} AND g.capability = ANY($1::text[])`,
    countParams,
  );
  const page = rows.slice(0, lim);
  // Each grant row carries its latest change, so the queue shows who did
  // what without a second query per row.
  const latest = page.length ? (await pool.query(
    `SELECT DISTINCT ON (grant_id) grant_id, id, action, from_status, to_status, actor_id, reason_code, note, created_at
       FROM access_grant_changes WHERE grant_id = ANY($1::bigint[]) ORDER BY grant_id, id DESC`,
    [page.map((r) => r.id)],
  )).rows : [];
  const latestByGrant = new Map(latest.map((c) => [String(c.grant_id), c]));
  return {
    items: page.map((r) => {
      const c = latestByGrant.get(String(r.id));
      return {
        kind: 'grant',
        grant: grantView(r),
        change: c ? changeView({
          id: c.id, grant_id: c.grant_id, user_id: r.user_id, capability: r.capability,
          action: c.action, from_status: c.from_status, to_status: c.to_status,
          actor_id: c.actor_id, reason_code: c.reason_code, note: c.note, created_at: c.created_at,
        }, null) : null,
        followup: null,
      };
    }),
    total: totalRows[0].n,
    nextCursor: rows.length > lim ? String(page[page.length - 1].id) : null,
    kind,
  };
}

/** The change history for one grant, newest first, with follow-up state. */
async function listGrantChanges(user, grantId) {
  const { grant } = await loadGrantForReview(user, grantId);
  const { rows } = await pool.query(
    `SELECT c.*, f.id AS followup_id, f.status AS followup_status, f.note AS followup_note,
            f.completed_by AS followup_by, f.completed_at AS followup_at
       FROM access_grant_changes c
       LEFT JOIN access_grant_change_followups f ON f.change_id = c.id
      WHERE c.grant_id = $1 ORDER BY c.id DESC`,
    [grant.id],
  );
  return {
    grant: grantView({ ...grant, holder_name: grant.holder_name }),
    changes: rows.map((r) => changeView(r, r.followup_id ? {
      id: r.followup_id, status: r.followup_status, note: r.followup_note,
      completed_by: r.followup_by, completed_at: r.followup_at,
    } : null)),
  };
}

/**
 * D-1065: what a revocation would touch, computed read-only from the
 * same sources changeGrant() acts on. Nothing here changes state.
 */
async function getRevocationPreview(user, grantId) {
  const { grant } = await loadGrantForReview(user, grantId);
  const g = grantView({ ...grant, holder_name: grant.holder_name });
  let toolListingsToUnpublish = 0;
  if (g.capability === 'tool_owner.list_equipment') {
    const { rows } = await pool.query(
      'SELECT COUNT(*)::int AS n FROM tool_rentals WHERE user_id = $1 AND is_available = TRUE',
      [grant.user_id],
    );
    toolListingsToUnpublish = rows[0].n;
  }
  let investorAudience = null;
  if (g.capability === 'investor.reporting') {
    const { rows } = await pool.query(
      'SELECT datasets, entity_ids FROM investor_reporting_audiences WHERE grant_id = $1',
      [grant.id],
    );
    if (rows[0]) {
      investorAudience = {
        datasets: rows[0].datasets || [],
        entityCount: (rows[0].entity_ids || []).length,
      };
    }
  }
  const { rows: others } = await pool.query(
    `${GRANT_SELECT} WHERE g.user_id = $1 AND g.id <> $2 ORDER BY g.id`,
    [grant.user_id, grant.id],
  );
  let sourceRequest = null;
  if (grant.source_request_id) {
    const { rows } = await pool.query(
      'SELECT id, capability, status FROM access_requests WHERE id = $1',
      [grant.source_request_id],
    );
    if (rows[0]) {
      sourceRequest = { id: String(rows[0].id), capability: rows[0].capability, status: rows[0].status };
    }
  }
  return {
    grant: g,
    effects: {
      toolListingsToUnpublish,
      investorAudience,
      otherGrants: others.map((o) => grantView(o)),
      otherGrantCount: others.length,
      sourceRequest,
    },
  };
}

/**
 * D-1068: the holder's other grants, flagged so the reviewer can check
 * whether unrelated access should also change. A report only: it never
 * acts on the other grants.
 */
async function getRelatedAccess(user, grantId) {
  const { grant } = await loadGrantForReview(user, grantId);
  const g = grantView({ ...grant, holder_name: grant.holder_name });
  const { rows } = await pool.query(
    `${GRANT_SELECT} WHERE g.user_id = $1 AND g.id <> $2 ORDER BY g.id`,
    [grant.user_id, grant.id],
  );
  const familyOf = (cap) => String(cap).split('.')[0];
  const others = rows.map((o) => {
    const v = grantView(o);
    return {
      ...v,
      sameSubject: o.subject_key === grant.subject_key,
      sameFamily: familyOf(o.capability) === familyOf(grant.capability),
    };
  });
  return {
    grant: g,
    otherGrants: others,
    summary: {
      total: others.length,
      sameSubject: others.filter((o) => o.sameSubject).length,
      sameFamily: others.filter((o) => o.sameFamily).length,
      unrelated: others.filter((o) => !o.sameSubject && !o.sameFamily).length,
    },
  };
}

/**
 * D-1067: close a reinstatement follow-up with a note. The follow-up
 * lives in its own table, so closing it writes no history row and bumps
 * no grant version.
 */
async function completeFollowup(user, changeId, { note } = {}) {
  if (!/^\d{1,18}$/.test(String(changeId))) throw err(404, 'access_grant_change_not_found', 'Change not found.');
  if (!note || !String(note).trim()) throw err(400, 'validation_failed', 'A follow-up note is required.', { fields: { note: 'required' } });
  if (String(note).length > 1000) throw err(400, 'validation_failed', 'The note is too long.', { fields: { note: 'too_long' } });
  const reviewer = await loadReviewer(user);
  const { rows } = await pool.query(
    `SELECT c.*, f.id AS followup_id, f.status AS followup_status
       FROM access_grant_changes c
       LEFT JOIN access_grant_change_followups f ON f.change_id = c.id
      WHERE c.id = $1`,
    [changeId],
  );
  const row = rows[0];
  const authority = row ? resolver.canReview(reviewer, { applicant_id: row.user_id, capability: row.capability }) : { allowed: false };
  if (!row || !authority.allowed) {
    if (row && authority.reason === 'self_review_forbidden') throw err(403, 'self_review_forbidden', 'You cannot review your own access.');
    throw err(404, 'access_grant_change_not_found', 'Change not found.');
  }
  if (!row.followup_id) throw err(409, 'no_followup', 'This change has no follow-up.');
  if (row.followup_status !== 'pending') throw err(409, 'followup_done', 'This follow-up is already closed.');
  const { rows: out } = await pool.query(
    `UPDATE access_grant_change_followups
        SET status = 'done', note = $2, completed_by = $3, completed_at = NOW()
      WHERE id = $1 AND status = 'pending'
      RETURNING id, change_id, status, note, completed_by, completed_at, created_at`,
    [row.followup_id, String(note).trim(), user.id],
  );
  if (!out[0]) throw err(409, 'followup_done', 'This follow-up is already closed.');
  return { status: 200, body: { followup: {
    id: String(out[0].id), changeId: String(out[0].change_id), status: out[0].status,
    note: out[0].note, completedBy: String(out[0].completed_by), completedAt: out[0].completed_at,
  } } };
}

/**
 * Called by reviewService.changeGrant() inside its transaction, after the
 * grant row is updated. A reinstatement also opens a pending follow-up
 * (D-1067). G17-B2: reinstatement restores access immediately, including
 * tool listing visibility (suspension hides listings via the grant
 * checks; it never unpublishes them), so the follow-up confirms the
 * holder knows they are back and is working again, not a re-publish.
 */
async function recordGrantChange(client, { grantId, userId, capability, action, fromStatus, toStatus, actorId, reasonCode, note = null }) {
  const { rows } = await client.query(
    `INSERT INTO access_grant_changes
       (grant_id, user_id, capability, action, from_status, to_status, actor_id, reason_code, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [grantId, userId, capability, action, fromStatus, toStatus, actorId, reasonCode, note],
  );
  const changeId = rows[0].id;
  if (action === 'reinstate') {
    await client.query(
      'INSERT INTO access_grant_change_followups (change_id) VALUES ($1)',
      [changeId],
    );
  }
  return changeId;
}

module.exports = {
  QUEUE_KINDS, EXPIRING_WINDOW_DAYS,
  listChangeQueue, listGrantChanges, getRevocationPreview, getRelatedAccess,
  completeFollowup, recordGrantChange,
};
