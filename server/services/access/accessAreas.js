'use strict';
const {userContactRead:contactRead}=require('../../security/userContactRead');

/**
 * Person-facing Access page (/access).
 *
 * Every account starts as a customer. This service sorts the other areas of
 * OxSteed into three groups for one person:
 *   - invited: sectors this person holds a sector grant for (from an invite
 *     tied to their verified email or their account), shown first;
 *   - ready:   areas they can start using now, public ones and any area
 *     whose state is already ready (owned or granted);
 *   - apply:   areas that need their own details or a review first.
 *
 * State drives the section, not the catalog group (D-2009): an area the
 * person already holds renders under Ready even when its catalog group is
 * apply (Business owner and Restaurant owner for an owner). In-progress
 * states (draft, needs_info, in_review) keep their catalog group.
 *
 * Rules:
 *   - Off sectors are hidden. A sector whose features are all Off is hidden.
 *   - Invite-only sectors are hidden unless this person was invited.
 *   - Pro sectors the person cannot use yet go to "apply" with an upgrade
 *     action.
 *   - Status comes from the existing application systems (progressive
 *     access requests and grants, franchise applications, Credit
 *     participants, partner requests). Nothing here grants access by itself
 *     except claiming an invite addressed to this person's verified email.
 *   - Everything fails closed: an unreadable sector level hides the area,
 *     an unreadable status shows no status.
 */

const pool = require('../../db');
const logger = require('../../utils/logger');
const registry = require('./featureRegistry');
const { getSectorDefinition, stricterLevel } = require('./sectorCatalog');
const { DEAD_STATUSES: FRANCHISE_CLOSED } = require('../franchiseTerritoryLifecycle');

const APPLY = (capability) => `/settings/access?apply=${encodeURIComponent(capability)}`;

/**
 * The areas the Access page can show, in display order. `group` is where an
 * area lands for a person with no invite and no held access; a ready state
 * overrides it into the ready group (D-2009). Apply and open routes go
 * into the existing onboarding flows; nothing here is a new form.
 */
const AREAS = Object.freeze([
  { sector: 'helper', group: 'ready', capability: 'helper.offer_services', readyRoute: '/jobs' },
  { sector: 'product_marketplace', group: 'ready', feature: 'productMarketplace', openRoute: '/products' },
  { sector: 'media', group: 'ready', feature: 'oxsteedMedia', openRoute: '/media' },
  { sector: 'learn', group: 'ready', openRoute: '/learn' },
  { sector: 'careers', group: 'ready', openRoute: '/careers' },
  { sector: 'business_owner', group: 'apply', capability: 'business.own', readyRoute: '/business-hub' },
  { sector: 'restaurant_owner', group: 'apply', capability: 'restaurant.own', readyRoute: '/food/merchant' },
  { sector: 'local_delivery', group: 'apply', openRoute: '/delivery' },
  { sector: 'consultant', group: 'apply', feature: 'consulting', capability: 'consultant.accept_paying_clients', readyRoute: '/consulting/contractor-dashboard' },
  { sector: 'tool_rental', group: 'apply', feature: 'toolRentals', capability: 'tool_owner.list_equipment', readyRoute: '/profile/tool-rentals' },
  { sector: 'logistics', group: 'apply', capability: 'logistics.ship', readyRoute: '/logistics' },
  { sector: 'franchise', group: 'apply', feature: 'franchise', source: 'franchise', openRoute: '/franchise/apply', reviewRoute: '/franchise/status', readyRoute: '/franchise/territory' },
  { sector: 'oxsteed_credit', group: 'apply', feature: 'creditWallet', source: 'credit', openRoute: '/credit/apply', reviewRoute: '/credit/apply', readyRoute: '/credit/apply' },
  { sector: 'partner_affiliate', group: 'apply', feature: 'affiliateRewards', source: 'partner', openRoute: '/affiliate', reviewRoute: '/settings/access', readyRoute: '/affiliate' },
]);

// Invite-only areas that only ever appear in the invited group.
const INVITED_ONLY_ROUTES = Object.freeze({
  investor: '/investor/dashboard',
  vortex_network: '/vortex',
  restaurant_team: '/restaurants/pos',
});

