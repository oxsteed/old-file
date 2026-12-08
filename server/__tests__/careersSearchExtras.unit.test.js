'use strict';

/**
 * Careers search page extras: response-speed batching, the hiring-near
 * summary, the verified work profile summary and the quick-apply gate.
 */

const {
  MIN_RESPONSE_SAMPLE,
  responseSpeedBatch,
  attachResponseSpeed,
  employerSummary,
  summarizeFacts,
  quickApplyBlockers,
} = require('../services/careers/searchExtras');

const fakeDb = (rows) => ({ query: jest.fn().mockResolvedValue({ rows }) });

describe('responseSpeedBatch', () => {
  test('returns an empty map without querying when there are no business ids', async () => {
    const db = fakeDb([]);
    const out = await responseSpeedBatch(db, [null, undefined, 'x']);
    expect(out.size).toBe(0);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('drops employers below the minimum sample and rounds up to whole days', async () => {
    const db = fakeDb([
      { business_id: 1, n: MIN_RESPONSE_SAMPLE, median_hours: '20' },
      { business_id: 2, n: MIN_RESPONSE_SAMPLE - 1, median_hours: '4' },
      { business_id: 3, n: 12, median_hours: '49.2' },
    ]);
    const out = await responseSpeedBatch(db, [1, 2, 3, 3]);
    expect(out.get(1)).toEqual({ median_hours: 20, days: 1, sample: MIN_RESPONSE_SAMPLE });
    expect(out.has(2)).toBe(false);
    expect(out.get(3).days).toBe(3);
    expect(db.query.mock.calls[0][1]).toEqual([[1, 2, 3]]);
  });

  test('attachResponseSpeed sets null for platform roles and unknown employers', async () => {
    const db = fakeDb([{ business_id: 7, n: 9, median_hours: '10' }]);
    const rows = [{ id: 1, business_id: 7 }, { id: 2, business_id: null }, { id: 3, business_id: 8 }];
    await attachResponseSpeed(db, rows);
    expect(rows.map((r) => r.employer_response_days)).toEqual([1, null, null]);
  });
});

describe('employerSummary', () => {
  test('maps rows and uses the distance expression only when given', async () => {
    const db = fakeDb([
      { slug: 'harbor', name: 'Harbor Lime Kitchen', logo_url: null, open_roles: 2, has_remote_or_hybrid: false, nearest_km: '2.0' },
      { slug: 'oxsteed', name: 'OxSteed', logo_url: 'https://x/y.png', open_roles: 2, has_remote_or_hybrid: true, nearest_km: null },
    ]);
    const out = await employerSummary(db, { whereSql: 'TRUE', params: [], distanceSql: 'SELECT 1' });
    expect(out[0]).toEqual({ slug: 'harbor', name: 'Harbor Lime Kitchen', logo_url: null, open_roles: 2, has_remote_or_hybrid: false, nearest_km: 2 });
    expect(out[1].nearest_km).toBeNull();
    expect(out[1].has_remote_or_hybrid).toBe(true);
    expect(db.query.mock.calls[0][0]).toContain('nearest_km ASC');

    await employerSummary(db, { whereSql: 'TRUE', params: [], distanceSql: null });
    expect(db.query.mock.calls[1][0]).not.toContain('nearest_km ASC');
  });
});

describe('summarizeFacts', () => {
  test('builds the banner from shared facts', () => {
    const out = summarizeFacts([
      { fact_type: 'completed_jobs', value: { count: 12 } },
      { fact_type: 'avg_rating', value: { average: 4.8, raw_average: 4.82, count: 9 } },
      { fact_type: 'on_time_rate', value: { rate: 0.96, on_time: 24, shifts: 20, jobs: 5 } },
      { fact_type: 'certificate', value: { doc_type: 'food_handler', title: 'Food handler certificate' }, category: 'food_handler' },
      { fact_type: 'id_verified', value: { verified: true } },
    ]);
    expect(out).toEqual({
      completed_jobs: 12,
      rating: { average: 4.8, count: 9 },
      on_time_pct: 96,
      certificates: [{ title: 'Food handler certificate', doc_type: 'food_handler' }],
      id_verified: true,
    });
  });

  test('returns an empty, falsy summary when nothing is shared', () => {
    expect(summarizeFacts([])).toEqual({ completed_jobs: 0, rating: null, on_time_pct: null, certificates: [], id_verified: false });
    expect(summarizeFacts()).toEqual(summarizeFacts([]));
  });

  test('caps certificates at four and skips ones without a title', () => {
    const facts = Array.from({ length: 6 }, (_, i) => ({ fact_type: 'certificate', value: { title: `C${i}` } }));
    facts.push({ fact_type: 'certificate', value: {} });
    expect(summarizeFacts(facts).certificates).toHaveLength(4);
  });
});

describe('quickApplyBlockers', () => {
  test('is empty for a plain role and flags required screeners', () => {
    expect(quickApplyBlockers()).toEqual([]);
    expect(quickApplyBlockers({ screenerRequired: true })).toEqual(['screener_required']);
  });
});
