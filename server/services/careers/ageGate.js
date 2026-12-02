'use strict';

// 18+ gate (careers spec R9, Q9) and the identity check before accepting
// an offer (§14 Didit). Age comes from the existing age verification
// (growth_subject_eligibility, migration 99991); no date of birth is ever
// stored by Careers. Fails closed: no row means not confirmed.

const { AppError } = require('../../middleware/errorHandler');
const { isDiditVerificationFresh } = require('../../utils/diditGate');

async function isAdultConfirmed(db, userId) {
  if (!userId) return false;
  const { rows } = await db.query(
    `SELECT 1 FROM growth_subject_eligibility
      WHERE user_id = $1 AND adult_confirmed = TRUE AND revoked_at IS NULL
      LIMIT 1`,
    [userId]
  );
  return rows.length > 0;
}

async function assertAdult(db, userId) {
  if (!(await isAdultConfirmed(db, userId))) {
    throw new AppError('Confirm you are 18 or older to use Careers', 403, 'age_verification_required', {
      age: 'Careers is for people 18 and older',
    });
  }
}

// Careers requires a real Didit verification: a "skipped" status does
// not count here, unlike some marketplace flows. The users flag alone is
// NOT enough: a manually flipped didit_status used to satisfy the gate
// (the manual Verify action is removed by A2, but a flag flip in the
// database or any future writer must not be sufficient on its own).
// A fresh corroborating Didit record must exist, written only by the
// Didit flow: a verified identity_verifications row (provider 'didit',
// written by the webhook's entity link) or a didit_session_mints row
// (written when the Didit session is minted). The mint arm covers the
// webhook's best-effort entity link failing while the user row is set.
// The same 2-year freshness TTL applies to the flag and to the record.
async function isIdentityVerified(db, userId) {
  const { rows: [user] } = await db.query('SELECT didit_status, didit_verified_at FROM users WHERE id = $1', [userId]);
  if (!user || user.didit_status !== 'verified' || !isDiditVerificationFresh(user.didit_verified_at)) {
    return false;
  }
  const { rows: verifications } = await db.query(
    `SELECT updated_at FROM identity_verifications
      WHERE user_id = $1 AND provider = 'didit' AND status = 'verified'
      ORDER BY updated_at DESC LIMIT 1`,
    [userId]
  );
  if (verifications.length > 0 && isDiditVerificationFresh(verifications[0].updated_at)) {
    return true;
  }
  const { rows: mints } = await db.query(
    `SELECT minted_at FROM didit_session_mints
      WHERE user_id = $1 ORDER BY minted_at DESC LIMIT 1`,
    [userId]
  );
  return mints.length > 0 && isDiditVerificationFresh(mints[0].minted_at);
}

module.exports = { isAdultConfirmed, assertAdult, isIdentityVerified };
