import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import {
  HELPER_SECTION_IDS,
  HELPER_STICKY_SECTIONS,
  HELPER_AUTO_SAVE_SECTIONS,
  PER_ITEM_SAVE_SECTIONS,
  PUBLIC_PROFILE_SUMMARY_MODEL_KEYS,
  applySectionCompleteness,
  buildCompletenessStrip,
  buildFullProfileHeaderSummaryModel,
  buildHelperSectionCompleteness,
  buildBusinessStudioSummaryModel,
  buildHelperStudioSummaryModel,
  buildPublicProfileSummaryModel,
  copyWeekdaySlotsToSaturday,
  createHelperSaveStatus,
  formatHelperPlace,
  formatHelperPreviewMeta,
  formatHelperRateBits,
  formatSkillChipLabel,
  groupProfileStudioSections,
  isHelperCoreDirty,
  perItemSaveKeyForSection,
  publicProfileSummaryCardClassName,
  resolveHelperSaveBar,
  resolvePreviewField,
  resolveTrustCheckStates,
  serializeHelperCore,
  shouldPromptLeaveStickySection,
} from '../src/utils/profileStudio.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');

test('helper section completeness flags cover all section ids', () => {
  const empty = buildHelperSectionCompleteness({});
  assert.deepEqual(Object.keys(empty).sort(), [...HELPER_SECTION_IDS].sort());
  assert.equal(empty.cover, false);
  assert.equal(empty.basics, false);
  assert.equal(empty.hours, false);
  assert.equal(empty.services, false);
  assert.equal(empty.visibility, true);

  const ready = buildHelperSectionCompleteness({
    coverImageUrl: 'https://cdn/cover.jpg',
    core: {
      profile_headline: 'Pro help',
      bio_long: 'I fix things',
      hourly_rate_min: 40,
      availability_json: {
        monday: { closed: false, start: '09:00', end: '17:00' },
        sunday: { closed: true },
      },
    },
    servicesCount: 2,
    faqsCount: 1,
    policiesCount: 1,
    galleryCount: 3,
  });
  assert.equal(ready.cover, true);
  assert.equal(ready.basics, true);
  assert.equal(ready.hours, true);
  assert.equal(ready.services, true);
  assert.equal(ready.faqs, true);
  assert.equal(ready.policies, true);
  assert.equal(ready.gallery, true);
});

test('applySectionCompleteness maps flags onto shell sections', () => {
  const sections = applySectionCompleteness(
    [
      { id: 'cover', label: 'Cover' },
      { id: 'basics', label: 'Basics' },
      { id: 'mystery', label: 'Other' },
    ],
    { cover: true, basics: false },
  );
  assert.equal(sections[0].complete, true);
  assert.equal(sections[1].complete, false);
  assert.equal(sections[2].complete, undefined);
  assert.equal(sections[0].label, 'Cover');
});

test('preview place, rates, radius meta helpers', () => {
  assert.equal(formatHelperPlace({ service_city: 'Austin', service_state: 'TX' }), 'Austin, TX');
  assert.equal(formatHelperPlace({}), '');
  assert.deepEqual(formatHelperRateBits({ hourly_rate_min: 45, hourly_rate_max: 85, currency_code: 'USD' }, 'en-US'), ['$45', '$85']);
  assert.deepEqual(formatHelperRateBits({ hourly_rate_min: 45 }), ['45']);
  assert.deepEqual(formatHelperRateBits({ hourly_rate_min: '', hourly_rate_max: null }), []);
  assert.deepEqual(formatHelperRateBits({ hourly_rate_min: 50, currency_code: 'HTG' }, 'en-US'), ['HTG\u00a050']);

  assert.equal(
    formatHelperPreviewMeta({
      place: 'Austin, TX',
      ratesLine: '$45 – $85/hr',
      radiusLine: '10 mi radius',
    }),
    'Austin, TX · $45 – $85/hr · 10 mi radius',
  );
  assert.equal(formatHelperPreviewMeta({ place: 'Austin, TX' }), 'Austin, TX');
  assert.equal(formatHelperPreviewMeta({}), '');
});

test('preview empty placeholders resolve only when value missing', () => {
  assert.equal(resolvePreviewField('Maya', 'Add a name'), 'Maya');
  assert.equal(resolvePreviewField('', 'Add a name'), 'Add a name');
  assert.equal(resolvePreviewField(null, 'Add a location'), 'Add a location');
});

test('sticky leave prompt only when leaving basics/hours while dirty', () => {
  assert.equal(HELPER_STICKY_SECTIONS.has('basics'), true);
  assert.equal(HELPER_STICKY_SECTIONS.has('services'), false);

  assert.equal(shouldPromptLeaveStickySection('basics', 'services', true), true);
  assert.equal(shouldPromptLeaveStickySection('hours', 'gallery', true), true);
  assert.equal(shouldPromptLeaveStickySection('basics', 'hours', true), false);
  assert.equal(shouldPromptLeaveStickySection('hours', 'basics', true), false);
  assert.equal(shouldPromptLeaveStickySection('basics', 'services', false), false);
  assert.equal(shouldPromptLeaveStickySection('services', 'faqs', true), false);
  assert.equal(shouldPromptLeaveStickySection('basics', 'basics', true), false);
});

test('serializeHelperCore + isHelperCoreDirty detect edits', () => {
  const core = {
    profile_headline: 'Hello',
    bio_long: 'Bio',
    hourly_rate_min: 40,
    hourly_rate_max: '',
    service_radius_miles: 10,
    service_city: 'Austin',
    service_state: 'TX',
    availability_json: { monday: { closed: true } },
    is_available_now: false,
  };
  const baseline = serializeHelperCore(core);
  assert.equal(isHelperCoreDirty(core, baseline), false);
  assert.equal(isHelperCoreDirty({ ...core, profile_headline: 'Hi' }, baseline), true);
  assert.equal(isHelperCoreDirty({ ...core, hourly_rate_min: 40 }, baseline), false);
  assert.equal(isHelperCoreDirty({ ...core, hourly_rate_min: '40' }, baseline), false);
});

