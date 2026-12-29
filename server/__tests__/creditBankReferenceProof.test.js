'use strict';
const fs=require('node:fs'),path=require('node:path');
const {Pool}=require('pg');
const {mockQuery,resetMocks}=require('./setup');
jest.unmock('../utils/transaction');
jest.mock('../services/creditCashoutService',()=>({settleInTransaction:jest.fn().mockResolvedValue('paid')}));
const stage=require('../security/creditBankReferenceProof');
const activation=require('../security/creditBankReferenceActivation');
const bank=require('../services/creditBankPayoutService');
const cashout=require('../services/creditCashoutService');
const keyring=require('../utils/encryptionKeyring');
const owner='00000000-0000-4000-8000-000000000111',other='00000000-0000-4000-8000-000000000222';
const admin1='00000000-0000-4000-8000-000000000333',admin2='00000000-0000-4000-8000-000000000444';
const kek='71'.repeat(32),legacy='72'.repeat(32);
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_DEK_KEYRING:JSON.stringify(keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy}))};
const load=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const PGLITE_MODULE=process.env.BANK_REFERENCE_PGLITE_MODULE;
const migration='20261227060200_credit_bank_reference_proof.sql';
const base={id:'9007199254740993',user_id:owner,destination_id:'9007199254740992',cashout_id:'123',batch_id:'456',
  amount_minor:'9007199254740994',country_code:'HT',currency_code:'HTG',purpose:'cashout',status:'paid',failure_code:null,
  first_confirmed_by:admin1,second_confirmed_by:admin2,first_confirmed_outcome:'paid',
  first_confirmed_at:'1767225600.123456',second_confirmed_at:'1767225600.123457',created_at:'1767225600.000000',updated_at:'1767225600.123457',
  bank_reference:null,scopeMatched:true};
