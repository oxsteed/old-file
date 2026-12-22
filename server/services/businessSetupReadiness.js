'use strict';

const { withBusinessCapabilities } = require('./businessCategories');
const { isEnabled: isPaymentLayerEnabled } = require('./paymentLayerFlags');

/**
 * D-1279 (BO-A5): the one payouts-readiness rule, shared by every surface
 * that checks launch readiness (the publish gate below and the launch
 * status page in services/businessOwner/launchService.js).
 *
 * OxSteed Credit is the default payout method (G-1, Emile decision
 * 2026-11-19): the payouts check passes when Stripe Connect payouts are
 * enabled OR when the Credit rail is on. The Stripe path still requires
 * Connect onboarding at money time and the Credit path still requires
 * country clearance at money time; this is launch readiness, not a money
 * gate, so it never authorizes a payout on its own.
 */
function isPayoutReady(businessRow) {
  if (!businessRow) return false;
  if (businessRow.stripe_charges_enabled && businessRow.stripe_payouts_enabled) return true;
  return isPaymentLayerEnabled('CREDIT_RAIL');
}

/**
 * D-1279 (BO-A5): the single business-readiness function. The launch
 * status page and the publish gate used to compute "ready" independently
 * (launchService required Stripe payouts and never checked category;
 * the publish gate required category and never checked payouts), so a
 * Credit-default business could never show ready_to_publish while
 * publishing fine. Both surfaces now read these checks.
 *
 * The required set is the publish set plus payouts: name, category,
 * location, description, service/menu, payouts. Hours, contact phone,
 * service area, logo, cover photo, tax id and verified badge stay
 * visible checklist rows but do not block publishing (they never did on
 * the publish side). The description rule is the publish rule
 * (non-empty), not the launch page's old 40-character bar.
 */
async function loadBusinessReadiness(db, businessId) {
  const { rows: [row] } = await db.query(
    `SELECT b.*,
            (SELECT COUNT(*)::int
               FROM business_services bs
              WHERE bs.business_id = b.id AND bs.is_active = TRUE AND bs.deleted_at IS NULL) AS service_count,
            -- D-2032 (BOR-A2): publishable means the service passes the same
            -- publication checks the launch checklist shows
            -- (launchService.readiness servicePublication): active, not
            -- paused, a real description, a price, a duration, and bookable
            -- staff unless online booking is off. Counting any active row
            -- let a business publish with only a paused or unbookable
            -- service, listed with nothing orderable (orderable-only rule).
            (SELECT COUNT(*)::int
               FROM business_services bs
              WHERE bs.business_id = b.id AND bs.deleted_at IS NULL
                AND bs.is_active IS NOT FALSE
                AND (bs.paused_at IS NULL OR (bs.paused_until IS NOT NULL AND bs.paused_until <= NOW()))
                AND bs.description IS NOT NULL AND length(btrim(bs.description)) >= 20
                AND (COALESCE(bs.base_price_cents, 0) > 0 OR COALESCE(bs.price, 0) > 0)
                AND (COALESCE(bs.duration_minutes, 0) > 0 OR (bs.duration IS NOT NULL AND btrim(bs.duration) <> ''))
                AND (bs.allow_online_booking IS FALSE
                     OR EXISTS (SELECT 1 FROM business_service_staff ss
                                 WHERE ss.service_id = bs.id AND ss.is_available IS NOT FALSE))
             ) AS publishable_service_count,
            (SELECT fr.id
               FROM food_restaurants fr
              WHERE fr.business_id = b.id
              LIMIT 1) AS restaurant_id,
            (SELECT fr.status
               FROM food_restaurants fr
              WHERE fr.business_id = b.id
              LIMIT 1) AS restaurant_status,
            (SELECT COUNT(*)::int
               FROM food_menu_items fmi
               JOIN food_restaurants fr ON fr.id = fmi.restaurant_id
              WHERE fr.business_id = b.id AND fmi.is_available = TRUE) AS menu_item_count,
            EXISTS(SELECT 1 FROM business_hours h WHERE h.business_id = b.id AND h.is_closed IS NOT TRUE) AS has_hours_rows
       FROM businesses b
      WHERE b.id = $1`,
    [businessId]
  );
  if (!row) return null;

  const kind = row.business_kind || (row.business_mode === 'food' ? 'restaurant' : 'service');
  const hours = row.has_hours_rows || (row.business_hours_json && Object.keys(row.business_hours_json).length > 0);
  const checks = [
    { id: 'name', label: 'Business name', complete: !!row.business_name?.trim(), required: true },
    { id: 'category', label: 'Business category', complete: !!(row.industry_category || row.business_type), required: true },
    { id: 'location', label: 'City or service location', complete: !!row.address_city?.trim(), required: true },
  ];
  if (kind === 'restaurant') {
    checks.push(
      { id: 'restaurant_profile', label: 'Restaurant profile', complete: !!row.restaurant_id, required: true },
      { id: 'menu', label: 'At least one available menu item', complete: Number(row.menu_item_count || 0) > 0, required: true },
    );
  } else {
    checks.push(
      { id: 'description', label: 'Customer-facing description', complete: !!row.description?.trim(), required: true },
      { id: 'service', label: 'At least one publishable service', complete: Number(row.publishable_service_count || 0) > 0, required: true },
    );
  }
  checks.push(
    { id: 'hours', label: 'Business hours', complete: !!hours, required: false },
    { id: 'payouts', label: 'Payouts', complete: isPayoutReady(row), required: true },
    { id: 'contact_phone', label: 'Contact phone', complete: !!(row.phone && String(row.phone).replace(/\D/g, '').length >= 7), required: false },
    { id: 'service_area', label: 'Service area', complete: !!((row.service_city && row.service_state) || Number(row.service_radius_miles) > 0), required: false },
    { id: 'logo', label: 'Logo', complete: !!row.logo_url, required: false },
    { id: 'cover_photo', label: 'Cover photo', complete: !!(row.cover_photo_url || row.cover_image_url), required: false },
    { id: 'tax_id', label: 'Tax ID (EIN)', complete: require('../security/businessEin').einOnFile(row), required: false },
    { id: 'verified_badge', label: 'Verified business badge', complete: !!row.is_business_verified, required: false },
  );

  return {
    row,
    business: withBusinessCapabilities(row),
    kind,
    checks,
    readyToPublish: checks.every((check) => check.complete || !check.required),
  };
}

async function loadBusinessSetupReadiness(db, businessId) {
  const readiness = await loadBusinessReadiness(db, businessId);
  if (!readiness) return null;

  return {
    business: readiness.business,
    checks: readiness.checks,
    readyToPublish: readiness.readyToPublish,
  };
}


function isBusinessPublished(business) {
  return business?.setup_status === 'active' && business.is_active !== false && business.is_listed !== false;
}

module.exports = { loadBusinessSetupReadiness, loadBusinessReadiness, isPayoutReady, isBusinessPublished };
