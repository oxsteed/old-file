'use strict';

// OxSteed Credit card ecosystem.
//
// A "card" (virtual or physical) is never a second value store: it is an
// alternate, revocable credential that resolves back to the customer's
// existing oxsteed_credit_accounts row, the same way an existing restaurant
// QR session resolves to a restaurant wallet. All spend, refund, hold,
// settlement, currency, and rail-suspension logic already lives in
// oxsteedCreditService.js and is reused unchanged here.
//
// One credential-backed flow sits on top of that shared ledger:
//   - redeemCardAtPartner: card -> existing purchaseWithCreditInTransaction.
// G13-C3: the second flow, cashOutWithCard (card -> 'cash_out' ledger
// movement), was removed with the closed-loop change (G13-B3): its entry
// point 410s and its helpers are deleted. Do not re-add a cash-out path
// without a product decision; Credit is closed-loop.
//
// Raw credentials and PINs are never persisted. Card credentials are stored as
// a SHA-256 hash (a high-entropy random token, so a fast hash is acceptable).
// PINs (low entropy) are stored as a memory-hard scrypt hash prefixed with
// `$scrypt$`; legacy SHA-256 PIN hashes are verified on the fallback path and
// transparently upgraded to scrypt on the next successful verification.
//
// Credit redesign (D-798/D-800/D-804): new cards mint a 16-digit closed-loop
// number (OxSteed-owned prefix 9700, Luhn check digit) instead of a random
// base64 token. The number is stored encrypted (AES-256-GCM) so the owner
// can reveal it after step-up; the hash stays the spend lookup. The 3-digit
// security code is scrypt-hashed with a per-card salt and can only be reset,
// never read back. Legacy base64-credential cards keep working: the hash
// lookup is unchanged, they simply have no encrypted number to reveal.

const crypto = require('crypto');
const util = require('util');
const pool = require('../db');
const logger = require('../utils/logger');
const { encrypt, decrypt } = require('../utils/encryption');
const { AppError } = require('../middleware/errorHandler');
const { withTransaction } = require('../utils/transaction');
const cardSecurity = require('./oxsteedCreditCardSecurity');
const cardAddressShadow = require('../security/creditCardShippingAddressEncryption');
const creditService = require('./oxsteedCreditService');

const {
  CREDIT_CURRENCY,
  MAX_CARD_PIN_ATTEMPTS,
  CARD_PIN_LOCKOUT_MINUTES,
  assertSupportedCreditCurrency,
  assertCreditRailEnabled,
  ensureAccount,
  findCustomerAccount,
  loadAccountEntries,
  normalizeMetadata,
  normalizeString,
  parseAmountCents,
  postJournalTransaction,
  purchaseWithCreditInTransaction,
  formatTransaction,
} = creditService;
const { spendWithCreditInTransaction } = require('./creditSpendAdapter');
const { isScopedIdempotencyKeySpelling } = require('./chatOxsteedCreditPayment');

const ACTIVATION_CODE_TTL_MINUTES = 60 * 24 * 14; // 14 days to receive + activate a physical card
const VIRTUAL_CREDENTIAL_BYTES = 24; // -> 32-char base64url token
const PHYSICAL_ACTIVATION_CODE_LENGTH = 10; // human-typeable, printed on the card carrier
// Private metadata never enters an error response or log. Financial rollback
// must finish before the separate, durable PIN-failure transaction takes locks.
const rejectedPins = new WeakMap();

async function withPersistentPinFailures(operation, context = {}) {
  try { return await operation(); } catch (error) {
    const rejected = rejectedPins.get(error);
    if (!rejected) throw error;
    const result = await withTransaction(pool, async (client) => {
      const { rows } = await client.query('SELECT * FROM oxsteed_credit_cards WHERE id = $1 FOR UPDATE', [rejected.cardId]);
      const card = rows[0];
      // A concurrent reset or retirement must not penalize a new credential.
      if (!card || card.status !== 'active' || card.pin_hash !== rejected.pinHash) return null;
      if (card.pin_locked_until && new Date(card.pin_locked_until).getTime() > Date.now()) return { locked: true, attempts: MAX_CARD_PIN_ATTEMPTS };
      const expiredLock = card.pin_locked_until && new Date(card.pin_locked_until).getTime() <= Date.now();
      const attempts = (expiredLock ? 0 : Number(card.failed_pin_attempts || 0)) + 1;
      const locked = attempts >= MAX_CARD_PIN_ATTEMPTS;
      await client.query(`UPDATE oxsteed_credit_cards SET failed_pin_attempts = $2,
        pin_locked_until = CASE WHEN $3 THEN NOW() + INTERVAL '${CARD_PIN_LOCKOUT_MINUTES} minutes' ELSE NULL END WHERE id = $1`,
      [card.id, attempts, locked]);
      await client.query(`INSERT INTO oxsteed_credit_audit_events
        (action_type,customer_id,resource_type,resource_id,correlation_id,request_ip,after_state)
        VALUES ($1,$2,'credit_card',$3,$4,$5,$6::jsonb)`,
      [locked ? 'credit.card.pin_locked' : 'credit.card.pin_rejected', card.customer_id, card.id,
        normalizeString(context.correlationId,160), context.requestIp || null, JSON.stringify({ attempts, locked })]);
      return { attempts, locked };
    }, 'credit_card_pin_failure');
    if (!result) throw error;
    throw new AppError(result.locked ? 'This card is temporarily locked after incorrect PIN attempts' : 'Incorrect PIN',
      result.locked ? 423 : 401, result.locked ? 'credit_card_pin_locked' : 'credit_card_pin_incorrect',
      { attemptsRemaining: String(Math.max(0, MAX_CARD_PIN_ATTEMPTS - result.attempts)) });
  }
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

// Memory-hard PIN hashing (Item 21). Stored format:
//   $scrypt$N=<N>,r=<r>,p=<p>$<salt hex>$<64-byte key hex>
// The `$scrypt$` prefix marks the new format; anything without it is a legacy
// fast hash verified on the fallback path and upgraded on success.
const scryptAsync = util.promisify(crypto.scrypt);
const CARD_PIN_SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keyLen: 64 };
const SCRYPT_PIN_PREFIX = '$scrypt$';

function isScryptPinHash(pinHash) {
  return typeof pinHash === 'string' && pinHash.startsWith(SCRYPT_PIN_PREFIX);
}

async function hashCardPinScrypt(pin, salt) {
  const key = await scryptAsync(
    String(pin),
    Buffer.from(String(salt), 'hex'),
    CARD_PIN_SCRYPT_PARAMS.keyLen,
    { N: CARD_PIN_SCRYPT_PARAMS.N, r: CARD_PIN_SCRYPT_PARAMS.r, p: CARD_PIN_SCRYPT_PARAMS.p }
  );
  return `${SCRYPT_PIN_PREFIX}N=${CARD_PIN_SCRYPT_PARAMS.N},r=${CARD_PIN_SCRYPT_PARAMS.r},p=${CARD_PIN_SCRYPT_PARAMS.p}$${salt}$${key.toString('hex')}`;
}

