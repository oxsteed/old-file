'use strict';
const fs=require('fs'),path=require('path');
const {Pool}=require('pg');
const {mockQuery,resetMocks}=require('./setup');
jest.unmock('../utils/transaction');
jest.mock('../security/creditPayoutBankNameActivation',()=>({dualWrite:false,ownerMaintenance:false}));
jest.mock('../services/creditBankPayoutService',()=>({createInstruction:jest.fn().mockResolvedValue({instruction:{id:'synthetic'}})}));
jest.mock('../services/creditCompliance/notices',()=>({sendUserNotice:jest.fn().mockResolvedValue({sent:true})}));
jest.mock('../services/creditCompliance/audit',()=>({insertComplianceAudit:jest.fn().mockResolvedValue(undefined)}));
jest.mock('../services/creditCompliance/sanctionsListService',()=>({counterpartyScreeningActive:jest.fn().mockResolvedValue(false),screenCounterpartyName:jest.fn()}));
jest.mock('../services/creditCompliance/kycRequirementsService',()=>({recordTrigger:jest.fn().mockResolvedValue(undefined)}));
jest.mock('../services/creditCompliance/creditCooling',()=>({config:()=>({securityCooldownHours:0})}));
const activation=require('../security/creditPayoutBankNameActivation');
const stage=require('../security/creditPayoutBankNameEncryption');
const destinations=require('../services/creditPayoutDestinationService');
const bank=require('../services/creditBankPayoutService');
const notices=require('../services/creditCompliance/notices');
const keyring=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'91'.repeat(32),ENCRYPTION_KEY:'92'.repeat(32),OXSTEED_TIN_HMAC_KEY:'93'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(keyring.generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY}));
const A='00000000-0000-4000-8000-000000000111',B='00000000-0000-4000-8000-000000000222';
const EXACT='9007199254740993',ADJACENT='9007199254740992';
const mod=process.env.PAYOUT_BANK_NAME_PGLITE_MODULE;
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const input=(name='Fixture bank',account='SYNTHETIC001')=>({countryCode:'HT',currencyCode:'HTG',holderName:'Fixture Holder',bankName:name,bankCode:'FIXTURECODE',accountNumber:account,verificationMethod:'one_time_code'});
test('source hard OFF, owner maintenance unavailable before connecting',async()=>{
  expect(jest.requireActual('../security/creditPayoutBankNameActivation')).toEqual({dualWrite:false,ownerMaintenance:false});
  expect(Object.isFrozen(jest.requireActual('../security/creditPayoutBankNameActivation'))).toBe(true);
  const pool={connect:jest.fn()};await expect(stage.runOwnerMaintenance({pool})).rejects.toThrow('Payout bank display encryption unavailable');expect(pool.connect).not.toHaveBeenCalled();
});
test.each([{OXSTEED_KEK:env.OXSTEED_KEK},{...env,OXSTEED_KEK:undefined},{...env,OXSTEED_DEK_KEYRING:'{}'},{...env,ENCRYPTION_KEY:'invalid'}])('explicit dedicated wrapped payout key required',bad=>expect(()=>stage.prepareKeys(bad)).toThrow());
test('exact historical string and owner+BIGSERIAL binding, no canonical/routing fields',()=>{
  const keys=stage.prepareKeys(env),row={id:EXACT,user_id:A,bank_name:'  é fixture  '};
  const cipher=stage.testOnly.encode(row,keys),full={...row,sidecar_id:EXACT,bank_name_encrypted:cipher};
  expect(stage.testOnly.authenticate(full,keys)).toEqual({value:row.bank_name,current:true});
  expect(stage.testOnly.inspect(full,keys)).toBe('authenticatedCurrent');
  expect(stage.testOnly.inspect({...full,id:ADJACENT,sidecar_id:ADJACENT},keys)).toBe('invalid');
  expect(stage.testOnly.inspect({...full,user_id:B},keys)).toBe('invalid');
  expect(stage.testOnly.inspect({...full,bank_name:'different'},keys)).toBe('mismatch');
  const p=cipher.split('.');p[4]=Buffer.from(p[4],'base64url').subarray(0,12).toString('base64url');expect(stage.testOnly.inspect({...full,bank_name_encrypted:p.join('.')},keys)).toBe('invalid');
  expect(stage.testOnly.authenticate({...row,bank_name_encrypted:stage.testOnly.encode({...row,bank_name:''},keys)},keys).value).toBe('');
  expect(()=>stage.testOnly.encode({...row,bank_name:null},keys)).toThrow();
  expect(()=>stage.testOnly.encode({...row,bank_name:'x'.repeat(161)},keys)).toThrow();
});
test('both legacy fields remain debt; canonical encrypted details and routing consumers unchanged',()=>{
  const d=require('../security/dataClassificationRegistry.json').tables;
  expect(d['public.credit_payout_destinations'].bank_name[1]).toBe('plaintext-debt');
  expect(d['public.credit_payout_destinations'].bank_code[1]).toBe('plaintext-debt');
  expect(d['public.credit_payout_destinations'].encrypted_details[1]).toBe('encrypted');
  expect(d['public.credit_payout_bank_name_private'].bank_name_encrypted[1]).toBe('encrypted');
  expect(Object.keys(d['public.credit_payout_bank_name_private']).sort()).toEqual(['bank_name_encrypted','destination_id']);
  const exportCode=read('services/creditBankPayoutService.js');
  expect(exportCode).toContain('details.bankName || row.bank_name');
  expect(exportCode).toContain("details.bankCode || row.bank_code || ''");
});
(mod?test:test.skip)('actual PG service add/replay, sidecar rollback before instructions, owner proof only display name & exact CAS',async()=>{
  const {PGlite}=require(mod),pg=new PGlite(),saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  try{
    resetMocks();jest.clearAllMocks();Object.assign(process.env,env);
    await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY,first_name text,last_name text)');
    await pg.exec(read('migrations/20261027110100_credit_payout_destinations_bank_rail.sql').match(/CREATE TABLE IF NOT EXISTS credit_payout_destinations\s*\([\s\S]*?;/)[0]);
    await pg.exec(read('migrations/20261027110100_credit_payout_destinations_bank_rail.sql').match(/CREATE UNIQUE INDEX IF NOT EXISTS uq_credit_payout_destinations_live[\s\S]*?;/)[0]);
    await pg.exec(read('migrations/20261217210000_tin_hmac_versioned_hash_width.sql'));
    const ddl=read('migrations/20261227050400_credit_payout_bank_name_encryption.sql');await pg.exec(ddl);await pg.exec(ddl);
    await pg.query("INSERT INTO users VALUES($1,'Fixture','Holder'),($2,'Fixture','Holder')",[A,B]);
    let failStage=false,seen=[];
    mockQuery.mockImplementation(async(sql,args=[])=>{
      seen.push(sql);
      if(failStage&&sql.startsWith('INSERT INTO public.credit_payout_bank_name_private'))throw Error('synthetic sidecar failure');
      const r=await pg.query(sql,args.map(v=>v===undefined?null:v),{parsers:{20:String}});return {...r,rowCount:r.affectedRows??r.rows.length};
    });
    const client={query:mockQuery,release:jest.fn()};Pool.mockConnect.mockResolvedValue(client);
    const old=await destinations.addDestination({user:{id:A},input:input('  Fixture bank  ')});
    expect(old).toMatchObject({bank_name:'Fixture bank',status:'pending_verification'});
    const oldId=old.id;
    expect(bank.createInstruction).toHaveBeenCalledTimes(1);
    expect(notices.sendUserNotice).toHaveBeenCalledWith(expect.objectContaining({params:expect.objectContaining({bank:'Fixture bank'})}));
    expect((await pg.query('SELECT count(*)::int n FROM credit_payout_bank_name_private')).rows[0].n).toBe(0);
    activation.dualWrite=true;
    const beforeReplay=bank.createInstruction.mock.calls.length,noticeCount=notices.sendUserNotice.mock.calls.length;
    const replay=await destinations.addDestination({user:{id:A},input:input('Different display request')});
    expect(replay.id).toBe(oldId);expect(replay.bank_name).toBe('Fixture bank');
    expect(bank.createInstruction).toHaveBeenCalledTimes(beforeReplay);expect(notices.sendUserNotice).toHaveBeenCalledTimes(noticeCount);
    expect((await pg.query('SELECT count(*)::int n FROM credit_payout_bank_name_private')).rows[0].n).toBe(0);
    delete process.env.OXSTEED_DEK_KEYRING;
    const replayWithoutStageKey=await destinations.addDestination({user:{id:A},input:input('Still replay')});
    expect(replayWithoutStageKey.id).toBe(oldId);
    await expect(destinations.addDestination({user:{id:A},input:input('Key unavailable fixture','SYNTHETIC999')})).rejects.toThrow('Payout bank display encryption unavailable');
    expect(bank.createInstruction).toHaveBeenCalledTimes(beforeReplay);expect(notices.sendUserNotice).toHaveBeenCalledTimes(noticeCount);
    process.env.OXSTEED_DEK_KEYRING=env.OXSTEED_DEK_KEYRING;
    const rawBefore=(await pg.query('SELECT id::text,bank_code,encrypted_details,account_fingerprint,holder_name,account_last4,status,created_at::text,updated_at::text FROM credit_payout_destinations ORDER BY id')).rows;
    seen=[];expect(await stage.testOnly.verify(client,{env})).toMatchObject({complete:true,ready:false,missing:1});
    expect((await stage.testOnly.repair(client,{env})).changed).toBe(1);
    expect((await stage.testOnly.verify(client,{env})).ready).toBe(true);
    expect(seen.filter(s=>s.includes('FROM public.credit_payout_destinations')).every(s=>!s.match(/d\.(encrypted_details|bank_code|account_last4|holder_name|account_fingerprint)\b/))).toBe(true);
    expect((await pg.query('SELECT id::text,bank_code,encrypted_details,account_fingerprint,holder_name,account_last4,status,created_at::text,updated_at::text FROM credit_payout_destinations ORDER BY id')).rows).toEqual(rawBefore);
    // Staged add uses only exact normalized display value; existing route
    // instructions/notice remain unchanged and no bank_code in DTO.
    const added=await destinations.addDestination({user:{id:A},input:input('  É Fixture  ','SYNTHETIC002')});
    expect(added.bank_name).toBe('É Fixture');expect(added).not.toHaveProperty('bank_code');expect(added).not.toHaveProperty('bank_name_encrypted');
    expect(notices.sendUserNotice).toHaveBeenLastCalledWith(expect.objectContaining({params:expect.objectContaining({bank:'É Fixture'})}));
    const get=async(id)=>(await pg.query('SELECT d.id::text id,d.user_id::text user_id,d.bank_name,p.destination_id::text sidecar_id,p.bank_name_encrypted FROM credit_payout_destinations d LEFT JOIN credit_payout_bank_name_private p ON p.destination_id=d.id WHERE d.id=$1',[id])).rows[0];
    expect(stage.testOnly.authenticate(await get(added.id),stage.prepareKeys(env)).value).toBe('É Fixture');
    const beforeFailure=bank.createInstruction.mock.calls.length,beforeNotice=notices.sendUserNotice.mock.calls.length;
    failStage=true;await expect(destinations.addDestination({user:{id:A},input:input('Rollback fixture','SYNTHETIC003')})).rejects.toThrow('Payout bank display encryption unavailable');failStage=false;
    expect(bank.createInstruction).toHaveBeenCalledTimes(beforeFailure);expect(notices.sendUserNotice).toHaveBeenCalledTimes(beforeNotice);
    expect((await pg.query('SELECT count(*)::int n FROM credit_payout_destinations')).rows[0].n).toBe(2);
    // Historical disabled rows with exact bigint, whitespace/empty and
    // unrelated synthetic routing/canonical fields. No provider call.
    for(const [id,name] of [[ADJACENT,'  exact history  '],[EXACT,'']]){
      await pg.query(`INSERT INTO credit_payout_destinations(id,user_id,country_code,currency_code,holder_name,bank_name,bank_code,account_last4,account_fingerprint,encrypted_details,verification_method,status)
        SELECT $1,user_id,country_code,currency_code,holder_name,$2,bank_code,account_last4,account_fingerprint,encrypted_details,verification_method,'disabled'
        FROM credit_payout_destinations WHERE id=$3`,[id,name,oldId]);
    }
    expect((await stage.testOnly.repair(client,{env})).changed).toBe(2);
    expect((await stage.testOnly.verify(client,{env,maxRows:3}))).toMatchObject({complete:false,ready:false,checked:3});
    expect(stage.testOnly.authenticate(await get(ADJACENT),stage.prepareKeys(env)).value).toBe('  exact history  ');
    expect(stage.testOnly.authenticate(await get(EXACT),stage.prepareKeys(env)).value).toBe('');
    const keys=stage.prepareKeys(env),retiredRing={...keys.ring,activeByPurpose:new Map(keys.ring.activeByPurpose)};
    retiredRing.activeByPurpose.set('payout',keys.ring.keys.get('payout-bootstrap-1'));
    const retired=keyring._internals.encryptWithKeyring(retiredRing,'credit-payout-display-name:v1:'+JSON.stringify('Fixture bank'),
      {purpose:'payout',table:'credit_payout_bank_name_private',column:'bank_name_encrypted',rowId:JSON.stringify([oldId,A])});
    await pg.query('UPDATE credit_payout_bank_name_private SET bank_name_encrypted=$1 WHERE destination_id=$2',[retired,oldId]);
    expect((await stage.testOnly.verify(client,{env})).authenticatedRetired).toBe(1);
    expect((await stage.testOnly.repair(client,{env,mode:'rotate'})).changed).toBe(1);
    await pg.query('UPDATE credit_payout_bank_name_private SET bank_name_encrypted=$1 WHERE destination_id=$2',[(await get(ADJACENT)).bank_name_encrypted,EXACT]);
    expect((await stage.testOnly.verify(client,{env})).invalid).toBe(1);
    expect((await stage.testOnly.repair(client,{env})).changed).toBe(0);
    // Legacy list and routing unaffected even if derived shadow unavailable.
    const list=await destinations.listDestinations({id:A});expect(list.map(x=>x.bank_name).sort()).toEqual(['Fixture bank','É Fixture'].sort());
    await pg.query("UPDATE credit_payout_destinations SET bank_name='fixture changed' WHERE id=$1",[EXACT]);
    expect((await stage.testOnly.verify(client,{env})).missing).toBe(1);
    let raced=false;
    const race={query:async(sql,args)=>{
      if(!raced&&sql.startsWith('INSERT INTO public.credit_payout_bank_name_private')){
        raced=true;await pg.query("UPDATE credit_payout_destinations SET bank_name='fixture raced' WHERE id=$1",[EXACT]);
      }
      return client.query(sql,args);
    }};
    expect(await stage.testOnly.repair(race,{env})).toMatchObject({changed:0,skipped:1});expect(raced).toBe(true);
    expect((await stage.testOnly.repair(client,{env})).changed).toBe(1);
    expect((await stage.testOnly.verify(client,{env})).ready).toBe(true);
    let readOnly=false;
    const probe={query:async(sql,args)=>{
      const r=await pg.query(sql,args);if(sql.startsWith('BEGIN')){try{await pg.query('DELETE FROM credit_payout_bank_name_private');}catch(err){readOnly=/read-only/i.test(err.message);}await pg.query('ROLLBACK');throw Error('fixture probe');}return r;
    }};
    await expect(stage.testOnly.verify(probe,{env})).rejects.toThrow();expect(readOnly).toBe(true);
    await pg.exec('ALTER TABLE credit_payout_destinations DISABLE TRIGGER trg_credit_payout_bank_name_private_invalidate');
    await expect(stage.testOnly.verify(client,{env})).rejects.toThrow();
    await pg.exec('ALTER TABLE credit_payout_destinations ENABLE TRIGGER trg_credit_payout_bank_name_private_invalidate');
    await pg.query('DELETE FROM credit_payout_destinations WHERE id=$1',[EXACT]);
    expect((await pg.query('SELECT count(*)::int n FROM credit_payout_bank_name_private WHERE destination_id=$1',[EXACT])).rows[0].n).toBe(0);
  }finally{
    activation.dualWrite=false;
    for(const[k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
    await pg.close();
  }
},60000);
