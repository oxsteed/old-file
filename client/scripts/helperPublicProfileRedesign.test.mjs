import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  firstSentence,
  placeLabel,
  radiusLabel,
  formatAmount,
  cheapestPricedService,
  priceLineForServices,
  computeAboutSummary,
  computeServicesSummary,
  computeAvailabilitySummary,
  computeAvailabilitySummaryFromHours,
  computeLocationSummary,
  computeGallerySummary,
  computeTrustSummary,
  computeSkillsSummary,
  computeReviewsSummary,
  computeReliabilitySummary,
  computeFaqSummary,
  computePoliciesSummary,
} from '../src/utils/helperPublicProfile.js';

const root = path.resolve(import.meta.dirname, '..');
const LANGUAGES = ['en', 'es', 'fr', 'ht', 'ar'];
const catalog = (lang) => JSON.parse(fs.readFileSync(path.join(root, `src/locales/${lang}.json`), 'utf8'));

/** Minimal i18next-shaped `t`: resolves a dotted key, interpolates {{vars}},
 *  and picks the _one/_other plural form when `count` is passed (the repo's
 *  flat `key_one` / `key_other` catalog convention). */
function resolveKey(data, key, count) {
  const parts = key.split('.');
  let node = data;
  for (const part of parts) node = node?.[part];
  if (typeof count === 'number') {
    const parent = parts.slice(0, -1).reduce((acc, part) => acc?.[part], data);
    const plural = parent?.[`${parts[parts.length - 1]}_${count === 1 ? 'one' : 'other'}`];
    if (typeof plural === 'string') return plural;
    if (node && typeof node === 'object') return count === 1 ? node.one : node.other;
  }
  return node;
}

function makeT(lang = 'en') {
  const en = catalog(lang);
  return (key, vars = {}) => {
    const node = resolveKey(en, key, vars.count);
    if (typeof node !== 'string') throw new Error(`missing key ${key} in ${lang}`);
    return node.replace(/\{\{(\w+)\}\}/g, (_, name) => String(vars[name] ?? ''));
  };
}

const t = makeT('en');

// ── The approved sample helper: "scoliare", nearly empty profile ────────────
const SCOLIARE = {
  businessName: 'scoliare',
  bio: '',
  rating: 0,
  reviewCount: 0,
  jobsCompleted: 0,
  responseTime: 'Varies',
  responseRate: 0,
  verified: true,
  badges: [],
  availabilityStatus: 'online',
  isAvailableNow: false,
  serviceRadius: 10,
};
const SCOLIARE_LOCATION = { city: '', state: '', zip: '', serviceRadius: 10, radiusUnit: 'miles', servesRemotely: false };
const SCOLIARE_AVAILABILITY = {
  hasTemplate: false,
  days: [],
  summary: { state: 'none' },
  isOnline: true,
  isAvailableNow: false,
  responseTime: 'Varies',
};

test('empty-profile summaries are honest: nothing is fabricated', () => {
  assert.equal(computeAboutSummary(SCOLIARE, t), 'No bio yet');
  assert.equal(computeServicesSummary([], t, 'en'), '0 listed');
  assert.equal(computeAvailabilitySummary(SCOLIARE_AVAILABILITY, t, 'en'), 'Not available right now');
  assert.equal(computeLocationSummary(SCOLIARE_LOCATION, t), 'Not listed');
  assert.equal(computeGallerySummary([], t), 'No photos yet');
  assert.equal(computeTrustSummary(SCOLIARE, t), 'ID verified');
  assert.equal(computeSkillsSummary(SCOLIARE, t), 'No skills listed');
  assert.equal(computeReviewsSummary(SCOLIARE, t), 'No reviews yet');
  assert.equal(computeReliabilitySummary(SCOLIARE, t), 'No booking history yet');
  assert.equal(computeFaqSummary([], t), 'No questions answered');
  assert.equal(computePoliciesSummary([], t), '0 policies');
});

