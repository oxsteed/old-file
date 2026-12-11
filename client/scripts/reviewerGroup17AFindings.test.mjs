// Group 17 slice A findings, client half: G17-A6 the reviewer queue
// defaults to open (claimed work visible), G17-A1 decide controls hide
// for a non-owner with the owner hint, G17-A3 no reason code rides an
// information request and no reason line renders for one, G17-A4 a
// templated question renders from its key in the applicant's language,
// G17-A5 provisioning mutations send Idempotency-Key.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const queue = read('src/admin/pages/AccessRequestsQueue.jsx');
const applications = read('src/pages/Settings/ApplicationsPage.jsx');
const editor = read('src/components/registration/AccessRequestEditor.jsx');
const inbox = read('src/components/applications/ApplicationsInbox.jsx');
const provApi = read('src/api/signupProvisioning.js');

test('G17-A6: queue defaults to open and offers the Open status', () => {
  assert.match(queue, /const STATUSES = \['open', 'submitted'/);
  assert.match(queue, /useState\('open'\)/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(read(`src/i18n/locales/${lang}/common.json`));
    assert.ok(catalog.progressiveAccess.status.open, `${lang} status.open`);
    // G17-A4: every template body exists in the applicant's catalog.
    for (const key of ['missing_document', 'clarify_answer', 'identity_proof', 'business_details', 'payout_setup', 'reports_scope', 'franchise_territory']) {
      assert.ok(catalog.progressiveAccess.questionTemplates[key].body, `${lang} template ${key}`);
    }
  }
});

test('G17-A1: decide controls hide for a non-owner, owner hint shows, both halves', () => {
  assert.match(queue, /const decideBlocked = data\.canDecide === false/);
  assert.match(queue, /!decideBlocked \|\| !\['approve', 'decline', 'request_information'\]\.includes\(a\)/);
  assert.match(queue, /req\.canDecide === false/);
  assert.match(queue, /req\.canDecide !== false/);
  assert.ok((queue.match(/progressiveAccess\.admin\.errors\.notOwner/g) || []).length >= 2);
});

test('G17-A3: no reason code on an information request, no reason line for one', () => {
  assert.match(queue, /reasonCode: decision === 'approve' \|\| decision === 'decline' \? reasonCode : undefined/);
  assert.match(applications, /\['approved', 'declined'\]\.includes\(r\.status\)/);
  assert.doesNotMatch(applications, /\['approved', 'declined', 'needs_information'\]\.includes\(r\.status\)/);
});

test('G17-A4: templated question renders from its key, stored text is the fallback', () => {
  assert.match(editor, /informationTemplateKey/);
  assert.match(editor, /questionTemplates\.\$\{request\.informationTemplateKey\}\.body/);
  assert.match(inbox, /reviewerPromptTemplateKey/);
  // Editing a templated question in the queue drops the key to custom,
  // so reviewer edits are never replaced by the template body.
  assert.match(queue, /setTemplateKey\('custom'\)/);
});

test('G17-A5: every provisioning mutation sends an Idempotency-Key', () => {
  const mutations = provApi.match(/api\.(post|put)\(/g) || [];
  const keyed = provApi.match(/withKey\(key\)/g) || [];
  assert.ok(mutations.length >= 19, `mutations ${mutations.length}`);
  assert.equal(keyed.length, mutations.length);
  // The queue reuses one key per action + version on retry.
  assert.match(queue, /provKeyFor/);
  assert.match(queue, /provDecideKeys/);
});
