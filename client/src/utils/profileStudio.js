/** Pure helpers for Profile Studio (Helper + shared shell/preview). */

export const HELPER_SECTION_IDS = [
  'cover',
  'basics',
  'hours',
  'services',
  'skills',
  'qualifications',
  'faqs',
  'policies',
  'gallery',
  'media',
  'visibility',
];

/** Sections that use the sticky Save / Discard bar (core form). */
export const HELPER_STICKY_SECTIONS = new Set(['basics', 'hours', 'qualifications']);

/**
 * Sections that persist immediately via per-item CRUD / upload / toggle.
 * Sticky bar stays visible as status-only ("Saved automatically"), not a fake Save.
 */
export const HELPER_AUTO_SAVE_SECTIONS = new Set([
  'cover',
  'services',
  'skills',
  'faqs',
  'policies',
  'gallery',
  'media',
  'visibility',
]);

/**
 * Slice C: the six per-item CRUD sections that carry the mockup's
 * "Per-item save" callout at the top of the panel. Cover (upload) and
 * Visibility (toggles) are auto-save too but have no item list, so they
 * keep the save bar's "Saved automatically" status with no panel callout.
 * Returns the profileStudio i18n key for the section's callout body, or
 * null when the section has no callout.
 */
export const PER_ITEM_SAVE_SECTIONS = [
  'services',
  'skills',
  'faqs',
  'policies',
  'gallery',
  'media',
];

const PER_ITEM_SAVE_KEYS = {
  services: 'profileStudio.perItemSaveServices',
  skills: 'profileStudio.perItemSaveSkills',
  faqs: 'profileStudio.perItemSaveFaqs',
  policies: 'profileStudio.perItemSavePolicies',
  gallery: 'profileStudio.perItemSavePhotos',
  media: 'profileStudio.perItemSaveMedia',
};

export function perItemSaveKeyForSection(section) {
  return PER_ITEM_SAVE_KEYS[section] || null;
}

/**
 * Slice C: label for one skill chip (mockup: name, years, endorsement
 * stars). GET /helper-profile/skills returns no endorsement count, so the
 * label is name + years only and no count is ever rendered (D-1212).
 * `yearsUnit` is the localized unit (helperDashboard.skillYearsUnit).
 */
export function formatSkillChipLabel(skill = {}, yearsUnit = 'yrs') {
  const name = String(skill?.skill_name || '').trim();
  const years = skill?.years_exp;
  const yearsBit = years == null || years === '' ? '' : `${years} ${yearsUnit}`;
  return [name, yearsBit].filter(Boolean).join(' · ');
}

/**
 * Completeness flags for Helper Edit Profile nav / chips.
 * Mirrors the logic used to build ProfileStudioShell `sections[].complete`.
 */
export function buildHelperSectionCompleteness({
  coverImageUrl,
  core = {},
  servicesCount = 0,
  faqsCount = 0,
  policiesCount = 0,
  galleryCount = 0,
  // The one availability system (weekly template) is the source of truth.
  hasSchedule,
  // Keep the pure helper compatible with callers/tests that still provide the
  // persisted weekly template instead of the derived boolean.
  availability_json,
  // Items 156/159: skills and qualifications sections.
  skillsCount = 0,
  qualifications = false,
  mediaCount = 0,
} = {}) {
  const availabilityTemplate = availability_json ?? core.availability_json;
  const derivedSchedule = availabilityTemplate && typeof availabilityTemplate === 'object'
    ? Object.values(availabilityTemplate).some((day) => (
      day && day.closed !== true && day.start && day.end
    ))
    : false;
  const hoursOpen = hasSchedule == null ? derivedSchedule : !!hasSchedule;

  return {
    cover: !!coverImageUrl,
    basics: !!(String(core.profile_headline||'').trim() && String(core.bio_long||'').trim() && (Number(core.hourly_rate_min) > 0 || core.contact_for_pricing)),
    hours: hoursOpen,
    services: Number(servicesCount) > 0,
    skills: Number(skillsCount) > 0,
    qualifications: !!qualifications,
    faqs: Number(faqsCount) > 0,
    policies: Number(policiesCount) > 0,
    gallery: Number(galleryCount) > 0,
    media: Number(mediaCount) > 0,
    visibility: core.is_listed !== false,
  };
}

