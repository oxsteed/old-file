'use strict';
jest.unmock('pg');jest.unmock('../utils/transaction');
jest.mock('../db',()=>({query:jest.fn(),connect:jest.fn()}));
// Explicit synthetic identity boundary; the mounted payment route retains
// its real verified-email, current-consent, impersonation and service checks.
jest.mock('../middleware/auth',()=>({authenticate:async(req,res,next)=>{
 try{const actor=req.get('x-mail-fixture-actor');if(!actor)return res.sendStatus(401);
  const {rows}=await require('../db').query('SELECT id,role,email_verified FROM users WHERE id=$1',[actor]);
  if(!rows[0])return res.sendStatus(401);req.user=rows[0];req.isImpersonated=req.get('x-mail-fixture-impersonated')==='yes';next();
 }catch(error){next(error);}
}}));
jest.mock('../middleware/rateLimiter',()=>({strictLimiter:(_q,_s,n)=>n(),authenticatedLimiter:(_q,_s,n)=>n(),paymentsLimiter:(_q,_s,n)=>n()}));

const crypto=require('crypto');
const {Pool}=require('pg');
const db=require('../db');
const station=require('../services/oxsteedMailStationService');
const url=process.env.MAIL_STATION_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.pathname!=='/mail_station_test')throw new Error('Disposable mail_station_test required');}
(url?describe:describe.skip)('Mail station native physical capacity and reconciliation',()=>{
 let pool,owner,other,admin,sid,otherSid,box,parcel,second,slot1,slot2,placement;
 const uuid=()=>crypto.randomUUID();
 const query=(sql,args)=>pool.query(sql,args);
 const req=(extra={})=>({stationId:sid,userId:owner,...extra});
 async function createParcel(status='dropped_off'){
   const id=uuid();
   await query(`INSERT INTO logistics_shipments(id,tracking_code,sender_user_id,recipient_user_id,recipient_name,origin_station_id,dest_station_id,contents_category,weight_grams,total_minor,payment_mode,pickup_code_hash,idempotency_key,status,mail_box_id)
    VALUES($1,$2,$3,$4,'Synthetic recipient',$5,$6,'general',100,0,'credit_escrow',$7,$8,$9,$10)`,[id,'T-'+id.slice(0,20),owner,other,sid,otherSid,'0'.repeat(64),id,status,box]);
   if(status==='dropped_off')await query("INSERT INTO logistics_custody_events(shipment_id,event_type,actor_user_id,actor_role,station_id) VALUES($1,'intake',$2,'origin_station',$3)",[id,owner,sid]);
   return id;
 }
 beforeAll(async()=>{
   pool=new Pool({connectionString:url,max:8});
   db.query.mockImplementation((...args)=>pool.query(...args));db.connect.mockImplementation(()=>pool.connect());
   owner=uuid();other=uuid();admin=uuid();sid=uuid();otherSid=uuid();box=uuid();
   for(const [id,role] of [[owner,'customer'],[other,'customer'],[admin,'super_admin']])await query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active) VALUES($1,$2,'synthetic-hash','Synthetic','Mail',$3,TRUE)",[id,id+'@example.test',role]);
   for(const [id,user] of [[sid,owner],[otherSid,other]])await query("INSERT INTO credit_stations(id,owner_user_id,name,country_code,tier,status,latitude,longitude,training_completed_at,identity_verified_at) VALUES($1,$2,'Synthetic station','HT','station','active',18.5,-72.3,NOW(),NOW())",[id,user]);
   await query('INSERT INTO oxsteed_mail_boxes(id,user_id,station_id) VALUES($1,$2,$3)',[box,other,otherSid]);
   await query("UPDATE logistics_parcel_config SET value='true'::jsonb WHERE key IN ('enabled','station_parcels_enabled','mail_boxes_enabled')");
   await query("UPDATE logistics_parcel_config SET value='7'::jsonb WHERE key='storage_free_days'");
   await query("UPDATE logistics_parcel_config SET value='30'::jsonb WHERE key='storage_hold_days'");
   await query("UPDATE oxsteed_mail_capabilities SET enabled=TRUE,approved_at=NOW(),approved_by=$1,readiness_ref='SYNTHETIC-STATION' WHERE capability_key='stationOps'",[admin]);
 },30000);
 afterAll(async()=>{if(pool)await pool.end();});
 test('only operator can propose, only independently authorized admin approves actual slots',async()=>{
   expect((await station.listStations(owner)).stations.map(s=>s.id)).toContain(sid);
   await expect(station.desk(req({userId:other}))).rejects.toMatchObject({status:404});
   const p=await station.propose(req({revision:0,slotCodes:['R1/S1/01','R1/S1/02'],readinessAttested:true}));
   expect((await station.desk(req())).capacity).toBe(0);
   expect(await station.propose(req({revision:0,slotCodes:['R1/S1/02','R1/S1/01'],readinessAttested:true}))).toMatchObject({replayed:true,proposalId:p.proposalId});
   await expect(station.decide(req({proposalId:p.proposalId,approve:true,readinessVerified:true}))).rejects.toMatchObject({status:403});
   expect((await station.listProposals({userId:admin})).proposals.some(x=>x.id===p.proposalId)).toBe(true);
   await station.decide(req({userId:admin,proposalId:p.proposalId,approve:true,readinessVerified:true}));
   const desk=await station.desk(req());expect(desk.capacity).toBe(2);expect(desk.occupied).toBe(0);
   [slot1,slot2]=desk.slots.map(s=>s.id);
 });
 test('canonical custody required; competing placements serialize and same retry replays',async()=>{
   parcel=await createParcel();second=await createParcel();const expected=await createParcel('created');
   await expect(station.place(req({shipmentId:expected,slotId:slot1}))).rejects.toMatchObject({code:'mail_station_not_in_custody'});
   await expect(station.place(req({stationId:otherSid,userId:other,shipmentId:parcel,slotId:slot1}))).rejects.toMatchObject({code:'mail_station_not_in_custody'});
   const outcomes=await Promise.allSettled([station.place(req({shipmentId:parcel,slotId:slot1})),station.place(req({shipmentId:second,slotId:slot1}))]);
   expect(outcomes.filter(x=>x.status==='fulfilled')).toHaveLength(1);expect(outcomes.filter(x=>x.status==='rejected')[0].reason.code).toBe('mail_station_occupied_slot');
   if(outcomes[1].status==='fulfilled')[parcel,second]=[second,parcel];
   placement=outcomes.find(x=>x.status==='fulfilled').value.placementId;
   expect(await station.place(req({shipmentId:parcel,slotId:slot1}))).toMatchObject({placementId:placement,replayed:true});
   const desk=await station.desk(req());expect(desk.occupied).toBe(1);expect(desk.queue.find(x=>x.id===expected).queue).toBe('intake');
 });
 test('physical missing observation does not change custody; occupied slot cannot be removed',async()=>{
   await station.observe(req({placementId:placement,state:'missing'}));
   expect((await station.desk(req())).slots.find(s=>s.id===slot1).observed_state).toBe('missing');
   expect((await query('SELECT status FROM logistics_shipments WHERE id=$1',[parcel])).rows[0].status).toBe('dropped_off');
   await expect(station.release(req({placementId:placement,physicalRemovalConfirmed:true}))).rejects.toMatchObject({code:'mail_station_still_in_custody'});
   const p=await station.propose(req({revision:1,slotCodes:['R1/S1/02'],readinessAttested:true}));
   await expect(station.decide(req({userId:admin,proposalId:p.proposalId,approve:true,readinessVerified:true}))).rejects.toMatchObject({code:'mail_station_occupied_slot'});
   await station.decide(req({userId:admin,proposalId:p.proposalId,approve:false}));
 });
 test('existing custody operations continue while new activation paused; relocation requires current placement',async()=>{
   await query("UPDATE oxsteed_mail_capabilities SET enabled=FALSE WHERE capability_key='stationOps'");
   await expect(station.propose(req({revision:2,slotCodes:['R1/S1/01'],readinessAttested:true}))).rejects.toMatchObject({code:'mail_capability_unavailable'});
   await expect(station.place(req({shipmentId:parcel,slotId:slot2}))).rejects.toMatchObject({code:'mail_station_revision_conflict'});
   const moved=await station.place(req({shipmentId:parcel,slotId:slot2,currentPlacementId:placement}));
   expect((await station.desk(req())).releases[0].release_reason).toBe('relocated');
   placement=moved.placementId;
 });
 test('release refuses unknown custody exit, confirms actual event and never updates canonical shipment',async()=>{
   await query("UPDATE logistics_shipments SET status='in_transit' WHERE id=$1",[parcel]);
   await expect(station.release(req({placementId:placement,physicalRemovalConfirmed:true}))).rejects.toMatchObject({code:'mail_station_custody_evidence_missing'});
   await query("INSERT INTO logistics_custody_events(shipment_id,event_type,actor_user_id,actor_role,station_id) VALUES($1,'dispatched',$2,'origin_station',$3)",[parcel,owner,sid]);
   await expect(station.release(req({placementId:placement,physicalRemovalConfirmed:false}))).rejects.toMatchObject({status:400});
   const before=(await query('SELECT status,escrow_state,total_minor FROM logistics_shipments WHERE id=$1',[parcel])).rows[0];
   expect(await station.release(req({placementId:placement,physicalRemovalConfirmed:true}))).toEqual({released:true});
   expect(await station.release(req({placementId:placement,physicalRemovalConfirmed:true}))).toEqual({released:true,replayed:true});
   expect((await query('SELECT status,escrow_state,total_minor FROM logistics_shipments WHERE id=$1',[parcel])).rows[0]).toEqual(before);
   const desk=await station.desk(req());expect(desk.occupied).toBe(0);expect(desk.releases[0].exit_event).toBe('dispatched');
 });
 test('actual canonical USD wallet debit, enrolled carrier payable, exact journal entries, and pre-receipt refund',async()=>{
   const credit=require('../services/oxsteedCreditService'),intl=require('../services/oxsteedMailInternationalService'),settlement=require('../services/oxsteedMailSettlementService');
   const registry=require('../services/access/featureRegistry');
   const code='NATIVE_'+uuid().replace(/-/g,'').slice(0,10).toUpperCase(),env='OXSTEED_MAIL_CARRIER_'+code+'_HMAC_SECRET',original=process.env[env];
   process.env[env]='a'.repeat(64);
   try{
     await query("UPDATE users SET didit_status='verified',didit_verified_at=now(),didit_document_country='US',country='US' WHERE id=$1",[other]);
     await query("INSERT INTO feature_flags(key,is_enabled) VALUES('oxsteed_credit_enabled',true) ON CONFLICT(key) DO UPDATE SET is_enabled=true");
     // Disposable fixture only. Real wallet feature, verified country,
     // rail freeze, participant, agreement and canonical ledger remain live.
     await query("UPDATE platform_features SET access_level='invite_only' WHERE key='creditWallet'");
     await query("UPDATE platform_sectors SET access_level='public' WHERE key='oxsteed_credit'");
     await query("INSERT INTO platform_feature_grants(feature_key,user_id,source,granted_by) VALUES('creditWallet',$1,'admin',$2)",[other,admin]);
     registry.invalidate();registry.invalidateUser(other);
     await query("UPDATE oxsteed_mail_capabilities SET enabled=true,approved_at=now(),approved_by=$1,readiness_ref='SYNTHETIC-INTERNATIONAL' WHERE capability_key='international'",[admin]);
     const {rows:[business]}=await query("INSERT INTO businesses(user_id,business_name) VALUES($1,'Synthetic forwarding partner') RETURNING id",[owner]);
     const {rows:[partner]}=await query("INSERT INTO oxsteed_credit_partners(restaurant_id,business_id,status,settlement_currency_code,created_by) VALUES(NULL,$1,'active','USD',$2) RETURNING id",[business.id,admin]);
     await query("INSERT INTO oxsteed_credit_partner_agreements(partner_id,version,status,starts_at,allowed_order_types,allowed_categories,created_by,approved_by) VALUES($1,1,'active',now()-interval '1 day','{logistics}','{}',$2,$2)",[partner.id,admin]);
     await query("INSERT INTO credit_participants(partner_id,participant_type,business_id,status,didit_verified,didit_verified_at,allowed_surfaces) VALUES($1,'logistics',$2,'active',true,now(),'{logistics}')",[partner.id,business.id]);
     await credit.adjustCustomerCredit({customerId:other,amountCents:10000,currencyCode:'USD',direction:'credit',idempotencyKey:'native-mail-fund:'+uuid(),actorType:'admin',actorUserId:admin,reason:'Isolated synthetic test funding',referenceId:'native-mail-fund'});
     const carrier=await intl.createCarrier({actor:admin,code,name:'Synthetic forwarding carrier',carrierUserId:owner});
     await intl.setCarrierStatus({actor:admin,id:carrier.id,active:true});
     const route=await intl.createRoute({actor:admin,carrierId:carrier.id,originCountry:'US',facilityName:'Synthetic facility',facilityAddress:'Synthetic address',entryStationId:sid,baseMinor:100,perKgMinor:101,insuranceBps:0,maxWeightGrams:1000,maxValueMinor:1000});
     await intl.setRouteStatus({actor:admin,id:route.id,active:true});
     await intl.assign({userId:other,routeId:route.id,revision:0});
     await settlement.configure({actor:admin,carrierId:carrier.id,revision:0,mode:'credit',enabled:true,payeeBusinessId:business.id,readinessRef:'NATIVE-REVIEW',confirmed:true});
     const {rows:[acl]}=await query("SELECT count(*)::int AS exposed FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND a.grantee=0",[['oxsteed_mail_settlement_policies','oxsteed_mail_forward_payments','oxsteed_mail_payment_events']]);
     expect(acl.exposed).toBe(0);
     const q=await intl.quote({userId:other,requestKey:uuid(),weightGrams:500,category:'general',declaredMinor:1000,insured:false,prohibitedAttested:true});
     expect(q).toMatchObject({settlementManaged:true,totalMinor:151});
     await intl.accept({userId:other,id:q.id,totalMinor:q.totalMinor});
     const balance=async(type,id)=>Number((await query("SELECT balance_cents FROM oxsteed_credit_accounts WHERE account_type=$1 AND currency_code='USD' AND "+(type==='customer_wallet'?'customer_id':'partner_id')+"=$2",[type,id])).rows[0]?.balance_cents||0);
     const walletBefore=await balance('customer_wallet',other),partnerBefore=await balance('partner_payable',partner.id);
     const express=require('express'),request=require('supertest'),app=express();
     app.use(express.json());app.use('/api/parcels/mail/international',require('../routes/oxsteedMailInternational'));app.use(require('../middleware/errorHandler').errorHandler);
     const path='/api/parcels/mail/international/manifests/'+q.id;
     const pay={totalMinor:q.totalMinor,currency:'USD',confirmed:true};
     const post=(kind,actor,body,impersonated=false)=>request(app).post(path+'/'+kind).set('x-mail-fixture-actor',actor).set('x-mail-fixture-impersonated',impersonated?'yes':'no').send(body);
     expect((await request(app).post(path+'/pay').send(pay)).status).toBe(401);
     expect((await post('pay',other,pay)).status).toBe(403);
     await query('UPDATE users SET email_verified=true WHERE id=$1',[other]);
     expect((await post('pay',other,pay)).status).toBe(403); // terms missing
     await require('./helpers/currentConsents').acceptCurrentConsents(db,other);
     expect((await post('pay',other,pay,true)).status).toBe(403);
     await expect(settlement.pay({...pay,userId:owner,id:q.id})).rejects.toThrow();
     await query('UPDATE users SET is_restricted=true WHERE id=$1',[other]);
     expect((await post('pay',other,pay)).status).toBe(403);
     await query('UPDATE users SET is_restricted=false WHERE id=$1',[other]);
     const responses=await Promise.all([post('pay',other,pay),post('pay',other,pay)]);
     expect(responses.map(r=>r.status)).toEqual([200,200]);
     const results=responses.map(r=>r.body);
     expect(results[0]).toMatchObject({state:'credit_paid',purchaseId:expect.any(String)});
     expect(results[1].purchaseId).toBe(results[0].purchaseId);
     expect(await balance('customer_wallet',other)).toBe(walletBefore-q.totalMinor);
     expect(await balance('partner_payable',partner.id)).toBe(partnerBefore+q.totalMinor);
     const {rows:entries}=await query("SELECT entry_side,amount_cents FROM oxsteed_credit_transaction_entries WHERE transaction_id=$1 ORDER BY entry_side",[results[0].purchaseId]);
     expect(entries.map(e=>[e.entry_side,Number(e.amount_cents)])).toEqual([['credit',q.totalMinor],['debit',q.totalMinor]]);
     const cancelledResponse=await post('cancel',other,{confirmed:true});expect(cancelledResponse.status).toBe(200);const cancelled=cancelledResponse.body;
     expect(cancelled).toMatchObject({manifestStatus:'cancelled',payment:{state:'credit_refunded',refundId:expect.any(String)}});
     // The holder authorizes cancellation; the canonical refund service
     // moves carrier payable back to the original wallet as system, not
     // by pretending the holder owns the debited carrier account.
     const {rows:[refund]}=await query('SELECT actor_type,actor_user_id,reference_type,reference_id,metadata FROM oxsteed_credit_transactions WHERE id=$1',[cancelled.payment.refundId]);
     expect(refund).toMatchObject({actor_type:'system',actor_user_id:null,reference_type:'oxsteed_credit_purchase',reference_id:results[0].purchaseId,metadata:{mailForwardManifestId:q.id,customerConfirmedCancellation:true}});
     expect((await settlement.cancel({userId:other,id:q.id,confirmed:true})).payment.refundId).toBe(cancelled.payment.refundId);
     expect(await balance('customer_wallet',other)).toBe(walletBefore);
     expect(await balance('partner_payable',partner.id)).toBe(partnerBefore);
   }finally{if(original===undefined)delete process.env[env];else process.env[env]=original;}
 },60000);

});
