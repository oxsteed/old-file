'use strict';
// Disposable, embedded PostgreSQL SQL proof. Requires an explicitly
// installed PGlite module; never connects to a server/database URL.
// SUPPORT_PGLITE_MODULE=/absolute/path/to/@electric-sql/pglite node scripts/restaurant-support-replay-sql-check.cjs
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {PGlite}=require(process.env.SUPPORT_PGLITE_MODULE||'@electric-sql/pglite');
const root=path.resolve(__dirname,'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const source=read('controllers/restaurantSupportController.js');
const insert=source.match(/`(INSERT INTO restaurant_support_cases\s[\s\S]*?RETURNING \*)`/)[1];
const replay=source.match(/`(SELECT \* FROM restaurant_support_cases WHERE client_request_id = \$1[\s\S]*?order_id IS NOT DISTINCT FROM \$4::bigint)`/)[1];
const schema=read('migrations/320_restaurant_support_cases.sql');
const idem=read('migrations/542_communication_idempotency.sql');
const tail=idem.slice(idem.indexOf('ALTER TABLE restaurant_support_case_messages'));
const CUSTOMER='00000000-0000-4000-8000-000000000123',OTHER='00000000-0000-4000-8000-000000000124';
const A='00000000-0000-4000-8000-000000000555', B='00000000-0000-4000-8000-000000000556';
function params(number,actor=CUSTOMER,restaurant=5,order=77,key=A){
 return [number,order,restaurant,actor,'missing_item',null,'missing item','Synthetic immutable description','awaiting_restaurant','normal','moderate','restaurant','customer_app','en',null,'US','USD','partial_refund',125,'requested','not_requested','{}','[]',false,null,null,new Date('2027-01-01T00:00:00Z'),JSON.stringify({lowerTrust:order==null,customerAppVersion:null,creationIntentHash:'synthetic-only'}),key];
}
(async()=>{
 const db=new PGlite();
 try{
  await db.exec(`CREATE TABLE users(id UUID PRIMARY KEY);
    CREATE TABLE food_restaurants(id BIGINT PRIMARY KEY);
    CREATE TABLE food_orders(id BIGINT PRIMARY KEY);
    CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at=now(); RETURN NEW; END; $$;
    INSERT INTO users VALUES ('${CUSTOMER}'),('${OTHER}');
    INSERT INTO food_restaurants VALUES (5),(6);
    INSERT INTO food_orders VALUES (77),(78);`);
  await db.exec(schema);await db.exec(tail);
  // PGlite serializes queries over its in-memory connection; this proves
  // actual PostgreSQL statement/index behavior, not parallel MVCC scheduling.
  const attempts=await Promise.all([
    db.query(insert,params('RS-SYNTH-ONE')),
    db.query(insert,params('RS-SYNTH-TWO',OTHER)),
  ]);
  assert.deepEqual(attempts.map(x=>x.rows.length).sort(),[0,1]);
  const winner=attempts.find(x=>x.rows.length===1).rows[0];
  const loser=winner.customer_user_id===CUSTOMER?OTHER:CUSTOMER;
  assert.equal((await db.query('SELECT count(*)::int n FROM restaurant_support_cases')).rows[0].n,1);
  assert.equal((await db.query(replay,[A,winner.customer_user_id,5,77])).rows[0].id,winner.id);
  assert.equal((await db.query(replay,[A,loser,5,77])).rows.length,0);
  assert.equal((await db.query(replay,[A,winner.customer_user_id,6,77])).rows.length,0);
  assert.equal((await db.query(replay,[A,winner.customer_user_id,5,78])).rows.length,0);
  assert.equal((await db.query(replay,[A,winner.customer_user_id,5,null])).rows.length,0);
  // Exact same-key retry does not insert a second case.
  assert.equal((await db.query(insert,params('RS-SYNTH-RETRY',winner.customer_user_id))).rows.length,0);
  // NULL order matching is intentional; NULL idempotency remains independent.
  const noOrder=(await db.query(insert,params('RS-SYNTH-NOORDER',CUSTOMER,5,null,B))).rows[0];
  assert.equal((await db.query(replay,[B,CUSTOMER,5,null])).rows[0].id,noOrder.id);
  assert.equal((await db.query(replay,[B,CUSTOMER,5,77])).rows.length,0);
  assert.equal((await db.query(insert,params('RS-SYNTH-UNKEYED1',CUSTOMER,5,null,null))).rows.length,1);
  assert.equal((await db.query(insert,params('RS-SYNTH-UNKEYED2',CUSTOMER,5,null,null))).rows.length,1);
  assert.equal((await db.query('SELECT count(*)::int n FROM restaurant_support_cases')).rows[0].n,4);
  console.log('PASS: exact migrated schema, partial global unique index, actual INSERT/ON CONFLICT, actor/restaurant/order-scoped replay, NULL order and NULL-key behavior (in-memory only)');
 }finally{await db.close();}
})().catch(error=>{console.error(error.message);process.exitCode=1;});
