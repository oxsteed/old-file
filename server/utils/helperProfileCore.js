'use strict';
/** Helper profile core merge/validation (item 17 batch, D-2329..D-2332).
 * Presence semantics: a field present in the body (even null/'') sets or
 * clears it; an absent field preserves the stored value. No invented
 * defaults: radius/currency/country stay null until the helper sets them
 * (currency defaults only from an explicitly set country). */
const COUNTRY_CURRENCY = { US: 'USD', HT: 'HTG', DO: 'DOP', CA: 'CAD', FR: 'EUR', GB: 'GBP', MX: 'MXN', BR: 'BRL', NG: 'NGN', KE: 'KES', GH: 'GHS', JM: 'JMD', BS: 'BSD', TT: 'TTD', PR: 'USD' };
const TEXT_LIMITS = { profile_headline: 280, bio_long: 1500, bio_short: 280, service_city: 120, service_state: 120, service_zip: 32 };
const RATE_PREFS = ['per_job', 'hourly', 'flat', 'negotiable'];

function mergeHelperCore(existing = {}, body = {}) {
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  const out = { ...existing };
  const errors = [];
  for (const [k, max] of Object.entries(TEXT_LIMITS)) {
    if (!has(k)) continue;
    const v = body[k] == null ? null : String(body[k]).trim();
    if (v && v.length > max) errors.push(`${k} must be ${max} characters or less`);
    out[k] = v || null;
  }
  for (const k of ['hourly_rate_min', 'hourly_rate_max']) {
    if (!has(k)) continue;
    if (body[k] == null || body[k] === '') { out[k] = null; continue; }
    const n = Number(body[k]);
    if (!Number.isFinite(n) || n < 0 || n > 1000000) errors.push(`${k} must be a number between 0 and 1000000`);
    else out[k] = n;
  }
  if (out.hourly_rate_min != null && out.hourly_rate_max != null
      && Number(out.hourly_rate_min) > Number(out.hourly_rate_max)) {
    errors.push('hourly_rate_min must not exceed hourly_rate_max');
  }
  if (has('service_radius_miles')) {
    if (body.service_radius_miles == null || body.service_radius_miles === '') out.service_radius_miles = null;
    else {
      const n = Number(body.service_radius_miles);
      if (!Number.isFinite(n) || n < 0 || n > 500) errors.push('service_radius_miles must be between 0 and 500');
      else out.service_radius_miles = Math.round(n);
    }
  }
  if (has('service_country')) {
    const v = body.service_country == null ? '' : String(body.service_country).trim().toUpperCase();
    if (v && !/^[A-Z]{2}$/.test(v)) errors.push('service_country must be a 2-letter country code');
    out.service_country = v || null;
    if (!has('currency_code') && v && !existing.currency_code) {
      out.currency_code = COUNTRY_CURRENCY[v] || null;
    }
  }
  if (has('currency_code')) {
    const v = body.currency_code == null ? '' : String(body.currency_code).trim().toUpperCase();
    if (v && !/^[A-Z]{3}$/.test(v)) errors.push('currency_code must be a 3-letter ISO currency code');
    out.currency_code = v || null;
  }
  if (has('rate_preference')) {
    out.rate_preference = RATE_PREFS.includes(body.rate_preference) ? body.rate_preference : null;
  }
  for (const k of ['flat_rate_available', 'contact_for_pricing', 'is_available_now', 'is_licensed', 'is_insured']) {
    if (has(k)) out[k] = !!body[k];
  }
  return { value: out, errors };
}

function validateServiceInput(body = {}, { partial = false } = {}) {
  const errors = [];
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  if ((!partial || has('name')) && !(typeof body.name === 'string' && body.name.trim())) errors.push('name is required');
  if (has('name') && String(body.name).trim().length > 160) errors.push('name must be 160 characters or less');
  if (has('price') && body.price != null && body.price !== '') {
    const n = Number(body.price);
    if (!Number.isFinite(n) || n < 0) errors.push('price must be a non-negative number');
  }
  if (has('description') && body.description != null && String(body.description).length > 2000) errors.push('description must be 2000 characters or less');
  return errors;
}

module.exports = { mergeHelperCore, validateServiceInput, COUNTRY_CURRENCY };