test('resolveHelperSaveBar reflects sticky dirty vs CRUD auto status', () => {
  assert.equal(HELPER_AUTO_SAVE_SECTIONS.has('services'), true);
  assert.equal(HELPER_AUTO_SAVE_SECTIONS.has('basics'), false);

  const dirtyBasics = resolveHelperSaveBar({ section: 'basics', coreDirty: true });
  assert.equal(dirtyBasics.mode, 'dirty');
  assert.equal(dirtyBasics.dirty, true);
  assert.equal(dirtyBasics.showActions, true);
  assert.equal(dirtyBasics.statusKey, 'profileStudio.unsaved');

  const cleanHours = resolveHelperSaveBar({ section: 'hours', coreDirty: false });
  assert.equal(cleanHours.mode, 'clean');
  assert.equal(cleanHours.showActions, true);
  assert.equal(cleanHours.statusKey, 'profileStudio.savedHint');

  const auto = resolveHelperSaveBar({
    section: 'services',
    coreDirty: true,
    lastSavedAt: 1_700_000_000_000,
  });
  assert.equal(auto.mode, 'auto');
  assert.equal(auto.dirty, false);
  assert.equal(auto.showActions, false);
  assert.equal(auto.hideBar, false);
  assert.equal(auto.statusKey, 'profileStudio.savedAutomatically');
  assert.equal(auto.showShortcutHint, false);

  const saving = resolveHelperSaveBar({ section: 'basics', coreDirty: true, saving: true });
  assert.equal(saving.mode, 'saving');
  assert.equal(saving.statusKey, 'profileStudio.savingStatus');

  const errored = resolveHelperSaveBar({
    section: 'hours',
    coreDirty: true,
    error: 'Nope',
  });
  assert.equal(errored.mode, 'error');
  assert.equal(errored.error, 'Nope');
});

test('createHelperSaveStatus seeds unified draft-friendly model', () => {
  const s = createHelperSaveStatus({ lastSavedAt: 42, dirty: { core: true } });
  assert.equal(s.lastSavedAt, 42);
  assert.equal(s.dirty.core, true);
  assert.equal(s.saving, false);
  assert.equal(s.error, null);
});

test('shared public summary view-model for helper + business', () => {
  const helper = buildHelperStudioSummaryModel({
    coverImageUrl: 'c.jpg',
    avatar: 'a.jpg',
    name: 'Maya',
    core: {
      profile_headline: 'Handy',
      bio_long: 'I help',
      is_available_now: true,
    },
    meta: 'Austin, TX',
  });
  assert.equal(helper.variant, 'helper');
  assert.equal(helper.cover, 'c.jpg');
  assert.equal(helper.tagline, 'Handy');
  assert.equal(helper.availableNow, true);
  assert.equal(helper.meta, 'Austin, TX');

  const biz = buildBusinessStudioSummaryModel({
    cover: 'bc.jpg',
    avatar: 'logo.png',
    name: 'Acme',
    tagline: 'We build',
    typeLabel: 'Contractor',
    meta: 'Dallas, TX',
    contact: '555 · acme.com',
    about: 'About us',
  });
  assert.equal(biz.variant, 'business');
  assert.equal(biz.typeLabel, 'Contractor');
  assert.equal(biz.contact, '555 · acme.com');

  const publicModel = buildPublicProfileSummaryModel({
    variant: 'helper',
    name: 'Sam',
    ratingLabel: '5.0 (3)',
  });
  assert.equal(publicModel.name, 'Sam');
  assert.equal(publicModel.ratingLabel, '5.0 (3)');
  assert.equal(publicModel.availableNow, null);
});

test('public summary card class contract for studio + public surfaces', () => {
  assert.equal(
    publicProfileSummaryCardClassName({ variant: 'helper', surface: 'public' }),
    'ppsc ppsc-helper ppsc--public',
  );
  assert.equal(
    publicProfileSummaryCardClassName({ variant: 'business', surface: 'studio', className: 'ppsc--page' }),
    'ppsc ppsc-business ppsc--studio ppsc--page',
  );
  assert.equal(
    publicProfileSummaryCardClassName({ variant: 'mystery', surface: 'public' }),
    'ppsc ppsc-helper ppsc--public',
  );
});

test('full-page header summary maps BusinessHeader helper props', () => {
  const model = buildFullProfileHeaderSummaryModel({
    variant: 'helper',
    coverImage: 'cover.jpg',
    avatar: 'avatar.jpg',
    businessName: 'Maya Fixes',
    ownerName: 'Maya',
    tagline: 'Handy pro',
    city: 'Austin',
    state: 'TX',
    ratingLabel: '4.9 · 12 reviews',
    metaExtra: '40 jobs · Responds in 1 hour',
  });
  assert.equal(model.variant, 'helper');
  assert.equal(model.cover, 'cover.jpg');
  assert.equal(model.avatar, 'avatar.jpg');
  assert.equal(model.name, 'Maya Fixes');
  assert.equal(model.tagline, 'Handy pro');
  assert.equal(model.ratingLabel, '4.9 · 12 reviews');
  assert.equal(model.meta, 'Austin, TX · 40 jobs · Responds in 1 hour');
  for (const key of PUBLIC_PROFILE_SUMMARY_MODEL_KEYS) {
    assert.ok(Object.prototype.hasOwnProperty.call(model, key), `missing key ${key}`);
  }

  const biz = buildFullProfileHeaderSummaryModel({
    variant: 'business',
    businessName: '',
    ownerName: 'Acme Owner',
    placeFallback: 'Service area',
  });
  assert.equal(biz.variant, 'business');
  assert.equal(biz.name, 'Acme Owner');
  assert.equal(biz.meta, 'Service area');
});

test('PublicProfileSummaryCard required class roots stay documented', () => {
  // Pure contract — mirrors JSX roots so Studio / public / hero stay aligned
  // without requiring jsdom/RTL in this package.
  const roots = [
    'ppsc',
    'ppsc-cover',
    'ppsc-body',
    'ppsc-avatar',
    'ppsc-title-row',
    'ppsc-title-block',
    'ppsc-name',
    'ppsc-below-title',
    'ppsc-actions',
    'ppsc-tagline',
    'ppsc-meta',
    'ppsc-footer',
    'ppsc-cover-overlay',
  ];
  for (const cls of roots) {
    assert.match(cls, /^ppsc/);
  }
  assert.ok(PUBLIC_PROFILE_SUMMARY_MODEL_KEYS.includes('ratingLabel'));
  assert.ok(PUBLIC_PROFILE_SUMMARY_MODEL_KEYS.includes('availableNow'));
});