test('filled-in summaries carry the real numbers', () => {
  const helper = {
    ...SCOLIARE,
    bio: 'Ten years fixing sinks across Springfield. Licensed and insured.',
    rating: 4.9,
    reviewCount: 42,
    jobsCompleted: 38,
    responseTime: '~1 hr',
    responseRate: 96,
    completionRate: 97,
    verified: true,
    licenses: [{ name: 'Master Plumber' }],
    insurance: [{ name: 'General liability' }],
    skills: ['Plumbing', 'Tiling'],
    skillBadges: [{ id: '1', label: 'Drain Care', category: 'Plumbing' }],
  };
  assert.equal(computeAboutSummary(helper, t), 'Ten years fixing sinks across Springfield.');
  assert.equal(
    computeServicesSummary(
      [
        { id: 'a', name: 'Drain unclog', price: 85, priceUnit: 'flat', category: 'Plumbing' },
        { id: 'b', name: 'Leak repair', price: 65, priceUnit: 'hour', category: 'Plumbing' },
        { id: 'c', name: 'Consult', price: 0, priceUnit: 'quote', category: 'Plumbing' },
      ],
      t,
      'en',
    ),
    '3 services, from $65',
  );
  assert.equal(
    computeServicesSummary([{ id: 'c', name: 'Consult', price: 0, priceUnit: 'quote', category: 'X' }], t, 'en'),
    '1 service',
  );
  assert.equal(
    computeLocationSummary({ city: 'Austin', state: 'TX', serviceRadius: 10, radiusUnit: 'miles' }, t),
    'Austin, TX · 10 mi',
  );
  assert.equal(computeGallerySummary([{ id: '1' }, { id: '2' }], t), '2 photos');
  assert.equal(computeGallerySummary([{ id: '1' }], t), '1 photo');
  assert.equal(
    computeTrustSummary(helper, t),
    'ID verified · Licensed · Insured · 38 jobs done',
  );
  assert.equal(computeSkillsSummary(helper, t), '3 skills');
  assert.equal(computeReviewsSummary(helper, t), '4.9 from 42 reviews');
  assert.equal(computeReliabilitySummary(helper, t), '97% completion · 96% reply rate');
  assert.equal(computeFaqSummary([{ id: '1' }, { id: '2' }], t), '2 answered');
  assert.equal(computePoliciesSummary([{ id: '1' }], t), '1 policy');
  assert.equal(computePoliciesSummary([], t), '0 policies');
});

test('availability summary mirrors the section headline states', () => {
  const base = { hasTemplate: true, days: [], isOnline: true, isAvailableNow: true, responseTime: '~1 hr' };
  assert.equal(
    computeAvailabilitySummary({ ...base, summary: { state: 'open-now', openUntilMin: 18 * 60 } }, t, 'en'),
    'Available now, until 6:00 PM',
  );
  assert.equal(
    computeAvailabilitySummary({ ...base, summary: { state: 'open-now' } }, t, 'en'),
    'Available now',
  );
  assert.equal(
    computeAvailabilitySummary({ ...base, summary: { state: 'opens-today', opensAtMin: 9 * 60 } }, t, 'en'),
    'Opens today at 9:00 AM',
  );
  assert.match(
    computeAvailabilitySummary({ ...base, summary: { state: 'opens-on', date: '2026-12-07' } }, t, 'en'),
    /^Next available /,
  );
  assert.equal(
    computeAvailabilitySummary(
      { ...base, summary: { state: 'none' }, days: [{ status: 'blocked' }, { status: 'blocked' }] },
      t,
      'en',
    ),
    'Taking time off',
  );
  assert.equal(
    computeAvailabilitySummary(
      { ...base, summary: { state: 'none' }, days: [{ status: 'booked' }, { status: 'booked' }] },
      t,
      'en',
    ),
    'Fully booked',
  );
  assert.equal(
    computeAvailabilitySummary({ ...base, summary: { state: 'unset' } }, t, 'en'),
    'Schedule not set',
  );
  // A helper who toggled themselves off never reads as open, even with hours.
  assert.equal(
    computeAvailabilitySummary({ ...base, isAvailableNow: false, summary: { state: 'open-now', openUntilMin: 18 * 60 } }, t, 'en'),
    'Not available right now',
  );
  assert.equal(computeAvailabilitySummary(null, t, 'en'), 'Not available right now');
});

test('availability summary from hours (snapshot path) follows today', () => {
  const today = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date().getDay()];
  const hours = [{ day: today, open: '09:00', close: '17:00', closed: false }];
  assert.equal(computeAvailabilitySummaryFromHours(hours, t), 'Open today · 09:00 – 17:00');
  assert.equal(
    computeAvailabilitySummaryFromHours([{ day: today, open: '', close: '', closed: true }], t),
    'Closed today',
  );
  assert.equal(computeAvailabilitySummaryFromHours([], t), 'Not available right now');
});

test('small helpers: first sentence, place, radius, cheapest price', () => {
  assert.equal(firstSentence('One. Two! Three?'), 'One.');
  assert.equal(firstSentence('No sentence end'), 'No sentence end');
  assert.equal(firstSentence(''), '');
  assert.equal(placeLabel({ city: 'Austin', state: 'TX' }), 'Austin, TX');
  assert.equal(placeLabel({ city: '', state: '' }), '');
  assert.equal(radiusLabel({ serviceRadius: 25, radiusUnit: 'km' }), '25 km');
  assert.equal(radiusLabel({ serviceRadius: 0, radiusUnit: 'miles' }), '');
  assert.equal(formatAmount(35, 'USD', 'en'), '$35');
  assert.equal(formatAmount(0, 'USD', 'en'), null);
  assert.equal(
    cheapestPricedService([
      { price: 0, priceUnit: 'quote' },
      { price: 90, priceUnit: 'flat' },
      { price: 45, priceUnit: 'hour' },
    ]).price,
    45,
  );
  assert.equal(cheapestPricedService([{ price: 0, priceUnit: 'quote' }]), null);
});

