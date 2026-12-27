'use strict';
const fs=require('node:fs'),path=require('node:path');
const {Pool}=require('pg');
const {mockQuery,resetMocks}=require('./setup');
jest.unmock('../utils/transaction');
jest.mock('../security/creditPayoutBankNameActivation',()=>({dualWrite:false,ownerMaintenance:false}));
jest.mock('../security/creditPayoutBankCodeActivation',()=>({dualWrite:false,ownerMaintenance:false}));
jest.mock('../services/creditBankPayoutService',()=>({createInstruction:jest.fn().mockResolvedValue({instruction:{id:'synthetic'}})}));
jest.mock('../services/creditCompliance/notices',()=>({sendUserNotice:jest.fn().mockResolvedValue({sent:true})}));
jest.mock('../services/creditCompliance/audit',()=>({insertComplianceAudit:jest.fn().mockResolvedValue(undefined)}));
jest.mock('../services/creditCompliance/sanctionsListService',()=>({counterpartyScreeningActive:jest.fn().mockResolvedValue(false),screenCounterpartyName:jest.fn()}));
jest.mock('../services/creditCompliance/kycRequirementsService',()=>({recordTrigger:jest.fn().mockResolvedValue(undefined)}));
jest.mock('../services/creditCompliance/creditCooling',()=>({config:()=>({securityCooldownHours:0})}));
const activation=require('../security/creditPayoutBankCodeActivation'),nameActivation=require('../security/creditPayoutBankNameActivation');
const stage=require('../security/creditPayoutBankCodeEncryption'),nameStage=require('../security/creditPayoutBankNameEncryption');
const coordinator=require('../security/creditPayoutPrivateFields');
const destinations=require('../services/creditPayoutDestinationService');
const bank=require('../services/creditBankPayoutService'),notices=require('../services/creditCompliance/notices');
const keyring=require('../utils/encryptionKeyring');
const {encrypt}=require('../utils/encryption');
const owner='00000000-0000-4000-8000-000000000111',other='00000000-0000-4000-8000-000000000222';
const kek='71'.repeat(32),legacy='72'.repeat(32);
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_TIN_HMAC_KEY:'73'.repeat(32),OXSTEED_DEK_KEYRING:JSON.stringify(keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy}))};
const load=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const PGLITE_MODULE=process.env.PAYOUT_BANK_CODE_PGLITE_MODULE;
const migration='20261227060000_credit_payout_bank_code_shadow.sql';
const base={id:'9007199254740993',user_id:owner,country_code:'HT',currency_code:'HTG',destination_type:'bank_account',scopeMatched:true,created_at:'1767225600.123456',bank_code:null};
const input=(account,bankCode='FIXTURECODE')=>({countryCode:'HT',currencyCode:'HTG',holderName:'Fixture Holder',bankName:'Fixture bank',bankCode,accountNumber:account,verificationMethod:'one_time_code'});
test('independent hard-off gates, source-only proof not routing activation',async()=>{
  expect(jest.requireActual('../security/creditPayoutBankCodeActivation')).toEqual({dualWrite:false,ownerMaintenance:false});
  expect(Object.isFrozen(jest.requireActual('../security/creditPayoutBankCodeActivation'))).toBe(true);
  expect(stage.activationReady()).toBe(false);expect(coordinator.prepare()).toEqual({nameKeys:null,codeKeys:null});
  const db={query:jest.fn(),connect:jest.fn()};await coordinator.persist(db,{},owner,coordinator.prepare());expect(db.query).not.toHaveBeenCalled();
  for(const mode of ['verify','apply','rotate'])await expect(stage.runOwnerMaintenance({pool:db,mode})).rejects.toThrow();
  expect(db.connect).not.toHaveBeenCalled();
  const d=require('../security/dataClassificationRegistry.json').tables;
  expect(d['public.credit_payout_destinations'].bank_code[1]).toBe('plaintext-debt');
  expect(d['public.credit_payout_destinations'].encrypted_details[1]).toBe('encrypted');
  expect(d['public.credit_payout_bank_code_private'].bank_code_encrypted[1]).toBe('encrypted');
  expect(require('../security/encryptedColumns').ENCRYPTED_COLUMNS.some(c=>c.table==='public.credit_payout_bank_code_private')).toBe(false);
  const source=fs.readFileSync(path.join(__dirname,'../services/creditBankPayoutService.js'),'utf8');
  expect(source).toContain("details.bankCode || row.bank_code || ''");
});
test.each([null,'','  ','AB001','opaque Ω'])('exact nullable routing mirror %j',bank_code=>{
  const keys=stage.prepareKeys(env),row={...base,bank_code};
  const cipher=stage.testOnly.encode(row,keys);
  expect(stage.testOnly.read(row,cipher,keys)).toMatchObject({value:bank_code,current:true});
  for(const changed of [{id:'9007199254740992'},{user_id:other},{country_code:'US'},{currency_code:'USD'},{created_at:'1767225600.123457'},{scopeMatched:false}]){
    expect(()=>stage.testOnly.read({...row,...changed},cipher,keys)).toThrow();
  }
});
(PGLITE_MODULE?test:test.skip)('canonical actual addDestination stage coexistence and rollback, exact fallback CSV synthetic only, dedicated proof',async()=>{
  const {PGlite}=require(PGLITE_MODULE),pg=new PGlite();
  const saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  let inject=false,seen=[];
  const client={query:async(sql,args=[])=>{
    seen.push(sql);
    if(inject&&sql.startsWith('INSERT INTO public.credit_payout_bank_code_private'))throw Error('fixture shadow failure');
    const r=await pg.query(sql,args.map(v=>v===undefined?null:v),{parsers:{20:String}});return {...r,rowCount:r.affectedRows??r.rows.length};
  },release:jest.fn()};
  const count=async table=>(await pg.query('SELECT COUNT(*)::int AS n FROM '+table)).rows[0].n;
  try{
    resetMocks();jest.clearAllMocks();Object.assign(process.env,env);
    await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY,first_name text,last_name text);CREATE TABLE credit_cashout_requests(id bigint PRIMARY KEY)');
    const ddl=load('20261027110100_credit_payout_destinations_bank_rail.sql');
    for(const table of ['credit_payout_destinations','credit_bank_payout_batches','credit_bank_payout_instructions']){
      await pg.exec(ddl.match(new RegExp('CREATE TABLE IF NOT EXISTS '+table+'\\s*\\([\\s\\S]*?;'))[0]);
    }
    await pg.exec(ddl.match(/CREATE UNIQUE INDEX IF NOT EXISTS uq_credit_payout_destinations_live[\s\S]*?;/)[0]);
    await pg.exec(load('20261217210000_tin_hmac_versioned_hash_width.sql'));
    await pg.exec(load('20261227050400_credit_payout_bank_name_encryption.sql'));
    await pg.exec(load(migration));await pg.exec(load(migration));
    await pg.query("INSERT INTO users VALUES($1,'Fixture','Holder'),($2,'Fixture','Holder')",[owner,other]);
    mockQuery.mockImplementation(client.query);Pool.mockConnect.mockResolvedValue(client);
    const old=await destinations.addDestination({user:{id:owner},input:input('SYNTHETIC001')});
    expect(old).not.toHaveProperty('bank_code');expect(await count('credit_payout_bank_code_private')).toBe(0);
    const original=(await pg.query('SELECT * FROM credit_payout_destinations WHERE id=$1',[old.id])).rows[0];
    activation.dualWrite=true;
    const replay=await destinations.addDestination({user:{id:owner},input:input('SYNTHETIC001')});expect(replay.id).toBe(old.id);
    expect(bank.createInstruction).toHaveBeenCalledTimes(1);expect(await count('credit_payout_bank_code_private')).toBe(0);
    const codeOnly=await destinations.addDestination({user:{id:owner},input:input('SYNTHETIC002',null)});
    expect(await count('credit_payout_bank_code_private')).toBe(1);expect(await count('credit_payout_bank_name_private')).toBe(0);
    nameActivation.dualWrite=true;inject=true;
    const beforeInstructions=bank.createInstruction.mock.calls.length,beforeNotices=notices.sendUserNotice.mock.calls.length;
    await expect(destinations.addDestination({user:{id:other},input:input('SYNTHETIC003')})).rejects.toThrow('Credit payout bank code encryption unavailable');
    expect(await count('credit_payout_destinations')).toBe(2);expect(await count('credit_payout_bank_name_private')).toBe(0);
    expect(bank.createInstruction).toHaveBeenCalledTimes(beforeInstructions);expect(notices.sendUserNotice).toHaveBeenCalledTimes(beforeNotices);
    inject=false;const both=await destinations.addDestination({user:{id:other},input:input('SYNTHETIC003')});
    expect(await count('credit_payout_bank_code_private')).toBe(2);expect(await count('credit_payout_bank_name_private')).toBe(1);
    const get=async id=>(await pg.query(`SELECT w.id::text AS id,w.user_id::text AS user_id,w.country_code::text AS country_code,w.currency_code::text AS currency_code,
      w.destination_type,extract(epoch FROM w.created_at)::text AS created_at,TRUE AS "scopeMatched",w.bank_code,p.bank_code_encrypted
      FROM credit_payout_destinations w LEFT JOIN credit_payout_bank_code_private p ON p.destination_id=w.id WHERE w.id=$1`,[id])).rows[0];
    const keys=stage.prepareKeys(env),nullable=await get(codeOnly.id),bothRow=await get(both.id);
    expect(stage.testOnly.read(nullable,nullable.bank_code_encrypted,keys).value).toBeNull();
    expect(stage.testOnly.read(bothRow,bothRow.bank_code_encrypted,keys).value).toBe('FIXTURECODE');
    // Exact historical nullable/opaque route fallback source; decrypted
    // canonical details remain untouched by proof. No actual account.
    const historical='9007199254740993';
    const opaque=' LEGACY-FIXTURE ';
    const syntheticDetails=encrypt(JSON.stringify({accountNumber:'SYNTHETIC999',bankCode:null,bankName:'Fixture bank',holderName:'Fixture Holder'}),
      {purpose:'payout',table:'credit_payout_destinations',column:'encrypted_details',rowId:owner});
    await pg.query(`INSERT INTO credit_payout_destinations(id,user_id,country_code,currency_code,holder_name,bank_name,bank_code,account_last4,account_fingerprint,encrypted_details,verification_method,status)
      SELECT $1,user_id,country_code,currency_code,holder_name,bank_name,$2,account_last4,account_fingerprint,$3,verification_method,'disabled'
      FROM credit_payout_destinations WHERE id=$4`,[historical,opaque,syntheticDetails,old.id]);
    const historicalOriginal=(await pg.query('SELECT * FROM credit_payout_destinations WHERE id=$1',[historical])).rows[0];
    seen=[];expect(await stage.testOnly.verify(client,{env})).toMatchObject({missing:2,authenticatedCurrent:2,routingParityProven:false,activationReady:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:2});
    expect(seen.join('\n')).not.toMatch(/encrypted_details|account_fingerprint|account_last4|holder_name/);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({coverageComplete:true,routingParityProven:false,activationReady:false});
    expect((await pg.query('SELECT * FROM credit_payout_destinations WHERE id=$1',[old.id])).rows[0]).toEqual(original);
    expect((await pg.query('SELECT * FROM credit_payout_destinations WHERE id=$1',[historical])).rows[0]).toEqual(historicalOriginal);
    // Actual unchanged in-house CSV generator on synthetic local instructions.
    // Canonical details bank code wins even when legacy fallback differs;
    // null canonical code uses exact legacy fallback, then empty.
    await pg.query("UPDATE credit_payout_destinations SET bank_code='DIFFERENT-FIXTURE' WHERE id=$1",[both.id]);
    const actualBank=jest.requireActual('../services/creditBankPayoutService');
    for(const [key,destination,userId] of [['fixture-a',both.id,other],['fixture-b',historical,owner],['fixture-c',codeOnly.id,owner]]){
      await pg.query(`INSERT INTO credit_bank_payout_instructions(idempotency_key,purpose,destination_id,user_id,country_code,currency_code,amount_minor,payment_reference)
        VALUES($1,'verification_code',$2,$3,'HT','HTG',1,'fixture')`,[key,destination,userId]);
    }
    const csv=await actualBank.exportBatch({actorUserId:owner,countryCode:'HT',currencyCode:'HTG'});
    expect(csv.csv).toContain('"FIXTURECODE"');expect(csv.csv).not.toContain('DIFFERENT-FIXTURE');
    expect(csv.csv).toContain('" LEGACY-FIXTURE "');expect(csv.csv).toContain('"","SYNTHETIC002"');
    expect(await count('credit_bank_payout_batches')).toBe(1);
    expect((await get(both.id)).bank_code_encrypted).toBeNull();
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:1});
    const h=await get(historical),ring={...keys.ring,activeByPurpose:new Map(keys.ring.activeByPurpose)};
    ring.activeByPurpose.set('payout',keys.ring.keys.get('payout-bootstrap-1'));
    const retired=keyring._internals.encryptWithKeyring(ring,'credit-payout-bank-code:v1:'+JSON.stringify(h.bank_code),
      {purpose:'payout',table:'credit_payout_bank_code_private',column:'bank_code_encrypted',rowId:JSON.stringify(['credit-payout-bank-code-proof-v1',h.id,h.user_id,h.country_code,h.currency_code,h.destination_type,h.created_at])});
    await pg.query('UPDATE credit_payout_bank_code_private SET bank_code_encrypted=$1 WHERE destination_id=$2',[retired,h.id]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({authenticatedRetired:1,coverageComplete:false});
    expect(await stage.testOnly.repairBatch(client,{env,mode:'rotate'})).toMatchObject({changed:1});
    await pg.query('UPDATE credit_payout_bank_code_private SET bank_code_encrypted=$1 WHERE destination_id=$2',[retired,nullable.id]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({invalid:1,coverageComplete:false});
    expect(await stage.testOnly.repairBatch(client,{env,mode:'rotate'})).toMatchObject({invalid:1,changed:0});
    const list=await destinations.listDestinations({id:owner});
    expect(list.every(row=>!Object.hasOwn(row,'bank_code')&&!Object.hasOwn(row,'bank_code_encrypted'))).toBe(true);
  }finally{
    activation.dualWrite=false;nameActivation.dualWrite=false;
    for(const[k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
    await pg.close();
  }
},60000);
