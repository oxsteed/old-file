'use strict';
const fs=require('fs'),path=require('path');
const {Pool}=require('pg');
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../security/legacyPayoutDisplayActivation',()=>({dualWrite:false,ownerMaintenance:false}));
jest.mock('../services/auditService',()=>({logUserAction:jest.fn().mockResolvedValue(undefined)}));
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue(undefined)}));
const activation=require('../security/legacyPayoutDisplayActivation');
const stage=require('../security/legacyPayoutDisplayEncryption');
const Payout=require('../controllers/PayoutController');
const {logUserAction}=require('../services/auditService');
const {sendNotification}=require('../services/notificationService');
const keyring=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'a1'.repeat(32),ENCRYPTION_KEY:'a2'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(keyring.generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY}));
const A='00000000-0000-4000-8000-000000000111',B='00000000-0000-4000-8000-000000000222';
const R='00000000-0000-4000-8000-000000000333',R2='00000000-0000-4000-8000-000000000444';
const mod=process.env.LEGACY_PAYOUT_DISPLAY_PGLITE_MODULE;
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const res=()=>({status:jest.fn().mockReturnThis(),json:jest.fn()});
const req=(body={},owner=A,method_id)=>({user:{id:owner},body,params:{method_id},query:{},ip:'127.0.0.1'});
const body=(name='Fixture Bank',suffix='a?4 ')=>({method_type:'bank_account',bank_name:name,routing_number_last_four:suffix,account_holder_name:'Synthetic Holder',account_last_four:'0000'});
test('literal stage OFF, owner maintenance refuses before connection',async()=>{
  expect(jest.requireActual('../security/legacyPayoutDisplayActivation')).toEqual({dualWrite:false,ownerMaintenance:false});
  expect(Object.isFrozen(jest.requireActual('../security/legacyPayoutDisplayActivation'))).toBe(true);
  const pool={connect:jest.fn()};await expect(stage.runOwnerMaintenance({pool})).rejects.toThrow();expect(pool.connect).not.toHaveBeenCalled();
});
test.each([{OXSTEED_KEK:env.OXSTEED_KEK},{...env,OXSTEED_KEK:undefined},{...env,OXSTEED_DEK_KEYRING:'{}'},{...env,ENCRYPTION_KEY:'invalid'}])('explicit dedicated wrapped payout key required',bad=>expect(()=>stage.prepareKeys(bad)).toThrow());
test('exact typed nullable fields, owner+row+field binding, no account/routing reconstruction',()=>{
  const keys=stage.prepareKeys(env),row={id:R,helper_id:A,bank_name:'  é fixture  ',routing_number_last_four:null};
  const cipher=stage.testOnly.encode(row,keys),full={...row,sidecar_id:R,...cipher};
  expect(stage.testOnly.authenticate(full,'bank_name',keys)).toEqual({value:row.bank_name,current:true});
  expect(stage.testOnly.authenticate(full,'routing_number_last_four',keys).value).toBeNull();
  expect(stage.testOnly.inspect(full,keys)).toBe('authenticatedCurrent');
  expect(stage.testOnly.inspect({...full,id:R2,sidecar_id:R2},keys)).toBe('invalid');
  expect(stage.testOnly.inspect({...full,helper_id:B},keys)).toBe('invalid');
  expect(stage.testOnly.inspect({...full,bank_name:'different'},keys)).toBe('mismatch');
  expect(stage.testOnly.inspect({...full,routing_number_last_four_encrypted:cipher.bank_name_encrypted},keys)).toBe('invalid');
  const empty={...row,bank_name:null,routing_number_last_four:''};
  expect(stage.testOnly.authenticate({...empty,...stage.testOnly.encode(empty,keys)},'routing_number_last_four',keys).value).toBe('');
  expect(()=>stage.testOnly.encode({...row,routing_number_last_four:'12345'},keys)).toThrow();
});
test('legacy debt retained and exact owner/step-up routes unchanged, only new two ciphertexts and FK',()=>{
  const d=require('../security/dataClassificationRegistry.json').tables;
  for(const field of ['bank_name','routing_number_last_four']){
    expect(d['public.payout_methods'][field][1]).toBe('plaintext-debt');expect(d['public.payout_method_display_private'][field+'_encrypted'][1]).toBe('encrypted');
  }
  expect(Object.keys(d['public.payout_method_display_private']).sort()).toEqual(['bank_name_encrypted','method_id','routing_number_last_four_encrypted']);
  const routes=read('routes/payoutRoutes.js');
  expect(routes).toContain("router.get('/payout-methods', requireAuth, PayoutController.getPayoutMethods);");
  expect(routes).toContain("requireHelperCapability, requireUserTotpStepUp, requireOnboardingStep('active'), PayoutController.createPayoutMethod");
  expect(require('../security/encryptedColumns').ENCRYPTED_COLUMNS.some(x=>x.table==='public.payout_method_display_private')).toBe(false);
});
(mod?test:test.skip)('actual PG owner create/repeated create semantics, atomic primary rollback, exact legacy display and read-only CAS',async()=>{
  const {PGlite}=require(mod),pg=new PGlite(),saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  try{
    resetMocks();jest.clearAllMocks();
    await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY)');
    const canonical=read('migrations/137_payout_methods.sql');
    await pg.exec(canonical.match(/CREATE TABLE IF NOT EXISTS payout_methods\s*\([\s\S]*?;/)[0]);
    await pg.exec(canonical.match(/CREATE UNIQUE INDEX IF NOT EXISTS unique_primary_method_per_helper[\s\S]*?;/)[0]);
    const ddl=read('migrations/20261227050600_legacy_payout_display_encryption.sql');await pg.exec(ddl);await pg.exec(ddl);
    await pg.query('INSERT INTO users VALUES($1),($2)',[A,B]);
    let failStage=false,seen=[];
    mockQuery.mockImplementation(async(sql,args=[])=>{
      seen.push(sql);if(failStage&&sql.startsWith('INSERT INTO public.payout_method_display_private'))throw Error('synthetic sidecar failure');
      const r=await pg.query(sql,args.map(v=>v===undefined?null:v));return {...r,rowCount:r.affectedRows??r.rows.length};
    });
    const client={query:mockQuery,release:jest.fn()};Pool.mockConnect.mockResolvedValue(client);
    const create=async(b,owner=A)=>{const r=res();await Payout.createPayoutMethod(req(b,owner),r);return r;};
    const old=await create(body('  legacy bank  ','a?4 '));
    expect(old.status).toHaveBeenCalledWith(201);
    const oldRow=old.json.mock.calls[0][0].payout_method,oldId=oldRow.id;
    expect(oldRow).toMatchObject({helper_id:A,bank_name:'  legacy bank  ',routing_number_last_four:'a?4 ',is_primary:true,status:'pending'});
    expect((await pg.query('SELECT count(*)::int n FROM payout_method_display_private')).rows[0].n).toBe(0);
    // Existing repeats are independent creations, not idempotent API replays.
    const oldRepeat=await create(body('',''));
    expect(oldRepeat.status).toHaveBeenCalledWith(201);
    const repeatRow=oldRepeat.json.mock.calls[0][0].payout_method;
    expect(repeatRow.id).not.toBe(oldId);expect(repeatRow).toMatchObject({bank_name:null,routing_number_last_four:null,is_primary:true});
    const before=(await pg.query('SELECT id::text,helper_id,bank_name,routing_number_last_four,account_holder_name,account_last_four,method_type,status,is_primary,created_at::text,updated_at::text FROM payout_methods ORDER BY id')).rows;
    seen=[];expect((await stage.testOnly.verify(client,{env}))).toMatchObject({complete:true,ready:false,missing:2});
    expect((await stage.testOnly.repair(client,{env})).changed).toBe(2);
    expect((await stage.testOnly.verify(client,{env})).ready).toBe(true);
    expect(seen.filter(s=>s.includes('FROM public.payout_methods')).every(s=>!s.match(/d\.(account_holder_name|account_last_four|paypal_email|stripe_account_id)\b/))).toBe(true);
    expect((await pg.query('SELECT id::text,helper_id,bank_name,routing_number_last_four,account_holder_name,account_last_four,method_type,status,is_primary,created_at::text,updated_at::text FROM payout_methods ORDER BY id')).rows).toEqual(before);
    Object.assign(process.env,env);activation.dualWrite=true;
    const staged=await create(body('  Exact é  ','!x? '));
    expect(staged.status).toHaveBeenCalledWith(201);
    const stagedRow=staged.json.mock.calls[0][0].payout_method,stagedId=stagedRow.id;
    expect(stagedRow).toMatchObject({bank_name:'  Exact é  ',routing_number_last_four:'!x? ',is_primary:true,status:'pending'});
    expect(stagedRow).not.toHaveProperty('bank_name_encrypted');
    const get=async(id)=>(await pg.query(`SELECT d.id::text id,d.helper_id::text helper_id,d.bank_name,d.routing_number_last_four,p.method_id::text sidecar_id,p.bank_name_encrypted,p.routing_number_last_four_encrypted
      FROM payout_methods d LEFT JOIN payout_method_display_private p ON p.method_id=d.id WHERE d.id=$1`,[id])).rows[0];
    const keys=stage.prepareKeys(env);
    expect(stage.testOnly.authenticate(await get(stagedId),'bank_name',keys).value).toBe('  Exact é  ');
    expect(stage.testOnly.authenticate(await get(stagedId),'routing_number_last_four',keys).value).toBe('!x? ');
    const primarySnapshot=(await pg.query('SELECT id,is_primary,status FROM payout_methods ORDER BY id')).rows;
    const noticesBefore=sendNotification.mock.calls.length,auditBefore=logUserAction.mock.calls.length;
    failStage=true;const failed=await create(body('Rollback fixture','9999'));failStage=false;
    expect(failed.status).toHaveBeenCalledWith(500);
    expect((await pg.query('SELECT id,is_primary,status FROM payout_methods ORDER BY id')).rows).toEqual(primarySnapshot);
    expect(sendNotification).toHaveBeenCalledTimes(noticesBefore);expect(logUserAction).toHaveBeenCalledTimes(auditBefore);
    delete process.env.OXSTEED_DEK_KEYRING;
    const keyFailure=await create(body('Key missing fixture','9999'));expect(keyFailure.status).toHaveBeenCalledWith(500);
    expect((await pg.query('SELECT id,is_primary,status FROM payout_methods ORDER BY id')).rows).toEqual(primarySnapshot);
    process.env.OXSTEED_DEK_KEYRING=env.OXSTEED_DEK_KEYRING;
    // Working primary behavior unchanged; no change to status or primary.
    await pg.query("UPDATE payout_methods SET status='verified' WHERE id=$1",[stagedId]);
    const another=await create(body('Next fixture','0001'));expect(another.json.mock.calls[0][0].payout_method.is_primary).toBe(false);
    expect((await pg.query('SELECT is_primary FROM payout_methods WHERE id=$1',[stagedId])).rows[0].is_primary).toBe(true);
    const foreignCreate=await create(body('Foreign label','9999'),B);const foreignId=foreignCreate.json.mock.calls[0][0].payout_method.id;
    const list=res();await Payout.getPayoutMethods(req(),list);
    expect(list.json.mock.calls[0][0].payout_methods.map(x=>x.id)).not.toContain(foreignId);
    const foreignDelete=res();await Payout.deletePayoutMethod(req({},A,foreignId),foreignDelete);expect(foreignDelete.status).toHaveBeenCalledWith(404);
    // Historical explicit empty/mixed NULL are valid exact stored text.
    await pg.query("INSERT INTO payout_methods(id,helper_id,method_type,bank_name,routing_number_last_four,status) VALUES($1,$2,'bank_account','',NULL,'inactive'),($3,$2,'bank_account',NULL,'','inactive')",[R,A,R2]);
    expect((await stage.testOnly.repair(client,{env})).changed).toBe(2);
    expect(stage.testOnly.authenticate(await get(R),'bank_name',keys).value).toBe('');
    expect(stage.testOnly.authenticate(await get(R2),'routing_number_last_four',keys).value).toBe('');
    expect((await stage.testOnly.verify(client,{env,maxRows:3}))).toMatchObject({complete:false,ready:false,checked:3});
    const retiredRing={...keys.ring,activeByPurpose:new Map(keys.ring.activeByPurpose)};
    retiredRing.activeByPurpose.set('payout',keys.ring.keys.get('payout-bootstrap-1'));
    const retired=keyring._internals.encryptWithKeyring(retiredRing,'legacy-payout-display:v1:'+JSON.stringify(''),
      {purpose:'payout',table:'payout_method_display_private',column:'bank_name_encrypted',rowId:JSON.stringify([R,A])});
    await pg.query('UPDATE payout_method_display_private SET bank_name_encrypted=$1 WHERE method_id=$2',[retired,R]);
    expect((await stage.testOnly.verify(client,{env})).authenticatedRetired).toBe(1);
    expect((await stage.testOnly.repair(client,{env,mode:'rotate'})).changed).toBe(1);
    await pg.query('UPDATE payout_method_display_private SET bank_name_encrypted=$1 WHERE method_id=$2',[(await get(foreignId)).bank_name_encrypted,R]);
    expect((await stage.testOnly.verify(client,{env})).invalid).toBe(1);
    expect((await stage.testOnly.repair(client,{env})).changed).toBe(0);
    // Legacy owner display stays readable and unaffected until separate read migration.
    const corruptList=res();await Payout.getPayoutMethods(req(),corruptList);expect(corruptList.json.mock.calls[0][0].payout_methods.find(x=>x.id===R).bank_name).toBe('');
    await pg.query("UPDATE payout_methods SET bank_name='fixture changed' WHERE id=$1",[R]);
    expect((await stage.testOnly.verify(client,{env})).missing).toBe(1);
    let raced=false;
    const race={query:async(sql,args)=>{
      if(!raced&&sql.startsWith('INSERT INTO public.payout_method_display_private')){
        raced=true;await pg.query("UPDATE payout_methods SET routing_number_last_four='r?c ' WHERE id=$1",[R]);
      }
      return client.query(sql,args);
    }};
    expect(await stage.testOnly.repair(race,{env})).toMatchObject({changed:0,skipped:1});expect(raced).toBe(true);
    expect((await stage.testOnly.repair(client,{env})).changed).toBe(1);
    expect((await stage.testOnly.verify(client,{env})).ready).toBe(true);
    let readOnly=false;
    const probe={query:async(sql,args)=>{
      const r=await pg.query(sql,args);if(sql.startsWith('BEGIN')){try{await pg.query('DELETE FROM payout_method_display_private');}catch(err){readOnly=/read-only/i.test(err.message);}await pg.query('ROLLBACK');throw Error('fixture probe');}return r;
    }};
    await expect(stage.testOnly.verify(probe,{env})).rejects.toThrow();expect(readOnly).toBe(true);
    await pg.exec('ALTER TABLE payout_methods DISABLE TRIGGER trg_payout_method_display_private_invalidate');
    await expect(stage.testOnly.verify(client,{env})).rejects.toThrow();
    await pg.exec('ALTER TABLE payout_methods ENABLE TRIGGER trg_payout_method_display_private_invalidate');
    const ownDelete=res();await Payout.deletePayoutMethod(req({},A,R),ownDelete);expect(ownDelete.json).toHaveBeenCalledWith({success:true});
    expect((await pg.query('SELECT count(*)::int n FROM payout_method_display_private WHERE method_id=$1',[R])).rows[0].n).toBe(0);
  }finally{
    activation.dualWrite=false;
    for(const[k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
    await pg.close();
  }
},60000);