async function verifyScryptPinHash(storedHash, pin) {
  try {
    const parts = String(storedHash).split('$');
    if (parts.length !== 5 || parts[1] !== 'scrypt') return false;
    const params = {};
    for (const pair of parts[2].split(',')) {
      const [k, v] = pair.split('=');
      params[k] = Number(v);
    }
    if (!Number.isInteger(params.N) || !Number.isInteger(params.r) || !Number.isInteger(params.p)) return false;
    const salt = Buffer.from(parts[3], 'hex');
    const expected = Buffer.from(parts[4], 'hex');
    if (salt.length === 0 || expected.length === 0) return false;
    const actual = await scryptAsync(String(pin), salt, expected.length, { N: params.N, r: params.r, p: params.p });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function generateCredential() {
  return crypto.randomBytes(VIRTUAL_CREDENTIAL_BYTES).toString('base64url');
}

// Credit redesign (D-798): the closed-loop card number. Prefix 9700 is an
// OxSteed-owned identifier (MII 9, national assignment — never a card-network
// prefix), then 11 random digits and a Luhn check digit. The number is the
// credential: its SHA-256 is the spend lookup, its last 4 are the display.
const CLOSED_LOOP_CARD_PREFIX = '9700';
const CLOSED_LOOP_CARD_LENGTH = 16;

function generateCardNumber() {
  const digits = [];
  const bytes = crypto.randomBytes(CLOSED_LOOP_CARD_LENGTH - CLOSED_LOOP_CARD_PREFIX.length - 1);
  for (let i = 0; i < CLOSED_LOOP_CARD_LENGTH - CLOSED_LOOP_CARD_PREFIX.length - 1; i += 1) {
    digits.push(String(bytes[i] % 10));
  }
  const body = `${CLOSED_LOOP_CARD_PREFIX}${digits.join('')}`;
  return `${body}${creditService.luhnCheckDigit(body)}`;
}

function isClosedLoopCardNumber(value) {
  const normalized = String(value || '');
  return /^\d{16}$/.test(normalized)
    && normalized.startsWith(CLOSED_LOOP_CARD_PREFIX)
    && creditService.isValidLuhn(normalized);
}

function generateSecurityCode() {
  // 3 digits, 100-999: never a leading zero, always typeable.
  return String(crypto.randomInt(100, 1000));
}

async function hashSecurityCode(code) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await hashCardPinScrypt(code, salt);
  return { hash, salt };
}

async function verifySecurityCode(storedHash, code) {
  return verifyScryptPinHash(storedHash, code);
}

// Mint the one-time issuance bundle: the number (returned once), its
// encrypted + hashed forms, and the security code (returned once) with
// its scrypt hash. Nothing here is logged.
async function mintCardCredential() {
  const number = generateCardNumber();
  const securityCode = generateSecurityCode();
  const { hash: securityCodeHash, salt: securityCodeSalt } = await hashSecurityCode(securityCode);
  return {
    number,
    securityCode,
    credentialHash: sha256Hex(number),
    credentialLast4: number.slice(-4),
    credentialEncrypted: encrypt(number, { purpose: 'payout', table: 'oxsteed_credit_cards', column: 'credential_encrypted' }),
    securityCodeHash,
    securityCodeSalt,
  };
}

function generateActivationCode() {
  // Avoid visually ambiguous characters (0/O, 1/I/L) on a physically printed card.
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code = '';
  const bytes = crypto.randomBytes(PHYSICAL_ACTIVATION_CODE_LENGTH);
  for (let i = 0; i < PHYSICAL_ACTIVATION_CODE_LENGTH; i += 1) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return code;
}

function requireCardOwner(actorUserId, customerId) {
  if (!normalizeString(actorUserId, 160) || String(actorUserId) !== String(customerId)) {
    throw new AppError('Only the card owner may perform this action', 403, 'credit_card_actor_required');
  }
}

function requireAdministrativeActor(actorUserId) {
  if (!normalizeString(actorUserId, 160)) {
    throw new AppError('An identified administrator is required', 400, 'credit_card_admin_actor_required');
  }
}

function formatCard(row, { includeIssuedCredential = null, includeIssuedSecurityCode = null, includeActivationCode = null } = {}) {
  if (!row) return null;
  return {
    id: row.id,
    customerId: row.customer_id,
    accountId: String(row.account_id),
    currencyCode: row.account_currency_code || row.currency_code || null,
    cardType: row.card_type,
    status: row.status,
    fulfillmentStatus: row.fulfillment_status,
    hasCredential: Boolean(row.credential_hash),
    credentialLast4: row.credential_last4 || null,
    // Credit redesign (D-798/D-804): a card has a revealable number only
    // when an encrypted credential was stored at issuance; legacy
    // base64-credential cards report false here.
    hasRevealableNumber: Boolean(row.credential_encrypted),
    hasSecurityCode: Boolean(row.security_code_hash),
    dailyLimitCents: row.daily_limit_cents === null || row.daily_limit_cents === undefined
      ? null
      : Number(row.daily_limit_cents),
    merchantTypeLimits: row.merchant_type_limits || null,
    hasPin: Boolean(row.pin_hash),
    pinLocked: Boolean(row.pin_locked_until && new Date(row.pin_locked_until).getTime() > Date.now()),
    nickname: row.nickname || null,
    replacesCardId: row.replaces_card_id || null,
    freezeOrigin: row.freeze_origin || null,
    statusReason: row.status_reason || null,
    foundAt: row.found_at || null,
    replacementStatus: row.replacement_status || null,
    replacementErrorCode: row.replacement_error_code || null,
    issuedAt: row.issued_at || null,
    activatedAt: row.activated_at || null,
    frozenAt: row.frozen_at || null,
    revokedAt: row.revoked_at || null,
    lastUsedAt: row.last_used_at || null,
    expiresAt: row.expires_at || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
    // Returned exactly once, only by the mutation that just minted them.
    ...(includeIssuedCredential ? { credential: includeIssuedCredential } : {}),
    ...(includeIssuedSecurityCode ? { securityCode: includeIssuedSecurityCode } : {}),
    ...(includeActivationCode ? { activationCode: includeActivationCode } : {}),
  };
}

function assertCardMutable(card) {
  if (!card) throw new AppError('Card not found', 404, 'credit_card_not_found');
  if (card.status === 'revoked' || card.status === 'expired') {
    throw new AppError('This card can no longer be changed', 409, 'credit_card_terminal_state');
  }
}

// ---------------------------------------------------------------------------
// Issuance
// ---------------------------------------------------------------------------

// G13R-A1 (D-2087): self-service issuance draws on a funded wallet
// only. The card currency is the participant's funded account
// currency (picker choice validated against the funded set; with no
// choice, the verified-country currency when funded, else the sole
// funded account). Issuance never mints an empty wallet in a
// default currency: with no funded account in the chosen currency
// it refuses and names the currency to top up first. Admin issuance
// keeps its explicit-currency path.
async function resolveCardAccount(client, { customerId, currencyCode, isAdmin }) {
  if (isAdmin) {
    const currency = assertSupportedCreditCurrency(currencyCode || CREDIT_CURRENCY);
    return ensureAccount(client, { accountType: 'customer_wallet', customerId, currencyCode: currency });
  }
  const requested = currencyCode ? assertSupportedCreditCurrency(currencyCode) : null;
  const { rows: funded } = await client.query(
    `SELECT a.* FROM oxsteed_credit_accounts a
       JOIN users owner ON owner.id = a.customer_id
        AND owner.role IN ('customer','helper','helper_pro','broker') AND owner.is_active = TRUE AND owner.deleted_at IS NULL
      WHERE a.account_type = 'customer_wallet' AND a.customer_id = $1
        AND a.status = 'active' AND a.balance_cents > 0
      ORDER BY a.balance_cents DESC, a.currency_code ASC`,
    [customerId]
  );
  let account = requested
    ? funded.find((row) => row.currency_code === requested) || null
    : null;
  if (!requested && funded.length) {
    let homeCurrency = null;
    try {
      const { verifiedCountry } = require('./access/featureRegistry');
      const { currencyForCountry } = require('./creditCurrencyResolver');
      const verified = await verifiedCountry(customerId);
      homeCurrency = currencyForCountry(verified?.country);
    } catch { homeCurrency = null; }
    account = funded.find((row) => row.currency_code === homeCurrency)
      || (funded.length === 1 ? funded[0] : null);
    if (!account) {
      throw new AppError(
        'Choose which funded balance this card should draw on.',
        409,
        'credit_card_currency_choice_required',
        { fundedCurrencies: funded.map((row) => row.currency_code) },
      );
    }
  }
  if (!account) {
    let wanted = requested;
    if (!wanted) {
      try {
        const { verifiedCountry } = require('./access/featureRegistry');
        const { currencyForCountry } = require('./creditCurrencyResolver');
        const verified = await verifiedCountry(customerId);
        wanted = currencyForCountry(verified?.country);
      } catch { wanted = null; }
    }
    throw new AppError(
      wanted
        ? `Add funds to your ${wanted} balance before issuing a card. Cards draw on a funded balance.`
        : 'Add funds to your balance before issuing a card. Cards draw on a funded balance.',
      409,
      'credit_card_no_funded_account',
      { currencyCode: wanted, fundedCurrencies: funded.map((row) => row.currency_code) },
    );
  }
  return account;
}

async function issueVirtualCard({ customerId, currencyCode, nickname, idempotencyKey, actorUserId, correlationId, requestIp, metadata = {}, isAdmin = false, issuanceReason }) {
  if (isAdmin) requireAdministrativeActor(actorUserId);
  else requireCardOwner(actorUserId, customerId);
  const normalizedIdempotencyKey = normalizeString(idempotencyKey, 160);
  if (!normalizedIdempotencyKey) throw new AppError('Idempotency-Key is required to issue a card', 400, 'credit_idempotency_key_required');
  // Currency resolves against the funded set in resolveCardAccount.

  return withTransaction(pool, async (client) => {
    const { rows: existingRows } = await client.query(
      `SELECT * FROM oxsteed_credit_cards WHERE idempotency_key = $1 FOR UPDATE`,
      [normalizedIdempotencyKey]
    );
    if (existingRows[0]) {
      if (String(existingRows[0].customer_id) !== String(customerId)) {
        throw new AppError('Credit idempotency key was already used for a different customer', 409, 'credit_idempotency_conflict');
      }
      return { card: formatCard(existingRows[0]), replayed: true };
    }

    await assertCreditRailEnabled(client);
    const account = await resolveCardAccount(client, { customerId, currencyCode, isAdmin });
    if (account.status !== 'active') {
      throw new AppError('OxSteed Credit account is not active', 409, 'credit_account_inactive');
    }

    // Credit redesign (D-798): the credential is a 16-digit closed-loop
    // number now, stored encrypted (for reveal) and hashed (for spend).
    const minted = await mintCardCredential();

    const { rows } = await client.query(
      `INSERT INTO oxsteed_credit_cards
         (customer_id, account_id, card_type, status, fulfillment_status,
          credential_hash, credential_last4, credential_encrypted,
          security_code_hash, security_code_salt,
          nickname, idempotency_key, issued_by,
          activated_at, metadata)
       VALUES ($1, $2, 'virtual', 'active', 'not_applicable', $3, $4, $5, $6, $7, $8, $9, $10, NOW(), $11::jsonb)
       RETURNING *`,
      [customerId, account.id, minted.credentialHash, minted.credentialLast4, minted.credentialEncrypted,
        minted.securityCodeHash, minted.securityCodeSalt,
        normalizeString(nickname, 80), normalizedIdempotencyKey, actorUserId || null, JSON.stringify({ ...normalizeMetadata(metadata), ...(isAdmin ? { issuedByAdmin: true } : {}) })]
    );

    await client.query(
      `INSERT INTO oxsteed_credit_audit_events
         (action_type, actor_user_id, customer_id, resource_type, resource_id, reason, correlation_id, request_ip, after_state)
       VALUES ('credit.card.issued', $1, $2, 'credit_card', $3, $4, $5, $6, $7::jsonb)`,
      [actorUserId || null, customerId, String(rows[0].id), isAdmin ? normalizeString(issuanceReason, 500) : null, normalizeString(correlationId, 160), requestIp || null, JSON.stringify({ cardType: 'virtual', status: 'active', issuedByAdmin: isAdmin })]
    );

    return { card: formatCard(rows[0], { includeIssuedCredential: minted.number, includeIssuedSecurityCode: minted.securityCode }), replayed: false };
  }, 'credit_card_issue_virtual');
}

// Admin counterpart to issueVirtualCard: an operator (support, fraud recovery,
// a proactive card program, etc.) issues a virtual card directly to a
// customer who has not requested one themselves. Reuses the exact same
// issuance path so limits, currency checks, and idempotency semantics never
// diverge between the two entry points.
function adminIssueVirtualCard({ customerId, currencyCode, nickname, idempotencyKey, actorUserId, correlationId, requestIp, metadata = {}, reason }) {
  return issueVirtualCard({ customerId, currencyCode, nickname, idempotencyKey, actorUserId, correlationId, requestIp, metadata, isAdmin: true, issuanceReason: reason });
}

async function requestPhysicalCard({ customerId, currencyCode, nickname, shippingAddress, idempotencyKey, actorUserId, correlationId, requestIp, metadata = {}, isAdmin = false, issuanceReason }) {
  if (isAdmin) requireAdministrativeActor(actorUserId);
  else requireCardOwner(actorUserId, customerId);
  const normalizedIdempotencyKey = normalizeString(idempotencyKey, 160);
  if (!normalizedIdempotencyKey) throw new AppError('Idempotency-Key is required to request a card', 400, 'credit_idempotency_key_required');
  // Currency resolves against the funded set in resolveCardAccount.
  if (!shippingAddress || typeof shippingAddress !== 'object' || Array.isArray(shippingAddress)) {
    throw new AppError('A shipping address is required for a physical card', 400, 'credit_card_shipping_address_required');
  }

  return withTransaction(pool, async (client) => {
    const { rows: existingRows } = await client.query(
      `SELECT * FROM oxsteed_credit_cards WHERE idempotency_key = $1 FOR UPDATE`,
      [normalizedIdempotencyKey]
    );
    if (existingRows[0]) {
      if (String(existingRows[0].customer_id) !== String(customerId)) {
        throw new AppError('Credit idempotency key was already used for a different customer', 409, 'credit_idempotency_conflict');
      }
      return { card: formatCard(existingRows[0]), replayed: true };
    }

    await assertCreditRailEnabled(client);
    const account = await resolveCardAccount(client, { customerId, currencyCode, isAdmin });
    if (account.status !== 'active') {
      throw new AppError('OxSteed Credit account is not active', 409, 'credit_account_inactive');
    }

    const addressKeys = cardAddressShadow.prepareWriter();
    const { rows } = await client.query(
      `INSERT INTO oxsteed_credit_cards
         (customer_id, account_id, card_type, status, fulfillment_status,
          nickname, shipping_address, idempotency_key, issued_by, metadata)
       VALUES ($1, $2, 'physical', 'pending', 'pending', $3, $4::jsonb, $5, $6, $7::jsonb)
       RETURNING *`,
      [customerId, account.id, normalizeString(nickname, 80), JSON.stringify(shippingAddress), normalizedIdempotencyKey, actorUserId || null, JSON.stringify({ ...normalizeMetadata(metadata), ...(isAdmin ? { issuedByAdmin: true } : {}) })]
    );

    await cardAddressShadow.persistAfterInsert(client, rows[0].id, customerId, addressKeys);

    await client.query(
      `INSERT INTO oxsteed_credit_audit_events
         (action_type, actor_user_id, customer_id, resource_type, resource_id, reason, correlation_id, request_ip, after_state)
       VALUES ('credit.card.requested', $1, $2, 'credit_card', $3, $4, $5, $6, $7::jsonb)`,
      [actorUserId || null, customerId, String(rows[0].id), isAdmin ? normalizeString(issuanceReason, 500) : null, normalizeString(correlationId, 160), requestIp || null, JSON.stringify({ cardType: 'physical', status: 'pending', issuedByAdmin: isAdmin })]
    );

    return { card: formatCard(rows[0]), replayed: false };
  }, 'credit_card_request_physical');
}

// Admin counterpart to requestPhysicalCard: an operator originates a physical
// card on a customer's behalf (e.g. a support-driven replacement, or a
// proactive card program) instead of waiting for the customer to apply.
function adminIssuePhysicalCard({ customerId, currencyCode, nickname, shippingAddress, idempotencyKey, actorUserId, correlationId, requestIp, metadata = {}, reason }) {
  return requestPhysicalCard({ customerId, currencyCode, nickname, shippingAddress, idempotencyKey, actorUserId, correlationId, requestIp, metadata, isAdmin: true, issuanceReason: reason });
}

// Admin/fulfillment-pipeline transition for a physical card: pending -> printed
// -> shipped -> delivered. The activation code is minted once, at the moment
// the card is marked 'printed' (i.e. it is about to be embedded on the
// physical card stock), and is never persisted in raw form.
// A backward move is a correction, not a second lifecycle: it is allowed only
// while the card is still unactivated, so a step marked too early (for
// example shipped before it shipped) can be undone from the admin cards UI.
// Once the customer has activated the card, delivery is a fact and the
// fulfillment status can no longer move backward. Moving back below 'printed'
// invalidates the prematurely minted activation code, so re-printing mints a
// fresh one instead of reusing a code that was already revealed.
async function markCardFulfillment({ cardId, fulfillmentStatus, actorUserId, reason, correlationId, requestIp }) {
  requireAdministrativeActor(actorUserId);
  const nextStatus = normalizeString(fulfillmentStatus, 20);
  const order = ['pending', 'printed', 'shipped', 'delivered'];
  if (!order.includes(nextStatus)) {
    throw new AppError('Invalid fulfillment status', 400, 'credit_card_fulfillment_status_invalid');
  }

  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(`SELECT * FROM oxsteed_credit_cards WHERE id = $1 FOR UPDATE`, [cardId]);
    const card = rows[0];
    assertCardMutable(card);
    if (card.card_type !== 'physical') {
      throw new AppError('Only physical cards have a fulfillment lifecycle', 409, 'credit_card_not_physical');
    }
    const isBackward = order.indexOf(nextStatus) < order.indexOf(card.fulfillment_status);
    if (isBackward && card.status === 'active') {
      throw new AppError('Fulfillment cannot move backward after the card is activated', 409, 'credit_card_fulfillment_activated');
    }

    let rawActivationCode = null;
    const setClauses = ['fulfillment_status = $2'];
    const values = [cardId, nextStatus];
    if (isBackward && nextStatus === 'pending' && order.indexOf(card.fulfillment_status) >= order.indexOf('printed')) {
      setClauses.push('activation_code_hash = NULL');
      setClauses.push('activation_code_expires_at = NULL');
      setClauses.push('credential_last4 = NULL');
    }
    if (nextStatus === 'printed' && !card.activation_code_hash) {
      rawActivationCode = generateActivationCode();
      setClauses.push(`activation_code_hash = $${values.length + 1}`);
      values.push(sha256Hex(rawActivationCode));
      setClauses.push(`activation_code_expires_at = NOW() + INTERVAL '${ACTIVATION_CODE_TTL_MINUTES} minutes'`);
      setClauses.push(`credential_last4 = $${values.length + 1}`);
      values.push(rawActivationCode.slice(-4));
    }

    const { rows: updatedRows } = await client.query(
      `UPDATE oxsteed_credit_cards SET ${setClauses.join(', ')} WHERE id = $1 RETURNING *`,
      values
    );

    await client.query(
      `INSERT INTO oxsteed_credit_audit_events
         (action_type, actor_user_id, customer_id, resource_type, resource_id, reason, correlation_id, request_ip, before_state, after_state)
       VALUES ('credit.card.fulfillment_updated', $1, $2, 'credit_card', $3, $4, $5, $6, $7::jsonb, $8::jsonb)`,
      [actorUserId, card.customer_id, String(cardId), normalizeString(reason, 500), normalizeString(correlationId, 160), requestIp || null,
        JSON.stringify({ fulfillmentStatus: card.fulfillment_status }), JSON.stringify({ fulfillmentStatus: nextStatus })]
    );

    return { card: formatCard(updatedRows[0], { includeActivationCode: rawActivationCode }) };
  }, 'credit_card_fulfillment_update');
}

