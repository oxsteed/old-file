'use strict';
/** Helper profile 17 batch gate (D-2329..D-2332). */
const { validateSlug, suggestSlugs, RESERVED } = require('../utils/profileSlug');
const { mergeHelperCore, validateServiceInput } = require('../utils/helperProfileCore');
const fs = require('fs');
const path = require('path');

describe('slug identity/routing', () => {
  test('route words reserved for root slugs', () => {
    for (const w of ['join', 'learn', 'credit', 'verify', 'post-job', 'oxsteed', 'status']) {
      expect(validateSlug(w).ok).toBe(false);
    }
    expect(validateSlug('mike-plumber').ok).toBe(true);
  });
  test('suggestions never propose -official', async () => {
    const s = await suggestSlugs('mike', { count: 8, isTaken: async () => false });
    expect(s.some((x) => x.endsWith('-official'))).toBe(false);
  });
  test('slug history wired in claim + resolution', () => {
    const claim = fs.readFileSync(path.join(__dirname, '../controllers/profileSlugController.js'), 'utf8');
    const pub = fs.readFileSync(path.join(__dirname, '../controllers/helpersController.js'), 'utf8');
    expect(claim).toContain('profile_slug_history');
    expect(pub).toContain('profile_slug_history');
  });
});

describe('core presence clearing + honesty', () => {
  test('explicit empty clears, absent preserves', () => {
    const { value, errors } = mergeHelperCore(
      { hourly_rate_min: 45, bio_long: 'hi', service_radius_miles: 10 },
      { hourly_rate_min: '', bio_long: '  ' }
    );
    expect(errors).toEqual([]);
    expect(value.hourly_rate_min).toBeNull();
    expect(value.bio_long).toBeNull();
    expect(value.service_radius_miles).toBe(10);
  });
  test('no invented radius/currency; country derives currency', () => {
    const { value } = mergeHelperCore({}, { service_country: 'ht' });
    expect(value.service_country).toBe('HT');
    expect(value.currency_code).toBe('HTG');
    expect(value.service_radius_miles).toBeUndefined();
  });
  test('validation: negative, min>max, lengths, codes', () => {
    expect(mergeHelperCore({}, { hourly_rate_min: -1 }).errors.length).toBeGreaterThan(0);
    expect(mergeHelperCore({}, { hourly_rate_min: 90, hourly_rate_max: 10 }).errors.length).toBeGreaterThan(0);
    expect(mergeHelperCore({}, { profile_headline: 'x'.repeat(281) }).errors.length).toBeGreaterThan(0);
    expect(mergeHelperCore({}, { currency_code: 'US' }).errors.length).toBeGreaterThan(0);
    expect(mergeHelperCore({}, { service_country: 'USA' }).errors.length).toBeGreaterThan(0);
  });
  test('service validation', () => {
    expect(validateServiceInput({ name: ' ', price: -5 }).length).toBe(2);
    expect(validateServiceInput({ name: 'Fix', price: '' })).toEqual([]);
    expect(validateServiceInput({ price: null }, { partial: true })).toEqual([]);
  });
});

describe('honesty wiring', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  test('background flag synced from users pair', () => {
    expect(read('controllers/verificationController.js')).toContain('UPDATE helper_profiles SET is_background_checked');
  });
  test('unlisted blocks new bids, reviews hideable, self-reported badges', () => {
    expect(read('controllers/bidController.js')).toContain('profile_unlisted');
    expect(read('controllers/helpersController.js')).toContain('show_reviews === false');
    expect(read('controllers/helpersController.js')).toContain('Licensed (self-reported)');
  });
  test('gallery upload endpoint exists', () => {
    expect(read('routes/helperProfile.js')).toContain("'/gallery/upload'");
  });
});
