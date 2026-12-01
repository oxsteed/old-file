'use strict';

require('./setup');
const { linkSignalGroups, comparisonMode, PAIRWISE_DEPRECATION } = require('../services/oneTruthPairing');
const { _buildSuspectPairsIndexed } = require('../controllers/oneTruthController');

const ids = (n) => Array.from({ length: n }, (_, i) => `u${String(i).padStart(4, '0')}`);
const group = (userIds, signalType = 'same_ip') => ({ signalType, label: 'Same last login IP', weight: 2, userIds });

describe('decision 10: One Truth linear comparison', () => {
  test('each member is linked once to the group reference (k-1 links)', () => {
    const { pairs, groups } = linkSignalGroups([group(ids(5))]);
    expect(pairs).toHaveLength(4);
    expect(pairs.every((p) => p.userA.id === 'u0000' && p.referenceUserId === 'u0000')).toBe(true);
    expect(pairs.map((p) => p.userB.id)).toEqual(['u0001', 'u0002', 'u0003', 'u0004']);
    expect(groups).toEqual([{ signalType: 'same_ip', label: 'Same last login IP', weight: 2, referenceUserId: 'u0000', memberIds: ids(5), size: 5 }]);
  });

  test('a 5,000-user shared IP yields 4,999 links, not ~12.5M', () => {
    const { pairs } = linkSignalGroups([group(ids(5000))]);
    expect(pairs).toHaveLength(4999);
  });

  test('the deprecated pairwise shape is still available', () => {
    const { pairs } = linkSignalGroups([group(ids(5))], 'pairwise');
    expect(pairs).toHaveLength(10);
    expect(pairs[0].referenceUserId).toBeUndefined();
    expect(PAIRWISE_DEPRECATION.deprecated).toBe(true);
  });
  test('pairwise mode rejects a large NAT group before creating quadratic pairs', () => {
    expect(() => linkSignalGroups([group(ids(5000))], 'pairwise')).toThrow('limited to groups of 100');
  });

  test('comparison mode defaults to linear', () => {
    expect(comparisonMode(undefined)).toBe('linear');
    expect(comparisonMode('PAIRWISE')).toBe('pairwise');
    expect(comparisonMode('anything')).toBe('linear');
  });

  // Email-audit batch B1 (D-1008): all signals for one pair merge into a
  // single scored card instead of one card per signal.
  test('signals for one pair merge into a single scored card', () => {
    const { pairs } = linkSignalGroups([group(['a', 'b', 'b']), group(['a', 'b'], 'same_phone'), group(['z'])]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0].userA.id).toBe('a');
    expect(pairs[0].userB.id).toBe('b');
    expect(pairs[0].signals.map((sig) => sig.type)).toEqual(['same_ip', 'same_phone']);
    expect(pairs[0].score).toBe(4);
  });

  test('a duplicate group of the same signal does not double-count', () => {
    const { pairs } = linkSignalGroups([group(['a', 'b']), group(['a', 'b'])]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0].signals).toHaveLength(1);
    expect(pairs[0].score).toBe(2);
  });

  test('the earliest account is the reference (SQL orders members by created_at)', async () => {
    // B1 runs eight discovery queries; only the phone query returns a
    // group here, the rest return nothing.
    const client = { query: jest.fn().mockImplementation(async (sql, params) => {
      if (/regexp_replace\(COALESCE\(u\.phone_number/.test(sql) && params?.[0]?.includes('old')) {
        return { rows: [{ digits: '15551112222', user_ids: ['old', 'mid', 'new'] }] };
      }
      return { rows: [] };
    }) };
    const { pairs, groups } = await _buildSuspectPairsIndexed(client, ['old', 'mid', 'new'], { withGroups: true });
    expect(client.query.mock.calls[0][0]).toMatch(/array_agg\(u\.id ORDER BY u\.created_at ASC NULLS LAST, u\.id\)/);
    expect(groups[0].referenceUserId).toBe('old');
    expect(pairs.map((p) => [p.userA.id, p.userB.id])).toEqual([['old', 'mid'], ['old', 'new']]);
    // Default return stays an array of pairs for existing callers.
    expect(await _buildSuspectPairsIndexed(client, ['x'])).toEqual([]);
  });
});
