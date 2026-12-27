'use strict';
// Synthetic in-memory PostgreSQL only. No DB credentials or actual app data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(process.argv[2] || '@electric-sql/pglite');
const { backfillInternalClassificationBatch, auditInternalClassification } = require('../security/userInternalClassification');
const ordinary='11111111-1111-4111-8111-111111111111',internal='22222222-2222-4222-8222-222222222222',placeholder='00000000-0000-0000-0000-000000000001',near='33333333-3333-4333-8333-333333333333',added='44444444-4444-4444-8444-444444444444';
(async()=>{const db=new PGlite();try{
  await db.exec('CREATE TABLE users(id uuid primary key,email varchar(255) not null);');
  await db.query('INSERT INTO users VALUES ($1,$2),($3,$4),($5,$6),($7,$8)',[ordinary,'normal@example.test',internal,'X@OXSTEED.INTERNAL',placeholder,'fixture@example.test',near,'test@notoxsteed.internal']);
  await db.exec(fs.readFileSync(path.join(__dirname,'../migrations/20261227025501_user_internal_system_classification.sql'),'utf8'));
  const adapter={query:async(sql,params)=>{const result=await db.query(sql,params);return {...result,rowCount:result.affectedRows??result.rows.length};}};
  assert.deepEqual(await auditInternalClassification(db),{covered:'4',unclassified:'4',mismatched:'4'});
  assert.equal((await db.query('SELECT id FROM users WHERE is_internal_contact_domain IS FALSE')).rows.length,0); // unknown fails closed
  assert.equal((await backfillInternalClassificationBatch(adapter,{batchSize:2})).updated,2);
  assert.equal((await backfillInternalClassificationBatch(adapter,{batchSize:2})).updated,2);
  assert.equal((await backfillInternalClassificationBatch(adapter,{batchSize:2})).updated,0);
  assert.deepEqual(await auditInternalClassification(db),{covered:'4',unclassified:'0',mismatched:'0'});
  const old=(await db.query("SELECT id FROM users WHERE id <> $1 AND LOWER(email) NOT LIKE '%@oxsteed.internal' ORDER BY id",[placeholder])).rows.map(r=>r.id);
  const next=(await db.query('SELECT id FROM users WHERE id <> $1 AND is_internal_contact_domain IS FALSE ORDER BY id',[placeholder])).rows.map(r=>r.id);
  assert.deepEqual(old,next);assert.deepEqual(next,[ordinary,near]);
  await db.query('UPDATE users SET is_internal_contact_domain=FALSE WHERE id=$1',[internal]);
  assert.equal((await db.query('SELECT is_internal_contact_domain FROM users WHERE id=$1',[internal])).rows[0].is_internal_contact_domain,true);
  await db.query('INSERT INTO users(id,email,is_internal_contact_domain) VALUES($1,$2,FALSE)',[added,'new@OXSTEED.INTERNAL']);
  assert.equal((await db.query('SELECT is_internal_contact_domain FROM users WHERE id=$1',[added])).rows[0].is_internal_contact_domain,true);
  await db.query('UPDATE users SET email=$2 WHERE id=$1',[added,'changed@example.test']);
  assert.equal((await db.query('SELECT is_internal_contact_domain FROM users WHERE id=$1',[added])).rows[0].is_internal_contact_domain,false);
  await db.query('UPDATE users SET email=$2 WHERE id=$1',[added,'erased+fixture@invalid.oxsteed.com']);
  assert.equal((await db.query('SELECT is_internal_contact_domain FROM users WHERE id=$1',[added])).rows[0].is_internal_contact_domain,false);
  assert.deepEqual(await auditInternalClassification(db),{covered:'5',unclassified:'0',mismatched:'0'});
  console.log('PASS actual disposable PostgreSQL: no automatic backfill, unknown fails closed, bounded convergent backfill, exact suffix/placeholder parity, unforgeable trigger, contact change/erasure classification');
}finally{await db.close()}})().catch(e=>{console.error(e.message);process.exitCode=1});
