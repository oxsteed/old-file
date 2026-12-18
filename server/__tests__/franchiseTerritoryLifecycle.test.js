'use strict';

describe('franchise territory helper lifecycle contract', () => {
  test('territory counts and lists only active, non-deleted helper accounts', () => {
    const fs = require('fs');
    const src = fs.readFileSync(require.resolve('../controllers/franchiseTerritoryController'), 'utf8');
    // G12-B4 (D-648): the count joins users through the roster
    // (roster.user_id), the list through the profile (hp.user_id). The
    // invariant is the filter itself — active and non-deleted — in
    // both places, not the join's left side.
    const predicate = /u\.is_active = TRUE AND u\.deleted_at IS NULL/g;
    expect(src.match(predicate)).toHaveLength(2);
  });
});

// G12S-A1/B1 (D-2314/D-2315): the shared territory lifecycle state
// machine. Dead (rejected/archived) is terminal except for the
// explicit audited restore to a pre-approval pipeline status.
const {
  isDeadTerritoryStatus,
  notDeadSql,
  classifyTerritoryTransition,
} = require('../services/franchiseTerritoryLifecycle');

describe('franchise territory lifecycle guard (D-2314)', () => {
  test('rejected and archived are the dead states', () => {
    expect(isDeadTerritoryStatus('rejected')).toBe(true);
    expect(isDeadTerritoryStatus('archived')).toBe(true);
    for (const status of ['inquiry', 'screening', 'application_review', 'diligence', 'agreement_pending', 'approved', 'launched']) {
      expect(isDeadTerritoryStatus(status)).toBe(false);
    }
    expect(isDeadTerritoryStatus(undefined)).toBe(false);
    expect(notDeadSql('fa.status')).toBe("fa.status NOT IN ('rejected', 'archived')");
  });

  test('live transitions and closing are allowed', () => {
    expect(classifyTerritoryTransition('inquiry', 'screening')).toEqual({ allowed: true, kind: 'pipeline' });
    expect(classifyTerritoryTransition('approved', 'launched')).toEqual({ allowed: true, kind: 'pipeline' });
    expect(classifyTerritoryTransition('screening', 'rejected')).toEqual({ allowed: true, kind: 'close' });
    expect(classifyTerritoryTransition('launched', 'archived')).toEqual({ allowed: true, kind: 'close' });
    expect(classifyTerritoryTransition('rejected', 'rejected')).toEqual({ allowed: true, kind: 'same' });
    expect(classifyTerritoryTransition('rejected', 'archived')).toEqual({ allowed: true, kind: 'dead_housekeeping' });
  });

  test('dead territory cannot reactivate without the explicit audited restore', () => {
    expect(classifyTerritoryTransition('rejected', 'screening'))
      .toEqual({ allowed: false, code: 'territory_restore_required' });
    expect(classifyTerritoryTransition('archived', 'inquiry', { restore: true }))
      .toEqual({ allowed: false, code: 'territory_restore_required' });
    expect(classifyTerritoryTransition('archived', 'inquiry', { restore: true, restoreReason: '  ' }))
      .toEqual({ allowed: false, code: 'territory_restore_required' });
    expect(classifyTerritoryTransition('rejected', 'screening', { restore: true, restoreReason: 'new evidence' }))
      .toEqual({ allowed: true, kind: 'restore' });
  });

  test('restore never lands straight on approved or launched', () => {
    for (const target of ['approved', 'launched']) {
      expect(classifyTerritoryTransition('rejected', target, { restore: true, restoreReason: 'undo' }))
        .toEqual({ allowed: false, code: 'territory_restore_target' });
    }
  });

  test('source pins: loader selects status and no ad hoc dead arrays remain', () => {
    const fs = require('fs');
    const controller = fs.readFileSync(require.resolve('../controllers/franchiseController'), 'utf8');
    const routes = fs.readFileSync(require.resolve('../routes/franchise'), 'utf8');
    // The original defect: guarding on a column the SELECT never returned.
    expect(controller).toContain('SELECT id, applicant_user_id, owner_user_id, status');
    expect(controller).not.toContain("['rejected', 'archived']");
    expect(routes).toContain('requireOpenTerritory');
    expect(routes).not.toContain("['rejected', 'archived']");
  });
});