async function activatePhysicalCard(args) {
  const { cardId, customerId, activationCode, actorUserId, correlationId, requestIp } = args;
  requireCardOwner(actorUserId, customerId);
  const normalizedCode = normalizeString(activationCode, 40)?.toUpperCase();

  return cardSecurity.runVerified(args, 'activate', async (client) => {
    const { rows } = await client.query(`SELECT * FROM oxsteed_credit_cards WHERE id = $1 AND customer_id = $2 FOR UPDATE`, [cardId, customerId]);
    const card = rows[0];
    if (!card) throw new AppError('Card not found', 404, 'credit_card_not_found');
    if (card.card_type !== 'physical' && !(card.card_type === 'virtual' && card.replaces_card_id)) {
      throw new AppError('This card does not require activation', 409, 'credit_card_not_physical');
    }
    if (card.status === 'active') return { card: formatCard(card), replayed: true };
    if (card.status !== 'pending') throw new AppError('This card can no longer be activated', 409, 'credit_card_terminal_state');
    if (card.card_type === 'physical' && !normalizedCode) throw new AppError('An activation code is required', 400, 'credit_card_activation_code_required');
    if (card.card_type === 'physical' && !card.activation_code_hash) throw new AppError('This card has not been printed yet', 409, 'credit_card_not_printed');
    if (card.activation_code_expires_at && new Date(card.activation_code_expires_at).getTime() < Date.now()) {
      throw new AppError('The activation code has expired; request a replacement card', 410, 'credit_card_activation_expired');
    }
    if (card.card_type === 'physical' && sha256Hex(normalizedCode) !== card.activation_code_hash) {
      throw new AppError('Invalid activation code', 401, 'credit_card_activation_code_invalid');
    }

    // Mint the real spend credential only at activation, once the customer has
    // physically received the card and proven it via the printed code.
    // Credit redesign (D-798): the credential is the 16-digit closed-loop
    // number, stored encrypted (for reveal) and hashed (for spend).
    const minted = await mintCardCredential();
    const { rows: updatedRows } = await client.query(
      `UPDATE oxsteed_credit_cards
          SET status = 'active', fulfillment_status = CASE WHEN card_type = 'physical' THEN 'delivered' ELSE fulfillment_status END,
              activated_at = NOW(), credential_hash = $2, credential_last4 = $3,
              credential_encrypted = $4, security_code_hash = $5, security_code_salt = $6,
              activation_code_hash = NULL, activation_code_expires_at = NULL
        WHERE id = $1
        RETURNING *`,
      [cardId, minted.credentialHash, minted.credentialLast4, minted.credentialEncrypted, minted.securityCodeHash, minted.securityCodeSalt]
    );

    await client.query(
      `INSERT INTO oxsteed_credit_audit_events
         (action_type, actor_user_id, customer_id, resource_type, resource_id, correlation_id, request_ip, after_state)
       VALUES ('credit.card.activated', $1, $2, 'credit_card', $3, $4, $5, $6::jsonb)`,
      [actorUserId, customerId, String(cardId), normalizeString(correlationId, 160), requestIp || null, JSON.stringify({ status: 'active' })]
    );

    return { card: formatCard(updatedRows[0], { includeIssuedCredential: minted.number, includeIssuedSecurityCode: minted.securityCode }), replayed: false };
  });
}

