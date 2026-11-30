#!/usr/bin/env node
'use strict';

/**
 * Backfill user_verification_records for existing users.
 *   node scripts/backfillUserVerificationRecords.cjs --dry-run   counts only
 *   node scripts/backfillUserVerificationRecords.cjs --apply     inserts rows
 *
 * For every user with at least one of email_verified / is_verified /
 * background_check_passed true, inserts one legacy record per true flag.
 * Legacy rows never invent a verifier, a date, or an ID that was never
 * recorded: verified_by, verified_at and id_document_type stay NULL.
 * Idempotent: re-running inserts zero new rows (partial unique index plus
 * ON CONFLICT DO NOTHING). Prints counts only, no personal identifiers.
 *
 * The production run is a manual deploy-time step (Emile's domain); this
 * script never runs automatically and never touches production on its own.
 */

const LEGACY_NOTE = 'Carried over from pre-system verification flags; original verifier and date unknown.';
const FLAG_COLUMNS = [
  ['email_verified', 'email'],
  ['is_verified', 'identity'],
  ['background_check_passed', 'background_check'],
];
const BATCH_SIZE = 500;

async function runBackfill({ pool, mode = 'dry_run' }) {
  const counts = { users: 0, flags: 0, inserted: 0, skipped: 0 };
  let lastId = null;
  for (;;) {
    const { rows: users } = await pool.query(
      `SELECT id, email_verified, is_verified, background_check_passed
         FROM users
        WHERE (email_verified OR is_verified OR background_check_passed)
          AND ($1::uuid IS NULL OR id > $1::uuid)
        ORDER BY id ASC
        LIMIT $2`,
      [lastId, BATCH_SIZE]
    );
    if (users.length === 0) break;
    counts.users += users.length;
    for (const user of users) {
      for (const [column, type] of FLAG_COLUMNS) {
        if (!user[column]) continue;
        counts.flags += 1;
        if (mode !== 'apply') {
          counts.skipped += 1;
          continue;
        }
        const { rowCount } = await pool.query(
          `INSERT INTO user_verification_records
             (user_id, verification_type, method, verified_by, verified_at, id_document_type, note)
           VALUES ($1, $2, 'legacy_backfill', NULL, NULL, NULL, $3)
           ON CONFLICT (user_id, verification_type) WHERE method = 'legacy_backfill' DO NOTHING`,
          [user.id, type, LEGACY_NOTE]
        );
        if (rowCount === 1) counts.inserted += 1;
        else counts.skipped += 1;
      }
    }
    lastId = users[users.length - 1].id;
    if (users.length < BATCH_SIZE) break;
  }
  return counts;
}

if (require.main === module) {
  (async () => {
    const args = process.argv.slice(2);
    const mode = args.includes('--apply') ? 'apply' : 'dry_run';
    const pool = require('../db');
    try {
      const counts = await runBackfill({ pool, mode });
      process.stdout.write(`${JSON.stringify({ mode, counts }, null, 2)}\n`);
    } catch (e) {
      process.stderr.write(`backfill failed: ${e.message}\n`);
      process.exitCode = 1;
    } finally {
      await pool.end();
    }
  })();
}

module.exports = { runBackfill, LEGACY_NOTE };
