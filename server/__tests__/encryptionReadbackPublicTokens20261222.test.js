'use strict';
/**
 * Encryption read-back public-link slice gate (D-2820..D-2823):
 * shared-cart, business/helper quote, and business-invoice public
 * tokens hash at rest, show once at issuance/rotation, and are
 * replaced by authenticated access for in-app reads. Legacy plaintext
 * dual-reads until the sweeper converts it in place.
 */
const fs = require('fs');
const path = require('path');
const {
  issueBearerToken, hashBearerToken, bearerTokenCandidates,
  matchesBearerToken, withoutBearerToken, BEARER_TOKEN_SURFACES,
} = require('../security/bearerTokens');
const { classifyColumn } = require('../security/dataClassification');
const { buildQuoteMarker, parseQuoteMarker, toPublicQuoteCard } = require('../services/chatQuotes');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const readRoot = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');

describe('read-back token home additions (D-2820)', () => {
  test('matchesBearerToken dual-reads hash and legacy plaintext, rejects stored hash replay', () => {
    const { token, stored } = issueBearerToken();
    expect(matchesBearerToken(token, stored)).toBe(true);
    expect(matchesBearerToken(token, token)).toBe(true); // legacy plaintext row
    expect(matchesBearerToken(stored, stored)).toBe(false); // leaked hash is not a token
    expect(matchesBearerToken('wrong', stored)).toBe(false);
    expect(matchesBearerToken(token, null)).toBe(false);
    expect(matchesBearerToken('', stored)).toBe(false);
  });

  test('withoutBearerToken deletes the stored form and flags on-file', () => {
    const row = { id: 1, public_token: hashBearerToken('a'.repeat(64)), total: 5 };
    const out = withoutBearerToken(row, 'public_token', 'publicTokenOnFile');
    expect(out).toEqual({ id: 1, total: 5, publicTokenOnFile: true });
    expect(JSON.stringify(out)).not.toContain(row.public_token);
    expect(withoutBearerToken({ id: 2, token: null })).toEqual({ id: 2, tokenOnFile: false });
  });

  test('sweeper surfaces cover the four read-back columns', () => {
    const keys = BEARER_TOKEN_SURFACES.map((s) => `${s.table}.${s.column}`);
    for (const col of [
      'shared_carts.share_token', 'business_quotes.token',
      'helper_quotes.token', 'business_invoices.public_token',
    ]) expect(keys).toContain(col);
    const sweeper = read('services/encryptionRotationSweeper.js');
    // Remaining-plaintext proof is generated from the surface list, so
    // a swept surface can never be omitted from the zero proof.
    expect(sweeper).toContain('bearerTokenRemainingSql');
    expect(sweeper).toContain('BEARER_TOKEN_SURFACES.map');
  });

  test('registry classifies the four columns hashed, not debt', () => {
    for (const [table, column] of [
      ['public.shared_carts', 'share_token'],
      ['public.business_quotes', 'token'],
      ['public.helper_quotes', 'token'],
      ['public.business_invoices', 'public_token'],
    ]) {
      const c = classifyColumn(table, column, 'varchar (80)');
      expect(c.class).toBe('S1');
      expect(c.protection).toBe('hashed');
    }
    const registry = JSON.parse(read('security/dataClassificationRegistry.json'));
    expect(registry.header.summary.byProtection['plaintext-debt']).toBe(5600); // 5599 + explicitly reviewed private verified DOB debt
    // 258 after D-2860..D-2862, +1 le_documents.reference_hash (D-2902).
    expect(classifyColumn('public.background_checks','checkr_candidate_id_blind_index','text').protection).toBe('hashed');
    expect(registry.header.summary.byProtection.hashed).toBeGreaterThanOrEqual(291); // historical reviewed protection floor
    expect(registry.header.summary.byProtection.hashed).toBe(Object.values(registry.tables).flatMap(Object.values).filter(entry=>entry[1]==='hashed').length);
    for (const [table,column,classification] of [
      ['public.dispute_evidence','submission_fingerprint','S1'],
      ['public.clinic_mutation_receipts','request_hash','S3'],
      ['public.shared_carts','conversation_operation_digest','S3'],
      ['public.shared_carts','conversation_payload_digest','S3'],
      ['public.restaurant_media','upload_operation_digest','S3'],
      ['public.restaurant_media','upload_payload_digest','S3'],
      ['public.restaurant_credit_funding_submissions','proof_content_hash','S1'],
    ]) expect(registry.tables[table][column].slice(0,2)).toEqual([classification,'hashed']);
    expect(registry.tables['public.business_expenses'].create_request_hash.slice(0,2)).toEqual(['S1','hashed']);
    expect(registry.tables['public.booking_requests'].client_request_fingerprint.slice(0,2)).toEqual(['S3','hashed']);
    expect(registry.tables['public.cart_approvals'].review_revision.slice(0,2)).toEqual(['S3','hashed']);
    expect(registry.tables['public.practice_handoff_codes'].code_hash.slice(0,2)).toEqual(['S1','hashed']);
    expect(registry.tables['public.wms_operations'].fingerprint.slice(0,2)).toEqual(['S1','hashed']);
    expect(registry.tables['public.wms_integration_documents'].body_digest.slice(0,2)).toEqual(['S1','hashed']);
  });

  test('migration widens, drops plaintext default, converts invoice UUID, backfills nothing', () => {
    const sql = read('migrations/20261222234500_encryption_readback_public_tokens.sql');
    for (const needle of [
      'ALTER COLUMN share_token TYPE VARCHAR(80)',
      'ALTER COLUMN token DROP DEFAULT',
      'ALTER COLUMN public_token TYPE VARCHAR(80) USING public_token::text',
    ]) expect(sql).toContain(needle);
    expect(sql).not.toMatch(/UPDATE\s+public\./i);
  });
});