// ---------------------------------------------------------------------------
// Lifecycle: freeze / unfreeze / report lost / reissue / revoke
// ---------------------------------------------------------------------------

async function transitionCardStatus({ cardId, customerId, actorUserId, targetStatus, allowedFrom, reason, correlationId, requestIp, isAdmin = false, requestReplacement = false }) {
  if (isAdmin) requireAdministrativeActor(actorUserId);
  else requireCardOwner(actorUserId, customerId);

  const result = await withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM oxsteed_credit_cards WHERE id = $1 ${isAdmin ? '' : 'AND customer_id = $2'} FOR UPDATE`,
      isAdmin ? [cardId] : [cardId, customerId]
    );
    const card = rows[0];
    if (!card) throw new AppError('Card not found', 404, 'credit_card_not_found');
    if (card.status === targetStatus) {
      if (requestReplacement) await client.query(`INSERT INTO oxsteed_credit_card_replacement_requests
        (retired_card_id, customer_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [cardId, card.customer_id]);
      return { card: formatCard(card), replayed: true };
    }
    if (!allowedFrom.includes(card.status)) {
      throw new AppError(`Card cannot move from ${card.status} to ${targetStatus}`, 409, 'credit_card_transition_invalid');
    }

    const timestampColumn = { frozen: 'frozen_at', revoked: 'revoked_at' }[targetStatus];
    const { rows: updatedRows } = await client.query(
      `UPDATE oxsteed_credit_cards
          SET status = $2::text${timestampColumn ? `, ${timestampColumn} = NOW()` : ''},
              freeze_origin = CASE WHEN $2::text = 'frozen' THEN $3::text ELSE freeze_origin END,
              status_reason = $4::text
        WHERE id = $1
        RETURNING *`,
      [cardId, targetStatus, isAdmin ? 'admin' : 'customer', normalizeString(reason, 500)]
    );

    await client.query(
      `INSERT INTO oxsteed_credit_audit_events
         (action_type, actor_user_id, customer_id, resource_type, resource_id, reason, correlation_id, request_ip, before_state, after_state)
       VALUES ($1, $2, $3, 'credit_card', $4, $5, $6, $7, $8::jsonb, $9::jsonb)`,
      [`credit.card.${targetStatus}`, actorUserId || null, card.customer_id, String(cardId), normalizeString(reason, 500), normalizeString(correlationId, 160), requestIp || null,
        JSON.stringify({ status: card.status }), JSON.stringify({ status: targetStatus })]
    );

    if (requestReplacement) await client.query(`INSERT INTO oxsteed_credit_card_replacement_requests
      (retired_card_id, customer_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [cardId, card.customer_id]);

    return { card: formatCard(updatedRows[0]), replayed: false };
  }, `credit_card_transition_${targetStatus}`);

  // D-362/D-363: a platform-initiated suspension confirms to the customer
  // after the status transaction commits. Best-effort, like the dispute
  // notices: a failed send is logged and never blocks the transition.
  // Customer-initiated transitions (freeze, lost/stolen) send nothing.
  if (isAdmin && !result.replayed && (targetStatus === 'frozen' || targetStatus === 'revoked')) {
    const transitionedAt = result.card?.frozenAt || result.card?.revokedAt || null;
    await notifyCardSuspensionCustomer({
      customerId: result.card.customerId, cardId, targetStatus, reason, transitionedAt,
    });
  }
  return result;
}

// D-362: the suspension confirmation. Two literal types (the catalog-sync
// test classifies ternary send sites by branch, so both must be cataloged).
// The idempotency key binds the card, the action, and the transition
// timestamp, so a freeze/unfreeze/freeze cycle notifies twice while a
// retry of the same transition replays silently.
async function notifyCardSuspensionCustomer({ customerId, cardId, targetStatus, reason, transitionedAt }) {
  try {
    const { sendNotification } = require('./notificationService');
    const transitionMillis = transitionedAt ? new Date(transitionedAt).getTime() : Date.now();
    const result = await sendNotification({
      userId: customerId,
      type: targetStatus === 'revoked' ? 'credit_card_revoked' : 'credit_card_frozen',
      ...(reason ? { body: `Reason: ${normalizeString(reason, 500)}` } : {}),
      data: { card_id: String(cardId), card_status: targetStatus },
      action_url: '/oxsteed-credit/cards',
      idempotencyKey: `credit-card:${cardId}:${targetStatus}:${Number.isFinite(transitionMillis) ? transitionMillis : Date.now()}`,
    });
    if (result?.success === false) {
      logger.warn('Credit card suspension notification not delivered', { cardId, targetStatus, reason: result.reason || null });
    }
  } catch (err) {
    logger.warn('Credit card suspension notification failed', { cardId, targetStatus, error: err.message });
  }
}

function freezeCard(args) {
  return transitionCardStatus({ ...args, targetStatus: 'frozen', allowedFrom: ['active'] });
}

// D-363: the platform freeze. No admin freeze endpoint existed before
// this slice (only admin revoke); this is the platform counterpart to the
// customer freeze, so a platform freeze is possible at all and the 665
// freeze notice can fire. freeze_origin records 'admin' via
// transitionCardStatus, so the customer-only unfreeze guard holds.
function adminFreezeCard(args) {
  return transitionCardStatus({ ...args, targetStatus: 'frozen', allowedFrom: ['active'], isAdmin: true });
}

function unfreezeCard(args) {
  return cardSecurity.runVerified(args, 'unfreeze', async client => {
    const { rows } = await client.query(`UPDATE oxsteed_credit_cards SET status = 'active', freeze_origin = NULL, status_reason = NULL
      WHERE id = $1 AND customer_id = $2 AND status = 'frozen' AND freeze_origin = 'customer' RETURNING *`, [args.cardId, args.customerId]);
    if (!rows[0]) throw new AppError('This card cannot be unfrozen.', 409, 'credit_card_transition_invalid');
    await client.query(`INSERT INTO oxsteed_credit_audit_events
      (action_type, actor_user_id, customer_id, resource_type, resource_id, reason, correlation_id, request_ip, before_state, after_state)
      VALUES ('credit.card.active', $1, $1, 'credit_card', $2, $3, $4, $5, '{"status":"frozen"}', '{"status":"active"}')`,
    [args.customerId, args.cardId, normalizeString(args.reason, 500), args.correlationId || null, args.requestIp || null]);
    return { card: formatCard(rows[0]), replayed: false };
  });
}

function revokeCard(args) {
  return transitionCardStatus({ ...args, targetStatus: 'revoked', allowedFrom: ['pending', 'active', 'frozen'], isAdmin: true });
}

// Retire first. Replacement is durable, separately retried, and requires
// fresh verification before it becomes usable. Never roll back retirement
// because issuance or downstream notification failed.
async function reportCardLostOrStolen({ cardId, customerId, status = 'lost', actorUserId, reason, correlationId, requestIp, issueReplacement = true }) {
  requireCardOwner(actorUserId, customerId);
  if (!['lost', 'stolen'].includes(status)) {
    throw new AppError('Status must be lost or stolen', 400, 'credit_card_report_status_invalid');
  }

  const { card: retiredCard } = await transitionCardStatus({
    cardId, customerId, actorUserId, targetStatus: status, allowedFrom: ['pending', 'active', 'frozen'], reason, correlationId, requestIp, requestReplacement: issueReplacement,
  });

  if (!issueReplacement) return { retiredCard, replacementCard: null };

  return { retiredCard, replacementCard: null, replacementPending: true };
}

// ---------------------------------------------------------------------------
// PIN management (required before a card can be used for kiosk cash-out)
// ---------------------------------------------------------------------------

async function setCardPin(args) {
  const { cardId, customerId, pin, currentPin, actorUserId, correlationId, requestIp } = args;
  requireCardOwner(actorUserId, customerId);
  const normalizedPin = normalizeString(pin, 12);
  if (!normalizedPin || !/^\d{4,8}$/.test(normalizedPin)) {
    throw new AppError('PIN must be 4-8 digits', 400, 'credit_card_pin_invalid');
  }

  return withPersistentPinFailures(() => cardSecurity.runVerified(args, 'pin_set', async (client) => {
    const { rows } = await client.query(`SELECT * FROM oxsteed_credit_cards WHERE id = $1 AND customer_id = $2 FOR UPDATE`, [cardId, customerId]);
    const card = rows[0];
    assertCardMutable(card);
    if (card.status !== 'active') throw new AppError('Only an active card can have a PIN set', 409, 'credit_card_not_active');
    if (card.pin_hash && args.resetPin !== true) {
      // Changing an existing PIN requires proving knowledge of the current
      // one unless the caller explicitly chose the freshly verified reset
      // flow. Both paths are protected by the action-bound step-up above.
      const normalizedCurrentPin = normalizeString(currentPin, 12);
      if (!normalizedCurrentPin) throw new AppError('The current PIN is required to change the card PIN', 400, 'credit_card_current_pin_required');
      await verifyCardPin(client, card, normalizedCurrentPin);
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const pinHash = await hashCardPinScrypt(normalizedPin, salt);
    const { rows: updatedRows } = await client.query(
      `UPDATE oxsteed_credit_cards
          SET pin_hash = $2, pin_salt = $3, failed_pin_attempts = 0, pin_locked_until = NULL
        WHERE id = $1
        RETURNING *`,
      [cardId, pinHash, salt]
    );

    await client.query(
      `INSERT INTO oxsteed_credit_audit_events (action_type, actor_user_id, customer_id, resource_type, resource_id, correlation_id, request_ip)
       VALUES ('credit.card.pin_set', $1, $2, 'credit_card', $3, $4, $5)`,
      [actorUserId, customerId, String(cardId), normalizeString(correlationId, 160), requestIp || null]
    );

    return { card: formatCard(updatedRows[0]) };
  }), args);
}

// ---------------------------------------------------------------------------
// Credit redesign (D-798/D-799/D-800/D-804): reveal, security-code reset,
// and spend limits. All three ride the card-security step-up (password +
// optional TOTP + emailed code) and notify the owner on every success.
// ---------------------------------------------------------------------------

// One notification shape for the three card actions, mirroring the
// suspension notice: best-effort, never fails the action, idempotency
// keyed per card + type + second so a retry replays silently.
async function notifyCardActionCustomer({ customerId, cardId, type, data = {} }) {
  try {
    const { sendNotification } = require('./notificationService');
    const result = await sendNotification({
      userId: customerId,
      type,
      data: { card_id: String(cardId), ...data },
      action_url: '/oxsteed-credit/cards',
      idempotencyKey: `credit-card:${cardId}:${type}:${Math.floor(Date.now() / 1000)}`,
    });
    if (result?.success === false) {
      logger.warn('Credit card action notification not delivered', { cardId, type, reason: result.reason || null });
    }
  } catch (err) {
    logger.warn('Credit card action notification failed', { cardId, type, error: err.message });
  }
}

// Reveal the full 16-digit number. The number is decryptable only for
// cards issued (or activated) after the closed-loop migration; legacy
// base64-credential cards have no encrypted number and get a 409 with a
// reissue affordance instead of a number. The number is returned once:
// the step-up replay store strips it, so a retried request reports
// replayed and the client must start a fresh reveal.
async function revealCard(args) {
  const { cardId, customerId, actorUserId, correlationId, requestIp } = args;
  requireCardOwner(actorUserId, customerId);

  return cardSecurity.runVerified(args, 'reveal', async (client) => {
    const { rows } = await client.query(`SELECT * FROM oxsteed_credit_cards WHERE id = $1 AND customer_id = $2 FOR UPDATE`, [cardId, customerId]);
    const card = rows[0];
    if (!card) throw new AppError('Card not found', 404, 'credit_card_not_found');
    if (card.status !== 'active') throw new AppError('Only an active card can be revealed', 409, 'credit_card_not_active');
    if (!card.credential_encrypted) {
      throw new AppError('This card was issued before revealable numbers; request a replacement card to get a number you can view', 409, 'credit_card_reveal_unavailable');
    }
    let number;
    try {
      number = decrypt(card.credential_encrypted, { purpose: 'payout', table: 'oxsteed_credit_cards', column: 'credential_encrypted' });
    } catch {
      throw new AppError('This card number cannot be revealed right now', 503, 'credit_card_reveal_unavailable');
    }
    if (!isClosedLoopCardNumber(number)) {
      throw new AppError('This card number cannot be revealed right now', 503, 'credit_card_reveal_unavailable');
    }
    await client.query(
      `INSERT INTO oxsteed_credit_audit_events (action_type, actor_user_id, customer_id, resource_type, resource_id, correlation_id, request_ip)
       VALUES ('credit.card.revealed', $1, $2, 'credit_card', $3, $4, $5)`,
      [actorUserId, customerId, String(cardId), normalizeString(correlationId, 160), requestIp || null]
    );
    await notifyCardActionCustomer({ customerId, cardId, type: 'credit_card_revealed' });
    return { card: formatCard(card), cardNumber: number };
  });
}

// Reset the 3-digit security code. The code is hashed only, so a reset
// mints a fresh one and returns it once; the old code stops working.
async function resetCardSecurityCode(args) {
  const { cardId, customerId, actorUserId, correlationId, requestIp } = args;
  requireCardOwner(actorUserId, customerId);

  return cardSecurity.runVerified(args, 'security_code_reset', async (client) => {
    const { rows } = await client.query(`SELECT * FROM oxsteed_credit_cards WHERE id = $1 AND customer_id = $2 FOR UPDATE`, [cardId, customerId]);
    const card = rows[0];
    assertCardMutable(card);
    if (card.status !== 'active') throw new AppError('Only an active card can have its security code reset', 409, 'credit_card_not_active');
    const securityCode = generateSecurityCode();
    const { hash, salt } = await hashSecurityCode(securityCode);
    const { rows: updatedRows } = await client.query(
      `UPDATE oxsteed_credit_cards SET security_code_hash = $2, security_code_salt = $3 WHERE id = $1 RETURNING *`,
      [cardId, hash, salt]
    );
    await client.query(
      `INSERT INTO oxsteed_credit_audit_events (action_type, actor_user_id, customer_id, resource_type, resource_id, correlation_id, request_ip)
       VALUES ('credit.card.security_code_reset', $1, $2, 'credit_card', $3, $4, $5)`,
      [actorUserId, customerId, String(cardId), normalizeString(correlationId, 160), requestIp || null]
    );
    await notifyCardActionCustomer({ customerId, cardId, type: 'credit_card_security_code_reset' });
    return { card: formatCard(updatedRows[0]), securityCode };
  });
}

const MERCHANT_TYPE_LIMIT_KEYS = Object.freeze(['pickup', 'dine_in', 'delivery']);

function normalizeMerchantTypeLimits(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new AppError('Merchant-type limits must be an object keyed by order type', 400, 'credit_card_limits_invalid');
  }
  const limits = {};
  for (const [key, cents] of Object.entries(value)) {
    if (!MERCHANT_TYPE_LIMIT_KEYS.includes(key)) {
      throw new AppError(`Unknown merchant-type limit: ${key}`, 400, 'credit_card_limits_invalid');
    }
    if (cents === null || cents === undefined) continue;
    const parsed = Number(cents);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      throw new AppError('Merchant-type limits must be positive whole cents', 400, 'credit_card_limits_invalid');
    }
    limits[key] = parsed;
  }
  return Object.keys(limits).length ? limits : null;
}

function normalizeDailyLimit(value) {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new AppError('The daily limit must be positive whole cents', 400, 'credit_card_limits_invalid');
  }
  return parsed;
}

// Set (or clear, with null) the card's daily spend limit and per-order-type
// limits. Limits are enforced at kiosk redeem and cash-out; clearing a limit
// removes its cap. The limits ride the step-up payload hash, so a replay
// with different limits is an idempotency conflict, not a silent overwrite.
async function setCardLimits(args) {
  const { cardId, customerId, actorUserId, correlationId, requestIp } = args;
  requireCardOwner(actorUserId, customerId);
  const limits = args.limits || {};
  const dailyLimitCents = normalizeDailyLimit(limits.dailyLimitCents ?? limits.daily_limit_cents);
  const merchantTypeLimits = normalizeMerchantTypeLimits(limits.merchantTypeLimits ?? limits.merchant_type_limits);

  return cardSecurity.runVerified(args, 'limits_set', async (client) => {
    const { rows } = await client.query(`SELECT * FROM oxsteed_credit_cards WHERE id = $1 AND customer_id = $2 FOR UPDATE`, [cardId, customerId]);
    const card = rows[0];
    assertCardMutable(card);
    if (card.status !== 'active') throw new AppError('Only an active card can have limits set', 409, 'credit_card_not_active');
    const { rows: updatedRows } = await client.query(
      `UPDATE oxsteed_credit_cards SET daily_limit_cents = $2, merchant_type_limits = $3::jsonb WHERE id = $1 RETURNING *`,
      [cardId, dailyLimitCents, merchantTypeLimits ? JSON.stringify(merchantTypeLimits) : null]
    );
    await client.query(
      `INSERT INTO oxsteed_credit_audit_events (action_type, actor_user_id, customer_id, resource_type, resource_id, correlation_id, request_ip, after_state)
       VALUES ('credit.card.limits_updated', $1, $2, 'credit_card', $3, $4, $5, $6::jsonb)`,
      [actorUserId, customerId, String(cardId), normalizeString(correlationId, 160), requestIp || null,
        JSON.stringify({ dailyLimitCents, merchantTypeLimits })]
    );
    await notifyCardActionCustomer({ customerId, cardId, type: 'credit_card_limits_updated' });
    return { card: formatCard(updatedRows[0]) };
  });
}

// Per-card spend limits, enforced at redeem and cash-out (D-799). The
// caller holds the card row FOR UPDATE, so concurrent spends on the same
// card serialize here. The daily limit counts every posted card spend
// today (kiosk purchases + cash-outs); a merchant-type limit counts only
// today's purchases of that order type (the order type rides the purchase
// metadata). Cash-outs carry no order type, so only the daily limit
// applies to them.
async function assertWalletCurrency(client, card, currencyCode) {
  const { rows: [wallet] } = await client.query(
    `SELECT currency_code FROM oxsteed_credit_accounts
      WHERE id=$1 AND customer_id=$2 AND account_type='customer_wallet' AND status='active'`,
    [card.account_id, card.customer_id]);
  if (!wallet || !currencyCode || wallet.currency_code !== String(currencyCode).trim().toUpperCase()) {
    throw new AppError('Card and sale currencies must match', 409, 'credit_currency_mismatch');
  }
}

async function assertCardSpendLimits(client, card, { amountCents, orderType = null, currencyCode = CREDIT_CURRENCY } = {}) {
  const amount = parseAmountCents(amountCents, 'amountCents', currencyCode);
  const normalizedOrderType = normalizeString(orderType, 40)?.toLowerCase() || null;
  const dailyLimit = card.daily_limit_cents === null || card.daily_limit_cents === undefined
    ? null
    : Number(card.daily_limit_cents);
  const merchantLimits = card.merchant_type_limits || null;
  const merchantLimit = normalizedOrderType && merchantLimits && merchantLimits[normalizedOrderType] !== undefined
    ? Number(merchantLimits[normalizedOrderType])
    : null;
  if (dailyLimit === null && merchantLimit === null) return;
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(t.amount_cents), 0)::int AS total_cents,
            COALESCE(SUM(CASE WHEN t.transaction_type = 'purchase' AND t.metadata->>'orderType' = $2 THEN t.amount_cents ELSE 0 END), 0)::int AS type_cents
       FROM oxsteed_credit_transactions t
      WHERE t.status = 'posted'
        AND t.transaction_type IN ('purchase', 'cash_out')
        AND t.metadata->>'cardId' = $1
        AND t.created_at >= CURRENT_DATE`,
    [String(card.id), normalizedOrderType]
  );
  const spentToday = Number(rows[0]?.total_cents || 0);
  const spentTypeToday = Number(rows[0]?.type_cents || 0);
  if (dailyLimit !== null && spentToday + amount > dailyLimit) {
    throw new AppError('This card has reached its daily spend limit', 409, 'credit_card_daily_limit_exceeded', {
      spentTodayCents: String(spentToday),
      requestedCents: String(amount),
      dailyLimitCents: String(dailyLimit),
    });
  }
  if (merchantLimit !== null && spentTypeToday + amount > merchantLimit) {
    throw new AppError(`This card has reached its ${normalizedOrderType} spend limit for today`, 409, 'credit_card_merchant_type_limit_exceeded', {
      spentTodayCents: String(spentTypeToday),
      requestedCents: String(amount),
      merchantTypeLimitCents: String(merchantLimit),
      orderType: normalizedOrderType,
    });
  }
}

