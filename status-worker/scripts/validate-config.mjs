import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SECRET_NAMES = [
  'STATUS_PII_KEY',
  'STATUS_HEARTBEAT_SECRET',
  'RESEND_API_KEY',
  'TURNSTILE_SECRET',
];

function sectionText(text, header) {
  const escaped = header.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`^${escaped}\\s*$`, 'm').exec(text);
  if (!match) return '';
  const rest = text.slice(match.index + match[0].length);
  const next = /^\[.*\]\s*$/m.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}

function valueIn(section, key) {
  const match = new RegExp(`^${key}\\s*=\\s*"([^"]*)"\\s*$`, 'm').exec(section);
  return match ? match[1] : null;
}

export function validateStatusWorkerConfig(wranglerToml, readme = '') {
  const errors = [];
  const fail = (message) => errors.push(message);
  const topLevel = wranglerToml.split(/^\[.*\]\s*$/m)[0] || '';
  const vars = sectionText(wranglerToml, '[vars]');
  const previewVars = sectionText(wranglerToml, '[previews.vars]');
  const previewStart = wranglerToml.indexOf('[previews]');
  const previews = previewStart >= 0 ? wranglerToml.slice(previewStart) : '';
  const production = previewStart >= 0 ? wranglerToml.slice(0, previewStart) : wranglerToml;

  if (/REPLACE_WITH|=\s*"[^"]*placeholder/i.test(wranglerToml)) {
    fail('wrangler.toml must not contain placeholder configuration');
  }
  if (/\bsed\b/.test(wranglerToml) || /\bsed\b[^\n]*wrangler/i.test(readme)) {
    fail('status Worker config must not depend on sed build-time substitution');
  }
  if (!/^name\s*=\s*"oxsteed-status"\s*$/m.test(topLevel)) fail('Worker name must be oxsteed-status');
  if (!/^workers_dev\s*=\s*false\s*$/m.test(topLevel)) fail('production workers.dev must stay disabled');
  if (!/^preview_urls\s*=\s*true\s*$/m.test(topLevel)) fail('preview URLs must stay explicitly enabled');
  if (!/pattern\s*=\s*"status\.oxsteed\.com\/\*"/.test(topLevel)
    || !/zone_name\s*=\s*"oxsteed\.com"/.test(topLevel)) {
    fail('production route must be status.oxsteed.com/* on oxsteed.com');
  }
  if (!/\[assets\][\s\S]*?binding\s*=\s*"ASSETS"/.test(production)) fail('ASSETS binding is required');
  if (!/\[triggers\][\s\S]*?crons\s*=\s*\["\* \* \* \* \*"\]/.test(production)) {
    fail('production cron trigger is required');
  }

  const productionVars = {
    STATUS_ENVIRONMENT: 'production',
    STATUS_PREVIEW_READ_ONLY: 'false',
    STATUS_SITE_URL: 'https://status.oxsteed.com',
  };
  for (const [key, expected] of Object.entries(productionVars)) {
    if (valueIn(vars, key) !== expected) fail(`production ${key} must be ${expected}`);
  }
  for (const key of ['STATUS_FROM_EMAIL', 'STATUS_ADMIN_OWNERS', 'ACCESS_TEAM_DOMAIN', 'ACCESS_AUD']) {
    if (!valueIn(vars, key)) fail(`production ${key} must be non-empty`);
  }
  if (!/^[a-f0-9]{64}$/.test(valueIn(vars, 'ACCESS_AUD') || '')) {
    fail('production ACCESS_AUD must be a 64-character hex audience');
  }
  for (const secret of SECRET_NAMES) {
    if (new RegExp(`^${secret}\\s*=`, 'm').test(wranglerToml)) {
      fail(`${secret} is a secret and must stay in Cloudflare, not wrangler.toml`);
    }
  }

  const d1 = sectionText(production, '[[d1_databases]]');
  const kv = sectionText(production, '[[kv_namespaces]]');
  const r2 = sectionText(production, '[[r2_buckets]]');
  const databaseId = valueIn(d1, 'database_id');
  const kvId = valueIn(kv, 'id');
  const bucketName = valueIn(r2, 'bucket_name');
  if (valueIn(d1, 'binding') !== 'STATUS_DB' || valueIn(d1, 'database_name') !== 'oxsteed-status') {
    fail('production D1 binding must be STATUS_DB for oxsteed-status');
  }
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(databaseId || '')) {
    fail('production D1 database_id must be a UUID');
  }
  if (valueIn(kv, 'binding') !== 'STATUS_KV') fail('production KV binding must be STATUS_KV');
  if (!/^[a-f0-9]{32}$/.test(kvId || '')) fail('production KV id must be 32 hex characters');
  if (valueIn(r2, 'binding') !== 'STATUS_R2' || bucketName !== 'oxsteed-status-postmortems') {
    fail('production R2 binding must be STATUS_R2 for oxsteed-status-postmortems');
  }

  if (!previews) fail('previews block is required');
  if (valueIn(previewVars, 'STATUS_ENVIRONMENT') !== 'preview') {
    fail('preview STATUS_ENVIRONMENT must be preview');
  }
  if (valueIn(previewVars, 'STATUS_PREVIEW_READ_ONLY') !== 'true') {
    fail('preview STATUS_PREVIEW_READ_ONLY must be true');
  }
  for (const key of [
    'STATUS_SITE_URL',
    'STATUS_FROM_EMAIL',
    'STATUS_ADMIN_OWNERS',
    'STATUS_ADMIN_COMMANDERS',
    'STATUS_ADMIN_EDITORS',
    'STATUS_ADMIN_VIEWERS',
    'ACCESS_TEAM_DOMAIN',
    'ACCESS_AUD',
  ]) {
    if (valueIn(previewVars, key) !== '') fail(`preview ${key} must stay empty until isolated preview identity exists`);
  }
  if (/\[\[previews\.(d1_databases|kv_namespaces|r2_buckets)\]\]/.test(previews)) {
    fail('preview must not bind storage until isolated preview resources exist');
  }
  if (/\[previews\.(triggers|routes)\]|crons\s*=|routes\s*=/.test(previews)) {
    fail('preview must not define cron triggers or production routes');
  }
  for (const productionValue of [
    databaseId,
    kvId,
    bucketName,
    valueIn(vars, 'ACCESS_AUD'),
    valueIn(vars, 'STATUS_ADMIN_OWNERS'),
    valueIn(vars, 'STATUS_SITE_URL'),
  ]) {
    if (productionValue && previews.includes(productionValue)) {
      fail('preview config must not contain production resource or identity values');
      break;
    }
  }

  if (readme) {
    for (const required of [
      'npx wrangler deploy',
      'npx wrangler preview --ignore-base-config',
      'status-worker/**',
      'Secrets stay in Cloudflare',
    ]) {
      if (!readme.includes(required)) fail(`README must document ${required}`);
    }
  }

  return errors;
}

async function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const [wranglerToml, readme] = await Promise.all([
    readFile(join(root, 'wrangler.toml'), 'utf8'),
    readFile(join(root, 'README.md'), 'utf8'),
  ]);
  const errors = validateStatusWorkerConfig(wranglerToml, readme);
  if (errors.length) {
    console.error(errors.map((error) => `- ${error}`).join('\n'));
    process.exitCode = 1;
    return;
  }
  console.log('status Worker config valid: production bindings present, preview fail-closed');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
