// Tenant identity contract gate (agreed 2026-12-19): tenant workspaces
// lead with tenant logo or tenant initial and tenant name, workspace
// label second, small Powered by OxSteed footer or rail bottom only,
// no consumer navbar/footer on operator routes, never the OxSteed logo
// in the tenant identity slot and never an "OxSteed operator" label for
// an independent tenant. Legitimate OxSteed-staff branding (admin,
// logistics operator, support agent, Verify admin) and franchise
// operator wording are not findings and are not scanned here.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const clientRoot = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = join(clientRoot, '..');
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

// Operator/display surfaces migrated to the shared contract.
const OPERATOR_SURFACES = [
  'client/src/pages/food/RestaurantOperatorShell.jsx',
  'client/src/pages/food/RestaurantRunnerPage.jsx',
  'client/src/pages/food/RestaurantInventoryPage.jsx',
  'client/src/pages/food/RestaurantPOSPage.jsx',
  'client/src/pages/food/FoodKitchenPage.jsx',
  'client/src/pages/food/FoodKioskPage.jsx',
  'client/src/pages/food/FoodQueueBoardPage.jsx',
  'client/src/pages/food/FoodOrderConfirmation.jsx',
];

// Surfaces that wrap in PageShell: consumer chrome must stay off.
const NO_CONSUMER_CHROME = [
  'client/src/pages/food/RestaurantRunnerPage.jsx',
  'client/src/pages/food/RestaurantInventoryPage.jsx',
  'client/src/pages/food/RestaurantPOSPage.jsx',
  'client/src/pages/BusinessHubPage.jsx',
  'client/src/pages/FranchiseTerritoryOpsPage.jsx',
];

// Remainder surfaces (2026-12-21): business hub, owner/role dashboards,
// franchise dashboards, employee portal. Portfolio dashboards lead with
// the workspace label and carry tenant identity per business card; the
// single-tenant surfaces lead with the tenant. None may regain the
// consumer Navbar/Footer or a generic page heading.
const REMAINDER_SURFACES = [
  'client/src/pages/BusinessHubPage.jsx',
  'client/src/pages/BusinessOwnerDashboard.jsx',
  'client/src/pages/BusinessRoleDashboardBase.jsx',
  'client/src/pages/FranchiseApplicantDashboard.jsx',
  'client/src/pages/FranchiseTerritoryOpsPage.jsx',
  'client/src/pages/FranchiseMyLocations.jsx',
  'client/src/pages/food/RestaurantEmployeePortalPage.jsx',
];

test('no tenant-facing OxSteed operator label in any locale', () => {
  for (const loc of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(read(`client/src/locales/${loc}.json`));
    assert.equal(
      catalog.food?.merchantHome?.shell?.brand,
      undefined,
      `${loc} regained the merchant shell brand label`,
    );
    const tenant = catalog.tenantIdentity || {};
    for (const key of ['poweredBy', 'restaurantOperations', 'kitchen', 'businessHub', 'franchise', 'franchiseTerritory', 'exitHome']) {
      assert.ok(tenant[key], `${loc} missing tenantIdentity.${key}`);
      assert.doesNotMatch(tenant[key], /—/, `${loc} tenantIdentity.${key} has an em dash`);
    }
    assert.match(tenant.poweredBy, /OxSteed/, `${loc} poweredBy must name OxSteed`);
  }
  const en = read('client/src/locales/en.json');
  assert.doesNotMatch(en, /"OxSteed operator"/);
});

test('FoodBrand operator default is deleted and stays deleted', () => {
  const shared = read('client/src/pages/food/foodShared.jsx');
  assert.doesNotMatch(shared, /export function Food(Brand|Logo)/);
  const walk = (dir) => readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
  const offenders = walk(join(clientRoot, 'src'))
    .filter((f) => /\.(jsx|tsx|js|ts)$/.test(f))
    .filter((f) => /\bFoodBrand\b/.test(readFileSync(f, 'utf8'))
      && !f.endsWith('foodShared.jsx'));
  assert.deepEqual(offenders, [], `FoodBrand returned: ${offenders.join(', ')}`);
});

test('shared component: tenant mark, name heading, workspace second', () => {
  const component = read('client/src/components/TenantIdentity.jsx');
  // OxSteedIcon appears only in the import and PoweredByOxSteed, never
  // as the tenant mark fallback.
  assert.equal((component.match(/OxSteedIcon/g) || []).length, 3);
  assert.match(component, /ti-mark--initial/);
  assert.match(component, /tenantInitial/);
  assert.match(component, /tenantIdentity\.poweredBy/);
  const css = read('client/src/components/TenantIdentity.css');
  assert.match(css, /\.ti-powered-by/);
  // Logical properties / inherited color keep RTL and dark surfaces right.
  assert.doesNotMatch(css, /margin-left|margin-right|padding-left|padding-right/);
});

test('operator surfaces use the contract and hide consumer chrome', () => {
  for (const surface of OPERATOR_SURFACES) {
    const src = read(surface);
    assert.match(src, /TenantIdentity/, `${surface} lost TenantIdentity`);
    assert.match(src, /PoweredByOxSteed/, `${surface} lost PoweredByOxSteed`);
    assert.doesNotMatch(src, /merchantHome\.shell\.brand/, surface);
    assert.doesNotMatch(src, /nav\.localFoodDirectory/, surface);
  }
  for (const surface of NO_CONSUMER_CHROME) {
    const src = read(surface);
    const shells = src.match(/<PageShell[^>]*>/g) || [];
    assert.ok(shells.length > 0, `${surface} lost PageShell`);
    for (const shell of shells) {
      assert.match(shell, /hideNav/, `${surface} consumer nav returned: ${shell}`);
      assert.match(shell, /hideFooter/, `${surface} consumer footer returned: ${shell}`);
    }
  }
  // Merchant dashboard shell: workspace label + rail-bottom powered-by.
  const shell = read('client/src/pages/food/RestaurantOperatorShell.jsx');
  assert.match(shell, /tenantIdentity\.restaurantOperations/);
  assert.doesNotMatch(shell, /OxSteedIcon/);
});

