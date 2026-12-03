'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const LANGS = ['en', 'fr', 'es', 'ht', 'ar'];

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
}

function redesignKeys(lang) {
  const credit = readJson(`client/src/i18n/locales/${lang}/credit.json`);
  return credit.redesign || {};
}

function businessHub(lang) {
  const root = readJson(`client/src/locales/${lang}.json`);
  return root.businessHub || {};
}

const REQUIRED_CREDIT = ['closedLoopEyebrow', 'closedLoopTitle', 'closedLoopNote'];
const REQUIRED_BUSINESS = [
  'invoiceMarkPaidMakerCheckerNote',
  'fieldPaymentProofReference',
  'invoiceMarkPaidSecondApprover',
];

describe('open build list i18n (5 shipped locales)', () => {
  for (const lang of LANGS) {
    test(`${lang}: credit closed-loop copy (RC-10 / CREDIT-P1-2)`, () => {
      const keys = redesignKeys(lang);
      for (const key of REQUIRED_CREDIT) expect(keys[key]).toBeTruthy();
    });
    test(`${lang}: business hub mark-paid copy (BO-9)`, () => {
      const hub = businessHub(lang);
      for (const key of REQUIRED_BUSINESS) expect(hub[key]).toBeTruthy();
    });
  }
});