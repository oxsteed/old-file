'use strict';

const WORLD_SEED_VERSION = 1;

async function grantCapability(client, userId, capability, {
  subjectType = 'self', subjectId = null, subjectKey = 'self', policyVersion,
} = {}) {
  await client.query(
    `INSERT INTO access_grants (
       user_id, capability, subject_type, subject_id, subject_key, status,
       provenance, provenance_reason, policy_version, granted_at, updated_at
     ) VALUES ($1, $2, $3, $4, $5, 'active', 'admin', 'practice_seed', $6, NOW(), NOW())
     ON CONFLICT (user_id, capability, subject_key) DO UPDATE
       SET status = 'active', status_changed_at = NOW(), status_reason_code = 'practice_seed',
           policy_version = EXCLUDED.policy_version, updated_at = NOW()`,
    [userId, capability, subjectType, subjectId, subjectKey, policyVersion],
  );
  await client.query(
    `INSERT INTO access_projection_versions (user_id, version, updated_at)
     VALUES ($1, 1, NOW())
     ON CONFLICT (user_id) DO NOTHING`,
    [userId],
  );
}

// food_restaurants' canonical AFTER INSERT trigger provisions the sole
// primary store (born paused by the readiness launch gate). Reuse that
// exact world-scoped store; never insert another primary or activate it here.
async function resolvePracticePrimaryLocation(client, restaurantId, worldId) {
  const { rows } = await client.query(
    `SELECT id FROM restaurant_locations
      WHERE restaurant_id = $1 AND practice_world_id = $2 AND is_primary = TRUE
      FOR UPDATE`,
    [restaurantId, worldId],
  );
  if (rows.length !== 1) throw new Error('Practice restaurant canonical primary location is unavailable');
  return rows[0].id;
}

