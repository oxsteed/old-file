// Pure helpers for the Careers UI (no React, no network) so they can be
// unit tested with node --test. Copy comes from i18n keys under `careers.`.

export const STAGES = ['received', 'screening', 'interview', 'assessment', 'offer', 'hired', 'rejected', 'withdrawn', 'offer_declined', 'closed_unfilled'];
export const ACTIVE_STAGES = ['received', 'screening', 'interview', 'assessment', 'offer'];
export const NEUTRAL_MOVES = {
  received: ['screening', 'interview'],
  screening: ['interview', 'assessment'],
  interview: ['assessment'],
  assessment: [],
  offer: [],
};
export const REJECTION_REASONS = ['requirements_not_met', 'schedule_mismatch', 'position_filled', 'location_mismatch', 'withdrew_interest', 'no_response', 'other_business_reason'];
export const PAY_PERIODS = ['hourly', 'daily', 'per_shift', 'monthly', 'yearly'];
export const PATH_STAGES = ['shift', 'part_time', 'full_time', 'seasonal', 'temporary', 'contract', 'intern'];
export const EOR_PATH_STAGES = ['shift', 'seasonal', 'temporary'];
export const WORKPLACE_TYPES = ['onsite', 'hybrid', 'remote'];
export const DEPARTMENTS = ['restaurant', 'operations', 'logistics', 'support', 'engineering', 'product', 'sales', 'marketing', 'finance', 'people', 'legal', 'other'];
export const TEAM_ROLES = ['employee', 'manager', 'representative', 'support_agent'];
export const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'contract', 'intern', 'seasonal', 'temporary'];
export const INTERVIEW_MODES = ['onsite', 'phone', 'video'];
export const VISIBILITY_LEVELS = ['private', 'apply_only', 'known_businesses', 'searchable'];
export const FACT_TYPES = ['completed_jobs', 'avg_rating', 'on_time_rate', 'response_rate', 'training_completed', 'certificate', 'badge', 'shifts_worked', 'tenure', 'id_verified'];
export const INVITATION_REASONS = ['worked_with_us', 'great_reviews', 'certified', 'skills_match', 'nearby'];
export const ONBOARDING_STEPS = ['membership', 'location', 'pin', 'training', 'documents', 'age_confirmed', 'eor_enrollment', 'first_shift', 'payroll_handoff', 'notify'];
// Index = server day number (0 = Sunday, as in Date#getUTCDay).
export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** Localized money; falls back to "USD 15.00" if Intl rejects the currency. */
export function formatMoney(amount, currency = 'USD', locale = 'en') {
  if (amount === null || amount === undefined || amount === '') return '';
  const n = Number(amount);
  if (!Number.isFinite(n)) return '';
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: n % 1 === 0 ? 0 : 2 }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
}

/** "$15–$19" style range (pay is required, so both ends are normally set). */
export function formatPayRange(opening, locale = 'en') {
  if (!opening) return '';
  const cur = opening.currency_code || 'USD';
  const min = formatMoney(opening.compensation_min, cur, locale);
  const max = formatMoney(opening.compensation_max, cur, locale);
  if (min && max && min !== max) return `${min}–${max}`;
  return min || max || '';
}

export function formatOfferPay(offer, locale = 'en') {
  if (!offer) return '';
  const cents = offer.pay_cents != null ? Number(offer.pay_cents) : Math.round(Number(offer.compensation || 0) * 100);
  return formatMoney(cents / 100, offer.currency_code || 'USD', locale);
}

/** Date/time in a stated time zone, with the zone shown so nobody guesses. */
export function formatWhen(value, timeZone, locale = 'en') {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: timeZone || undefined, timeZoneName: 'short' }).format(d);
  } catch {
    return d.toISOString();
  }
}

export function formatDate(value, locale = 'en') {
  if (!value) return '';
  const d = new Date(value.length === 10 ? `${value}T12:00:00Z` : value);
  if (Number.isNaN(d.getTime())) return '';
  try { return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(d); } catch { return value; }
}

const list = (v) => (Array.isArray(v) ? v : String(v || '').split(','))
  .map((s) => String(s).trim()).filter(Boolean);

