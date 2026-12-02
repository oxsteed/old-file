'use strict';

/**
 * D-1060 (Group 17 slice 7, 882): the owning-team registry for
 * provisioning handoff. A team is a code, not a person: there is no team
 * membership model, so a handoff notifies nobody and the queue is the
 * surface where handed-off cases are visible. The default team is derived
 * from the request kind; the reviewer may pick another team at handoff.
 * Localized names live in progressiveAccess.provisioning.teams.<code>.
 */

const TEAMS = Object.freeze([
  'admin_accounts',
  'platform_credentials',
  'partnerships',
  'operations',
]);

const DEFAULT_TEAM_BY_KIND = Object.freeze({
  staff_reviewer: 'admin_accounts',
  staff_support: 'admin_accounts',
  staff_operations: 'admin_accounts',
  device: 'platform_credentials',
  service_account: 'platform_credentials',
  partner_application: 'partnerships',
});

function isTeam(value) {
  return TEAMS.includes(value);
}

function defaultTeamForKind(kind) {
  return DEFAULT_TEAM_BY_KIND[kind] || 'operations';
}

module.exports = { TEAMS, DEFAULT_TEAM_BY_KIND, isTeam, defaultTeamForKind };
