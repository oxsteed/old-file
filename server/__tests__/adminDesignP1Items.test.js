'use strict';

/**
 * Uploads audit — admin-design P1 (AD-P1-3 … AD-P1-8).
 *
 * Static regression pins: behavior is exercised in the named *.db.test.js
 * suites when STATEMENT_TEST_DATABASE_URL points at the disposable synthetic
 * DB (credit_statement_test on loopback). This file fails fast in CI without
 * Postgres and documents the mapping for reviewers.
 */

const fs = require('fs');
const path = require('path');

const repoRoot = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

describe('AD-P1-3: permission catalog matches routes', () => {
  test('PERMISSION_SCOPES lists manage_orders, investigate_conversations, and create_users', () => {
    const src = read('server/controllers/adminPermissionController.js');
    expect(src).toMatch(/manage_orders:/);
    expect(src).toMatch(/investigate_conversations:/);
    expect(src).toMatch(/create_users:/);
  });

  test('POST /super/users honors create_users (not super-only)', () => {
    const routes = read('server/routes/admin.js');
    expect(routes).toMatch(
      /router\.post\('\/super\/users'[^;]*requirePermission\('create_users'\)/,
    );
  });

  test('food-order and conversation investigation routes enforce the matching grants', () => {
    const foodOrders = read('server/routes/adminFoodOrders.js');
    const admin = read('server/routes/admin.js');
    expect(foodOrders).toMatch(/requirePermission\('manage_orders'\)/);
    expect(admin).toMatch(/requirePermission\('investigate_conversations'\)/);
  });
});

describe('AD-P1-4: control-plane on grants with maker-checker', () => {
  test('platform settings mutations propose change requests (no immediate apply)', () => {
    const ctrl = read('server/controllers/superAdminController.js');
    expect(ctrl).toMatch(/code: 'change_proposed'/);
    expect(ctrl).not.toMatch(/UPDATE platform_settings SET value = \$1 WHERE key = \$2/);
  });

  test('settings-changes router separates manage_settings from approve_settings', () => {
    const routes = read('server/routes/settingsChanges.js');
    expect(routes).toMatch(/requirePermission\('manage_settings'\)/);
    expect(routes).toMatch(/requirePermission\('approve_settings'\)/);
    expect(routes).toMatch(/rejectImpersonated,\s*requirePermission\('approve_settings'\)/);
  });

  test('direct /admin/settings routes use manage_settings, not requireSuperAdmin', () => {
    const routes = read('server/routes/admin.js');
    expect(routes).toMatch(
      /router\.put\('\/settings\/:key'[^;]*requirePermission\('manage_settings'\)/,
    );
    expect(routes).not.toMatch(/router\.put\('\/settings\/:key'[^;]*requireSuperAdmin/);
  });

  test('OxSteed Credit admin surfaces use finance grants (sample pins)', () => {
    const admin = read('server/routes/admin.js');
    expect(admin).toMatch(/\/super\/oxsteed-credit\/overview'[^;]*view_financials/);
    expect(admin).toMatch(/\/super\/oxsteed-credit\/rail'[^;]*manage_financials/);
    expect(admin).toMatch(/\/super\/oxsteed-credit\/rail\/freeze', requireSuperAdmin/);
  });
});

describe('AD-P1-5: admin session hardening', () => {
  test('admin session policy defines shorter refresh and idle timeout', () => {
    const policy = read('server/utils/adminSessionPolicy.js');
    expect(policy).toMatch(/adminRefreshExpiresIn/);
    expect(policy).toMatch(/adminIdleTimeoutMinutes/);
    expect(policy).toMatch(/'12h'/);
  });

  test('refresh refuses idle admins with idle_timeout', () => {
    const auth = read('server/controllers/authController.js');
    expect(auth).toMatch(/idle_timeout/);
  });

  test('client surfaces idle sign-out on the login page (five locales)', () => {
    for (const loc of ['en', 'es', 'fr', 'ht', 'ar']) {
      const json = read(`client/src/locales/${loc}.json`);
      expect(json).toMatch(/"idleSignout"/);
    }
  });

  test('staff account status and role changes require fresh step-up', () => {
    const routes = read('server/routes/admin.js');
    expect(routes).toMatch(/requireFreshAuth\('admin_account_change'\)/);
    expect(routes).toMatch(/requireStaffChangeStepUp/);
  });
});

describe('AD-P1-6: impersonation scope and audit', () => {
  test('impersonation start route requires step-up and body purpose validation', () => {
    const routes = read('server/routes/admin.js');
    expect(routes).toMatch(
      /router\.post\('\/users\/:userId\/impersonate'[^;]*requireImpersonationStepUp/,
    );
    const ctrl = read('server/controllers/superAdminController.js');
    expect(ctrl).toMatch(/impersonation_purpose_required/);
    expect(ctrl).toMatch(/ticket/);
  });

  test('exchange revalidates the target before minting a victim token', () => {
    const ctrl = read('server/controllers/superAdminController.js');
    expect(ctrl).toMatch(/exchangeImpersonationCode/);
    expect(ctrl).toMatch(/is_active/);
    expect(ctrl).toMatch(/user_impersonation_ended/);
  });
});

describe('AD-P1-7: mask PII on user detail; investigation grant for full identifiers', () => {
  test('getUserDetail masks contact fields and exposes piiMasked', () => {
    const ctrl = read('server/controllers/superAdminController.js');
    expect(ctrl).toMatch(/function maskUserDetailPII/);
    expect(ctrl).toMatch(/piiMasked/);
    expect(ctrl).toMatch(/user_detail_pii_revealed/);
  });

  test('UserDetail UI explains masked identifiers', () => {
    const page = read('client/src/admin/pages/super/UserDetail.jsx');
    expect(page).toMatch(/piiMasked/);
    expect(page).toMatch(/adminUserDetail\.piiMaskedNotice/);
  });
});

describe('AD-P1-8: client GrantGuard aligned with server grants', () => {
  test('GrantGuard learns scopes from GET /admin/permission-grants/me', () => {
    const guard = read('client/src/admin/lib/GrantGuard.jsx');
    expect(guard).toMatch(/\/admin\/permission-grants\/me/);
    expect(guard).toMatch(/user\.role === 'super_admin'/);
    expect(guard).toMatch(/GRANT_CACHE_TTL_MS/);
  });

  test('manifest food and finance routes match server grant middleware', () => {
    const manifest = read('client/src/admin/adminRouteManifest.js');
    const adminRoutes = read('server/routes/admin.js');
    expect(manifest).toMatch(/foodOrders:.*grant: 'manage_orders'/);
    expect(manifest).toMatch(/payments:.*grant: 'view_financials'/);
    expect(adminRoutes).toMatch(/router\.get\('\/payments'[^;]*view_financials/);
  });

  test('listMyGrants backs the client guard (documented contract)', () => {
    const ctrl = read('server/controllers/adminPermissionController.js');
    expect(ctrl).toMatch(/exports\.listMyGrants/);
    expect(ctrl).toMatch(/GrantGuard/);
  });
});