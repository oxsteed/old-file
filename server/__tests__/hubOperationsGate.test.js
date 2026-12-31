'use strict';
const { hubOperationsEnabled, assertHubOperationsEnabled, requireHubOperations } = require('../services/hubOperationsGate');

describe('Operational Hub release gate', () => {
  const live = { OXSTEED_HUB_OPERATIONS_ENABLED: 'true', WMS_RUNTIME_ENABLED: 'true' };
  test.each([
    {}, { OXSTEED_HUB_OPERATIONS_ENABLED: 'true' }, { WMS_RUNTIME_ENABLED: 'true' },
    { ...live, OXSTEED_HUB_TRIAL: 'true' }, { ...live, OXSTEED_HUB_OPERATIONS_ENABLED: '1' },
    { ...live, WMS_RUNTIME_ENABLED: 'false' },
  ])('rejects inactive or mixed trial configurations: %j', env => {
    expect(hubOperationsEnabled(env)).toBe(false);
    expect(() => assertHubOperationsEnabled(env)).toThrow('Hub operations are not available');
  });
  test('both exact explicit flags required; this is not authority or payment approval', () => {
    expect(hubOperationsEnabled(live)).toBe(true);
    expect(() => assertHubOperationsEnabled(live)).not.toThrow();
  });
  test('disabled middleware is fail closed, non-cacheable and never calls downstream', () => {
    const old = process.env.OXSTEED_HUB_OPERATIONS_ENABLED;
    try {
      delete process.env.OXSTEED_HUB_OPERATIONS_ENABLED;
      const res = {set: jest.fn(), status: jest.fn().mockReturnThis(), json: jest.fn()};
      const next = jest.fn();
      requireHubOperations({}, res, next);
      expect(res.set).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
      expect(res.status).toHaveBeenCalledWith(503);
      expect(res.json).toHaveBeenCalledWith({code:'hub_operations_pending'});
      expect(next).not.toHaveBeenCalled();
    } finally { if (old === undefined) delete process.env.OXSTEED_HUB_OPERATIONS_ENABLED; else process.env.OXSTEED_HUB_OPERATIONS_ENABLED = old; }
  });
});
