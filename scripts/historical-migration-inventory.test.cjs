'use strict';
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const inventory = require('./historical-migration-inventory.cjs');
const raw = fs.readFileSync(inventory.MANIFEST);
let manifest, actual;
before(() => {
  manifest = inventory.parseManifest(raw);
  actual = inventory.inventoryFromGit(process.cwd());
});
const clone = () => JSON.parse(JSON.stringify(manifest));

test('exact 1640 historical SQL blobs match pinned ordered source manifest', () => {
  assert.equal(inventory.compareManifest(manifest, actual), true);
  assert.equal(actual.length, 1640);
  assert.equal(actual[0].filename,'001_initial_schema.sql');
  assert.equal(actual.at(-1).filename,inventory.CUTOFF);
  assert.equal(actual.reduce((sum,e)=>sum+e.bytes,0),6061254);
});
test('missing, repeated, or reordered historical names fail closed', () => {
  const removed=clone();removed.migrations.pop();
  assert.throws(()=>inventory.compareManifest(removed,actual),/count changed/);
  const duplicate=clone();duplicate.migrations[2]=duplicate.migrations[1];
  assert.throws(()=>inventory.compareManifest(duplicate,actual),/Duplicate or misordered/);
  const reordered=clone();[reordered.migrations[1],reordered.migrations[2]]=[reordered.migrations[2],reordered.migrations[1]];
  assert.throws(()=>inventory.compareManifest(reordered,actual),/Duplicate or misordered/);
});
test('altered Git blob, byte count or SHA256 fails closed', () => {
  for(const [key,value] of [['gitBlob','f'.repeat(40)],['sha256','f'.repeat(64)],['bytes',1]]) {
    const changed=clone();changed.migrations[12][key]=value;
    assert.throws(()=>inventory.compareManifest(changed,actual),/evidence mismatch/);
  }
});
test('wrong source commit, cutoff, runner order, or extra field rejected', () => {
  for(const [key,value] of [['sourceCommit','0'.repeat(40)],['cutoffFilename','20261229125200_business_invoice_proof_use_history.sql'],['runnerOrder','text']]) {
    const changed=clone();changed[key]=value;
    assert.throws(()=>inventory.compareManifest(changed,actual),/boundary changed/);
  }
  const extra=clone();extra.unreviewed=true;
  assert.throws(()=>inventory.compareManifest(extra,actual),/Unexpected manifest fields/);
});
test('noncanonical JSON and duplicate metadata keys cannot alter witness', () => {
  assert.throws(()=>inventory.parseManifest(Buffer.from(JSON.stringify(manifest,null,2)+'\n')),/not canonical/);
  const duplicate=Buffer.concat([Buffer.from('{"version":1,'),raw.subarray(1)]);
  assert.throws(()=>inventory.parseManifest(duplicate),/not canonical/);
});
