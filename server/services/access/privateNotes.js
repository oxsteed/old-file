'use strict';

/**
 * Private reviewer notes on a case (Group 17 slice 6, 877, D-1055).
 *
 * One note per case, shared by the access and provisioning halves.
 * Reviewer-only: no applicant endpoint selects this table, and the
 * applicant timeline never carries internal notes. A note edit writes
 * no history row and bumps no version — both history tables carry
 * UNIQUE (request_id, request_version), so a history row would force a
 * case version bump on every note save and invalidate in-progress
 * decisions. updated_by/updated_at is the audit trail for the note.
 *
 * G17-B11: the note row carries its own version (migration
 * 20261211143000), incremented on every save. A caller that passes
 * expectedVersion (the version it read, or null when there was no
 * note) gets a 409 private_note_conflict carrying the current note
 * when another reviewer saved first, instead of silently overwriting
 * their text. The compare-and-swap is a single conditional statement,
 * so two concurrent saves cannot both win. A caller that omits
 * expectedVersion keeps the legacy unconditional save; that path
 * exists for the provisioning half, which does not send one yet.
 */

const pool = require('../../db');
const { err } = require('./accessService')._internal;

const CASE_KINDS = Object.freeze(['access', 'provisioning']);

// A blank note clears the note: there is no reason to keep an empty
// private note on the case, and a cleared note reads as absent.
function cleanNote(note) {
  if (note == null) return null;
  if (typeof note !== 'string') throw err(400, 'validation_failed', 'Note must be text.', { fields: { note: 'invalid' } });
  const trimmed = note.trim();
  if (!trimmed) return null;
  if (trimmed.length > 2000) throw err(400, 'validation_failed', 'Note too long.', { fields: { note: 'too_long' } });
  return trimmed;
}

function toView(row) {
  if (!row) return null;
  return {
    note: row.note,
    updatedBy: String(row.updated_by),
    updatedAt: row.updated_at,
    createdAt: row.created_at,
    version: Number(row.version),
  };
}

const NOTE_COLUMNS = 'note, updated_by, updated_at, created_at, version';

async function getNote(kind, caseId, db = pool) {
  if (!CASE_KINDS.includes(kind)) throw err(400, 'validation_failed', 'Unknown case.', { fields: { caseKind: 'invalid' } });
  const { rows } = await db.query(
    `SELECT ${NOTE_COLUMNS} FROM review_case_private_notes
      WHERE case_kind = $1 AND case_id = $2`,
    [kind, String(caseId)],
  );
  return toView(rows[0]);
}

async function conflict(kind, caseId, db) {
  const current = await getNote(kind, caseId, db);
  throw err(409, 'private_note_conflict',
    'Another reviewer saved a newer note. Review it before saving again.',
    { current });
}

async function saveNote(kind, caseId, reviewerId, note, db = pool, { expectedVersion } = {}) {
  if (!CASE_KINDS.includes(kind)) throw err(400, 'validation_failed', 'Unknown case.', { fields: { caseKind: 'invalid' } });
  const clean = cleanNote(note);
  const guarded = expectedVersion !== undefined;
  if (guarded && expectedVersion !== null
    && (!Number.isInteger(expectedVersion) || expectedVersion < 1)) {
    throw err(400, 'validation_failed', 'expectedVersion must be the note version you read, or null when there was no note.',
      { fields: { expectedVersion: 'invalid' } });
  }

  if (!guarded) {
    // Legacy unconditional save (provisioning half). Still bumps the
    // note version so a guarded reader sees the row move.
    if (clean == null) {
      await db.query(
        'DELETE FROM review_case_private_notes WHERE case_kind = $1 AND case_id = $2',
        [kind, String(caseId)],
      );
      return null;
    }
    const { rows } = await db.query(
      `INSERT INTO review_case_private_notes (case_kind, case_id, note, updated_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (case_kind, case_id) DO UPDATE
         SET note = EXCLUDED.note, updated_by = EXCLUDED.updated_by, updated_at = NOW(),
             version = review_case_private_notes.version + 1
       RETURNING ${NOTE_COLUMNS}`,
      [kind, String(caseId), clean, reviewerId],
    );
    return toView(rows[0]);
  }

  if (clean == null) {
    // Clearing is a save too: it must not delete a note another
    // reviewer wrote after this one was read.
    if (expectedVersion === null) {
      const { rows } = await db.query(
        `SELECT 1 FROM review_case_private_notes WHERE case_kind = $1 AND case_id = $2`,
        [kind, String(caseId)],
      );
      if (rows.length) await conflict(kind, caseId, db);
      return null;
    }
    const { rows } = await db.query(
      `DELETE FROM review_case_private_notes
        WHERE case_kind = $1 AND case_id = $2 AND version = $3
        RETURNING ${NOTE_COLUMNS}`,
      [kind, String(caseId), expectedVersion],
    );
    if (!rows.length) await conflict(kind, caseId, db);
    return null;
  }

  if (expectedVersion === null) {
    // The reviewer read no note; creating one must not overwrite a
    // note saved in the meantime.
    const { rows } = await db.query(
      `INSERT INTO review_case_private_notes (case_kind, case_id, note, updated_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (case_kind, case_id) DO NOTHING
       RETURNING ${NOTE_COLUMNS}`,
      [kind, String(caseId), clean, reviewerId],
    );
    if (!rows.length) await conflict(kind, caseId, db);
    return toView(rows[0]);
  }

  const { rows } = await db.query(
    `UPDATE review_case_private_notes
        SET note = $3, updated_by = $4, updated_at = NOW(), version = version + 1
      WHERE case_kind = $1 AND case_id = $2 AND version = $5
      RETURNING ${NOTE_COLUMNS}`,
    [kind, String(caseId), clean, reviewerId, expectedVersion],
  );
  if (!rows.length) await conflict(kind, caseId, db);
  return toView(rows[0]);
}

module.exports = { CASE_KINDS, getNote, saveNote, cleanNote };
