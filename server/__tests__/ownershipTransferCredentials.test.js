'use strict';

// D-1436/D-1437 (BO-B2): an ownership transfer must leave the former owner
// with nothing live: business API keys revoked, integration tokens cleared,
// webhook secrets rotated (plaintext revealed once, only to the new owner
// accepting the transfer). An admin approving the transfer gets counts only.
const { mockQuery, resetMocks } = require('./setup');
const { routeQueries } = require('./helpers/sqlRouter');
const { respondTransfer, adminDecide } = require('../services/businessOwner/continuityService');

const BUSINESS_ID = '22222222-2222-4222-8222-222222222222';
const FROM_ID = '33333333-3333-4333-8333-333333333333';
const TO_ID = '44444444-4444-4444-8444-444444444444';
const ADMIN_ID = '55555555-5555-4555-8555-555555555555';

const TRANSFER = {
  id: 9, business_id: BUSINESS_ID, from_user_id: FROM_ID, to_user_id: TO_ID,
  status: 'pending', expires_at: new Date(Date.now() + 86400000).toISOString(),
};

function setupRoutes(transferOverrides = {}) {
  const transfer = { ...TRANSFER, ...transferOverrides };
  routeQueries(mockQuery, [
    [/SELECT \* FROM business_ownership_transfers WHERE id=\$1 AND business_id/, { rows: [transfer] }],
    [/SELECT \* FROM business_ownership_transfers WHERE id=\$1 FOR UPDATE/, { rows: [transfer] }],
    [/SELECT stripe_account_id FROM businesses/, { rows: [{ stripe_account_id: null }] }],
    [/SELECT id, user_id FROM businesses WHERE id/, { rows: [{ id: BUSINESS_ID, user_id: FROM_ID }] }],
    [/FROM business_members\s+WHERE business_id/, { rows: [{ id: 7, role: 'manager', access_valid: true, membership_valid: true }] }],
    [/SELECT email FROM users WHERE id/, { rows: [{ email: 'former@example.com' }] }],
    [/UPDATE service_account_credentials/, { rows: [{ id: 'k1', key_hash: 'h1', key_last4: 'abcd' }] }],
    [/config_json = config_json/, { rows: [{ id: 11, config_json: {} }] }],
    [/SELECT version_number, config_json FROM business_integration_config_versions/, { rows: [] }],
    [/SET auth_token = NULL/, { rows: [{ id: 21, integration_type: 'slack' }] }],
    [/SELECT id, webhook_url FROM business_webhooks/, { rows: [{ id: 31, webhook_url: 'https://example.com/hook' }] }],
    [/UPDATE business_webhooks/, { rows: [{ secret_last4: 'wxyz' }] }],
    // Ownership graph: every entity already has a minted public ID, the
    // former owner's owns link closes, and the successor's is inserted.
    [/SELECT public_id FROM entity_ids/, (sql, params) => ({ rows: [{ public_id: `OX-X-${params[0]}-${params[1]}` }] })],
    [/UPDATE entity_links SET valid_to/, { rows: [{ id: 41 }] }],
    [/INSERT INTO entity_links/, (sql, params) => ({ rows: [{ id: 42, subject_id: params[0], object_id: params[1], relation: params[2] }] })],
    [/UPDATE business_ownership_transfers SET status='declined'/, { rows: [{ ...transfer, status: 'declined' }] }],
    [/UPDATE business_ownership_transfers SET status='completed'/, { rows: [{ ...transfer, status: 'completed' }] }],
  ]);
}

