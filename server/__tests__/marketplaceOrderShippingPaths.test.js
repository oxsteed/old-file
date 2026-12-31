'use strict';
const fs=require('node:fs'),path=require('node:path');
const {mockQuery}=require('./setup');
jest.mock('../security/marketplaceOrderShippingActivation',()=>({dualWrite:false,ownerMaintenance:false}));
const activation=require('../security/marketplaceOrderShippingActivation');
const stage=require('../security/marketplaceOrderShippingPaths');
const manual=require('../services/marketplaceManualOrder');
const orders=require('../controllers/ordersController');
const keyring=require('../utils/encryptionKeyring');
const {parseFulfillment}=require('../services/checkoutFulfillment');
const owner='00000000-0000-4000-8000-000000000111',other='00000000-0000-4000-8000-000000000222';
const cart='00000000-0000-4000-8000-000000000333',product='00000000-0000-4000-8000-000000000444';
const kek='71'.repeat(32),legacy='72'.repeat(32);
const fixture=keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy});
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_DEK_KEYRING:JSON.stringify(fixture)};
const migration='20261227053400_marketplace_order_shipping_paths.sql';
const load=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const PGLITE_MODULE=process.env.MARKETPLACE_SHIPPING_PGLITE_MODULE;
const synthetic={street:'  Synthetic street 🧪 ',unit:null,city:'Fixture City',state:'OH',zip:'45501',country:'US'};
const base={id:'9007199254740993',customer_id:owner,root:'object',street_json:JSON.stringify(synthetic.street),unit_json:'null',shadow_id:null,unknownKeys:false,oversized:false};
test('literal source-only gates are off; no query, key load or generic rotation claim',async()=>{
  const actual=jest.requireActual('../security/marketplaceOrderShippingActivation');
  expect(actual).toEqual({dualWrite:false,ownerMaintenance:false});expect(Object.isFrozen(actual)).toBe(true);
  expect(stage.prepareWriter()).toBeNull();
  const client={query:jest.fn()};await stage.insertAfterOrder(client,'1',owner,null);expect(client.query).not.toHaveBeenCalled();
  const pool={connect:jest.fn()};await expect(stage.runOwnerMaintenance({pool,mode:'verify'})).rejects.toThrow();expect(pool.connect).not.toHaveBeenCalled();
  const r=require('../security/dataClassificationRegistry.json');
  expect(r.tables['public.marketplace_orders'].shipping_address[1]).toBe('plaintext-debt');
  expect(r.tables['public.marketplace_order_shipping_private'].street_encrypted[1]).toBe('encrypted');
  expect(r.tables['public.marketplace_order_shipping_private'].unit_encrypted[1]).toBe('encrypted');
  expect(require('../security/encryptedColumns').ENCRYPTED_COLUMNS.some(c=>c.table==='public.marketplace_order_shipping_private')).toBe(false);
});
test.each([
  ['object',null,['object','absent']],
  ['object','null',['object','json-null',null]],
  ['object','""',['object','string','']],
  ['object','"  opaque 🧪 "', ['object','string','  opaque 🧪 ']],
  ['sql-null',null,['sql-null','absent']],
  ['null',null,['null','absent']],
])('typed path %s %s has exact shadow proof', (root,street_json,expected)=>{
  const keys=stage.testOnly.prepareKeys(env);
  const row={...base,root,street_json,unit_json:root==='object'?'null':null};
  const cipher=stage.testOnly.encode(row,'street',keys);
  expect(stage.testOnly.read(row,'street',cipher,keys)).toMatchObject({payload:expected,current:true});
  expect(()=>stage.testOnly.read(row,'unit',cipher,keys)).toThrow();
  expect(()=>stage.testOnly.read({...row,id:'9007199254740992'},'street',cipher,keys)).toThrow();
  expect(()=>stage.testOnly.read({...row,customer_id:other},'street',cipher,keys)).toThrow();
});
test('unsupported historical shapes and invalid keyring fail closed',()=>{
  const keys=stage.testOnly.prepareKeys(env);
  for(const changed of [{root:'array'},{unknownKeys:true},{oversized:true},{street_json:'42'},{street_json:'{}'},{customer_id:null},{id:undefined}]){
    expect(()=>stage.testOnly.encode({...base,...changed},'street',keys)).toThrow();
  }
  expect(()=>stage.testOnly.prepareKeys({OXSTEED_KEK:kek})).toThrow();
});
test('only the two address-capable INSERT writers and the exact address-free Hub pickup writer exist',()=>{
  const roots=['controllers','services','jobs','routes','growth','models','workers','security'];
  const dir=path.join(__dirname,'..'),writers=[];
  function walk(folder){if(!fs.existsSync(folder))return;for(const e of fs.readdirSync(folder,{withFileTypes:true})){
    const f=path.join(folder,e.name);if(e.isDirectory())walk(f);
    else if(/\.(js|ts|cjs|mjs)$/.test(e.name)&&/INSERT\s+INTO\s+(?:public\.)?marketplace_orders\b/i.test(fs.readFileSync(f,'utf8')))writers.push(path.relative(dir,f));
  }}
  roots.forEach(r=>walk(path.join(dir,r)));
  const addressWriters=['controllers/cartCheckoutController.js','services/marketplaceManualOrder.js'];
  const hubWriter='services/hubCommerceService.js';
  expect(writers.sort()).toEqual([...addressWriters,hubWriter].sort());
  for(const name of addressWriters){
    const source=fs.readFileSync(path.join(dir,name),'utf8');
    expect(source).toMatch(/marketplaceShippingPaths\.prepareWriter\(/);
    expect(source).toMatch(/await marketplaceShippingPaths\.insertAfterOrder\(client,/);
  }
  // Hub Station collection is not an alternate address writer: it has
  // no shipping or pickup credential field and cannot use legacy cart
  // checkout. Assert the exact column/value projection (including database-
  // linked Hub identity) so adding a future field needs explicit review.
  const hub=fs.readFileSync(path.join(dir,hubWriter),'utf8');
  const inserts=[...hub.matchAll(/INSERT\s+INTO\s+marketplace_orders\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)\s*RETURNING\s+id/gi)];
  expect(inserts).toHaveLength(1);
  expect(inserts[0][1].split(',').map(x=>x.trim())).toEqual([
    'customer_id','total_cents','subtotal_cents','tax_cents','shipping_cents','currency_code','status',
    'payment_method','fulfillment_method','tax_snapshot','hub_marketplace_order_id',
  ]);
  expect(inserts[0][2].replace(/\s/g,'')).toBe("$1,$2,$3,$4,0,'HTG','pending','hub_credit_hold','pickup',$5,$6");
  expect(hub).not.toMatch(/\b(?:shipping_address|shipping_address_encrypted|pickup_code)\b/i);
  expect(hub).toMatch(/async function requestOrder\([^)]*\)\s*\{\s*gate\(\);/);
  expect(hub).toMatch(/assertHubOperationsEnabled\(\);need\(process\.env\.OXSTEED_HUB_COMMERCE_ENABLED==='true'/);
  expect(hub).toMatch(/INSERT INTO hub_marketplace_orders\(id,custody_id,buyer_user_id,/);
  expect(hub).toMatch(/UPDATE hub_marketplace_orders SET canonical_marketplace_order_id=\$2 WHERE id=\$1/);
  const route=fs.readFileSync(path.join(dir,'routes/hubCommerce.js'),'utf8');
  expect(route).toMatch(/router\.use\(require\('..\/middleware\/auth'\)\.requireAuth,require\('..\/services\/hubOperationsGate'\)\.requireHubOperations,rejectImpersonated/);
  expect(route).toMatch(/router\.post\('\/orders',\.\.\.checkout,wrap\(req=>svc\.requestOrder/);
  const guard=fs.readFileSync(path.join(dir,'migrations/20261231193021_hub_marketplace_station_orders.sql'),'utf8');
  expect(guard).toMatch(/ADD COLUMN hub_marketplace_order_id uuid UNIQUE REFERENCES hub_marketplace_orders\(id\)/);
  expect(guard).toMatch(/IF EXISTS\(SELECT 1 FROM hub_marketplace_listings WHERE marketplace_product_id=NEW.product_id\)/);
  expect(guard).toMatch(/CREATE TRIGGER hub_marketplace_cart_guard BEFORE INSERT OR UPDATE ON shopping_cart_items/);
  expect(guard).toMatch(/CREATE TRIGGER hub_marketplace_order_guard BEFORE UPDATE ON marketplace_orders/);
});
(PGLITE_MODULE?test:test.skip)('canonical DDL, actual manual order and card INSERT, exact scope, source parity, rollback, known-path-only proof',async()=>{
  const {PGlite}=require(PGLITE_MODULE);const pg=new PGlite();
  const saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  let inject=false;
  const client={query:async(sql,args)=>{
    if(inject&&sql.startsWith('INSERT INTO public.marketplace_order_shipping_private'))throw Error('synthetic shadow write failure');
    const r=await pg.query(sql,args);return {...r,rowCount:r.affectedRows??r.rows.length};
  }};
  const tx=async fn=>{await client.query('BEGIN');try{const r=await fn();await client.query('COMMIT');return r;}catch(err){await client.query('ROLLBACK');throw err;}};
  try{
    await pg.exec(`CREATE TABLE users(id UUID PRIMARY KEY);
      CREATE TABLE shopping_carts(id UUID PRIMARY KEY);
      CREATE TABLE marketplace_products(id UUID PRIMARY KEY,quantity_available int,reserved_quantity int DEFAULT 0,updated_at timestamptz);
      CREATE TABLE affiliate_links_log(id UUID PRIMARY KEY);
      CREATE TABLE businesses(id int PRIMARY KEY);
      CREATE TABLE oxsteed_credit_holds(id uuid PRIMARY KEY);
      CREATE TABLE oxsteed_credit_transactions(id uuid PRIMARY KEY);
      CREATE TABLE main_app_payment_requests(id bigint PRIMARY KEY,metadata jsonb,updated_at timestamptz);`);
    await pg.exec(load('129_marketplace_orders_transactions.sql'));
    const extract=(name,re)=>{const sql=load(name).match(re);if(!sql)throw Error('missing canonical DDL');return sql[0];};
    await pg.exec(extract('20261215144500_marketplace_affiliate_sector.sql',/ALTER TABLE marketplace_orders[\s\S]*?;/));
    await pg.exec(extract('20261215144500_marketplace_affiliate_sector.sql',/CREATE TABLE IF NOT EXISTS marketplace_stock_reservations[\s\S]*?;/));
    await pg.exec(extract('20261216140000_credit_food_retail_cashback.sql',/ALTER TABLE marketplace_orders[\s\S]*?;/));
    await pg.exec(load('20261223120000_marketplace_credit_tender.sql'));
    await pg.exec(extract('20261223145000_checkout_tax_snapshot_haiti.sql',/ALTER TABLE marketplace_orders[\s\S]*?;/));
    await pg.exec(load('20261223150000_marketplace_suborders_manual_order.sql'));
    await pg.exec(load(migration));await pg.exec(load(migration));
    await client.query('INSERT INTO users VALUES($1),($2)',[owner,other]);await client.query('INSERT INTO shopping_carts VALUES($1)',[cart]);
    await client.query('INSERT INTO marketplace_products VALUES($1,10,0,NOW())',[product]);await pg.exec('INSERT INTO businesses VALUES(1); INSERT INTO main_app_payment_requests VALUES(1,\'{}\',NOW()),(2,\'{}\',NOW()),(3,\'{}\',NOW())');
    const count=async table=>(await client.query('SELECT COUNT(*)::int AS n FROM '+table)).rows[0].n;
    const manualReq=(requestId,customer,shipping)=>({
      paymentRequest:{id:requestId,source_id:cart,amount_cents:5300,payee_id:other},userId:customer,
      priced:{fulfillment:{method:'shipping',shippingAddress:shipping},subtotalCents:5000,taxCents:200,shippingCents:100,
        lines:[{productId:product,quantity:1,unitPriceCents:5000,totalPriceCents:5000,sellerBusinessId:1,sellerOwnerId:other}]},
      provider:'synthetic-fixture',confirmationCode:'fixture-'+requestId});
    const first=await tx(()=>manual.createManualOrderInTransaction(client,manualReq(1,owner,synthetic)));
    expect(first.guarantee_status).toBe('not_guaranteed');expect(await count('marketplace_order_shipping_private')).toBe(0);
    const original=(await client.query('SELECT *,shipping_address::text AS raw FROM marketplace_orders WHERE id=$1',[first.order_id])).rows[0];
    expect(original.shipping_address).toEqual(synthetic);
    activation.dualWrite=true;Object.assign(process.env,env);
    inject=true;
    await expect(tx(()=>manual.createManualOrderInTransaction(client,manualReq(2,owner,synthetic)))).rejects.toThrow('Marketplace shipping path encryption unavailable');
    expect(await count('marketplace_orders')).toBe(1);expect(await count('marketplace_manual_payments')).toBe(1);
    expect(await count('marketplace_suborders')).toBe(1);expect(await count('marketplace_stock_reservations')).toBe(1);
    inject=false;
    const second=await tx(()=>manual.createManualOrderInTransaction(client,manualReq(2,owner,synthetic)));
    expect(second.guarantee_status).toBe('not_guaranteed');expect(await count('marketplace_order_shipping_private')).toBe(1);
    expect((await tx(()=>manual.createManualOrderInTransaction(client,manualReq(2,owner,synthetic)))).id).toBe(second.id);
    expect(await count('marketplace_orders')).toBe(2);
    const cardSource=fs.readFileSync(path.join(__dirname,'../controllers/cartCheckoutController.js'),'utf8');
    const cardInsert=cardSource.match(/\`(INSERT INTO marketplace_orders[\s\S]*?RETURNING \*)\`/)[1];
    const clean=parseFulfillment({fulfillmentMethod:'shipping',shippingAddress:synthetic}).shippingAddress;
    const cardParams=[other,cart,5300,5000,200,100,0,'pending',JSON.stringify(clean),'shipping',null,null,null,null,null,null,'{}'];
    const card=await tx(async()=>{const r=await client.query(cardInsert,cardParams);const order=r.rows[0];
      await stage.insertAfterOrder(client,order.id,other,stage.prepareWriter());return order;});
    expect(await count('marketplace_order_shipping_private')).toBe(2);
    const keys=stage.testOnly.prepareKeys(env);
    await expect(tx(()=>stage.insertAfterOrder(client,card.id,owner,keys))).rejects.toThrow('Marketplace shipping path encryption unavailable');
    mockQuery.mockImplementation(client.query);
    const res=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
    const response=res();await orders.getOrders({user:{id:owner},query:{}},response);
    const own=response.json.mock.calls[0][0].data;expect(own).toHaveLength(2);
    expect(own.every(o=>o.customer_id===owner&&!Object.hasOwn(o,'street_encrypted'))).toBe(true);
    expect(own.every(o=>JSON.stringify(o.shipping_address)===JSON.stringify(original.shipping_address))).toBe(true);
    expect(await stage.testOnly.verify(client,{env,maxRows:1})).toMatchObject({complete:false,knownPathProofReady:false,activationReady:false});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({missing:1,authenticatedCurrent:2,knownPathProofReady:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:1});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({complete:true,knownPathProofReady:true,activationReady:false,authenticatedCurrent:3});
    expect((await client.query('SELECT *,shipping_address::text AS raw FROM marketplace_orders WHERE id=$1',[first.order_id])).rows[0]).toEqual(original);
    const shadow=async id=>(await client.query('SELECT * FROM marketplace_order_shipping_private WHERE order_id=$1',[id])).rows[0];
    const old=await shadow(first.order_id);
    const retiredRing={...keys.ring,activeByPurpose:new Map(keys.ring.activeByPurpose)};
    retiredRing.activeByPurpose.set('address',keys.ring.keys.get('address-bootstrap-1'));
    const firstId=String(first.order_id);
    const retired=keyring._internals.encryptWithKeyring(retiredRing,'marketplace-shipping-path:v1:'+JSON.stringify(['object','string',synthetic.street]),
      {purpose:'address',table:'marketplace_order_shipping_private',column:'street_encrypted',
        rowId:JSON.stringify(['shipping-path-v1',firstId,owner,['key','street']])});
    await client.query('UPDATE marketplace_order_shipping_private SET street_encrypted=$1 WHERE order_id=$2',[retired,first.order_id]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({authenticatedRetired:1,knownPathProofReady:false});
    expect(await stage.testOnly.repairBatch(client,{env,mode:'rotate'})).toMatchObject({changed:1});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({knownPathProofReady:true,activationReady:false});
    const rotated=await shadow(first.order_id);expect(rotated.street_encrypted).not.toBe(old.street_encrypted);
    // A status/ledger-only change must not invalidate the address evidence.
    await client.query("UPDATE marketplace_orders SET status='paid' WHERE id=$1",[first.order_id]);expect(await shadow(first.order_id)).toEqual(rotated);
    // Non-sensitive queried geo unchanged; source change invalidates only derived data.
    await client.query("UPDATE marketplace_orders SET shipping_address=shipping_address||'{\"zip\":\"00001\"}'::jsonb WHERE id=$1",[first.order_id]);
    expect(await shadow(first.order_id)).toBeUndefined();
    expect((await client.query("SELECT shipping_address->>'zip' AS zip,total_cents FROM marketplace_orders WHERE id=$1",[first.order_id])).rows[0].zip).toBe('00001');
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:1});
    await client.query("UPDATE marketplace_orders SET shipping_address=shipping_address||'{\"recipient_name\":\"fixture\"}'::jsonb WHERE id=$1",[first.order_id]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({unknownKeys:1,knownPathProofReady:false,activationReady:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({invalid:1,changed:0});
    await client.query("UPDATE marketplace_orders SET shipping_address='{}'::jsonb WHERE id=$1",[first.order_id]);
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:1});
    const same=(await shadow(second.order_id));
    await client.query('UPDATE marketplace_order_shipping_private SET street_encrypted=$1 WHERE order_id=$2',[same.street_encrypted,card.id]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({invalid:1,knownPathProofReady:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:0});
    await client.query('DELETE FROM marketplace_orders WHERE id=$1',[card.id]);expect(await shadow(card.id)).toBeUndefined();
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({knownPathProofReady:true,activationReady:false});
    // Distinguish absent paths, SQL NULL, explicit JSON null and oversize evidence in real DDL.
    await client.query(`INSERT INTO marketplace_orders(customer_id,total_cents,subtotal_cents,shipping_address)
      VALUES($1,1,1,NULL),($1,1,1,'null'::jsonb),($1,1,1,jsonb_build_object('street',repeat('x',65537)))`,[owner]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({missing:2,oversized:1,knownPathProofReady:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:2,invalid:1});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({oversized:1,knownPathProofReady:false,activationReady:false});
    await pg.exec('ALTER TABLE marketplace_orders DISABLE TRIGGER trg_marketplace_order_shipping_private_invalidate');
    await expect(stage.testOnly.verify(client,{env})).rejects.toThrow();
  }finally{activation.dualWrite=false;for(const[k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await pg.close();}
},30000);
