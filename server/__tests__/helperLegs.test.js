'use strict';
/** Helper shell/media/availability legs gate (D-2365..D-2368). */
const fs = require('fs');
const path = require('path');
const {
  GALLERY_MAX_PHOTOS,
  validateAvailabilitySlots,
  validateOverrideInput,
  validateGalleryInput,
} = require('../utils/helperLegsCore');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const readClient = (f) => fs.readFileSync(path.join(__dirname, '../../client/src', f), 'utf8');

describe('availability validation core (D-2367)', () => {
  test('real clock times only; 24:00 allowed as end only', () => {
    expect(validateAvailabilitySlots([
      { day_of_week: 1, start_time: '09:00', end_time: '17:00' },
    ])).toEqual({});
    expect(Object.keys(validateAvailabilitySlots([
      { day_of_week: 1, start_time: '99:99', end_time: '17:00' },
    ]))).toContain('slots[0].start_time');
    expect(validateAvailabilitySlots([
      { day_of_week: 1, start_time: '22:00', end_time: '24:00' },
    ])).toEqual({});
    expect(Object.keys(validateAvailabilitySlots([
      { day_of_week: 1, start_time: '24:00', end_time: '24:00' },
    ]))).toContain('slots[0].start_time');
  });

  test('at most two non-overlapping windows per day, bounded total', () => {
    const overlap = validateAvailabilitySlots([
      { day_of_week: 2, start_time: '09:00', end_time: '12:00' },
      { day_of_week: 2, start_time: '11:00', end_time: '13:00' },
    ]);
    expect(Object.values(overlap).join(' ')).toMatch(/overlap/);
    const touching = validateAvailabilitySlots([
      { day_of_week: 2, start_time: '09:00', end_time: '12:00' },
      { day_of_week: 2, start_time: '12:00', end_time: '13:00' },
    ]);
    expect(touching).toEqual({});
    const three = validateAvailabilitySlots([0, 1, 2].map((i) => ({
      day_of_week: 3, start_time: `0${i}:00`, end_time: `0${i}:30`,
    })));
    expect(Object.values(three).join(' ')).toMatch(/two windows/);
    expect(Object.keys(validateAvailabilitySlots('nope'))).toContain('slots');
    expect(Object.keys(validateAvailabilitySlots([{ day_of_week: 7, start_time: '09:00', end_time: '10:00' }]))).toContain('slots[0].day_of_week');
  });

  test('dated blocks: real date, not past, paired times, bounded reason', () => {
    const today = '2026-12-19';
    expect(validateOverrideInput({ override_date: '2026-12-25' }, today).errors).toEqual({});
    expect(Object.keys(validateOverrideInput({ override_date: '2026-12-18' }, today).errors)).toContain('override_date');
    expect(Object.keys(validateOverrideInput({ override_date: '2026-02-30' }, today).errors)).toContain('override_date');
    expect(Object.keys(validateOverrideInput(
      { override_date: '2026-12-25', start_time: '09:00' }, today,
    ).errors)).toContain('end_time');
    expect(Object.keys(validateOverrideInput(
      { override_date: '2026-12-25', start_time: '10:00', end_time: '09:00' }, today,
    ).errors)).toContain('end_time');
    expect(validateOverrideInput(
      { override_date: '2026-12-25', reason: 'x'.repeat(121) }, today,
    ).errors).toHaveProperty('reason');
    expect(Object.keys(validateOverrideInput(
      { override_date: '2026-12-25', is_blocked: 'yes' }, today,
    ).errors)).toContain('is_blocked');
    const { value } = validateOverrideInput(
      { override_date: '2026-12-25', reason: '  Holiday  ', kind: 'travel' }, today,
    );
    expect(value).toMatchObject({ reason: 'Holiday', kind: 'travel', is_blocked: true });
  });
});