async function verifyCardPin(client, card, pin) {
  if (!card.pin_hash || !card.pin_salt) {
    throw new AppError('This card has no PIN configured; set a PIN before cashing out', 409, 'credit_card_pin_not_set');
  }
  if (card.pin_locked_until && new Date(card.pin_locked_until).getTime() > Date.now()) {
    throw new AppError('This card is temporarily locked after too many incorrect PIN attempts', 423, 'credit_card_pin_locked');
  }
  const normalizedPin = normalizeString(pin, 12);
  let matched = false;
  if (normalizedPin && card.pin_hash) {
    if (isScryptPinHash(card.pin_hash)) {
      matched = await verifyScryptPinHash(card.pin_hash, normalizedPin);
    } else if (card.pin_salt) {
      // Legacy fast hash: verify on the fallback path, then transparently
      // upgrade the stored hash to memory-hard scrypt.
      matched = sha256Hex(`${card.pin_salt}:${normalizedPin}`) === card.pin_hash;
      if (matched) {
        const newSalt = crypto.randomBytes(16).toString('hex');
        const upgradedHash = await hashCardPinScrypt(normalizedPin, newSalt);
        await client.query(
          `UPDATE oxsteed_credit_cards SET pin_hash = $2, pin_salt = $3 WHERE id = $1`,
          [card.id, upgradedHash, newSalt]
        );
      }
    }
  }
  if (matched) {
    if (card.failed_pin_attempts > 0) {
      await client.query(`UPDATE oxsteed_credit_cards SET failed_pin_attempts = 0, pin_locked_until = NULL WHERE id = $1`, [card.id]);
    }
    return;
  }
  const error = new AppError('Incorrect PIN', 401, 'credit_card_pin_incorrect');
  rejectedPins.set(error, { cardId: card.id, pinHash: card.pin_hash });
  throw error;
}

