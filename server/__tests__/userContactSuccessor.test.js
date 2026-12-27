'use strict';

const fs = require('node:fs');
const path = require('node:path');
const activation = require('../security/userContactSuccessorActivation');
const { verifyUserContactSuccessor, applyUserContactSuccessor, testOnly } = require('../security/userContactSuccessor');
const { userContactColumns } = require('../security/contactFields');
const { generateExplicitKeyring } = require('../utils/encryptionKeyring');

const old = 'a1'.repeat(32);
const kek = 'b2'.repeat(32);
const candidate = 'c3'.repeat(32);
const env = Object.freeze({
  ENCRYPTION_KEY:old, OXSTEED_KEK:kek,
  OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:old,version:'fixturecontact'})),
  OXSTEED_BLIND_INDEX_NEXT_KEY:candidate, OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID:'bi-fixture-contact-2',
});
const expected = testOnly.createSyntheticProof(env);
const a='00000000-0000-4000-8000-000000000001';
const b='00000000-0000-4000-8000-000000000002';
const c='00000000-0000-4000-8000-000000000003';
const gone='00000000-0000-4000-8000-000000000004';
const migration='20261227051400_users_contact_successor_indexes.sql';

test('all operational gates stay OFF and no DB is touched even with candidate keys configured', async()=>{
  const pool={connect:jest.fn()};
  expect(activation).toEqual({ownerProofEnabled:false,ownerApplyEnabled:false,dualWriteEnabled:false,successorReadsEnabled:false,writerCoverageComplete:false});
  expect(Object.isFrozen(activation)).toBe(true);
  await expect(verifyUserContactSuccessor(pool,{env,expectedKeyProof:expected})).rejects.toThrow(expect.objectContaining({code:'contact_successor_proof_inactive'}));
  expect(()=>applyUserContactSuccessor(pool,{env,expectedKeyProof:expected})).toThrow(expect.objectContaining({code:'contact_successor_apply_inactive'}));
  expect(pool.connect).not.toHaveBeenCalled();
  expect(()=>testOnly.createSyntheticProof(process.env)).toThrow('Users contact successor unavailable');
  expect(expected.legacyRootSource).toBe('derived-from-encryption-key');
  const dedicated={...env,OXSTEED_BLIND_INDEX_KEY:'d4'.repeat(32)};
  expect(testOnly.createSyntheticProof(dedicated).legacyRootSource).toBe('dedicated');
});

test('requires the explicit current keyring and independently supplied matching generation proof before a query', async()=>{
  const pool={connect:jest.fn()};
  expect(()=>testOnly.createSyntheticProof({ENCRYPTION_KEY:old,OXSTEED_BLIND_INDEX_NEXT_KEY:candidate,
    OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID:'bi-fixture-contact-2'})).toThrow('Users contact successor unavailable');
  await expect(testOnly.prove(pool,{env,expectedKeyProof:{...expected,legacyProbe:'0'.repeat(64)}}))
    .rejects.toThrow(expect.objectContaining({code:'contact_successor_key_continuity_required'}));
  await expect(testOnly.prove(pool,{env})).rejects.toThrow(expect.objectContaining({code:'contact_successor_key_continuity_required'}));
  await expect(testOnly.prove(pool,{env,expectedKeyProof:expected,maxBatches:201}))
    .rejects.toThrow(expect.objectContaining({code:'contact_successor_bounds_invalid'}));
  expect(pool.connect).not.toHaveBeenCalled();
});

test('migration only adds an isolated sidecar, not users projection columns or destructive operations',()=>{
  const sql=fs.readFileSync(path.join(__dirname,'../migrations',migration),'utf8');
  expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.user_contact_successor_indexes');
  expect(sql).not.toMatch(/ALTER TABLE public\.users\s+(?:ADD|DROP)/i);
  expect(sql).not.toMatch(/DROP COLUMN|DROP TABLE|DROP INDEX/i);
  expect(sql).toContain('AFTER UPDATE ON public.users');
  expect(sql).toContain('ON DELETE CASCADE');
  expect(sql).toContain('SECURITY DEFINER');
  expect(sql).toContain('REVOKE ALL ON FUNCTION public.invalidate_users_contact_successor() FROM PUBLIC');
});