export const EMPTY_OPENING = Object.freeze({
  title: '', department: 'restaurant', path_stage: 'part_time', employment_type: 'part_time', workplace_type: 'onsite',
  // Global-first (D-1688): no country or currency is pre-filled. A new
  // opening starts blank and the form/server require an explicit pick, so
  // no US/USD default is ever presented or submitted.
  country_code: '', region: '', city: '', postal_code: '', timezone: '', currency_code: '',
  compensation_min: '', compensation_max: '', compensation_period: 'hourly', work_authorization: 'local_authorized',
  sponsorship_available: false, description: '', requirements: '', benefits_summary: '', schedule_summary: '',
  team_role: 'employee', job_role_code: '', location_ids: [], employer_model: 'direct', allow_guest_applications: false,
  hide_identity_until_offer: false, ai_ranking_enabled: false, background_check_required: false, background_check_package: '',
  background_check_reason: '', required_credentials: '', preferred_credentials: '', required_languages: '',
  applications_close_at: '', is_internal: false, status: 'draft', industry: '', experience_level: '', same_day_hire: false, urgently_hiring: false, min_age: 18, min_age_reason: '',
});

/** Opening row → editable form values. */
export function openingToForm(o) {
  if (!o) return { ...EMPTY_OPENING };
  const out = { ...EMPTY_OPENING };
  for (const k of Object.keys(out)) if (o[k] !== undefined && o[k] !== null) out[k] = o[k];
  for (const k of ['required_credentials', 'preferred_credentials', 'required_languages']) out[k] = (o[k] || []).join(', ');
  out.location_ids = (o.location_ids || []).map(Number);
  out.applications_close_at = o.applications_close_at ? String(o.applications_close_at).slice(0, 10) : '';
  return out;
}

/** Form values → API payload. Keeps blanks as null so the server validates. */
export function formToOpeningPayload(form, { employerType = 'business' } = {}) {
  const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
  const payload = {
    ...form,
    compensation_min: num(form.compensation_min),
    compensation_max: num(form.compensation_max),
    required_credentials: list(form.required_credentials),
    preferred_credentials: list(form.preferred_credentials),
    required_languages: list(form.required_languages),
    location_ids: (form.location_ids || []).map(Number).filter(Number.isInteger),
    applications_close_at: form.applications_close_at || null,
    job_role_code: form.job_role_code || null,
    postal_code: form.postal_code || null,
    region: form.region || null,
    min_age: Number(form.min_age) || 18,
    industry: form.industry || null,
    experience_level: form.experience_level || null,
    min_age_reason: Number(form.min_age) > 18 ? form.min_age_reason || null : null,
  };
  if (!payload.background_check_required) {
    payload.background_check_package = null;
    payload.background_check_reason = null;
  }
  if (!EOR_PATH_STAGES.includes(payload.path_stage)) payload.employer_model = 'direct';
  if (employerType === 'platform') {
    delete payload.team_role;
    delete payload.location_ids;
    delete payload.employer_model;
  }
  return payload;
}

/** Client-side checks that mirror the server's required fields. */
export function validateOpeningForm(form) {
  const errors = {};
  if (!String(form.title || '').trim()) errors.title = 'required';
  if (form.compensation_min === '' || form.compensation_min === null) errors.compensation_min = 'payRequired';
  if (form.compensation_max === '' || form.compensation_max === null) errors.compensation_max = 'payRequired';
  if (!errors.compensation_min && !errors.compensation_max && Number(form.compensation_min) > Number(form.compensation_max)) errors.compensation_max = 'maxBelowMin';
  if (form.workplace_type !== 'remote' && !form.country_code) errors.country_code = 'required';
  if (form.background_check_required && !String(form.background_check_reason || '').trim()) errors.background_check_reason = 'required';
  return errors;
}

/** Server `fields` (field → message) merged with client error codes for display. */
export function fieldErrorsFrom(err) {
  const body = err?.response?.data || {};
  return body.fields && typeof body.fields === 'object' ? body.fields : {};
}

export function errorMessage(err, fallback) {
  return err?.response?.data?.error || fallback;
}

/** Availability rows [{ day: 0-6, start, end }] ↔ simple per-day form. */
export function availabilityToForm(rows = []) {
  const out = Object.fromEntries(WEEKDAYS.map((d) => [d, { on: false, start: '09:00', end: '17:00' }]));
  for (const r of rows || []) {
    const key = WEEKDAYS[Number(r.day)];
    if (key) out[key] = { on: true, start: r.start || '09:00', end: r.end || '17:00' };
  }
  return out;
}

export function formToAvailability(form) {
  return WEEKDAYS.map((d, day) => ({ d, day })).filter(({ d }) => form[d]?.on).map(({ d, day }) => ({ day, start: form[d].start, end: form[d].end }));
}

