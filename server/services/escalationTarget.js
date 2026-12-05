'use strict';

// Slice C item 30 (G18-A7): shared resolution of an escalation step's
// target. The manual trigger (escalationPoliciesController) and the
// time-based sweeper (jobs/escalationPolicySweeper) must notify the same
// person: the agent the step names, the manager of the team it names,
// or a manager agent for the business. The resolver returns the agent
// row and its user id; callers decide what to do with it (the trigger
// reassigns because a human invoked it; the sweeper only notifies).

const supportEmployerService = require('./supportEmployerService');

async function resolveEscalationStepTarget(query, businessId, step) {
  let agentId = null;
  let teamId = null;

  if (step.escalate_to_agent_id) {
    agentId = step.escalate_to_agent_id;
  } else if (step.escalate_to_team_id) {
    teamId = step.escalate_to_team_id;
    const team = await query(
      'SELECT manager_id FROM support_teams WHERE id = $1 AND business_id = $2 AND is_active = true',
      [step.escalate_to_team_id, businessId]
    );
    if (team.rows.length && team.rows[0].manager_id) {
      agentId = team.rows[0].manager_id;
    }
  } else if (step.escalate_to_manager) {
    const employerIds = await supportEmployerService.employerIdsForConversationBusiness(businessId);
    const manager = await query(
      'SELECT sa.id FROM support_agents sa WHERE sa.role = $1 AND sa.employer_id = ANY($2::uuid[]) LIMIT 1',
      ['manager', employerIds]
    );
    if (manager.rows.length) {
      agentId = manager.rows[0].id;
    }
  }

  let userId = null;
  if (agentId) {
    const agent = await query(
      'SELECT user_id FROM support_agents WHERE id = $1',
      [agentId]
    );
    userId = agent.rows[0]?.user_id || null;
  }

  return { agentId, teamId, userId };
}

module.exports = { resolveEscalationStepTarget };
