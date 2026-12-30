'use strict';
const fs = require('fs');
const path = require('path');
const { mockQuery, resetMocks } = require('./setup');
const { migrate, migrationChecksum, listMigrationFiles } = require('../migrate');
const { LEGACY_TARGET_QUERY }=require('../services/migrationLegacyAdmission');
beforeEach(resetMocks);
test('legacy applied rows receive a forward checksum baseline without rerunning SQL', async () => {
  const directory = path.join(__dirname,'../migrations');
  const files = listMigrationFiles(directory);
  const rows = files.map((filename, i) => ({ filename, status: 'applied', checksum: i === 0 ? null : migrationChecksum(fs.readFileSync(path.join(directory,filename),'utf8')) }));
  mockQuery.mockImplementation(async sql => ({ rows: sql===LEGACY_TARGET_QUERY ? [{baseline_journal_present:false}] : sql.includes('SELECT filename, status, checksum') ? rows : [] }));
  await migrate();
  const backfill = mockQuery.mock.calls.filter(([sql]) => sql.includes('checksum IS NULL'));
  expect(backfill).toHaveLength(1);
  expect(backfill[0][1]).toEqual([files[0],migrationChecksum(fs.readFileSync(path.join(directory,files[0]),'utf8'))]);
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes("VALUES ($1, 'applying'"))).toBe(false);
});

test('baseline journal presence refuses the old migration path before DDL or markers', async()=>{
 mockQuery.mockImplementation(async sql=>({rows:sql===LEGACY_TARGET_QUERY?[{baseline_journal_present:true}]:[]}));
 await expect(migrate()).rejects.toMatchObject({code:'LEGACY_BASELINE_TARGET_REFUSED'});
 expect(mockQuery.mock.calls.some(([sql])=>/CREATE TABLE|ALTER TABLE|INSERT INTO _migrations|UPDATE _migrations/.test(sql))).toBe(false);
});
