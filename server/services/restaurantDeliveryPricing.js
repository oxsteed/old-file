'use strict';
// G8 S1 (item 376): one source of truth for delivery fee and radius.
//
// Canonical: food_restaurants.delivery_fee_cents (fee) and
// food_restaurants.delivery_radius_meters (radius, per the approved
// Visibility/UX item). Legacy mirrors that existing rows may still carry:
// settings.deliveryFeeCents / settings.delivery_fee_cents (JSON) and
// service_area_radius_meters. Writers now write canonical and keep the
// legacy mirrors in sync; readers resolve canonical first and fall back
// to a legacy value only when the canonical one is unset (fee column
// defaults to 0, radius columns are nullable), so a configured legacy
// fee/radius is never silently dropped and a synced zero stays zero
// because the write path mirrors the zero into settings too.

function positiveInt(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function settingsOf(row) {
  const s = row && row.settings;
  if (s && typeof s === 'object') return s;
  if (typeof s === 'string') {
    try { const parsed = JSON.parse(s); return parsed && typeof parsed === 'object' ? parsed : {}; } catch { return {}; }
  }
  return {};
}

function resolveDeliveryFeeCents(row) {
  if (!row) return 0;
  const column = positiveInt(row.delivery_fee_cents);
  if (column != null) return column;
  const settings = settingsOf(row);
  return positiveInt(settings.deliveryFeeCents) ?? positiveInt(settings.delivery_fee_cents) ?? 0;
}

function resolveDeliveryRadiusMeters(row) {
  if (!row) return null;
  return positiveInt(row.delivery_radius_meters) ?? positiveInt(row.service_area_radius_meters);
}

module.exports = { resolveDeliveryFeeCents, resolveDeliveryRadiusMeters };
