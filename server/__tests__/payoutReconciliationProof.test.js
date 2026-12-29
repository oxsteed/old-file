'use strict';
const fs=require('node:fs'),path=require('node:path');
const stage=require('../security/payoutReconciliationProof'),activation=require('../security/payoutReconciliationProofActivation');
const keyring=require('../utils/encryptionKeyring');
jest.mock('../jobs/jobLockingService',()=>({withFencedJobLock:jest.fn()}));
const {withFencedJobLock}=require('../jobs/jobLockingService');
const {runPayoutSettlementReconciliation}=require('../jobs/payoutSettlementReconciliation');
const root=path.join(__dirname,'..'),load=name=>fs.readFileSync(path.join(root,'migrations',name),'utf8');
const PGLITE_MODULE=process.env.PAYOUT_RECONCILIATION_PGLITE_MODULE;
const owner='00000000-0000-4000-8000-000000000111',other='00000000-0000-4000-8000-000000000222';
const id='00000000-0000-4000-8000-000000000444',id2='00000000-0000-4000-8000-000000000445',id3='00000000-0000-4000-8000-000000000446';
const kek='71'.repeat(32),legacy='72'.repeat(32);
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_DEK_KEYRING:JSON.stringify(keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy}))};
const migration='20261227061000_payout_reconciliation_proof.sql';
const base={id,helper_id:owner,payout_id:'9007199254740993',program_id:'9007199254740994',bank_date:'2026-01-01',
  reconciled:null,created_at:'1767225600.123456',reconciled_at:null,bank_reference:null,bank_amount_cents:'9007199254740995',scopeMatched:true};