// ---------------------------------------------------------------------------
// Credential resolution (shared by redemption and cash-out)
// ---------------------------------------------------------------------------

async function resolveCardByCredential(client, rawCredential) {
  const normalized = normalizeString(rawCredential, 200);
  if (!normalized) throw new AppError('A card credential is required', 400, 'credit_card_credential_required');
  const { rows } = await client.query(
    `SELECT c.*,
            (owner.is_active = TRUE AND owner.deleted_at IS NULL) AS owner_is_active,
            (COALESCE(owner.is_suspended, FALSE)
              AND (owner.suspended_until IS NULL OR owner.suspended_until > NOW())) AS owner_is_suspended,
            COALESCE(owner.is_restricted, FALSE) AS owner_is_restricted
       FROM oxsteed_credit_cards c
       JOIN users owner ON owner.id = c.customer_id
      WHERE c.credential_hash = $1
      FOR UPDATE OF c`,
    [sha256Hex(normalized)]
  );
  const card = rows[0];
  if (!card) throw new AppError('Card not recognized', 404, 'credit_card_not_found');
  // The kiosk has no customer session, so this is the one spend flow where
  // the card lookup must enforce the customer status gate itself.
  if (!card.owner_is_active) throw new AppError('This card belongs to a deactivated customer account', 403, 'credit_card_customer_inactive');
  // Kiosk review: a suspended or restricted account cannot spend through a
  // session (authenticate/optionalAuth refuse it), so its card cannot either.
  if (card.owner_is_suspended || card.owner_is_restricted) {
    throw new AppError('This card belongs to an account that cannot make payments right now', 403, 'credit_card_customer_blocked');
  }
  if (card.status === 'frozen') throw new AppError('This card is frozen', 409, 'credit_card_frozen');
  if (card.status !== 'active') throw new AppError('This card is not active', 409, 'credit_card_inactive');
  if (card.expires_at && new Date(card.expires_at).getTime() < Date.now()) {
    throw new AppError('This card has expired', 410, 'credit_card_expired');
  }
  return card;
}

