'use strict';
jest.mock('../db',()=>({query:jest.fn()}));
jest.mock('../utils/email',()=>({sendEmail:jest.fn(),sendEmailBatch:jest.fn()}));
jest.mock('../services/socketService',()=>({broadcastToUser:jest.fn()}));
jest.mock('../services/webPushService',()=>({isConfigured:jest.fn(()=>false),sendToUser:jest.fn()}));
jest.mock('../services/mobilePushService',()=>({isConfigured:jest.fn(()=>false),sendToUser:jest.fn()}));
const db=require('../db'),{sendNotification}=require('../services/notificationService');
const {broadcastToUser}=require('../services/socketService'),{sendEmail}=require('../utils/email');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const owner=uuid(1),other=uuid(2),modulePath=process.env.PGLITE_MODULE;
(modulePath?test:test.skip)('actual PG global delivery key retry cannot resolve another notification recipient/type',async()=>{
 const {PGlite}=require(modulePath),pg=new PGlite();
 try{
  await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY,email text,first_name text,is_banned bool DEFAULT false,preferred_language text,deleted_at timestamptz);
   CREATE TABLE notification_preferences(user_id uuid PRIMARY KEY);
   CREATE TABLE notification_type_opt_outs(user_id uuid,notification_type text,channel text);
   CREATE TABLE notifications(id bigserial PRIMARY KEY,user_id uuid,type text,title text,body text,data jsonb,action_url text,delivery_key text,is_promotional bool,is_push_sent bool DEFAULT false,is_email_sent bool DEFAULT false);
   CREATE UNIQUE INDEX uq_delivery ON notifications(delivery_key) WHERE delivery_key IS NOT NULL;`);
  for(const id of [owner,other])await pg.query("INSERT INTO users(id,email,first_name,preferred_language) VALUES($1,'fixture@example.test','Fixture','en')",[id]);
  db.query.mockImplementation(async(sql,p)=>{const result=await pg.query(sql,p);return {...result,rowCount:result.affectedRows??result.rows.length};});
  const notify=(userId,type='new_message')=>sendNotification({userId,type,title:'Fixture title',body:'Fixture body',idempotencyKey:'global-synthetic-key',inAppChannel:true,emailChannel:false,pushChannel:false});
  const first=await notify(owner);expect(first.success).toBe(true);expect(first.notificationId).toBeTruthy();
  expect(await notify(owner)).toMatchObject({success:true,notificationId:first.notificationId});
  expect(await notify(other)).toMatchObject({success:false});
  expect(await notify(owner,'metric_threshold_alert')).toMatchObject({success:false});
  expect((await pg.query('SELECT user_id,type FROM notifications')).rows).toEqual([{user_id:owner,type:'new_message'}]);
  expect(broadcastToUser).toHaveBeenCalledTimes(1);expect(sendEmail).not.toHaveBeenCalled();
 }finally{await pg.close();}
},30000);