test('price line: cheapest priced service, or contact for pricing', () => {
  const hourly = [
    { id: 'a', name: 'Drain unclog', price: 85, priceUnit: 'flat', category: 'Plumbing' },
    { id: 'b', name: 'Leak repair', price: 65, priceUnit: 'hour', category: 'Plumbing' },
  ];
  assert.deepEqual(priceLineForServices(hourly, t, 'en'), { main: 'From $65/hr', sub: null });
  assert.deepEqual(
    priceLineForServices([{ id: 'a', name: 'Drain unclog', price: 85, priceUnit: 'flat', category: 'P' }], t, 'en'),
    { main: 'From $85 flat', sub: null },
  );
  assert.deepEqual(priceLineForServices([], t, 'en'), {
    main: 'Contact for pricing',
    sub: 'Ask for a quote',
  });
  assert.deepEqual(
    priceLineForServices([{ id: 'c', name: 'Consult', price: 0, priceUnit: 'quote', category: 'P' }], t, 'en'),
    { main: 'Contact for pricing', sub: 'Ask for a quote' },
  );
});

test('every redesign key exists in all five locales', () => {
  const keys = [
    'redesign.sections.about',
    'redesign.sections.services',
    'redesign.sections.availability',
    'redesign.sections.location',
    'redesign.sections.gallery',
    'redesign.sections.trust',
    'redesign.sections.skills',
    'redesign.sections.reviews',
    'redesign.sections.reliability',
    'redesign.sections.faqs',
    'redesign.sections.policies',
    'redesign.about.emptySummary',
    'redesign.about.emptyBody',
    'redesign.about.askExperience',
    'redesign.services.none',
    'redesign.services.summary',
    'redesign.services.count',
    'redesign.services.emptyTitle',
    'redesign.services.emptyBody',
    'redesign.availability.notAvailable',
    'redesign.location.notListed',
    'redesign.gallery.none',
    'redesign.gallery.count_one',
    'redesign.gallery.count_other',
    'redesign.gallery.emptyTitle',
    'redesign.gallery.emptyBody',
    'redesign.trust.idVerified',
    'redesign.trust.idNotVerified',
    'redesign.trust.licensed',
    'redesign.trust.insured',
    'redesign.trust.idVerifiedBody',
    'redesign.trust.idNotVerifiedBody',
    'redesign.trust.noLicenses',
    'redesign.trust.noInsurance',
    'redesign.skills.none',
    'redesign.skills.count',
    'redesign.skills.emptyTitle',
    'redesign.skills.emptyBody',
    'redesign.reviews.summary',
    'redesign.reviews.emptyTitle',
    'redesign.reviews.emptyBody',
    'redesign.reliability.none',
    'redesign.reliability.emptyTitle',
    'redesign.reliability.emptyBody',
    'redesign.faqs.none',
    'redesign.faqs.count',
    'redesign.faqs.emptyTitle',
    'redesign.faqs.emptyBody',
    'redesign.policies.count',
    'redesign.stats.response',
    'redesign.stats.replyRate',
    'redesign.stats.radius',
    'redesign.hero.newHelperTagline',
    'redesign.rail.contactForPricing',
    'redesign.rail.askForQuote',
    'redesign.rail.identityPending',
    'redesign.rail.servesWithin',
    'redesign.rail.servesWithinNoPlace',
    'redesign.rail.otherWayTitle',
    'redesign.rail.otherWayBody',
    'redesign.report.footerLink',
    'redesign.nav.aria',
  ];
  for (const lang of LANGUAGES) {
    const data = catalog(lang).helperProfile;
    for (const key of keys) {
      // Plural keys live as flat `key_one` / `key_other` siblings (repo
      // convention); singular keys are plain strings.
      const node = resolveKey(data, key);
      const pluralOne = resolveKey(data, key, 1);
      const pluralOther = resolveKey(data, key, 2);
      const ok =
        typeof node === 'string' ||
        (typeof pluralOne === 'string' && typeof pluralOther === 'string');
      assert.ok(ok, `${lang} missing helperProfile.${key}`);
      for (const text of [node, pluralOne, pluralOther]) {
        if (typeof text === 'string') {
          assert.ok(!text.includes('—'), `${lang} helperProfile.${key} has an em dash`);
        }
      }
    }
    // The stub `t` resolves every key the summaries use, so a missing key
    // fails loudly here instead of silently in the UI.
    makeT(lang);
  }
});
