'use strict';
const fs = require('fs');
const path = require('path');
const svc = require('../services/logisticsMarketplaceReturnsRoutesService');

describe('logistics marketplace/returns/routes checkpoint', () => {
  test('return input validation fails closed', () => {
    expect(() => svc.validateReturnInput({ reason: 'nope' })).toThrow(/reason/);
    expect(() => svc.validateReturnInput({ reason: 'damaged', quantity: 0 })).toThrow(/quantity/);
    expect(svc.validateReturnInput({ reason: 'damaged', quantity: 2 }).quantity).toBe(2);
  });

  test('owner can only cancel before drop-off; custody steps are operator-only', () => {
    expect(svc.validateReturnTransition('requested', 'cancelled', {})).toBe(true);
    expect(() => svc.validateReturnTransition('requested', 'dropped_off', {})).toThrow(/cannot move/);
    expect(() => svc.validateReturnTransition('in_custody', 'inspected', {})).toThrow(/cannot move/);
    expect(svc.validateReturnTransition('in_custody', 'inspected', { isOperator: true })).toBe(true);
  });

  test('restock requires inspected state and restock disposition; no skipping custody', () => {
    expect(() => svc.validateReturnTransition('requested', 'restocked', { isOperator: true, disposition: 'restock' })).toThrow(/cannot move/);
    expect(() => svc.validateReturnTransition('inspected', 'restocked', { isOperator: true, disposition: 'dispose' })).toThrow(/disposition/);
    expect(svc.validateReturnTransition('inspected', 'restocked', { isOperator: true, disposition: 'restock' })).toBe(true);
    expect(() => svc.validateReturnTransition('closed', 'requested', { isOperator: true })).toThrow(/cannot move/);
  });

  test('recurring route validation', () => {
    expect(() => svc.validateRecurringRouteInput({ title: 'x', origin_label: 'A', destination_label: 'a' })).toThrow(/differ/);
    expect(() => svc.validateRecurringRouteInput({ title: 'x', origin_label: 'A', destination_label: 'B', cadence: 'weekly' })).toThrow(/weekday/);
    expect(() => svc.validateRecurringRouteInput({ title: 'x', origin_label: 'A', destination_label: 'B', cadence: 'daily', window_start: '10:00', window_end: '09:00' })).toThrow(/window_end/);
    const v = svc.validateRecurringRouteInput({ title: 'x', origin_label: 'A', destination_label: 'B', weekday: 1 });
    expect(v.cadence).toBe('weekly');
  });

  test('marketplace listings query is approved-only and routes are auth-gated', () => {
    const service = fs.readFileSync(path.join(__dirname, '../services/logisticsMarketplaceReturnsRoutesService.js'), 'utf8');
    expect(service).toContain('sp.is_approved = TRUE');
    expect(service).toContain('s.approved_at IS NOT NULL');
    const routes = fs.readFileSync(path.join(__dirname, '../routes/logistics.js'), 'utf8');
    expect(routes).toContain("router.get('/marketplace/listings',     requireAuth");
    expect(routes).toContain("router.patch('/returns/:id/custody',    requireAuth, requireWarehouseOps");
    expect(routes).toContain("router.post('/recurring-routes',        requireAuth");
  });
});