describe('shared carts (D-2821)', () => {
  const src = read('controllers/sharedCartsController.js');

  test('issuance stores the hash, response shows plaintext once', () => {
    expect(src).toContain('issueBearerToken()');
    expect(src).toContain('storedShareToken');
    expect(src).not.toContain('generateShareToken');
    expect(src).not.toContain('shareRecord.share_token');
  });

  test('lookups dual-read candidates; by-id is customer/sharer bound', () => {
    expect(src).toContain('bearerTokenCandidates(req.params.shareToken)');
    expect(src).toContain('sc.share_token = ANY($1::text[])');
    expect(src).toContain('shared_cart_id: sharedCartId');
    expect(src).not.toContain('share_token: shareToken');
    const routes = read('routes/sharedCarts.js');
    expect(routes).toContain("router.get('/by-id/:sharedCartId', authenticate");
    expect(routes).toContain("router.post('/by-id/:sharedCartId/approve', authenticate");
  });

  test('customer list reads tokenOnFile + authenticated review URL only', () => {
    expect(src).toContain('tokenOnFile: true');
    expect(src).toContain('reviewUrl: `/shared-cart/by-id/${row.id}`');
    expect(src).not.toContain('shareToken: row.share_token');
    const card = readRoot('client/src/components/messaging/sharedCartCard.js');
    expect(card).toContain('/shared-cart/by-id/${att.shared_cart_id}');
  });
});