const areaFor = (sectorKey) => AREAS.find((a) => a.sector === sectorKey) || null;

function usableRoute(area, sectorKey) {
  if (area) return area.readyRoute || area.openRoute || null;
  if (INVITED_ONLY_ROUTES[sectorKey]) return INVITED_ONLY_ROUTES[sectorKey];
  const def = getSectorDefinition(sectorKey);
  const route = (def?.clientRoutes || []).find((r) => !r.includes(':'));
  return route || null;
}

/**
 * The level an area is shown at: the stricter of its sector level and its
 * core feature level (when the area has one). Staff and unknown sectors are
 * Off. Anything unreadable fails closed to Off.
 */
function areaLevel(registrySnapshot, sectorKey, featureKey) {
  const def = getSectorDefinition(sectorKey);
  if (!def || def.staffOnly) return 'off';
  const level = registry.sectorLevelOf(sectorKey);
  if (level === 'off' || !featureKey) return level;
  try {
    return stricterLevel(level, registry.featureLevelFrom(registrySnapshot, featureKey));
  } catch {
    return 'off';
  }
}

async function safeRows(sql, params, label) {
  try {
    const { rows } = await pool.query(sql, params);
    return rows || [];
  } catch (err) {
    // Fail closed: an unreadable status source shows no status.
    logger.warn?.('accessAreas: status source failed', { source: label, error: err.message });
    return [];
  }
}

/**
 * Claim pending sector invites tied to this person: addressed to their
 * account, or to their email once that email is verified. The emailed OTP
 * already proved they own the address, so no code is needed. Grants exactly
 * what redeeming the code would grant.
 */
async function claimInvites(userId) {
  if (!userId) return [];
  const users = await safeRows(
    contactRead.encrypted?`SELECT id, ${contactRead.project(['email'])}, email_verified FROM users WHERE id = $1 AND deleted_at IS NULL`:'SELECT id, email, email_verified FROM users WHERE id = $1',
    [userId],
    'user',
  );
  const user = users[0];
  if (!user) return [];
  let email='';
  if(user.email_verified){try{email=String(contactRead.hydrate(user,['email']).email||'').trim().toLowerCase();}catch(err){logger.warn?.('accessAreas: contact unavailable',{userId,code:err.code});return [];}}
  const pending = await safeRows(
    `SELECT id FROM platform_sector_invites
      WHERE status = 'sent' AND expires_at > NOW()
        AND (user_id = $1 OR (user_id IS NULL AND $2 <> '' AND email IS NOT NULL AND LOWER(email) = $2))`,
    [userId, email],
    'invites',
  );
  if (!pending.length) return [];
  // Lazy require: sectorAccessService pulls in email and audit services.
  // eslint-disable-next-line global-require
  const sectors = require('./sectorAccessService');
  const claimed = [];
  for (const row of pending) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const result = await sectors.claimSectorInvite({ inviteId: row.id, userId, email });
      if (result?.sectors?.length) claimed.push(...result.sectors);
    } catch (err) {
      logger.warn?.('accessAreas: invite claim failed', { error: err.message });
    }
  }
  return [...new Set(claimed)];
}