/** Map completeness flags onto shell section descriptors (preserves labels). */
export function applySectionCompleteness(sections, flags) {
  const map = flags && typeof flags === 'object' ? flags : {};
  return (Array.isArray(sections) ? sections : []).map((s) => ({
    ...s,
    complete: Object.prototype.hasOwnProperty.call(map, s.id) ? !!map[s.id] : s.complete,
  }));
}

/**
 * Group shell sections under first-seen `group` headings (helper profile
 * edit redesign). Sections without a group land in a heading-less group
 * that keeps first-seen order. When no section carries a group, `grouped`
 * is false and the shell renders the flat list exactly as before, so the
 * Business studio (whose sections carry no group) is unchanged.
 * @returns {{ grouped: boolean, groups: { group: string|null, sections: object[] }[] }}
 */
export function groupProfileStudioSections(sections = []) {
  const list = Array.isArray(sections) ? sections : [];
  const groups = [];
  const byGroup = new Map();
  for (const s of list) {
    const key = typeof s?.group === 'string' && s.group ? s.group : null;
    if (!byGroup.has(key)) {
      const group = { group: key, sections: [] };
      byGroup.set(key, group);
      groups.push(group);
    }
    byGroup.get(key).sections.push(s);
  }
  return { grouped: groups.some((g) => g.group !== null), groups };
}

/**
 * Completeness strip model from labeled checks [{ label, done, target }].
 * `pct` is the share done; `nextTarget` / `nextLabel` describe the first
 * missing check (both null when every check passes).
 * @returns {{ pct: number, doneCount: number, total: number, checks: object[], nextTarget: string|null, nextLabel: string|null }}
 */
export function buildCompletenessStrip(checks = []) {
  const list = Array.isArray(checks) ? checks : [];
  const doneCount = list.filter((c) => c && c.done).length;
  const total = list.length;
  const pct = total === 0 ? 0 : Math.round((doneCount / total) * 100);
  const next = list.find((c) => c && !c.done) || null;
  return {
    pct,
    doneCount,
    total,
    checks: list,
    nextTarget: next?.target ?? null,
    nextLabel: next?.label ?? null,
  };
}

export function formatHelperPlace(core = {}) {
  const city = String(core.service_city || '').trim();
  const region = String(core.service_state || '').trim();
  return [city, region].filter(Boolean).join(', ');
}

/** Raw "$min – $max" bits for ratesMeta i18n interpolation. */
export function formatHelperRateBits(core = {}, locale) {
  const fmt = (n) => {
    const code = /^[A-Z]{3}$/.test(core.currency_code || '') ? core.currency_code : null;
    if (!code) return String(n);
    try {
      return new Intl.NumberFormat(locale, { style: 'currency', currency: code, maximumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2 }).format(Number(n));
    } catch { return `${n} ${code}`; }
  };
  const bits = [];
  if (core.hourly_rate_min !== '' && core.hourly_rate_min != null && Number(core.hourly_rate_min) > 0) bits.push(fmt(core.hourly_rate_min));
  if (core.hourly_rate_max !== '' && core.hourly_rate_max != null && Number(core.hourly_rate_max) > 0) bits.push(fmt(core.hourly_rate_max));
  return bits;
}

