'use strict';
/**
 * Data classification registry (encryption hardening spec section 4).
 *
 * Every user-data table/column is classified S1 (secret: hash or never
 * store), S2 (sensitive PII: field-encrypt), S3 (personal: field-encrypt
 * unless a proven exception), or O1 (operational identifier: plaintext
 * only with a one-line justification). The checked-in registry
 * (dataClassificationRegistry.json) is generated from the migrations by
 * scripts/generateDataClassificationRegistry.js using the rules and
 * overrides below, and doubles as the privacy data map (purpose and
 * retention are recorded where known, "unknown" where not; nothing is
 * invented).
 *
 * Ratchet gate (scripts/verifyDataClassificationRegistry.js, CI):
 *   - a schema column missing from the registry fails the build
 *     (unclassified);
 *   - an S1/S2/S3 column whose protection is plaintext fails unless it is
 *     in the frozen baseline debt set with a phase tag (existing debt is
 *     named, new plaintext sensitive columns cannot land);
 *   - a new JSONB column fails until classified (JSONB key-path
 *     classification is the later JSONB phase; existing JSONB columns are
 *     inventoried with keyPathStatus "unclassified-pending-jsonb-phase",
 *     honestly, not silently passed).
 */
const { inventoryFromMigrations } = require('./schemaInventory');

/** Columns already field-encrypted through utils/encryption (Phase 1 v2). */
const ENCRYPTED_COLUMNS = new Set([
  'public.users.totp_secret',
  'public.users.didit_session_payload_ciphertext',
  'public.verification_event_ledger.detail_ciphertext',
  'public.w9_records.tin_encrypted',
  'public.owner_payment_methods.payment_identifier_encrypted',
  'public.tool_rental_invoices.payment_identifier_encrypted',
  'public.display_pairings.pairing_token_encrypted',
  'public.restaurant_marketplace_webhook_receipts.payload_ciphertext',
  'public.business_webhooks.webhook_secret_encrypted',
  'careers_private.career_eeo_responses.ciphertext',
  'public.career_calendar_oauth_states.code_verifier_enc',
  'public.career_calendar_connections.access_token_enc',
  'public.career_calendar_connections.refresh_token_enc',
  'public.career_business_settings.checkr_account_ref',
  'public.credit_payout_destinations.encrypted_details',
  'public.oxsteed_credit_cards.credential_encrypted',
  'public.restaurant_accounting_integrations.credentials_ciphertext',
  'public.restaurant_gift_card_fulfillments.payload_ciphertext',
  'public.verify_embeddings.ciphertext',
  // Phase 2 checkpoint 2A (spec 6.5): writers encrypt, legacy plaintext
  // dual-reads until the plaintext sweeper reports zero remaining.
  'public.ccpa_data_exports.content',
  'public.mobile_push_tokens.token_encrypted',
  'public.business_integrations.auth_token',
  'public.business_integrations.auth_refresh_token',
]);

/**
 * Explicit overrides where name rules would misclassify. Format:
 * "schema.table.column": [class, protection, note]
 */
