'use strict';
/** Verify products build (D-2513..D-2518): capability truth gate. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', '..', p), 'utf8');
const service = read('server/services/oxsteedVerifyService.js');
const routes = read('server/routes/oxsteedVerify.js');
const page = read('client/src/pages/OxsteedVerifyPage.jsx');
const productsPage = read('client/src/pages/VerifyProductsPage.jsx');
const admin = read('client/src/admin/pages/OxsteedVerifyAdmin.jsx');
const migration = read('server/migrations/20261222204500_verify_products.sql');
const webhook = read('server/controllers/webhookController.js');

const WALLET_ENV = [
  'APPLE_WALLET_PASS_TYPE_ID', 'APPLE_WALLET_TEAM_ID', 'APPLE_WALLET_CERT_PEM',
  'APPLE_WALLET_KEY_PEM', 'APPLE_WALLET_WWDR_PEM', 'GOOGLE_WALLET_ISSUER_ID',
  'GOOGLE_WALLET_CLASS_ID', 'GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL',
  'GOOGLE_WALLET_PRIVATE_KEY_PEM',
];
const PROVIDER_ENV = [
  'DIDIT_API_KEY', 'DIDIT_WEBHOOK_SECRET',
  'DIDIT_VERIFY_DOCUMENT_WORKFLOW_ID', 'DIDIT_VERIFY_LIVENESS_WORKFLOW_ID',
];
function clearEnv(names) {
  const saved = {};
  for (const name of names) { saved[name] = process.env[name]; delete process.env[name]; }
  return () => {
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  };
}
// Minimal X.509-shaped DER: SEQ { tbs SEQ { [0] version, serial, alg,
// issuer, ... } }. Enough for issuer/serial extraction; the PKCS#7
// structure and signature are what this gate proves.
function fakeCertDer() {
  const tlv = (tag, content) => Buffer.concat([
    Buffer.from([tag, content.length]), content]);
  const seq = (parts) => tlv(0x30, Buffer.concat(parts));
  const issuer = seq([tlv(0x31, seq([
    tlv(0x06, Buffer.from([0x55, 0x04, 0x03])),
    tlv(0x0c, Buffer.from('OxSteed Test')),
  ]))]);
  const tbs = seq([
    tlv(0xa0, tlv(0x02, Buffer.from([2]))),
    tlv(0x02, Buffer.from([0x01, 0x02, 0x03])),
    seq([tlv(0x06, Buffer.from([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]))]),
    issuer,
  ]);
  return seq([tbs]);
}
function derToPem(der) {
  const b64 = der.toString('base64').replace(/(.{64})/g, '$1\n');
  return `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;
}

describe('verify products catalog capability truth', () => {
  test('production availability follows provider configuration', () => {
    const restore = clearEnv(PROVIDER_ENV);
    try {
      jest.resetModules();
      const verify = require('../services/oxsteedVerifyService');
      let catalog = verify.buildProductCatalog(verify.CONFIG_DEFAULTS,
        { document_check: false, liveness_face_match: false });
      const byProduct = Object.fromEntries(
        catalog.products.map((p) => [p.product, p]));
      expect(byProduct.document_check.availability).toBe('sandbox_only');
      expect(byProduct.liveness_face_match.productionAvailable).toBe(false);
      expect(byProduct.assisted_enrollment).toMatchObject({ productionAvailable: false, sandboxAvailable: true, availability: 'sandbox_only' });
      expect(byProduct.tier_attestation.productionAvailable).toBe(true);
      expect(catalog.access).toEqual(
        { tenantAccess: 'invite_only', selfServeSignup: false });
      expect(catalog.terms.biometricDataReturned).toBe(false);
      expect(catalog.terms.searchableGallery).toBe(false);
      expect(catalog.terms.expiredSessionPriced).toBe(false);
      catalog = verify.buildProductCatalog(verify.CONFIG_DEFAULTS,
        { document_check: true, liveness_face_match: true });
      const configured = Object.fromEntries(
        catalog.products.map((p) => [p.product, p]));
      expect(configured.document_check.availability).toBe('production');
      expect(configured.liveness_face_match.availability).toBe('production');
      const off = verify.buildProductCatalog(
        { ...verify.CONFIG_DEFAULTS, external_api_enabled: false },
        { document_check: true, liveness_face_match: true });
      expect(off.products.every((p) => p.availability === 'disabled')).toBe(true);
    } finally { restore(); }
  });
  test('docs page and admin render catalog truth, invite-only named', () => {
    expect(productsPage).toContain("api.get('/verify/products')");
    expect(productsPage).toContain('productsInviteOnly');
    expect(productsPage).toContain('availabilityProduction');
    expect(admin).toContain('adminProviderSessions');
    expect(admin).toContain('adminPrintJobs');
    expect(admin).toContain('adminWebhookDeliveries');
    expect(routes).toContain("router.get('/products'");
  });
});

describe('wallet pass generation and refusal', () => {
  test('unconfigured wallets are unavailable and refused', () => {
    const restore = clearEnv(WALLET_ENV);
    try {
      const wallet = require('../services/verifyWalletPass');
      expect(wallet.walletCapabilities()).toEqual({ apple: false, google: false });
      expect(() => wallet.buildApplePass({
        credentialId: 'x', oxsteedId: 'OXP-1', tier: 1, entity: 'person',
        token: 'a.b', expiresAt: new Date(),
      })).toThrow(/not available/);
      expect(service).toContain('verify_wallet_pass_unavailable');
      expect(page).toContain('walletAppleAvailable');
      expect(page).toContain('walletGoogleAvailable');
    } finally { restore(); }
  });
  test('apple pkpass is a signed zip with claims only', () => {
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const restore = clearEnv(WALLET_ENV);
    process.env.APPLE_WALLET_PASS_TYPE_ID = 'pass.com.oxsteed.verify';
    process.env.APPLE_WALLET_TEAM_ID = 'TEAM123456';
    process.env.APPLE_WALLET_CERT_PEM = derToPem(fakeCertDer());
    process.env.APPLE_WALLET_WWDR_PEM = derToPem(fakeCertDer());
    process.env.APPLE_WALLET_KEY_PEM = privateKey.export(
      { type: 'pkcs8', format: 'pem' });
    try {
      const wallet = require('../services/verifyWalletPass');
      expect(wallet.walletCapabilities().apple).toBe(true);
      const pkpass = wallet.buildApplePass({
        credentialId: '123e4567-e89b-12d3-a456-426614174000',
        oxsteedId: 'OXP-1234-5678-9012', tier: 2, entity: 'person',
        token: 'header.signature', expiresAt: new Date(Date.now() + 86400000),
      });
      expect(pkpass.subarray(0, 2).toString()).toBe('PK');
      const text = pkpass.toString('latin1');
      expect(text).toContain('pass.json');
      expect(text).toContain('manifest.json');
      expect(text).toContain('signature');
      expect(text).toContain('OXP-1234-5678-9012');
      expect(text).toContain('Not government identification');
      expect(text).not.toContain('documentNumber');
      expect(text).not.toContain('embedding');
    } finally { restore(); }
  });
  test('google save link is a verifiable RS256 JWT with claims only', () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync(
      'rsa', { modulusLength: 2048 });
    const restore = clearEnv(WALLET_ENV);
    process.env.GOOGLE_WALLET_ISSUER_ID = '3388000000000000000';
    process.env.GOOGLE_WALLET_CLASS_ID = 'oxsteed_verify';
    process.env.GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL = 'wallet@oxsteed.example';
    process.env.GOOGLE_WALLET_PRIVATE_KEY_PEM = privateKey.export(
      { type: 'pkcs8', format: 'pem' });
    try {
      const wallet = require('../services/verifyWalletPass');
      const url = wallet.buildGoogleSaveUrl({
        credentialId: '123e4567-e89b-12d3-a456-426614174000',
        oxsteedId: 'OXP-1234-5678-9012', tier: 1, entity: 'person',
        token: 'header.signature', expiresAt: new Date(Date.now() + 86400000),
      });
      const jwt = url.split('/save/')[1];
      const [header, body, signature] = jwt.split('.');
      const claims = JSON.parse(Buffer.from(body, 'base64url').toString());
      expect(claims.typ).toBe('savetowallet');
      const object = claims.payload.genericObjects[0];
      expect(object.barcode.value).toBe('header.signature');
      expect(JSON.stringify(claims)).not.toContain('embedding');
      const ok = crypto.verify('sha256', Buffer.from(`${header}.${body}`), {
        key: publicKey, padding: crypto.constants.RSA_PKCS1_PADDING,
      }, Buffer.from(signature, 'base64url'));
      expect(ok).toBe(true);
    } finally { restore(); }
  });
});

describe('provider sessions, settlement, tenant webhooks', () => {
  test('verdict mapping prices terminal verdicts, never expiry', () => {
    const provider = require('../services/verifyProviderClient');
    expect(provider.verdictFromProviderStatus('Approved'))
      .toEqual({ terminal: true, verdict: 'pass', priced: true });
    expect(provider.verdictFromProviderStatus('Declined').verdict).toBe('fail');
    expect(provider.verdictFromProviderStatus('In Review').verdict).toBe('review');
    expect(provider.verdictFromProviderStatus('Expired'))
      .toEqual({ terminal: true, verdict: 'expired', priced: false });
    expect(provider.verdictFromProviderStatus('Pending').terminal).toBe(false);
  });
  test('webhook URL SSRF guard and signing', () => {
    const provider = require('../services/verifyProviderClient');
    expect(provider.validateWebhookUrl('https://hooks.example.com/verify'))
      .toBe('https://hooks.example.com/verify');
    for (const bad of [
      'http://hooks.example.com/verify',
      'https://localhost/verify',
      'https://127.0.0.1/verify',
      'https://10.0.0.5/verify',
      'https://192.168.1.1/verify',
      'https://169.254.169.254/latest',
      'https://user:pass@hooks.example.com/verify',
      'https://internal/verify',
    ]) {
      expect(() => provider.validateWebhookUrl(bad)).toThrow();
    }
    const sig = provider.signWebhookBody('secret', '{"a":1}', 1700000000);
    const expected = crypto.createHmac('sha256', 'secret')
      .update('1700000000.{"a":1}').digest('hex');
    expect(sig).toBe(expected);
  });
  test('settlement shape: exactly once, verdict only, outbox', () => {
    expect(service).toContain('settleProviderWebhook');
    expect(service).toContain('settleAssistedSession');
    expect(service).toContain("idempotencyKey: `session:${session.id}`");
    expect(service).toContain('priceMinorOverride');
    expect(service).toContain('enqueueTenantWebhook');
    expect(service).toContain('attemptWebhookDelivery');
    expect(service).toContain('verify_referral_code_invalid');
    expect(webhook).toContain('settleProviderWebhook');
    expect(routes).toContain("'/tenant/sessions/:id'");
    expect(routes).toContain("'/assisted-sessions/:id/settle'");
    expect(routes).toContain("'/admin/tenants/:id/webhook'");
  });
  test('caller-asserted tenant billing on enrollment sessions is deleted', () => {
    expect(service).toContain('verify_tenant_session_forbidden');
    expect(service).not.toContain("product: 'assisted_enrollment', verdict: 'enrolled'");
  });
});

describe('printed card fulfillment', () => {
  test('paid reissue withholds token until station print settlement', () => {
    expect(service).toContain('verify_print_jobs');
    expect(service).toContain('markPrintJobPrinted');
    expect(service).toContain('verify_printed_card_station_required');
    expect(service).toContain('token: paidDue ? null : token');
    expect(service).toContain("paymentStatus === 'due'");
    expect(routes).toContain("'/print-jobs/:id/printed'");
    // Paid reissues now display exact server currency/amount, not a hardcoded station price.
    expect(page).toContain('capabilities.printedCardNextPriceMinor');
    expect(page).toContain('capabilities.printedCardCurrency');
    expect(page).toContain('moneyMinor(priceMinor,printCurrency,i18n.language)');
    expect(page).toContain('printPaid&&!printStationId.trim()');
    expect(page).toContain('!printPriceKnown');
    expect(page).toContain("stationId: kind === 'printed_card' && printStationId");
    expect(page).toMatch(/else if \(out\.printJob\?\.paymentStatus === 'due'\) \{\s*setNotice\(t\('oxsteedVerify\.printedOrdered'\)\);\s*\} else if \(out\.token\) \{/);
    expect(page).toContain('stationPrintTitle');
    expect(page).toContain("job.paymentStatus==='due'&&!paymentCollected[job.id]");
    expect(page).toContain('paymentCollected: Boolean(paymentCollected[job.id])');
  });
  test('migration carries sessions, deliveries, print jobs, no biometric column', () => {
    for (const table of [
      'verify_provider_sessions', 'verify_webhook_deliveries', 'verify_print_jobs',
    ]) expect(migration).toContain(table);
    expect(migration).toContain('hosted_url_ciphertext');
    expect(migration).toContain('webhook_secret_ciphertext');
    expect(migration).not.toMatch(/embedding|face_image|document_image|fingerprint/);
  });
});

describe('five locales', () => {
  test('new strings exist in all five locales', () => {
    for (const loc of ['en', 'es', 'fr', 'ht', 'ar']) {
      const json = JSON.parse(read(`client/src/locales/${loc}.json`));
      for (const key of [
        'productsTitle', 'productsInviteOnly', 'productDocument',
        'productAssisted', 'availabilityProduction', 'availabilitySandbox',
        'printedPaidStation', 'printJobsTitle', 'stationPrintTitle',
        'markPrinted', 'paymentCollected', 'assistedSettleTitle',
        'adminProviderSessions', 'adminPrintJobs', 'adminWebhookDeliveries',
        'adminSetWebhook', 'viewProducts',
      ]) {
        expect(json.oxsteedVerify[key]).toBeTruthy();
      }
    }
  });
});
