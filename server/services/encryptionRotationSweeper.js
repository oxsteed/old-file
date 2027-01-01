'use strict';
/**
 * Encryption rotation sweeper (spec 5.3): converts legacy v1 blobs and
 * retired-key v2 blobs to the active key, across every registered
 * encrypted column (server/security/encryptedColumns.js).
 *
 * Properties:
 *  - Batched and rate-limited (batchSize + optional delay between batches).
 *  - Idempotent: rows already on the active key are skipped; the UPDATE
 *    is guarded on the exact old ciphertext, so a concurrent writer wins
 *    and the sweeper never overwrites a fresher value.
 *  - Resumable: progress is the data itself. Re-running after a crash
 *    continues from whatever still classifies as v1/retired; the run row
 *    in encryption_rotation_runs records counts and outcome.
 *  - Fail closed per row: a blob that cannot be decrypted is counted as
 *    an error and left untouched, never nulled or guessed at. Money
 *    columns are re-encrypted byte-for-byte plaintext, never recomputed.
 *  - Dry-run/count mode reports v1 / retired / active / unknown counts
 *    per column without writing; that report is prefix-only, not authenticated proof.
 */
const pool = require('../db');
const logger = require('../utils/logger');
const { encrypt, decrypt, classifyCiphertext, getKeyringStatus } = require('../utils/encryption');
const { ENCRYPTED_COLUMNS, contextFor } = require('../security/encryptedColumns');
const {
  encryptCcpaContent, hashPushToken, encryptPushToken, encryptIntegrationToken,
} = require('../security/usableSecrets');
const { hashWebhookSecret } = require('./businessWebhookSecrets');
const pushActivation=require('../security/mobilePushTokenActivation');
const { encryptEin } = require('../security/businessEin');
const {
  encryptPlate, encryptSignature, encryptBirthYear,
} = require('../security/phase2IdentityFields');
const { hashBearerToken, BEARER_TOKEN_SURFACES } = require('../security/bearerTokens');
const { blindIndex } = require('../utils/blindIndex');
const { encryptBookingUpdateEmail, userContactColumns } = require('../security/contactFields');

const V1_SQL_PATTERN = '^[0-9a-fA-F]{32}:[0-9a-fA-F]{32}:';

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}
function qualifiedTable(table) {
  return table.split('.').map(quoteIdent).join('.');
}

function activeKeyIds() {
  const status = getKeyringStatus();
  if (!status.configured) throw new Error(`Encryption keyring is not configured: ${status.error}`);
  return status.activeKeyIds;
}

/** Count ciphertext prefixes per registered column. Read-only, not authenticated evidence. */
async function countCiphertextGenerations(db = pool, columns = ENCRYPTED_COLUMNS) {
  const active = activeKeyIds();
  const report = [];
  for (const entry of columns) {
    const { rows } = await db.query(
      `SELECT
         COUNT(*) FILTER (WHERE ${quoteIdent(entry.column)} ~ $1)::int AS v1,
         COUNT(*) FILTER (WHERE ${quoteIdent(entry.column)} LIKE 'v2.' || $2 || '.%')::int AS active,
         COUNT(*) FILTER (WHERE ${quoteIdent(entry.column)} LIKE 'v2.%'
           AND ${quoteIdent(entry.column)} NOT LIKE 'v2.' || $2 || '.%')::int AS retired,
         COUNT(*) FILTER (WHERE ${quoteIdent(entry.column)} IS NOT NULL
           AND ${quoteIdent(entry.column)} <> ''
           AND ${quoteIdent(entry.column)} !~ $1
           AND ${quoteIdent(entry.column)} NOT LIKE 'v2.%')::int AS unknown,
         COUNT(*) FILTER (WHERE ${quoteIdent(entry.column)} IS NOT NULL
           AND ${quoteIdent(entry.column)} <> '')::int AS total
       FROM ${qualifiedTable(entry.table)}`,
      [V1_SQL_PATTERN, active[entry.purpose]]);
    report.push({
      table: entry.table, column: entry.column, purpose: entry.purpose,
      activeKeyId: active[entry.purpose], ...rows[0],
    });
  }
  const totals = report.reduce((acc, r) => ({
    v1: acc.v1 + r.v1, active: acc.active + r.active,
    retired: acc.retired + r.retired, unknown: acc.unknown + r.unknown,
    total: acc.total + r.total,
  }), { v1: 0, active: 0, retired: 0, unknown: 0, total: 0 });
  return { evidenceMode: 'prefix-only', columns: report, totals, zeroV1: totals.v1 === 0, zeroRetired: totals.retired === 0 };
}

