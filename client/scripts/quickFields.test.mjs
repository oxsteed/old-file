// Quick-create: shared text-to-fields derivation, client/server parity, and
// key client-flow contracts (no Web Speech API, Detailed stays available,
// quick submits reuse the page's own handleSubmit).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deriveQuickFields, parseMoney, parseMenuText, parseReceiptText, normalizeText, QUICK_TEXT_MAX } from '../src/shared/quickFields.js';
import { renderServerCopy } from './syncQuickFields.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('server copy of quickFields is in sync (run node scripts/syncQuickFields.mjs)', () => {
  assert.equal(read('server/validation/quickFields.js'), renderServerCopy(read('client/src/shared/quickFields.js')));
});

test('job derivation picks a category and title in each supported language', () => {
  const samples = [
    'My kitchen faucet keeps leaking, need a plumber this week',
    'Mon robinet de cuisine fuit, besoin d\u2019un plombier',
    'Mi grifo de la cocina gotea, necesito un plomero',
    'Tiyo kwizin mwen ap koule, mwen bezwen yon plonbye',
    'صنبور المطبخ يسرب وأحتاج سباك',
  ];
  for (const s of samples) {
    const out = deriveQuickFields('job', s);
    assert.ok(out.category, s);
    assert.ok(out.title.length >= 10 && out.title.length <= 255, s);
    assert.equal(out.description, s.trim());
  }
});

test('unknown job text falls back to a safe category and still yields a valid title', () => {
  const out = deriveQuickFields('job', 'zzqx');
  assert.equal(out.category, 'other');
  assert.ok(out.title.length >= 10);
});

test('money parsing and budget never invent values', () => {
  assert.equal(parseMoney('about $150 for the job'), 150);
  assert.equal(parseMoney('no price mentioned'), null);
  assert.equal(deriveQuickFields('job', 'mow my lawn on saturday please').budget, null);
});

test('text is capped at QUICK_TEXT_MAX', () => {
  const out = deriveQuickFields('job', 'a'.repeat(QUICK_TEXT_MAX + 500));
  assert.ok(out.description.length <= QUICK_TEXT_MAX);
});

test('arabic normalization strips diacritics', () => {
  assert.equal(normalizeText('سَبّاك'), normalizeText('سباك'));
});

test('menu and receipt parsing', () => {
  const items = parseMenuText('Starters\nGarlic bread 5.50\nSoup 6\nMains\nGrilled chicken 14.95');
  assert.equal(items.length, 3);
  assert.equal(items[0].price, 5.5);
  const r = parseReceiptText('ACME HARDWARE\n01/12/2026\nTOTAL $42.10');
  assert.equal(r.amount, 42.1);
});

test('logistics and planned-need derivations fill bounded fields', () => {
  const l = deriveQuickFields('logistics', '500 cotton t-shirts with our logo, about $4 each');
  assert.equal(l.target_qty, '500');
  const p = deriveQuickFields('plannedNeed', 'dentist in March, $200');
  assert.equal(p.estimated_cost, 200);
  assert.ok(p.title.toLowerCase().includes('dentist'));
});

test('quick components never use the browser Web Speech API', () => {
  const dir = path.join(root, 'client/src/components/quick');
  for (const f of fs.readdirSync(dir)) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.doesNotMatch(src, /SpeechRecognition|webkitSpeech|speechSynthesis/, f);
  }
});

test('post-job keeps Detailed and routes quick submits through the existing submit', () => {
  const src = read('client/src/pages/PostJobPage.jsx');
  assert.match(src, /QuickPostFlow/);
  assert.match(src, /flow=detailed/);
  const quick = read('client/src/components/quick/QuickPostFlow.jsx');
  assert.match(quick, /termsAccepted/);
});

test('intake pages keep the detailed form behind the quick toggle', () => {
  for (const p of ['MaintenanceRequestPage', 'TradesDiagnosticRequestPage', 'BeautyIntakeRequestPage', 'CreativeIntakeRequestPage', 'ProfessionalIntakeRequestPage', 'ContinuityIntakeRequestPage']) {
    const src = read(`client/src/pages/${p}.jsx`);
    assert.match(src, /QuickModeToggle/, p);
    assert.match(src, /mrq-grid/, p);
    assert.match(src, /override \|\| form/, p);
  }
});