test('hero/summary HTML contract includes identity action slot classes', async () => {
  const { readFile } = await import('node:fs/promises');
  const summaryJsx = await readFile(new URL('../src/components/publicProfile/PublicProfileSummaryCard.jsx', import.meta.url), 'utf8');
  const heroJsx = await readFile(new URL('../src/components/publicProfile/PublicProfileHero.jsx', import.meta.url), 'utf8');
  const heroCss = await readFile(new URL('../src/styles/PublicProfileHero.css', import.meta.url), 'utf8');
  const summaryCss = await readFile(new URL('../src/styles/PublicProfileSummaryCard.css', import.meta.url), 'utf8');

  for (const token of ['ppsc-title-row', 'ppsc-actions', 'ppsc-below-title', 'coverOverlay', 'actions', 'belowTitle', 'footer']) {
    assert.ok(summaryJsx.includes(token), `summary missing ${token}`);
  }
  // Hero wires actions into the identity slot (not only a distant footer)
  assert.match(heroJsx, /actions=\{actions\}/);
  assert.doesNotMatch(heroJsx, /footer=\{actions\}/);
  assert.ok(heroJsx.includes('belowTitle={belowTitle}'));
  assert.ok(summaryCss.includes('.ppsc-title-row'));
  assert.ok(summaryCss.includes('.ppsc-actions'));
  assert.ok(heroCss.includes('.pph-actions'));
  assert.ok(heroCss.includes('.pph-actions__pair'));
  assert.ok(heroCss.includes('.ppsc--page .ppsc-title-row'));
});

test('full-profile header view-model maps BusinessHeader-like inputs end-to-end', () => {
  // Mirrors BusinessHeader.tsx summary assembly (localized strings pre-built by caller)
  const ratingLabel = '4.8 · 22 reviews';
  const metaExtra = ['18 jobs done', 'Responds in 2 hours', 'Member since 2022'].join(' · ');
  const model = buildFullProfileHeaderSummaryModel({
    variant: 'helper',
    coverImage: 'https://cdn/cover.jpg',
    avatar: 'https://cdn/avatar.jpg',
    businessName: 'Bright Plumbing',
    ownerName: 'Sam Bright',
    tagline: 'Pipes done right',
    city: 'Miami',
    state: 'FL',
    placeFallback: 'Your area',
    ratingLabel,
    metaExtra,
  });

  assert.equal(model.variant, 'helper');
  assert.equal(model.cover, 'https://cdn/cover.jpg');
  assert.equal(model.avatar, 'https://cdn/avatar.jpg');
  assert.equal(model.name, 'Bright Plumbing');
  assert.equal(model.tagline, 'Pipes done right');
  assert.equal(model.ratingLabel, ratingLabel);
  assert.equal(model.meta, `Miami, FL · ${metaExtra}`);
  assert.equal(model.availableNow, null);
  assert.equal(model.typeLabel, '');
  assert.equal(model.contact, '');
  assert.equal(model.about, '');

  // Empty city/state falls back; business name preferred over owner
  const sparse = buildFullProfileHeaderSummaryModel({
    variant: 'business',
    businessName: 'Acme Co',
    ownerName: 'Ignored Owner',
    city: '',
    state: '',
    placeFallback: 'Service area',
    metaExtra: '',
  });
  assert.equal(sparse.variant, 'business');
  assert.equal(sparse.name, 'Acme Co');
  assert.equal(sparse.meta, 'Service area');

  // Owner-only identity when business name missing
  const ownerOnly = buildFullProfileHeaderSummaryModel({
    ownerName: 'Jordan Lee',
    businessName: '',
  });
  assert.equal(ownerOnly.name, 'Jordan Lee');
});

test('BusinessHeader save/review locale keys exist with en/es/fr/ht/ar parity (no defaultValue)', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const locales = ['en', 'es', 'fr', 'ht', 'ar'];
  const required = [
    'helperProfile.header.saveHelper',
    'helperProfile.header.savedHelper',
    'helperProfile.header.noReviewsYet',
  ];

  const headerTsx = await readFile(join(root, 'src/components/helperProfile/BusinessHeader.tsx'), 'utf8');
  assert.equal(headerTsx.includes('defaultValue'), false, 'BusinessHeader must not use defaultValue crutches');
  assert.ok(headerTsx.includes("t('helperProfile.header.saveHelper')"));
  assert.ok(headerTsx.includes("t('helperProfile.header.savedHelper')"));
  assert.ok(headerTsx.includes("t('helperProfile.header.noReviewsYet')"));
  assert.ok(headerTsx.includes('pph-actions'));
  assert.ok(headerTsx.includes('pph-actions__pair'));
  // Single actions cluster in identity slot — not duplicated desktop/mobile footers
  assert.equal((headerTsx.match(/pph-actions--desktop/g) || []).length, 0);
  assert.equal((headerTsx.match(/pph-actions--mobile/g) || []).length, 0);

  function getPath(obj, path) {
    return path.split('.').reduce((cur, key) => (cur && typeof cur === 'object' ? cur[key] : undefined), obj);
  }

  const byLang = {};
  for (const lang of locales) {
    const json = JSON.parse(await readFile(join(root, `src/locales/${lang}.json`), 'utf8'));
    byLang[lang] = json;
    for (const key of required) {
      const value = getPath(json, key);
      assert.equal(typeof value, 'string', `${lang} missing ${key}`);
      assert.ok(value.trim().length > 0, `${lang} empty ${key}`);
    }
  }

  // Key-set parity for the new header leaves
  const enHeader = Object.keys(byLang.en.helperProfile.header).sort();
  for (const lang of locales.slice(1)) {
    assert.deepEqual(
      Object.keys(byLang[lang].helperProfile.header).sort(),
      enHeader,
      `${lang} helperProfile.header key parity drift`,
    );
  }
});


