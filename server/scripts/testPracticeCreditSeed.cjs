'use strict';
// No provider, no real issuance, no existing data. Reproduce the exact native
// trigger rejection and verify the optional seed never calls a money writer.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {seedPracticeWorld}=require('../practice/worldSeed');
const world='89abcdef-0123-4567-89ab-cdef01234567';
const customer='fedcba98-7654-4321-89ab-cdef02468135';

test('practice provisioning preserves issuance evidence gate and leaves Credit unfunded', {skip:!process.env.PRACTICE_PGLITE_MODULE},async()=>{
  const {PGlite}=require(process.env.PRACTICE_PGLITE_MODULE);
  const db=new PGlite();
  try {
    // Exact migration 487 on the ledger's relevant columns. No ledger
    // posting APIs, admins, treasury/account state or fake issued balances.
    await db.exec(`CREATE TABLE oxsteed_credit_transactions(
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,transaction_type text NOT NULL,
      actor_type text NOT NULL,actor_user_id uuid);`);
    await db.exec(fs.readFileSync(path.join(__dirname,'../migrations/487_oxsteed_credit_issuance_actor_evidence.sql'),'utf8'));
    await assert.rejects(db.query(`INSERT INTO oxsteed_credit_transactions(transaction_type,actor_type,actor_user_id,reason)
      VALUES('adjustment','system',NULL,'Synthetic practice balance')`),{code:'23514'});
    assert.equal((await db.query('SELECT count(*)::int AS n FROM oxsteed_credit_transactions')).rows[0].n,0);
    await db.exec(`CREATE TABLE practice_world_seed_versions(practice_world_id uuid NOT NULL, seed_version integer NOT NULL,
      PRIMARY KEY (practice_world_id,seed_version));`);
    // Customer-only seed isolates the removed optional issuer branch. If a
    // money writer is reintroduced, this real SQL fixture will fail rather
    // than manufacture authority, tables, balance or payment credentials.
    const identities=[{persona:'customer',userId:customer}];
    assert.equal((await seedPracticeWorld(db,world,identities)).seeded,true);
    assert.equal((await seedPracticeWorld(db,world,identities)).seeded,false);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM oxsteed_credit_transactions')).rows[0].n,0);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM practice_world_seed_versions')).rows[0].n,1);
  } finally {await db.close();}
});