/** What the worker must still do before an offer can be accepted. */
export function offerBlockers(offer, { adultConfirmed, identityVerified }) {
  const out = [];
  if (!adultConfirmed) out.push('age');
  if (!identityVerified) out.push('identity');
  if (offer?.expires_at && new Date(offer.expires_at) <= new Date()) out.push('expired');
  return out;
}

/** Group applications for the pipeline columns. */
export function groupByStage(applications = []) {
  const groups = Object.fromEntries(STAGES.map((s) => [s, []]));
  for (const a of applications) (groups[a.stage] || (groups[a.stage] = [])).push(a);
  return groups;
}

// Slice E (D-1731): profile strength from the profile the page already
// loads. Five equal items, one point each: verified identity (an
// id_verified fact), any verified fact at all (work history linked),
// skills listed, a résumé on file, a target salary set. The score is the
// share of done items, never a hardcoded percent.
export const STRENGTH_ITEMS = ['identity', 'history', 'skills', 'resume', 'salary'];
export function profileStrength(profile = {}, facts = []) {
  const list = Array.isArray(facts) ? facts : [];
  const done = {
    identity: list.some((f) => f?.fact_type === 'id_verified'),
    history: list.length > 0,
    skills: Array.isArray(profile?.skill_codes) ? profile.skill_codes.length > 0 : Boolean(profile?.skill_codes),
    resume: Boolean(profile?.has_resume),
    salary: profile?.min_pay_cents != null && Number(profile.min_pay_cents) >= 0,
  };
  const count = STRENGTH_ITEMS.filter((k) => done[k]).length;
  return { items: done, done: count, total: STRENGTH_ITEMS.length, percent: Math.round((count / STRENGTH_ITEMS.length) * 100) };
}

// Slice E (D-1732): the dashboard stepper's reached step (0-3) from the
// highest application stage: received 0, screening 1, interview or
// assessment 2, offer or hired 3. Terminal non-offer stages do not advance
// the stepper past where the application got to.
const STAGE_STEP = { received: 0, screening: 1, interview: 2, assessment: 2, offer: 3, hired: 3 };
export function applicationStageStep(applications = []) {
  let step = -1;
  for (const a of applications || []) {
    const s = STAGE_STEP[a?.stage];
    if (s != null && s > step) step = s;
  }
  return step;
}

/** Applicant label: number until identity shows (hidden until offer, guest). */
export function applicantLabel(app, t) {
  if (app?.display_name) return app.display_name;
  if (app?.name) return app.name;
  if (app?.first_name || app?.last_name) return [app.first_name, app.last_name].filter(Boolean).join(' ');
  return t('careers.employer.applicantNumber', { number: app?.applicant_number ?? app?.id });
}

/** Neutral reason text for the ranking mode badge. */
export function rankingNotice(ranking) {
  if (!ranking || ranking.mode === 'ai') return null;
  return ranking.reason || 'disabled_globally';
}

export function isEorAllowed(pathStage) {
  return EOR_PATH_STAGES.includes(pathStage);
}