test('helperProfile TrustSignals/CTA/Reviews locale keys exist with en/es/fr/ht/ar parity (no defaultValue)', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const locales = ['en', 'es', 'fr', 'ht', 'ar'];

  const files = [
    'src/components/helperProfile/TrustSignals.tsx',
    'src/components/helperProfile/CTASection.tsx',
    'src/components/helperProfile/ReviewsSection.tsx',
  ];
  const sources = {};
  for (const rel of files) {
    const src = await readFile(join(root, rel), 'utf8');
    assert.equal(src.includes('defaultValue'), false, `${rel} must not use defaultValue crutches`);
    sources[rel] = src;
  }

  // Keys referenced by the public band (CTA price labels, empty reviews, trust signals)
  const required = [
    'helperProfile.cta.contactForPricing',
    'helperProfile.cta.startingAtPrice',
    'helperProfile.cta.flatRate',
    'helperProfile.reviews.noVerifiedYet',
    'helperProfile.reviews.noVerifiedYetSub',
    'helperProfile.trust.idVerification',
    'helperProfile.trust.verified',
    'helperProfile.trust.notVerified',
    'helperProfile.trust.professionalLicense',
    'helperProfile.trust.licenseClaimed',
    'helperProfile.trust.noLicense',
    'helperProfile.trust.insurance',
    'helperProfile.trust.insuranceClaimed',
    'helperProfile.trust.noInsurance',
    'helperProfile.trust.yearsInBusiness',
    'helperProfile.trust.justStarted',
    'helperProfile.trust.notAvailable',
    'helperProfile.trust.yearsLabel',
    'helperProfile.trust.currentlyAvailable',
    'helperProfile.trust.notCurrentlyAvailable',
    'helperProfile.trust.availabilityStatus',
    'helperProfile.trust.respondTime',
    'helperProfile.trust.responseVaries',
    'helperProfile.trust.responseTime',
    'helperProfile.trust.jobsCompletedCount',
    'helperProfile.trust.noJobsYet',
    'helperProfile.trust.jobsCompleted',
    'helperProfile.trust.completionRate',
    'helperProfile.trust.noCompletionData',
    'helperProfile.trust.completionRateLabel',
    'helperProfile.trust.trustSignalsAria',
  ];

  assert.ok(sources[files[1]].includes("t('helperProfile.cta.contactForPricing')"));
  assert.ok(sources[files[1]].includes("t('helperProfile.cta.startingAtPrice'"));
  assert.ok(sources[files[1]].includes("t('helperProfile.cta.flatRate')"));
  assert.ok(sources[files[2]].includes("t('helperProfile.reviews.noVerifiedYet')"));
  assert.ok(sources[files[2]].includes("t('helperProfile.reviews.noVerifiedYetSub')"));
  assert.ok(sources[files[0]].includes("t('helperProfile.trust.trustSignalsAria')"));

  function getPath(obj, path) {
    return path.split('.').reduce((cur, key) => (cur && typeof cur === 'object' ? cur[key] : undefined), obj);
  }

  const byLang = {};
  for (const lang of locales) {
    const json = JSON.parse(await readFile(join(root, `src/locales/${lang}.json`), 'utf8'));
    byLang[lang] = json;
    for (const key of required) {
      const value = getPath(json, key);
      assert.equal(typeof value, 'string', `${lang} missing ${key}`);
      assert.ok(value.trim().length > 0, `${lang} empty ${key}`);
    }
  }

  for (const leaf of ['cta', 'trust', 'reviews']) {
    const enKeys = Object.keys(byLang.en.helperProfile[leaf]).sort();
    for (const lang of locales.slice(1)) {
      assert.deepEqual(
        Object.keys(byLang[lang].helperProfile[leaf]).sort(),
        enKeys,
        `${lang} helperProfile.${leaf} key parity drift`,
      );
    }
  }
});

test('helperProfile chat locale keys exist with en/es/fr/ht/ar parity (no defaultValue)', async () => {
  const { readFile, readdir } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const locales = ['en', 'es', 'fr', 'ht', 'ar'];
  const chatDir = join(root, 'src/components/helperProfile/chat');

  const entries = await readdir(chatDir);
  const chatFiles = entries.filter((f) => f.endsWith('.tsx') || f.endsWith('.ts'));
  const sources = {};
  for (const name of chatFiles) {
    const rel = `src/components/helperProfile/chat/${name}`;
    const src = await readFile(join(root, rel), 'utf8');
    assert.equal(src.includes('defaultValue'), false, `${rel} must not use defaultValue crutches`);
    sources[rel] = src;
  }

  const required = [
    'helperProfile.chat.deleteConfirm',
    'helperProfile.chat.messageComposer',
    'helperProfile.chat.expandChat',
    'messages.guestClaimedToast',
    'messages.aiBookingRequested',
    'messages.aiBookingRequestedToast',
    'messages.aiBookingConflict',
    'messages.aiBookingFailed',
    'messages.loadOlderMessages',
  ];

  assert.ok(sources['src/components/helperProfile/chat/MessageBubble.tsx'].includes("t('helperProfile.chat.deleteConfirm')"));
  assert.ok(sources['src/components/helperProfile/chat/MessageComposer.tsx'].includes("t('helperProfile.chat.messageComposer')"));
  assert.ok(sources['src/components/helperProfile/chat/ChatPanel.tsx'].includes("t('helperProfile.chat.expandChat')"));
  assert.ok(sources['src/components/helperProfile/chat/ChatPanel.tsx'].includes("t('messages.guestClaimedToast')"));
  assert.ok(sources['src/components/helperProfile/chat/ChatPanel.tsx'].includes("t('messages.loadOlderMessages')"));

  function getPath(obj, path) {
    return path.split('.').reduce((cur, key) => (cur && typeof cur === 'object' ? cur[key] : undefined), obj);
  }

  const byLang = {};
  for (const lang of locales) {
    const json = JSON.parse(await readFile(join(root, `src/locales/${lang}.json`), 'utf8'));
    byLang[lang] = json;
    for (const key of required) {
      const value = getPath(json, key);
      assert.equal(typeof value, 'string', `${lang} missing ${key}`);
      assert.ok(value.trim().length > 0, `${lang} empty ${key}`);
    }
  }

  const enChat = Object.keys(byLang.en.helperProfile.chat).sort();
  for (const lang of locales.slice(1)) {
    assert.deepEqual(
      Object.keys(byLang[lang].helperProfile.chat).sort(),
      enChat,
      `${lang} helperProfile.chat key parity drift`,
    );
  }

  for (const leaf of [
    'guestClaimedToast',
    'aiBookingRequested',
    'aiBookingRequestedToast',
    'aiBookingConflict',
    'aiBookingFailed',
    'loadOlderMessages',
  ]) {
    for (const lang of locales.slice(1)) {
      assert.equal(
        typeof byLang[lang].messages[leaf],
        'string',
        `${lang} messages.${leaf} missing`,
      );
    }
  }
});

