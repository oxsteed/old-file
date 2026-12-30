'use strict';

// Source-only historical witness. No runtime, SQL execution, relocation,
// database connection, or production read. Run from a repo checkout or
// object-cache working directory containing the pinned Git commit.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const SOURCE_COMMIT = '2c44de09ce9ed4d49badb0d20fd84199bde87da7';
const CUTOFF = '20261229125300_practice_account_sandbox.sql';
const COUNT = 1640;
const ORDER = 'numeric-prefix-then-full-filename';
const MANIFEST = path.resolve(__dirname, '../docs/migration-consolidation/historical-migration-inventory-1640.json');
const SHA = /^[a-f0-9]{64}$/;
const BLOB = /^[a-f0-9]{40}$/;
function must(condition, error) { if (!condition) throw new Error(error); }
function keys(value, expected) {
  return value && Object.getPrototypeOf(value) === Object.prototype
    && Object.keys(value).sort().join(',') === expected.slice().sort().join(',');
}
function numericPrefix(filename) {
  must(typeof filename === 'string' && /^\d[^/\\\x00\r\n]*\.sql$/.test(filename), 'Invalid historical filename');
  return BigInt(filename.match(/^\d+/)[0]);
}
function compare(a, b) {
  const x = numericPrefix(a), y = numericPrefix(b);
  return x === y ? (a < b ? -1 : a > b ? 1 : 0) : x < y ? -1 : 1;
}
function canonical(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isSafeInteger(value)) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  must(value && Object.getPrototypeOf(value) === Object.prototype, 'Invalid manifest object');
  return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
}
function parseManifest(raw) {
  must(Buffer.isBuffer(raw), 'Manifest must be raw bytes');
  const value = JSON.parse(raw.toString('utf8'));
  must(raw.equals(Buffer.from(canonical(value) + '\n')), 'Manifest encoding is not canonical');
  return value;
}
function metadata(value) {
  must(keys(value, ['version','sourceCommit','historicalMigrationCount','cutoffFilename','runnerOrder','migrations']),
    'Unexpected manifest fields');
  must(value.version === 1 && value.sourceCommit === SOURCE_COMMIT
    && value.historicalMigrationCount === COUNT && value.cutoffFilename === CUTOFF && value.runnerOrder === ORDER,
    'Historical boundary changed');
  must(Array.isArray(value.migrations) && value.migrations.length === COUNT, 'Historical count changed');
  let prior = null;
  for (const entry of value.migrations) {
    must(keys(entry, ['filename','gitBlob','bytes','sha256']), 'Unexpected entry fields');
    numericPrefix(entry.filename);
    must(typeof entry.gitBlob === 'string' && BLOB.test(entry.gitBlob)
      && typeof entry.sha256 === 'string' && SHA.test(entry.sha256)
      && Number.isSafeInteger(entry.bytes) && entry.bytes > 0, 'Invalid historical checksum entry');
    must(prior === null || compare(prior, entry.filename) < 0, 'Duplicate or misordered historical migration');
    prior = entry.filename;
  }
  must(prior === CUTOFF, 'Historical cutoff is not the exact final file');
  return value;
}
function git(cwd, args, input) {
  // Fixed Git object operations only; never a checkout or application import.
  return execFileSync('git', ['-C', cwd, ...args], {input, maxBuffer: 16*1024*1024});
}
function inventoryFromGit(cwd = process.cwd()) {
  const tree = git(cwd, ['ls-tree','-r','-z','--long',SOURCE_COMMIT,'--','server/migrations']);
  const entries = [];
  for (const row of tree.toString('utf8').split('\0').filter(Boolean)) {
    const tab = row.indexOf('\t');
    must(tab > 0, 'Invalid Git tree entry');
    const file = row.slice(tab+1);
    if (!file.endsWith('.sql')) continue;
    const [mode,type,blob,size] = row.slice(0,tab).trim().split(/\s+/);
    must(mode === '100644' && type === 'blob' && BLOB.test(blob)
      && /^\d+$/.test(size) && file.startsWith('server/migrations/'), 'Unexpected historical object');
    const filename = file.slice('server/migrations/'.length);
    numericPrefix(filename);
    entries.push({filename,gitBlob:blob,bytes:Number(size)});
  }
  entries.sort((a,b) => compare(a.filename,b.filename));
  must(entries.length === COUNT && entries.at(-1)?.filename === CUTOFF, 'Pinned Git history differs');
  const input = entries.map(e => e.gitBlob).join('\n')+'\n';
  const blobs = git(cwd,['cat-file','--batch'],Buffer.from(input));
  let offset = 0;
  for (const entry of entries) {
    const nl = blobs.indexOf(10,offset);
    must(nl > offset, 'Git blob header incomplete');
    const header = blobs.subarray(offset,nl).toString('ascii');
    must(header === entry.gitBlob+' blob '+entry.bytes, 'Git blob metadata mismatch');
    offset = nl+1;
    const bytes = blobs.subarray(offset,offset+entry.bytes);
    must(bytes.length === entry.bytes && blobs[offset+entry.bytes] === 10, 'Git blob truncated');
    // Match migrate.js SHA256 over UTF-8 String, and refuse malformed bytes.
    must(Buffer.from(bytes.toString('utf8')).equals(bytes), 'Historical SQL is not exact UTF-8');
    entry.sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    offset += entry.bytes+1;
  }
  must(offset === blobs.length, 'Unexpected trailing Git object data');
  return entries;
}
function compareManifest(value, actual) {
  metadata(value);
  must(Array.isArray(actual) && actual.length === COUNT, 'Pinned Git inventory incomplete');
  for (let i=0;i<COUNT;i++) {
    for (const k of ['filename','gitBlob','bytes','sha256']) {
      must(value.migrations[i][k] === actual[i][k], 'Historical Git evidence mismatch at index '+i);
    }
  }
  return true;
}
function verify({cwd=process.cwd(),manifestFile=MANIFEST}={}) {
  const raw=fs.readFileSync(manifestFile), value=parseManifest(raw);
  compareManifest(value, inventoryFromGit(cwd));
  return {sourceCommit:SOURCE_COMMIT,cutoffFilename:CUTOFF,historicalMigrationCount:COUNT,
    manifestSha256:crypto.createHash('sha256').update(raw).digest('hex')};
}
if(require.main===module) {
  try { console.log(JSON.stringify(verify())); }
  catch(error) { console.error('Historical migration inventory refused: '+error.message);process.exitCode=1; }
}
module.exports={SOURCE_COMMIT,CUTOFF,COUNT,MANIFEST,canonical,parseManifest,metadata,inventoryFromGit,compareManifest,verify};
