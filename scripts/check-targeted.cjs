#!/usr/bin/env node
'use strict';
/*
 * check-targeted: iteration-only targeted checks for a changed-file set.
 *
 * Contract (docs/build-speed-targeted-check.md):
 * - Given changed files (args) or a git diff vs a base (default
 *   origin/backup, plus staged/unstaged/untracked working-tree files),
 *   run only the checks those files can affect: scoped syntax/JSON,
 *   client typecheck, related jest / node:test suites, and the i18n,
 *   growth, tenant-identity, brand and contrast gates when their
 *   surfaces are touched.
 * - Unknown file classes fall back to a broader gate set and are named
 *   in the plan. Nothing is silently skipped: every changed file is
 *   either covered by a check, listed under an explicit skip with a
 *   reason, or named in a fallback note.
 * - This never replaces the final gate: full server suite + client
 *   build:ci + CI green on the exact head before merge.
 *
 * Isolation: jest uses ~/workspace/.jest-cache-check-targeted. DB suites
 * run only when a *_TEST_DATABASE_URL is provided, rewritten to the
 * dedicated credit_statement_test_targeted database; otherwise they are
 * listed as skipped with the reason. No shared DB is written.
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const JEST_CACHE = path.join(os.homedir(), 'workspace', '.jest-cache-check-targeted');
const TARGETED_DB = 'credit_statement_test_targeted';
const FINAL_GATE = 'Final gate unchanged before merge: full server suite + client build:ci + CI green on the exact head.';

const TENANT_SURFACES = [
  'client/src/components/TenantIdentity.jsx',
  'client/src/components/TenantIdentity.css',
  'client/src/pages/food/RestaurantOperatorShell.jsx',
  'client/src/pages/food/RestaurantRunnerPage.jsx',
  'client/src/pages/food/RestaurantInventoryPage.jsx',
  'client/src/pages/food/RestaurantPOSPage.jsx',
  'client/src/pages/food/FoodKitchenPage.jsx',
  'client/src/pages/food/FoodKioskPage.jsx',
  'client/src/pages/food/FoodQueueBoardPage.jsx',
  'client/src/pages/food/FoodOrderConfirmation.jsx',
  'client/src/pages/food/foodShared.jsx',
  'server/controllers/restaurantAppFlowController.js',
  'server/controllers/restaurantRunnerController.js',
  'server/controllers/restaurantInventoryOperationsController.js',
  'server/controllers/foodController.js',
];
const TENANT_LOCALES = ['en', 'es', 'fr', 'ht', 'ar'].map((l) => `client/src/locales/${l}.json`);

function normalize(file) {
  return String(file).replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}
function stem(file) {
  return path.posix.basename(file).replace(/\.(db\.)?(test|spec)\.[^.]+$/, '').replace(/\.[^.]+$/, '');
}
function compact(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
}
function asEntries(list) {
  return (list || []).map((e) => (typeof e === 'string' ? { path: normalize(e), content: '' } : { path: normalize(e.path), content: e.content || '' }));
}

/* Related-test mapping: a test is related when it is the changed file,
 * its stem contains / is contained by the changed stem, or its content
 * references the changed module path or basename. Content references
 * are the load-bearing leg for server requires and client imports. */
function relatedTests(file, entries) {
  const fileStem = compact(stem(file));
  const base = path.posix.basename(file);
  const noExt = file.replace(/\.[^.]+$/, '');
  const hits = [];
  for (const entry of entries) {
    if (entry.path === file) { hits.push(entry); continue; }
    const testStem = compact(stem(entry.path));
    if (fileStem.length >= 4 && testStem.length >= 4 && (testStem.includes(fileStem) || fileStem.includes(testStem))) {
      hits.push(entry); continue;
    }
    if (entry.content && (entry.content.includes(noExt) || entry.content.includes(base))) hits.push(entry);
  }
  return hits;
}

function isDbSuite(entry) {
  return /\.db\.test\.js$/.test(entry.path) || /_TEST_DATABASE_URL/.test(entry.content || '');
}