/** Item 7: completeness from SAVED, visible, non-whitespace content only. */
export function buildHelperCompletenessChecks({ savedCore = {}, services = [], faqs = [], policies = [], gallery = [], hasSchedule = false, visibility = {} } = {}) {
  const named = (list) => (Array.isArray(list) ? list : []).filter((x) => x && x.is_active !== false);
  return [
    { key: 'bio', done: !!String(savedCore.bio_long || '').trim(), target: 'basics' },
    { key: 'headline', done: !!String(savedCore.profile_headline || '').trim(), target: 'basics' },
    { key: 'rate', done: Number(savedCore.hourly_rate_min) > 0 || !!savedCore.contact_for_pricing, target: 'basics' },
    { key: 'service', done: visibility.show_services !== false && named(services).length > 0, target: 'services' },
    { key: 'faq', done: visibility.show_faqs !== false && named(faqs).length > 0, target: 'faqs' },
    { key: 'policy', done: visibility.show_policies !== false && named(policies).length > 0, target: 'policies' },
    { key: 'photo', done: visibility.show_gallery !== false && named(gallery).length > 0, target: 'gallery' },
    { key: 'schedule', done: visibility.show_hours !== false && !!hasSchedule, target: 'hours' },
  ];
}

/**
 * Build preview meta line: place · rates · radius.
 * `ratesLine` / `radiusLine` should already be localized (or plain fallbacks).
 */
export function formatHelperPreviewMeta({ place = '', ratesLine = '', radiusLine = '' } = {}) {
  return [place, ratesLine, radiusLine].filter(Boolean).join(' · ');
}

/** Empty-state placeholders for ProfilePreviewCard fields. */
export function resolvePreviewField(value, emptyFallback) {
  const v = value == null ? '' : String(value);
  return v || emptyFallback || '';
}

/**
 * Prompt when leaving Basics/Hours while core is dirty for a list/CRUD section.
 * Switching between basics ↔ hours does not prompt (shared core form).
 */
export function shouldPromptLeaveStickySection(fromSection, toSection, coreDirty, sticky = HELPER_STICKY_SECTIONS) {
  if (!coreDirty) return false;
  if (!sticky.has(fromSection)) return false;
  if (sticky.has(toSection)) return false;
  return fromSection !== toSection;
}

/** Stable serialization for Helper core dirty detection. */
export function serializeHelperCore(core) {
  return JSON.stringify({
    profile_headline: core?.profile_headline || '',
    bio_long: core?.bio_long || '',
    hourly_rate_min: core?.hourly_rate_min === '' || core?.hourly_rate_min == null ? '' : String(core.hourly_rate_min),
    hourly_rate_max: core?.hourly_rate_max === '' || core?.hourly_rate_max == null ? '' : String(core.hourly_rate_max),
    service_radius_miles: core?.service_radius_miles == null ? '' : String(core.service_radius_miles),
    service_city: core?.service_city || '',
    service_state: core?.service_state || '',
    service_country: core?.service_country || '',
    currency_code: core?.currency_code || '',
    contact_for_pricing: !!core?.contact_for_pricing,
    flat_rate_available: !!core?.flat_rate_available,
    rate_preference: core?.rate_preference || '',
    is_available_now: !!core?.is_available_now,
    // Item 159: qualifications ride the core save; include them so the
    // sticky save bar marks the tab dirty when they change.
    is_licensed: !!core?.is_licensed,
    is_insured: !!core?.is_insured,
    license_details: JSON.stringify(core?.license_details || []),
    insurance_details: JSON.stringify(core?.insurance_details || []),
  });
}

export function isHelperCoreDirty(core, baselineSerialized) {
  return serializeHelperCore(core) !== String(baselineSerialized || '');
}

/**
 * Aggregate save-status model for Helper Edit Profile.
 * Incremental toward a future whole-profile draft/publish flow — no backend draft API yet.
 *
 * TODO(profile-studio-draft): When whole-profile draft + publish endpoints land
 * (see docs/superpowers/specs/2026-09-21-profile-studio-design.md), wire dirty /
 * lastSavedAt / publish readiness through this model instead of inventing a
 * parallel client draft store. resolveHelperSaveBar remains the sticky-bar seam.
 */
