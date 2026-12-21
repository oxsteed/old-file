'use strict';
/** Verify products checkpoint (D-2405..D-2408): catalog honesty. */
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', '..', p), 'utf8');
const service = read('server/services/oxsteedVerifyService.js');
const routes = read('server/routes/oxsteedVerify.js');
const page = read('client/src/pages/OxsteedVerifyPage.jsx');
const admin = read('client/src/admin/pages/OxsteedVerifyAdmin.jsx');

describe('verify product catalog truth', () => {
  test('catalog is the single availability and pricing source', () => {
    expect(service).toContain('PRODUCT_CATALOG');
    expect(service).toContain('buildProductCatalog');
    expect(service).toContain("production: 'sandbox_only'");
    expect(service).toContain('sandboxSyntheticOnly: true');
    expect(service).toContain('searchableGallery: false');
    expect(routes).toContain("router.get('/products'");
  });
  test('document, liveness, assisted endpoints exist and fail closed in production', () => {
    for (const p of ['/tenant/document-check', '/tenant/liveness-face-match', '/tenant/assisted-enrollment']) {
      expect(routes).toContain(p);
    }
    expect(service).toContain('verify_product_unavailable');
    expect(service).toContain('if (!tenant.sandbox)');
    expect(service).toContain('tenantDocumentCheck');
    expect(service).toContain('tenantLivenessFaceMatch');
    expect(service).toContain('tenantAssistedEnrollment');
  });
  test('sandbox is stamped on tenant and event and priced zero', () => {
    const migration = read('server/migrations/20261221150000_verify_sandbox_products.sql');
    expect(migration).toContain('ALTER TABLE verify_tenants');
    expect(migration).toContain('ALTER TABLE verify_events');
    expect(migration).toContain('sandbox boolean NOT NULL DEFAULT false');
    expect(service).toContain('const sandbox = Boolean(tenant && tenant.sandbox)');
    expect(service).toContain('tenantId && !sandbox ? priceFor');
    expect(admin).toContain('adminSandboxTenant');
    expect(admin).toContain('adminKeyScopes');
    expect(admin).toContain('overview.products');
  });
  test('wallet pass is refused and hidden, printed card follows next-card truth', () => {
    expect(service).toContain('verify_wallet_pass_unavailable');
    expect(service).toContain('walletPassAvailable: false');
    expect(service).not.toContain('pending_operator_pass_certificates');
    expect(page).not.toContain('wallet_apple');
    expect(page).toContain('printedCardNextFree');
    expect(page).toContain('printedReissueUnavailable');
    expect(service).toContain('printedCardsIssued');
    expect(service).toContain('availableCredentialKinds');
  });
  test('new strings exist in all five locales', () => {
    for (const loc of ['en', 'es', 'fr', 'ht', 'ar']) {
      const json = JSON.parse(read(`client/src/locales/${loc}.json`));
      for (const key of ['printedReissueFree', 'printedReissueUnavailable',
        'adminSandboxTenant', 'adminSandbox', 'adminKeyScopes', 'adminProducts',
        'adminProductProduction', 'adminProductSandboxOnly']) {
        expect(json.oxsteedVerify[key]).toBeTruthy();
      }
    }
  });
});