function planChecks(changedFiles, inventory = {}, options = {}) {
  const files = [...new Set((changedFiles || []).map(normalize).filter(Boolean))].sort();
  const deleted = new Set((options.deletedFiles || []).map(normalize));
  const serverTests = asEntries(inventory.serverTests);
  const clientTests = asEntries(inventory.clientTests);
  const rootTests = asEntries(inventory.rootTests);
  const checks = new Map();
  const skipped = [];
  const notes = [];
  const fallbackFiles = [];

  const add = (id, label, command, reason, extra = {}) => {
    if (!checks.has(id)) checks.set(id, { id, label, command, cwd: extra.cwd || '.', reasons: [], ...extra });
    const check = checks.get(id);
    if (reason && !check.reasons.includes(reason)) check.reasons.push(reason);
    return check;
  };
  const clientTestCheck = (entries, reason) => {
    if (!entries.length) return;
    const check = add('client-tests', 'Related client node:test suites', [], reason);
    check.files = [...new Set([...(check.files || []), ...entries.map((e) => e.path)])].sort();
    check.command = ['node', '--test', ...check.files];
  };
  const rootTestCheck = (entries, reason) => {
    if (!entries.length) return;
    const check = add('root-tests', 'Related root script tests', [], reason);
    check.files = [...new Set([...(check.files || []), ...entries.map((e) => e.path)])].sort();
    check.command = ['node', '--test', ...check.files];
  };
  const jestCheck = (entries, reason) => {
    const db = entries.filter(isDbSuite);
    const plain = entries.filter((e) => !isDbSuite(e));
    if (plain.length) {
      const check = add('server-jest', 'Related server jest suites', [], reason, { needsServerDeps: true });
      check.files = [...new Set([...(check.files || []), ...plain.map((e) => e.path)])].sort();
      check.command = jestCommand(check.files);
    }
    if (db.length) {
      if (options.includeDb) {
        const check = add('server-jest-db', `Related DB jest suites (${TARGETED_DB})`, [], reason, { needsServerDeps: true, db: true });
        check.files = [...new Set([...(check.files || []), ...db.map((e) => e.path)])].sort();
        check.command = jestCommand(check.files);
      } else {
        skipped.push({
          id: 'server-jest-db',
          files: db.map((e) => e.path).sort(),
          reason: `DB suites skipped: no *_TEST_DATABASE_URL provided. Set one (host/credentials are honored, database is rewritten to ${TARGETED_DB}) to run them; the shared test DB is never written.`,
        });
      }
    }
  };
  const gateClientTest = (name, id, label, reason) => {
    const entry = clientTests.find((e) => e.path === `client/scripts/${name}`);
    if (entry) add(id, label, ['node', '--test', entry.path], reason);
    else notes.push(`${label}: ${name} not in test inventory, gate not selected.`);
  };
  const i18nClient = (reason) => {
    add('i18n-client', 'Client i18n verify', ['npm', '--prefix', 'client', 'run', 'verify:i18n'], reason, { needsClientDeps: true });
    clientTestCheck(clientTests.filter((e) => /client\/scripts\/(i18nBootstrap|i18nDebtGates|localeShardLoaders|adminLocaleNamespaces)\.test\.mjs$/.test(e.path)), reason);
  };
  const growth = (reason) => {
    add('growth-instrumentation', 'Growth instrumentation coverage', ['node', 'scripts/growthInstrumentation.mjs', '--check'], reason, { cwd: 'client' });
    clientTestCheck(clientTests.filter((e) => e.path === 'client/scripts/growthRouteReferences.test.mjs'), reason);
  };
  const tenant = (reason) => gateClientTest('tenantIdentity.test.mjs', 'tenant-identity', 'Tenant identity gate', reason);
  const brand = (reason) => gateClientTest('brandAssets.test.mjs', 'brand-assets', 'Brand asset gate', reason);
  const contrast = (reason) => {
    add('contrast-gate', 'Contrast gate', ['node', 'scripts/contrastGate.mjs'], reason, { cwd: 'client' });
    clientTestCheck(clientTests.filter((e) => /client\/scripts\/(themeContrast|designSystemTemplates)\.test\.mjs$/.test(e.path)), reason);
  };
  const broaderFallback = (file, reason) => {
    fallbackFiles.push(file);
    notes.push(`Fallback (broader set, never silently skipped): ${file} - ${reason}`);
    add('client-typecheck', 'Client typecheck', ['npm', '--prefix', 'client', 'run', 'typecheck'], `fallback for ${file}`, { needsClientDeps: true });
    i18nClient(`fallback for ${file}`);
    growth(`fallback for ${file}`);
    tenant(`fallback for ${file}`);
    brand(`fallback for ${file}`);
    contrast(`fallback for ${file}`);
  };

  for (const file of files) {
    const exists = !deleted.has(file);
    // Scoped lint: no ESLint config exists in this repo, so the scoped
    // static leg is syntax for JS/CJS/MJS and parse for JSON.
    if (exists && /\.(js|cjs|mjs)$/.test(file) && !/\.(test|spec)\./.test(file)) {
      const check = add('syntax', 'Scoped syntax check (node --check)', [], file);
      check.files = [...new Set([...(check.files || []), file])].sort();
      check.command = ['node', '--check', '<each file>'];
      check.perFile = true;
    }
    if (exists && /\.json$/.test(file)) {
      const check = add('json-parse', 'Scoped JSON parse check', [], file);
      check.files = [...new Set([...(check.files || []), file])].sort();
      check.command = ['node', '-e', 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))', '<each file>'];
      check.perFile = true;
    }

    if (/\.md$/.test(file) || file.startsWith('docs/')) {
      notes.push(`Docs-only file, no code check selected: ${file}`);
      continue;
    }
    if (file.startsWith('scripts/check-targeted')) {
      rootTestCheck(rootTests.filter((e) => e.path === 'scripts/check-targeted.test.cjs'), file);
      continue;
    }
    if (/^scripts\/[^/]+\.test\.cjs$/.test(file)) { rootTestCheck([{ path: file, content: '' }], file); continue; }
    if (file.startsWith('scripts/')) {
      if (/check-migration-history|check-hardcoded-fees/.test(file)) {
        add('migration-history', 'Migration history checks',
          ['node', '--test', 'scripts/check-migration-history.test.cjs'], file);
      }
      const rel = relatedTests(file, rootTests);
      if (rel.length) rootTestCheck(rel, file);
      else notes.push(`No related root script test found for ${file}; syntax check is the scoped leg.`);
      continue;
    }
    if (file.startsWith('server/migrations/') || file.startsWith('server/migrations-clickhouse/')) {
      add('migration-history', 'Migration history checks',
        ['node', '--test', 'scripts/check-migration-history.test.cjs'], file);
      add('migration-history-run', 'Migration history vs base',
        ['node', 'scripts/check-migration-history.cjs'], file);
      const rel = relatedTests(file, serverTests);
      if (rel.length) jestCheck(rel, file);
      else notes.push(`No jest suite references ${file}; migration-history checks are the scoped leg and DB verification stays with the final gate.`);
      continue;
    }
    if (file.startsWith('client/src/locales/') || file.startsWith('client/public/locales/') || file.startsWith('client/src/i18n/')) {
      i18nClient(file);
      if (TENANT_LOCALES.includes(file)) tenant(file);
      continue;
    }
    if (file.startsWith('server/locales/') || file === 'server/locales_reference.json') {
      add('i18n-server', 'Server i18n verify', ['npm', '--prefix', 'server', 'run', 'verify:i18n'], file, { needsServerDeps: true });
      continue;
    }
    if (file.startsWith('client/src/growth/') || file.startsWith('server/growth/')
      || /^client\/scripts\/growth/.test(file) || file.endsWith('growth/events/elementKeys.json')) {
      growth(file);
      if (file.startsWith('server/')) jestCheck(relatedTests(file, serverTests), file);
      if (file.startsWith('client/src/')) {
        add('client-typecheck', 'Client typecheck', ['npm', '--prefix', 'client', 'run', 'typecheck'], file, { needsClientDeps: true });
      }
      continue;
    }
    if (TENANT_SURFACES.includes(file)) tenant(file);
    if (/logo|brand|OxSteedIcon/i.test(file) || file.startsWith('client/public/icons/')
      || file === 'client/public/manifest.json' || file.startsWith('server/assets/brand/')) brand(file);
    if (/\.css$/.test(file) || /tailwind\.config|postcss\.config|theme|designSystem/i.test(file)) contrast(file);

    if (file.startsWith('client/scripts/')) {
      if (/\.test\.mjs$/.test(file)) clientTestCheck([{ path: file, content: '' }], file);
      else if (/verify-i18n|splitLocaleCatalogs/.test(file)) i18nClient(file);
      else if (/contrastGate|contrastBaseline/.test(file)) contrast(file);
      else {
        const rel = relatedTests(file, clientTests);
        if (rel.length) clientTestCheck(rel, file);
        else notes.push(`No related client test found for ${file}; syntax check is the scoped leg.`);
      }
      continue;
    }
    if (file.startsWith('client/')) {
      if (/client\/(package(-lock)?\.json|tsconfig\.json|vite\.config\..*)$/.test(file)) {
        broaderFallback(file, 'client build/config change can affect every client gate');
        continue;
      }
      if (/\.(jsx?|tsx?)$/.test(file)) {
        add('client-typecheck', 'Client typecheck', ['npm', '--prefix', 'client', 'run', 'typecheck'], file, { needsClientDeps: true });
        add('client-frontend-references', 'Frontend references verify',
          ['npm', '--prefix', 'client', 'run', 'verify:frontend-references'], file, { needsClientDeps: true });
        if (/\.(jsx|tsx)$/.test(file)) {
          add('client-inline-styles', 'No-new-inline-styles check',
            ['node', 'scripts/noNewInlineStyles.mjs'], file, { cwd: 'client' });
        }
      }
      if (/\.test\.mjs$/.test(file)) { clientTestCheck([{ path: file, content: '' }], file); continue; }
      const rel = relatedTests(file, clientTests);
      if (rel.length) clientTestCheck(rel, file);
      else if (/\.(jsx?|tsx?|css)$/.test(file)) {
        notes.push(`No related client test found for ${file}; typecheck/references/gates above are the scoped leg.`);
      }
      continue;
    }
    if (file.startsWith('server/')) {
      if (/server\/(package(-lock)?\.json)$/.test(file)) {
        broaderFallback(file, 'server dependency change can affect every suite');
        add('server-jest-full', 'Full server jest suite (fallback)', jestCommand([]), file, { needsServerDeps: true });
        continue;
      }
      if (/^server\/__tests__\/.*\.test\.js$/.test(file)) {
        const entry = serverTests.find((e) => e.path === file) || { path: file, content: '' };
        jestCheck([entry], file);
        continue;
      }
      const rel = relatedTests(file, serverTests);
      if (rel.length) jestCheck(rel, file);
      else {
        fallbackFiles.push(file);
        notes.push(`Fallback (broader set, never silently skipped): no jest suite references ${file}, so the full server suite is selected for iteration.`);
        add('server-jest-full', 'Full server jest suite (fallback)', jestCommand([]), file, { needsServerDeps: true });
      }
      continue;
    }
    if (file.startsWith('status-worker/')) {
      add('status-worker-tests', 'Status worker tests', ['npm', '--prefix', 'status-worker', 'test'], file);
      continue;
    }
    if (file.startsWith('android/') || file.startsWith('iOS/') || file.startsWith('native/')) {
      skipped.push({
        id: 'native-platform',
        files: [file],
        reason: 'No local targeted check is wired for native code; the Android/iOS CI workflows in the final gate cover it. Listed here so it is never silently skipped.',
      });
      continue;
    }
    // Unknown class: broader set, named, never silently skipped.
    broaderFallback(file, 'unknown file class');
    if (!file.startsWith('client/')) {
      add('server-jest-full', 'Full server jest suite (fallback)', jestCommand([]), `fallback for ${file}`, { needsServerDeps: true });
    }
  }

  return {
    files,
    checks: [...checks.values()],
    skipped,
    notes,
    fallbackFiles: [...new Set(fallbackFiles)].sort(),
    finalGate: FINAL_GATE,
  };
}

