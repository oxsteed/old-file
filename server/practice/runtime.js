'use strict';

function appMode(env = process.env) {
  return String(env.OXSTEED_APP_MODE || 'standard').trim().toLowerCase();
}

function isPracticeMode(env = process.env) {
  return appMode(env) === 'practice';
}

function normalizePracticeUrl(value, name) {
  let parsed;
  try {
    parsed = new URL(String(value || ''));
  } catch {
    throw new Error(`${name} must be an absolute HTTPS URL`);
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error(`${name} must be an absolute HTTPS URL without credentials, query, or fragment`);
  }
  return parsed;
}

module.exports = { appMode, isPracticeMode, normalizePracticeUrl };
