'use strict';

/**
 * Dec 1 audit batch (B18, D-1148): the Careers guest-IP pepper has no
 * fallback. ipHash and viewerHash fail closed when CAREERS_IP_PEPPER is
 * absent instead of hashing with JWT_SECRET or the literal 'careers-ip'.
 */

const { mockQuery, resetMocks } = require('./setup');

const { ipHash } = require('../controllers/careers/common');
const { viewerHash } = require('../services/careers/marketplace/common');

describe('Careers IP pepper fail-closed (B18)', () => {
  const originalPepper = process.env.CAREERS_IP_PEPPER;

  beforeEach(() => {
    resetMocks();
    jest.clearAllMocks();
  });

  afterEach(() => {
    if (originalPepper === undefined) delete process.env.CAREERS_IP_PEPPER;
    else process.env.CAREERS_IP_PEPPER = originalPepper;
  });

  test('ipHash hashes with the pepper when set', () => {
    process.env.CAREERS_IP_PEPPER = 'p'.repeat(32);
    const hash = ipHash({ ip: '203.0.113.7', headers: {} });
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    // Same IP + same pepper is deterministic; a different pepper differs.
    expect(ipHash({ ip: '203.0.113.7', headers: {} })).toBe(hash);
    process.env.CAREERS_IP_PEPPER = 'q'.repeat(32);
    expect(ipHash({ ip: '203.0.113.7', headers: {} })).not.toBe(hash);
  });

  test('ipHash throws when the pepper is absent', () => {
    delete process.env.CAREERS_IP_PEPPER;
    delete process.env.JWT_SECRET;
    expect(() => ipHash({ ip: '203.0.113.7', headers: {} })).toThrow('CAREERS_IP_PEPPER is required');
  });

  test('ipHash returns null with no IP, even without a pepper', () => {
    delete process.env.CAREERS_IP_PEPPER;
    expect(ipHash({ ip: '', headers: {} })).toBeNull();
  });

  test('viewerHash throws when the pepper is absent', () => {
    delete process.env.CAREERS_IP_PEPPER;
    expect(() => viewerHash({ ip: '203.0.113.7' })).toThrow('CAREERS_IP_PEPPER is required');
  });

  test('viewerHash hashes with the pepper when set', () => {
    process.env.CAREERS_IP_PEPPER = 'p'.repeat(32);
    expect(viewerHash({ ip: '203.0.113.7' })).toMatch(/^[a-f0-9]{32}$/);
  });
});
