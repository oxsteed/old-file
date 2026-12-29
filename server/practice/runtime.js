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
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') {
    throw new Error(`${name} must be an absolute HTTPS URL without credentials, query, or fragment`);
  }
  return parsed;
}

// The inverse fence is just as important: an ordinary application must
// never start its pool, schema probe or migrator against the practice
// service/role/database, even if a practice DSN is copied by mistake.
function assertStandardDatabaseTarget(env = process.env) {
  if (isPracticeMode(env)) return;
  if (env.PRACTICE_DEPLOYMENT === 'true') throw new Error('Standard runtime cannot use a practice database deployment');
  const practiceHost = value => /(^|[.-])practice([.-]|$)/i.test(String(value || ''));
  const practiceIdentity = value => /^practice/i.test(String(value || ''));
  for (const name of ['DATABASE_URL', 'MIGRATION_DATABASE_URL']) {
    if (!env[name]) continue;
    let url;
    try { url = new URL(env[name]); } catch { continue; } // ordinary DSN validation reports malformed URLs
    const path = decodeURIComponent(url.pathname.replace(/^\//, ''));
    const role = decodeURIComponent(url.username);
    if (practiceHost(url.hostname) || practiceIdentity(path) || practiceIdentity(role)
      || ['database', 'dbname', 'user'].some(k => url.searchParams.getAll(k).some(practiceIdentity))
      || ['host', 'hostaddr'].some(k => url.searchParams.getAll(k).some(practiceHost))) {
      throw new Error(`${name} cannot target a practice database in standard mode`);
    }
  }
  if (practiceHost(env.PGHOST) || practiceIdentity(env.PGDATABASE) || practiceIdentity(env.PGUSER)) {
    throw new Error('Standard PostgreSQL environment cannot target a practice database');
  }
}

function isDedicatedPracticeBucket(value) {
  const bucket = String(value || '');
  return /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) && /(^|[.-])practice([.-]|$)/.test(bucket);
}

// Schema/bootstrap/purge tools run before the ordinary web environment
// validator. Refuse a misconfigured target *before* connecting or applying
// any migration, then verify actual database identity and owner privilege.
function validatePracticeMigrationTarget(env = process.env) {
  if (!isPracticeMode(env) || env.PRACTICE_DEPLOYMENT !== 'true'
    || !/^practice[a-z0-9_]*$/i.test(String(env.PRACTICE_DATABASE_NAME || ''))
    || !/^[a-zA-Z_][a-zA-Z0-9_$-]{0,62}$/.test(String(env.PRACTICE_APP_DB_ROLE || ''))) {
    throw new Error('Practice maintenance requires a dedicated practice deployment and database');
  }
  let url;
  try { url = new URL(env.MIGRATION_DATABASE_URL); } catch { throw new Error('Practice migration URL is absent or invalid'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== 'practice-db' || (url.port && url.port !== '5432')
    || url.hash || [...url.searchParams.keys()].some(k => k !== 'sslmode')
    || decodeURIComponent(url.pathname.slice(1)) !== env.PRACTICE_DATABASE_NAME
    || !url.username || decodeURIComponent(url.username) === env.PRACTICE_APP_DB_ROLE) {
    throw new Error('Practice maintenance must target the isolated practice-db service as its dedicated owner');
  }
}

async function verifyPracticeMigrationIdentity(client, env = process.env) {
  const { rows } = await client.query(`SELECT current_database() AS database_name, current_user AS role_name, r.rolsuper
    FROM pg_roles r WHERE r.rolname = current_user`);
  if (rows[0]?.database_name !== env.PRACTICE_DATABASE_NAME || rows[0]?.role_name === env.PRACTICE_APP_DB_ROLE
    || rows[0]?.rolsuper !== true) throw new Error('Practice maintenance connected to an unexpected database or role');
}

module.exports = { appMode, isPracticeMode, normalizePracticeUrl, assertStandardDatabaseTarget, isDedicatedPracticeBucket, validatePracticeMigrationTarget, verifyPracticeMigrationIdentity };
