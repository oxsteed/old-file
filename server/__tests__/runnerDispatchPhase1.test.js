'use strict';

/** Runner Phase 1 (D-2318): presence truth, dispatch lanes, custody actions. */

const contract = require('../services/runnerJobContract');
const dispatch = require('../services/runnerDispatch');

const MANAGER = 'manager-1';
const RUNNER = 'runner-1';
const actions = (task, opts) => contract.allowedActions(task, opts).map((a) => a.action);

describe('runner Phase 1 presence and setup truth', () => {
  test('no presence row is online by default; explicit offline blocks', () => {
    expect(dispatch.projectPresence(null)).toEqual(expect.objectContaining({
      online: true, explicit: false, gps_status: 'unknown',
    }));
    const offline = dispatch.projectPresence({
      is_online: false, gps_status: 'denied', location_id: 5,
      online_since: null, last_seen_at: '2026-12-18T00:00:00Z',
    });
    expect(offline.online).toBe(false);
    expect(dispatch.setupBlockers(offline)).toEqual(['offline', 'gps_denied']);
    expect(dispatch.setupBlockers(dispatch.projectPresence(null))).toEqual([]);
  });

  test('gps and issue vocabularies are allowlisted', () => {
    expect(dispatch.normalizeGpsStatus('GRANTED')).toBe('granted');
    expect(dispatch.normalizeGpsStatus('tracking-me')).toBeNull();
    expect(dispatch.normalizeIssueType('unsafe location')).toBe('unsafe_location');
    expect(dispatch.normalizeIssueType('whatever')).toBe('other');
  });

  test('lanes map every status once', () => {
    const lanes = dispatch.laneCounts(
      contract.TASK_STATUSES.map((status) => ({ status, count: 1 }))
    );
    expect(Object.values(lanes).reduce((a, b) => a + b, 0)).toBe(contract.TASK_STATUSES.length);
    expect(lanes.ready_pool).toBe(1);
    expect(lanes.exception).toBe(1);
  });
});

describe('runner Phase 1 dispatch allowed_actions', () => {
  test('manager assigns from pool, reassigns/unassigns before pickup only', () => {
    expect(actions(
      { status: 'Queued', assigned_to: null },
      { canManage: true, userId: MANAGER }
    )).toEqual(expect.arrayContaining(['assign', 'cancel']));
    for (const status of ['Assigned', 'Ready']) {
      expect(actions(
        { status, assigned_to: RUNNER },
        { canManage: true, userId: MANAGER }
      )).toEqual(expect.arrayContaining(['reassign', 'unassign']));
    }
    for (const status of ['Picked up', 'En route', 'Completed', 'Cancelled']) {
      const offered = actions(
        { status, assigned_to: RUNNER, cash_collection_required: false },
        { canManage: true, userId: MANAGER }
      );
      expect(offered).not.toContain('assign');
      expect(offered).not.toContain('reassign');
      expect(offered).not.toContain('unassign');
    }
  });

  test('runner never gets dispatch actions; issue owner is manager-only', () => {
    expect(actions(
      { status: 'Assigned', assigned_to: RUNNER },
      { userId: RUNNER }
    )).not.toContain('reassign');
    expect(actions(
      { status: 'Issue', assigned_to: RUNNER },
      { canManage: true, userId: MANAGER }
    )).toContain('assign_issue_owner');
    expect(actions(
      { status: 'Issue', assigned_to: RUNNER },
      { userId: RUNNER }
    )).not.toContain('assign_issue_owner');
  });

  test('assignable set matches the server custody guard', () => {
    expect([...dispatch.ASSIGNABLE_STATUSES]).toEqual(['Queued', 'Assigned', 'Ready']);
  });
});