// Actual PostgreSQL-compatible isolated fixture (never production).
// The optional module is supplied from a test-only disposable directory.
const modulePath=process.env.PGLITE_MODULE;
(modulePath?describe:describe.skip)('actual successor migration, scoped proof and CAS',()=>{
  let db,pool,query;
  const read=(name)=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
  const selectRow=async(id)=>(await query(`SELECT ${testOnly.selectColumns} FROM public.users u
    LEFT JOIN public.user_contact_successor_indexes s ON s.user_id=u.id WHERE u.id=$1`,[id])).rows[0];
  const all=async()=> (await query('SELECT * FROM public.users ORDER BY id')).rows;
  const side=async()=> (await query('SELECT * FROM public.user_contact_successor_indexes ORDER BY user_id')).rows;
  const proof=(options={})=>testOnly.prove(pool,{env,expectedKeyProof:expected,batchSize:2,...options});
  const insert=(row)=>testOnly.insertMissing(pool,row,{env,expectedKeyProof:expected});
  const seed=async(id,email,phone,deleted=null,keys=env)=>{
    const x=userContactColumns(id,{email,phone},keys);
    await query(`INSERT INTO public.users(id,first_name,email,phone,email_encrypted,phone_encrypted,email_blind_index,phone_blind_index,deleted_at)
      VALUES($1,'Fixture',$2,$3,$4,$5,$6,$7,$8)`,[id,x.email,x.phone,x.email_encrypted,x.phone_encrypted,x.email_blind_index,x.phone_blind_index,deleted]);
    return x;
  };
  const update=async(x)=>query(`UPDATE public.users SET email=$2,phone=$3,email_encrypted=$4,phone_encrypted=$5,email_blind_index=$6,phone_blind_index=$7 WHERE id=$1`,
    [x.id,x.email,x.phone,x.email_encrypted,x.phone_encrypted,x.email_blind_index,x.phone_blind_index]);
  beforeEach(async()=>{
    const {PGlite}=require(modulePath);
    db=new PGlite();
    query=async(sql,args)=>{const r=await db.query(sql,args);return {...r,rowCount:r.affectedRows??r.rows.length};};
    pool={connect:async()=>({query,release(){}})};
    await db.exec(`CREATE TABLE public.users(id uuid PRIMARY KEY,first_name text,email text,phone text,
      email_blind_index text,phone_blind_index text,deleted_at timestamptz,pseudonymized_at timestamptz,
      deletion_finalized_at timestamptz,original_email_hash text);
      CREATE UNIQUE INDEX uq_users_email_lower ON public.users(lower(email));`);
    await db.exec(read('20261223093000_encryption_users_contact_leg1.sql'));
    await db.exec(read('20261227025501_user_internal_system_classification.sql'));
    await seed(a,'a@example.invalid','+15550101111');
    await seed(b,'b@oxsteed.internal','+15550101111');
    await seed(c,'c@example.invalid',null);
    await seed(gone,'gone@example.invalid',null,'2026-01-01T00:00:00Z');
    const before=await all();
    await db.exec(read(migration));
    await db.exec(read(migration));
    expect(await all()).toEqual(before);
    expect(await side()).toEqual([]);
  });
  afterEach(async()=>{await db.close();});

  test('complete old-root proof, shared phone and optional null; no data changed or readiness manufactured',async()=>{
    const before=await all();
    let report=await proof();
    expect(report).toMatchObject({ready:false,censusComplete:true,guardReady:true,
      legacyCoverageComplete:true,successorCoverageComplete:false,writerCoverageComplete:false,successorReadsEnabled:false,
      counts:{all:'4',active:'3',scanned:'4',authenticatedLegacy:'3',verifiedSuccessor:'0',missingSuccessor:'3',deleted:'1'}});
    expect(await side()).toEqual([]);
    for(const id of [a,b,c])expect(await insert(await selectRow(id))).toEqual({inserted:1,concurrent:0,blocked:0});
    expect(await all()).toEqual(before);
    const rows=await side();
    expect(rows).toHaveLength(3);
    expect(rows[0].phone_blind_index).toBe(rows[1].phone_blind_index);
    expect(rows[2].phone_blind_index).toBeNull();
    expect(rows[0].email_blind_index).not.toBe(before[0].email_blind_index);
    report=await proof();
    expect(report).toMatchObject({ready:false,legacyCoverageComplete:true,successorCoverageComplete:true,
      counts:{verifiedSuccessor:'3',deleted:'1'},writerCoverageComplete:false});
    const json=JSON.stringify(report);
    for (const secret of [old,kek,candidate,before[0].email,before[0].email_blind_index,before[0].email_encrypted,a,rows[0].email_blind_index]) {
      expect(json).not.toContain(secret);
    }
    expect((await proof({batchSize:1,maxBatches:1}))).toMatchObject({ready:false,censusComplete:false,successorCoverageComplete:false});
  });

  test('candidate unique email and same-generation shared phone; deleted/ownerless writes rejected',async()=>{
    await insert(await selectRow(a));
    const existing=(await side())[0];
    await expect(query(`INSERT INTO public.user_contact_successor_indexes
      (user_id,generation_id,email_blind_index,phone_blind_index) VALUES($1,$2,$3,$4)`,
    [b,existing.generation_id,existing.email_blind_index,existing.phone_blind_index])).rejects.toMatchObject({code:'23505'});
    for(const id of [gone,'00000000-0000-4000-8000-000000000099']){
      await expect(query(`INSERT INTO public.user_contact_successor_indexes
      (user_id,generation_id,email_blind_index) VALUES($1,$2,$3)`,[id,existing.generation_id,'1'.repeat(64)]))
      .rejects.toMatchObject({code:'23514'});
    }
    expect(await insert(await selectRow(b))).toMatchObject({inserted:1});
    expect((await side()).map(r=>r.phone_blind_index)).toEqual([existing.phone_blind_index,existing.phone_blind_index]);
    expect(await insert(await selectRow(gone))).toMatchObject({blocked:1,inserted:0});
  });

  test('ordinary user changes preserve sidecar; exact source writer, BEFORE trigger, direct deletion and restoration revoke it',async()=>{
    for(const id of [a,b,c])await insert(await selectRow(id));
    await query("UPDATE public.users SET first_name='Other' WHERE id=$1",[a]);
    expect(await side()).toHaveLength(3);
    // A canonical writer causes same-transaction invalidation even when a
    // successor was previously proven. Never depends on key availability.
    await update(userContactColumns(a,{email:'a2@example.invalid',phone:null},env));
    expect((await side()).map(r=>r.user_id)).not.toContain(a);
    // After UPDATE catches fields rewritten by another BEFORE trigger.
    await db.exec(`CREATE FUNCTION public.fixture_rewrite_phone() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.phone:=NULL;NEW.phone_encrypted:=NULL;NEW.phone_blind_index:=NULL;RETURN NEW;END $$;
      CREATE TRIGGER fixture_rewrite_phone BEFORE UPDATE OF first_name ON public.users FOR EACH ROW EXECUTE FUNCTION public.fixture_rewrite_phone();`);
    await query("UPDATE public.users SET first_name='Changed' WHERE id=$1",[b]);
    expect((await side()).map(r=>r.user_id)).not.toContain(b);
    await query("UPDATE public.users SET deleted_at=NOW(),pseudonymized_at=NOW(),email_encrypted=NULL,email_blind_index=NULL WHERE id=$1",[c]);
    expect(await side()).toEqual([]);
    expect(await insert(await selectRow(c))).toMatchObject({blocked:1});
    const restored=userContactColumns(c,{email:'c@example.invalid',phone:null},env);
    await query('UPDATE public.users SET deleted_at=NULL,pseudonymized_at=NULL,email_encrypted=$2,email_blind_index=$3 WHERE id=$1',[c,restored.email_encrypted,restored.email_blind_index]);
    expect(await side()).toEqual([]); // restoration alone never adds sidecar
    await insert(await selectRow(c));
    expect((await side()).map(r=>r.user_id)).toContain(c);
    await query('DELETE FROM public.users WHERE id=$1',[c]);
    expect(await side()).toEqual([]); // FK cascade
  });

  test('legacy users-only role can still change contacts without receiving sidecar permissions',async()=>{
    await insert(await selectRow(a));
    await db.exec(`CREATE ROLE fixture_legacy_writer; GRANT USAGE ON SCHEMA public TO fixture_legacy_writer;
      GRANT SELECT(id,email), UPDATE(email) ON public.users TO fixture_legacy_writer; SET ROLE fixture_legacy_writer;`);
    try {
      await expect(query('SELECT * FROM public.user_contact_successor_indexes')).rejects.toMatchObject({code:'42501'});
      await query("UPDATE public.users SET email='legacy-change@example.invalid' WHERE id=$1",[a]);
      await expect(query('SELECT * FROM public.user_contact_successor_indexes')).rejects.toMatchObject({code:'42501'});
    } finally { await db.exec('RESET ROLE'); }
    expect(await side()).toEqual([]);
    expect((await selectRow(a)).email).toBe('legacy-change@example.invalid');
    expect((await proof()).legacyCoverageComplete).toBe(false);
  });

  test('old user-ID change invalidates the previous sidecar before deferred FK validation',async()=>{
    await insert(await selectRow(a));
    const replacement='00000000-0000-4000-8000-000000000099';
    await query('UPDATE public.users SET id=$2 WHERE id=$1',[a,replacement]);
    expect(await side()).toEqual([]);
    expect((await selectRow(replacement)).id).toBe(replacement);
    expect((await proof()).legacyCoverageComplete).toBe(false); // ciphertext still bound to old ID
  });

  test('CAS loses after stale source change and never overwrites another generation/index',async()=>{
    const stale=await selectRow(a);
    await update(userContactColumns(a,{email:'different@example.invalid',phone:null},env));
    expect(await insert(stale)).toEqual({inserted:0,concurrent:1,blocked:0});
    expect(await side()).toEqual([]);
    const current=await selectRow(a);
    expect(await insert(current)).toMatchObject({inserted:1});
    expect(await insert(current)).toMatchObject({inserted:0,concurrent:1,blocked:0});
    await query("UPDATE public.user_contact_successor_indexes SET generation_id='bi-unknown-generation' WHERE user_id=$1",[a]);
    let report=await proof();
    expect(report.counts.successorGenerationMismatch).toBe('1');
    expect(report.successorCoverageComplete).toBe(false);
    const retained=await side();
    expect(await insert(await selectRow(a))).toMatchObject({blocked:1});
    expect(await side()).toEqual(retained);
    await query('UPDATE public.user_contact_successor_indexes SET generation_id=$2,email_blind_index=$3 WHERE user_id=$1',[a,expected.candidateGenerationId,'2'.repeat(64)]);
    report=await proof();
    expect(report.counts.successorIndexMismatch).toBe('1');
    expect(report.successorCoverageComplete).toBe(false);
    expect(await insert(await selectRow(a))).toMatchObject({blocked:1});
  });

  test('unknown old BI root, wrong row AAD, and disabled DB guard block proof/apply without changing old data',async()=>{
    const row=await selectRow(a);
    // Ciphertext stays valid while old HMAC belongs to a different root.
    await query('UPDATE public.users SET email_blind_index=$2 WHERE id=$1',[a,'3'.repeat(64)]);
    let report=await proof();
    expect(report.counts.contact_successor_legacy_root_mismatch).toBe('1');
    expect(report.legacyCoverageComplete).toBe(false);
    expect(await insert(await selectRow(a))).toMatchObject({blocked:1});
    await query('UPDATE public.users SET email_blind_index=$2 WHERE id=$1',[a,row.email_blind_index]);
    // Shared phone value and old HMAC are identical; ciphertext row AAD is not.
    const other=await selectRow(b);
    await query('UPDATE public.users SET phone_encrypted=$2 WHERE id=$1',[a,other.phone_encrypted]);
    report=await proof();
    expect(report.counts.contact_successor_ciphertext_invalid).toBe('1');
    expect(await insert(await selectRow(a))).toMatchObject({blocked:1});
    await query('UPDATE public.users SET phone_encrypted=$2 WHERE id=$1',[a,row.phone_encrypted]);
    await db.exec('ALTER TABLE public.users DISABLE TRIGGER trg_users_contact_successor_invalidate');
    report=await proof();
    expect(report.guardReady).toBe(false);
    expect(report.legacyCoverageComplete).toBe(false);
    expect(await insert(await selectRow(a))).toMatchObject({blocked:1});
    expect(await side()).toEqual([]);
  });

  test('retired ciphertext generation and stale internal-domain classification stay unverified',async()=>{
    const retired=userContactColumns(a,{email:'a@example.invalid',phone:'+15550101111'},{ENCRYPTION_KEY:old});
    await update(retired);
    let report=await proof();
    expect(report.counts.contact_successor_non_current_ciphertext).toBe('1');
    expect(report.legacyCoverageComplete).toBe(false);
    expect(await insert(await selectRow(a))).toMatchObject({blocked:1});
    await update(userContactColumns(a,{email:'a@example.invalid',phone:'+15550101111'},env));
    await db.exec('ALTER TABLE public.users DISABLE TRIGGER trg_users_internal_system_classification');
    await query("UPDATE public.users SET is_internal_contact_domain=NULL WHERE id=$1",[a]);
    report=await proof();
    expect(report.counts.contact_successor_classification_mismatch).toBe('1');
    expect(await insert(await selectRow(a))).toMatchObject({blocked:1});
    expect(await side()).toEqual([]);
  });
});