async function loadStatuses(userId) {
  const [requests, grants, franchise, credit, partner, owned] = await Promise.all([
    safeRows(
      `SELECT DISTINCT ON (capability) id, capability, status
         FROM access_requests
        WHERE applicant_id = $1 AND status NOT IN ('withdrawn')
        ORDER BY capability, updated_at DESC NULLS LAST, id DESC`,
      [userId],
      'access_requests',
    ),
    safeRows(
      `SELECT DISTINCT capability FROM access_grants WHERE user_id = $1 AND status = 'active'`,
      [userId],
      'access_grants',
    ),
    safeRows(
      `SELECT status FROM franchise_applications
        WHERE applicant_user_id = $1 OR owner_user_id = $1
        ORDER BY updated_at DESC NULLS LAST LIMIT 20`,
      [userId],
      'franchise_applications',
    ),
    safeRows(
      `SELECT status FROM credit_participants
        WHERE user_id = $1 OR business_id IN (SELECT id FROM businesses WHERE user_id = $1)`,
      [userId],
      'credit_participants',
    ),
    safeRows(
      `SELECT status FROM signup_provisioning_requests
        WHERE user_id = $1 AND kind = 'partner_application'
        ORDER BY created_at DESC LIMIT 1`,
      [userId],
      'signup_provisioning_requests',
    ),
    // D-1933: canonical business ownership is authority for business.own
    // and restaurant.own (resolver.evaluate, subject type 'business'), but
    // the projection carries ownership under organizations, never under
    // personal capabilities. The Access page only read grant rows, so an
    // owner of a business was told to apply for access they already hold.
    // Ownership here mirrors loadFacts: the business creator, or an active
    // member with the owner role. A restaurant is an owned business with a
    // food_restaurants row.
    safeRows(
      `SELECT b.id, b.business_name,
              EXISTS (SELECT 1 FROM food_restaurants fr WHERE fr.business_id = b.id) AS has_restaurant
         FROM businesses b
         LEFT JOIN business_members bm
                ON bm.business_id = b.id AND bm.member_id = $1 AND bm.status = 'active'
               AND (bm.access_valid_until IS NULL OR bm.access_valid_until > NOW())
        WHERE b.deleted_at IS NULL
          AND (b.user_id = $1 OR (bm.id IS NOT NULL AND bm.role = 'owner'))`,
      [userId],
      'owned_businesses',
    ),
  ]);
  return {
    requests: new Map(requests.map((r) => [r.capability, r])),
    grants: new Set(grants.map((g) => g.capability)),
    franchise: franchise.map((r) => r.status),
    credit: credit.map((r) => r.status),
    partner: partner[0]?.status || null,
    ownedBusiness: owned.length > 0,
    ownedRestaurant: owned.some((b) => b.has_restaurant),
    // One Open row per owned business on the Ready card. Restaurant owner
    // lists only the owned businesses that actually have a restaurant.
    ownedBusinesses: owned.map((b) => ({ id: b.id, name: b.business_name || null, hasRestaurant: Boolean(b.has_restaurant) })),
  };
}

const IN_REVIEW_REQUEST = new Set(['submitted', 'in_review']);
const CONTINUE_REQUEST = new Set(['draft', 'needs_information']);
const FRANCHISE_READY = new Set(['approved', 'launched']);

/** Status and next step for one area from the existing application states. */
function areaStatus(area, statuses) {
  if (!statuses) return { status: 'none' };
  if (area.capability) {
    if (statuses.grants.has(area.capability)) return { status: 'ready', href: area.readyRoute };
    // D-1933: canonical ownership is authority for these capabilities, the
    // same rule the gate applies per business. A grant row is not the only
    // way to hold them.
    if (area.capability === 'business.own' && statuses.ownedBusiness) return { status: 'ready', href: area.readyRoute };
    if (area.capability === 'restaurant.own' && statuses.ownedRestaurant) return { status: 'ready', href: area.readyRoute };
    const request = statuses.requests.get(area.capability);
    if (request && IN_REVIEW_REQUEST.has(request.status)) {
      return { status: 'in_review', href: `/settings/access?request=${encodeURIComponent(request.id)}` };
    }
    if (request && CONTINUE_REQUEST.has(request.status)) {
      return {
        status: request.status === 'needs_information' ? 'needs_info' : 'draft',
        href: `/settings/access?request=${encodeURIComponent(request.id)}`,
      };
    }
    return { status: 'none' };
  }
  if (area.source === 'franchise') {
    if (statuses.franchise.some((s) => FRANCHISE_READY.has(s))) return { status: 'ready', href: area.readyRoute };
    if (statuses.franchise.some((s) => !FRANCHISE_CLOSED.has(s))) return { status: 'in_review', href: area.reviewRoute };
    return { status: 'none' };
  }
  if (area.source === 'credit') {
    if (statuses.credit.includes('active')) return { status: 'ready', href: area.readyRoute };
    if (statuses.credit.includes('pending')) return { status: 'in_review', href: area.reviewRoute };
    return { status: 'none' };
  }
  if (area.source === 'partner') {
    if (statuses.partner === 'approved') return { status: 'ready', href: area.readyRoute };
    if (statuses.partner === 'pending') return { status: 'in_review', href: area.reviewRoute };
    return { status: 'none' };
  }
  return { status: 'none' };
}

