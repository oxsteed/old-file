// Wiring regression test for the email-audits batch B8 (D-1015): the
// Credit page and /credit/apply must link to /verify-identity in-flow.
// These assertions read the page sources and fail if a future edit drops
// the Didit link again, leaving customers with no path to verification
// except the manual review queue.
//
// Run: node --test client/scripts/creditVerifyIdentityLinks.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const clientRoot = join(here, '..');
const creditPage = readFileSync(join(clientRoot, 'src/pages/food/OxsteedCreditPage.jsx'), 'utf8');
const applyPage = readFileSync(join(clientRoot, 'src/pages/CreditApplyPage.jsx'), 'utf8');
const panel = readFileSync(join(clientRoot, 'src/components/credit/IdentityVerificationPanel.jsx'), 'utf8');

test('B8: the Credit page mounts the identity verification panel', () => {
  assert.ok(
    creditPage.includes('IdentityVerificationPanel'),
    'OxsteedCreditPage must render IdentityVerificationPanel',
  );
  assert.ok(
    creditPage.includes('<IdentityVerificationPanel currency={currency} />'),
    'the panel must be mounted with the page currency',
  );
});

test('B8: the identity panel links to /verify-identity', () => {
  assert.ok(
    panel.includes('to="/verify-identity"'),
    'IdentityVerificationPanel must link to /verify-identity',
  );
  assert.ok(
    panel.includes('identityVerification.verifyWithDidit'),
    'the Didit link must use the localized verifyWithDidit copy',
  );
});

test('B8: the /credit/apply checklist links the identity step to /verify-identity', () => {
  assert.ok(
    applyPage.includes('to="/verify-identity"'),
    'CreditApplyPage must link the identity step to /verify-identity',
  );
  assert.ok(
    applyPage.includes("step.id === 'identity'"),
    'the link must be attached to the identity checklist step',
  );
});
