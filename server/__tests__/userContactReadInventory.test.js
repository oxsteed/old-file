'use strict';

// A conservative lexical review queue, NOT a SQL parser or proof of complete
// coverage. Includes users SQL references even if no contact hint is present;
// indirect DTOs, dynamic query construction, scripts and SQL views still need
// manual review before any cutover. New file matches must be inventoried.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const inventory = require('../../docs/encryption-users-contact-leg2-review-inventory.json');
const sqlRef = /\b(?:from|join|update|into|delete\s+from)\s+(?:["']?public["']?\.)?["']?users["']?\b/i;
const dynamicRef = /["'`]users["'`]/i;
const contactHint = /\b(?:email|phone|phone_number|phone_e164|email_blind_index|phone_blind_index|email_encrypted|phone_encrypted)\b/i;
const operatorInfrastructure = [
  'scripts/userContactReadiness.js', 'scripts/rehearseUserContactReadinessPglite.cjs',
  'scripts/rehearseUserContactMissingPairRepairPglite.cjs', 'scripts/user-contact-missing-pair-proof.test.cjs',
  'scripts/rehearseStrictUserContactRead.cjs',
];
// Named indirect query-builder consumer with no direct users SQL token.
const reviewedIndirect = ['controllers/disputeAdminController.js'];
const wildcard = /\b(?:select|returning)\b[^;\n]{0,180}\*/i;
function candidates() {
  const files = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const relative = path.relative(root, full).split(path.sep).join('/');
      if (entry.isDirectory()) {
        if (!['__tests__', 'migrations', 'node_modules', 'public', 'vendor'].includes(entry.name)) walk(full);
      } else if (/\.(?:js|cjs|mjs|ts)$/.test(entry.name) && !relative.startsWith('scripts/')) {
        const code = fs.readFileSync(full, 'utf8');
        if (sqlRef.test(code) || dynamicRef.test(code)) files.push(relative);
      }
    }
  }
  walk(root);
  // These intentionally staged owner-only/synthetic scripts are explicitly
  // tracked; the remaining operational scripts still need manual review.
  for (const file of [...operatorInfrastructure,...reviewedIndirect]) {
    if (!fs.existsSync(path.join(root,file))) throw new Error('Missing inventoried operator infrastructure: '+file);
    files.push(file);
  }
  return files.sort();
}
test('every conservative direct/dynamic users contact candidate has named review disposition', () => {
  expect(Object.keys(inventory).sort()).toEqual(candidates());
  for (const [file, entry] of Object.entries(inventory)) {
    expect(['staged', 'in-progress', 'unreviewed', 'writer-or-audit-only', 'not-contact-reader']).toContain(entry.status);
    expect(typeof entry.contactHint).toBe('boolean');
    expect(typeof entry.wildcardHint).toBe('boolean');
    // Do not allow a dormant gate to be turned on with pending review.
    if (entry.status === 'unreviewed' || entry.status === 'in-progress') expect(require('../security/userContactReadActivation').encryptedReads).toBe(false);
  }
});

// A future proof-gated activation release must explicitly review this gate.
test('strict contact reader source release requires every runtime candidate reviewed', () => {
  expect(require('../security/userContactReadActivation').encryptedReads).toBe(true);
  expect(Object.values(inventory).filter(e => ['unreviewed','in-progress'].includes(e.status))).toHaveLength(0);
});