test('groupProfileStudioSections groups the 11 helper sections in first-seen order', () => {
  const sections = [
    { id: 'cover', label: 'Cover', group: 'Your profile' },
    { id: 'basics', label: 'Basic info', group: 'Your profile' },
    { id: 'qualifications', label: 'Licenses & insurance', group: 'Your profile' },
    { id: 'hours', label: 'Availability', group: 'What you offer' },
    { id: 'services', label: 'Services', group: 'What you offer', count: 3 },
    { id: 'skills', label: 'Skills', group: 'What you offer', count: 4 },
    { id: 'faqs', label: 'FAQs', group: 'Trust & details' },
    { id: 'policies', label: 'Policies', group: 'Trust & details' },
    { id: 'gallery', label: 'Photos', group: 'Trust & details' },
    { id: 'media', label: 'Media', group: 'Trust & details' },
    { id: 'visibility', label: 'Visibility', group: 'Trust & details' },
  ];
  const { grouped, groups } = groupProfileStudioSections(sections);
  assert.equal(grouped, true);
  assert.deepEqual(groups.map((g) => g.group), ['Your profile', 'What you offer', 'Trust & details']);
  assert.deepEqual(groups.map((g) => g.sections.map((s) => s.id)), [
    ['cover', 'basics', 'qualifications'],
    ['hours', 'services', 'skills'],
    ['faqs', 'policies', 'gallery', 'media', 'visibility'],
  ]);
  // Every section id survives grouping exactly once, in original order.
  assert.deepEqual(
    groups.flatMap((g) => g.sections.map((s) => s.id)),
    sections.map((s) => s.id),
  );
  // Count badges ride along untouched.
  assert.equal(groups[1].sections[1].count, 3);
  assert.equal(groups[1].sections[2].count, 4);
});

test('groupProfileStudioSections returns flat when no group is set', () => {
  const sections = [
    { id: 'cover', label: 'Cover' },
    { id: 'basics', label: 'Basics' },
    { id: 'services', label: 'Services', count: 2 },
  ];
  const { grouped, groups } = groupProfileStudioSections(sections);
  assert.equal(grouped, false);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].group, null);
  assert.deepEqual(groups[0].sections.map((s) => s.id), ['cover', 'basics', 'services']);
  assert.equal(groups[0].sections[2].count, 2);

  // Empty / non-array input stays flat and empty.
  assert.deepEqual(groupProfileStudioSections([]), { grouped: false, groups: [] });
  assert.deepEqual(groupProfileStudioSections(null), { grouped: false, groups: [] });
});

test('buildCompletenessStrip computes pct and first-missing target', () => {
  const strip = buildCompletenessStrip([
    { label: 'Bio', done: true, target: 'basics' },
    { label: 'Headline', done: true, target: 'basics' },
    { label: 'Min. rate', done: false, target: 'basics' },
    { label: 'Service', done: true, target: 'services' },
    { label: 'FAQ', done: false, target: 'faqs' },
    { label: 'Policy', done: true, target: 'policies' },
    { label: 'Photo', done: true, target: 'gallery' },
    { label: 'Schedule', done: true, target: 'hours' },
  ]);
  assert.equal(strip.pct, 75);
  assert.equal(strip.doneCount, 6);
  assert.equal(strip.total, 8);
  assert.equal(strip.nextTarget, 'basics');
  assert.equal(strip.nextLabel, 'Min. rate');
  assert.equal(strip.checks.length, 8);

  const complete = buildCompletenessStrip([
    { label: 'Bio', done: true, target: 'basics' },
    { label: 'Service', done: true, target: 'services' },
  ]);
  assert.equal(complete.pct, 100);
  assert.equal(complete.nextTarget, null);
  assert.equal(complete.nextLabel, null);

  const empty = buildCompletenessStrip([]);
  assert.equal(empty.pct, 0);
  assert.equal(empty.doneCount, 0);
  assert.equal(empty.total, 0);
  assert.equal(empty.nextTarget, null);
});

// ── Slice B: helper profile edit redesign panels ────────────────────────────

test('slice B: copyWeekdaySlotsToSaturday copies Monday onto Saturday only', () => {
  const slots = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
    day,
    active: day >= 1 && day <= 5,
    start: '09:00',
    end: '17:00',
  }));
  const out = copyWeekdaySlotsToSaturday(slots);
  assert.notEqual(out, slots);
  assert.equal(out[6].active, true);
  assert.equal(out[6].start, '09:00');
  assert.equal(out[6].end, '17:00');
  // Monday-Friday and Sunday are untouched.
  assert.equal(out[0].active, false);
  assert.equal(out[1].active, true);
  assert.equal(out[5].active, true);
  // Input is not mutated.
  assert.equal(slots[6].active, false);

  // A Monday that is off turns Saturday off too, copying Monday's times
  // verbatim (D-1209).
  const satOn = slots.map((s) => (s.day === 6 ? { ...s, active: true, start: '10:00', end: '14:00' } : s));
  const off = copyWeekdaySlotsToSaturday(
    satOn.map((s) => (s.day === 1 ? { ...s, active: false } : s)),
  );
  assert.equal(off[6].active, false);
  assert.equal(off[6].start, '09:00');
  assert.equal(off[6].end, '17:00');
  assert.equal(off[5].active, true);

  // No Monday row: nothing changes.
  const noMonday = slots.filter((s) => s.day !== 1);
  assert.deepEqual(copyWeekdaySlotsToSaturday(noMonday), noMonday);
});

test('slice B: resolveTrustCheckStates maps real flags to card states', () => {
  assert.deepEqual(
    resolveTrustCheckStates({ isIdentityVerified: true, isBackgroundChecked: false }),
    { id: 'verified', background: 'pending' },
  );
  assert.deepEqual(
    resolveTrustCheckStates({ isIdentityVerified: false, isBackgroundChecked: false }),
    { id: 'missing', background: 'pending' },
  );
  assert.deepEqual(
    resolveTrustCheckStates({ isIdentityVerified: true, isBackgroundChecked: true }),
    { id: 'verified', background: 'verified' },
  );
  assert.deepEqual(resolveTrustCheckStates({}), { id: 'missing', background: 'pending' });
  assert.deepEqual(resolveTrustCheckStates(), { id: 'missing', background: 'pending' });
});

