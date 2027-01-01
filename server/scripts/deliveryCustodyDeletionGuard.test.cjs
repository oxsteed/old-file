'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {findFinancialBlockers}=require('../services/accountDeletionGuard');
const {blockerFor}=require('../services/privacyRetentionService');
const owner='00000000-0000-4000-8000-000000000001',driver='00000000-0000-4000-8000-000000000002',recipient='00000000-0000-4000-8000-000000000003',former='00000000-0000-4000-8000-000000000004',outsider='00000000-0000-4000-8000-000000000005';
test('both actual rights blockers query exact current custody; history and unrelated identities do not block',async()=>{
 const mod=process.env.DELIVERY_SOURCE_PGLITE_MODULE;assert.ok(mod&&path.isAbsolute(mod),'Disposable PGlite required');
 const {PGlite}=require(mod),pg=new PGlite();
 try{
 await pg.exec(`
 CREATE TABLE delivery_jobs(id bigint primary key,customer_user_id uuid,helper_user_id uuid,internal_driver_user_id uuid,status text,picked_up_at timestamptz,returned_at timestamptz);
 CREATE TABLE logistics_shipments(id bigint primary key,sender_user_id uuid,recipient_user_id uuid,driver_user_id uuid,status text);
 INSERT INTO delivery_jobs VALUES(1,'${owner}','${driver}',null,'picked_up',now(),null),(2,'${owner}','${former}',null,'delivered',now(),null),(3,'${outsider}',null,null,'posted',null,null);
 INSERT INTO logistics_shipments VALUES(1,'${owner}','${recipient}','${driver}','out_for_delivery'),(2,'${former}','${former}','${former}','returned'),(3,'${outsider}','${outsider}',null,'created');
 `);
 const db={query:async(sql,params)=>{
  if(sql.includes('to_regclass'))return pg.query(sql,params);
  if(/FROM (delivery_jobs|logistics_shipments)\b/.test(sql))return pg.query(sql,params);
  return {rows:[]};
 }};
 assert.deepEqual(await findFinancialBlockers(owner,db),['active_delivery_custody','active_parcel_custody']);
 assert.deepEqual(await findFinancialBlockers(driver,db),['active_delivery_custody','active_parcel_custody']);
 assert.deepEqual(await findFinancialBlockers(recipient,db),['active_parcel_custody']);
 assert.equal(await blockerFor(db,owner),'active_delivery_custody');
 assert.equal(await blockerFor(db,recipient),'active_parcel_custody');
 for(const subject of [former,outsider]){assert.deepEqual(await findFinancialBlockers(subject,db),[]);assert.equal(await blockerFor(db,subject),null);}
 await pg.exec(`UPDATE delivery_jobs SET helper_user_id=NULL,internal_driver_user_id='${recipient}',status='failed' WHERE id=1; UPDATE logistics_shipments SET status='exception' WHERE id=1`);
 assert.deepEqual(await findFinancialBlockers(recipient,db),['active_delivery_custody','active_parcel_custody']);
 assert.deepEqual(await findFinancialBlockers(driver,db),['active_parcel_custody']);
 await pg.exec("UPDATE delivery_jobs SET status='returned',returned_at=now() WHERE id=1; UPDATE logistics_shipments SET status='delivered' WHERE id=1");
 for(const subject of [owner,driver,recipient,former,outsider]){assert.deepEqual(await findFinancialBlockers(subject,db),[]);assert.equal(await blockerFor(db,subject),null);}
 }finally{await pg.close();}
});
