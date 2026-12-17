'use strict';
/**
 * Operator tool: generate an explicit wrapped DEK keyring under a fresh
 * KEK, rotating off ENCRYPTION_KEY as the KEK source.
 *
 * Usage (run on a trusted machine, never in CI):
 *   ENCRYPTION_KEY=<current> node scripts/generateEncryptionKeyring.js [version]
 *
 * Prints OXSTEED_KEK, OXSTEED_DEK_KEYRING, and OXSTEED_TIN_HMAC_KEY
 * assignments to stdout for the operator to place in Coolify (values are
 * secrets: do not commit, paste into chat, or store beside the database
 * backup). The keyring includes the current bootstrap DEKs wrapped as
 * retired keys, so existing v2-bootstrap blobs stay readable until the
 * rotation sweeper converts them and reports zero retired.
 * See docs/encryption-keyring-runbook.md for custody rules.
 */
const crypto = require('crypto');
const { generateExplicitKeyring } = require('../utils/encryptionKeyring');

const version = process.argv[2] || '2026a';
const newKekHex = crypto.randomBytes(32).toString('hex');
const entries = generateExplicitKeyring({
  newKekHex,
  oldEncryptionKeyHex: process.env.ENCRYPTION_KEY || null,
  version,
});
console.log('# Place these in Coolify env (secret values; never commit):');
console.log(`OXSTEED_KEK=${newKekHex}`);
console.log(`OXSTEED_DEK_KEYRING=${JSON.stringify(entries)}`);
console.log(`OXSTEED_TIN_HMAC_KEY=${crypto.randomBytes(32).toString('hex')}`);
console.log('# Keep ENCRYPTION_KEY set until the sweeper reports zero v1 and zero retired,');
console.log('# then follow the runbook retirement steps. TIN fingerprints dual-read until rehashed.');