test('server sends tenant identity to KDS, runner, inventory, tracking', () => {
  const appFlow = read('server/controllers/restaurantAppFlowController.js');
  assert.match(appFlow, /restaurant: \{\s+id: restaurantId,\s+display_name: restaurant\?\.display_name/);
  const runner = read('server/controllers/restaurantRunnerController.js');
  assert.equal(
    (runner.match(/display_name AS name, logo_url/g) || []).length,
    2,
    'runner dashboard/context must both send logo_url',
  );
  const inventory = read('server/controllers/restaurantInventoryOperationsController.js');
  assert.match(inventory, /logo_url: restaurant\.logo_url \|\| null/);
  const food = read('server/controllers/foodController.js');
  assert.match(food, /restaurant_logo_url: order\.restaurant_logo_url \|\| null/);
});

test('remainder surfaces use the contract and hide consumer chrome', () => {
  for (const surface of REMAINDER_SURFACES) {
    const src = read(surface);
    assert.match(src, /TenantIdentity/, `${surface} lost TenantIdentity`);
    assert.match(src, /PoweredByOxSteed/, `${surface} lost PoweredByOxSteed`);
    assert.doesNotMatch(src, /components\/Navbar/, `${surface} consumer nav returned`);
    assert.doesNotMatch(src, /components\/Footer/, `${surface} consumer footer returned`);
    assert.doesNotMatch(src, /<h1/, `${surface} generic h1 returned; TenantIdentity owns the heading`);
  }
  // Single-tenant surfaces lead with the tenant name and logo.
  const hub = read('client/src/pages/BusinessHubPage.jsx');
  assert.match(hub, /name=\{currentBiz\?\.business_name\}/);
  assert.match(hub, /logoUrl=\{currentBiz\?\.logo_url\}/);
  assert.match(hub, /tenantIdentity\.businessHub/);
  assert.match(hub, /tenantIdentity\.exitHome/);
  assert.match(hub, /LanguageSelector/);
  assert.match(hub, /ThemeToggle/);
  assert.doesNotMatch(hub, /businessHub\.(restaurant|service)Header'/);
  const portal = read('client/src/pages/food/RestaurantEmployeePortalPage.jsx');
  assert.match(portal, /name=\{restaurant\.display_name\}/);
  assert.match(portal, /logoUrl=\{restaurant\.logo_url\}/);
  assert.doesNotMatch(portal, /ep-logo|employeePortal\.poweredBy/);
  const franchise = read('client/src/pages/FranchiseApplicantDashboard.jsx');
  assert.match(franchise, /name=\{primary\.desired_brand_name \|\| primary\.current_company_name\}/);
  assert.match(franchise, /tenantIdentity\.franchise/);
  const territory = read('client/src/pages/FranchiseTerritoryOpsPage.jsx');
  assert.match(territory, /name=\{loading \? null : app\.brand_name\}/);
  assert.match(territory, /tenantIdentity\.franchiseTerritory/);
  assert.doesNotMatch(territory, /franchiseTerritoryPage\.header\.title/);
  // Portfolio dashboards: tenant identity per business card.
  const owner = read('client/src/pages/BusinessOwnerDashboard.jsx');
  assert.match(owner, /name=\{biz\.business_name\} logoUrl=\{biz\.logo_url\}/);
  const role = read('client/src/pages/BusinessRoleDashboardBase.jsx');
  assert.match(role, /name=\{business\.business_name\}/);
  assert.match(role, /logoUrl=\{business\.logo_url\}/);
  const locations = read('client/src/pages/FranchiseMyLocations.jsx');
  assert.match(locations, /name=\{location\.name\}/);
  // Deleted generic-heading and duplicate powered-by keys stay deleted.
  for (const loc of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(read(`client/src/locales/${loc}.json`));
    assert.equal(catalog.businessHub?.restaurantHeader, undefined, `${loc} regained restaurantHeader`);
    assert.equal(catalog.businessHub?.serviceHeader, undefined, `${loc} regained serviceHeader`);
    assert.equal(catalog.food?.employeePortal?.poweredBy, undefined, `${loc} regained employeePortal.poweredBy`);
    assert.equal(catalog.franchiseTerritoryPage?.header?.title, undefined, `${loc} regained territory header title`);
  }
  const portalCss = read('client/src/pages/food/RestaurantEmployeePortalPage.css');
  assert.doesNotMatch(portalCss, /\.ep-logo|\.ep-header-text/);
});

test('server sends tenant logo to owner and role dashboards', () => {
  const team = read('server/controllers/businessTeamController.js');
  assert.equal(
    (team.match(/b\.logo_url/g) || []).length >= 2,
    true,
    'getMyBusinesses owned and membership queries must both select logo_url',
  );
  assert.equal(
    (team.match(/logo_url: r\.logo_url \|\| null/g) || []).length,
    2,
    'getMyBusinesses owned and member items must both send logo_url',
  );
});
