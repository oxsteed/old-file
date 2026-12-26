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
    // D-2513 supersedes the hardcoded sandbox_only catalog:
    // availability is capability truth per product leg.
    expect(service).toContain("leg: 'provider'");
    expect(service).toContain('productProductionAvailable');
    expect(service).toContain('sandboxSyntheticOnly: true');
    expect(service).toContain('searchableGallery: false');
    expect(routes).toContain("router.get('/products'");
  });
  test('document, liveness, assisted endpoints exist and fail closed unconfigured', () => {
    for (const p of ['/tenant/document-check', '/tenant/liveness-face-match', '/tenant/assisted-enrollment']) {
      expect(routes).toContain(p);
    }
    expect(service).toContain('verify_product_unavailable');
    expect(service).toContain('if (tenant.sandbox) return tenantSyntheticProduct(args)');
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
    expect(service).toContain('tenantId && !sandbox');
    expect(service).toContain('priceMinorOverride');
    expect(admin).toContain('adminSandboxTenant');
    expect(admin).toContain('adminKeyScopes');
    expect(admin).toContain('overview.products');
  });
  test('wallet pass is capability-gated, printed card follows next-card truth', () => {
    // D-2515 supersedes the blanket wallet refusal: real signed
    // passes when operator signing is configured, refused and
    // unseen otherwise.
    expect(service).toContain('verify_wallet_pass_unavailable');
    expect(service).toContain('walletAppleAvailable');
    expect(service).not.toContain('pending_operator_pass_certificates');
    expect(page).toContain('capabilities.walletAppleAvailable');
    expect(page).toContain('printedCardNextFree');
    // Paid reissues now display exact server currency/amount, not a hardcoded station price.
    expect(page).toContain('capabilities.printedCardNextPriceMinor');
    expect(page).toContain('capabilities.printedCardCurrency');
    expect(page).toContain('moneyMinor(priceMinor,printCurrency,i18n.language)');
    expect(page).toContain('printPaid&&!printStationId.trim()');
    expect(page).toContain('!printPriceKnown');
    expect(page).toContain("stationId: kind === 'printed_card' && printStationId");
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