function sqlSeen(pattern) {
  return mockQuery.mock.calls.some(([sql]) => pattern.test(sql));
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

describe('ownership transfer credential rotation (D-1436/D-1437, BO-B2)', () => {
  test('accepting the transfer revokes keys, disconnects integrations, rotates webhooks, and reveals the new secret once to the new owner', async () => {
    setupRoutes();
    const result = await respondTransfer(BUSINESS_ID, TO_ID, 9, true);
    expect(result.status).toBe('completed');
    expect(result.credentials_rotated).toEqual({ integrations: 1, webhooks: 1, api_keys: 1 });
    expect(sqlSeen(/UPDATE service_account_credentials/)).toBe(true);
    expect(sqlSeen(/revoke_reason = 'ownership_transfer'/)).toBe(true);
    expect(sqlSeen(/config_json = config_json/)).toBe(true);
    expect(sqlSeen(/SET auth_token = NULL/)).toBe(true);
    expect(sqlSeen(/revoked_on_ownership_transfer/)).toBe(true);
    expect(sqlSeen(/UPDATE business_webhooks/)).toBe(true);
    // D-2111 (G19R3-B1): owner-keyed rows move with the business, so the
    // former owner keeps neither the restaurant owner listing nor the
    // set-once production ownership record.
    const restaurantUpdate = mockQuery.mock.calls.find(([sql]) => /UPDATE food_restaurants SET owner_user_id/.test(sql));
    expect(restaurantUpdate[1]).toEqual([BUSINESS_ID, TO_ID]);
    const productionOwnerUpdate = mockQuery.mock.calls.find(([sql]) => /production_owner_id=\$2, production_owner_role='owner'/.test(sql));
    expect(productionOwnerUpdate[1]).toEqual([BUSINESS_ID, TO_ID, FROM_ID]);
    // Residuals: the brand owner flips only for former-owned brands
    // whose restaurants all belong to this business, and the
    // entity_links owns graph moves from former owner to successor.
    const brandUpdate = mockQuery.mock.calls.find(([sql]) => /UPDATE restaurant_brands/.test(sql));
    expect(brandUpdate[1]).toEqual([BUSINESS_ID, TO_ID, FROM_ID]);
    expect(brandUpdate[0]).toContain('business_id IS DISTINCT FROM $1');
    expect(result.owner_rows_reassigned).toEqual({
      food_restaurants: 0,
      production_owners: 0,
      restaurant_brands: 0,
      entity_links_closed: 1,
      entity_links_granted: 1,
    });
    expect(result.rotated_webhook_secrets).toHaveLength(1);
    expect(result.rotated_webhook_secrets[0]).toEqual(expect.objectContaining({
      webhook_id: '31', webhook_url: 'https://example.com/hook',
    }));
    expect(result.rotated_webhook_secrets[0].webhook_secret).toMatch(/^whsec_/);
    // The minted secret is stored encrypted, never in plaintext.
    const webhookUpdate = mockQuery.mock.calls.find(([sql]) => /UPDATE business_webhooks/.test(sql));
    expect(webhookUpdate[1][1]).not.toContain('whsec_');
  });

  test('an admin approval rotates the same credentials but reveals no plaintext secret', async () => {
    setupRoutes({ status: 'awaiting_admin' });
    const result = await adminDecide(ADMIN_ID, 9, { decision: 'approve' });
    expect(result.status).toBe('completed');
    expect(result.credentials_rotated).toEqual({ integrations: 1, webhooks: 1, api_keys: 1 });
    expect(result.rotated_webhook_secrets).toBeUndefined();
    expect(sqlSeen(/UPDATE service_account_credentials/)).toBe(true);
    expect(sqlSeen(/UPDATE business_webhooks/)).toBe(true);
  });

  test('declining the transfer rotates nothing', async () => {
    setupRoutes();
    const result = await respondTransfer(BUSINESS_ID, TO_ID, 9, false);
    expect(result.status).toBe('declined');
    expect(sqlSeen(/service_account_credentials/)).toBe(false);
    expect(sqlSeen(/business_webhooks/)).toBe(false);
    expect(sqlSeen(/UPDATE food_restaurants SET owner_user_id/)).toBe(false);
    expect(sqlSeen(/production_owner_role='owner'/)).toBe(false);
    expect(sqlSeen(/UPDATE restaurant_brands/)).toBe(false);
    expect(sqlSeen(/entity_links/)).toBe(false);
  });
});
