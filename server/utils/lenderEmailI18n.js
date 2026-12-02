'use strict';

const fs = require('fs');
const path = require('path');
const { normalizeEmailLanguage } = require('./emailTemplate');

/** Lender emails localize for en, es, fr, ht, ar; other languages fall back to English copy. */
const LOCALIZED_EMAIL_LANGS = new Set(['en', 'es', 'fr', 'ht', 'ar']);

const catalogCache = new Map();

function localePath(lang) {
  return path.join(__dirname, '../../client/src/locales', `${lang}.json`);
}

function loadLenderSection(lang) {
  const normalized = normalizeEmailLanguage(lang);
  const resolved = LOCALIZED_EMAIL_LANGS.has(normalized) ? normalized : 'en';
  if (!catalogCache.has(resolved)) {
    catalogCache.set(resolved, JSON.parse(fs.readFileSync(localePath(resolved), 'utf8')).lender || {});
  }
  return catalogCache.get(resolved);
}

function loadEnglishLender() {
  if (!catalogCache.has('en')) {
    catalogCache.set('en', JSON.parse(fs.readFileSync(localePath('en'), 'utf8')).lender || {});
  }
  return catalogCache.get('en');
}

function getLifecycleCopy(type, language) {
  const lender = loadLenderSection(language);
  const en = loadEnglishLender();
  return lender?.email?.lifecycle?.[type]
    || en?.email?.lifecycle?.[type]
    || { title: 'Lender update', eyebrow: 'LENDER', intro: 'Something changed on your Lender account.' };
}

function getInviteEmailCopy(language) {
  const lender = loadLenderSection(language);
  const en = loadEnglishLender();
  return lender?.email?.invite || en?.email?.invite;
}

function getCtaDashboard(language) {
  const lender = loadLenderSection(language);
  const en = loadEnglishLender();
  return lender?.email?.ctaDashboard || en?.email?.ctaDashboard || 'Open Lender dashboard';
}

function clearLenderEmailCatalogCache() {
  catalogCache.clear();
}

module.exports = {
  getLifecycleCopy,
  getInviteEmailCopy,
  getCtaDashboard,
  clearLenderEmailCatalogCache,
  LOCALIZED_EMAIL_LANGS,
};