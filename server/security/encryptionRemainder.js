'use strict';
/**
 * Encryption remainder registry (encryption hardening spec sections
 * 6-12, D-2382). Phase 1 (keyring + classification registry) and Phase 2
 * checkpoint 2A (usable secrets) have landed; everything still tagged
 * plaintext-debt in dataClassificationRegistry.json is the remainder.
 * This registry names each remaining phase once, in build order, with
 * its spec section and acceptance bar, and derives live debt counts
 * from the classification registry so the admin surface and the gate
 * tests read the same truth. Counts only: no column values, no key
 * material, ever.
 *
 * A phase leaves this registry only when its debt count reaches zero
 * in the classification registry; the test suite fails if a phase tag
 * appears in the registry without an entry here, or an entry here has
 * no matching debt and no completion note.
 */

const REMAINDER_PHASES = Object.freeze([
  {
    id: 'phase2-usable-secrets', order: 1, specSection: '6.5',
    title: 'Usable secrets remainder',
    acceptance: 'Bearer tokens hashed at rest, legacy plaintext dual-read at zero, plaintext columns dropped after zero-plaintext proof.',
  },
  {
    id: 'phase2-identity-tax', order: 2, specSection: '6.1',
    title: 'Identity and tax',
    acceptance: 'Verified name, DOB, document fields, EIN, and W-9 surroundings field-encrypted; EIN last-4 display, full value behind step-up and audit.',
  },
  {
    id: 'phase2-contact', order: 3, specSection: '6.2 + 7',
    title: 'Contact channels with blind indexes',
    acceptance: 'Email and phone encrypted at rest; login, reset, OTP, and notifications resolve through the blind index (utils/blindIndex).',
  },
  {
    id: 'phase2-address', order: 4, specSection: '6.3',
    title: 'Addresses and precise location',
    acceptance: 'Street addresses and precise lat/lng encrypted; coarse geohash cell only as justified O1 for radius search.',
  },
  {
    id: 'phase2-payroll-payout', order: 5, specSection: '6.4',
    title: 'Payroll and payout destinations',
    acceptance: 'Wages, pay rates, bank name, account holder, and PayPal email encrypted; ledger amounts stay numeric under integrity protection.',
  },
  {
    id: 'phase2-background', order: 6, specSection: '6.4',
    title: 'Background checks and driver data',
    acceptance: 'Background check ids/results and vehicle plate encrypted, plate with blind index; result detail behind step-up and audit.',
  },
  {
    id: 'phase2-personal', order: 7, specSection: '6.6',
    title: 'Personal content',
    acceptance: 'S3 profile text, notes, and private content encrypted; public-by-design fields carry a written O1 justification per column.',
  },
  {
    id: 'phase-messages', order: 8, specSection: '9.1',
    title: 'Message content at rest',
    acceptance: 'All thread content encrypted with the messaging DEK; support/dispute reads audit-logged; copy says encrypted at rest, never end-to-end unless 9.2 ships.',
  },
  {
    id: 'phase-jsonb', order: 9, specSection: '8',
    title: 'JSONB key-path classification and encryption',
    acceptance: 'Every JSONB key path classified (security/jsonbClassification); S2/S3 values encrypted per value; strict write gate on new paths; outboxes crypto-shredded after retention.',
  },
  {
    id: 'phase4-hashing', order: 10, specSection: '11',
    title: 'Transport, session, and hashing hardening',
    acceptance: 'DB TLS verify-full, JWT kid overlap, dedicated peppers fail-closed, low-entropy codes on HMAC, IP hash HMAC with rotating salt.',
  },
  {
    id: 'phase5-uploads', order: 11, specSection: '12',
    title: 'Uploads and object storage',
    acceptance: 'Sensitive uploads app-layer encrypted before storage, random storage keys, signed URLs 15 minutes, no plaintext uploads on the host.',
  },
  {
    id: 'phase3-backups', order: 12, specSection: '10',
    title: 'Encrypted backups, mandatory off-host',
    acceptance: 'Asymmetric-encrypted split-bundle snapshots, mandatory off-host mirror with staleness alarm, monthly isolated restore proof. Host-side; no schema debt tag.',
    hostSide: true,
  },
]);

function loadClassificationRegistry() {
  return require('./dataClassificationRegistry.json');
}

/**
 * Derive remainder counts from the classification registry. Pure over
 * the passed registry object so tests can plant fixtures.
 */
function summarizeRemainder(registry = loadClassificationRegistry()) {
  const byPhase = new Map(REMAINDER_PHASES.map((phase) => [phase.id, {
    ...phase, debtColumns: 0, byClass: {}, jsonbDebtColumns: 0,
  }]));
  const untagged = [];
  let totalDebt = 0;
  let jsonbDebt = 0;
  for (const [table, columns] of Object.entries(registry.tables || {})) {
    for (const [column, entry] of Object.entries(columns)) {
      const [cls, protection, note, meta] = entry;
      if (protection !== 'plaintext-debt') continue;
      totalDebt += 1;
      const isJsonb = Boolean(meta && meta.jsonb);
      if (isJsonb) jsonbDebt += 1;
      const match = String(note || '').match(/^(phase[0-9a-z-]+)/);
      const phase = match ? byPhase.get(match[1]) : null;
      if (!phase) {
        untagged.push(`${table}.${column}`);
        continue;
      }
      phase.debtColumns += 1;
      phase.byClass[cls] = (phase.byClass[cls] || 0) + 1;
      if (isJsonb) phase.jsonbDebtColumns += 1;
    }
  }
  const summary = (registry.header && registry.header.summary) || {};
  return {
    generatedFrom: 'server/security/dataClassificationRegistry.json',
    totals: {
      tables: summary.tables ?? null,
      columns: summary.columns ?? null,
      jsonbColumns: summary.jsonbColumns ?? null,
      byClass: summary.byClass || {},
      byProtection: summary.byProtection || {},
      plaintextDebtColumns: totalDebt,
      jsonbDebtColumns: jsonbDebt,
      untaggedDebtColumns: untagged.length,
    },
    phases: [...byPhase.values()].sort((a, b) => a.order - b.order),
    untaggedDebt: untagged.slice(0, 50),
  };
}

module.exports = { REMAINDER_PHASES, summarizeRemainder };
