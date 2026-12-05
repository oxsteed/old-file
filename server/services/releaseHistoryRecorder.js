'use strict';

// Slice C item 32 (Q6): automated release-history recording.
//
// Release history used to be recorded only by hand from the admin
// Reliability workspace (POST /admin/super/reliability/releases);
// the controller header said so outright ("there is no CI/deploy
// webhook feed yet") and the audit re-verified it still manual-only.
// The automated replacement hooks into the deploy record path the
// server already owns: at startup the running process knows its own
// release (utils/release getReleaseMetadata, the same source behind
// /ready and the current-release panel), so it records that release
// into release_history when no deployed row for the same commit exists
// yet. The manual endpoint stays for rollbacks, failed deploys, and
// corrections; auto rows are marked source='auto' so the two are
// distinguishable in the UI. A deploy that cannot identify its own
// commit records nothing (fail closed, warn-logged) rather than a
// guessed row. Two processes booting the same release race safely:
// the partial unique index on (commit_sha) for auto deployed rows
// makes the second insert a no-op.

const logger = require('../utils/logger');
const { getReleaseMetadata } = require('../utils/release');

async function recordCurrentReleaseIfNew(db) {
  const metadata = getReleaseMetadata();
  const commitSha = metadata?.gitSha || null;
  if (!commitSha) {
    logger.warn('Release auto-record skipped: running release has no commit SHA');
    return { recorded: false, reason: 'no_git_sha' };
  }
  const version = String(metadata.release || '').trim() || commitSha.slice(0, 12);
  const { rows } = await db.query(
    `INSERT INTO release_history (version, commit_sha, status, deployed_by, notes, source)
     VALUES ($1, $2, 'deployed', NULL, $3, 'auto')
     ON CONFLICT (commit_sha) WHERE status = 'deployed' AND source = 'auto' DO NOTHING
     RETURNING id, version, commit_sha, status, deployed_at, source`,
    [version, commitSha, 'Recorded automatically at server startup.']
  );
  if (!rows.length) {
    return { recorded: false, reason: 'already_recorded' };
  }
  logger.info('Release recorded automatically', { version, commitSha: commitSha.slice(0, 12) });
  return { recorded: true, release: rows[0] };
}

module.exports = { recordCurrentReleaseIfNew };
