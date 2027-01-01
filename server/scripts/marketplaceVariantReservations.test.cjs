'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const migrations=path.join(__dirname,'../migrations');
const variant=require('../services/marketplaceVariants'),stock=require('../services/marketplaceStock');
async function fixture(){
 const native=process.env.MARKETPLACE_VARIANT_TEST_DATABASE_URL;
 if(native){
   const u=new URL(native);assert.ok(['127.0.0.1','localhost'].includes(u.hostname)&&u.pathname==='/credit_statement_test'&&process.env.NODE_ENV==='test');
   const {Client}=require('pg'),db=new Client({connectionString:native});await db.connect();
   const schema='variant_fixture_'+randomUUID().replace(/-/g,'');await db.query('CREATE SCHEMA '+schema);await db.query('SET search_path TO '+schema);
   return {query:(s,p)=>db.query(s,p),exec:s=>db.query(s),close:async()=>{try{await db.query('DROP SCHEMA '+schema+' CASCADE');}finally{await db.end();}}};
 }
 const p=process.env.MARKETPLACE_VARIANT_PGLITE_MODULE;assert.ok(p&&path.isAbsolute(p));const {PGlite}=require(p),pg=new PGlite();return {query:async(s,args)=>{const r=await pg.query(s,args);return {...r,rowCount:r.affectedRows??r.rows.length};},exec:s=>pg.exec(s),close:()=>pg.close()};
}
const qid=()=>randomUUID();
test('exact variant selection, transactional holds, old-writer fencing, proof-linked restock and release',async()=>{
 const db=await fixture(),prior=process.env.MARKETPLACE_VARIANT_CHECKOUT_ENABLED;
 const query=(s,p)=>db.query(s,p),exec=s=>db.exec(s),tx=async fn=>{await exec('BEGIN');try{const r=await fn();await exec('COMMIT');return r;}catch(e){await exec('ROLLBACK');throw e;}};
 try{
 await exec(`CREATE TABLE business_products(id uuid primary key,is_active boolean,deleted_at timestamptz);
 CREATE TABLE business_product_variants(id uuid primary key,product_id uuid references business_products(id),variant_name varchar(255),sku varchar(100),price_adjustment_cents bigint);
 CREATE TABLE business_product_inventory(variant_id uuid primary key references business_product_variants(id),stock_quantity int,reserved_quantity int,updated_at timestamptz);
 CREATE TABLE business_product_stock_history(variant_id uuid,change_type text,quantity_change int,reason text,reference_type text,reference_id text);
 CREATE TABLE marketplace_products(id uuid primary key,business_product_id uuid,price_cents int,currency text,source text,is_active boolean,is_available boolean,quantity_available int,reserved_quantity int,quantity_sold int,updated_at timestamptz);
 CREATE TABLE shopping_carts(id uuid primary key);CREATE TABLE shopping_cart_items(id uuid primary key,cart_id uuid references shopping_carts(id),product_id uuid references marketplace_products(id),quantity int);
 CREATE TABLE marketplace_orders(id bigint primary key,cart_id uuid references shopping_carts(id));
 CREATE TABLE marketplace_order_items(id bigint primary key,order_id bigint references marketplace_orders(id),product_id uuid references marketplace_products(id),quantity int,checkout_cart_item_id uuid);
 CREATE TABLE marketplace_stock_reservations(order_id bigint,product_id uuid,quantity int,status text,updated_at timestamptz,catalog_stock_applied_at timestamptz,restocked_quantity int default 0,primary key(order_id,product_id));`);
 await exec(fs.readFileSync(path.join(migrations,'20270101113018_marketplace_variant_reservations.sql'),'utf8'));
 const [bp,p,red,blue,foreign,bp2,cart1,cart2,cart3,cart4,a,b,c,d]=Array.from({length:14},qid);
 await query('INSERT INTO business_products VALUES($1,true,NULL),($2,true,NULL)',[bp,bp2]);
 await query("INSERT INTO business_product_variants VALUES($1,$2,'Red','RED',100),($3,$2,'Blue','BLUE',200),($4,$5,'Other','OTHER',0)",[red,bp,blue,foreign,bp2]);
 await query('INSERT INTO business_product_inventory VALUES($1,2,0,NOW()),($2,2,0,NOW()),($3,10,0,NOW())',[red,blue,foreign]);
 await query("INSERT INTO marketplace_products VALUES($1,$2,1000,'USD','business',true,true,4,0,0,NOW())",[p,bp]);
 for(const cart of [cart1,cart2,cart3,cart4])await query('INSERT INTO shopping_carts VALUES($1)',[cart]);
 process.env.MARKETPLACE_VARIANT_CHECKOUT_ENABLED='true';
 await assert.rejects(variant.resolveSelection(db,p,null),/Choose an available/);
 await assert.rejects(variant.resolveSelection(db,p,foreign),/Choose an available/);
 const selected=await variant.resolveSelection(db,p,red,{quantity:2});assert.equal(selected.unitPriceCents,1100);assert.equal(selected.available,2);
 const make=async(order,cart,item,vid,count)=>{
   await query('INSERT INTO shopping_cart_items(id,cart_id,product_id,quantity,business_variant_id) VALUES($1,$2,$3,$4,$5)',[item,cart,p,count,vid]);
   await query('INSERT INTO marketplace_orders VALUES($1,$2)',[order,cart]);
   await query("INSERT INTO marketplace_order_items(id,order_id,product_id,quantity,checkout_cart_item_id,business_variant_id,variant_label_snapshot,variant_sku_snapshot) VALUES($1,$1,$2,$3,$4,$5,$6,$7)",[order,p,count,item,vid,vid===red?'Red':'Blue',vid===red?'RED':'BLUE']);
 };
 await tx(async()=>{await make(1,cart1,a,red,2);await stock.reserveStockForOrder(db,1,[{product_id:p,quantity:2,business_variant_id:red}]);});
 await assert.rejects(variant.resolveSelection(db,p,red,{quantity:1}),/Choose an available/);
 assert.equal((await variant.resolveSelection(db,p,red,{requireAvailable:false})).unitPriceCents,1100); // exact own retry price can still evaluate
 await assert.rejects(tx(async()=>{await make(2,cart2,b,red,1);await stock.reserveStockForOrder(db,2,[{product_id:p,quantity:1,business_variant_id:red}]);}),/Choose an available/);
 await assert.rejects(query('UPDATE business_product_inventory SET stock_quantity=1 WHERE variant_id=$1',[red]),/reserved marketplace variants/);
 await assert.rejects(query("UPDATE marketplace_stock_reservations SET status='committed' WHERE order_id=1"),/exact variant reservation/);
 await tx(async()=>stock.commitStockForOrder(db,1));await tx(async()=>stock.commitStockForOrder(db,1));
 const balances=async()=>Object.fromEntries((await query('SELECT variant_id,stock_quantity FROM business_product_inventory')).rows.map(r=>[r.variant_id,Number(r.stock_quantity)]));
 let counts=await balances();assert.equal(counts[red],0);assert.equal(counts[blue],2);
 await tx(async()=>{const r=await variant.restockVariantLine(db,1,1);assert.deepEqual(r,{handled:true,restocked:1});await query('UPDATE marketplace_products SET quantity_available=quantity_available+1,quantity_sold=quantity_sold-1 WHERE id=$1',[p]);await query('UPDATE marketplace_stock_reservations SET restocked_quantity=1 WHERE order_id=1');});
 assert.equal((await balances())[red],1);assert.equal((await balances())[blue],2);
 await tx(async()=>stock.restockStockForOrder(db,1));await tx(async()=>stock.restockStockForOrder(db,1));counts=await balances();assert.equal(counts[red],2);assert.equal(counts[blue],2);
 const {rows:[m]}=await query('SELECT quantity_available,quantity_sold FROM marketplace_products WHERE id=$1',[p]);assert.equal(Number(m.quantity_available),4);assert.equal(Number(m.quantity_sold),0);
 await tx(async()=>{await make(3,cart3,c,blue,2);await stock.reserveStockForOrder(db,3,[{product_id:p,quantity:2,business_variant_id:blue}]);});await tx(async()=>stock.releaseStockForOrder(db,3));assert.equal((await balances())[blue],2);
 await query('INSERT INTO shopping_cart_items(id,cart_id,product_id,quantity,business_variant_id) VALUES($1,$2,$3,1,$4)',[d,cart4,p,red]);await query('INSERT INTO marketplace_orders VALUES(4,$1)',[cart4]);
 await assert.rejects(query('INSERT INTO marketplace_order_items(id,order_id,product_id,quantity) VALUES(4,4,$1,1)',[p]),/variant-aware checkout required/);
 process.env.MARKETPLACE_VARIANT_CHECKOUT_ENABLED='false';await assert.rejects(variant.resolveSelection(db,p,red),/Choose an available/);
 }finally{if(prior===undefined)delete process.env.MARKETPLACE_VARIANT_CHECKOUT_ENABLED;else process.env.MARKETPLACE_VARIANT_CHECKOUT_ENABLED=prior;await db.close();}
});