const OVERRIDES = {
  'public.businesses.ein': ['S2', 'plaintext-debt', 'phase2-identity-tax: comment once claimed encrypted; it is not'],
  // Phase 2 checkpoint 2A (spec 6.5): client secrets and the dead
  // api_webhook_secret are nulled by migration and CHECK-blocked from
  // ever being stored again; checkout resume re-fetches from Stripe.
  'public.marketplace_transactions.client_secret': ['S1', 'never-stored', 'CHECK (client_secret IS NULL); re-fetched from Stripe by PaymentIntent id on resume'],
  'public.logistics_payment_attempts.stripe_client_secret': ['S1', 'never-stored', 'CHECK (stripe_client_secret IS NULL); re-fetched from Stripe by PaymentIntent id on replay'],
  'public.business_advanced_settings.api_webhook_secret': ['S1', 'never-stored', 'No reader or writer exists; CHECK (api_webhook_secret IS NULL) blocks re-storage'],
  'public.mobile_push_tokens.token': ['S1', 'plaintext-debt', 'phase2-usable-secrets: legacy plaintext dual-read only; new writes use token_encrypted + token_hash, sweeper nulls this column, drop after zero-plaintext proof'],
  'public.business_webhooks.webhook_secret': ['S1', 'plaintext-debt', 'phase2-usable-secrets: legacy plaintext dual-read only; new writes use webhook_secret_encrypted, sweeper nulls this column, drop after zero-plaintext proof'],
  'public.messages.content': ['S2', 'plaintext-debt', 'phase-messages: field-encrypt with messaging DEK'],
  'public.users.email': ['S2', 'plaintext-debt', 'phase2-contact: encrypt + blind index'],
  'public.users.phone': ['S2', 'plaintext-debt', 'phase2-contact: encrypt + blind index'],
  'public.users.password_hash': ['S1', 'hashed', 'bcrypt cost 12'],
  'public.verify_embeddings.ciphertext': ['S2', 'encrypted', 'per-tenant HKDF, parent key versioned Phase 1'],
  'public.encryption_rotation_runs.report': ['O1', 'plaintext-justified', 'Operational sweep counts and key ids only; never contains plaintext or key material.'],
  // Merchant home v2 (D-2313): channel/exception_key are closed enums
  // generated by the service (check-constrained / whitelisted kinds),
  // actor columns are user FKs; the free-text reason stays S3 debt.
  'public.restaurant_channel_pauses.channel': ['O1', 'plaintext-justified', 'Closed channel enum (online/in_store/marketplace), check-constrained; not user content.'],
  'public.restaurant_channel_pauses.created_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.restaurant_channel_pauses.cleared_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  // Didit money-tier ledger: closed enums generated by the routing
  // service; sensitive detail is detail_ciphertext only.
  'public.verification_event_ledger.provider': ['O1', 'plaintext-justified', 'Closed provider enum (didit); not user content.'],
  'public.verification_event_ledger.workflow_tier': ['O1', 'plaintext-justified', 'Closed workflow-tier enum (base/money), check-constrained; not user content.'],
  'public.verification_event_ledger.purpose': ['O1', 'plaintext-justified', 'Service-normalized routing purpose label; not user content.'],
  'public.verification_event_ledger.result': ['O1', 'plaintext-justified', 'Closed verification-result enum, check-constrained; not user content.'],
  'public.restaurant_channel_pauses.reason': ['S3', 'plaintext-debt', 'phase2-personal: operator-authored pause reason, field-encrypt'],
  'public.restaurant_exception_snoozes.exception_key': ['O1', 'plaintext-justified', 'Service-generated exception key (whitelisted kind, store segment, channel); not user content.'],
  'public.restaurant_exception_snoozes.created_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.restaurant_exception_snoozes.cleared_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  // Portal Phase 2 offline punches (D-2345): closed enums, actor FKs,
  // and the device PUBLIC key are operational; payload (coordinates,
  // attestation), device label, and manager note stay named S3 debt.
  'public.business_staff_offline_devices.public_key_jwk': ['O1', 'plaintext-justified', 'ECDSA P-256 public key only; the private key never leaves the device and no signing secret is stored.'],
  'public.business_staff_offline_devices.revoked_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.business_staff_offline_punch_events.action': ['O1', 'plaintext-justified', 'Closed punch-action enum (clock_in/clock_out/break_start/break_end), check-constrained; not user content.'],
  'public.business_staff_offline_punch_events.result': ['O1', 'plaintext-justified', 'Closed sync-result enum (applied/conflict), check-constrained; not user content.'],
  'public.business_staff_offline_punch_events.conflict_reason': ['O1', 'plaintext-justified', 'Service-generated conflict reason code from a closed set; not user content.'],
  'public.business_staff_offline_punch_resolutions.resolution': ['O1', 'plaintext-justified', 'Closed resolution enum (acknowledged), check-constrained; not user content.'],
  'public.business_staff_offline_punch_resolutions.resolved_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.restaurant_exception_snoozes.reason': ['S3', 'plaintext-debt', 'phase2-personal: operator-authored snooze reason, field-encrypt'],
  // Runner Phase 2 (D-2356..D-2360): actor FKs and the service-generated
  // idempotency key are operational; free-text reasons, recipient name,
  // and artifact reference stay named S3 debt. Proof codes are hash-only.
  'public.restaurant_runner_cash_ledger_events.idempotency_key': ['O1', 'plaintext-justified', 'Service-generated deduplication key (settlement-event/correction/backfill ids); carries no user content.'],
  'public.restaurant_runner_proofs.disputed_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.restaurant_runner_proofs.dispute_resolved_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.restaurant_runner_tasks.proof_code_issued_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.restaurant_runner_settlements.paid_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.restaurant_runner_settlements.reversed_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
};

