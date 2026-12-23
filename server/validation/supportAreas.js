'use strict';
// GENERATED from client/src/shared/supportAreas.js by server/scripts/generate-shared-cjs.cjs. Do not edit.
// Support hub area registry (D-2749). One contract for the hub page,
// ticket intake, admin queue filter, and staffing truth. An area is
// only "staffed" when real available agents carry its skills; the
// general queue is the escalation fallback for every area, never a
// fabricated specialist team. Macros are canned_responses rows whose
// category equals the area id.
const SUPPORT_AREAS = [
  { id: 'money_credit', categories: ['money_credit', 'billing'], skills: ['money_credit', 'credit', 'billing', 'payments'], slaHours: { urgent: 1, high: 4, normal: 24, low: 72 } },
  { id: 'jobs', categories: ['jobs', 'dispute'], skills: ['jobs', 'dispute', 'bookings'], slaHours: { urgent: 2, high: 8, normal: 24, low: 72 } },
  { id: 'food_restaurant', categories: ['food_restaurant'], skills: ['food_restaurant', 'food', 'restaurant'], slaHours: { urgent: 1, high: 4, normal: 24, low: 72 } },
  { id: 'business', categories: ['business'], skills: ['business', 'merchant', 'sales'], slaHours: { urgent: 4, high: 8, normal: 48, low: 96 } },
  { id: 'account_verify', categories: ['account_verify', 'account', 'verification', 'accessibility'], skills: ['account_verify', 'account', 'verification', 'identity'], slaHours: { urgent: 2, high: 8, normal: 24, low: 72 } },
  { id: 'logistics_station', categories: ['logistics_station'], skills: ['logistics_station', 'logistics', 'station', 'delivery'], slaHours: { urgent: 2, high: 8, normal: 24, low: 72 } },
  { id: 'technical', categories: ['technical'], skills: ['technical', 'engineering'], slaHours: { urgent: 1, high: 4, normal: 24, low: 72 } },
  { id: 'safety', categories: ['safety'], skills: ['safety', 'trust', 'moderation'], slaHours: { urgent: 1, high: 2, normal: 12, low: 48 } },
  { id: 'general', categories: ['general', 'other', 'chat_escalation'], skills: ['general'], slaHours: { urgent: 1, high: 4, normal: 24, low: 72 } },
];

const SUPPORT_AREA_IDS = SUPPORT_AREAS.map((area) => area.id);

function supportAreaById(id) {
  return SUPPORT_AREAS.find((area) => area.id === String(id || '').toLowerCase()) || null;
}

function supportAreaForCategory(category) {
  const value = String(category || '').toLowerCase();
  return SUPPORT_AREAS.find((area) => area.categories.includes(value)) || supportAreaById('general');
}

function supportSlaHours(areaId, priority) {
  const area = supportAreaById(areaId) || supportAreaById('general');
  return area.slaHours[priority] || area.slaHours.normal;
}

module.exports = { SUPPORT_AREAS, SUPPORT_AREA_IDS, supportAreaById, supportAreaForCategory, supportSlaHours };