function jestCommand(files) {
  return [
    'node', 'server/node_modules/jest/bin/jest.js',
    ...files.map((f) => f.replace(/^server\//, '')),
    '--runInBand', '--forceExit', `--cacheDirectory=${JEST_CACHE}`,
  ];
}

/* Rewrite a provided *_TEST_DATABASE_URL to the dedicated targeted DB,
 * honoring its host/credentials. Returns null when none is provided. */
function targetedDbEnv(env = process.env) {
  const key = Object.keys(env).find((k) => /_TEST_DATABASE_URL$/.test(k) && env[k]);
  if (!key) return null;
  let url;
  try { url = new URL(env[key]); } catch { return null; }
  url.pathname = `/${TARGETED_DB}`;
  const value = url.toString();
  const out = { DATABASE_URL: value };
  for (const k of Object.keys(env)) if (/_TEST_DATABASE_URL$/.test(k)) out[k] = value;
  out.STATEMENT_TEST_DATABASE_URL = value;
  return out;
}

function scanInventory(root, files = []) {
  /* Lazy by file class: reading every suite's content is the slow leg,
   * so a locale-only diff never scans the 2,000 server suites. */
  const needsServer = files.some((f) => f.startsWith('server/'));
  const needsRoot = files.some((f) => f.startsWith('scripts/'));
  const needsClient = files.some((f) => f.startsWith('client/')
    || TENANT_SURFACES.includes(f) || /package(-lock)?\.json$/.test(f)
    || (!/^(server|scripts|docs|status-worker|android|iOS|native)\//.test(f) && !/\.md$/.test(f)));
  const read = (dir, pattern) => {
    const abs = path.join(root, dir);
    if (!fs.existsSync(abs)) return [];
    return fs.readdirSync(abs)
      .filter((name) => pattern.test(name))
      .map((name) => {
        const rel = `${dir}/${name}`;
        let content = '';
        try { content = fs.readFileSync(path.join(root, rel), 'utf8').slice(0, 200000); } catch { /* unreadable: stem leg only */ }
        return { path: rel, content };
      });
  };
  const walkClientSrc = (dir) => {
    const abs = path.join(root, dir);
    if (!fs.existsSync(abs)) return [];
    return fs.readdirSync(abs, { withFileTypes: true }).flatMap((d) => {
      const rel = `${dir}/${d.name}`;
      if (d.isDirectory()) return d.name === 'node_modules' ? [] : walkClientSrc(rel);
      if (!/\.test\.mjs$/.test(d.name)) return [];
      let content = '';
      try { content = fs.readFileSync(path.join(root, rel), 'utf8').slice(0, 200000); } catch { /* stem leg only */ }
      return [{ path: rel, content }];
    });
  };
  return {
    serverTests: needsServer ? read('server/__tests__', /\.test\.js$/) : [],
    clientTests: needsClient ? [...read('client/scripts', /\.test\.mjs$/), ...walkClientSrc('client/src')] : [],
    rootTests: needsRoot ? read('scripts', /\.test\.cjs$/) : [],
  };
}

function gitFiles(root, base) {
  const run = (args) => {
    const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    return r.status === 0 ? r.stdout.split('\n').filter(Boolean) : [];
  };
  const deleted = new Set([
    ...run(['diff', '--name-only', '--diff-filter=D', `${base}...HEAD`]),
    ...run(['diff', '--name-only', '--diff-filter=D']),
    ...run(['diff', '--name-only', '--diff-filter=D', '--cached']),
  ]);
  const files = [
    ...run(['diff', '--name-only', `${base}...HEAD`]),
    ...run(['diff', '--name-only']),
    ...run(['diff', '--name-only', '--cached']),
    ...run(['ls-files', '--others', '--exclude-standard']),
  ];
  return { files: [...new Set(files)], deletedFiles: [...deleted] };
}

function printPlan(plan) {
  console.log(`check-targeted (iteration only): ${plan.files.length} changed file(s)`);
  for (const f of plan.files) console.log(`  changed: ${f}`);
  if (!plan.checks.length) console.log('  no checks selected (see notes/skips below)');
  for (const check of plan.checks) {
    console.log(`  [${check.id}] ${check.label}`);
    console.log(`      $ ${check.command.join(' ')}${check.cwd !== '.' ? `  (cwd: ${check.cwd})` : ''}`);
    for (const reason of check.reasons) console.log(`      because: ${reason}`);
  }
  for (const skip of plan.skipped) console.log(`  SKIPPED [${skip.id}] ${skip.files.join(', ')}: ${skip.reason}`);
  for (const note of plan.notes) console.log(`  note: ${note}`);
  console.log(`  ${plan.finalGate}`);
}

function main(argv = process.argv.slice(2)) {
  const root = process.cwd();
  let base = 'origin/backup';
  let dryRun = false;
  let json = false;
  const args = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dry-run') dryRun = true;
    else if (argv[i] === '--json') json = true;
    else if (argv[i] === '--base') { base = argv[i + 1]; i += 1; }
    else if (argv[i] === '--help' || argv[i] === '-h') {
      console.log('Usage: node scripts/check-targeted.cjs [--base origin/backup] [--dry-run] [--json] [changed files...]');
      console.log(FINAL_GATE);
      return 0;
    } else args.push(argv[i]);
  }
  let files = args;
  let deletedFiles = [];
  if (!files.length) {
    ({ files, deletedFiles } = gitFiles(root, base));
  } else {
    deletedFiles = files.filter((f) => !fs.existsSync(path.join(root, f)));
  }
  const dbEnv = targetedDbEnv();
  const plan = planChecks(files, scanInventory(root, files), { deletedFiles, includeDb: Boolean(dbEnv) });
  if (json) console.log(JSON.stringify(plan, null, 2));
  else printPlan(plan);
  if (dryRun) return 0;
  if (!plan.checks.length) return 0;

  for (const check of plan.checks) {
    if (check.needsClientDeps && !fs.existsSync(path.join(root, 'client/node_modules'))) {
      console.error(`check-targeted: client/node_modules missing, cannot run [${check.id}]. Run: npm --prefix client ci`);
      return 1;
    }
    if (check.needsServerDeps && !fs.existsSync(path.join(root, 'server/node_modules/jest/bin/jest.js'))) {
      console.error(`check-targeted: server jest missing, cannot run [${check.id}]. Run: npm --prefix server ci`);
      return 1;
    }
    const env = { ...process.env, ...(check.db ? dbEnv : {}) };
    if (!env.NODE_OPTIONS) env.NODE_OPTIONS = '--max-old-space-size=4096';
    const commands = check.perFile
      ? check.files.map((f) => check.command.map((part) => (part === '<each file>' ? f : part)))
      : [check.command];
    for (const command of commands) {
      console.log(`\n$ ${command.join(' ')}`);
      const r = spawnSync(command[0], command.slice(1), {
        cwd: path.join(root, check.cwd), stdio: 'inherit', env,
      });
      if (r.status !== 0) {
        console.error(`check-targeted: [${check.id}] failed (exit ${r.status}). Stopping; later checks not run.`);
        return r.status || 1;
      }
    }
  }
  console.log('\ncheck-targeted: selected iteration checks passed.');
  console.log(FINAL_GATE);
  return 0;
}

if (require.main === module) process.exit(main());

module.exports = { planChecks, relatedTests, targetedDbEnv, JEST_CACHE, TARGETED_DB, FINAL_GATE };
