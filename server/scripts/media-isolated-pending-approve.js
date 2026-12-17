'use strict';

// Checker half for disposable Media/Credit isolated verifiers. The two-admin
// rule and TOTP step-up stay in force; the scripts only supply the second
// seeded admin and the fixture TOTP secret provisioned by
// fixtures.seed() (the CI harness never runs the env script's TOTP step).
const { authenticator } = require('@otplib/v12-adapter');
const { decrypt } = require('../utils/encryption');
const { issueStepupChallenge } = require('../services/stepupChallengeService');
const { TOTP_TIME_STEP_SECONDS } = require('../services/totpReplayGuard');
const {
  decideOversightAction,
  decidePendingAction,
  resolveCheckerStepupAmountCents,
} = require('../services/oxsteedCreditPendingActionService');

// The shared TOTP replay guard consumes one verification per user per
// 30-second step (totp_used_counters); a second decision by the same checker
// in the same step fails with credit_stepup_challenge_reused. The harness
// decides twice in quick succession (business + restaurant), and the Credit
// verifier runs right after in a separate process, so wait for a fresh step
// when this checker already consumed the current one. The counter lives in
// the shared DB, so this is correct across both verifier processes.
async function waitForFreshTotpStep(pool, userId) {
  for (;;) {
    const step = Math.floor(Date.now() / (TOTP_TIME_STEP_SECONDS * 1000));
    const { rows } = await pool.query(
      'SELECT max_counter FROM totp_used_counters WHERE user_id = $1',
      [userId]
    );
    if (!rows[0] || Number(rows[0].max_counter) < step) return;
    const msUntilNext = (step + 1) * TOTP_TIME_STEP_SECONDS * 1000 - Date.now() + 250;
    await new Promise((resolve) => setTimeout(resolve, msUntilNext));
  }
}

async function approveIsolatedPendingAction(pool, { actionId, decidedBy, oversight }) {
  const { rows: actions } = await pool.query(
    'SELECT action_type, payload FROM oxsteed_credit_pending_actions WHERE id = $1',
    [actionId]
  );
  if (!actions[0]) throw new Error(`Pending action ${actionId} was not found`);
  await waitForFreshTotpStep(pool, decidedBy);
  const amountCents = await resolveCheckerStepupAmountCents(pool, actions[0]);
  const issued = await issueStepupChallenge({
    actorUserId: decidedBy,
    actionType: 'pending_action_approve',
    amountCents: amountCents || 1,
  });
  const { rows: secrets } = await pool.query(
    'SELECT totp_secret FROM users WHERE id = $1',
    [decidedBy]
  );
  if (!secrets[0]?.totp_secret) throw new Error('Isolated checker is missing a TOTP secret');
  const params = {
    actionId,
    decidedBy,
    decision: 'approved',
    stepupChallengeId: issued.challenge.id,
    stepupCode: authenticator.generate(decrypt(secrets[0].totp_secret, { purpose: 'tokens', table: 'users', column: 'totp_secret', rowId: decidedBy })),
  };
  return oversight ? decideOversightAction(params) : decidePendingAction(params);
}

module.exports = { approveIsolatedPendingAction };