test('proof-only source gate and permanent audit/settlement blocker; no payment writer or rotator',async()=>{
  expect(activation).toEqual({ownerMaintenance:false});expect(Object.isFrozen(activation)).toBe(true);expect(stage.activationReady()).toBe(false);
  const pool={connect:jest.fn()};for(const mode of ['verify','apply','rotate'])await expect(stage.runOwnerMaintenance({pool,mode})).rejects.toThrow();
  expect(pool.connect).not.toHaveBeenCalled();
  const d=require('../security/dataClassificationRegistry.json').tables;
  expect(d['public.credit_bank_payout_instructions'].bank_reference[1]).toBe('plaintext-debt');
  expect(d['public.credit_bank_reference_private'].bank_reference_encrypted[1]).toBe('encrypted');
  expect(require('../security/encryptedColumns').ENCRYPTED_COLUMNS.some(c=>c.table==='public.credit_bank_reference_private')).toBe(false);
  const source=fs.readFileSync(path.join(__dirname,'../services/creditBankPayoutService.js'),'utf8');
  expect(source).toContain('bank_reference = COALESCE($4, bank_reference)');
  expect(source).toContain('row.bank_reference || row.payment_reference');
  expect(source).toContain('afterState: { outcome, bankReference: ref }');
});
test.each([null,'','  ','FIRST REF','opaque Ω'])('exact nullable bank statement reference %j',bank_reference=>{
  const keys=stage.prepareKeys(env),row={...base,bank_reference};
  const cipher=stage.testOnly.encode(row,keys);
  expect(stage.testOnly.read(row,cipher,keys)).toMatchObject({value:bank_reference,current:true});
  for(const changed of [{id:'9007199254740992'},{user_id:other},{destination_id:'1'},{ cashout_id:null},{batch_id:null},
    {amount_minor:'9007199254740993'},{currency_code:'USD'},{purpose:'redemption'},{status:'exported'},{failure_code:''},
    {first_confirmed_by:other},{second_confirmed_by:other},{first_confirmed_outcome:'returned'},{first_confirmed_at:null},{updated_at:'1767225600.123458'},{scopeMatched:false}]){
    expect(()=>stage.testOnly.read({...row,...changed},cipher,keys)).toThrow();
  }
});
(PGLITE_MODULE?test:test.skip)('canonical two-admin confirmation and actual immutable hash-chain audit mirror, proof only and fallback unchanged',async()=>{
  const {PGlite}=require(PGLITE_MODULE);
  const {pgcrypto}=require(path.join(PGLITE_MODULE,'dist/contrib/pgcrypto.cjs'));
  const pg=new PGlite({extensions:{pgcrypto}});
  let seen=[];
  const client={query:async(sql,args=[])=>{
    seen.push(sql);
    const r=await pg.query(sql,args.map(v=>v===undefined?null:v),{parsers:{20:String}});return {...r,rowCount:r.affectedRows??r.rows.length};
  },release:jest.fn()};
  const tx=async fn=>{await client.query('BEGIN');try{const r=await fn();await client.query('COMMIT');return r;}catch(e){await client.query('ROLLBACK');throw e;}};
  try{
    resetMocks();jest.clearAllMocks();
    await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY);CREATE TABLE oxsteed_credit_partners(id bigint PRIMARY KEY)');
    for(const u of [owner,other,admin1,admin2])await pg.query('INSERT INTO users VALUES($1)',[u]);
    const ddl=load('20261027110100_credit_payout_destinations_bank_rail.sql');
    await pg.exec(load('763_payment_rail_operations.sql').match(/CREATE TABLE IF NOT EXISTS credit_cashout_requests[\s\S]*?;/)[0]);
    for(const table of ['credit_payout_destinations','credit_bank_payout_batches','credit_bank_payout_instructions']){
      await pg.exec(ddl.match(new RegExp('CREATE TABLE IF NOT EXISTS '+table+'\\s*\\([\\s\\S]*?;'))[0]);
    }
    await pg.exec(load('421_oxsteed_credit_foundation.sql').match(/CREATE TABLE IF NOT EXISTS oxsteed_credit_audit_events[\s\S]*?;/)[0]);
    await pg.exec('BEGIN');await pg.exec(load('467_oxsteed_credit_audit_hash_chain.sql'));await pg.exec('COMMIT');
    await pg.exec(load(migration));await pg.exec(load(migration));
    await pg.query(`INSERT INTO credit_payout_destinations(id,user_id,country_code,currency_code,holder_name,bank_name,account_last4,account_fingerprint,encrypted_details,verification_method)
      VALUES(1,$1,'HT','HTG','Synthetic','Synthetic','0000',repeat('a',64),'fixture-only','one_time_code'),(2,$2,'HT','HTG','Other','Synthetic','0000',repeat('b',64),'fixture-only','one_time_code')`,[owner,other]);
    for(let i=1;i<=2;i++)await pg.query(`INSERT INTO credit_cashout_requests(id,user_id,credit_partner_id,country_code,partner_name,amount_minor,currency,destination_ref,available_at,idempotency_key)
      VALUES($1,$2,1,'HT','synthetic',1,'HTG','fixture',NOW(),$3)`,[i,owner,'synthetic-'+i]);
    const destination={id:1,user_id:owner,country_code:'HT',currency_code:'HTG'};
    const first=(await tx(()=>bank.createInstruction(client,{purpose:'cashout',idempotencyKey:'fixture-1',destination,amountMinor:1,paymentReference:'FIXTURE ONE',cashoutId:1}))).instruction;
    const second=(await tx(()=>bank.createInstruction(client,{purpose:'cashout',idempotencyKey:'fixture-2',destination,amountMinor:1,paymentReference:'FIXTURE TWO',cashoutId:2}))).instruction;
    const replay=await tx(()=>bank.createInstruction(client,{purpose:'cashout',idempotencyKey:'fixture-1',destination,amountMinor:1,paymentReference:'FIXTURE ONE',cashoutId:1}));
    expect(replay.replayed).toBe(true);expect(replay.instruction.id).toBe(first.id);
    // Synthetic exported state, no bank portal/provider. Actual confirmation
    // service follows its existing transaction and audit writes.
    await pg.query("INSERT INTO credit_bank_payout_batches(id,country_code,currency_code,instruction_count,total_minor,file_sha256,exported_by) VALUES(1,'HT','HTG',2,2,repeat('a',64),$1)",[admin1]);
    await pg.exec("UPDATE credit_bank_payout_instructions SET status='exported',batch_id=1");
    mockQuery.mockImplementation(client.query);Pool.mockConnect.mockResolvedValue(client);
    const confirm=(instructionId,actorUserId,outcome,bankReference=null)=>bank.confirmInstruction({instructionId,actorUserId,outcome,bankReference});
    const before=await confirm(first.id,admin1,'paid',' FIRST REF ');
    expect(before.settled).toBe(false);expect(before.instruction.bank_reference).toBe(' FIRST REF ');expect(cashout.settleInTransaction).not.toHaveBeenCalled();
    const firstAudit=(await pg.query("SELECT * FROM oxsteed_credit_audit_events WHERE action_type='credit.bank_payout.first_confirmation'")).rows[0];
    expect(firstAudit.after_state.bankReference).toBe(' FIRST REF ');expect(firstAudit.event_hash).toHaveLength(64);
    const original=(await pg.query('SELECT * FROM credit_bank_payout_instructions ORDER BY id')).rows;
    seen=[];expect(await stage.testOnly.verify(client,{env})).toMatchObject({missing:2,coverageComplete:false,activationReady:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:2});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({coverageComplete:true,auditMirrorProtected:false,settlementParityProven:false,activationReady:false});
    expect(seen.join('\n')).not.toMatch(/payment_reference|idempotency_key|encrypted_details|account_fingerprint|after_state/);
    expect((await pg.query('SELECT * FROM credit_bank_payout_instructions ORDER BY id')).rows).toEqual(original);
    expect((await pg.query('SELECT * FROM oxsteed_credit_audit_events')).rows[0]).toEqual(firstAudit);
    await expect(confirm(first.id,admin1,'paid','SHOULD NOT CHANGE')).rejects.toMatchObject({code:'bank_payout_second_admin_required'});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({coverageComplete:true});
    const conflict=await confirm(first.id,admin2,'returned','IGNORED');
    expect(conflict).toMatchObject({settled:false,conflict:true,instruction:{bank_reference:' FIRST REF ',first_confirmed_by:null}});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({missing:1,coverageComplete:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:1});
    await confirm(first.id,admin1,'paid',null);const done=await confirm(first.id,admin2,'paid',' SECOND REF ');
    expect(done).toMatchObject({settled:true,instruction:{status:'paid',bank_reference:' SECOND REF '}});
    expect(cashout.settleInTransaction).toHaveBeenCalledWith(expect.anything(),expect.anything(),{status:'paid',reference:' SECOND REF '});
    expect(await bank.getInstructionStatusByCashout(1)).toEqual({status:'paid',reference:' SECOND REF '});
    await confirm(second.id,admin1,'paid',null);await confirm(second.id,admin2,'paid',null);
    expect(cashout.settleInTransaction).toHaveBeenLastCalledWith(expect.anything(),expect.anything(),{status:'paid',reference:'FIXTURE TWO'});
    expect(await bank.getInstructionStatusByCashout(2)).toEqual({status:'paid',reference:null});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({missing:2,coverageComplete:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:2});
    const auditBeforeProof=(await pg.query('SELECT * FROM oxsteed_credit_audit_events ORDER BY id')).rows;
    expect(auditBeforeProof[0]).toEqual(firstAudit);
    const verifyChain=(await pg.query(`SELECT event_hash=compute_oxsteed_credit_audit_event_hash(previous_event_hash,a) AS valid,
      previous_event_hash,LAG(event_hash) OVER (ORDER BY id) AS previous FROM oxsteed_credit_audit_events a ORDER BY id`)).rows;
    expect(verifyChain.every(r=>r.valid&&r.previous_event_hash===r.previous)).toBe(true);
    // Large independent historical exact bigint and empty reference proof.
    const id='9007199254740993';
    await pg.query(`INSERT INTO credit_bank_payout_instructions(id,idempotency_key,purpose,destination_id,user_id,country_code,currency_code,amount_minor,payment_reference,bank_reference)
      VALUES($1,'historic-fixture','verification_code',1,$2,'HT','HTG',9007199254740994,'fixture','')`,[id,owner]);
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:1});
    const get=async selected=>(await pg.query(`SELECT w.id::text AS id,w.user_id::text AS user_id,w.destination_id::text AS destination_id,w.cashout_id::text AS cashout_id,w.batch_id::text AS batch_id,w.amount_minor::text AS amount_minor,
      w.country_code::text AS country_code,w.currency_code::text AS currency_code,w.purpose,w.status,w.failure_code,w.first_confirmed_outcome,w.first_confirmed_by::text AS first_confirmed_by,w.second_confirmed_by::text AS second_confirmed_by,
      extract(epoch FROM w.first_confirmed_at)::text AS first_confirmed_at,extract(epoch FROM w.second_confirmed_at)::text AS second_confirmed_at,
      extract(epoch FROM w.created_at)::text AS created_at,extract(epoch FROM w.updated_at)::text AS updated_at,w.bank_reference,TRUE AS "scopeMatched",p.bank_reference_encrypted
      FROM credit_bank_payout_instructions w LEFT JOIN credit_bank_reference_private p ON p.instruction_id=w.id WHERE w.id=$1`,[selected])).rows[0];
    const h=await get(id),keys=stage.prepareKeys(env);
    expect(h.amount_minor).toBe('9007199254740994');expect(stage.testOnly.read(h,h.bank_reference_encrypted,keys).value).toBe('');
    const ring={...keys.ring,activeByPurpose:new Map(keys.ring.activeByPurpose)};ring.activeByPurpose.set('payout',keys.ring.keys.get('payout-bootstrap-1'));
    const textFields=['country_code','currency_code','purpose','status','failure_code','first_confirmed_outcome'];
    const retired=keyring._internals.encryptWithKeyring(ring,'credit-bank-reference:v1:'+JSON.stringify(h.bank_reference),
      {purpose:'payout',table:'credit_bank_reference_private',column:'bank_reference_encrypted',rowId:JSON.stringify(['credit-bank-reference-proof-v1',h.id,h.user_id,h.destination_id,
        h.cashout_id,h.batch_id,h.amount_minor,h.first_confirmed_by,h.second_confirmed_by,textFields.map(k=>[k,h[k]]),
        ['first_confirmed_at','second_confirmed_at','created_at','updated_at'].map(k=>[k,'timestamptz-epoch',h[k]])])});
    await pg.query('UPDATE credit_bank_reference_private SET bank_reference_encrypted=$1 WHERE instruction_id=$2',[retired,id]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({authenticatedRetired:1,coverageComplete:false});
    expect(await stage.testOnly.repairBatch(client,{env,mode:'rotate'})).toMatchObject({changed:1});
    await pg.query('UPDATE credit_bank_reference_private SET bank_reference_encrypted=$1 WHERE instruction_id=$2',[retired,first.id]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({invalid:1,coverageComplete:false,auditMirrorProtected:false,activationReady:false});
    expect(await stage.testOnly.repairBatch(client,{env,mode:'rotate'})).toMatchObject({invalid:1,changed:0});
    await pg.query('UPDATE credit_bank_payout_instructions SET user_id=$1 WHERE id=$2',[other,id]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({scopeMismatch:1,coverageComplete:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({invalid:1,changed:0});
    expect((await pg.query('SELECT * FROM oxsteed_credit_audit_events ORDER BY id')).rows).toEqual(auditBeforeProof);
    // Parent deletion behavior stays original; only shadow cascades.
    await pg.query('DELETE FROM credit_bank_payout_instructions WHERE id=$1',[first.id]);
    expect((await pg.query('SELECT COUNT(*)::int AS n FROM credit_bank_reference_private WHERE instruction_id=$1',[first.id])).rows[0].n).toBe(0);
  }finally{await pg.close();}
},60000);