describe('gallery validation core (D-2366)', () => {
  test('caption trimmed/bounded, sort_order bounded int, multipart strings ok', () => {
    expect(validateGalleryInput({ caption: '  Roof  ', sort_order: '3' }).value)
      .toEqual({ caption: 'Roof', sort_order: 3 });
    expect(validateGalleryInput({}).value).toEqual({ caption: null, sort_order: 0 });
    expect(validateGalleryInput({ caption: 'x'.repeat(201) }).errors).toHaveProperty('caption');
    expect(Object.keys(validateGalleryInput({ sort_order: -1 }).errors)).toContain('sort_order');
    expect(Object.keys(validateGalleryInput({ sort_order: 1.5 }).errors)).toContain('sort_order');
    expect(Object.keys(validateGalleryInput({ sort_order: 'abc' }).errors)).toContain('sort_order');
    expect(GALLERY_MAX_PHOTOS).toBe(30);
  });

  test('every gallery door enforces the cap inside the insert', () => {
    const routes = read('routes/helperProfile.js');
    const mobile = read('controllers/mobileController.js');
    expect(routes.match(/gallery_full/g).length).toBeGreaterThanOrEqual(3);
    expect(routes).toContain('COUNT(*) FROM helper_gallery');
    expect(mobile).toContain('gallery_full');
    expect(mobile).toContain('COUNT(*) FROM helper_gallery');
  });
});

describe('unknown state + routing wiring (D-2365, D-2368)', () => {
  test('missing profile row is 404, never false', () => {
    const helpers = read('controllers/helpersController.js');
    expect(helpers).toContain('helper_profile_not_found');
    expect(helpers).not.toContain('rows[0] ? rows[0].is_listed : false');
    expect(helpers).not.toContain('rows[0] ? rows[0].is_available_now : false');
  });

  test('dashboard starts unknown, retries, identity leads, tabs derive from flags', () => {
    const dash = readClient('pages/HelperDashboard.jsx');
    expect(dash).toContain('useState(null)');
    expect(dash).toContain('statusUnknown');
    expect(dash).toContain('loadListingStatus');
    expect(dash).toContain('loadLiveStatus');
    expect(dash).not.toContain('useState(user?.is_listed !== false)');
    expect(dash).toContain("SHOW_LEGACY_HELPER_LIFE_TABS ? ['money', 'home', 'goals', 'personalcare', 'carcare']");
    expect(dash).toContain("SHOW_LEGACY_HELPER_PRODUCTS_TAB ? ['products']");
    expect(dash).toContain('workspaceLabel');
  });

  test('editor labels server timezone, localized days, no defaultValue, split never dropped', () => {
    const editor = readClient('components/HelperAvailabilityEditor.jsx');
    expect(editor).toContain('serverTimezone');
    expect(editor).toContain('timezoneUnset');
    expect(editor).not.toContain('resolvedOptions().timeZone');
    expect(editor).not.toContain('defaultValue');
    expect(editor).not.toContain("'Sunday'");
    expect(editor).toContain('dayName(i, locale)');
    expect(editor).toContain('s.start2 < s.end && s.end2 > s.start');
    const controller = read('controllers/helperAvailabilityController.js');
    expect(controller).toContain('validateAvailabilitySlots(slots)');
    expect(controller).toContain('validateOverrideInput(req.body');
    expect(controller).toContain('timezone');
  });

  test('media section hooks run before the launch gate; gallery delete is labeled/visible', () => {
    const media = readClient('components/profileStudio/ProfileMediaSection.jsx');
    expect(media.indexOf('useTranslation()')).toBeLessThan(
      media.indexOf('if (!LAUNCH_VISIBILITY.oxsteedMedia) return null;'),
    );
    expect(media).not.toContain('defaultValue');
    const edit = readClient('components/EditProfileTab.jsx');
    expect(edit).toContain("aria-label={t('helperDashboard.removePhoto')}");
    expect(edit).toContain('galleryCount');
    expect(edit).not.toContain("alt={g.caption || 'Work photo'}");
  });

  test('new keys exist in all five locales', () => {
    const wanted = [
      ['helperDashboard', 'workspaceLabel'],
      ['helperDashboard', 'statusUnknown'],
      ['helperDashboard', 'statusCheckFailed'],
      ['helperDashboard', 'removePhoto'],
      ['helperDashboard', 'workPhoto'],
      ['helperDashboard', 'galleryCount'],
      ['helperDashboard', 'galleryFull'],
      ['availability', 'timezoneUnset'],
      ['availability', 'removeBlockFor'],
      ['profileMedia', 'loadFailed'],
    ];
    for (const loc of ['en', 'es', 'fr', 'ht', 'ar']) {
      const catalog = JSON.parse(
        fs.readFileSync(path.join(__dirname, `../../client/src/locales/${loc}.json`), 'utf8'),
      );
      for (const [ns, key] of wanted) {
        expect(typeof catalog[ns][key]).toBe('string');
        expect(catalog[ns][key].length).toBeGreaterThan(0);
      }
    }
  });
});