test('proof-only source frozen, source registry still debt and no generic rotation',async()=>{
  expect(activation).toEqual({ownerMaintenance:false});expect(Object.isFrozen(activation)).toBe(true);expect(stage.activationReady()).toBe(false);
  const pool={connect:jest.fn()};for(const mode of ['verify','apply','rotate'])await expect(stage.runOwnerMaintenance({pool,mode})).rejects.toThrow();
  expect(pool.connect).not.toHaveBeenCalled();
  const tables=require('../security/dataClassificationRegistry.json').tables;
  for(const field of ['bank_reference','bank_amount_cents']){
    expect(tables['public.payout_reconciliation'][field][1]).toBe('plaintext-debt');
    expect(tables['public.payout_reconciliation_private'][field+'_encrypted'][1]).toBe('encrypted');
  }
  expect(require('../security/encryptedColumns').ENCRYPTED_COLUMNS.some(c=>c.table==='public.payout_reconciliation_private')).toBe(false);
  const consumers=[];
  function walk(folder){if(!fs.existsSync(folder))return;for(const e of fs.readdirSync(folder,{withFileTypes:true})){
    const file=path.join(folder,e.name);if(e.isDirectory())walk(file);
    else if(/\.(js|cjs|mjs|ts)$/.test(file)&&/\bpayout_reconciliation\b/i.test(fs.readFileSync(file,'utf8')))consumers.push(path.relative(root,file));
  }}
  for(const d of ['controllers','services','security','routes','jobs','workers','models','growth'])walk(path.join(root,d));
  expect(consumers.sort()).toEqual(['jobs/payoutSettlementReconciliation.js','security/payoutReconciliationProof.js']);
});
test.each([null,'','  ','REFERENCE Ω','retained\nopaque'])('reference remains exact and field domain prevents transplant %j',bank_reference=>{
  const keys=stage.testOnly.prepareKeys(env),row={...base,bank_reference};
  const cipher=stage.testOnly.encode(row,'bank_reference',keys);
  expect(stage.testOnly.read(row,'bank_reference',cipher,keys)).toMatchObject({value:bank_reference,current:true});
  for(const change of [{id:id2},{helper_id:other},{payout_id:null},{program_id:'1'},{bank_date:'2026-01-02'},
    {reconciled:false},{created_at:'1767225600.123457'},{reconciled_at:'1767225601.123456'},{scopeMatched:false}]){
    expect(()=>stage.testOnly.read({...row,...change},'bank_reference',cipher,keys)).toThrow();
  }
  expect(()=>stage.testOnly.read(row,'bank_amount_cents',cipher,keys)).toThrow();
});
test.each(['-9223372036854775808','9223372036854775807','0','-1','9007199254740993'])('signed bigint exact cents %s without conversion',bank_amount_cents=>{
  const keys=stage.testOnly.prepareKeys(env),row={...base,bank_amount_cents};
  const cipher=stage.testOnly.encode(row,'bank_amount_cents',keys);
  expect(stage.testOnly.read(row,'bank_amount_cents',cipher,keys).value).toBe(bank_amount_cents);
});
test.each(['9223372036854775808','-9223372036854775809','01',1,1.01,null])('invalid bigint rejected without guessing %j',bank_amount_cents=>{
  const keys=stage.testOnly.prepareKeys(env);expect(()=>stage.testOnly.encode({...base,bank_amount_cents},'bank_amount_cents',keys)).toThrow();
});
(PGLITE_MODULE?test:test.skip)('canonical statement source with real settlement job: no provenance inference, exact amount/reference, scope, rollback, retired CAS and legacy matching unchanged',async()=>{
  const {PGlite}=require(PGLITE_MODULE),pg=new PGlite();
  const client={query:async(sql,params=[])=>{const r=await pg.query(sql,params,{parsers:{20:String}});return {...r,rowCount:/^\s*SELECT\b/i.test(sql)?r.rows.length:(r.affectedRows??r.rows.length)};}};
  const get=async selected=>(await client.query(`SELECT w.id::text AS id,w.helper_id::text AS helper_id,w.payout_id::text AS payout_id,
    (SELECT ap.affiliate_program_id FROM affiliate_payouts ap WHERE ap.id=w.payout_id)::text AS program_id,
    w.bank_date::text AS bank_date,w.reconciled,w.bank_reference,w.bank_amount_cents::text,
    extract(epoch FROM w.created_at)::text AS created_at,extract(epoch FROM w.reconciled_at)::text AS reconciled_at,
    p.bank_reference_encrypted,p.bank_amount_cents_encrypted FROM payout_reconciliation w
    LEFT JOIN payout_reconciliation_private p ON p.reconciliation_id=w.id WHERE w.id=$1`,[selected])).rows[0];
  try{
    await pg.exec('CREATE TABLE users(id UUID PRIMARY KEY);CREATE TABLE marketplace_orders(id bigint PRIMARY KEY);CREATE TABLE marketplace_products(id uuid PRIMARY KEY)');
    await pg.query('INSERT INTO users VALUES($1),($2)',[owner,other]);
    await pg.exec(load('131_affiliate_payouts_system.sql'));
    await pg.exec(load('137_payout_methods.sql'));
    await pg.exec(load('608_reconciliation_exceptions.sql'));
    await pg.exec(load('20261109231752_payout_transactions_completed_at.sql'));
    await pg.query("INSERT INTO affiliate_programs(id,helper_id,program_type) VALUES(1,$1,'custom'),(2,$2,'custom')",[owner,other]);
    await pg.exec("INSERT INTO affiliate_payouts(id,affiliate_program_id,period_start,period_end,total_commission_cents,commission_count,status) VALUES(1,1,'2026-01-01','2026-01-31',1000,1,'completed'),(2,2,'2026-01-01','2026-01-31',1000,1,'completed'),(3,1,'2026-01-01','2026-01-31',1000,1,'completed')");
    await pg.query(`INSERT INTO payout_reconciliation(id,helper_id,payout_id,bank_amount_cents,bank_date,bank_reference,reconciled,created_at,reconciled_at)
      VALUES($1,$4,1,9007199254740993,'2026-01-01','raw Ω',TRUE,'2026-01-01 00:00:00.123456+00',CURRENT_TIMESTAMP),
            ($2,$4,NULL,-9223372036854775808,'2026-01-02',NULL,NULL,NULL,NULL),
            ($3,$4,2,0,'2026-01-03','',TRUE,NULL,NULL)`,[id,id2,id3,owner]);
    const txs=(await client.query(`INSERT INTO payout_transactions(payout_id,transaction_status,external_transaction_id,completed_at)
      VALUES(1,'completed','fixture-one',NOW()-INTERVAL '72 hours'),(2,'completed','fixture-two',NOW()-INTERVAL '72 hours'),
       (3,'completed','fixture-three',NOW()-INTERVAL '72 hours') RETURNING id,payout_id`)).rows;
    withFencedJobLock.mockImplementation(async (_name,callback)=>callback({db:client,assertActive:()=>{}}));
    // Existing job accepts any same payout_id + reconciled TRUE, even owner/cents mismatch.
    // This test records the blocker; it does NOT endorse that settlement rule or change it.
    expect(await runPayoutSettlementReconciliation()).toMatchObject({locked:true,inspected:1,raised:1,failed:0});
    expect((await client.query("SELECT reference_id FROM reconciliation_exceptions")).rows).toEqual([{reference_id:txs.find(t=>t.payout_id==='3').id}]);
    const source=(await client.query('SELECT id::text,helper_id::text,payout_id::text,bank_amount_cents::text,bank_date::text,bank_reference,reconciled,extract(epoch FROM created_at)::text,extract(epoch FROM reconciled_at)::text AS reconciled_at FROM payout_reconciliation ORDER BY id')).rows;
    await pg.exec(load(migration));await pg.exec(load(migration));
    await pg.exec("CREATE ROLE synthetic_no_private_access; SET ROLE synthetic_no_private_access");
    await expect(client.query('SELECT * FROM payout_reconciliation_private')).rejects.toThrow();
    await pg.exec('RESET ROLE');
    expect(await stage.testOnly.verify(client,{env,maxRows:1})).toMatchObject({complete:false,coverageComplete:false,activationReady:false});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({missing:2,scopeMismatch:1,coverageComplete:false});
    // Both encrypted columns are atomic: injected second-row constraint fails and rolls back first write.
    await pg.exec(`ALTER TABLE payout_reconciliation_private ADD CONSTRAINT synthetic_reject_last CHECK(reconciliation_id <> '${id2}'::uuid)`);
    await expect(stage.testOnly.repairBatch(client,{env})).rejects.toThrow();
    expect((await client.query('SELECT count(*)::int AS n FROM payout_reconciliation_private')).rows[0].n).toBe(0);
    await pg.exec('ALTER TABLE payout_reconciliation_private DROP CONSTRAINT synthetic_reject_last');
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:2,invalid:1});
    const a={...(await get(id)),scopeMatched:true},b={...(await get(id2)),scopeMatched:true},keys=stage.testOnly.prepareKeys(env);
    expect(stage.testOnly.read(a,'bank_amount_cents',a.bank_amount_cents_encrypted,keys).value).toBe('9007199254740993');
    expect(stage.testOnly.read(b,'bank_amount_cents',b.bank_amount_cents_encrypted,keys).value).toBe('-9223372036854775808');
    expect(stage.testOnly.read(b,'bank_reference',b.bank_reference_encrypted,keys).value).toBeNull();
    expect((await client.query('SELECT id::text,helper_id::text,payout_id::text,bank_amount_cents::text,bank_date::text,bank_reference,reconciled,extract(epoch FROM created_at)::text,extract(epoch FROM reconciled_at)::text AS reconciled_at FROM payout_reconciliation ORDER BY id')).rows).toEqual(source);
    expect(await runPayoutSettlementReconciliation()).toMatchObject({inspected:1,raised:0,failed:0});
    const ring={...keys.ring,activeByPurpose:new Map(keys.ring.activeByPurpose)};
    ring.activeByPurpose.set('payout',keys.ring.keys.get('payout-bootstrap-1'));
    const retired=keyring._internals.encryptWithKeyring(ring,'payout-reconciliation:v1:'+JSON.stringify(a.bank_reference),stage.testOnly.context(a,'bank_reference'));
    await pg.query('UPDATE payout_reconciliation_private SET bank_reference_encrypted=$1 WHERE reconciliation_id=$2',[retired,id]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({authenticatedCurrent:1,authenticatedRetired:1,scopeMismatch:1});
    expect(await stage.testOnly.repairBatch(client,{env,mode:'rotate'})).toMatchObject({changed:1});
    await pg.exec("SET DateStyle='SQL, DMY';SET TIME ZONE 'Asia/Tokyo'");
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({authenticatedCurrent:2,scopeMismatch:1,activationReady:false,statementProvenanceProven:false,settlementOwnerParityProven:false});
    await pg.exec("SET DateStyle='ISO, YMD'");
    // Parent mutation invalidates only shadow; unchanged nullable state and legacy semantics.
    await pg.query('UPDATE payout_reconciliation SET bank_amount_cents=bank_amount_cents+1 WHERE id=$1',[id]);
    expect((await get(id)).bank_amount_cents_encrypted).toBeNull();
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:1,invalid:1});
    // Current related owner no longer matches; proof fails closed without editing source.
    await pg.exec('UPDATE affiliate_payouts SET affiliate_program_id=2 WHERE id=1');
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({scopeMismatch:2,authenticatedCurrent:1,coverageComplete:false});
    await pg.exec('UPDATE affiliate_payouts SET affiliate_program_id=1 WHERE id=1');
    await pg.query('UPDATE payout_reconciliation_private SET bank_reference_encrypted=$1 WHERE reconciliation_id=$2',[retired,id2]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({invalid:1,scopeMismatch:1});
    expect(await stage.testOnly.repairBatch(client,{env,mode:'rotate'})).toMatchObject({changed:0,invalid:1});
    await pg.query('DELETE FROM payout_reconciliation WHERE id=$1',[id2]);
    expect((await client.query('SELECT count(*)::int AS n FROM payout_reconciliation_private')).rows[0].n).toBe(1);
    // No source policy changes: only test fixture resolves scope of mismatched statement.
    await pg.query('UPDATE payout_reconciliation SET helper_id=$1 WHERE id=$2',[other,id3]);
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:1});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({complete:true,coverageComplete:true,authenticatedCurrent:2,activationReady:false,
      statementProvenanceProven:false,settlementOwnerParityProven:false});
    await pg.exec('ALTER TABLE payout_reconciliation ALTER COLUMN helper_id DROP NOT NULL');
    await pg.query('UPDATE payout_reconciliation SET helper_id=NULL WHERE id=$1',[id3]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({ownerless:1,coverageComplete:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({invalid:1,changed:0});
  }finally{await pg.close();}
},40000);