const O1_JUSTIFICATIONS = {
  id: 'Row identifier or foreign key needed for joins and references; carries no user content.',
  timestamp: 'Operational timestamp needed for ordering, expiry, and audit sequencing.',
  status: 'Workflow status/enum needed for state machines and filtering; not user content.',
  money: 'Ledger amount/balance/rate needed for money math under integrity protection; people and destinations around it are S2.',
  currency: 'Currency/locale/country code needed for formatting and jurisdiction rules.',
  flag: 'Boolean operational flag needed for workflow gating.',
  count: 'Aggregate counter needed for limits and reporting; not user content.',
  public: 'Public-by-design published field (display name, slug, menu, listing) shown to other users by product design.',
  config: 'Operator/platform configuration value, not user data.',
  hash: 'One-way hash/digest stored for comparison; plaintext is never stored.',
  geo_coarse: 'Coarse operational geography (city/state/country level) needed for service-area matching.',
  version: 'Schema/key/record version marker needed for migration and rotation.',
  type: 'Type/category discriminator needed for routing and rendering.',
};

function classifyColumn(table, column, type) {
  const key = `${table}.${column}`;
  const name = column.toLowerCase();
  const tableName = table.split('.').pop();
  const isJsonb = /\bjsonb\b/.test(type || '');
  const isText = /\b(text|varchar|char|citext)\b/.test(type || '');
  const isNumeric = /\b(integer|bigint|smallint|numeric|decimal|real|double|money|serial|bigserial)\b/.test(type || '');
  const isBool = /\bboolean\b/.test(type || '');
  const isTime = /\b(timestamp|timestamptz|date|time)\b/.test(type || '');

  if (OVERRIDES[key]) {
    const [cls, protection, note] = OVERRIDES[key];
    return { class: cls, protection, note, jsonb: isJsonb };
  }
  if (ENCRYPTED_COLUMNS.has(key)) {
    return { class: 'S1', protection: 'encrypted', note: 'v2 envelope via utils/encryption; legacy v1 swept by rotation sweeper', jsonb: isJsonb };
  }
  // Hashes/digests: compared, never read back.
  if (/(^|_)(password_hash|pin_hash|token_hash|secret_hash|hash|digest|fingerprint|checksum)(_|$)/.test(name)
    || name.endsWith('_hash') || name.endsWith('_digest') || name.endsWith('_fingerprint')) {
    return { class: 'S1', protection: 'hashed', note: O1_JUSTIFICATIONS.hash, jsonb: isJsonb };
  }
  // S1 secrets: tokens, keys, client secrets, codes.
  if (/(^|_)(token|secret|api_key|private_key|client_secret|otp|pin|password|credential|auth_code|access_code|invite_code|reset_code|verification_code)(_|$)/.test(name)
    && !/(hash|digest|last4|expires|expiry|status|type|count|attempts|version)/.test(name)) {
    return { class: 'S1', protection: 'plaintext-debt', note: 'phase2-usable-secrets: hash at rest or encrypt; bearer value must not be usable from a DB copy', jsonb: isJsonb };
  }
  // S2 sensitive PII by name.
  const s2Patterns = [
    [/email/, 'phase2-contact'],
    [/(^|_)phone(_|$)|mobile|whatsapp/, 'phase2-contact'],
    [/date_of_birth|(^|_)dob(_|$)|birth_date|birth_year/, 'phase2-identity-tax'],
    [/(^|_)(ssn|tin|ein|tax_id|national_id|passport|document_number|license_number|plate)(_|$)/, 'phase2-identity-tax'],
    [/address|street|postal|zip_code/, 'phase2-address'],
    [/latitude|longitude|(^|_)lat(_|$)|(^|_)lng(_|$)|(^|_)lon(_|$)/, 'phase2-address'],
    [/bank|account_number|routing|iban|swift|paypal/, 'phase2-payroll-payout'],
    [/wage|salary|pay_rate|hourly_rate|compensation/, 'phase2-payroll-payout'],
    [/background_check|checkr|criminal/, 'phase2-background'],
    [/signature/, 'phase2-identity-tax'],
    [/ip_address|(^|_)ip(_|$)|user_agent/, 'phase4-hashing: HMAC hash with rotating salt'],
    [/device_token|push_token|fcm|apns/, 'phase2-usable-secrets'],
    [/resume|cv_url|document_url|id_document/, 'phase5-uploads'],
  ];
  for (const [pattern, phase] of s2Patterns) {
    if (pattern.test(name) && !/(status|type|count|verified|enabled|hash|last4|expires)/.test(name)) {
      return { class: 'S2', protection: 'plaintext-debt', note: `${phase}: field-encrypt per spec section 6`, jsonb: isJsonb };
    }
  }
  // Message / free-text content.
  if (/(^|_)(content|message|body|notes?|description|bio|about|comment|review_text|subject)(_|$)/.test(name) && isText) {
    const publicTables = /(menu|listing|product|catalog|service_offering|business|restaurant|shop|store|page|article|help|faq|announcement)/.test(tableName);
    if (publicTables && /(description|about)/.test(name)) {
      return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.public, jsonb: isJsonb };
    }
    return { class: 'S2', protection: 'plaintext-debt', note: 'phase-messages/phase2-personal: user-authored content, field-encrypt', jsonb: isJsonb };
  }
  // Names: S3 personal, except public-by-design business display names.
  if (/(^|_)(first_name|last_name|full_name|legal_name|display_name|holder_name|contact_name|recipient_name|sender_name)(_|$)/.test(name)) {
    return { class: 'S3', protection: 'plaintext-debt', note: 'phase2-personal: field-encrypt, blind index for search', jsonb: isJsonb };
  }
  if (name === 'name' || name.endsWith('_name')) {
    if (/(business|restaurant|shop|store|brand|menu|product|service|category|plan|role|permission|template|station|location)/.test(tableName)) {
      return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.public, jsonb: isJsonb };
    }
    return { class: 'S3', protection: 'plaintext-debt', note: 'phase2-personal: field-encrypt unless proven public-by-design', jsonb: isJsonb };
  }
  if (isJsonb) {
    return {
      class: 'S3', protection: 'plaintext-debt', jsonb: true,
      note: 'phase-jsonb: key-path classification pending; per-value encrypt S2/S3 keys, strict write gate',
    };
  }
  // O1 operational identifiers and math.
  if (name === 'id' || name.endsWith('_id') || name.endsWith('_uuid') || name.endsWith('_ref')) {
    return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.id, jsonb: isJsonb };
  }
  if (isTime || name.endsWith('_at') || name.endsWith('_date') || name.endsWith('_expires') || name.endsWith('_expiry')) {
    return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.timestamp, jsonb: isJsonb };
  }
  if (isBool || name.startsWith('is_') || name.startsWith('has_') || name.startsWith('can_')) {
    return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.flag, jsonb: isJsonb };
  }
  if (/(currency|country|locale|language|timezone|region_code)/.test(name)) {
    return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.currency, jsonb: isJsonb };
  }
  if (/(amount|balance|total|price|cost|fee|commission|rate|percent|bps|cents|minor|quantity|qty)/.test(name) && isNumeric) {
    return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.money, jsonb: isJsonb };
  }
  if (/(count|attempts|version|sequence|position|sort_order|priority|rank|score)/.test(name) && isNumeric) {
    return { class: 'O1', protection: 'plaintext-justified', note: name.includes('version') ? O1_JUSTIFICATIONS.version : O1_JUSTIFICATIONS.count, jsonb: isJsonb };
  }
  if (/(status|state|type|kind|category|mode|channel|provider|source|method|role|tier|level|stage|phase|visibility|scope)/.test(name) && !isText || /(status|state|type|kind)$/.test(name)) {
    return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.status, jsonb: isJsonb };
  }
  if (/(slug|code)$/.test(name) && /(business|restaurant|shop|store|product|menu|category|coupon|promo|referral)/.test(tableName)) {
    return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.public, jsonb: isJsonb };
  }
  if (/(city|state|province)/.test(name)) {
    return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.geo_coarse, jsonb: isJsonb };
  }
  if (/(url|image|photo|avatar|logo|icon|thumbnail|media)/.test(name)) {
    return { class: 'S3', protection: 'plaintext-debt', note: 'phase5-uploads: storage keys random/unguessable; private media app-layer encrypted', jsonb: isJsonb };
  }
  if (isText) {
    return { class: 'S3', protection: 'plaintext-debt', note: 'phase2-personal: unproven text column; encrypt or record a proven O1 justification in overrides', jsonb: isJsonb };
  }
  if (isNumeric) {
    return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.count, jsonb: isJsonb };
  }
  return { class: 'S3', protection: 'plaintext-debt', note: 'phase2-personal: default-deny classification; encrypt or justify in overrides', jsonb: isJsonb };
}

