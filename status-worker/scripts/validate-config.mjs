import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'smol-toml';

const EXPECTED = {
  name: 'oxsteed-status',
  main: 'src/index.js',
  compatibility_date: '2026-12-17',
  workers_dev: false,
  preview_urls: false,
  routes: [
    { pattern: 'status.oxsteed.com/*', zone_name: 'oxsteed.com' },
    {
      pattern: 'status-preview.oxsteed.com',
      custom_domain: true,
      previews_enabled: true,
      enabled: false,
    },
  ],
  assets: { directory: './public', binding: 'ASSETS', run_worker_first: true },
  triggers: { crons: ['* * * * *'] },
  vars: {
    STATUS_ENVIRONMENT: 'production',
    STATUS_PREVIEW_READ_ONLY: 'false',
    STATUS_SITE_URL: 'https://status.oxsteed.com',
    STATUS_FROM_EMAIL: 'OxSteed Status <status@oxsteed.com>',
    STATUS_ADMIN_OWNERS: 'emilejeanphilippefr@gmail.com',
    STATUS_ADMIN_COMMANDERS: '',
    STATUS_ADMIN_EDITORS: '',
    STATUS_ADMIN_VIEWERS: '',
    ACCESS_TEAM_DOMAIN: 'oxsteed.cloudflareaccess.com',
    ACCESS_AUD: 'e682cad17c644656f6e10aa896a20ba2cf0e3a88ce4b1df91f9139745cd763b8',
    STATUS_PROBE_VANTAGES: '[]',
  },
  d1_databases: [{
    binding: 'STATUS_DB',
    database_name: 'oxsteed-status',
    database_id: '03fa0036-03a8-440c-9fea-435968078e36',
  }],
  kv_namespaces: [{
    binding: 'STATUS_KV',
    id: '67ee4bc617e8485d99b69ce06f6cddc7',
  }],
  r2_buckets: [{
    binding: 'STATUS_R2',
    bucket_name: 'oxsteed-status-postmortems',
  }],
  previews: {
    vars: {
      STATUS_ENVIRONMENT: 'preview',
      STATUS_PREVIEW_READ_ONLY: 'true',
      STATUS_SITE_URL: '',
      STATUS_FROM_EMAIL: '',
      STATUS_ADMIN_OWNERS: '',
      STATUS_ADMIN_COMMANDERS: '',
      STATUS_ADMIN_EDITORS: '',
      STATUS_ADMIN_VIEWERS: '',
      ACCESS_TEAM_DOMAIN: '',
      ACCESS_AUD: '',
      STATUS_PROBE_VANTAGES: '',
    },
  },
};

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
        .map(([key, entry]) => [key, canonical(entry)]),
    );
  }
  return value;
}

function same(actual, expected) {
  return JSON.stringify(canonical(actual)) === JSON.stringify(canonical(expected));
}

export function validateStatusWorkerConfig(wranglerToml, readme = '') {
  const errors = [];
  let config;
  try {
    config = parse(wranglerToml);
  } catch (error) {
    return [`wrangler.toml must parse as TOML: ${error.message}`];
  }

  if (/REPLACE_WITH/.test(wranglerToml)) {
    errors.push('wrangler.toml must not contain placeholder configuration');
  }
  if (/\bsed\b/.test(wranglerToml) || /\bsed\b[^\n]*wrangler/i.test(readme)) {
    errors.push('status Worker config must not depend on sed build-time substitution');
  }

  // Exact allowlist: any added top-level/preview binding, route, var, secret,
  // keep_vars, service binding, queue, workflow, or changed production value
  // fails until this expected contract is deliberately updated in review.
  if (!same(config, EXPECTED)) {
    const expectedKeys = new Set(Object.keys(EXPECTED));
    for (const key of Object.keys(config)) {
      if (!expectedKeys.has(key)) errors.push(`unexpected top-level Wrangler key: ${key}`);
      else if (!same(config[key], EXPECTED[key])) errors.push(`Wrangler ${key} must match the reviewed status config exactly`);
    }
    for (const key of expectedKeys) {
      if (!(key in config)) errors.push(`missing top-level Wrangler key: ${key}`);
    }
    if (!errors.length) errors.push('Wrangler config must match the reviewed status config exactly');
  }

  if (readme) {
    for (const required of [
      'npx wrangler deploy',
      'npx wrangler preview --ignore-base-config',
      'status-worker/*',
      'Secrets stay in Cloudflare',
      'preview_urls = false',
      'status-preview.oxsteed.com',
    ]) {
      if (!readme.includes(required)) errors.push(`README must document ${required}`);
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
