'use strict';

// Checker half for disposable Media/Credit isolated verifiers. The two-admin
// rule and TOTP step-up stay in force; the scripts only supply the second
// seeded admin and the fixture TOTP secret written by credit-isolated-env.sh.
const { authenticator } = require('@otplib/v12-adapter');
const { decrypt } = require('../utils/encryption');
const { issueStepupChallenge } = require('../services/stepupChallengeService');
const {
  decideOversightAction,
  decidePendingAction,
  resolveCheckerStepupAmountCents,
} = require('../services/oxsteedCreditPendingActionService');

async function approveIsolatedPendingAction(pool, { actionId, decidedBy, oversight }) {
  const { rows: actions } = await pool.query(
    'SELECT action_type, payload FROM oxsteed_credit_pending_actions WHERE id = $1',
    [actionId]
  );
  if (!actions[0]) throw new Error(`Pending action ${actionId} was not found`);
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
    stepupCode: authenticator.generate(decrypt(secrets[0].totp_secret)),
  };
  return oversight ? decideOversightAction(params) : decidePendingAction(params);
}

module.exports = { approveIsolatedPendingAction };