// Lightweight card identity for idempotent-replay binding: no status gate,
// so a legitimate retry of a completed cash-out still replays after the
// card's status changed.
async function resolveCardIdentityByCredential(client, rawCredential) {
  const normalized = normalizeString(rawCredential, 200);
  if (!normalized) throw new AppError('A card credential is required', 400, 'credit_card_credential_required');
  const { rows } = await client.query(
    `SELECT id, customer_id FROM oxsteed_credit_cards WHERE credential_hash = $1`,
    [sha256Hex(normalized)]
  );
  if (!rows[0]) throw new AppError('Card not recognized', 404, 'credit_card_not_found');
  return rows[0];
}

async function assertCardOwnerIsActive(client, customerId) {
  const { rows } = await client.query(`SELECT is_active, deleted_at FROM users WHERE id = $1`, [customerId]);
  if (!rows[0] || rows[0].is_active !== true || rows[0].deleted_at) {
    throw new AppError('This card belongs to a deactivated customer account', 403, 'credit_card_customer_inactive');
  }
}

async function listCustomerCards(customerId) {
  const { rows } = await pool.query(
    `SELECT c.*, a.currency_code AS account_currency_code, r.status AS replacement_status, r.last_error_code AS replacement_error_code
      FROM oxsteed_credit_cards c
      LEFT JOIN oxsteed_credit_accounts a ON a.id = c.account_id
      LEFT JOIN oxsteed_credit_card_replacement_requests r ON r.retired_card_id = c.id
      WHERE c.customer_id = $1 ORDER BY c.created_at DESC`,
    [customerId]
  );
  return rows.map((row) => formatCard(row));
}