/**
 * Build the registry object from the migration inventory. Column entry is
 * a compact tuple [class, protection, note] (+ "jsonb" marker object when
 * the column is JSONB) to keep the checked-in file reviewable at ~20k
 * columns. Purpose/retention default to "unknown" in the header; known
 * values belong in overrides as they are established, never invented.
 */
function buildRegistry(inventory = inventoryFromMigrations()) {
  const tables = {};
  const summary = { tables: 0, columns: 0, jsonbColumns: 0, byClass: {}, byProtection: {} };
  const debtBaseline = [];
  for (const table of [...inventory.tables.keys()].sort()) {
    const columns = inventory.tables.get(table);
    const entry = {};
    for (const column of [...columns.keys()].sort()) {
      const type = columns.get(column);
      const c = classifyColumn(table, column, type);
      entry[column] = c.jsonb
        ? [c.class, c.protection, c.note, { jsonb: true, keyPathStatus: 'unclassified-pending-jsonb-phase' }]
        : [c.class, c.protection, c.note];
      summary.columns += 1;
      if (c.jsonb) summary.jsonbColumns += 1;
      summary.byClass[c.class] = (summary.byClass[c.class] || 0) + 1;
      summary.byProtection[c.protection] = (summary.byProtection[c.protection] || 0) + 1;
      if (c.protection === 'plaintext-debt') debtBaseline.push(`${table}.${column}`);
    }
    tables[table] = entry;
    summary.tables += 1;
  }
  return {
    header: {
      generatedBy: 'server/scripts/generateDataClassificationRegistry.js',
      spec: 'encryption hardening spec section 4 (S1 secret / S2 sensitive PII / S3 personal / O1 operational identifier)',
      purpose: 'unknown unless recorded per column in dataClassification.js overrides',
      retention: 'unknown unless recorded per column in dataClassification.js overrides',
      columnTuple: '[class, protection, justificationOrPhaseNote] plus optional {jsonb, keyPathStatus}',
      warnings: inventory.warnings || [],
      summary,
    },
    debtBaseline: debtBaseline.sort(),
    tables,
  };
}

