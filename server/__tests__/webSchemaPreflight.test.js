'use strict';

const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { verifyWebSchema } = require('../services/webSchemaPreflight');
const { prepareRuntimeSchema } = require('../scripts/prepare-runtime-schema.cjs');
let migrationsDir;
const file = '20261029000000_synthetic.sql';
const sql = 'CREATE TABLE synthetic_must_not_execute(id int);';
const checksum = crypto.createHash('sha256').update(sql).digest('hex');
beforeEach(() => { migrationsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oxsteed-schema-')); fs.writeFileSync(path.join(migrationsDir, file), sql); });
afterEach(() => fs.rmSync(migrationsDir, { recursive: true, force: true }));
function fixture(rows) {
  const client = { query: jest.fn(async statement => ({ rows: statement.startsWith('SELECT ') ? rows : [] })), release: jest.fn() };
  return { client, pool: { connect: jest.fn().mockResolvedValue(client) }, migrationsDir };
}
test('a compatible catalog is inspected in a read-only transaction without importing or executing SQL', async () => {
  const f = fixture([{ filename: file, status: 'applied', checksum }]);
  await expect(verifyWebSchema(f)).resolves.toEqual({ ok: true, appliedMigrations: 1, checksumVerified: 1, legacyUnverified: 0 });
  expect(f.client.query.mock.calls.map(([statement]) => statement)).toEqual(['BEGIN READ ONLY',"SET LOCAL statement_timeout = '10s'",'SELECT filename, status, checksum FROM "public"._migrations','COMMIT']);
  expect(f.client.release).toHaveBeenCalledTimes(1);
});
test.each([
  [[], 'pending'],
  [[{ filename: file, status: 'failed', checksum }], 'incomplete'],
  [[{ filename: file, status: 'applying', checksum }], 'incomplete'],
  [[{ filename: file, status: 'applied', checksum: '0'.repeat(64) }], 'changed'],
  [[{ filename: file, status: 'applied', checksum }, { filename: 'unexpected.sql', status: 'applied', checksum }], 'unexpected'],
])('incompatible metadata refuses promotion without backfill, retry or DDL', async (rows, kind) => {
  const f = fixture(rows);
  await expect(verifyWebSchema(f)).rejects.toMatchObject({ code: 'WEB_SCHEMA_NOT_READY', counts: { [kind]: 1 } });
  expect(f.client.query.mock.calls.at(-1)[0]).toBe('ROLLBACK');
  expect(f.client.query.mock.calls.every(([statement]) => /^(BEGIN READ ONLY|SET LOCAL|SELECT|ROLLBACK)/.test(statement))).toBe(true);
  expect(f.client.release).toHaveBeenCalledTimes(1);
});
test('legacy applied rows preserve the runner policy without claiming historical verification or writing a baseline', async () => {
  const f = fixture([{ filename: file, status: 'applied', checksum: null }]);
  await expect(verifyWebSchema(f)).resolves.toEqual({ ok: true, appliedMigrations: 1, checksumVerified: 0, legacyUnverified: 1 });
  expect(f.client.query.mock.calls.some(([statement]) => /UPDATE|INSERT|CREATE|ALTER/.test(statement))).toBe(false);
});
test('an unavailable migration table is not created by the web checker', async () => {
  const f = fixture([]);
  f.client.query.mockImplementation(async statement => { if (statement.startsWith('SELECT ')) throw Object.assign(Error('Synthetic unavailable table'),{ code: '42P01' }); return { rows: [] }; });
  await expect(verifyWebSchema(f)).rejects.toMatchObject({ code: '42P01' });
  expect(f.client.query.mock.calls.at(-1)[0]).toBe('ROLLBACK');
  expect(f.client.query.mock.calls.some(([statement]) => /CREATE|ALTER|INSERT|UPDATE/.test(statement))).toBe(false);
});
test('startup dispatches web verification and combined migration independently, rejecting unknown roles first', async () => {
  const verify = jest.fn().mockResolvedValue({ ok: true }), migrate = jest.fn().mockResolvedValue(undefined);
  await prepareRuntimeSchema({ env: { OXSTEED_RUNTIME_ROLE: 'web' }, verify, migrate });
  expect(verify).toHaveBeenCalledTimes(1); expect(migrate).not.toHaveBeenCalled();
  await prepareRuntimeSchema({ env: {}, verify, migrate });
  expect(migrate).toHaveBeenCalledTimes(1);
  await expect(prepareRuntimeSchema({ env: { OXSTEED_RUNTIME_ROLE: 'unrecognized' }, verify, migrate })).rejects.toThrow('Invalid OXSTEED_RUNTIME_ROLE');
  expect(verify).toHaveBeenCalledTimes(1); expect(migrate).toHaveBeenCalledTimes(1);
});
test('ordinary runtime cannot opt into a fresh baseline provisioner or unknown strategy', async () => {
  const verify=jest.fn(),migrate=jest.fn();
  for(const strategy of ['fresh-baseline','unknown']) for(const role of ['web','combined']){
    await expect(prepareRuntimeSchema({env:{OXSTEED_RUNTIME_ROLE:role,OXSTEED_MIGRATION_STRATEGY:strategy},verify,migrate})).rejects.toMatchObject({code:'FRESH_BASELINE_APPLICATION_STARTUP_REFUSED'});
  }
  expect(verify).not.toHaveBeenCalled();expect(migrate).not.toHaveBeenCalled();
});

test('explicit external standard combined startup only verifies; a failed proof never falls back to migrations', async () => {
  const verify = jest.fn().mockResolvedValue({ ok: true }), migrate = jest.fn();
  const env = { OXSTEED_EXTERNAL_RUNTIME_SCHEMA: 'true', OXSTEED_RUNTIME_ROLE: 'combined' };
  await expect(prepareRuntimeSchema({ env, verify, migrate })).resolves.toEqual({ok:true});
  expect(verify).toHaveBeenCalledWith(env);
  verify.mockRejectedValueOnce(Object.assign(Error('fixture pending schema'), {code:'WEB_SCHEMA_NOT_READY'}));
  await expect(prepareRuntimeSchema({env,verify,migrate})).rejects.toMatchObject({code:'WEB_SCHEMA_NOT_READY'});
  expect(migrate).not.toHaveBeenCalled();
});
test.each([
  {MIGRATION_DATABASE_URL:'postgres://fixture:synthetic@db/catalog'},
  {MIGRATION_DATABASE_URL:''},
  {OXSTEED_APP_MODE:'practice'},
  {PRACTICE_DEPLOYMENT:'true'},
  {OXSTEED_MIGRATION_STRATEGY:'fresh-baseline'},
  {OXSTEED_EXTERNAL_RUNTIME_SCHEMA:'TRUE'},
])('external standard startup refuses conflicting or malformed configuration before connecting',async extra=>{
  const verify=jest.fn(),migrate=jest.fn();
  const env={OXSTEED_EXTERNAL_RUNTIME_SCHEMA:'true',...extra};
  const {usesExternalRuntimeSchema}=require('../utils/externalSchemaMode');
  expect(()=>usesExternalRuntimeSchema(env)).toThrow('Standard external runtime schema configuration refused');
  await expect(prepareRuntimeSchema({env,verify,migrate})).rejects.toMatchObject({code:'EXTERNAL_RUNTIME_SCHEMA_REFUSED'});
  expect(verify).not.toHaveBeenCalled();expect(migrate).not.toHaveBeenCalled();
});
test('explicit false and absent gate preserve existing combined and practice dispatch',async()=>{
  const verify=jest.fn(),migrate=jest.fn();
  await prepareRuntimeSchema({env:{OXSTEED_EXTERNAL_RUNTIME_SCHEMA:'false',OXSTEED_RUNTIME_ROLE:'combined'},verify,migrate});
  expect(migrate).toHaveBeenCalledTimes(1);expect(verify).not.toHaveBeenCalled();
  await prepareRuntimeSchema({env:{OXSTEED_APP_MODE:'practice',PRACTICE_MIGRATIONS_MANAGED:'true'},verify,migrate});
  expect(verify).toHaveBeenCalledTimes(1);
});

function externalFixture(rows, overrides = {}) {
  const f = fixture(rows);
  const role = {identity_ok:true,memberships_ok:true,ownership_ok:true,permanent_create_ok:true,ledger_ok:true,...overrides};
  f.client.query.mockImplementation(async statement => ({rows: statement.startsWith('WITH runtime AS') ? [role] : statement.startsWith('SELECT ') ? rows : []}));
  return {...f,externalRuntime:true};
}
test('external role admission and the checksummed ledger are checked on one read-only connection', async () => {
  const f=externalFixture([{filename:file,status:'applied',checksum}]);
  await expect(verifyWebSchema(f)).resolves.toEqual({ok:true,appliedMigrations:1,checksumVerified:1,legacyUnverified:0});
  const statements=f.client.query.mock.calls.map(([statement])=>statement);
  expect(statements[0]).toBe('BEGIN READ ONLY');
  expect(statements[2]).toMatch(/WITH runtime AS/);
  expect(statements[3]).toMatch(/SELECT filename, status, checksum/);
  expect(statements[4]).toBe('COMMIT');
  expect(f.pool.connect).toHaveBeenCalledTimes(1);
});
test.each(['identity_ok','memberships_ok','ownership_ok','permanent_create_ok','ledger_ok'])('external role rejects %s before reading migration rows',async field=>{
  const f=externalFixture([{filename:file,status:'applied',checksum}],{[field]:false});
  await expect(verifyWebSchema(f)).rejects.toMatchObject({code:'EXTERNAL_RUNTIME_SCHEMA_REFUSED'});
  expect(f.client.query.mock.calls.at(-1)[0]).toBe('ROLLBACK');
  expect(f.client.query.mock.calls.some(([statement])=>statement.startsWith('SELECT filename'))).toBe(false);
});
test('external startup refuses an unchecksummed legacy record rather than backfilling or relaxing role gate',async()=>{
  const f=externalFixture([{filename:file,status:'applied',checksum:null}]);
  await expect(verifyWebSchema(f)).rejects.toMatchObject({code:'EXTERNAL_RUNTIME_SCHEMA_REFUSED'});
  expect(f.client.query.mock.calls.at(-1)[0]).toBe('ROLLBACK');
});
