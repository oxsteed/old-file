'use strict';

// G12R (2026-12-13): source pins for the re-audit guards whose behavior
// is covered end to end by the group12 slice DB tests. These fail if a
// guard is removed without a deliberate decision.
const fs = require('fs');
const path = require('path');

const controller = fs.readFileSync(
  path.join(__dirname, '..', 'controllers', 'franchiseController.js'), 'utf8');
const territory = fs.readFileSync(
  path.join(__dirname, '..', 'controllers', 'franchiseTerritoryController.js'), 'utf8');
const catalog = fs.readFileSync(
  path.join(__dirname, '..', 'utils', 'notificationTypeCatalog.js'), 'utf8');

describe('G12R franchise re-audit guards', () => {
  test('B1: ticket link never passes on own location alone', () => {
    expect(controller).toContain('ticket_linked_elsewhere');
    expect(controller).not.toContain('!filerIsApplicant && !locationOk');
  });

  test('A1: PATCH launch enforces fee, training, checklist, approved', () => {
    expect(controller).toContain('G12R-A1');
    expect(controller).toContain('franchise_initial_fee_uncollected');
    expect(controller).toContain('franchise_checklist_incomplete');
  });

  test('B2: handoff approval requires consent and strips residue', () => {
    expect(controller).toContain('handoff_incoming_not_consented');
    expect(controller).toContain('incoming_accepted_at');
    expect(controller).toContain('G12R-B2 residue');
  });

  test('B3/B7: managers are members and removable', () => {
    expect(controller).toContain('franchise_location_managers\n      WHERE application_id = $1 AND manager_user_id = $2');
    expect(controller).toContain("membershipKind = inviteRows.length ? 'invitee' : (teamRows.length ? 'helper' : 'manager')");
  });

  test('B6: evidence required before resolved or verified', () => {
    expect(controller).toContain('corrective_action_evidence_required');
    expect(controller).toContain('evidence_action_verified');
  });

  test('A2/B5: silent-transition notification types are cataloged', () => {
    for (const type of [
      'franchise_readiness_reviewed', 'franchise_training_assigned',
      'franchise_team_assigned', 'franchise_manager_assignment',
      'franchise_invitation_answered', 'franchise_announcement_posted',
      'franchise_corrective_action_reviewed', 'franchise_candidate_decided',
      'franchise_handoff_initiated', 'franchise_handoff_cancelled',
      'franchise_escalation_created',
    ]) {
      expect(catalog).toContain(type);
      expect(controller).toContain(type);
    }
  });

  test('B4/B11: territory jobs scope by region/country, no USD default', () => {
    expect(territory).not.toContain("|| 'usd'");
    expect(territory).toContain('location_country_code');
  });

  test('B8: honest totals and wider unions', () => {
    expect(controller).toContain('open_tickets_truncated');
    expect(controller).toContain("'ops_appointment' AS kind");
    expect(controller).toContain("'access_removed' AS kind");
  });
});
