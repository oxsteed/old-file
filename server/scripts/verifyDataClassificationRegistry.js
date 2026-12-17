'use strict';
/**
 * CI gate for the data classification registry (spec section 4):
 * unclassified columns, unflagged JSONB columns, unjustified O1 columns,
 * and new plaintext S1/S2/S3 columns outside the frozen debt baseline
 * all fail the build. Exit 1 with one line per failure.
 */
const fs = require('fs');
const path = require('path');
const { verifyRegistry } = require('../security/dataClassification');

const registryPath = path.join(__dirname, '..', 'security', 'dataClassificationRegistry.json');
const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
const failures = verifyRegistry(registry);
if (failures.length > 0) {
  console.error(`Data classification registry gate FAILED (${failures.length} failures):`);
  for (const failure of failures.slice(0, 100)) console.error(`  - ${failure}`);
  if (failures.length > 100) console.error(`  ... and ${failures.length - 100} more`);
  process.exit(1);
}
console.log(`Data classification registry gate passed: ${registry.header.summary.columns} columns, `
  + `${registry.header.summary.jsonbColumns} JSONB flagged, `
  + `${registry.debtBaseline.length} baseline debt columns frozen.`);