describe('quotes (D-2822)', () => {
  test('chat marker and card carry no token; legacy marker still parses', () => {
    const marker = buildQuoteMarker({
      kind: 'business', id: 7, token: 'should-not-appear', status: 'sent',
      totalCents: 100, title: 'Roof', validUntil: '2027-01-01', version: 1,
    });
    expect(marker).toContain('|none|');
    expect(marker).not.toContain('should-not-appear');
    expect(parseQuoteMarker(marker).token).toBe('');
    const legacy = parseQuoteMarker('[quote:helper|9|abc123|sent|500|Job||v1]');
    expect(legacy.token).toBe('abc123');
    const card = toPublicQuoteCard('business', {
      id: 7, token: hashBearerToken('b'.repeat(64)), title: 'Roof',
      line_items: [], status: 'sent', total_cents: 100,
    });
    expect(card.token).toBeUndefined();
    expect(card.tokenOnFile).toBe(true);
  });

  test('business quote writers hash, readers candidate-match, send/link rotate', () => {
    const src = read('controllers/businessQuotesController.js');
    expect(src).toContain('storedToken');
    expect(src).toContain('q.token = ANY($1::text[])');
    expect(src).toContain('exports.rotateQuoteLink');
    expect(src).not.toContain('crypto.randomBytes(16)');
    expect(src).not.toContain('crypto.randomUUID()');
    const routes = read('routes/businessFinance.js');
    expect(routes).toContain("quotes/:quoteId/link");
    const builder = readRoot('client/src/components/businessHub/QuoteBuilder.jsx');
    expect(builder).toContain('copyFreshLink');
    expect(builder).not.toContain('copyLink(q.token)');
  });

  test('chat quote issuance hashes and legacy token compare dual-reads', () => {
    const src = read('controllers/chatQuotesController.js');
    expect(src).toContain('issueBearerToken()');
    expect(src).toContain('matchesBearerToken(token, quote.token)');
    expect(src).not.toContain('newQuoteToken');
    expect(src).not.toContain('token: quote.token');
    expect(src).not.toContain('token: created.token');
    expect(src).not.toContain('token: existingQuote.token');
    const service = read('services/chatQuotes.js');
    expect(service).not.toContain('newQuoteToken');
    expect(service).toContain("const token = 'none'");
  });
});

describe('invoices (D-2823)', () => {
  test('writers hash, send rotates, notification carries no token', () => {
    const src = read('controllers/businessInvoiceController.js');
    expect(src).toContain('issueBearerToken()');
    expect(src).toContain('public_token = ANY($1::text[])');
    expect(src).not.toContain('randomUUID');
    expect(src).not.toContain('publicToken: updatedInv.public_token');
    expect(src).not.toContain('invoice: updatedInv,');
    expect(src).toContain('public_token: publicTokenForSend');
    const recurring = read('controllers/businessRecurringBillingController.js');
    expect(recurring).toContain('storedPublicToken');
    expect(recurring).not.toContain('randomUUID');
  });

  test('resend and reminders rotate transactionally with delivery', () => {
    const routes = read('routes/invoices.js');
    expect(routes).toContain('issueBearerToken()');
    expect(routes).toContain("await client.query('BEGIN')");
    expect(routes).not.toContain('Invoice is missing a public link token');
    const worker = read('services/businessInvoicePaymentReminderWorker.js');
    expect(worker).toContain('sendReminderWithRotation');
    expect(worker).not.toContain('bi.public_token,');
  });

  test('payer inbox is authenticated, no public-token read-back', () => {
    const service = read('services/userInvoicesService.js');
    expect(service).toContain('public_token_on_file');
    expect(service).toContain('/invoices?invoiceId=${sourceId}');
    expect(service).not.toContain('/invoice/p/${row.public_token}');
    const page = readRoot('client/src/pages/InvoicesPage.jsx');
    expect(page).not.toContain('invoice.public_token');
    const helper = readRoot('client/src/pages/HelperDashboard.jsx');
    expect(helper).not.toContain('inv.public_token');
    expect(helper).toContain('res.data?.publicToken');
  });
});

describe('admin + five locales', () => {
  test('admin encryption tab shows per-surface remaining counts', () => {
    const page = readRoot('client/src/admin/pages/super/workspaces/ReliabilityPage.jsx');
    expect(page).toContain('bearerSurfacesRemaining');
    expect(page).toContain('bySurface');
  });

  test('new copy exists in en/es/fr/ht/ar', () => {
    for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
      const catalog = JSON.parse(readRoot(`client/src/locales/${lang}.json`));
      expect(catalog.businessQuotes.toastSentLinkCopied).toBeTruthy();
      expect(catalog.businessQuotes.toastLinkRotated).toBeTruthy();
      expect(catalog.businessQuotes.actions.copyLink).toBeTruthy();
      expect(catalog['wsReliability.encryption.bearerSurfacesRemaining']).toBeTruthy();
    }
  });
});