/**
 * Ratchet gate. Returns a list of failure strings; empty means pass.
 * `registry` is the checked-in registry, `inventory` the live schema.
 */
function verifyRegistry(registry, inventory = inventoryFromMigrations()) {
  const failures = [];
  const baseline = new Set(registry.debtBaseline || []);
  for (const [table, columns] of inventory.tables) {
    const registered = (registry.tables || {})[table];
    if (!registered) {
      failures.push(`unclassified table ${table} (${columns.size} columns): run generateDataClassificationRegistry and review every classification`);
      continue;
    }
    for (const [column, type] of columns) {
      const entry = registered[column];
      if (!entry) {
        failures.push(`unclassified column ${table}.${column} (${type}): classify it in the registry before landing`);
        continue;
      }
      const [cls, protection] = entry;
      const isJsonb = /\bjsonb\b/.test(type || '');
      if (isJsonb && !(entry[3] && entry[3].jsonb)) {
        failures.push(`JSONB column ${table}.${column} is not flagged for key-path classification in the registry`);
      }
      if (['S1', 'S2', 'S3'].includes(cls) && protection === 'plaintext-debt'
        && !baseline.has(`${table}.${column}`)) {
        failures.push(`new plaintext ${cls} column ${table}.${column} has no encryption/hashing path and is not in the frozen debt baseline: encrypt/hash it or get the debt explicitly approved and baselined`);
      }
      if (cls === 'O1' && !entry[2]) {
        failures.push(`O1 column ${table}.${column} has no one-line justification`);
      }
    }
  }
  return failures;
}

module.exports = {
  classifyColumn,
  buildRegistry,
  verifyRegistry,
  ENCRYPTED_COLUMNS,
  OVERRIDES,
  O1_JUSTIFICATIONS,
};