export function createHelperSaveStatus(overrides = {}) {
  const dirtyIn = overrides.dirty && typeof overrides.dirty === 'object' ? overrides.dirty : {};
  return {
    /** Per sticky area; today core covers basics+hours together. */
    dirty: {
      core: false,
      ...dirtyIn,
    },
    saving: false,
    error: null,
    /** Epoch ms of last successful persist (core or auto CRUD). */
    lastSavedAt: null,
    ...overrides,
    dirty: {
      core: false,
      ...dirtyIn,
    },
  };
}

/**
 * Resolve sticky-bar presentation for the active Helper section.
 * - basics/hours: real dirty + Save/Discard
 * - cover/CRUD/visibility: status-only ("Saved automatically"), never a fake Save
 *
 * @returns {{
 *   mode: 'dirty'|'clean'|'saving'|'error'|'auto',
 *   dirty: boolean,
 *   showActions: boolean,
 *   hideBar: boolean,
 *   statusKey: string,
 *   showShortcutHint: boolean,
 *   lastSavedAt: number|null,
 *   error: string|null,
 * }}
 */
export function resolveHelperSaveBar({
  section,
  coreDirty = false,
  saving = false,
  error = null,
  lastSavedAt = null,
  stickySections = HELPER_STICKY_SECTIONS,
} = {}) {
  const isSticky = stickySections.has(section);

  if (saving && isSticky) {
    return {
      mode: 'saving',
      dirty: !!coreDirty,
      showActions: true,
      hideBar: false,
      statusKey: 'profileStudio.savingStatus',
      showShortcutHint: true,
      lastSavedAt,
      error: null,
    };
  }

  if (error && isSticky) {
    return {
      mode: 'error',
      dirty: true,
      showActions: true,
      hideBar: false,
      statusKey: 'profileStudio.saveError',
      showShortcutHint: true,
      lastSavedAt,
      error: String(error),
    };
  }

  if (isSticky) {
    const dirty = !!coreDirty;
    return {
      mode: dirty ? 'dirty' : 'clean',
      dirty,
      showActions: true,
      hideBar: false,
      statusKey: dirty ? 'profileStudio.unsaved' : 'profileStudio.savedHint',
      showShortcutHint: true,
      lastSavedAt,
      error: null,
    };
  }

  return {
    mode: 'auto',
    dirty: false,
    showActions: false,
    hideBar: false,
    statusKey: 'profileStudio.savedAutomatically',
    showShortcutHint: false,
    lastSavedAt,
    error: null,
  };
}

/**
 * Normalize fields into the shared PublicProfileSummaryCard view-model.
 * Used by Studio preview and public pages so both surfaces stay aligned.
 * @param {object} options
 * @param {'helper'|'business'} [options.variant]
 * @param {string|null} [options.cover]
 * @param {string|null} [options.avatar]
 * @param {*} [options.name]
 * @param {*} [options.tagline]
 * @param {*} [options.typeLabel]
 * @param {*} [options.meta]
 * @param {*} [options.contact]
 * @param {*} [options.about]
 * @param {boolean|null} [options.availableNow]
 * @param {*} [options.ratingLabel]
 * @returns {{variant: ('helper'|'business'), cover: (string|null), avatar: (string|null), name: string, tagline: string, typeLabel: string, meta: string, contact: string, about: string, availableNow: (boolean|null), ratingLabel: string}}
 */
export function buildPublicProfileSummaryModel({
  variant = 'helper',
  cover = null,
  avatar = null,
  name = '',
  tagline = '',
  typeLabel = '',
  meta = '',
  contact = '',
  about = '',
  availableNow = null,
  ratingLabel = '',
} = {}) {
  return {
    variant: variant === 'business' ? 'business' : 'helper',
    cover: cover || null,
    avatar: avatar || null,
    name: name == null ? '' : String(name),
    tagline: tagline == null ? '' : String(tagline),
    typeLabel: typeLabel == null ? '' : String(typeLabel),
    meta: meta == null ? '' : String(meta),
    contact: contact == null ? '' : String(contact),
    about: about == null ? '' : String(about),
    availableNow: availableNow == null ? null : !!availableNow,
    ratingLabel: ratingLabel == null ? '' : String(ratingLabel),
  };
}

