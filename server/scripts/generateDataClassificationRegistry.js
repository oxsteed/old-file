'use strict';
/**
 * Regenerate server/security/dataClassificationRegistry.json from the
 * migrations. Run after any schema change, then REVIEW the diff: new
 * columns arrive classified by rule, and a reviewer must confirm each
 * new S1/S2/S3 column has an encryption/hashing path or an explicitly
 * approved debt-baseline entry. Regenerating without review defeats the
 * ratchet; the CI gate (verifyDataClassificationRegistry.js) only proves
 * registry and schema agree.
 */
const fs = require('fs');
const path = require('path');
const { buildRegistry } = require('../security/dataClassification');

const outPath = path.join(__dirname, '..', 'security', 'dataClassificationRegistry.json');
const registry = buildRegistry();
fs.writeFileSync(outPath, `${JSON.stringify(registry, null, 1)}\n`);
console.log(`Wrote ${outPath}`);
console.log(JSON.stringify(registry.header.summary));
console.log(`Debt baseline: ${registry.debtBaseline.length} plaintext S1/S2/S3 columns (named phase debt, ratchet-frozen)`);