async function sweepColumn(db, entry, { batchSize, maxBatches, delayMs, dryRun }) {
  const active = activeKeyIds();
  const activeKeyId = active[entry.purpose];
  const selectCols = [...new Set([...entry.pkColumns, entry.bindingColumn, entry.column].filter(Boolean))];
  const result = { table: entry.table, column: entry.column, converted: 0, skippedConcurrent: 0, errors: 0, batches: 0 };
  // The generic sweep cannot authenticate the mobile row's exact hash or
  // owner move. Strict scope requires a separately verified rotation path.
  if (pushActivation.strict && !dryRun && entry.table==='public.mobile_push_tokens' && entry.column==='token_encrypted') {
    return {...result, blocked:'scoped_mobile_push_rotation_required'};
  }
  for (let batch = 0; batch < maxBatches; batch += 1) {
    const { rows } = await db.query(
      `SELECT ${selectCols.map(quoteIdent).join(', ')} FROM ${qualifiedTable(entry.table)}
        WHERE ${quoteIdent(entry.column)} IS NOT NULL AND ${quoteIdent(entry.column)} <> ''
          AND (${quoteIdent(entry.column)} ~ $1
               OR (${quoteIdent(entry.column)} LIKE 'v2.%'
                   AND ${quoteIdent(entry.column)} NOT LIKE 'v2.' || $2 || '.%'))
        LIMIT $3`,
      [V1_SQL_PATTERN, activeKeyId, batchSize]);
    if (rows.length === 0) break;
    result.batches += 1;
    if (dryRun) {
      result.converted += rows.length;
      break; // count mode: first batch size is a floor, counts come from countCiphertextGenerations
    }
    let progressed = 0;
    for (const row of rows) {
      const oldValue = row[entry.column];
      const info = classifyCiphertext(oldValue);
      if (info.format === 'v2' && info.keyId === activeKeyId) continue;
      let plaintext;
      try {
        plaintext = decrypt(oldValue, contextFor(entry, row));
      } catch (err) {
        result.errors += 1;
        logger.error('Encryption rotation: undecryptable blob left untouched', {
          table: entry.table, column: entry.column, format: info.format, error: err.message,
        });
        continue;
      }
      const newValue = encrypt(plaintext, contextFor(entry, row));
      const pkWhere = entry.pkColumns.map((pk, i) => `${quoteIdent(pk)} = $${i + 3}`).join(' AND ');
      const { rowCount } = await db.query(
        `UPDATE ${qualifiedTable(entry.table)} SET ${quoteIdent(entry.column)} = $1
          WHERE ${quoteIdent(entry.column)} = $2 AND ${pkWhere}`,
        [newValue, oldValue, ...entry.pkColumns.map((pk) => row[pk])]);
      if (rowCount === 1) { result.converted += 1; progressed += 1; } else { result.skippedConcurrent += 1; }
    }
    if (progressed === 0) break; // only errors/concurrent rows remain; do not spin
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return result;
}

/**
 * Rehash legacy payout-destination fingerprints to the dedicated TIN HMAC
 * form. The plaintext account number is recovered from the encrypted
 * details (never logged); rows that cannot be decrypted are counted and
 * left on dual-read. Verification secret hashes cannot be recomputed
 * (the secret is unknown) and stay on dual-verify by design.
 */
async function sweepLegacyFingerprints(db, { batchSize, dryRun }) {
  const { fingerprintFor } = require('./creditPayoutDestinationService');
  const { rows } = await db.query(
    `SELECT id, user_id, country_code, encrypted_details, account_fingerprint
       FROM credit_payout_destinations
      WHERE account_fingerprint IS NOT NULL AND account_fingerprint NOT LIKE 'v2.%'
      LIMIT $1`, [batchSize]);
  const result = { converted: 0, errors: 0, remaining: rows.length };
  if (dryRun) return result;
  for (const row of rows) {
    try {
      const details = JSON.parse(decrypt(row.encrypted_details, {
        purpose: 'payout', table: 'credit_payout_destinations',
        column: 'encrypted_details', rowId: row.user_id,
      }));
      const fingerprint = fingerprintFor({
        countryCode: row.country_code, bankCode: details.bankCode, accountNumber: details.accountNumber,
      });
      const { rowCount } = await db.query(
        `UPDATE credit_payout_destinations SET account_fingerprint = $1
          WHERE id = $2 AND account_fingerprint = $3`,
        [fingerprint, row.id, row.account_fingerprint]);
      if (rowCount === 1) result.converted += 1;
    } catch (err) {
      result.errors += 1;
      logger.error('Encryption rotation: legacy fingerprint left on dual-read', {
        destinationId: row.id, error: err.message,
      });
    }
  }
  return result;
}

/**
 * Phase 2 checkpoint 2A plaintext sweep (spec 6.5): convert legacy
 * plaintext usable secrets to v2 ciphertext (or delete expired CCPA
 * exports) across the surfaces whose writers now encrypt. Batched,
 * idempotent, resumable; every UPDATE is guarded on the exact old
 * plaintext so a concurrent writer wins. A row that cannot convert is
 * counted as an error and left untouched, never nulled or guessed.
 * The report carries per-surface remaining-plaintext counts: the
 * zero-plaintext proof a later checkpoint needs before dropping the
 * legacy columns.
 */
async function sweepPlaintextSecrets(db, { batchSize, maxBatches, delayMs, dryRun }) {
  const surfaces = {
    ccpaExports: { converted: 0, deletedExpired: 0, errors: 0, remainingPlaintext: 0 },
    pushTokens: { converted: 0, errors: 0, remainingPlaintext: 0 },
    integrationTokens: { converted: 0, errors: 0, remainingPlaintext: 0 },
    webhookSecrets: { converted: 0, errors: 0, remainingPlaintext: 0 },
    businessEin: { converted: 0, errors: 0, remainingPlaintext: 0 },
    vehiclePlate: { converted: 0, errors: 0, remainingPlaintext: 0 },
    signatures: { converted: 0, errors: 0, remainingPlaintext: 0 },
    birthYear: { converted: 0, errors: 0, remainingPlaintext: 0 },
    bearerTokens: { converted: 0, errors: 0, remainingPlaintext: 0, bySurface: {} },
    contactBlindIndexes: { converted: 0, errors: 0, remainingPlaintext: 0 },
    contactEncryption: { converted: 0, errors: 0, remainingPlaintext: 0 },
    userContactBlindIndexes: { converted: 0, errors: 0, remainingPlaintext: 0 },
  };
  const limit = batchSize * maxBatches;

  // CCPA exports: rows die 7 days after creation (spec 6.5); younger
  // legacy plaintext rows encrypt in place.
  if (dryRun) {
    const { rows } = await db.query(
      `SELECT
         COUNT(*) FILTER (WHERE created_at < NOW() - INTERVAL '7 days')::int AS expired,
         COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days'
           AND content NOT LIKE 'v2.%' AND content !~ $1)::int AS plaintext
       FROM ccpa_data_exports`, [V1_SQL_PATTERN]);
    surfaces.ccpaExports.deletedExpired = rows[0].expired;
    surfaces.ccpaExports.converted = rows[0].plaintext;
    surfaces.ccpaExports.remainingPlaintext = rows[0].plaintext;
  } else {
    const { rowCount: deleted } = await db.query(
      `DELETE FROM ccpa_data_exports WHERE created_at < NOW() - INTERVAL '7 days'`);
    surfaces.ccpaExports.deletedExpired = deleted;
    for (let batch = 0; batch < maxBatches; batch += 1) {
      const { rows } = await db.query(
        `SELECT id, user_id, content FROM ccpa_data_exports
          WHERE content NOT LIKE 'v2.%' AND content !~ $1 LIMIT $2`,
        [V1_SQL_PATTERN, batchSize]);
      if (!rows.length) break;
      let progressed = 0;
      for (const row of rows) {
        try {
          const { rowCount } = await db.query(
            `UPDATE ccpa_data_exports SET content = $1 WHERE id = $2 AND content = $3`,
            [encryptCcpaContent(row.content, row.user_id), row.id, row.content]);
          if (rowCount === 1) { surfaces.ccpaExports.converted += 1; progressed += 1; }
        } catch (err) {
          surfaces.ccpaExports.errors += 1;
          logger.error('Plaintext sweep: CCPA export left untouched', { exportId: row.id, error: err.message });
        }
      }
      if (!progressed) break;
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  // Push tokens: plaintext token -> token_encrypted + token_hash, then
  // the plaintext column nulls in the same guarded update.
  if (pushActivation.strict) {
    const {rows:[count]}=await db.query('SELECT COUNT(*)::int AS n FROM public.mobile_push_tokens WHERE token IS NOT NULL');
    surfaces.pushTokens.remainingPlaintext=count.n;
    if(dryRun)surfaces.pushTokens.converted=count.n;
    else if(count.n)surfaces.pushTokens.errors=count.n;
  } else {
    const { rows } = await db.query(
      `SELECT id, user_id, token FROM mobile_push_tokens WHERE token IS NOT NULL LIMIT $1`,
      [dryRun ? limit : batchSize]);
    if (dryRun) {
      surfaces.pushTokens.converted = rows.length;
    } else {
      let remaining = rows;
      for (let batch = 0; batch < maxBatches && remaining.length; batch += 1) {
        let progressed = 0;
        for (const row of remaining) {
          try {
            const { rowCount } = await db.query(
              `UPDATE mobile_push_tokens
                  SET token_encrypted = $1, token_hash = $2, token = NULL, updated_at = NOW()
                WHERE id = $3 AND token = $4`,
              [encryptPushToken(row.token, row.user_id), hashPushToken(row.token), row.id, row.token]);
            if (rowCount === 1) { surfaces.pushTokens.converted += 1; progressed += 1; }
          } catch (err) {
            surfaces.pushTokens.errors += 1;
            logger.error('Plaintext sweep: push token left untouched', { tokenId: row.id, error: err.message });
          }
        }
        if (!progressed) break;
        if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
        ({ rows: remaining } = await db.query(
          `SELECT id, user_id, token FROM mobile_push_tokens WHERE token IS NOT NULL LIMIT $1`,
          [batchSize]));
      }
    }
  }

  // Integration auth tokens: legacy plaintext encrypts in place.
  for (const column of ['auth_token', 'auth_refresh_token']) {
    const { rows } = await db.query(
      `SELECT id, business_id, ${quoteIdent(column)} AS value FROM business_integrations
        WHERE ${quoteIdent(column)} IS NOT NULL AND ${quoteIdent(column)} <> ''
          AND ${quoteIdent(column)} NOT LIKE 'v2.%' AND ${quoteIdent(column)} !~ $1
        LIMIT $2`,
      [V1_SQL_PATTERN, dryRun ? limit : batchSize]);
    if (dryRun) {
      surfaces.integrationTokens.converted += rows.length;
      continue;
    }
    let remaining = rows;
    for (let batch = 0; batch < maxBatches && remaining.length; batch += 1) {
      let progressed = 0;
      for (const row of remaining) {
        try {
          const { rowCount } = await db.query(
            `UPDATE business_integrations SET ${quoteIdent(column)} = $1
              WHERE id = $2 AND ${quoteIdent(column)} = $3`,
            [encryptIntegrationToken(row.value, row.business_id, column), row.id, row.value]);
          if (rowCount === 1) { surfaces.integrationTokens.converted += 1; progressed += 1; }
        } catch (err) {
          surfaces.integrationTokens.errors += 1;
          logger.error('Plaintext sweep: integration token left untouched', {
            integrationId: row.id, column, error: err.message,
          });
        }
      }
      if (!progressed) break;
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
      ({ rows: remaining } = await db.query(
        `SELECT id, business_id, ${quoteIdent(column)} AS value FROM business_integrations
          WHERE ${quoteIdent(column)} IS NOT NULL AND ${quoteIdent(column)} <> ''
            AND ${quoteIdent(column)} NOT LIKE 'v2.%' AND ${quoteIdent(column)} !~ $1
          LIMIT $2`,
        [V1_SQL_PATTERN, batchSize]));
    }
  }

  // Legacy webhook secrets: encrypt into webhook_secret_encrypted (or
  // null the redundant plaintext when ciphertext already exists, since
  // signing reads the ciphertext), in one guarded update.
  {
    const { rows } = await db.query(
      `SELECT id, webhook_secret, webhook_secret_encrypted FROM business_webhooks
        WHERE webhook_secret IS NOT NULL AND webhook_secret <> '' LIMIT $1`,
      [dryRun ? limit : batchSize]);
    if (dryRun) {
      surfaces.webhookSecrets.converted = rows.length;
    } else {
      let remaining = rows;
      for (let batch = 0; batch < maxBatches && remaining.length; batch += 1) {
        let progressed = 0;
        for (const row of remaining) {
          try {
            const encrypted = row.webhook_secret_encrypted
              || encrypt(row.webhook_secret, {
                purpose: 'tokens', table: 'business_webhooks', column: 'webhook_secret_encrypted',
              });
            const { rowCount } = await db.query(
              `UPDATE business_webhooks
                  SET webhook_secret_encrypted = $1, webhook_secret_hash = $2,
                      webhook_secret_last4 = $3, webhook_secret = NULL, updated_at = NOW()
                WHERE id = $4 AND webhook_secret = $5`,
              [encrypted, hashWebhookSecret(row.webhook_secret),
                String(row.webhook_secret).slice(-4), row.id, row.webhook_secret]);
            if (rowCount === 1) { surfaces.webhookSecrets.converted += 1; progressed += 1; }
          } catch (err) {
            surfaces.webhookSecrets.errors += 1;
            logger.error('Plaintext sweep: webhook secret left untouched', {
              webhookId: row.id, error: err.message,
            });
          }
        }
        if (!progressed) break;
        if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
        ({ rows: remaining } = await db.query(
          `SELECT id, webhook_secret, webhook_secret_encrypted FROM business_webhooks
            WHERE webhook_secret IS NOT NULL AND webhook_secret <> '' LIMIT $1`,
          [batchSize]));
      }
    }
  }

  // Business tax ids (D-2447): legacy plaintext ein -> ein_encrypted +
  // ein_blind_index + ein_last4, plaintext nulled in the same guarded
  // update. A row whose ciphertext already exists only nulls the
  // redundant plaintext. Blank legacy values null out with no ciphertext.
  {
    const { rows } = await db.query(
      `SELECT id, ein, ein_encrypted FROM businesses
        WHERE ein IS NOT NULL AND ein <> '' LIMIT $1`,
      [dryRun ? limit : batchSize]);
    if (dryRun) {
      surfaces.businessEin.converted = rows.length;
    } else {
      let remaining = rows;
      for (let batch = 0; batch < maxBatches && remaining.length; batch += 1) {
        let progressed = 0;
        for (const row of remaining) {
          try {
            // Always derive all three forms from the guarded plaintext
            // so a partial earlier write cannot leave index/last4 null.
            const cols = encryptEin(row.id, row.ein);
            const { rowCount } = await db.query(
              `UPDATE businesses
                  SET ein_encrypted = $1,
                      ein_blind_index = $2, ein_last4 = $3,
                      ein = NULL, updated_at = NOW()
                WHERE id = $4 AND ein = $5`,
              [cols.ein_encrypted, cols.ein_blind_index, cols.ein_last4, row.id, row.ein]);
            if (rowCount === 1) { surfaces.businessEin.converted += 1; progressed += 1; }
          } catch (err) {
            surfaces.businessEin.errors += 1;
            logger.error('Plaintext sweep: business tax id left untouched', {
              businessId: row.id, error: err.message,
            });
          }
        }
        if (!progressed) break;
        if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
        ({ rows: remaining } = await db.query(
          `SELECT id, ein, ein_encrypted FROM businesses
            WHERE ein IS NOT NULL AND ein <> '' LIMIT $1`,
          [batchSize]));
      }
    }
  }

  // Identity-tax slice (D-2507): plate, drawn signatures, birth year.
  // One guarded conversion shape per surface: encrypt from the exact
  // legacy plaintext, null it in the same update, leave error rows
  // untouched. Binding ids match the writers exactly.
  const identitySurfaces = [
    {
      key: 'vehiclePlate', table: 'delivery_vehicles', legacy: 'plate',
      select: 'id, owner_user_id, plate, label',
      convert: (row) => {
        const cols = encryptPlate(row.owner_user_id, row.plate);
        // Legacy labels could embed the plate (pre-D-2507 create path);
        // scrub it so the label stops being a plaintext copy.
        const label = String(row.label || '').split(row.plate).join('').replace(/\s+/g, ' ').trim()
          || 'Vehicle';
        return {
          sql: `UPDATE delivery_vehicles
                   SET plate_encrypted = $1, plate_blind_index = $2,
                       plate_last4 = $3, plate = NULL, label = $6, updated_at = NOW()
                 WHERE id = $4 AND plate = $5`,
          params: [cols.plate_encrypted, cols.plate_blind_index, cols.plate_last4, row.id, row.plate, label],
        };
      },
    },
    {
      key: 'signatures', table: 'w9_records', legacy: 'signature_data',
      select: 'id, user_id, signature_data',
      convert: (row) => ({
        sql: `UPDATE w9_records
                 SET signature_data_encrypted = $1, signature_data = NULL
               WHERE id = $2 AND signature_data = $3`,
        params: [encryptSignature('w9', row.user_id, row.signature_data), row.id, row.signature_data],
      }),
    },
    {
      key: 'signatures', table: 'work_agreement_signatures', legacy: 'signature_data',
      select: 'id, signer_id, signature_data',
      convert: (row) => ({
        sql: `UPDATE work_agreement_signatures
                 SET signature_data_encrypted = $1, signature_data = NULL
               WHERE id = $2 AND signature_data = $3`,
        params: [encryptSignature('agreement', row.signer_id, row.signature_data), row.id, row.signature_data],
      }),
    },
    {
      key: 'signatures', table: 'work_agreement_change_orders', legacy: 'proposer_signature_data',
      select: 'id, agreement_id, proposer_signature_data',
      convert: (row) => ({
        sql: `UPDATE work_agreement_change_orders
                 SET proposer_signature_data_encrypted = $1, proposer_signature_data = NULL
               WHERE id = $2 AND proposer_signature_data = $3`,
        params: [encryptSignature('proposer', row.agreement_id, row.proposer_signature_data), row.id, row.proposer_signature_data],
      }),
    },
    {
      key: 'signatures', table: 'work_agreement_change_orders', legacy: 'decider_signature_data',
      select: 'id, agreement_id, decider_signature_data',
      convert: (row) => ({
        sql: `UPDATE work_agreement_change_orders
                 SET decider_signature_data_encrypted = $1, decider_signature_data = NULL
               WHERE id = $2 AND decider_signature_data = $3`,
        params: [encryptSignature('decider', row.agreement_id, row.decider_signature_data), row.id, row.decider_signature_data],
      }),
    },
    {
      key: 'birthYear', table: 'verify_identities', legacy: 'birth_year',
      select: 'id, user_id, birth_year',
      convert: (row) => ({
        sql: `UPDATE verify_identities
                 SET birth_year_encrypted = $1, birth_year = NULL, updated_at = now()
               WHERE id = $2 AND birth_year = $3`,
        params: [encryptBirthYear(row.user_id, row.birth_year), row.id, row.birth_year],
      }),
    },
  ];
  for (const surface of identitySurfaces) {
    const where = surface.legacy === 'birth_year'
      ? `${surface.legacy} IS NOT NULL`
      : `${surface.legacy} IS NOT NULL AND ${surface.legacy} <> ''`;
    const { rows } = await db.query(
      `SELECT ${surface.select} FROM ${surface.table} WHERE ${where} LIMIT $1`,
      [dryRun ? limit : batchSize]);
    if (dryRun) {
      surfaces[surface.key].converted += rows.length;
      continue;
    }
    let remaining = rows;
    for (let batch = 0; batch < maxBatches && remaining.length; batch += 1) {
      let progressed = 0;
      for (const row of remaining) {
        try {
          const { sql, params } = surface.convert(row);
          const { rowCount } = await db.query(sql, params);
          if (rowCount === 1) { surfaces[surface.key].converted += 1; progressed += 1; }
        } catch (err) {
          surfaces[surface.key].errors += 1;
          logger.error('Plaintext sweep: identity field left untouched', {
            table: surface.table, column: surface.legacy, rowId: row.id, error: err.message,
          });
        }
      }
      if (!progressed) break;
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
      ({ rows: remaining } = await db.query(
        `SELECT ${surface.select} FROM ${surface.table} WHERE ${where} LIMIT $1`,
        [batchSize]));
    }
  }

  // Bearer tokens (D-2640): legacy plaintext token columns convert in
  // place to the v1 stored hash, guarded on the exact old value. New
  // writes already store the hash; dual-read covers the window. A row
  // that cannot convert is counted and left untouched.
  for (const surface of BEARER_TOKEN_SURFACES) {
    surfaces.bearerTokens.bySurface[surface.key] = { converted: 0, errors: 0, remainingPlaintext: 0 };
    const where = `${quoteIdent(surface.column)} IS NOT NULL AND ${quoteIdent(surface.column)} <> ''
          AND ${quoteIdent(surface.column)} NOT LIKE 'v1.%'`;
    const { rows } = await db.query(
      `SELECT ${quoteIdent(surface.pk)} AS pk, ${quoteIdent(surface.column)} AS value
         FROM ${qualifiedTable(surface.table)} WHERE ${where} LIMIT $1`,
      [dryRun ? limit : batchSize]);
    if (dryRun) {
      surfaces.bearerTokens.converted += rows.length;
      surfaces.bearerTokens.bySurface[surface.key].converted = rows.length;
      surfaces.bearerTokens.bySurface[surface.key].remainingPlaintext = rows.length;
      continue;
    }
    let remaining = rows;
    for (let batch = 0; batch < maxBatches && remaining.length; batch += 1) {
      let progressed = 0;
      for (const row of remaining) {
        try {
          const { rowCount } = await db.query(
            `UPDATE ${qualifiedTable(surface.table)}
                SET ${quoteIdent(surface.column)} = $1
              WHERE ${quoteIdent(surface.pk)} = $2 AND ${quoteIdent(surface.column)} = $3`,
            [hashBearerToken(String(row.value)), row.pk, row.value]);
          if (rowCount === 1) {
            surfaces.bearerTokens.converted += 1;
            surfaces.bearerTokens.bySurface[surface.key].converted += 1;
            progressed += 1;
          }
        } catch (err) {
          surfaces.bearerTokens.errors += 1;
          surfaces.bearerTokens.bySurface[surface.key].errors += 1;
          logger.error('Plaintext sweep: bearer token left untouched', {
            table: surface.table, column: surface.column, rowId: row.pk, error: err.message,
          });
        }
      }
      if (!progressed) break;
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
      ({ rows: remaining } = await db.query(
        `SELECT ${quoteIdent(surface.pk)} AS pk, ${quoteIdent(surface.column)} AS value
           FROM ${qualifiedTable(surface.table)} WHERE ${where} LIMIT $1`,
        [batchSize]));
    }
  }

  // Contact blind indexes (D-2642): backfill pending-registration
  // email/phone HMAC indexes from the plaintext columns, guarded on
  // the exact email/phone read. Plaintext columns stay named debt.
  {
    const where = 'email_blind_index IS NULL OR phone_blind_index IS NULL';
    const { rows } = await db.query(
      `SELECT id, email, phone FROM pending_registrations WHERE ${where} LIMIT $1`,
      [dryRun ? limit : batchSize]);
    if (dryRun) {
      surfaces.contactBlindIndexes.converted = rows.length;
    } else {
      let remaining = rows;
      for (let batch = 0; batch < maxBatches && remaining.length; batch += 1) {
        let progressed = 0;
        for (const row of remaining) {
          try {
            const { rowCount } = await db.query(
              `UPDATE pending_registrations
                  SET email_blind_index = $1, phone_blind_index = $2
                WHERE id = $3 AND email = $4 AND phone IS NOT DISTINCT FROM $5`,
              [blindIndex('contact-email', 'email', row.email),
                blindIndex('contact-phone', 'phone', row.phone),
                row.id, row.email, row.phone]);
            if (rowCount === 1) { surfaces.contactBlindIndexes.converted += 1; progressed += 1; }
          } catch (err) {
            surfaces.contactBlindIndexes.errors += 1;
            logger.error('Plaintext sweep: contact blind index left untouched', {
              rowId: row.id, error: err.message,
            });
          }
        }
        if (!progressed) break;
        if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
        ({ rows: remaining } = await db.query(
          `SELECT id, email, phone FROM pending_registrations WHERE ${where} LIMIT $1`,
          [batchSize]));
      }
    }
  }

  // Contact encryption (D-2862): legacy booking update emails encrypt
  // into email_encrypted + email_blind_index and the plaintext nulls in
  // the same guarded update. Legacy delivery addresses are reduced to
  // their blind index and nulled: no reader ever needed the plaintext.
  {
    const where = "email IS NOT NULL AND email <> ''";
    const { rows } = await db.query(
      `SELECT id, booking_id, email FROM booking_link_update_emails WHERE ${where} LIMIT $1`,
      [dryRun ? limit : batchSize]);
    if (dryRun) {
      surfaces.contactEncryption.converted += rows.length;
    } else {
      let remaining = rows;
      for (let batch = 0; batch < maxBatches && remaining.length; batch += 1) {
        let progressed = 0;
        for (const row of remaining) {
          try {
            const cols = encryptBookingUpdateEmail(row.booking_id, row.email);
            const { rowCount } = await db.query(
              `UPDATE booking_link_update_emails
                  SET email_encrypted = $1, email_blind_index = $2, email = NULL
                WHERE id = $3 AND email = $4`,
              [cols.email_encrypted, cols.email_blind_index, row.id, row.email]);
            if (rowCount === 1) { surfaces.contactEncryption.converted += 1; progressed += 1; }
          } catch (err) {
            surfaces.contactEncryption.errors += 1;
            logger.error('Plaintext sweep: booking update email left untouched', {
              rowId: row.id, error: err.message,
            });
          }
        }
        if (!progressed) break;
        if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
        ({ rows: remaining } = await db.query(
          `SELECT id, booking_id, email FROM booking_link_update_emails WHERE ${where} LIMIT $1`,
          [batchSize]));
      }
    }
    const deliveryWhere = "delivered_to_email IS NOT NULL AND delivered_to_email <> ''";
    const { rows: deliveryRows } = await db.query(
      `SELECT id, delivered_to_email FROM booking_link_deliveries WHERE ${deliveryWhere} LIMIT $1`,
      [dryRun ? limit : batchSize]);
    if (dryRun) {
      surfaces.contactEncryption.converted += deliveryRows.length;
    } else {
      let remaining = deliveryRows;
      for (let batch = 0; batch < maxBatches && remaining.length; batch += 1) {
        let progressed = 0;
        for (const row of remaining) {
          try {
            const { rowCount } = await db.query(
              `UPDATE booking_link_deliveries
                  SET delivered_to_email_blind_index = $1, delivered_to_email = NULL
                WHERE id = $2 AND delivered_to_email = $3`,
              [blindIndex('contact-email', 'email', row.delivered_to_email),
                row.id, row.delivered_to_email]);
            if (rowCount === 1) { surfaces.contactEncryption.converted += 1; progressed += 1; }
          } catch (err) {
            surfaces.contactEncryption.errors += 1;
            logger.error('Plaintext sweep: delivery email left untouched', {
              rowId: row.id, error: err.message,
            });
          }
        }
        if (!progressed) break;
        if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
        ({ rows: remaining } = await db.query(
          `SELECT id, delivered_to_email FROM booking_link_deliveries WHERE ${deliveryWhere} LIMIT $1`,
          [batchSize]));
      }
    }
  }

  // User contact dual-write backfill (D-2862 blind indexes, D-3100
  // ciphertext): fill any missing email/phone ciphertext or blind
  // index from the plaintext columns through the same
  // userContactColumns() helper the writers use, guarded on the exact
  // email/phone read so a concurrent writer wins. Deleted rows are
  // skipped (D-3103): erasure nulls ciphertext and indexes on purpose
  // and the tombstone must never be re-encrypted. Plaintext columns
  // stay for dual-read until leg 2; this surface reaching zero is the
  // backfill proof leg 2 needs, not a plaintext-drop proof by itself.
  {
    const where = `(deleted_at IS NULL AND (
      (email IS NOT NULL AND email <> ''
        AND (email_encrypted IS NULL OR email_blind_index IS NULL))
      OR (phone IS NOT NULL AND phone <> ''
        AND (phone_encrypted IS NULL OR phone_blind_index IS NULL))))`;
    const { rows } = await db.query(
      `SELECT id, email, phone FROM users WHERE ${where} LIMIT $1`,
      [dryRun ? limit : batchSize]);
    if (dryRun) {
      surfaces.userContactBlindIndexes.converted = rows.length;
    } else {
      let remaining = rows;
      for (let batch = 0; batch < maxBatches && remaining.length; batch += 1) {
        let progressed = 0;
        for (const row of remaining) {
          try {
            const cols = userContactColumns(row.id, { email: row.email, phone: row.phone });
            const { rowCount } = await db.query(
              `UPDATE users
                  SET email_encrypted = $1, email_blind_index = $2,
                      phone_encrypted = $3, phone_blind_index = $4
                WHERE id = $5 AND deleted_at IS NULL
                  AND email IS NOT DISTINCT FROM $6
                  AND phone IS NOT DISTINCT FROM $7`,
              [cols.email_encrypted, cols.email_blind_index,
                cols.phone_encrypted, cols.phone_blind_index,
                row.id, row.email, row.phone]);
            if (rowCount === 1) { surfaces.userContactBlindIndexes.converted += 1; progressed += 1; }
          } catch (err) {
            surfaces.userContactBlindIndexes.errors += 1;
            logger.error('Plaintext sweep: user contact backfill left untouched', {
              rowId: row.id, error: err.message,
            });
          }
        }
        if (!progressed) break;
        if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
        ({ rows: remaining } = await db.query(
          `SELECT id, email, phone FROM users WHERE ${where} LIMIT $1`,
          [batchSize]));
      }
    }
  }

  if (!dryRun) {
    // Remaining-plaintext proof is generated from the same surface list
    // the sweep converts (D-2820): a new surface cannot be swept but
    // silently omitted from the zero-plaintext count.
    const bearerTokenRemainingSql = '(' + BEARER_TOKEN_SURFACES.map((surface) =>
      `(SELECT COUNT(*)::int FROM ${qualifiedTable(surface.table)}
         WHERE ${quoteIdent(surface.column)} IS NOT NULL AND ${quoteIdent(surface.column)} <> ''
           AND ${quoteIdent(surface.column)} NOT LIKE 'v1.%')`).join(' + ') + ')';
    const counts = await db.query(
      `SELECT
         (SELECT COUNT(*)::int FROM ccpa_data_exports
           WHERE content NOT LIKE 'v2.%' AND content !~ $1) AS ccpa,
         (SELECT COUNT(*)::int FROM mobile_push_tokens WHERE token IS NOT NULL) AS push,
         (SELECT COUNT(*)::int FROM business_integrations
           WHERE (auth_token IS NOT NULL AND auth_token <> '' AND auth_token NOT LIKE 'v2.%' AND auth_token !~ $1)
              OR (auth_refresh_token IS NOT NULL AND auth_refresh_token <> ''
                  AND auth_refresh_token NOT LIKE 'v2.%' AND auth_refresh_token !~ $1)) AS integrations,
         (SELECT COUNT(*)::int FROM business_webhooks
           WHERE webhook_secret IS NOT NULL AND webhook_secret <> '') AS webhooks,
         (SELECT COUNT(*)::int FROM businesses
           WHERE ein IS NOT NULL AND ein <> '') AS business_ein,
         (SELECT COUNT(*)::int FROM delivery_vehicles
           WHERE plate IS NOT NULL AND plate <> '') AS vehicle_plate,
         ((SELECT COUNT(*)::int FROM w9_records
             WHERE signature_data IS NOT NULL AND signature_data <> '')
          + (SELECT COUNT(*)::int FROM work_agreement_signatures
             WHERE signature_data IS NOT NULL AND signature_data <> '')
          + (SELECT COUNT(*)::int FROM work_agreement_change_orders
             WHERE (proposer_signature_data IS NOT NULL AND proposer_signature_data <> '')
                OR (decider_signature_data IS NOT NULL AND decider_signature_data <> ''))) AS signatures,
         (SELECT COUNT(*)::int FROM verify_identities
           WHERE birth_year IS NOT NULL) AS birth_year,
         ${bearerTokenRemainingSql} AS bearer_tokens,
         (SELECT COUNT(*)::int FROM pending_registrations
           WHERE email_blind_index IS NULL OR phone_blind_index IS NULL) AS contact_blind_indexes,
         ((SELECT COUNT(*)::int FROM booking_link_update_emails
             WHERE email IS NOT NULL AND email <> '')
          + (SELECT COUNT(*)::int FROM booking_link_deliveries
             WHERE delivered_to_email IS NOT NULL AND delivered_to_email <> '')) AS contact_encryption,
         (SELECT COUNT(*)::int FROM users
           WHERE deleted_at IS NULL AND (
             (email IS NOT NULL AND email <> ''
               AND (email_encrypted IS NULL OR email_blind_index IS NULL))
             OR (phone IS NOT NULL AND phone <> ''
               AND (phone_encrypted IS NULL OR phone_blind_index IS NULL)))) AS user_contact_blind_indexes`,
      [V1_SQL_PATTERN]);
    surfaces.ccpaExports.remainingPlaintext = counts.rows[0].ccpa;
    surfaces.pushTokens.remainingPlaintext = counts.rows[0].push;
    surfaces.integrationTokens.remainingPlaintext = counts.rows[0].integrations;
    surfaces.webhookSecrets.remainingPlaintext = counts.rows[0].webhooks;
    surfaces.businessEin.remainingPlaintext = counts.rows[0].business_ein;
    surfaces.vehiclePlate.remainingPlaintext = counts.rows[0].vehicle_plate;
    surfaces.signatures.remainingPlaintext = counts.rows[0].signatures;
    surfaces.birthYear.remainingPlaintext = counts.rows[0].birth_year;
    surfaces.bearerTokens.remainingPlaintext = counts.rows[0].bearer_tokens;
    // Per-surface remaining proof (D-2863): exact counts after the
    // sweep, not the dry-run floor, so the admin tab never understates.
    for (const surface of BEARER_TOKEN_SURFACES) {
      const { rows: surfaceRows } = await db.query(
        `SELECT COUNT(*)::int AS remaining FROM ${qualifiedTable(surface.table)}
          WHERE ${quoteIdent(surface.column)} IS NOT NULL AND ${quoteIdent(surface.column)} <> ''
            AND ${quoteIdent(surface.column)} NOT LIKE 'v1.%'`);
      surfaces.bearerTokens.bySurface[surface.key].remainingPlaintext = surfaceRows[0].remaining;
    }
    surfaces.contactBlindIndexes.remainingPlaintext = counts.rows[0].contact_blind_indexes;
    surfaces.contactEncryption.remainingPlaintext = counts.rows[0].contact_encryption;
    surfaces.userContactBlindIndexes.remainingPlaintext = counts.rows[0].user_contact_blind_indexes;
  } else {
    surfaces.pushTokens.remainingPlaintext = surfaces.pushTokens.converted;
    surfaces.integrationTokens.remainingPlaintext = surfaces.integrationTokens.converted;
    surfaces.webhookSecrets.remainingPlaintext = surfaces.webhookSecrets.converted;
    surfaces.businessEin.remainingPlaintext = surfaces.businessEin.converted;
    surfaces.vehiclePlate.remainingPlaintext = surfaces.vehiclePlate.converted;
    surfaces.signatures.remainingPlaintext = surfaces.signatures.converted;
    surfaces.birthYear.remainingPlaintext = surfaces.birthYear.converted;
    surfaces.bearerTokens.remainingPlaintext = surfaces.bearerTokens.converted;
    surfaces.contactBlindIndexes.remainingPlaintext = surfaces.contactBlindIndexes.converted;
    surfaces.contactEncryption.remainingPlaintext = surfaces.contactEncryption.converted;
    surfaces.userContactBlindIndexes.remainingPlaintext = surfaces.userContactBlindIndexes.converted;
  }

  const converted = Object.values(surfaces).reduce((n, x) => n + x.converted, 0);
  const errors = Object.values(surfaces).reduce((n, x) => n + x.errors, 0);
  const remainingPlaintext = Object.values(surfaces).reduce((n, x) => n + x.remainingPlaintext, 0);
  return { surfaces, converted, errors, remainingPlaintext, zeroPlaintext: remainingPlaintext === 0 };
}

async function recordRun(db, run) {
  try {
    const { rows } = await db.query(
      `INSERT INTO encryption_rotation_runs
         (mode, actor_user_id, converted, skipped_concurrent, errors, report)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb) RETURNING id, created_at`,
      [run.mode, run.actorUserId || null, run.converted, run.skippedConcurrent,
        run.errors, JSON.stringify(run.report)]);
    return rows[0];
  } catch (err) {
    // Audit persistence must not mask the sweep outcome; the caller still
    // receives the full report and the failure is logged loudly.
    logger.error('Encryption rotation run could not be recorded', { error: err.message });
    return null;
  }
}

/**
 * Run one sweep. Options: dryRun, batchSize (default 200), maxBatches per
 * column (default 50), delayMs between batches (default 0), actorUserId,
 * db (injectable for tests), columns (injectable subset for tests).
 */
async function runEncryptionRotationSweep(options = {}) {
  const db = options.db || pool;
  const dryRun = Boolean(options.dryRun);
  const batchSize = Math.min(Math.max(Number(options.batchSize) || 200, 1), 1000);
  const maxBatches = Math.min(Math.max(Number(options.maxBatches) || 50, 1), 10000);
  const delayMs = Math.min(Math.max(Number(options.delayMs) || 0, 0), 60000);
  const columns = options.columns || ENCRYPTED_COLUMNS;
  const before = await countCiphertextGenerations(db, columns);
  const perColumn = [];
  for (const entry of columns) {
    const result = await sweepColumn(db, entry, { batchSize, maxBatches, delayMs, dryRun });
    if (dryRun) {
      // Exact would-convert count from the generation census, not the
      // first-batch floor the dry-run scan stops at.
      const census = before.columns.find((c) => c.table === entry.table && c.column === entry.column);
      result.converted = census ? census.v1 + census.retired : result.converted;
    }
    perColumn.push(result);
  }
  const fingerprints = options.skipFingerprints
    ? { converted: 0, errors: 0, remaining: 0 }
    : await sweepLegacyFingerprints(db, { batchSize: batchSize * maxBatches, dryRun });
  // Plaintext usable-secret sweep runs on full sweeps; injected-column
  // test runs opt out implicitly, explicit skip wins either way.
  const plaintextSecrets = (options.skipPlaintextSecrets || options.columns)
    ? { surfaces: {}, converted: 0, errors: 0, remainingPlaintext: 0, zeroPlaintext: true, skipped: true }
    : await sweepPlaintextSecrets(db, { batchSize, maxBatches, delayMs, dryRun });
  const after = dryRun ? before : await countCiphertextGenerations(db, columns);
  const converted = perColumn.reduce((n, r) => n + r.converted, 0)
    + fingerprints.converted + plaintextSecrets.converted;
  const skippedConcurrent = perColumn.reduce((n, r) => n + r.skippedConcurrent, 0);
  const errors = perColumn.reduce((n, r) => n + r.errors, 0)
    + fingerprints.errors + plaintextSecrets.errors;
  const report = {
    mode: dryRun ? 'dry-run' : 'sweep',
    evidenceMode: after.evidenceMode,
    keyring: getKeyringStatus(),
    before: before.totals, after: after.totals,
    zeroV1: after.zeroV1, zeroRetired: after.zeroRetired,
    perColumn, fingerprints, plaintextSecrets,
  };
  const runRow = dryRun ? null : await recordRun(db, {
    mode: report.mode, actorUserId: options.actorUserId,
    converted, skippedConcurrent, errors, report,
  });
  return { ...report, converted, skippedConcurrent, errors, runId: runRow?.id || null };
}

async function recentRotationRuns(db = pool, limit = 10) {
  const { rows } = await db.query(
    `SELECT id, mode, actor_user_id, converted, skipped_concurrent, errors, created_at
       FROM encryption_rotation_runs WHERE mode = 'sweep' ORDER BY created_at DESC LIMIT $1`,
    [Math.min(Math.max(Number(limit) || 10, 1), 100)]);
  return rows;
}

module.exports = {
  countCiphertextGenerations,
  runEncryptionRotationSweep,
  recentRotationRuns,
  _internals: { sweepColumn, sweepLegacyFingerprints, sweepPlaintextSecrets, V1_SQL_PATTERN },
};
