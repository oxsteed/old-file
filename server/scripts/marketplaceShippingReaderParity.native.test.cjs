'use strict';
// Unmounted synthetic proof. Fresh local no-network native PG; no actual
// customer data, providers, money actions, target DSN or production keys.
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),os=require('node:os'),crypto=require('node:crypto');
const bin=process.env.MARKETPLACE_SHIPPING_READER_NATIVE_PG_BIN;
const buyerSource=fs.readFileSync(path.join(__dirname,'../controllers/cartCheckoutController.js'),'utf8');
const supplierController=fs.readFileSync(path.join(__dirname,'../controllers/affiliatePayoutsController.js'),'utf8');
const buyerSql=buyerSource.match(/`(SELECT id, customer_id, cart_id, total_cents,[\s\S]*?FROM marketplace_orders\s+WHERE id = \$1 AND customer_id = \$2)`/)[1];
const supplier=require('../services/affiliateSupplierOrders');
const A='00000000-0000-4000-8000-000000000501',B='00000000-0000-4000-8000-000000000502',SA='00000000-0000-4000-8000-000000000503',SB='00000000-0000-4000-8000-000000000504';
const programA={id:1,program_type:'fixture',helper_id:SA},programB={id:2,program_type:'fixture',helper_id:SB},unrelated={id:3,program_type:'fixture',helper_id:SA};
test('shipping runtime gates remain OFF, exact buyer/supplier scope and existing supplier controller privacy preserved',()=>{
 a.deepEqual(require('../security/marketplaceOrderShippingActivation'),{dualWrite:false,ownerMaintenance:false});
 a.match(buyerSql,/WHERE id = \$1 AND customer_id = \$2/);
 a.match(supplier.itemAttributableSql(),/oi\.affiliate_program_id = \$1\s+AND oi\.affiliate_helper_id = \$3/);
 const controller=supplierController.slice(supplierController.indexOf('async function getSupplierOrderDetail(req, res)'),supplierController.indexOf('// Skill kit builder'));
 a.match(controller,/loadOwnedProgram\(programId, userId\)/);
 a.match(controller,/if \(!program\) return sendError\(res, 404, 'Program not found'\)/);
 a.match(controller,/getSupplierOrderDetailFromDb\(pool, program, orderId\)/);
 a.match(controller,/const \{ buyerId: _internalBuyerId, \.\.\.publicDetail \} = detail/);
 a.match(controller,/data: publicDetail/);
});
test('native scoped actual buyer and supplier readers, typed encrypted reconstruction parity and invalidation', {skip:!bin,timeout:120000},async()=>{
 a(path.isAbsolute(bin));const {Pool}=require(process.env.MARKETPLACE_SHIPPING_READER_PG_MODULE||'pg');
 const prev=process.env.NODE_ENV;process.env.NODE_ENV='test';
 const {testOnly:s}=require('../security/marketplaceOrderShippingPaths');
 const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
 const env={OXSTEED_KEK:'91'.repeat(32),ENCRYPTION_KEY:'92'.repeat(32)};
 env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY}));
 const keys=s.prepareKeys(env);
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'shipread-'))),data=path.join(root,'d'),socket=path.join(root,'s'),port=crypto.randomInt(54000,59000);
 fs.mkdirSync(socket,{mode:0o700});const clean={PATH:'/usr/bin:/bin',LC_ALL:'C',LANG:'C',HOME:root};
 const run=(prog,args)=>cp.execFileSync(path.join(bin,prog),args,{env:clean,encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});
 let started=false,pool,client;
 try{
  run('initdb',['-D',data,'-U','fixture_admin','-A','trust','--no-locale','--encoding=UTF8']);
  run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${socket} -p ${port} -c shared_buffers=16MB -c max_connections=10`,'-w','start']);started=true;
  pool=new Pool({host:socket,port,user:'fixture_admin',database:'postgres',max:2});
  client=await pool.connect();const q=(sql,args)=>client.query(sql,args);
  await q(`CREATE TABLE users(id uuid PRIMARY KEY,first_name text);
    CREATE TABLE marketplace_orders(id bigint PRIMARY KEY,customer_id uuid NOT NULL REFERENCES users(id),cart_id uuid,total_cents int,subtotal_cents int,tax_cents int,shipping_cents int,discount_cents int,status text,shipping_address jsonb,fulfillment_method text,pickup_code text,bonus_paid_minor int,credit_paid_minor int,pickup_window_start timestamptz,pickup_window_end timestamptz,pickup_ready_at timestamptz,created_at timestamptz DEFAULT NOW(),updated_at timestamptz,completed_at timestamptz,shipped_at timestamptz,tracking_number text,delivered_at timestamptz,notes text,currency_code text DEFAULT 'USD',payment_method text,hub_marketplace_order_id uuid UNIQUE);
    CREATE TABLE marketplace_products(id int PRIMARY KEY,name text);
    CREATE TABLE marketplace_suborders(id bigint PRIMARY KEY,order_id bigint NOT NULL REFERENCES marketplace_orders(id),seller_owner_id uuid,seller_business_id int);
    CREATE TABLE affiliate_programs(id int PRIMARY KEY,program_type text);
    CREATE TABLE marketplace_order_items(id int PRIMARY KEY,order_id bigint,product_id int,affiliate_program_id int,affiliate_helper_id uuid,quantity int,fulfilled_quantity int,total_price_cents int,unit_price_cents int,status text);
    CREATE TABLE affiliate_commissions(id int PRIMARY KEY,order_id bigint,affiliate_program_id int,product_id int,created_at timestamptz);
    CREATE TABLE affiliate_supplier_order_decisions(order_id bigint,affiliate_program_id int,decision text,decided_at timestamptz,reason text);
    CREATE TABLE affiliate_supplier_order_escalations(order_id bigint,affiliate_program_id int,status text,created_at timestamptz,raised_by uuid);
    CREATE TABLE affiliate_supplier_order_delays(order_id bigint,affiliate_program_id int,status text,created_at timestamptz,raised_by uuid);`);
  await q(fs.readFileSync(path.join(__dirname,'../migrations/20261227053400_marketplace_order_shipping_paths.sql'),'utf8'));
  await q("INSERT INTO users VALUES($1,'Fixture A'),($2,'Fixture B');",[A,B]);
  await q("INSERT INTO marketplace_products VALUES(1,'Program A'),(2,'Program B'); INSERT INTO affiliate_programs VALUES(1,'fixture'),(2,'fixture'),(3,'fixture');");
  const addresses=[
   {street:' 9 rue École ',unit:'',city:'Fixture City',state:'FT',zip:'12345',country:'US'},
   {street:'fixture 2',unit:null,city:'Fixture City',zip:'01234',country:'US'},
   {street:'fixture pickup must not leak',unit:'test'},
   {street:'fixture pending'},
   {city:'Fixture only',zip:'12345'},
   null, // JSON null
   undefined, // SQL NULL
   {street:'test',extra:'unknown path'},
  ];
  for(let i=0;i<addresses.length;i++){
   const id=i+1,addr=addresses[i],customer=id===2?B:A;
   await q('INSERT INTO marketplace_orders(id,customer_id,status,shipping_address,fulfillment_method,total_cents,subtotal_cents,tax_cents,shipping_cents,discount_cents) VALUES($1,$2,$3,$4::jsonb,$5,1000,900,70,30,0)',[String(id),customer,id===4?'pending':'paid',addr===undefined?null:JSON.stringify(addr),id===3?'pickup':'shipping']);
   await q("INSERT INTO marketplace_order_items VALUES($1,$2,1,1,$3,2,0,400,200,'pending')",[id*10+1,id,SA]);
   await q("INSERT INTO marketplace_order_items VALUES($1,$2,2,2,$3,1,0,600,600,'pending')",[id*10+2,id,SB]);
  }
  // Actual existing staged repair only in this fresh fixture.
  const proof=await s.repairBatch(client,{env,mode:'apply',limit:20});a.equal(proof.changed,7);a.equal(proof.invalid,1);
  // Independently fulfilled order: only its actual seller can see shipping data;
  // an attributed affiliate's unrelated line never grants custody.
  await q('INSERT INTO marketplace_suborders VALUES(1,5,$1,100)',[SA]);
  let shadowReads=0;
  // Candidate congruence helper for an already-authorized same-snapshot row.
  // This is not a production read adapter, and never accepts arbitrary order ID.
  async function reconstructed(row){
   shadowReads++;
   const r=(await q(`SELECT ${s.projection},CASE WHEN jsonb_typeof(o.shipping_address)='object' THEN o.shipping_address-ARRAY['street','unit']::text[] ELSE o.shipping_address END AS geo ${s.from} WHERE o.id=$1::bigint AND o.customer_id=$2::uuid`,[row.id,row.customer_id])).rows[0];
   a(r&&s.inspect(r,keys)==='authenticatedCurrent','synthetic private source must be current');
   const patch={};
   for(const f of ['street','unit']){
    const decoded=s.read(r,f,r[f+'_encrypted'],keys);a(decoded.current);
    const payload=decoded.payload;
    if(payload[1]!=='absent')patch[f]=payload[2];
   }
   // Round-trip through PG JSONB to keep exact canonical JS key order; no
   // guesses about absent/null values or reordering legacy comparisons.
   if(r.root==='sql-null')return {value:null,root:r.root};
   if(r.root==='null')return {value:null,root:r.root};
   const result=(await q('SELECT ($1::jsonb || $2::jsonb) AS value',[JSON.stringify(r.geo),JSON.stringify(patch)])).rows[0];
   return {value:result.value,root:r.root};
  }
  await q('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  for(const [id,owner] of [[1,A],[2,B],[3,A],[4,A],[5,A],[6,A],[7,A]]){
   const legacy=(await q(buyerSql,[id,owner])).rows[0];
   a(legacy);
   const candidate=await reconstructed(legacy);
   a.deepEqual(candidate.value,legacy.shipping_address);a.equal(JSON.stringify(candidate.value||{}),JSON.stringify(legacy.shipping_address||{}));
   if(id===6||id===7)a.equal(candidate.root,id===6?'null':'sql-null');
  }
  // Foreign buyer gets no result or shadow read, unknown historical shape fails closed.
  const reads=shadowReads;a.equal((await q(buyerSql,[1,B])).rows.length,0);a.equal(shadowReads,reads);
  const unsupported=(await q(buyerSql,[8,A])).rows[0];await a.rejects(reconstructed(unsupported),/synthetic private source must be current/);
  // Actual supplier service uses current attributable-line and paid-status
  // predicates, hides other program amounts and pickup address.
  for(const program of [programA,programB]){
   const detail=await supplier.getSupplierOrderDetail(client,program,1);a(detail);
   a.equal(detail.lines.length,1);a.equal(detail.lines[0].product_id,program.id);
   a.equal(detail.order.program_total_cents,program.id===1?400:600);
   const projected=await reconstructed({id:detail.order.id,customer_id:detail.buyerId});a.deepEqual(projected.value,detail.order.shipping_address);
   a(!JSON.stringify(detail.order).includes(A));
  }
  const managed=await supplier.getSupplierOrderDetail(client,programA,5);
  a.deepEqual(managed.order.shipping_address,addresses[4]);
  const affiliateOnly=await supplier.getSupplierOrderDetail(client,programB,5);
  a.equal(affiliateOnly.order.shipping_address,null);a.equal(affiliateOnly.lines.length,1);
  const before=shadowReads;
  a.equal(await supplier.getSupplierOrderDetail(client,unrelated,1),null);
  a.equal(await supplier.getSupplierOrderDetail(client,{...programA,helper_id:SB},1),null);
  a.equal(await supplier.getSupplierOrderDetail(client,{...programA,program_type:'wrong-type'},1),null);
  a.equal(await supplier.getSupplierOrderDetail(client,programA,4),null);
  const pickup=await supplier.getSupplierOrderDetail(client,programA,3);
  a.equal(pickup.order.shipping_address,null);a.equal(shadowReads,before);
  await q('COMMIT');
  // Fulfillment/status/refund-style writes must preserve the shadow; removing
  // source paths with current trigger would erase it and is forbidden.
  await q("UPDATE marketplace_orders SET status='refunded',tracking_number='fixture' WHERE id=1");
  a.equal((await q('SELECT count(*)::int n FROM marketplace_order_shipping_private WHERE order_id=1')).rows[0].n,1);
  await q("UPDATE marketplace_orders SET shipping_address=shipping_address-ARRAY['street','unit']::text[] WHERE id=1");
  a.equal((await q('SELECT count(*)::int n FROM marketplace_order_shipping_private WHERE order_id=1')).rows[0].n,0);
 }finally{if(client){try{await client.query('ROLLBACK');}catch{}client.release();}if(pool)await pool.end();if(started)try{run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);}catch{}fs.rmSync(root,{recursive:true,force:true});if(prev===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=prev;}
});