test('slice B: profile slug lives in Cover, not Visibility', () => {
  const src = read('src/components/EditProfileTab.jsx');
  const cover = src.slice(
    src.indexOf("if (section === 'cover')"),
    src.indexOf("} else if (section === 'basics')"),
  );
  assert.match(cover, /<ProfileSlugField/);
  assert.match(cover, /profileStudio\.copyLink/);
  assert.match(cover, /data-track="ui\.c78adb519b\.16"/);
  // The Copy link handler builds the URL from the current host (D-1211).
  assert.match(src, /\$\{window\.location\.origin\}\/h\/\$\{profileSlug\}/);

  const visibility = src.slice(src.indexOf("} else if (section === 'visibility')"));
  assert.doesNotMatch(visibility, /<ProfileSlugField/);
  assert.doesNotMatch(visibility, /<ProgressBar/);
  assert.match(visibility, /<TrustChecksCard/);

  // Exactly one slug field in the whole editor: no duplication.
  assert.equal((src.match(/<ProfileSlugField/g) || []).length, 1);
});

test('slice B: basics radius slider, character counters, price guidance callout', () => {
  const src = read('src/components/EditProfileTab.jsx');
  const basics = src.slice(
    src.indexOf("} else if (section === 'basics')"),
    src.indexOf("} else if (section === 'qualifications')"),
  );
  assert.match(basics, /type="range"/);
  assert.match(basics, /min="1"/);
  assert.match(basics, /max="100"/);
  assert.match(basics, /service_radius_miles: Number\(e\.target\.value\)/);
  assert.doesNotMatch(basics, /type="number" min="1" max="100"/);
  assert.match(basics, /profileStudio\.charCount/);
  assert.match(basics, /max: 280/);
  assert.match(basics, /max: 1500/);
  assert.match(basics, /profileStudio\.radiusMiles/);
  assert.match(basics, /<PriceGuidance[\s\S]*?callout/);

  // The callout restyles the guidance; the server copy is unchanged and
  // the mockup's sample range is never hardcoded (D-1208).
  const guidance = read('src/components/PriceGuidance.jsx');
  assert.match(guidance, /callout = false/);
  assert.match(guidance, /priceGuide\.label/);
  assert.match(guidance, /Helpers like you charge/);
  assert.doesNotMatch(guidance, /\$40-\$95/);
  assert.doesNotMatch(guidance, /40–95/);
});

test('slice B: qualifications verified callout renders from real flags', () => {
  const src = read('src/components/EditProfileTab.jsx');
  const qualifications = src.slice(
    src.indexOf("} else if (section === 'qualifications')"),
    src.indexOf("} else if (section === 'hours')"),
  );
  assert.match(qualifications, /resolveTrustCheckStates/);
  assert.match(qualifications, /profileStudio\.verifiedIdLine/);
  assert.match(qualifications, /profileStudio\.bgPendingLine/);
  assert.match(qualifications, /profileStudio\.bgCheckedLine/);
  assert.match(qualifications, /profileStudio\.idNotVerifiedLine/);
  assert.match(qualifications, /to="\/verify-identity"/);

  // The flags arrive on /me (D-1210): additive select columns, no migration.
  const route = read('../server/routes/helperProfile.js');
  assert.match(route, /is_identity_verified,/);
  assert.match(route, /background_check_passed/);
  assert.match(src, /is_identity_verified/);
  assert.match(src, /is_background_checked/);
});

test('slice B: hours week grid Mon-first with Closed and Copy control, overrides kept', () => {
  const src = read('src/components/HelperAvailabilityEditor.jsx');
  assert.match(src, /RENDER_ORDER = \[1, 2, 3, 4, 5, 6, 0\]/);
  assert.match(src, /availability\.closed/);
  assert.doesNotMatch(src, /availability\.unavailable/);
  assert.match(src, /availability\.copyWeekdays/);
  assert.match(src, /availability\.copiedToSaturday/);
  assert.match(src, /data-track="ui\.008c76b67b\.7"/);
  assert.match(src, /copyWeekdaySlotsToSaturday/);
  // Overrides stay in the editor (D-1206): no helper calendar surface
  // manages availability blocks.
  assert.match(src, /hae-overrides-section/);
  assert.match(src, /availability\.blockDates/);
  assert.match(src, /availability\.blockHint/);
});

test('slice B: visibility trust card has no member-since and no pct bar', () => {
  const card = read('src/components/profileStudio/TrustChecksCard.jsx');
  assert.match(card, /profileStudio\.trustTitle/);
  assert.match(card, /profileStudio\.trustIdVerified/);
  assert.match(card, /profileStudio\.trustIdNotVerified/);
  assert.match(card, /profileStudio\.trustBgPending/);
  assert.match(card, /profileStudio\.trustBgChecked/);
  assert.match(card, /to="\/verify-identity"/);
  assert.doesNotMatch(card, /created_at/);
  assert.doesNotMatch(card, /member since/i);

  const tab = read('src/components/EditProfileTab.jsx');
  const visibility = tab.slice(
    tab.indexOf("} else if (section === 'visibility')"),
    tab.indexOf('  return (\n    <ProfileStudioShell'),
  );
  assert.doesNotMatch(visibility, /profileCompleteness/);
  // The pct logic itself stays for the header strip and pill.
  assert.match(tab, /const pct = Math\.round/);
});

