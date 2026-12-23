// server/jobs/escalationPolicySweeper.js
// Slice C item 30 (G18-A7): time-based escalation never fired —
// policies carry wait_minutes per step but nothing in server/services/
// or server/jobs/ ever read them.
//
// This sweeper runs every 15 minutes and executes due policy steps for
// conversations a human already escalated (status 'escalated', with
// escalation_history). The next step is due when the last history row
// is older than that step's wait_minutes. Executing a step means:
// notify the step's target (resolved through the same
// resolveEscalationStepTarget the manual trigger uses) and record an
// escalation_history row marked execution_source='sweeper'.
//
// Reassignment stays a human act: the sweeper NEVER writes
// support_conversations.agent_id. A step whose target cannot be
// resolved to a user is skipped and retried on the next sweep, never
// stamped as done. The history row itself is the idempotency marker:
// once a step executes, the next sweep computes the following step
// from the new last row, so a step can never fire twice.
//
// Follows the supportTicketSlaJob shape: fenced job lock, batched
// sweep, exported runner for tests.
'use strict';

const pool = require('../db');
const logger = require('../utils/logger');
const { withFencedJobLock } = require('./jobLockingService');
const { sendNotification } = require('../services/notificationService');
const { resolveEscalationStepTarget } = require('../services/escalationTarget');

const JOB_NAME = 'escalation-policy-sweeper';
const CRON_EXPRESSION = '*/15 * * * *'; // every 15 minutes
const BATCH_SIZE = 200;

async function sweepEscalationPolicies(db) {
  // G18R-A5: DISTINCT ON forces ORDER BY conversation_id first, so a
  // plain LIMIT always examined the same low-id head and starved the
  // tail once escalated conversations exceeded the batch. Pick each
  // conversation's latest history row in the subquery, then order the
  // batch by last execution (oldest first) so every sweep makes
  // progress on the stalest conversations and executed rows rotate to
  // the back. Conversations that exhausted their policy (or have no
  // next step) are excluded so they cannot pin the batch head forever;
  // due-ness stays in JS because escalation_history.created_at is a
  // naive TIMESTAMP with mixed wall-clock conventions.
  const { rows: candidates } = await db.query(
    `SELECT latest.conversation_id, latest.business_id,
            latest.escalation_policy_id, latest.last_step,
            latest.last_executed_at, latest.current_agent_id
       FROM (
         SELECT DISTINCT ON (eh.conversation_id)
                eh.conversation_id, eh.business_id, eh.escalation_policy_id,
                eh.escalation_step_number AS last_step,
                eh.created_at AS last_executed_at,
                c.agent_id AS current_agent_id
           FROM escalation_history eh
           JOIN support_conversations c ON c.id = eh.conversation_id
           JOIN escalation_policies ep ON ep.id = eh.escalation_policy_id
          WHERE c.status = 'escalated'
            AND ep.is_active = true
          ORDER BY eh.conversation_id, eh.created_at DESC, eh.id DESC
       ) latest
       JOIN escalation_policies ep ON ep.id = latest.escalation_policy_id
      WHERE COALESCE(latest.last_step, 0) < COALESCE(ep.max_escalation_steps, 0)
        AND EXISTS (
          SELECT 1 FROM escalation_steps ns
           WHERE ns.policy_id = latest.escalation_policy_id
             AND ns.step_number = COALESCE(latest.last_step, 0) + 1
        )
      ORDER BY latest.last_executed_at ASC NULLS FIRST, latest.conversation_id ASC
      LIMIT $1`,
    [BATCH_SIZE]
  );

  let executed = 0;
  let skipped = 0;
  let failed = 0;

  for (const candidate of candidates) {
    try {
      const nextStepNumber = (candidate.last_step || 0) + 1;
      const { rows: policyRows } = await db.query(
        'SELECT max_escalation_steps FROM escalation_policies WHERE id = $1 AND is_active = true',
        [candidate.escalation_policy_id]
      );
      if (!policyRows.length || nextStepNumber > (policyRows[0].max_escalation_steps || 0)) {
        skipped += 1;
        continue;
      }
      const { rows: stepRows } = await db.query(
        `SELECT * FROM escalation_steps
          WHERE policy_id = $1 AND step_number = $2`,
        [candidate.escalation_policy_id, nextStepNumber]
      );
      if (!stepRows.length) {
        skipped += 1;
        continue;
      }
      const step = stepRows[0];
      const waitMinutes = Number(step.wait_minutes) || 0;
      const dueAt = new Date(new Date(candidate.last_executed_at).getTime() + waitMinutes * 60 * 1000);
      if (dueAt > new Date()) {
        skipped += 1;
        continue;
      }

      const target = await resolveEscalationStepTarget(db.query.bind(db), candidate.business_id, step);
      if (!target.userId) {
        // No resolvable owner: do not stamp the step, so the next sweep
        // retries it instead of silently dropping the escalation.
        logger.warn('Escalation sweeper step has no resolvable owner', {
          conversationId: candidate.conversation_id,
          policyId: candidate.escalation_policy_id,
          stepNumber: nextStepNumber,
        });
        skipped += 1;
        continue;
      }

      const { rows: historyRows } = await db.query(
        `INSERT INTO escalation_history
           (conversation_id, business_id, escalation_policy_id,
            from_agent_id, to_agent_id, to_team_id,
            escalation_step_number, escalation_reason, execution_source)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'sweeper')
         RETURNING *`,
        [candidate.conversation_id, candidate.business_id, candidate.escalation_policy_id,
         candidate.current_agent_id, target.agentId, target.teamId,
         nextStepNumber, 'Policy step due']
      );

      await sendNotification({
        userId: target.userId,
        type: 'support_escalation_step_due',
        data: {
          conversation_id: String(candidate.conversation_id),
          business_id: String(candidate.business_id),
          policy_id: String(candidate.escalation_policy_id),
          step_number: nextStepNumber,
        },
        action_url: '/admin/support/chat', // D-2744: escalations are conversations
        idempotencyKey: `escalation:${historyRows[0].id}:step-due:${target.userId}`,
      });
      executed += 1;
    } catch (err) {
      failed += 1;
      logger.warn('Escalation sweeper step failed', {
        conversationId: candidate.conversation_id,
        error: err.message,
      });
    }
  }

  return { executed, skipped, failed, examined: candidates.length };
}

async function runEscalationPolicySweeperJob(dbClient) {
  const db = dbClient || pool;
  const result = await withFencedJobLock(JOB_NAME, async () => sweepEscalationPolicies(db), 300);
  if (result.executed > 0 || result.failed > 0) {
    logger.info('Escalation policy sweep completed', { ...result, job: JOB_NAME });
  }
  return result;
}

function startEscalationPolicySweeperJob() {
  const cron = require('node-cron');
  cron.schedule(CRON_EXPRESSION, async () => {
    try {
      await runEscalationPolicySweeperJob();
    } catch (err) {
      logger.error('Escalation policy sweeper cron error', { error: err.message });
    }
  });
  logger.info('Escalation policy sweeper job scheduled', { cron: CRON_EXPRESSION });
}

module.exports = {
  startEscalationPolicySweeperJob,
  runEscalationPolicySweeperJob,
  sweepEscalationPolicies,
  cronExpression: CRON_EXPRESSION,
};
