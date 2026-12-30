'use strict';

// Source-only consolidation preparation. This module is intentionally not
// imported by migrate.js, readiness, web preflight, or deployment. It
// describes the existing complete legacy chain and strict review evidence;
// no SQL execution, marker writes, or baseline activation.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { sortMigrationFiles, compareMigrationFiles, migrationPrefix, isValidTimestampMigration } = require('../migrationOrder');

const SOURCE = '2c44de09ce9ed4d49badb0d20fd84199bde87da7';
const CUTOFF = '20261229125300_practice_account_sandbox.sql';
const HISTORY_COUNT = 1640;
const MANIFEST_SHA256 = 'af0c5851bf9e63770b21fcadfd2c5684a579e9837ef152b26e04de4e1e3e71bc';
const H = /^[a-f0-9]{64}$/;
const FILENAME = /^\d[^/\\\x00\r\n]*\.sql$/;
const digest = b => crypto.createHash('sha256').update(b).digest('hex');
function requireProof(condition, code) {
  if (!condition) throw Object.assign(new Error('Logical migration catalog refused: '+code), {code});
}
function exactKeys(value, expected) {
  return value && Object.getPrototypeOf(value) === Object.prototype
    && Object.keys(value).sort().join(',') === expected.slice().sort().join(',');
}
function assertLegacyOnly(mode) {
  // Deliberately no flag, alternate mode, or provider enabling a fresh
  // baseline; reference generation is not a runtime migration route.
  requireProof(mode === 'legacy','MIGRATION_BASELINE_DISABLED');
}
function parseHistoricalManifest(raw) {
  requireProof(Buffer.isBuffer(raw) && digest(raw) === MANIFEST_SHA256,'HISTORICAL_MANIFEST_HASH');
  const value = JSON.parse(raw.toString('utf8'));
  requireProof(exactKeys(value,['version','sourceCommit','cutoffFilename','historicalMigrationCount','runnerOrder','migrations'])
    && value.version===1 && value.sourceCommit===SOURCE && value.cutoffFilename===CUTOFF
    && value.historicalMigrationCount===HISTORY_COUNT && value.runnerOrder==='numeric-prefix-then-full-filename'
    && Array.isArray(value.migrations) && value.migrations.length===HISTORY_COUNT,'HISTORICAL_MANIFEST_SHAPE');
  let previous;
  const entries = value.migrations.map(e => {
    requireProof(exactKeys(e,['filename','gitBlob','bytes','sha256']) && typeof e.filename==='string'
      && FILENAME.test(e.filename) && /^[a-f0-9]{40}$/.test(e.gitBlob)
      && Number.isSafeInteger(e.bytes) && e.bytes>0 && H.test(e.sha256),'HISTORICAL_ENTRY_SHAPE');
    requireProof(previous===undefined || compareMigrationFiles(previous,e.filename)<0,'HISTORICAL_ENTRY_ORDER');
    previous=e.filename;
    return Object.freeze({...e});
  });
  requireProof(previous===CUTOFF,'HISTORICAL_CUTOFF');
  return Object.freeze(entries);
}
function fromSqlEntries({ sqlEntries, manifestBytes, mode='legacy' }) {
  assertLegacyOnly(mode);
  const historical=parseHistoricalManifest(manifestBytes);
  requireProof(Array.isArray(sqlEntries),'MIGRATION_FILES_REQUIRED');
  const entries = new Map();
  for(const entry of sqlEntries) {
    requireProof(entry && typeof entry.filename==='string' && FILENAME.test(entry.filename)
      && Buffer.isBuffer(entry.bytes) && entry.bytes.length>0,'MIGRATION_FILE_SHAPE');
    requireProof(!entries.has(entry.filename),'MIGRATION_DUPLICATE_FILE');
    requireProof(Buffer.from(entry.bytes.toString('utf8')).equals(entry.bytes),'MIGRATION_INVALID_UTF8');
    entries.set(entry.filename,{filename:entry.filename,bytes:entry.bytes.length,sha256:digest(entry.bytes)});
  }
  const ordered=sortMigrationFiles([...entries.keys()]);
  requireProof(ordered.length>=HISTORY_COUNT,'HISTORICAL_MIGRATION_MISSING');
  for(let i=0;i<HISTORY_COUNT;i++) {
    const expected=historical[i], actual=entries.get(ordered[i]);
    requireProof(actual?.filename===expected.filename,'HISTORICAL_PREFIX_MISMATCH');
    requireProof(actual.bytes===expected.bytes && actual.sha256===expected.sha256,'HISTORICAL_SQL_HASH');
  }
  let prefix=migrationPrefix(CUTOFF);
  for(const name of ordered.slice(HISTORY_COUNT)) {
    requireProof(isValidTimestampMigration(name),'POST_CUTOFF_INVALID_FILENAME');
    const next=migrationPrefix(name);
    requireProof(next>prefix,'POST_CUTOFF_ORDER_OR_DUPLICATE');
    prefix=next;
  }
  const files=Object.freeze(ordered.map(filename=>Object.freeze({...entries.get(filename)})));
  const catalog={mode:'legacy',historicalManifestSha256:MANIFEST_SHA256,sourceCommit:SOURCE,
    cutoffFilename:CUTOFF,historicalCount:HISTORY_COUNT,files};
  // WeakSet branding makes callers use exact checked bytes rather than a
  // caller-forged catalog that omits historical evidence.
  brandedCatalogs.add(catalog);
  return Object.freeze(catalog);
}
const brandedCatalogs=new WeakSet();
function fromDirectory({ migrationsDir, manifestFile, mode='legacy' }) {
  assertLegacyOnly(mode);
  const files=fs.readdirSync(migrationsDir,{withFileTypes:true}).filter(f=>f.name.endsWith('.sql'));
  const sqlEntries=files.map(f=>{
    requireProof(f.isFile()&&!f.isSymbolicLink(),'MIGRATION_NOT_REGULAR_FILE');
    const file=path.join(migrationsDir,f.name);
    // O_NOFOLLOW where available. Use the same opened inode to read bytes
    // and check its type; no migration execution or filesystem writes.
    const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
    try {
      requireProof(fs.fstatSync(fd).isFile(),'MIGRATION_NOT_REGULAR_FILE');
      return {filename:f.name,bytes:fs.readFileSync(fd)};
    } finally { fs.closeSync(fd); }
  });
  return fromSqlEntries({sqlEntries,manifestBytes:fs.readFileSync(manifestFile),mode});
}
function assessLegacyLedger(catalog, rows, {mode='legacy'}={}) {
  assertLegacyOnly(mode);
  requireProof(brandedCatalogs.has(catalog),'MIGRATION_CATALOG_UNVERIFIED');
  requireProof(Array.isArray(rows),'MIGRATION_LEDGER_SHAPE');
  const expected=new Map(catalog.files.map(e=>[e.filename,e]));
  const recorded=new Map();
  for(const r of rows) {
    requireProof(r && typeof r.filename==='string' && expected.has(r.filename),'MIGRATION_LEDGER_UNEXPECTED');
    requireProof(!recorded.has(r.filename),'MIGRATION_LEDGER_DUPLICATE');
    requireProof(['applied','failed','applying'].includes(r.status),'MIGRATION_LEDGER_STATUS');
    // Any known checksum mismatch is unsafe review evidence. Legacy NULL
    // applied markers keep an explicit unverified disposition; no write.
    requireProof(r.checksum===null || (typeof r.checksum==='string' && H.test(r.checksum)),'MIGRATION_LEDGER_CHECKSUM_SHAPE');
    requireProof(r.checksum===null || r.checksum===expected.get(r.filename).sha256,'MIGRATION_LEDGER_CHECKSUM_CHANGED');
    requireProof(r.status!=='applying','MIGRATION_LEDGER_UNKNOWN_COMMIT');
    requireProof(r.status!=='failed' || r.checksum!==null,'MIGRATION_LEDGER_FAILED_UNVERIFIED');
    requireProof(r.checksum!==null || compareMigrationFiles(r.filename,CUTOFF)<=0,'POST_CUTOFF_LEDGER_UNVERIFIED');
    recorded.set(r.filename,r);
  }
  let encounteredPending=false, applied=0, unverified=0, failed=0, pending=0;
  const plan=[];
  for(const file of catalog.files) {
    const row=recorded.get(file.filename);
    let disposition;
    if(!row) {
      encounteredPending=true;pending++;disposition='pending';
    } else {
      requireProof(!encounteredPending,'MIGRATION_LEDGER_NONCONTIGUOUS');
      if(row.status==='failed') {
        encounteredPending=true;failed++;disposition='retry-reviewed';
      } else {
        applied++;
        if(row.checksum===null) {unverified++;disposition='legacy-applied-unverified';}
        else disposition='applied-checksum-verified';
      }
    }
    plan.push(Object.freeze({filename:file.filename,disposition}));
  }
  // The current runtime remains untouched. This stricter preflight reports
  // partial/legacy/retry evidence without pretending the ledger is complete.
  // It never establishes a new checksum or inserts a marker.
  return Object.freeze({mode:'legacy',total:catalog.files.length,applied,pending,failed,
    legacyUnverified:unverified,checksumVerified:applied-unverified,
    schemaComplete:applied===catalog.files.length,
    allChecksumsVerified:applied===catalog.files.length && unverified===0,
    plan:Object.freeze(plan)});
}
module.exports={SOURCE,CUTOFF,HISTORY_COUNT,MANIFEST_SHA256,assertLegacyOnly,
  parseHistoricalManifest,fromSqlEntries,fromDirectory,assessLegacyLedger};