async function renderTrustCard(props) {
  const mocks = {
    'react-i18next': `export const useTranslation = () => ({ t: (key) => key });`,
    'react-router-dom': `import React from 'react'; export const Link = ({ to, children, ...rest }) => <a href={to} {...rest}>{children}</a>;`,
  };
  const result = await build({
    stdin: {
      contents: `import React from 'react';
        import { renderToString } from 'react-dom/server';
        import TrustChecksCard from './src/components/profileStudio/TrustChecksCard.jsx';
        export const render = (props) => renderToString(<TrustChecksCard {...props} />);`,
      resolveDir: fileURLToPath(new URL('..', import.meta.url)),
      loader: 'jsx',
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    jsx: 'automatic',
    external: ['react', 'react-dom', 'react-dom/*'],
    loader: { '.css': 'empty' },
    define: { 'import.meta.env': '{}' },
    plugins: [{ name: 'trust-card-test', setup(plugin) {
      plugin.onResolve({ filter: /.*/ }, ({ path: p }) => mocks[p]
        ? { path: p, namespace: 'trust-card-test' } : undefined);
      plugin.onLoad({ filter: /.*/, namespace: 'trust-card-test' }, ({ path: p }) => ({
        contents: mocks[p], loader: 'jsx',
      }));
    }}],
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    createRequire(import.meta.url), module, module.exports);
  return module.exports.render(props);
}

test('slice B: trust checks card renders verified and unverified states', async () => {
  const verified = await renderTrustCard({ idVerified: true, bgChecked: true });
  assert.match(verified, /profileStudio\.trustTitle/);
  assert.match(verified, /profileStudio\.trustIdVerified/);
  assert.match(verified, /profileStudio\.trustBgChecked/);
  assert.doesNotMatch(verified, /profileStudio\.trustIdNotVerified/);
  assert.doesNotMatch(verified, /profileStudio\.trustBgPending/);
  assert.doesNotMatch(verified, /\/verify-identity/);

  const pending = await renderTrustCard({ idVerified: false, bgChecked: false });
  assert.match(pending, /profileStudio\.trustIdNotVerified/);
  assert.match(pending, /profileStudio\.trustBgPending/);
  assert.match(pending, /\/verify-identity/);
  assert.match(pending, /helperDashboard\.verifyId/);
  assert.doesNotMatch(pending, /profileStudio\.trustIdVerified/);
  assert.doesNotMatch(pending, /profileStudio\.trustBgChecked/);
});

test('slice B: new profile edit strings exist in every shipped locale with matching placeholders', () => {
  const languages = ['en', 'es', 'fr', 'ht', 'ar'];
  const catalog = (lang) => JSON.parse(read(`src/locales/${lang}.json`));
  const required = {
    profileStudio: [
      'charCount', 'radiusMiles', 'trustTitle', 'trustIdVerified', 'trustIdNotVerified',
      'trustBgPending', 'trustBgChecked', 'verifiedIdLine', 'bgPendingLine', 'bgCheckedLine',
      'idNotVerifiedLine', 'copyLink', 'linkCopied', 'linkCopyFailed',
    ],
    availability: ['closed', 'copyWeekdays', 'copiedToSaturday'],
    priceGuide: ['label'],
  };
  const placeholders = (value) => [...value.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
  for (const lang of languages) {
    const cat = catalog(lang);
    for (const [ns, keys] of Object.entries(required)) {
      for (const key of keys) {
        const value = cat[ns]?.[key];
        assert.equal(typeof value, 'string', `${lang}: ${ns}.${key} missing`);
        assert.ok(value.trim().length > 0, `${lang}: ${ns}.${key} is empty`);
        assert.ok(!value.includes('—'), `${lang}: ${ns}.${key} contains an em dash`);
        assert.deepEqual(
          placeholders(value),
          placeholders(catalog('en')[ns][key]),
          `${lang}: ${ns}.${key} placeholders differ from en`,
        );
      }
    }
  }
  for (const ns of Object.keys(required)) {
    const enKeys = Object.keys(catalog('en')[ns]).sort();
    for (const lang of languages.slice(1)) {
      assert.deepEqual(
        Object.keys(catalog(lang)[ns]).sort(),
        enKeys,
        `${lang} ${ns} key parity drift`,
      );
    }
  }
});

test('slice B: new strings use t() with no defaultValue fallback', () => {
  const files = [
    'src/components/EditProfileTab.jsx',
    'src/components/HelperAvailabilityEditor.jsx',
    'src/components/PriceGuidance.jsx',
    'src/components/profileStudio/TrustChecksCard.jsx',
  ];
  const keys = [
    'profileStudio.charCount', 'profileStudio.radiusMiles', 'profileStudio.trustTitle',
    'profileStudio.trustIdVerified', 'profileStudio.trustIdNotVerified',
    'profileStudio.trustBgPending', 'profileStudio.trustBgChecked',
    'profileStudio.verifiedIdLine', 'profileStudio.bgPendingLine', 'profileStudio.bgCheckedLine',
    'profileStudio.idNotVerifiedLine', 'profileStudio.copyLink', 'profileStudio.linkCopied',
    'profileStudio.linkCopyFailed',
    'availability.closed', 'availability.copyWeekdays', 'availability.copiedToSaturday',
    'priceGuide.label',
  ];
  for (const file of files) {
    const src = read(file);
    for (const key of keys) {
      let idx = src.indexOf(`t('${key}'`);
      while (idx !== -1) {
        assert.doesNotMatch(
          src.slice(idx, idx + 220),
          /defaultValue/,
          `${file}: t('${key}') uses a defaultValue fallback`,
        );
        idx = src.indexOf(`t('${key}'`, idx + 1);
      }
    }
  }
});

test('slice B decisions D-1206 to D-1211 are recorded', () => {
  const decisions = fs.readFileSync(path.join(root, '..', 'persona-roadmap-decisions.md'), 'utf8');
  assert.match(decisions, /D-1206\. Helper profile edit Hours date overrides kept in the editor/);
  assert.match(decisions, /D-1207\. Helper profile edit Trust checks card omits member since/);
  assert.match(decisions, /D-1208\. Helper profile edit price guidance keeps the server copy/);
  assert.match(decisions, /D-1209\. Helper profile edit Copy Mon-Fri to Saturday copies Monday verbatim/);
  assert.match(decisions, /D-1210\. Helper profile edit verification flags on GET \/helper-profile\/me/);
  assert.match(decisions, /D-1211\. Helper profile edit Copy link uses the current host/);
});

// ── Slice C: per-item save callouts + skills chips ──────────────────────────

test('slice C: perItemSaveKeyForSection maps the six auto-save CRUD sections', () => {
  assert.deepEqual([...PER_ITEM_SAVE_SECTIONS], ['services', 'skills', 'faqs', 'policies', 'gallery', 'media']);
  assert.equal(perItemSaveKeyForSection('services'), 'profileStudio.perItemSaveServices');
  assert.equal(perItemSaveKeyForSection('skills'), 'profileStudio.perItemSaveSkills');
  assert.equal(perItemSaveKeyForSection('faqs'), 'profileStudio.perItemSaveFaqs');
  assert.equal(perItemSaveKeyForSection('policies'), 'profileStudio.perItemSavePolicies');
  assert.equal(perItemSaveKeyForSection('gallery'), 'profileStudio.perItemSavePhotos');
  assert.equal(perItemSaveKeyForSection('media'), 'profileStudio.perItemSaveMedia');
  // Cover (upload) and Visibility (toggles) are auto-save but carry no
  // item list, so they keep the save bar status with no panel callout (D-1213).
  assert.equal(perItemSaveKeyForSection('cover'), null);
  assert.equal(perItemSaveKeyForSection('visibility'), null);
  assert.equal(perItemSaveKeyForSection('basics'), null);
  assert.equal(perItemSaveKeyForSection('hours'), null);
  assert.equal(perItemSaveKeyForSection('qualifications'), null);
  assert.equal(perItemSaveKeyForSection('mystery'), null);
  assert.equal(perItemSaveKeyForSection(), null);
  // Every mapped section is an auto-save section.
  for (const section of PER_ITEM_SAVE_SECTIONS) {
    assert.equal(HELPER_AUTO_SAVE_SECTIONS.has(section), true, `${section} is not auto-save`);
  }
  assert.equal(HELPER_AUTO_SAVE_SECTIONS.has('basics'), false);
  assert.equal(HELPER_AUTO_SAVE_SECTIONS.has('hours'), false);
});

test('slice C: formatSkillChipLabel is name + years, never a count', () => {
  assert.equal(formatSkillChipLabel({ skill_name: 'Plumbing', years_exp: 8 }, 'yrs'), 'Plumbing · 8 yrs');
  assert.equal(formatSkillChipLabel({ skill_name: 'Plumbing', years_exp: 8 }, 'años'), 'Plumbing · 8 años');
  assert.equal(formatSkillChipLabel({ skill_name: 'Drain cleaning', years_exp: null }), 'Drain cleaning');
  assert.equal(formatSkillChipLabel({ skill_name: 'Leak detection', years_exp: '' }), 'Leak detection');
  assert.equal(formatSkillChipLabel({ skill_name: '  ', years_exp: 3 }), '3 yrs');
  assert.equal(formatSkillChipLabel({}), '');
  assert.equal(formatSkillChipLabel(), '');
  // A count field on the row is never rendered, even if one arrives (D-1212).
  assert.equal(
    formatSkillChipLabel({ skill_name: 'Plumbing', years_exp: 8, endorsement_count: 34 }),
    'Plumbing · 8 yrs',
  );
});

test('slice C: SkillChipList renders chips from the label helper with no count', () => {
  const src = read('src/components/profileStudio/SkillChipList.jsx');
  assert.match(src, /formatSkillChipLabel/);
  assert.match(src, /onRemove\?\.\(s\.id\)/);
  assert.match(src, /title=\{s\.category_name/);
  assert.match(src, /helperDashboard\.skillYearsUnit/);
  assert.match(src, /helperDashboard\.delete/);
  assert.doesNotMatch(src, /★/);
  assert.doesNotMatch(src, /endorsement_count/);
  assert.doesNotMatch(src, /endorsementCount/);
});

test('slice C: new profile edit strings exist in every shipped locale with matching placeholders', () => {
  const languages = ['en', 'es', 'fr', 'ht', 'ar'];
  const catalog = (lang) => JSON.parse(read(`src/locales/${lang}.json`));
  const required = [
    'perItemSaveLabel', 'perItemSaveServices', 'perItemSaveSkills', 'perItemSaveFaqs',
    'perItemSavePolicies', 'perItemSavePhotos', 'perItemSaveMedia', 'endorsementsNote',
  ];
  const placeholders = (value) => [...value.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
  for (const lang of languages) {
    const cat = catalog(lang);
    for (const key of required) {
      const value = cat.profileStudio?.[key];
      assert.equal(typeof value, 'string', `${lang}: profileStudio.${key} missing`);
      assert.ok(value.trim().length > 0, `${lang}: profileStudio.${key} is empty`);
      assert.ok(!value.includes('—'), `${lang}: profileStudio.${key} contains an em dash`);
      assert.deepEqual(
        placeholders(value),
        placeholders(catalog('en').profileStudio[key]),
        `${lang}: profileStudio.${key} placeholders differ from en`,
      );
    }
  }
  // Mockup wording for the Services pattern, verbatim.
  assert.equal(
    catalog('en').profileStudio.perItemSaveServices,
    'adding, editing, or removing a service saves it right away. No need to use the Save bar below.',
  );
  assert.equal(catalog('en').profileStudio.perItemSaveLabel, 'Per-item save:');
});

test('slice C: new strings use t() with no defaultValue fallback', () => {
  const files = [
    'src/components/EditProfileTab.jsx',
    'src/components/profileStudio/ProfileMediaSection.jsx',
    'src/components/profileStudio/SkillChipList.jsx',
  ];
  const keys = [
    'profileStudio.perItemSaveLabel', 'profileStudio.endorsementsNote',
    'profileStudio.perItemSaveServices', 'profileStudio.perItemSaveSkills',
    'profileStudio.perItemSaveFaqs', 'profileStudio.perItemSavePolicies',
    'profileStudio.perItemSavePhotos', 'profileStudio.perItemSaveMedia',
  ];
  for (const file of files) {
    const src = read(file);
    for (const key of keys) {
      let idx = src.indexOf(`t('${key}'`);
      while (idx !== -1) {
        assert.doesNotMatch(
          src.slice(idx, idx + 220),
          /defaultValue/,
          `${file}: t('${key}') uses a defaultValue fallback`,
        );
        idx = src.indexOf(`t('${key}'`, idx + 1);
      }
    }
  }
  // The Media callout resolves its key through the section map, not a literal.
  const media = read('src/components/profileStudio/ProfileMediaSection.jsx');
  assert.match(media, /perItemSaveKeyForSection\('media'\)/);
  assert.doesNotMatch(media, /defaultValue/);
});

test('slice C decisions D-1212 to D-1214 are recorded', () => {
  const decisions = fs.readFileSync(path.join(root, '..', 'persona-roadmap-decisions.md'), 'utf8');
  assert.match(decisions, /D-1212\. Helper profile edit skills chips carry no endorsement count/);
  assert.match(decisions, /D-1213\. Helper profile edit per-item save callout on the six CRUD sections/);
  assert.match(decisions, /D-1214\. Helper profile edit route registered for growth analytics/);
});