function startHref(area) {
  if (area.capability) return APPLY(area.capability);
  return area.openRoute;
}

/**
 * Build the Access page groups for one person (or a guest).
 * Returns { signedIn, invited, ready, apply, claimed }.
 */
async function listAccessAreas(user) {
  const signedIn = Boolean(user?.id);
  const snapshot = await registry.getRegistry();
  const claimed = signedIn ? await claimInvites(user.id) : [];
  if (claimed.length) registry.invalidateUser(user.id);

  let sectorGrants = new Set();
  let pro = false;
  if (signedIn) {
    // userContext already fails closed (no grants, not pro) when it cannot
    // read the account.
    const ctx = await registry.userContext(user.id);
    sectorGrants = ctx?.sectorGrants || new Set();
    pro = Boolean(ctx?.pro);
  }
  const statuses = signedIn ? await loadStatuses(user.id) : null;

  const invited = [];
  const ready = [];
  const apply = [];

  // Invited first: every on, non-staff sector this person holds a grant for.
  for (const sectorKey of sectorGrants) {
    const area = areaFor(sectorKey);
    // An invite opens the sector, never a core feature that is itself Off.
    if (areaLevel(snapshot, sectorKey, area?.feature) === 'off') continue;
    const href = usableRoute(area, sectorKey);
    if (!href) continue;
    invited.push({
      sector: sectorKey,
      group: 'invited',
      status: 'ready',
      action: 'open',
      href,
      welcome: `/access/welcome/${sectorKey}`,
      justClaimed: claimed.includes(sectorKey),
    });
  }

  for (const area of AREAS) {
    if (sectorGrants.has(area.sector)) continue;
    const level = areaLevel(snapshot, area.sector, area.feature);
    if (level === 'off') continue;
    if (level === 'invite_only') {
      // Hidden without an invite, except for people already in that
      // program (an open application or live access), who keep seeing it.
      const existing = areaStatus(area, statuses);
      if (existing.status === 'none') continue;
    }
    const signIn = `/login?next=${encodeURIComponent('/access')}`;
    if (level === 'pro' && !pro && areaStatus(area, statuses).status === 'none') {
      apply.push({ sector: area.sector, group: 'apply', status: 'none', action: signedIn ? 'upgrade' : 'sign_in', href: signedIn ? '/upgrade' : signIn });
      continue;
    }
    const { status, href } = areaStatus(area, statuses);
    let action;
    let target;
    if (!signedIn) {
      action = 'sign_in';
      target = signIn;
    } else if (status === 'ready') {
      action = 'open';
      target = href || area.readyRoute || area.openRoute;
    } else if (status === 'in_review') {
      action = 'view';
      target = href;
    } else if (status === 'draft' || status === 'needs_info') {
      action = 'continue';
      target = href;
    } else {
      action = area.group === 'ready' ? 'open' : 'apply';
      target = startHref(area);
    }
    // D-2009: a held area (status ready) belongs in Ready to use whatever
    // its catalog group says; every other state keeps the catalog group.
    const group = status === 'ready' ? 'ready' : area.group;
    const entry = { sector: area.sector, group, status, action, href: target };
    if (status === 'ready' && area.capability === 'business.own' && statuses?.ownedBusinesses?.length) {
      entry.businesses = statuses.ownedBusinesses.map(({ id, name }) => ({ id, name }));
    }
    if (status === 'ready' && area.capability === 'restaurant.own' && statuses?.ownedBusinesses?.length) {
      const restaurants = statuses.ownedBusinesses.filter((b) => b.hasRestaurant);
      if (restaurants.length) entry.businesses = restaurants.map(({ id, name }) => ({ id, name }));
    }
    (group === 'ready' ? ready : apply).push(entry);
  }

  return { signedIn, invited, ready, apply, claimed };
}

module.exports = { AREAS, listAccessAreas, claimInvites, _internals: { areaStatus, areaLevel, usableRoute } };