async function seedPracticeWorld(client, worldId, identities) {
  const { rows: seeded } = await client.query(
    `SELECT 1 FROM practice_world_seed_versions
      WHERE practice_world_id = $1 AND seed_version = $2 LIMIT 1`,
    [worldId, WORLD_SEED_VERSION],
  );
  if (seeded.length) return { seeded: false, version: WORLD_SEED_VERSION };

  const byPersona = new Map(identities.map((identity) => [identity.persona, identity]));
  const customer = byPersona.get('customer');
  const helper = byPersona.get('helper');
  const businessOwner = byPersona.get('business_owner');
  const restaurantOwner = byPersona.get('restaurant_owner');
  const manager = byPersona.get('restaurant_manager');
  const staff = byPersona.get('restaurant_staff');
  const runner = byPersona.get('restaurant_runner');
  const consultant = byPersona.get('consultant');
  const toolOwner = byPersona.get('tool_owner');
  const logistics = byPersona.get('logistics');
  const investor = byPersona.get('investor');

  if (businessOwner) {
    const { rows } = await client.query(
      `INSERT INTO businesses (
         user_id, business_name, business_type, address_city, address_state,
         address_zip, is_primary, is_active
       ) VALUES ($1, 'Practice Sample Repair Co.', 'llc', 'Practice City', 'AZ', '85001', TRUE, TRUE)
       RETURNING id`,
      [businessOwner.userId],
    );
    await grantCapability(client, businessOwner.userId, 'business.own', {
      subjectType: 'business', subjectId: String(rows[0].id), subjectKey: `business:${rows[0].id}`,
      policyVersion: 'business-owner-policy-1',
    });
  }

  if (restaurantOwner) {
    const { rows: businessRows } = await client.query(
      `INSERT INTO businesses (
         user_id, business_name, business_type, address_city, address_state,
         address_zip, is_primary, is_active
       ) VALUES ($1, 'Practice Sample Harbor Kitchen', 'llc', 'Practice City', 'AZ', '85001', TRUE, TRUE)
       RETURNING id`,
      [restaurantOwner.userId],
    );
    const businessId = businessRows[0].id;
    const { rows: restaurantRows } = await client.query(
      `INSERT INTO food_restaurants (
         business_id, owner_user_id, slug, display_name, cuisine_tags, description,
         address_city, address_state, address_zip, address_country, timezone, status
       ) VALUES ($1, $2, $3, 'Practice Sample Harbor Kitchen', ARRAY['sample', 'comfort-food'],
                 'A sample restaurant for trying OxSteed practice features.',
                 'Practice City', 'AZ', '85001', 'US', 'America/Phoenix', 'active')
       RETURNING id`,
      [businessId, restaurantOwner.userId, `practice-${worldId}`],
    );
    const restaurantId = restaurantRows[0].id;
    const { rows: categoryRows } = await client.query(
      `INSERT INTO food_menu_categories (restaurant_id, name, description, sort_order, is_active)
       VALUES ($1, 'Practice Sample Favorites', 'Sample menu items for trying the practice ordering flow.', 1, TRUE)
       RETURNING id`,
      [restaurantId],
    );
    const { rows: itemRows } = await client.query(
      `INSERT INTO food_menu_items (
         restaurant_id, category_id, name, description, price_cents, currency_code,
         is_available, sort_order, tags, allergens
       ) VALUES ($1, $2, 'Practice Sample Grain Bowl',
                 'A fictional menu item. Practice orders stay in this practice database.',
                 1299, 'USD', TRUE, 1, ARRAY['sample'], ARRAY[]::text[])
       RETURNING id`,
      [restaurantId, categoryRows[0].id],
    );
    const locationId = await resolvePracticePrimaryLocation(client, restaurantId, worldId);
    await grantCapability(client, restaurantOwner.userId, 'restaurant.own', {
      subjectType: 'business', subjectId: String(businessId), subjectKey: `business:${businessId}`,
      policyVersion: 'restaurant-owner-policy-1',
    });

    if (customer) {
      const { rows: orderRows } = await client.query(
        `INSERT INTO food_orders (
           restaurant_id, business_id, location_id, customer_id, order_source,
           fulfillment_type, status, payment_status, subtotal_cents, total_cents,
           currency_code, queue_number, notes
         ) VALUES ($1, $2, $3, $4, 'web', 'pickup', 'received', 'unpaid',
                   1299, 1299, 'USD', 1001,
                   'Practice sample order. Complete payment only with practice controls.')
         RETURNING id`,
        [restaurantId, businessId, locationId, customer.userId],
      );
      await client.query(
        `INSERT INTO food_order_items (
           order_id, menu_item_id, item_name, quantity, unit_price_cents, line_total_cents
         ) VALUES ($1, $2, 'Practice Sample Grain Bowl', 1, 1299, 1299)`,
        [orderRows[0].id, itemRows[0].id],
      );
    }

    for (const [identity, memberRole] of [[manager, 'manager'], [staff, 'representative'], [runner, 'representative']]) {
      if (!identity) continue;
      const { rows: membershipRows } = await client.query(
        `INSERT INTO business_members (
           business_id, owner_id, member_id, role, invite_email, status, invited_at, accepted_at
         ) VALUES ($1, $2, $3, $4, $5, 'active', NOW(), NOW())
         RETURNING id`,
        [businessId, restaurantOwner.userId, identity.userId, memberRole, `practice-${identity.persona}@users.invalid`],
      );
      await client.query(
        `INSERT INTO restaurant_location_memberships (
           restaurant_id, location_id, membership_id, role_override, status, created_by
         ) VALUES ($1, $2, $3, $4, 'active', $5)`,
        [restaurantId, locationId, membershipRows[0].id,
          identity.persona === 'restaurant_manager' ? 'manager' : 'employee', restaurantOwner.userId],
      );
    }
  }

  if (consultant) {
    await client.query(
      `INSERT INTO consultants (user_id, role, bio, expertise_areas, specializations, status)
       VALUES ($1, 'advisor', 'Practice sample consultant profile.', ARRAY['operations', 'customer experience'],
               '{"practice":true}'::jsonb, 'active')`,
      [consultant.userId],
    );
    await grantCapability(client, consultant.userId, 'consultant.accept_paying_clients', {
      policyVersion: 'consultant-policy-1',
    });
  }
  if (toolOwner) {
    await client.query(
      `INSERT INTO tool_rentals (
         user_id, name, category, description, daily_rate, condition,
         brand, model, is_available, pickup_only, location_city, location_state
       ) VALUES ($1, 'Practice Sample Cordless Drill', 'tools', 'A sample listing in the private practice world.',
                 0, 'good', 'Practice Sample', 'PS-18V', TRUE, TRUE, 'Practice City', 'AZ')`,
      [toolOwner.userId],
    );
    await grantCapability(client, toolOwner.userId, 'tool_owner.list_equipment', {
      policyVersion: 'tool-owner-policy-2',
    });
  }
  if (logistics) {
    await client.query(
      `INSERT INTO delivery_driver_profiles (user_id, approved, active, vehicle_type, equipment, service_area)
       VALUES ($1, TRUE, TRUE, 'car', '{"practice":true}'::jsonb,
               '{"city":"Practice City","state":"AZ","country":"US"}'::jsonb)`,
      [logistics.userId],
    );
    await grantCapability(client, logistics.userId, 'logistics.ship', { policyVersion: 'logistics-policy-1' });
  }
  if (investor) {
    await grantCapability(client, investor.userId, 'investor.reporting', {
      policyVersion: 'investor-policy-2',
    });
  }

  if (customer && helper) {
    const { rows: jobRows } = await client.query(
      `INSERT INTO jobs (
         client_id, title, description, status, budget_min, budget_max,
         location_city, location_state, location_zip
       ) VALUES ($1, 'Practice Sample Repair Request',
                 'A fictional home repair request for practicing the customer and helper flow.',
                 'published', 75, 125, 'Practice City', 'AZ', '85001')
       RETURNING id`,
      [customer.userId],
    );
    await client.query(
      `INSERT INTO bids (job_id, helper_id, amount, message, eta_hours, status)
       VALUES ($1, $2, 95, 'Practice sample bid. No real payment is collected.', 3, 'pending')`,
      [jobRows[0].id, helper.userId],
    );
    await client.query('UPDATE jobs SET bid_count = 1 WHERE id = $1', [jobRows[0].id]);
  }

  if (customer) {
    // Use the normal append-only double-entry ledger path. This is a
    // synthetic $50 practice grant, posted only to this isolated database.
    await require('../services/oxsteedCreditService').adjustCustomerCreditInTransaction(client, {
      customerId: customer.userId,
      amountCents: 5000,
      currencyCode: 'USD',
      direction: 'credit',
      idempotencyKey: `practice-world-seed:${worldId}:credit-v${WORLD_SEED_VERSION}`,
      actorType: 'system',
      reason: 'Synthetic practice balance for the private practice world.',
      referenceType: 'practice_world_seed',
      referenceId: `${worldId}:v${WORLD_SEED_VERSION}`,
      metadata: { practiceWorldId: worldId, seedVersion: WORLD_SEED_VERSION, synthetic: true },
    });
  }

  const lender = byPersona.get('lender');
  if (lender) {
    await client.query(
      `INSERT INTO lender_profiles (user_id, status)
       VALUES ($1, 'pending_activation')`,
      [lender.userId],
    );
  }

  await client.query(
    `INSERT INTO practice_world_seed_versions (practice_world_id, seed_version)
     VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [worldId, WORLD_SEED_VERSION],
  );
  return { seeded: true, version: WORLD_SEED_VERSION };
}

module.exports = { WORLD_SEED_VERSION, grantCapability, seedPracticeWorld, resolvePracticePrimaryLocation };