async function adminListCards({ customerId, status, cardType, limit = 50, offset = 0 } = {}) {
  const conditions = [];
  const values = [];
  if (customerId) { values.push(customerId); conditions.push(`c.customer_id = $${values.length}`); }
  if (status) { values.push(status); conditions.push(`c.status = $${values.length}`); }
  if (cardType) { values.push(cardType); conditions.push(`c.card_type = $${values.length}`); }
  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  values.push(Math.min(Math.max(Number(limit) || 50, 1), 200));
  values.push(Math.max(Number(offset) || 0, 0));
  const { rows } = await pool.query(
    `SELECT c.*, r.status AS replacement_status, r.last_error_code AS replacement_error_code
     FROM oxsteed_credit_cards c LEFT JOIN oxsteed_credit_card_replacement_requests r ON r.retired_card_id = c.id
     ${whereClause} ORDER BY c.created_at DESC, c.id DESC LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values
  );
  return rows.map((row) => formatCard(row));
}

// ---------------------------------------------------------------------------
// Redemption at a partner restaurant (spend) -- delegates entirely to the
// existing, fully-verified purchase pipeline; the card is only how the
// customer is identified.
// ---------------------------------------------------------------------------

// Kiosk redeem journal key scoping (fix12 B, key planting): the
// journal idempotency namespace is global and the raw device key
// was forwarded into it, so any device/customer could plant a
// deterministic internal key (food-order:<id>:oxsteed-credit) or a
// common device key and block or phantom-replay another device's
// redemption. The journal key is scoped by device + partner +
// customer and carries only sha256(redeem|device|partner|customer|
// rawKey), mirroring fix10 station / fix11 boost scoping: the same
// raw key executes independently per device, partner and customer,
// and a crafted raw key spelling another operation's scoped key
// hashes into a different key.
function kioskRedeemJournalKey(deviceId, partnerId, customerId, rawKey) {
  const digest = crypto.createHash('sha256')
    .update(`redeem|${String(deviceId).toLowerCase()}|${String(partnerId).toLowerCase()}|${String(customerId).toLowerCase()}|${String(rawKey)}`)
    .digest('hex');
  return `kiosk-op:redeem:${digest}`;
}

async function kioskJournalRowByKey(client, idempotencyKey) {
  const { rows } = await client.query(
    `SELECT t.*, debit.customer_id AS debit_customer_id
       FROM oxsteed_credit_transactions t
       JOIN oxsteed_credit_accounts debit ON debit.id = t.debit_account_id
      WHERE t.idempotency_key = $1
      LIMIT 1`,
    [idempotencyKey],
  );
  return rows[0] || null;
}

// 'ours' only when the row is verifiably this redemption: purchase,
// credit_kiosk_redemption reference naming this device, this
// customer on the debit side, this partner, this amount. Identity
// match with a different amount is a conflict (the same operation
// identity must never move a second, different amount); anything
// else is another operation's row and is ignored, never a block.
function classifyKioskRedeemJournal(row, { deviceId, partnerId, customerId, accountId, currencyCode, amountCents }) {
  if (!row) return 'none';
  if (row.transaction_type !== 'purchase' || row.reference_type !== 'credit_kiosk_redemption') return 'other';
  if (String(row.reference_id) !== String(deviceId)) return 'other';
  if (String(row.debit_customer_id).toLowerCase() !== String(customerId).toLowerCase()) return 'other';
  if (String(row.partner_id).toLowerCase() !== String(partnerId).toLowerCase()) return 'other';
  if (row.status !== 'posted') return 'conflict';
  if (Number(row.amount_cents) !== Number(amountCents) || row.currency_code !== currencyCode
      || String(row.debit_account_id) !== String(accountId)) return 'conflict';
  return 'ours';
}

async function redeemCardAtPartner({ credential, pin, partnerId, deviceId = null, amountCents, currencyCode = null, idempotencyKey, orderType, category, categories, menuItemId, menuItemIds, city, state, postalCode, country, referenceType = 'credit_kiosk_redemption', referenceId, correlationId, requestIp, description, actorType = 'kiosk', metadata = {} }) {
  const amount = parseAmountCents(amountCents, 'amountCents', currencyCode);
  const normalizedIdempotencyKey = normalizeString(idempotencyKey, 160);
  if (!normalizedIdempotencyKey) throw new AppError('Idempotency-Key is required to redeem a card', 400, 'credit_idempotency_key_required');
  const normalizedPin = normalizeString(pin, 12);
  if (!normalizedPin) throw new AppError('A card PIN is required to redeem at the kiosk', 400, 'credit_card_pin_required');
  // The device identity scopes the journal key; the controller
  // passes it explicitly and referenceId carries it for older
  // callers. No device identity, no redemption (fail closed).
  const kioskDeviceId = deviceId ?? referenceId ?? null;

  return withPersistentPinFailures(() => withTransaction(pool, async (client) => {
    const card = await resolveCardByCredential(client, credential);
    await verifyCardPin(client, card, normalizedPin);
    if (kioskDeviceId === null || kioskDeviceId === undefined || String(kioskDeviceId) === '') {
      throw new AppError('Kiosk device identity is required to redeem a card', 400, 'credit_kiosk_device_required');
    }
    // Currency and wallet identity are part of the exact operation, including
    // replay. A request to pay HTG must not report a prior USD debit as success.
    if (currencyCode == null || typeof currencyCode !== 'string' || !currencyCode.trim()) {
      throw new AppError('Currency is required', 400, 'credit_currency_required');
    }
    const saleCurrency = assertSupportedCreditCurrency(currencyCode);
    const scopedKey = kioskRedeemJournalKey(kioskDeviceId, partnerId, card.customer_id, normalizedIdempotencyKey);
    const classifyArgs = {
      deviceId: kioskDeviceId, partnerId, customerId: card.customer_id, accountId:card.account_id, currencyCode:saleCurrency, amountCents: amount,
    };
    // Serialize same-raw-key operations so the legacy check and the
    // scoped posting are atomic against other scoped writers.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',
      [`credit-raw-idem:${normalizedIdempotencyKey}`]);
    const scopedRow = await kioskJournalRowByKey(client, scopedKey);
    if (scopedRow) {
      if (classifyKioskRedeemJournal(scopedRow, classifyArgs) !== 'ours') {
        throw new AppError('Idempotency key already used for another transaction', 409, 'credit_idempotency_conflict');
      }
      return {
        transaction: { ...formatTransaction(scopedRow, []), replayed: true },
        replayed: true,
        card: formatCard(card),
      };
    }
    // A raw key spelling a scoped key is never a legacy row: the
    // journal row under it is that scoped operation's, and
    // classifying it here would let the crafted spelling block or
    // replay against this redemption.
    const legacyRow = isScopedIdempotencyKeySpelling(normalizedIdempotencyKey)
      ? null
      : await kioskJournalRowByKey(client, normalizedIdempotencyKey);
    const legacyVerdict = classifyKioskRedeemJournal(legacyRow, classifyArgs);
    if (legacyVerdict === 'conflict') {
      throw new AppError('Idempotency key already used for another transaction', 409, 'credit_idempotency_conflict');
    }
    if (legacyVerdict === 'ours') {
      return {
        transaction: { ...formatTransaction(legacyRow, []), replayed: true },
        replayed: true,
        card: formatCard(card),
      };
    }
    // Credit redesign (D-799): the card's own daily and per-order-type
    // limits gate the spend before any ledger movement. Replays
    // return above, before the limits, so a retry of a completed
    // redemption still replays after the limit is reached.
    await assertWalletCurrency(client, card, saleCurrency);
    await assertCardSpendLimits(client, card, { amountCents: amount, orderType, currencyCode:saleCurrency });
    // Resolve the partner to a restaurant participant for the adapter.
    // Kiosk redemptions are always at a restaurant partner.
    const { rows: partnerRows } = await client.query(
      `SELECT restaurant_id FROM oxsteed_credit_partners WHERE id = $1`,
      [partnerId]
    );
    const kioskRestaurantId = partnerRows[0]?.restaurant_id;
    if (!kioskRestaurantId) {
      throw new AppError('Kiosk partner is not linked to a restaurant', 409, 'credit_partner_not_eligible');
    }
    const spendResult = await spendWithCreditInTransaction(client, {
      participantRef: { type: 'restaurant', subjectId: String(kioskRestaurantId) },
      customerId: card.customer_id,
      amountCents: amount,
      currency: saleCurrency,
      surface: 'card_kiosk',
      referenceType,
      referenceId: referenceId ?? String(kioskDeviceId),
      idempotencyKey: scopedKey,
      actorUserId: null,
      actorType,
      orderType,
      category,
      categories,
      menuItemId,
      menuItemIds,
      city,
      state,
      postalCode,
      country,
      correlationId,
      requestIp,
      description,
      metadata: { ...normalizeMetadata(metadata), cardId: card.id, redemptionMethod: 'card', cardLast4: card.credential_last4 },
    });
    const result = spendResult.purchase;
    // A journal replay here means the scoped leg already posted
    // without this transaction seeing it in the probe above, and a
    // legacy leg landing while the scoped leg waited means the
    // money already moved once: abort instead of double-debiting
    // or stamping the card used beside a phantom replay.
    if (result?.replayed || result?.transaction?.replayed) {
      throw new AppError('Kiosk redemption journal already posted without a redemption record', 409, 'credit_journal_replay_without_record');
    }
    const legacyAfter = isScopedIdempotencyKeySpelling(normalizedIdempotencyKey)
      ? null
      : await kioskJournalRowByKey(client, normalizedIdempotencyKey);
    const legacyAfterVerdict = classifyKioskRedeemJournal(legacyAfter, classifyArgs);
    if (legacyAfterVerdict === 'ours' || legacyAfterVerdict === 'conflict') {
      throw new AppError('Kiosk redemption journal already posted without a redemption record', 409, 'credit_journal_replay_without_record');
    }
    await client.query(`UPDATE oxsteed_credit_cards SET last_used_at = NOW() WHERE id = $1`, [card.id]);
    return { ...result, card: formatCard({ ...card, last_used_at: new Date() }) };
  }, 'credit_card_redeem_at_partner'), { correlationId, requestIp });
}

// ---------------------------------------------------------------------------
// Kiosk cash-out -- removed (G13-B3/G13-C3). The entry point below 410s;
// the capacity/replay helpers that gated it are deleted, not kept as
// documentation. Credit is closed-loop: no cash leaves the wallet.
// ---------------------------------------------------------------------------

async function cashOutWithCardInTransaction(_client, _args) {
  throw new AppError('Kiosk cash-out is no longer available; Credit is closed-loop', 410, 'credit_kiosk_cash_out_removed');
}

async function cashOutWithCard(args) {
  return withPersistentPinFailures(() => withTransaction(
    pool,
    (client) => cashOutWithCardInTransaction(client, args),
    'credit_card_cash_out'
  ), args);
}

module.exports = {
  formatCard,
  issueVirtualCard,
  requestPhysicalCard,
  adminIssueVirtualCard,
  adminIssuePhysicalCard,
  markCardFulfillment,
  activatePhysicalCard,
  freezeCard,
  adminFreezeCard,
  unfreezeCard,
  revokeCard,
  reportCardLostOrStolen,
  setCardPin,
  revealCard,
  resetCardSecurityCode,
  setCardLimits,
  assertCardSpendLimits,
  assertWalletCurrency,
  listCustomerCards,
  adminListCards,
  redeemCardAtPartner,
  kioskRedeemJournalKey,
  resolveCardIdentityByCredential,
  resolveCardByCredential,
  withPersistentPinFailures,
  cashOutWithCardInTransaction,
  cashOutWithCard,
  // Exported for tests / reuse.
  sha256Hex,
  generateCredential,
  generateCardNumber,
  isClosedLoopCardNumber,
  generateSecurityCode,
  hashSecurityCode,
  verifySecurityCode,
  mintCardCredential,
  generateActivationCode,
  isScryptPinHash,
  hashCardPinScrypt,
  verifyScryptPinHash,
  verifyCardPin,
};
