'use strict';
const fs=require('node:fs'),path=require('node:path');
const {mockQuery,resetMocks}=require('./setup');
jest.unmock('../utils/transaction');
jest.mock('../security/creditCardShippingAddressActivation',()=>({dualWrite:false,ownerMaintenance:false}));
jest.mock('../controllers/restaurantAppFlowController',()=>({requireDeviceCredential:jest.fn(),assertDeviceApp:jest.fn()}));
jest.mock('../controllers/oxsteedCreditController',()=>({requireAdminStepup:jest.fn(async req=>{
  if(!req.testStepup)throw Error('synthetic step-up refused');
})}));
jest.mock('../services/oxsteedCreditService',()=>{
  const actual=jest.requireActual('../services/oxsteedCreditService');
  return {...actual,assertCreditRailEnabled:jest.fn(async()=>{}),ensureAccount:jest.fn(async(client,{customerId,currencyCode})=>{
    const {rows}=await client.query('SELECT * FROM oxsteed_credit_accounts WHERE customer_id=$1 AND currency_code=$2',[customerId,currencyCode]);
    if(!rows.length)throw Error('synthetic account missing');
    return rows[0];
  })};
});
const stage=require('../security/creditCardShippingAddressEncryption');
const activation=require('../security/creditCardShippingAddressActivation');
const ctrl=require('../controllers/oxsteedCreditCardController');
const service=require('../services/oxsteedCreditCardService');
const {requireAdminStepup}=require('../controllers/oxsteedCreditController');
const keyring=require('../utils/encryptionKeyring');
const owner='11111111-1111-4111-8111-111111111111',admin='22222222-2222-4222-8222-222222222222';
const id='33333333-3333-4333-8333-333333333333',other='44444444-4444-4444-8444-444444444444';
const kek='71'.repeat(32),legacy='72'.repeat(32);
const fixture=keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy});
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_DEK_KEYRING:JSON.stringify(fixture)};
const load=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const PGLITE_MODULE=process.env.CREDIT_CARD_ADDRESS_PGLITE_MODULE;
beforeEach(()=>{resetMocks();activation.dualWrite=false;activation.ownerMaintenance=false;});
test('source gates hard-off, no key or DB queries; format never exposes legacy or shadow',async()=>{
  expect(jest.requireActual('../security/creditCardShippingAddressActivation')).toEqual({dualWrite:false,ownerMaintenance:false});
  expect(stage.prepareWriter()).toBeNull();
  const client={query:jest.fn()};
  await stage.persistAfterInsert(client,id,owner,null);
  expect(client.query).not.toHaveBeenCalled();
  const pool={connect:jest.fn()};
  await expect(stage.runOwnerMaintenance({pool})).rejects.toThrow();expect(pool.connect).not.toHaveBeenCalled();
  const output=service.formatCard({id,customer_id:owner,account_id:1,shipping_address:{line1:'synthetic street'},shipping_address_encrypted:'synthetic cipher'});
  expect(output).not.toHaveProperty('shipping_address');expect(output).not.toHaveProperty('shippingAddress');expect(JSON.stringify(output)).not.toContain('synthetic');
});
test.each(['null','{}','[]','42','{"arbitrary": 900719925474099312345, "nested": {"a": [null, "  🧪 "]}}'])('opaque PostgreSQL JSONB text round-trips exactly %s',raw=>{
  const keys=stage.testOnly.prepareKeys(env),row={id,customer_id:owner,raw,sqlNull:false,shadow_id:null};
  const cipher=stage.testOnly.encode(row,keys);
  expect(stage.testOnly.read(row,cipher,keys)).toEqual({raw,current:true});
  expect(()=>stage.testOnly.read({...row,id:other},cipher,keys)).toThrow();
  expect(()=>stage.testOnly.read({...row,customer_id:admin},cipher,keys)).toThrow();
  expect(stage.testOnly.inspect({...row,shadow_id:id,shipping_address_encrypted:cipher},keys)).toBe('authenticatedCurrent');
});
test('oversized, missing and NULL vs JSON null proof does not conflate',()=>{
  const keys=stage.testOnly.prepareKeys(env),row={id,customer_id:owner,raw:null,sqlNull:true,shadow_id:null};
  expect(stage.testOnly.inspect(row,keys)).toBe('sqlNullWithoutShadow');
  expect(stage.testOnly.inspect({...row,raw:'null',sqlNull:false},keys)).toBe('missing');
  expect(stage.testOnly.inspect({...row,oversized:true},keys)).toBe('oversized');
  expect(stage.testOnly.inspect({...row,shadow_id:id},keys)).toBe('invalid');
  expect(()=>stage.testOnly.prepareKeys({OXSTEED_KEK:kek})).toThrow();
});
test('one shared canonical address writer; no product address UPDATE route',()=>{
  const dir=path.join(__dirname,'..'),writers=[],updates=[];
  const roots=['controllers','services','jobs','routes','growth','models','workers'];
  function walk(folder){
    if(!fs.existsSync(folder))return;
    for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
      const file=path.join(folder,entry.name);
      if(entry.isDirectory())walk(file);
      else if(/\.(js|ts|cjs|mjs)$/.test(entry.name)){
        const text=fs.readFileSync(file,'utf8');
        if(/INSERT\s+INTO\s+(?:public\.)?oxsteed_credit_cards\s*\([^)]*\bshipping_address\b/i.test(text))writers.push(path.relative(dir,file));
        if(/UPDATE\s+(?:public\.)?oxsteed_credit_cards\s+SET[^;`]*\bshipping_address\s*=/i.test(text))updates.push(path.relative(dir,file));
      }
    }
  }
  roots.forEach(r=>walk(path.join(dir,r)));
  expect(writers).toEqual(['services/oxsteedCreditCardService.js']);expect(updates).toEqual([]);
  const source=fs.readFileSync(path.join(dir,writers[0]),'utf8');
  expect(source).toMatch(/cardAddressShadow\.prepareWriter\(\)/);
  expect(source).toMatch(/await cardAddressShadow\.persistAfterInsert\(client,/);
});
(PGLITE_MODULE?test:test.skip)('canonical card DDL, actual customer/admin controller shared INSERT, backing proof, replay, rollback and invalidation',async()=>{
  const {PGlite}=require(PGLITE_MODULE),pg=new PGlite();
  const saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  let inject=false;
  const query=async(sql,args)=>{
    if(inject&&sql.includes('INSERT INTO public.credit_card_shipping_address_private'))throw Error('synthetic shadow write failure');
    const r=await pg.query(sql,args);return {...r,rowCount:r.affectedRows??r.rows.length};
  };
  mockQuery.mockImplementation(query);
  const request=(actor,body,key,stepup)=>({user:{id:actor},body,testStepup:stepup,get:k=>k==='Idempotency-Key'?key:null});
  async function call(handler,req){
    let result,error,status;
    const res={status(value){status=value;return this;},json(value){result=value;return this;}};
    await handler(req,res,e=>{error=e;});return {result,error,status};
  }
  try{
    await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY,role text,is_active boolean,deleted_at timestamptz);
      CREATE TABLE oxsteed_credit_accounts(id bigint PRIMARY KEY,customer_id uuid,currency_code text,account_type text,balance_cents bigint,status text);
      CREATE TABLE oxsteed_credit_partners(id bigint PRIMARY KEY);
      INSERT INTO users VALUES ('${owner}','customer',true,NULL),('${admin}','super_admin',true,NULL);
      INSERT INTO oxsteed_credit_accounts VALUES (501,'${owner}','USD','customer_wallet',500,'active');`);
    const core=load('530_oxsteed_credit_cards.sql').match(/CREATE TABLE IF NOT EXISTS oxsteed_credit_cards \([\s\S]*?\n\);/)[0];
    await pg.exec(core);
    const audit=load('421_oxsteed_credit_foundation.sql').match(/CREATE TABLE IF NOT EXISTS oxsteed_credit_audit_events \([\s\S]*?\n\);/)[0];
    await pg.exec(audit);
    await pg.exec(load('20261227055000_credit_card_shipping_address_encryption.sql'));
    for(const [k,v] of Object.entries(env))process.env[k]=v;
    activation.dualWrite=true;
    const shippingAddress={line1:'synthetic only',unknown:{nested:[null,'  🧪 ',42]},postalCode:'00001'};
    const payload={currencyCode:'USD',shippingAddress};
    const customer=await call(ctrl.requestMyPhysicalCard,request(owner,payload,'fixture-customer'));
    expect(customer.error).toBeUndefined();expect(customer.status).toBe(201);expect(JSON.stringify(customer.result)).not.toContain('synthetic only');
    const replay=await call(ctrl.requestMyPhysicalCard,request(owner,{...payload,shippingAddress:{line1:'changed but replayed'}},'fixture-customer'));
    expect(replay.status).toBe(200);expect(replay.result.card.id).toBe(customer.result.card.id);
    const denied=await call(ctrl.adminIssuePhysicalCard,request(admin,{...payload,customerId:owner},'fixture-denied',false));
    expect(denied.error).toBeDefined();
    const approved=await call(ctrl.adminIssuePhysicalCard,request(admin,{...payload,customerId:owner},'fixture-admin',true));
    expect(approved.error).toBeUndefined();expect(approved.status).toBe(201);
    expect(requireAdminStepup).toHaveBeenCalledWith(expect.objectContaining({testStepup:true}),'credit_card_issue');
    inject=true;
    const failed=await call(ctrl.requestMyPhysicalCard,request(owner,payload,'fixture-fail'));
    expect(failed.error.message).toBe('Credit card shipping address shadow unavailable');
    inject=false;
    expect((await pg.query("SELECT count(*)::int AS n FROM oxsteed_credit_cards")).rows[0].n).toBe(2);
    expect((await pg.query("SELECT count(*)::int AS n FROM oxsteed_credit_audit_events")).rows[0].n).toBe(2);
    const proof=await stage.testOnly.verify({query},{env,batchSize:1});
    expect(proof).toMatchObject({checked:2,authenticatedCurrent:2,complete:true,shadowProofReady:true,activationReady:false});
    await pg.query(`INSERT INTO oxsteed_credit_cards(customer_id,account_id,card_type,shipping_address) VALUES ($1,501,'physical',$2::jsonb),($1,501,'virtual',NULL)`,[owner,'{"arbitrary": 900719925474099312345, "x": null}']);
    expect((await stage.testOnly.verify({query},{env})).missing).toBe(1);
    expect(await stage.testOnly.repairBatch({query},{env})).toMatchObject({checked:1,changed:1});
    expect(await stage.testOnly.verify({query},{env})).toMatchObject({checked:4,authenticatedCurrent:3,sqlNullWithoutShadow:1,shadowProofReady:true,activationReady:false});
    const rotated=fixture.map(k=>k.purpose==='address'&&k.status==='active'?{...k,status:'retired'}:k);
    const keyId='address-2026b';
    rotated.push({purpose:'address',keyId,status:'active',wrapped:keyring.wrapDek(Buffer.from(kek,'hex'),keyId,'address',Buffer.alloc(32,0x73))});
    const rotationEnv={...env,OXSTEED_DEK_KEYRING:JSON.stringify(rotated)};
    expect(await stage.testOnly.verify({query},{env:rotationEnv})).toMatchObject({authenticatedRetired:3,shadowProofReady:false,activationReady:false});
    expect(await stage.testOnly.repairBatch({query},{env:rotationEnv,mode:'rotate'})).toMatchObject({checked:3,changed:3});
    expect(await stage.testOnly.verify({query},{env:rotationEnv})).toMatchObject({authenticatedCurrent:3,shadowProofReady:true,activationReady:false});
    await pg.query('UPDATE oxsteed_credit_cards SET shipping_address=$2::jsonb WHERE id=$1',[customer.result.card.id,'null']);
    expect((await stage.testOnly.verify({query},{env:rotationEnv})).missing).toBe(1);
    expect(await stage.testOnly.repairBatch({query},{env:rotationEnv})).toMatchObject({checked:1,changed:1});
    await pg.query('DELETE FROM oxsteed_credit_cards WHERE id=$1',[approved.result.card.id]);
    expect(await stage.testOnly.verify({query},{env:rotationEnv})).toMatchObject({checked:3,orphan:0,shadowProofReady:true,activationReady:false});
  }finally{
    activation.dualWrite=false;
    for(const [k,v] of Object.entries(saved))v===undefined?delete process.env[k]:process.env[k]=v;
    await pg.close();
  }
},30000);