/** A stable idempotency key for one checkout attempt. */
export function idempotencyKey(prefix = 'careers') {
  const rand = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${prefix}-${rand}`;
}

/** Use a stored translation of the posting when one exists for the UI language. */
export function localizedOpening(opening, language) {
  if (!opening) return opening;
  const lang = String(language || '').slice(0, 2);
  const tr = opening.translations && typeof opening.translations === 'object' ? opening.translations[lang] : null;
  if (!tr || lang === opening.content_locale) return { ...opening, is_translated: false };
  const pick = (k) => (typeof tr[k] === 'string' && tr[k].trim() ? tr[k] : opening[k]);
  return { ...opening, title: pick('title'), description: pick('description'), requirements: pick('requirements'), benefits_summary: pick('benefits_summary'), is_translated: true };
}

/** Clean list filters before they hit the query string. */
export function cleanFilters(filters) {
  const out = {};
  for (const [k, v] of Object.entries(filters || {})) if (v !== '' && v !== null && v !== undefined) out[k] = v;
  if (!out.near) delete out.radius_km;
  return out;
}

export const OPENING_STATUSES = ['draft', 'open', 'paused', 'closed', 'filled'];
export const EEO_OPTIONS = {
  sex: ['female', 'male', 'nonbinary', 'decline'],
  race_ethnicity: ['hispanic_latino', 'white', 'black', 'asian', 'native_american_alaska', 'native_hawaiian_pacific', 'two_or_more', 'decline'],
  disability: ['yes', 'no', 'decline'],
  veteran: ['protected_veteran', 'not_veteran', 'decline'],
};

/** Only answered EEO questions are sent; the form is voluntary and US-only. */
export function eeoPayload(form) {
  const out = {};
  for (const k of Object.keys(EEO_OPTIONS)) if (form?.[k] && EEO_OPTIONS[k].includes(form[k])) out[k] = form[k];
  return Object.keys(out).length ? out : null;
}

/** Signed-in application body (C-15: lawful questions only). */
export function applicationPayload(form, opening) {
  const body = {
    authorized_to_work: form.authorized_to_work,
    needs_sponsorship: form.needs_sponsorship,
    preferred_location_ids: (form.preferred_location_ids || []).map(Number),
    languages: (form.languages || '').split(',').map((s) => s.trim()).filter(Boolean),
    cover_letter: form.cover_letter || null,
    resume_url: form.resume_url || null,
    accommodation_requested: Boolean(form.accommodation_requested),
    ai_notice_shown: Boolean(opening?.ai_ranking_enabled),
  };
  if (Array.isArray(form.share_fact_types)) body.share_fact_types = form.share_fact_types;
  if (opening?.country_code === 'US') {
    const eeo = eeoPayload(form.eeo);
    if (eeo) body.eeo = eeo;
  }
  return body;
}

/**
 * One verified fact as short text, e.g. "42" or "96%". The label comes
 * from careers.facts.<type>; this returns the value part only.
 */
export function factValueText(fact, locale = 'en') {
  const v = fact?.value || {};
  const pct = (r) => `${Math.round(Number(r) * 100)}%`;
  switch (fact?.fact_type) {
    case 'completed_jobs':
    case 'shifts_worked':
      return String(v.count ?? fact.sample_size ?? '');
    case 'avg_rating':
      return v.average != null ? `${Number(v.average).toFixed(1)} / 5 (${v.count})` : '';
    case 'on_time_rate':
    case 'response_rate':
      return v.rate != null ? pct(v.rate) : '';
    case 'tenure':
      return v.months != null ? String(v.months) : '';
    case 'training_completed':
    case 'certificate': {
      const until = v.expires_at || v.expires_on;
      return [v.title || v.doc_type || fact.category, until ? `→ ${formatDate(String(until).slice(0, 10), locale)}` : ''].filter(Boolean).join(' ');
    }
    case 'badge':
      return [v.title || v.code, v.level].filter(Boolean).join(' · ');
    case 'id_verified':
      return '✓';
    default:
      return '';
  }
}

/**
 * "2026-11-02T10:00" wall time in `timeZone` → ISO instant. Uses the zone's
 * offset at that moment (two passes cover DST edges).
 */
export function zonedToIso(local, timeZone) {
  if (!local) return null;
  const [d, tm = '00:00'] = String(local).split('T');
  const [y, mo, da] = d.split('-').map(Number);
  const [h, mi] = tm.split(':').map(Number);
  const wall = Date.UTC(y, mo - 1, da, h, mi);
  if (!timeZone) return new Date(y, mo - 1, da, h, mi).toISOString();
  const offsetAt = (ms) => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
    const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
    return asUtc - ms;
  };
  let guess = wall - offsetAt(wall);
  guess = wall - offsetAt(guess);
  return new Date(guess).toISOString();
}

/**
 * Localized "in 3 days" / "in 5 hours" countdown to an offer deadline.
 * Uses Intl.RelativeTimeFormat so no per-locale strings are needed.
 * Returns '' when the deadline has passed or is invalid.
 */
export function formatCountdown(expiresAt, lang = 'en', now = Date.now()) {
  const end = new Date(expiresAt).getTime();
  if (!Number.isFinite(end) || end <= now) return '';
  const minutes = Math.round((end - now) / 60000);
  const rtf = new Intl.RelativeTimeFormat(lang || 'en', { numeric: 'auto' });
  if (minutes < 60) return rtf.format(Math.max(1, minutes), 'minute');
  const hours = Math.round(minutes / 60);
  if (hours < 48) return rtf.format(hours, 'hour');
  return rtf.format(Math.round(hours / 24), 'day');
}

/** Conditions an offer will carry, mirrored from the server's offer rules. */
export function offerConditionsFor(opening = {}) {
  const list = ['identity_verified'];
  if (opening.background_check_required) list.push('background_check');
  if (opening.employer_model === 'oxsteed_eor') list.push('eor_enrollment');
  return list;
}
