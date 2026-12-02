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

async function getNote(kind, caseId, db = pool) {
  if (!CASE_KINDS.includes(kind)) throw err(400, 'validation_failed', 'Unknown case.', { fields: { caseKind: 'invalid' } });
  const { rows } = await db.query(
    `SELECT note, updated_by, updated_at, created_at FROM review_case_private_notes
      WHERE case_kind = $1 AND case_id = $2`,
    [kind, String(caseId)],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    note: row.note,
    updatedBy: String(row.updated_by),
    updatedAt: row.updated_at,
    createdAt: row.created_at,
  };
}

async function saveNote(kind, caseId, reviewerId, note, db = pool) {
  const clean = cleanNote(note);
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
       SET note = EXCLUDED.note, updated_by = EXCLUDED.updated_by, updated_at = NOW()
     RETURNING note, updated_by, updated_at, created_at`,
    [kind, String(caseId), clean, reviewerId],
  );
  const row = rows[0];
  return {
    note: row.note,
    updatedBy: String(row.updated_by),
    updatedAt: row.updated_at,
    createdAt: row.created_at,
  };
}

module.exports = { CASE_KINDS, getNote, saveNote, cleanNote };