/** Studio/helper form → shared summary model. */
export function buildHelperStudioSummaryModel({
  coverImageUrl = null,
  avatar = null,
  name = '',
  core = {},
  meta = '',
} = {}) {
  return buildPublicProfileSummaryModel({
    variant: 'helper',
    cover: coverImageUrl,
    avatar,
    name,
    tagline: core.profile_headline || '',
    meta,
    about: core.bio_long || '',
    availableNow: !!core.is_available_now,
  });
}

/** Studio/business form → shared summary model. */
export function buildBusinessStudioSummaryModel({
  cover = null,
  avatar = null,
  name = '',
  tagline = '',
  typeLabel = '',
  meta = '',
  contact = '',
  about = '',
} = {}) {
  return buildPublicProfileSummaryModel({
    variant: 'business',
    cover,
    avatar,
    name,
    tagline,
    typeLabel,
    meta,
    contact,
    about,
  });
}

/** Keys always present on buildPublicProfileSummaryModel output. */
export const PUBLIC_PROFILE_SUMMARY_MODEL_KEYS = [
  'variant',
  'cover',
  'avatar',
  'name',
  'tagline',
  'typeLabel',
  'meta',
  'contact',
  'about',
  'availableNow',
  'ratingLabel',
];

/**
 * Class contract for PublicProfileSummaryCard root element.
 * Keep in sync with the JSX component — tests assert this string.
 */
export function publicProfileSummaryCardClassName({
  variant = 'helper',
  surface = 'public',
  className = '',
} = {}) {
  return [
    'ppsc',
    `ppsc-${variant === 'business' ? 'business' : 'helper'}`,
    surface === 'studio' ? 'ppsc--studio' : 'ppsc--public',
    className,
  ].filter(Boolean).join(' ');
}

/**
 * Map BusinessHeader / full guarded profile page helper props → summary card model.
 * Localized strings (ratingLabel, placeFallback, metaExtra) should be built by the caller.
 */
export function buildFullProfileHeaderSummaryModel({
  variant = 'helper',
  coverImage = null,
  avatar = null,
  businessName = '',
  ownerName = '',
  tagline = '',
  city = '',
  state = '',
  placeFallback = '',
  ratingLabel = '',
  metaExtra = '',
  typeLabel = '',
  contact = '',
  about = '',
  availableNow = null,
} = {}) {
  const place = [city, state].filter(Boolean).join(', ') || placeFallback || '';
  const meta = [place, metaExtra].filter(Boolean).join(' · ');
  return buildPublicProfileSummaryModel({
    variant: variant === 'business' ? 'business' : 'helper',
    cover: coverImage,
    avatar,
    name: businessName || ownerName || '',
    tagline,
    typeLabel,
    meta,
    contact,
    about,
    availableNow,
    ratingLabel,
  });
}

/**
 * Slice B: trust-check states for the Qualifications verified callout and
 * the Visibility trust card. Both render from the real /me flags
 * (is_identity_verified / is_background_checked); nothing is inferred.
 * id is 'verified' or 'missing'; background is 'verified' or 'pending'.
 */
export function resolveTrustCheckStates({ isIdentityVerified = false, isBackgroundChecked = false } = {}) {
  return {
    id: isIdentityVerified ? 'verified' : 'missing',
    background: isBackgroundChecked ? 'verified' : 'pending',
  };
}

/**
 * Slice B: "Copy Mon-Fri to Saturday" for the week grid. Copies Monday's
 * slot (active, start, end, and split shift) verbatim onto Saturday;
 * every other day is untouched. A Monday that is off turns Saturday off
 * too. Pure: the editor calls this inside setSlots.
 */
export function copyWeekdaySlotsToSaturday(slots = []) {
  const monday = slots.find((s) => s.day === 1);
  if (!monday) return slots;
  return slots.map((s) =>
    s.day === 6
      ? { ...s, active: monday.active, start: monday.start, end: monday.end, start2: monday.start2 || '', end2: monday.end2 || '' }
      : s,
  );
}
