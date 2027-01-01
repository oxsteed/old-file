'use strict';
// OxSteed Logistics parcel DB suite (approved spec 2026-12-15,
// section 17). Escrow hold, custody chain, proof of delivery
// release, recipient-pays, cash refusal, claims pool cap.
// Runs where STATEMENT_TEST_DATABASE_URL points at the migrated
// disposable database; STATEMENT_REQUIRE_DB_TESTS=true makes a
// missing URL a hard failure instead of a silent skip.
jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');
// Ordinary existing cases continue to exercise the actual literal-OFF path.
// Only the dedicated outcome cohort switches its exact source in a VM.
let mockClaimOutcomeEnabled=false;
jest.mock('../services/parcelClaimOutcomeGuard',()=>{
  const actual=jest.requireActual('../services/parcelClaimOutcomeGuard');
  const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
  const source=fs.readFileSync(path.join(__dirname,'../services/parcelClaimOutcomeGuard.js'),'utf8');
  if(source.split('const ENABLED = false;').length!==2)throw Error('Claim outcome literal changed');
  const module={exports:{}};
  vm.runInNewContext(source.replace('const ENABLED = false;','const ENABLED = true;'),{module,exports:module.exports});
  const strict=module.exports;
  return {...actual,enabled:()=>mockClaimOutcomeEnabled?strict.enabled():actual.enabled(),
    pendingPredicate:()=>mockClaimOutcomeEnabled?strict.pendingPredicate():actual.pendingPredicate()};
});

// Real route handlers, synthetic identity only; no credentials or providers.
jest.mock('../middleware/auth',()=>({authenticate:(req,res,next)=>{
  const actor=req.get('x-mail-fixture-actor');
  if(!actor)return res.sendStatus(401);
  req.user={id:actor,role:'customer'};
  req.isImpersonated=req.get('x-mail-fixture-impersonated')==='yes';
  next();
}}));
jest.mock('../middleware/rateLimiter',()=>({strictLimiter:(_q,_s,n)=>n(),authenticatedLimiter:(_q,_s,n)=>n(),paymentsLimiter:(_q,_s,n)=>n()}));


const TEST_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';
if (!TEST_URL && process.env.STATEMENT_REQUIRE_DB_TESTS === 'true') {
  throw new Error('STATEMENT_TEST_DATABASE_URL is required when STATEMENT_REQUIRE_DB_TESTS=true');
}
const valid = (() => {
  try {
    const u = new URL(TEST_URL);
    return u.protocol.startsWith('postgres')
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (TEST_URL && !valid && process.env.STATEMENT_REQUIRE_DB_TESTS === 'true') {
  throw new Error('STATEMENT_TEST_DATABASE_URL must be the loopback credit_statement_test database');
}
const describeDb = valid ? describe : describe.skip;
if (valid) process.env.DATABASE_URL = TEST_URL;
process.env.OXSTEED_CREDIT_MAX_TOTAL_ISSUANCE_CENTS = '100000000';
process.env.OXSTEED_CREDIT_MAX_CUSTOMER_BALANCE_CENTS = '10000000';

describeDb('oxsteed logistics parcels', () => {
  jest.setTimeout(60000);
  let pool; let svc; let credit; let cashback;
  let sender; let recipient; let driver; let admin; let originOwner; let destOwner;
  let originStation; let destStation; let priorRail;
  const tag = `lx${Date.now()}`;

  const balance = async (uid) => {
    const { rows } = await pool.query(
      `SELECT balance_cents FROM oxsteed_credit_accounts
        WHERE account_type='customer_wallet' AND customer_id=$1 AND currency_code='EUR'`,
      [uid]);
    return rows[0] ? Number(rows[0].balance_cents) : 0;
  };
  const seed = (uid, amount, key) => credit.loadCustomerCredit({
    customerId: uid, amountCents: amount, currencyCode: 'EUR',
    idempotencyKey: `${tag}-${key}`, actorUserId: admin,
    reason: 'Test seed', referenceType: 'test_seed', referenceId: tag,
  });

  beforeAll(async () => {
    pool = require('../db');
    svc = require('../services/oxsteedLogisticsService');
    credit = require('../services/oxsteedCreditService');
    cashback = require('../services/creditCashbackService');
    const flag = await pool.query(
      `SELECT is_enabled FROM feature_flags WHERE key='oxsteed_credit_enabled'`);
    priorRail = flag.rows[0] ? flag.rows[0].is_enabled : null;
    await pool.query(
      `INSERT INTO feature_flags (key, is_enabled) VALUES ('oxsteed_credit_enabled', TRUE)
       ON CONFLICT (key) DO UPDATE SET is_enabled=TRUE`);
    await cashback.setConfig({ key: 'enabled', value: true, actorUserId: null });
    const mk = async (name, role = 'customer') => {
      const { rows } = await pool.query(
        `INSERT INTO users (email, password_hash, first_name, last_name, role)
         VALUES ($1,'x',$2,'Test',$3) RETURNING id`,
        [`${tag}-${name}@example.invalid`, name, role]);
      return rows[0].id;
    };
    sender = await mk('sender'); recipient = await mk('recipient');
    driver = await mk('driver'); admin = await mk('admin', 'admin');
    originOwner = await mk('origin'); destOwner = await mk('dest');
    process.env.OXSTEED_CREDIT_SERVICE_ADMIN_ID = admin;
    const mkStation = async (owner, name, lat, lon) => {
      const { rows } = await pool.query(
        `INSERT INTO credit_stations
           (owner_user_id, name, country_code, latitude, longitude, status)
         VALUES ($1,$2,'HT',$3,$4,'active') RETURNING id`,
        [owner, `${tag} ${name}`, lat, lon]);
      return rows[0].id;
    };
    originStation = await mkStation(originOwner, 'Port-au-Prince', 18.54, -72.34);
    destStation = await mkStation(destOwner, 'Cap-Haitien', 19.76, -72.20);
    await seed(sender, 100000, 'seed-sender');
    await seed(recipient, 100000, 'seed-recipient');
    await seed(driver, 100000, 'seed-driver');
    // Admin-posted FX: EUR quotes convert from USD bands at 0.92.
    await pool.query(
      `INSERT INTO credit_station_fx_rates
         (base_currency, quote_currency, rate_micros, spread_bps, updated_by)
       VALUES ('USD','EUR',920000,0,$1)
       ON CONFLICT (base_currency, quote_currency)
       DO UPDATE SET rate_micros = 920000, spread_bps = 0`, [admin]);
    // Driver bond is a real wallet hold, debited at registration.
    const driverBeforeBond = await balance(driver);
    const reg = await svc.registerDriver({
      userId: driver, vehicleType: 'moto', bondMinor: 90000, bondCurrency: 'EUR',
    });
    expect(reg.driver.bond_minor).toBe(90000);
    expect(await balance(driver)).toBe(driverBeforeBond - 90000);
  });
  afterAll(async () => {
    if (!pool) return;
    try {
      if (priorRail !== null) {
        await pool.query(
          `UPDATE feature_flags SET is_enabled=$1 WHERE key='oxsteed_credit_enabled'`,
          [priorRail]);
      }
    } finally {
      await pool.end();
    }
  });

  const create = (key, extra = {}) => svc.createShipment({
    senderUserId: sender, recipientUserId: recipient,
    recipientName: 'Recipient Test', recipientPhone: '+50900000000',
    originStationId: originStation, destStationId: destStation,
    weightGrams: 2000, declaredValueMinor: 10000,
    contentsCategory: 'general', prohibitedAttested: true, currency: 'EUR',
    idempotencyKey: `${tag}-${key}`, ...extra,
  });

  const toDest = async (shipmentId) => {
    await svc.intake({ shipmentId, userId: originOwner });
    await svc.driverAccept({ shipmentId, userId: driver });
    await svc.confirmHandoff({ shipmentId, userId: originOwner });
    await svc.arriveDest({ shipmentId, userId: driver });
    await svc.confirmHandoff({ shipmentId, userId: destOwner });
  };
  const codeFor = async (shipmentId) => {
    const issued = await svc.issuePickupCode({ shipmentId, userId: recipient });
    return issued.pickupCode;
  };

  test('OxSteed Mail address uses mounted canonical parcel flow, immutable Station, real escrow and recipient-only pickup',async()=>{
    const express=require('express'),request=require('supertest');
    const app=express();app.use(express.json());app.use('/api/parcels',require('../routes/oxsteedLogistics'));app.use(require('../middleware/errorHandler').errorHandler);
    const as=(verb,path,actor,body)=>{let r=request(app)[verb]('/api/parcels'+path).set('x-mail-fixture-actor',actor);return body?r.send(body):r;};
    await pool.query("UPDATE credit_stations SET training_completed_at=NOW(),identity_verified_at=NOW() WHERE id=ANY($1::uuid[])",[[originStation,destStation]]);
    expect((await request(app).get('/api/parcels/mail/box')).status).toBe(401);
    expect((await as('get','/mail/box',sender)).body.box).toBeNull();
    const start=await as('put','/mail/box',recipient,{stationId:destStation,revision:0,userId:sender});
    expect(start.status).toBe(200);
    const box=start.body.box;
    expect(box.code).toMatch(/^OXB-[A-F0-9]{32}$/);
    expect(box).toMatchObject({revision:1,station:{id:destStation},available:true});
    expect(JSON.stringify(box)).not.toContain(recipient);
    expect((await as('get','/mail/box',sender)).body.box).toBeNull();
    expect((await request(app).put('/api/parcels/mail/box').set('x-mail-fixture-actor',recipient).set('x-mail-fixture-impersonated','yes').send({stationId:originStation,revision:1})).status).toBe(403);
    const draft={mailBoxCode:box.code,originStationId:originStation,weightGrams:1000,declaredValueMinor:0,contentsCategory:'general',currency:'EUR',prohibitedAttested:true,recipientUserId:driver,recipientName:'Forged',recipientPhone:'000',destStationId:originStation};
    expect((await as('post','/quote',recipient,draft)).status).toBe(404);
    expect((await as('post','/quote',sender,{...draft,serviceType:'diaspora_barrel'})).status).toBe(409);
    const quoted=await as('post','/quote',sender,draft);
    expect(quoted.status).toBe(200);const q=quoted.body.quote;
    expect(q.mailBox).toMatchObject({station:{id:destStation},revision:1});
    expect(q.storageFreeDays).toBe(7);
    expect(JSON.stringify(q)).not.toContain(recipient);
    const booking={...draft,mailBoxRevision:1,mailQuoteHash:q.mailBox.quoteHash,idempotencyKey:tag+'-mail-booking'};
    const before=await balance(sender);
    expect((await as('post','/shipments',sender,{...booking,mailQuoteHash:'a'.repeat(64)})).status).toBe(409);
    expect(await balance(sender)).toBe(before);
    // Same monetary quote but different physical intent cannot reuse the quote.
    expect((await as('post','/shipments',sender,{...booking,contentsCategory:'clothing'})).status).toBe(409);
    expect(await balance(sender)).toBe(before);
    const result=await as('post','/shipments',sender,booking);
    expect(result.status).toBe(201);const shipment=result.body.shipment;
    expect(shipment).toMatchObject({dest_station_id:destStation,mail_box_shipment:true,recipient_name:'OxSteed Box'});
    expect(shipment.recipient_user_id).toBeUndefined();expect(shipment.mail_box_id).toBeUndefined();
    expect(await balance(sender)).toBe(before-q.totalMinor);
    const {rows:[stored]}=await pool.query('SELECT recipient_user_id,recipient_phone,dest_station_id,mail_box_id FROM logistics_shipments WHERE id=$1',[shipment.id]);
    expect(stored).toMatchObject({recipient_user_id:recipient,recipient_phone:null,dest_station_id:destStation});
    expect(stored.mail_box_id).toBeTruthy();
    const moved=await as('put','/mail/box',recipient,{stationId:originStation,revision:1});
    expect(moved.body.box).toMatchObject({code:box.code,revision:2,station:{id:originStation}});
    expect((await as('put','/mail/box',recipient,{stationId:destStation,revision:1})).status).toBe(409);
    expect((await as('post','/shipments',sender,{...booking,idempotencyKey:tag+'-mail-stale'})).status).toBe(409);
    const replay=await as('post','/shipments',sender,booking);
    expect(replay.body).toMatchObject({replayed:true,shipment:{id:shipment.id,dest_station_id:destStation}});
    expect(await balance(sender)).toBe(before-q.totalMinor);
    const nextQuote=await as('post','/quote',sender,draft);
    expect(nextQuote.body.quote.mailBox).toMatchObject({station:{id:originStation},revision:2});
    for(const actor of [sender,recipient,originOwner,destOwner]){
      const mine=(await as('get','/shipments/mine',actor)).body.shipments.find(s=>s.id===shipment.id);
      expect(mine.mail_box_shipment).toBe(true);expect(mine.mail_box_id).toBeUndefined();
      if(actor!==recipient)expect(mine.recipient_user_id).toBeUndefined();
    }
    expect((await as('get','/shipments/'+shipment.id,admin)).status).toBe(404); // fixture admin actor has no admin role
    const publicTrack=(await request(app).get('/api/parcels/track/'+shipment.tracking_code)).body;
    expect(JSON.stringify(publicTrack)).not.toContain(recipient);expect(publicTrack.shipment.mail_box_id).toBeUndefined();
    expect((await as('post','/shipments/'+shipment.id+'/pickup-code',sender,{})).status).toBe(403);
    await toDest(shipment.id);
    await pool.query("UPDATE logistics_shipments SET arrived_dest_at=NOW()-INTERVAL '2 days' WHERE id=$1",[shipment.id]);
    await svc.setConfig({key:'storage_free_days',value:0,actorUserId:admin});
    await svc.setConfig({key:'storage_hold_days',value:1,actorUserId:admin});
    try{
      const oldTerms=(await as('get','/shipments/'+shipment.id,recipient)).body.shipment;
      expect(oldTerms).toMatchObject({storage_fee_due_minor:0,storage_hold_expired:false,dest_station_name:expect.stringContaining('Cap-Haitien')});
      expect((await as('get','/mail/box',recipient)).body.enabled).toBe(false);
      expect((await as('post','/quote',sender,draft)).status).toBe(503);
    }finally{
      await svc.setConfig({key:'storage_hold_days',value:q.storageHoldDays,actorUserId:admin});
      await svc.setConfig({key:'storage_free_days',value:q.storageFreeDays,actorUserId:admin});
    }
    const pin=(await as('post','/shipments/'+shipment.id+'/pickup-code',recipient,{})).body.pickupCode;
    expect(pin).toMatch(/^\d{6}$/);
    expect((await as('post','/shipments/'+shipment.id+'/deliver',originOwner,{pickupCode:pin})).status).toBe(403);
    const delivered=await as('post','/shipments/'+shipment.id+'/deliver',destOwner,{pickupCode:pin});
    expect(delivered.body.shipment).toMatchObject({status:'delivered',escrow_state:'released',dest_station_id:destStation});
    // Native keyset pagination: disposable cancelled fixtures carry no
    // ledger/custody events, and do not represent submitted physical parcels.
    const prefix=tag+'-mail-page-';
    await pool.query(`INSERT INTO logistics_shipments
      (tracking_code,sender_user_id,recipient_user_id,recipient_name,origin_station_id,dest_station_id,
       service_type,contents_category,weight_grams,currency,total_minor,payment_mode,escrow_state,status,
       pickup_code_hash,prohibited_attested,idempotency_key,mail_box_id,created_at)
      SELECT 'P'||substr(md5($2||n::text),1,20),s.sender_user_id,s.recipient_user_id,'OxSteed Box',
       s.origin_station_id,s.dest_station_id,'station_station','general',1000,'EUR',0,'credit_escrow','refunded','cancelled',
       s.pickup_code_hash,true,$2||n::text,s.mail_box_id,NOW()
      FROM logistics_shipments s CROSS JOIN generate_series(1,103) n WHERE s.id=$1`,[shipment.id,prefix]);
    try{
      const page1=(await as('get','/shipments/mine?mailRole=recipient',recipient)).body;
      expect(page1.shipments).toHaveLength(100);expect(page1.nextMailCursor).toBeTruthy();
      const page2=(await as('get','/shipments/mine?mailRole=recipient&cursor='+encodeURIComponent(page1.nextMailCursor),recipient)).body;
      expect(page2.shipments).toHaveLength(4);expect(page2.nextMailCursor).toBeNull();
      expect(new Set([...page1.shipments,...page2.shipments].map(s=>s.id)).size).toBe(104);
      expect((await as('get','/shipments/mine?mailRole=recipient',sender)).body.shipments).toHaveLength(0);
      expect((await as('get','/shipments/mine?mailRole=mail',driver)).body.shipments.map(s=>s.id)).toEqual([shipment.id]);
      expect((await as('get','/shipments/mine?mailRole=recipient&cursor=invalid',recipient)).status).toBe(400);
    }finally{await pool.query('DELETE FROM logistics_shipments WHERE sender_user_id=$1 AND idempotency_key LIKE $2',[sender,prefix+'%']);}
    await pool.query("UPDATE credit_stations SET status='suspended' WHERE id=$1",[originStation]);
    try{expect((await as('post','/quote',sender,draft)).status).toBe(409);expect((await as('get','/mail/box',recipient)).body.box.available).toBe(false);}
    finally{await pool.query("UPDATE credit_stations SET status='active' WHERE id=$1",[originStation]);}
    await svc.setConfig({key:'mail_boxes_enabled',value:false,actorUserId:admin});
    try{expect((await as('post','/quote',sender,draft)).status).toBe(503);expect((await as('get','/mail/box',recipient)).body.enabled).toBe(false);}
    finally{await svc.setConfig({key:'mail_boxes_enabled',value:true,actorUserId:admin});}
  });

  test('Mail address is closed when its owner is deleted; account deletion FK never restricts users',async()=>{
    const {rows:[u]}=await pool.query("INSERT INTO users(email,password_hash,first_name,last_name,role) VALUES($1,'x','Closed','Fixture','customer') RETURNING id",[tag+'-closed@example.invalid']);
    const mail=require('../services/oxsteedMailService');
    const box=(await mail.saveMine({userId:u.id,stationId:destStation,revision:0})).box;
    await pool.query('UPDATE users SET deleted_at=NOW() WHERE id=$1',[u.id]);
    await expect(mail.resolve(pool,{code:box.code,senderUserId:sender})).rejects.toMatchObject({code:'mail_box_unavailable'});
    const fk=await pool.query("SELECT confdeltype FROM pg_constraint WHERE conrelid='oxsteed_mail_boxes'::regclass AND confrelid='users'::regclass");
    expect(fk.rows).toHaveLength(2);
    expect(fk.rows.every(row=>row.confdeltype==='n')).toBe(true); // every user FK ON DELETE SET NULL
    await pool.query("UPDATE oxsteed_mail_boxes SET user_id=NULL WHERE user_id=$1",[u.id]);
    await expect(mail.resolve(pool,{code:box.code,senderUserId:sender})).rejects.toMatchObject({code:'mail_box_unavailable'});
  });
  test('business Mail enforces recipient consent, tenant scope, owner-only exact per-item payment and recurring drafts',async()=>{
    const express=require('express'),request=require('supertest'),{randomUUID}=require('crypto');
    const app=express();app.use(express.json());app.use('/api/parcels/mail/business',require('../middleware/auth').authenticate,require('../routes/oxsteedMailBusiness'));app.use(require('../middleware/errorHandler').errorHandler);
    const as=(verb,path,actor,body)=>{let r=request(app)[verb]('/api/parcels/mail/business'+path).set('x-mail-fixture-actor',actor);return body?r.send(body):r;};
    await pool.query("UPDATE credit_stations SET training_completed_at=NOW(),identity_verified_at=NOW() WHERE id=ANY($1::uuid[])",[[originStation,destStation]]);
    const original=(await pool.query("SELECT * FROM oxsteed_mail_capabilities WHERE capability_key='business'")).rows[0];
    await pool.query("UPDATE oxsteed_mail_capabilities SET enabled=true,approved_at=NOW(),readiness_ref='TEST-BUSINESS',approved_by=$1 WHERE capability_key='business'",[admin]);
    const b=(await pool.query("INSERT INTO businesses(user_id,business_name,is_active) VALUES($1,$2,true) RETURNING id",[recipient,tag+' receiving business'])).rows[0].id;
    const outgoing=(await pool.query("INSERT INTO businesses(user_id,business_name,is_active) VALUES($1,$2,true) RETURNING id",[sender,tag+' sending business'])).rows[0].id;
    const member=(await pool.query("INSERT INTO business_members(business_id,owner_id,member_id,role,invite_email,status) VALUES($1,$2,$3,'manager',$4,'active') RETURNING id",[b,recipient,driver,tag+'-driver@example.invalid'])).rows[0].id;
    await pool.query("INSERT INTO business_members(business_id,owner_id,member_id,role,invite_email,status) VALUES($1,$2,$3,'manager',$4,'active')",[outgoing,sender,driver,tag+'-driver2@example.invalid']);
    try{
      const before=await balance(sender);
      expect((await as('get','/'+b+'/box',sender)).status).toBe(404);
      expect((await as('put','/'+b+'/box',driver,{stationId:destStation,recipientUserId:driver,revision:0})).status).toBe(403);
      const saved=await as('put','/'+b+'/box',recipient,{stationId:destStation,recipientUserId:driver,revision:0});
      expect(saved.status).toBe(200);expect(saved.body.box.accepted).toBe(false);
      const draft={mailBoxCode:saved.body.box.code,originStationId:originStation,weightGrams:1000,declaredValueMinor:0,currency:'EUR',contentsCategory:'general'};
      await expect(svc.quote(draft,sender)).rejects.toMatchObject({code:'mail_box_unavailable'});
      expect((await as('post','/'+b+'/box/accept',recipient,{revision:saved.body.box.revision})).status).toBe(404);
      expect((await as('post','/'+b+'/box/accept',driver,{revision:saved.body.box.revision})).body.box.accepted).toBe(true);
      const q=await svc.quote(draft,sender);expect(q.mailBox.station.id).toBe(destStation);expect(JSON.stringify(q)).not.toContain(driver);
      const id=randomUUID(),input={kind:'bulk',requestId:id,items:[draft,draft]};
      expect((await as('post','/'+outgoing+'/batches',driver,input)).status).toBe(201);
      expect((await as('post','/'+outgoing+'/batches',driver,input)).body.replayed).toBe(true);
      expect((await as('post','/'+outgoing+'/batches',driver,{...input,items:[{...draft,weightGrams:2000}]})).status).toBe(409);
      expect((await as('get','/'+outgoing+'/batches',recipient)).status).toBe(404);
      const batch=(await as('get','/'+outgoing+'/batches',sender)).body.batches.find(x=>x.id===id);
      expect(batch.items).toHaveLength(2);
      const first=batch.items[0],second=batch.items[1];
      const quote=(await as('post','/'+outgoing+'/items/'+first.id+'/quote',driver,{})).body.quote;
      expect(quote.totalMinor).toBe(q.totalMinor);expect(await balance(sender)).toBe(before);
      const approve={itemId:first.id,confirmed:true,prohibitedAttested:true,totalMinor:quote.totalMinor,currency:quote.currency,quoteHash:quote.mailBox.quoteHash};
      expect((await as('post','/'+outgoing+'/submit',driver,{approvals:[approve]})).status).toBe(403);
      expect((await as('post','/'+outgoing+'/submit',sender,{approvals:[{...approve,totalMinor:approve.totalMinor+1}]})).body.results[0].status).toBe('rejected');
      expect(await balance(sender)).toBe(before);
      const submitted=await as('post','/'+outgoing+'/submit',sender,{approvals:[approve,{...approve,itemId:second.id}]});
      expect(submitted.status).toBe(200);
      expect(submitted.body.results.map(r=>r.status)).toEqual(['submitted','rejected']);
      expect(await balance(sender)).toBe(before-quote.totalMinor);
      const replay=await as('post','/'+outgoing+'/submit',sender,{approvals:[approve]});
      expect(replay.body.results[0]).toMatchObject({shipmentId:submitted.body.results[0].shipmentId,replayed:true});
      expect(await balance(sender)).toBe(before-quote.totalMinor);
      const shipment=(await pool.query('SELECT recipient_user_id,dest_station_id FROM logistics_shipments WHERE id=$1',[submitted.body.results[0].shipmentId])).rows[0];
      expect(shipment).toMatchObject({recipient_user_id:driver,dest_station_id:destStation});
      const start=new Date(Date.now()+86400000).toISOString().slice(0,10),planId=randomUUID();
      expect((await as('post','/'+outgoing+'/batches',sender,{kind:'recurring',requestId:planId,confirmed:true,plan:{draft,start,intervalDays:7,count:3}})).status).toBe(201);
      const plan=(await as('get','/'+outgoing+'/batches',sender)).body.batches.find(x=>x.id===planId);
      expect(plan.items).toHaveLength(3);expect(plan.items[0].scheduled_on).toBe(start);
      const plannedQuote=(await as('post','/'+outgoing+'/items/'+plan.items[0].id+'/quote',sender,{})).body.quote;
      expect((await as('post','/'+outgoing+'/submit',sender,{approvals:[{...approve,itemId:plan.items[0].id,totalMinor:plannedQuote.totalMinor,quoteHash:plannedQuote.mailBox.quoteHash}]})).body.results[0].code).toBe('mail_business_not_due');
      expect(await balance(sender)).toBe(before-quote.totalMinor);
      await pool.query("UPDATE business_members SET status='revoked' WHERE id=$1",[member]);
      await expect(svc.quote(draft,sender)).rejects.toMatchObject({code:'mail_box_unavailable'});
    }finally{await pool.query("UPDATE oxsteed_mail_capabilities SET enabled=$1,approved_at=$2,readiness_ref=$3,approved_by=$4 WHERE capability_key='business'",[original.enabled,original.approved_at,original.readiness_ref,original.approved_by]);}
  });

  test('Mail gated sealed letter, express and scheduled private delivery use canonical custody and exact funding',async()=>{
    const express=require('express'),request=require('supertest');
    const app=express();app.use(express.json());app.use('/api/parcels',require('../routes/oxsteedLogistics'));app.use('/api/parcels/mail/delivery',require('../routes/oxsteedMailDelivery'));app.use(require('../middleware/errorHandler').errorHandler);
    const as=(verb,path,actor,body)=>{let r=request(app)[verb]('/api/parcels'+path).set('x-mail-fixture-actor',actor);return body?r.send(body):r;};
    const mail=require('../services/oxsteedMailService'),delivery=require('../services/oxsteedMailDeliveryService');
    const keys=['letters','express','home','community'];
    const {rows:prior}=await pool.query('SELECT * FROM oxsteed_mail_capabilities WHERE capability_key=ANY($1::text[])',[keys]);
    const turn=async(key,enabled)=>pool.query("UPDATE oxsteed_mail_capabilities SET enabled=$2,revision=revision+1,approved_at=NOW(),approved_by=$3,readiness_ref='SYNTHETIC-NATIVE' WHERE capability_key=$1",[key,enabled,admin]);
    const box0=(await mail.getMine(recipient)).box;
    const box=(await mail.saveMine({userId:recipient,stationId:destStation,revision:box0.revision})).box;
    const draft={mailBoxCode:box.code,originStationId:originStation,weightGrams:100,declaredValueMinor:0,contentsCategory:'general',currency:'EUR',prohibitedAttested:true};
    const letter={...draft,mailProduct:'letter',contentsCategory:'documents',weightGrams:40,insurance:false,sealedAttested:true,urgency:'urgent'};
    await pool.query("UPDATE users SET role='super_admin' WHERE id=$1",[admin]);
    try{
      await turn('letters',false);await turn('express',false);await turn('home',false);await turn('community',false);
      expect((await as('post','/quote',sender,letter)).status).toBe(409);
      await turn('letters',true);
      expect((await as('post','/quote',sender,letter)).status).toBe(409);
      await turn('express',true);
      expect((await as('post','/quote',sender,{...letter,sealedAttested:false})).status).toBe(400);
      const quoted=(await as('post','/quote',sender,letter)).body.quote;
      expect(quoted.mailProduct).toBe('letter');expect(quoted.urgencyMinor).toBeGreaterThan(0);
      const before=await balance(sender);
      const l=(await as('post','/shipments',sender,{...letter,mailBoxRevision:box.revision,mailQuoteHash:quoted.mailBox.quoteHash,idempotencyKey:tag+'-sealed'})).body.shipment;
      expect(l.mail_product).toBe('letter');expect(await balance(sender)).toBe(before-quoted.totalMinor);
      await turn('letters',false);await turn('express',false); // accepted obligation remains serviceable
      const noSeal=await as('post','/shipments/'+l.id+'/intake',originOwner,{});
      expect(noSeal.status).toBe(400);expect(noSeal.body.code).toBe('mail_seal_required');
      await svc.intake({shipmentId:l.id,userId:originOwner,sealedIntact:true,note:'private fixture content must not persist'});
      await svc.driverAccept({shipmentId:l.id,userId:driver});
      await expect(svc.confirmHandoff({shipmentId:l.id,userId:originOwner})).rejects.toMatchObject({code:'mail_seal_required'});
      await svc.confirmHandoff({shipmentId:l.id,userId:originOwner,sealedIntact:true});await svc.arriveDest({shipmentId:l.id,userId:driver});await svc.confirmHandoff({shipmentId:l.id,userId:destOwner,sealedIntact:true});
      const letterPin=await codeFor(l.id);
      await expect(svc.deliver({shipmentId:l.id,userId:destOwner,pickupCode:letterPin})).rejects.toMatchObject({code:'mail_seal_required'});
      await svc.deliver({shipmentId:l.id,userId:destOwner,pickupCode:letterPin,sealedIntact:true});
      const notes=await pool.query('SELECT note FROM logistics_custody_events WHERE shipment_id=$1',[l.id]);
      expect(JSON.stringify(notes.rows)).not.toContain('private fixture content');
      expect((await as('post','/quote',sender,{...draft,mailDeliveryMode:'home'})).status).toBe(409);
      await turn('home',true);await turn('community',true);
      const now=Date.now(),schedule={stationId:destStation,startsAt:new Date(now+600000).toISOString(),endsAt:new Date(now+1800000).toISOString(),bookingClosesAt:new Date(now+300000).toISOString(),feeUsdMinor:100,maxWeightGrams:1000,capacity:1,radiusMeters:3000};
      const {route}=await delivery.adminCreateRoute(admin,{...schedule,mode:'home'});
      const {route:community}=await delivery.adminCreateRoute(admin,{...schedule,mode:'community',communityPoint:{latitude:19.76,longitude:-72.20,landmark:'Synthetic community meeting point'}});
      expect((await as('get','/mail/delivery/routes',recipient)).body.routes.map(r=>r.id)).toEqual(expect.arrayContaining([route.id,community.id]));
      const home={latitude:19.76,longitude:-72.20,landmark:'PRIVATE HOME FIXTURE'};
      const pref=(await as('get','/mail/delivery/preference',recipient)).body;
      expect((await as('put','/mail/delivery/preference',recipient,{revision:pref.revision,routeId:route.id,feeUsdMinor:100,consent:false,destination:home})).status).toBe(400);
      expect((await as('put','/mail/delivery/preference',recipient,{revision:pref.revision,routeId:route.id,feeUsdMinor:100,consent:true,destination:{...home,latitude:0}})).status).toBe(409);
      expect((await as('put','/mail/delivery/preference',recipient,{revision:pref.revision,routeId:route.id,feeUsdMinor:100,consent:true,destination:home})).status).toBe(200);
      const hd={...draft,mailDeliveryMode:'home'};
      const q=(await as('post','/quote',sender,hd)).body.quote;
      expect(q.mailDeliveryMinor).toBe(92);expect(JSON.stringify(q)).not.toContain(home.landmark);
      const h=(await as('post','/shipments',sender,{...hd,mailBoxRevision:box.revision,mailQuoteHash:q.mailBox.quoteHash,idempotencyKey:tag+'-home'})).body.shipment;
      expect(h.mail_delivery_mode).toBe('home');expect(h.mail_destination).toBeUndefined();expect(h.mail_destination_ciphertext).toBeUndefined();
      const stored=await pool.query('SELECT mail_destination_ciphertext FROM logistics_shipments WHERE id=$1',[h.id]);
      expect(stored.rows[0].mail_destination_ciphertext).toMatch(/^v2\./);expect(stored.rows[0].mail_destination_ciphertext).not.toContain(home.landmark);
      expect((await as('post','/quote',sender,hd)).status).toBe(409); // capacity exhausted
      await toDest(h.id);await expect(svc.outForDelivery({shipmentId:h.id,userId:destOwner})).rejects.toMatchObject({code:'mail_route_not_active'});
      expect((await svc.getShipment({shipmentId:h.id,userId:driver})).shipment.mail_destination).toBeUndefined();
      const homePin=await codeFor(h.id);
      await expect(svc.deliver({shipmentId:h.id,userId:destOwner,pickupCode:homePin})).rejects.toMatchObject({code:'mail_delivery_driver_required'});
      await delivery.adminCloseRoute(admin,route.id);await turn('home',false);
      const clock=jest.spyOn(Date,'now').mockReturnValue(now+700000);
      try{await svc.outForDelivery({shipmentId:h.id,userId:destOwner});await svc.confirmHandoff({shipmentId:h.id,userId:driver});}
      finally{clock.mockRestore();}
      expect((await svc.getShipment({shipmentId:h.id,userId:driver})).shipment.mail_destination).toEqual(home);
      expect((await svc.getShipment({shipmentId:h.id,userId:sender})).shipment.mail_destination).toBeUndefined();
      expect((await svc.deliver({shipmentId:h.id,userId:driver,pickupCode:homePin})).shipment.status).toBe('delivered');
      expect((await svc.getShipment({shipmentId:h.id,userId:driver})).shipment.mail_destination).toBeUndefined();
      const p2=(await delivery.getPreference(recipient)).revision;
      await delivery.savePreference(recipient,{revision:p2,routeId:community.id,feeUsdMinor:100,consent:true});
      const cq=(await as('post','/quote',sender,{...draft,mailDeliveryMode:'community'})).body.quote;
      expect(cq.mailDelivery.mode).toBe('community');
      // Reproduce the missed-window / substitute-driver workflow through
      // real parcel routes, exact capacity rows, Credit escrow and PIN.
      await turn('home',true);
      const recoveryNow=Date.now();
      const scheduleAt=(starts,ends,cutoff,fee=100)=>({...schedule,mode:'home',
        startsAt:new Date(recoveryNow+starts).toISOString(),endsAt:new Date(recoveryNow+ends).toISOString(),
        bookingClosesAt:new Date(recoveryNow+cutoff).toISOString(),feeUsdMinor:fee});
      const {route:missed}=await delivery.adminCreateRoute(admin,scheduleAt(600000,1200000,300000));
      const {route:alternate}=await delivery.adminCreateRoute(admin,scheduleAt(2400000,3600000,1800000));
      const {route:wrongFee}=await delivery.adminCreateRoute(admin,scheduleAt(2400000,3600000,1800000,110));
      const currentPreference=(await delivery.getPreference(recipient)).revision;
      await delivery.savePreference(recipient,{revision:currentPreference,routeId:missed.id,feeUsdMinor:100,consent:true,destination:home});
      const recoveryQuote=(await as('post','/quote',sender,hd)).body.quote;
      const recoveryParcel=(await as('post','/shipments',sender,{...hd,mailBoxRevision:box.revision,
        mailQuoteHash:recoveryQuote.mailBox.quoteHash,idempotencyKey:tag+'-recovery'})).body.shipment;
      const replacementUser=(await pool.query(
        `INSERT INTO users(email,password_hash,first_name,last_name,role)
         VALUES($1,'x','Synthetic replacement','Test','customer') RETURNING id`,[tag+'-mail-replacement@example.invalid'])).rows[0].id;
      await seed(replacementUser,200000,'mail-replacement-bond');
      await svc.registerDriver({userId:replacementUser,vehicleType:'moto',bondMinor:50000,bondCurrency:'EUR',idempotencyKey:tag+'-mail-replacement-register'});
      await svc.intake({shipmentId:recoveryParcel.id,userId:originOwner});
      await svc.driverAccept({shipmentId:recoveryParcel.id,userId:driver});
      const initialRelease=(await svc.getShipment({shipmentId:recoveryParcel.id,userId:driver})).shipment.mail_driver_release_token;
      expect(initialRelease).toBeTruthy();
      expect((await as('post','/shipments/'+recoveryParcel.id+'/mail-release-driver',recipient,{expectedAssignment:initialRelease})).status).toBe(404);
      expect((await as('post','/shipments/'+recoveryParcel.id+'/mail-release-driver',driver,{expectedAssignment:'stale'})).status).toBe(409);
      expect((await as('post','/shipments/'+recoveryParcel.id+'/mail-release-driver',driver,{expectedAssignment:initialRelease})).status).toBe(200);
      expect((await as('post','/shipments/'+recoveryParcel.id+'/driver-accept',replacementUser,{})).status).toBe(200);
      await svc.confirmHandoff({shipmentId:recoveryParcel.id,userId:originOwner});
      await svc.arriveDest({shipmentId:recoveryParcel.id,userId:replacementUser});
      await svc.confirmHandoff({shipmentId:recoveryParcel.id,userId:destOwner});
      const receiptClock=jest.spyOn(Date,'now').mockReturnValue(recoveryNow+1200001);
      try{
        await svc.markException({shipmentId:recoveryParcel.id,userId:destOwner,note:'missed booked window'});
        await expect(svc.resumeException({shipmentId:recoveryParcel.id,userId:destOwner})).rejects.toMatchObject({code:'mail_route_not_active'});
        expect((await as('get','/mail/delivery/shipments/'+recoveryParcel.id+'/recovery-options',sender)).status).toBe(404);
        const available=await as('get','/mail/delivery/shipments/'+recoveryParcel.id+'/recovery-options',recipient);
        expect(available.status).toBe(200);
        expect(available.body.routes.map(x=>x.id)).toContain(alternate.id);
        expect(available.body.routes.map(x=>x.id)).not.toContain(wrongFee.id);
        const recoveryPayload={routeId:alternate.id,expectedRouteId:missed.id,consent:true};
        expect((await as('post','/mail/delivery/shipments/'+recoveryParcel.id+'/rebook',recipient,{...recoveryPayload,routeId:wrongFee.id})).status).toBe(409);
        expect((await as('post','/mail/delivery/shipments/'+recoveryParcel.id+'/rebook',sender,recoveryPayload)).status).toBe(404);
        expect((await as('post','/mail/delivery/shipments/'+recoveryParcel.id+'/rebook',recipient,recoveryPayload)).status).toBe(200);
        expect((await as('post','/mail/delivery/shipments/'+recoveryParcel.id+'/rebook',recipient,recoveryPayload)).body.replayed).toBe(true);
        await svc.resumeException({shipmentId:recoveryParcel.id,userId:destOwner});
        const stored=(await pool.query('SELECT mail_delivery_route_id,price_breakdown,total_minor FROM logistics_shipments WHERE id=$1',[recoveryParcel.id])).rows[0];
        expect(stored.mail_delivery_route_id).toBe(alternate.id);
        expect(stored.price_breakdown.mailDelivery.routeId).toBe(missed.id);
        expect(stored.price_breakdown.mailDeliveryRecovery.routeId).toBe(alternate.id);
        expect(Number(stored.total_minor)).toBe(recoveryQuote.totalMinor);
        const volunteering=(await svc.getShipment({shipmentId:recoveryParcel.id,userId:replacementUser})).shipment;
        const split=volunteering.mail_driver_split_preview;
        expect(split.linehaulPayMinor).toBeGreaterThan(0);expect(split.lastMilePayMinor).toBeGreaterThan(0);
        const splitBody={expectedAssignment:volunteering.mail_driver_release_token,confirmSplit:true,
          expectedLinehaulMinor:split.linehaulPayMinor,expectedLastMileMinor:split.lastMilePayMinor};
        expect((await as('post','/shipments/'+recoveryParcel.id+'/mail-release-driver',destOwner,splitBody)).status).toBe(409);
        expect((await as('post','/shipments/'+recoveryParcel.id+'/mail-release-driver',replacementUser,{...splitBody,confirmSplit:false})).status).toBe(409);
        expect((await as('post','/shipments/'+recoveryParcel.id+'/mail-release-driver',replacementUser,splitBody)).status).toBe(200);
        const proof=(await pool.query('SELECT * FROM logistics_mail_driver_splits WHERE shipment_id=$1',[recoveryParcel.id])).rows[0];
        expect(proof.linehaul_driver_user_id).toBe(replacementUser);
        expect(Number(proof.linehaul_pay_minor)).toBe(split.linehaulPayMinor);
        expect(Number(proof.last_mile_pay_minor)).toBe(split.lastMilePayMinor);
        await expect(pool.query('UPDATE logistics_mail_driver_splits SET last_mile_pay_minor=999 WHERE shipment_id=$1',[recoveryParcel.id])).rejects.toThrow(/immutable/);
        expect((await svc.driverOffers({userId:driver})).offers.find(x=>x.id===recoveryParcel.id)).toMatchObject({mail_last_mile_only:true,driver_pay_minor:split.lastMilePayMinor});
        await svc.driverAccept({shipmentId:recoveryParcel.id,userId:driver});
        expect((await svc.getShipment({shipmentId:recoveryParcel.id,userId:driver})).shipment.mail_destination).toBeUndefined();
        await expect(svc.confirmHandoff({shipmentId:recoveryParcel.id,userId:destOwner})).rejects.toMatchObject({code:'mail_route_not_active'});
        receiptClock.mockReturnValue(recoveryNow+2500000);
        await svc.confirmHandoff({shipmentId:recoveryParcel.id,userId:destOwner});
        expect((await svc.getShipment({shipmentId:recoveryParcel.id,userId:driver})).shipment.mail_destination).toEqual(home);
        const beforeLinehaul=await balance(replacementUser),beforeLastMile=await balance(driver),beforeSender=await balance(sender);
        const recoveredPin=await codeFor(recoveryParcel.id);
        await svc.deliver({shipmentId:recoveryParcel.id,userId:driver,pickupCode:recoveredPin});
        await svc.deliver({shipmentId:recoveryParcel.id,userId:driver,pickupCode:recoveredPin});
        expect(await balance(replacementUser)).toBe(beforeLinehaul+split.linehaulPayMinor);
        expect(await balance(driver)).toBe(beforeLastMile+split.lastMilePayMinor);
        expect(await balance(sender)).toBe(beforeSender);
      }finally{receiptClock.mockRestore();}

    }finally{
      await pool.query("UPDATE users SET role='admin' WHERE id=$1",[admin]);
      for(const r of prior)await pool.query('UPDATE oxsteed_mail_capabilities SET enabled=$2,revision=$3,approved_by=$4,approved_at=$5,readiness_ref=$6 WHERE capability_key=$1',[r.capability_key,r.enabled,r.revision,r.approved_by,r.approved_at,r.readiness_ref]);
    }
  });

  test('cash is refused: drivers never carry cash', async () => {
    await expect(create('cash', { paymentMode: 'cash' }))
      .rejects.toMatchObject({ code: 'parcel_cash_refused' });
    await expect(create('cod', { cashOnDelivery: true }))
      .rejects.toMatchObject({ code: 'parcel_cash_refused' });
    await expect(create('prohibited', { contentsCategory: 'weapons' }))
      .rejects.toMatchObject({ code: 'parcel_prohibited_category' });
    await expect(create('prohibited-variant', { contentsCategory: 'firearms and ammo' }))
      .rejects.toMatchObject({ code: 'parcel_prohibited_category' });
    await expect(create('self-recipient', { recipientUserId: sender }))
      .rejects.toMatchObject({ code: 'parcel_recipient_is_sender' });
    await expect(create('noattest', { prohibitedAttested: false }))
      .rejects.toMatchObject({ code: 'parcel_attestation_required' });
  });

  test('escrow hold, custody chain, POD release splits exactly', async () => {
    const before = await balance(sender);
    const created = await create('main');
    const { shipment, quote } = created;
    expect(shipment.status).toBe('created');
    expect(shipment.escrow_state).toBe('held');
    // The sender never receives the pickup code.
    expect(created.pickupCode).toBeUndefined();
    expect(quote.fxRateMicros).toBe(920000);
    expect(await balance(sender)).toBe(before - quote.totalMinor);
    // Idempotent replay: no second hold. A different payload under
    // the same key conflicts instead of silently returning the old.
    const replay = await create('main');
    expect(replay.replayed).toBe(true);
    expect(replay.shipment.id).toBe(shipment.id);
    expect(await balance(sender)).toBe(before - quote.totalMinor);
    await expect(create('main', { weightGrams: 9000 }))
      .rejects.toMatchObject({ code: 'parcel_idempotency_conflict' });
    // Only the recipient can receive a pickup code.
    await expect(svc.issuePickupCode({ shipmentId: shipment.id, userId: sender }))
      .rejects.toMatchObject({ code: 'parcel_forbidden' });
    const pickupCode = await codeFor(shipment.id);
    expect(pickupCode).toMatch(/^\d{6}$/);

    await expect(svc.intake({ shipmentId: shipment.id, userId: sender }))
      .rejects.toMatchObject({ code: 'parcel_forbidden' });
    await svc.intake({ shipmentId: shipment.id, userId: originOwner });
    const offers = await svc.driverOffers({ userId: driver });
    expect(offers.offers.some((o) => o.id === shipment.id)).toBe(true);
    await svc.driverAccept({ shipmentId: shipment.id, userId: driver });
    // Two-sided handoff: the driver cannot confirm their own dispatch.
    await expect(svc.confirmHandoff({ shipmentId: shipment.id, userId: driver }))
      .rejects.toMatchObject({ code: 'parcel_handoff_self_confirm' });
    await svc.confirmHandoff({ shipmentId: shipment.id, userId: originOwner });
    await svc.arriveDest({ shipmentId: shipment.id, userId: driver });
    await expect(svc.deliver({
      shipmentId: shipment.id, userId: destOwner, pickupCode,
    })).rejects.toMatchObject({ code: 'parcel_transition_invalid' });
    await svc.confirmHandoff({ shipmentId: shipment.id, userId: destOwner });

    const driverBefore = await balance(driver);
    const originBefore = await balance(originOwner);
    const destBefore = await balance(destOwner);
    await expect(svc.deliver({
      shipmentId: shipment.id, userId: destOwner, pickupCode: '000000',
    })).rejects.toMatchObject({ code: 'parcel_pickup_code_invalid' });
    const done = await svc.deliver({
      shipmentId: shipment.id, userId: destOwner, pickupCode,
    });
    expect(done.shipment.status).toBe('delivered');
    expect(done.shipment.escrow_state).toBe('released');
    const transport = quote.baseMinor + quote.distanceMinor
      + quote.weightMinor + quote.urgencyMinor;
    expect(await balance(driver)).toBe(
      driverBefore + Math.round(transport * 7000 / 10000));
    expect(await balance(originOwner)).toBe(originBefore + quote.handlingOriginMinor);
    expect(await balance(destOwner)).toBe(destBefore + quote.handlingDestMinor);
    // Replay delivery: no double release.
    const again = await svc.deliver({
      shipmentId: shipment.id, userId: destOwner, pickupCode,
    });
    expect(again.replayed).toBe(true);
    expect(await balance(driver)).toBe(
      driverBefore + Math.round(transport * 7000 / 10000));

    const view = await svc.getShipment({ shipmentId: shipment.id, userId: sender });
    expect(view.custody.map((c) => c.event_type)).toEqual(
      ['created', 'intake', 'driver_accepted', 'dispatched', 'handoff_confirmed',
        'handoff_pending', 'arrived_dest', 'handoff_confirmed', 'delivered']);
    // Delivered replay is authorized: a stranger gets not-found.
    const stranger = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x','Stranger','Test','customer') RETURNING id`,
      [`${tag}-stranger@example.invalid`]);
    await expect(svc.deliver({
      shipmentId: shipment.id, userId: stranger.rows[0].id, pickupCode,
    })).rejects.toMatchObject({ code: 'parcel_not_found' });
    const tracked = await svc.trackPublic({ trackingCode: shipment.tracking_code });
    expect(tracked.shipment.status).toBe('delivered');
    expect(tracked.shipment.recipient_name).toBeUndefined();
    await expect(svc.getShipment({ shipmentId: shipment.id, userId: admin, isAdmin: true }))
      .resolves.toBeTruthy();
  });

  test('recipient-pays: named fees only, consent first, sender escrows rest', async () => {
    const senderBefore = await balance(sender);
    const { shipment, quote } = await create('recipient-pays', {
      paymentMode: 'recipient_credit', recipientFeeKeys: ['handling_dest'],
    });
    expect(shipment.escrow_state).toBe('pending_recipient');
    expect(shipment.recipient_fee_minor).toBe(quote.handlingDestMinor);
    expect(await balance(sender))
      .toBe(senderBefore - (quote.totalMinor - quote.handlingDestMinor));
    // No intake before the recipient consents to the exact amount.
    await expect(svc.intake({ shipmentId: shipment.id, userId: originOwner }))
      .rejects.toMatchObject({ code: 'parcel_recipient_consent_required' });
    await expect(svc.recipientConsent({
      shipmentId: shipment.id, userId: sender,
      expectedAmountMinor: quote.handlingDestMinor,
    })).rejects.toMatchObject({ code: 'parcel_forbidden' });
    await expect(svc.recipientConsent({
      shipmentId: shipment.id, userId: recipient, expectedAmountMinor: 1,
    })).rejects.toMatchObject({ code: 'parcel_recipient_consent_amount_mismatch' });
    await svc.recipientConsent({
      shipmentId: shipment.id, userId: recipient,
      expectedAmountMinor: quote.handlingDestMinor,
    });
    await toDest(shipment.id);
    const before = await balance(recipient);
    const pickupCode = await codeFor(shipment.id);
    await svc.deliver({ shipmentId: shipment.id, userId: destOwner, pickupCode });
    // Recipient paid only the named fee, never the whole total.
    expect(await balance(recipient)).toBe(before - quote.handlingDestMinor);
  });

  test('prepaid partner: no mint without verified funding, no sender refund', async () => {
    const senderBefore = await balance(sender);
    const { shipment, quote } = await create('prepaid', {
      paymentMode: 'prepaid_partner', partnerReference: 'PARTNER-REF-1',
    });
    expect(shipment.escrow_state).toBe('pending_funding');
    expect(await balance(sender)).toBe(senderBefore);
    await expect(svc.intake({ shipmentId: shipment.id, userId: originOwner }))
      .rejects.toMatchObject({ code: 'parcel_prepaid_unfunded' });
    // A party cannot verify their own funding; wrong amount refuses.
    await expect(svc.confirmPrepaidFunding({
      shipmentId: shipment.id, adminUserId: sender,
      partnerReference: 'PARTNER-REF-1', amountMinor: quote.totalMinor,
    })).rejects.toMatchObject({ code: 'parcel_self_approve_forbidden' });
    await expect(svc.confirmPrepaidFunding({
      shipmentId: shipment.id, adminUserId: admin,
      partnerReference: 'PARTNER-REF-1', amountMinor: quote.totalMinor - 1,
    })).rejects.toMatchObject({ code: 'parcel_prepaid_amount_mismatch' });
    await svc.confirmPrepaidFunding({
      shipmentId: shipment.id, adminUserId: admin,
      partnerReference: 'PARTNER-REF-1', amountMinor: quote.totalMinor,
    });
    await toDest(shipment.id);
    const driverBefore = await balance(driver);
    const pickupCode = await codeFor(shipment.id);
    await svc.deliver({ shipmentId: shipment.id, userId: destOwner, pickupCode });
    expect(await balance(driver)).toBeGreaterThan(driverBefore);
    expect(await balance(sender)).toBe(senderBefore);
    // Funded prepaid cancel: partner refund recorded, sender gets nothing.
    const second = await create('prepaid-cancel', {
      paymentMode: 'prepaid_partner', partnerReference: 'PARTNER-REF-2',
    });
    await svc.confirmPrepaidFunding({
      shipmentId: second.shipment.id, adminUserId: admin,
      partnerReference: 'PARTNER-REF-2', amountMinor: second.quote.totalMinor,
    });
    await svc.cancel({ shipmentId: second.shipment.id, userId: sender });
    expect(await balance(sender)).toBe(senderBefore);
    const refunds = await pool.query(
      `SELECT COALESCE(SUM(amount_minor),0) AS total FROM logistics_escrow_entries
        WHERE shipment_id = $1 AND kind = 'partner_refund'`,
      [second.shipment.id]);
    expect(Number(refunds.rows[0].total)).toBe(second.quote.totalMinor);
  });

  test('cancel before intake refunds in full; in custody refuses', async () => {
    const before = await balance(sender);
    const { shipment, quote } = await create('cancel');
    expect(await balance(sender)).toBe(before - quote.totalMinor);
    await svc.cancel({ shipmentId: shipment.id, userId: sender });
    expect(await balance(sender)).toBe(before);
    const second = await create('cancel-late');
    await svc.intake({ shipmentId: second.shipment.id, userId: originOwner });
    await expect(svc.cancel({ shipmentId: second.shipment.id, userId: sender }))
      .rejects.toMatchObject({ code: 'parcel_cancel_in_custody' });
  });

  test('claims: status, duplicate, funded pool, self-approve all guarded', async () => {
    const { shipment, quote } = await create('claim', { declaredValueMinor: 100000 });
    // No loss claim before custody; evidence is required.
    await expect(svc.openClaim({
      shipmentId: shipment.id, userId: sender, kind: 'loss',
      amountMinor: 100, evidence: 'gone',
    })).rejects.toMatchObject({ code: 'parcel_claim_status_invalid' });
    await svc.intake({ shipmentId: shipment.id, userId: originOwner });
    await expect(svc.openClaim({
      shipmentId: shipment.id, userId: sender, kind: 'damage',
      amountMinor: 100, evidence: '',
    })).rejects.toMatchObject({ code: 'parcel_claim_evidence_required' });
    const poolAtOpen = await pool.query(
      `SELECT COALESCE(SUM(amount_minor) FILTER (WHERE kind='insurance_pool'),0)
            - COALESCE(SUM(amount_minor) FILTER (WHERE kind='claim_payout'),0)
              AS balance
         FROM logistics_escrow_entries WHERE currency = 'EUR'`);
    const unfundedAmount = Math.max(0, Number(poolAtOpen.rows[0].balance)) + 5000;
    const { claim } = await svc.openClaim({
      shipmentId: shipment.id, userId: sender, kind: 'damage',
      amountMinor: unfundedAmount, evidence: 'photo ref',
    });
    await expect(svc.openClaim({
      shipmentId: shipment.id, userId: recipient, kind: 'damage',
      amountMinor: 100, evidence: 'also damaged',
    })).rejects.toMatchObject({ code: 'parcel_claim_duplicate' });
    // The claimant cannot approve their own claim, even as admin caller.
    await expect(svc.decideClaim({
      claimId: claim.id, adminUserId: sender, approve: true,
    })).rejects.toMatchObject({ code: 'parcel_self_approve_forbidden' });
    // Pool pays only premiums actually collected: this claim exceeds
    // the EUR pool balance, so approval refuses instead of minting.
    const poolBefore = await pool.query(
      `SELECT COALESCE(SUM(amount_minor) FILTER (WHERE kind='insurance_pool'),0)
            - COALESCE(SUM(amount_minor) FILTER (WHERE kind='claim_payout'),0)
              AS balance
         FROM logistics_escrow_entries WHERE currency = 'EUR'`);
    expect(Number(poolBefore.rows[0].balance)).toBeLessThan(unfundedAmount);
    await expect(svc.decideClaim({
      claimId: claim.id, adminUserId: admin, approve: true,
    })).rejects.toMatchObject({ code: 'parcel_claim_pool_unfunded' });
    // A claim within the funded pool pays exactly.
    const fundedAmount = Math.min(quote.insuranceMinor,
      Number(poolBefore.rows[0].balance));
    expect(fundedAmount).toBeGreaterThan(0);
    await svc.decideClaim({ claimId: claim.id, adminUserId: admin, approve: false });
    const small = await svc.openClaim({
      shipmentId: shipment.id, userId: sender, kind: 'damage',
      amountMinor: fundedAmount, evidence: 'photo ref',
    });
    await expect(svc.decideClaim({
      claimId: small.claim.id, adminUserId: admin, approve: true,
      attribution: 'driver_custody',
    })).rejects.toMatchObject({ code: 'parcel_claim_attribution_invalid' });
    const before = await balance(sender);
    const decided = await svc.decideClaim({
      claimId: small.claim.id, adminUserId: admin, approve: true, note: 'evidence ok',
    });
    expect(decided.claim.status).toBe('paid');
    expect(await balance(sender)).toBe(before + fundedAmount);
    await expect(svc.decideClaim({
      claimId: small.claim.id, adminUserId: admin, approve: true,
    })).rejects.toMatchObject({ code: 'parcel_claim_decided' });
    const overview = await svc.adminOverview();
    expect(overview.config.enabled).toBe(true);
    expect(overview.insurancePool.length).toBeGreaterThan(0);
    expect(overview.insurancePool[0].balanceMinor).toBeGreaterThanOrEqual(0);
  });

  test('storage fee is cumulative and blocks pickup until paid', async () => {
    const { shipment, quote } = await create('storage');
    await toDest(shipment.id);
    const pickupCode = await codeFor(shipment.id);
    await pool.query(
      `UPDATE logistics_shipments
          SET arrived_dest_at = NOW() - INTERVAL '10 days' WHERE id = $1`,
      [shipment.id]);
    await expect(svc.deliver({
      shipmentId: shipment.id, userId: destOwner, pickupCode,
    })).rejects.toMatchObject({ code: 'parcel_storage_fee_due' });
    const destBefore = await balance(destOwner);
    const paid = await svc.payStorageFee({ shipmentId: shipment.id, userId: recipient });
    expect(paid.storageFeeMinor).toBe(quote.storageFeePerDayMinor * 3);
    expect(await balance(destOwner)).toBe(destBefore + paid.storageFeeMinor);
    // Three more days accrue a fresh fee; the first payment is not
    // a lifetime pass.
    await pool.query(
      `UPDATE logistics_shipments
          SET arrived_dest_at = NOW() - INTERVAL '13 days' WHERE id = $1`,
      [shipment.id]);
    await expect(svc.deliver({
      shipmentId: shipment.id, userId: destOwner, pickupCode,
    })).rejects.toMatchObject({ code: 'parcel_storage_fee_due' });
    const paid2 = await svc.payStorageFee({ shipmentId: shipment.id, userId: recipient });
    expect(paid2.storageFeeMinor).toBe(quote.storageFeePerDayMinor * 3);
    const done = await svc.deliver({
      shipmentId: shipment.id, userId: destOwner, pickupCode,
    });
    expect(done.shipment.status).toBe('delivered');
  });

  test('exception resumes only to its stage; reweigh needs sender consent', async () => {
    const { shipment, quote } = await create('exception-reweigh');
    const senderBefore = await balance(sender);
    // Declared 2 kg, actual 5 kg at intake: the exact top-up is
    // recorded due, nobody is debited on the station's say-so, and
    // dispatch is blocked until the sender consents to that amount.
    const intaked = await svc.intake({
      shipmentId: shipment.id, userId: originOwner, actualWeightGrams: 5000,
    });
    expect(intaked.shipment.weight_grams).toBe(5000);
    // Origin station does not see parcel money (stage privacy).
    expect(intaked.shipment.total_minor).toBeUndefined();
    expect(await balance(sender)).toBe(senderBefore);
    const senderView = await svc.getShipment({
      shipmentId: shipment.id, userId: sender,
    });
    expect(senderView.shipment.total_minor)
      .toBe(quote.totalMinor + 3 * quote.perKgMinor);
    expect(senderView.shipment.sender_reweigh_due_minor)
      .toBe(3 * quote.perKgMinor);
    const offers = await svc.driverOffers({ userId: driver });
    expect(offers.offers.some((o) => o.id === shipment.id)).toBe(false);
    await expect(svc.driverAccept({ shipmentId: shipment.id, userId: driver }))
      .rejects.toMatchObject({ code: 'parcel_sender_consent_required' });
    await expect(svc.senderConsent({
      shipmentId: shipment.id, userId: recipient,
      expectedAmountMinor: 3 * quote.perKgMinor,
    })).rejects.toMatchObject({ code: 'parcel_forbidden' });
    await expect(svc.senderConsent({
      shipmentId: shipment.id, userId: sender, expectedAmountMinor: 1,
    })).rejects.toMatchObject({
      code: 'parcel_sender_consent_amount_mismatch',
    });
    expect(await balance(sender)).toBe(senderBefore);
    await svc.senderConsent({
      shipmentId: shipment.id, userId: sender,
      expectedAmountMinor: 3 * quote.perKgMinor,
    });
    expect(await balance(sender))
      .toBe(senderBefore - 3 * quote.perKgMinor);
    // Consent replay debits nothing twice.
    const replay = await svc.senderConsent({
      shipmentId: shipment.id, userId: sender,
      expectedAmountMinor: 3 * quote.perKgMinor,
    });
    expect(replay.replayed).toBe(true);
    expect(await balance(sender))
      .toBe(senderBefore - 3 * quote.perKgMinor);
    await svc.driverAccept({ shipmentId: shipment.id, userId: driver });
    await svc.confirmHandoff({ shipmentId: shipment.id, userId: originOwner });
    // Sender cannot flag exception; custodian can, and resume goes
    // back to in_transit, never forward to delivered.
    await expect(svc.markException({
      shipmentId: shipment.id, userId: sender, note: 'where is it',
    })).rejects.toMatchObject({ code: 'parcel_forbidden' });
    await svc.markException({
      shipmentId: shipment.id, userId: driver, note: 'road blocked',
    });
    const pickupCode = await codeFor(shipment.id);
    await expect(svc.deliver({
      shipmentId: shipment.id, userId: destOwner, pickupCode,
    })).rejects.toMatchObject({ code: 'parcel_transition_invalid' });
    const resumed = await svc.resumeException({
      shipmentId: shipment.id, userId: driver,
    });
    expect(resumed.shipment.status).toBe('in_transit');
  });

  test('driver bond reservation cannot cover two high-value parcels', async () => {
    const high = { declaredValueMinor: 100000 };
    const first = await create('bond-1', high);
    const second = await create('bond-2', high);
    await svc.intake({ shipmentId: first.shipment.id, userId: originOwner });
    await svc.intake({ shipmentId: second.shipment.id, userId: originOwner });
    const accepted = await svc.driverAccept({
      shipmentId: first.shipment.id, userId: driver,
    });
    expect(accepted.shipment.driver_bond_hold_minor).toBeGreaterThan(0);
    await expect(svc.driverAccept({
      shipmentId: second.shipment.id, userId: driver,
    })).rejects.toMatchObject({ code: 'parcel_bond_insufficient' });
    // Bond cannot be withdrawn below the active reservation.
    await expect(svc.registerDriver({
      userId: driver, vehicleType: 'moto', bondMinor: 0, bondCurrency: 'EUR',
    })).rejects.toMatchObject({ code: 'parcel_bond_reserved' });
  });

  test('bond registration is serialized and idempotent under concurrency', async () => {
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x','Bond','Test','customer') RETURNING id`,
      [`${tag}-bond-driver@example.invalid`]);
    const bondDriver = rows[0].id;
    await seed(bondDriver, 50000, 'seed-bond-driver');
    const before = await balance(bondDriver);
    const key = `${tag}-bond-register-1`;
    const results = await Promise.all([0, 1, 2].map(() => svc.registerDriver({
      userId: bondDriver, vehicleType: 'moto', bondMinor: 20000,
      bondCurrency: 'EUR', idempotencyKey: key,
    })));
    expect(results.every((r) => r.driver.bond_minor === 20000)).toBe(true);
    // One debit for three concurrent first registrations.
    expect(await balance(bondDriver)).toBe(before - 20000);
    const replay = await svc.registerDriver({
      userId: bondDriver, vehicleType: 'moto', bondMinor: 20000,
      bondCurrency: 'EUR', idempotencyKey: key,
    });
    expect(replay.replayed).toBe(true);
    expect(await balance(bondDriver)).toBe(before - 20000);
    await expect(svc.registerDriver({
      userId: bondDriver, vehicleType: 'moto', bondMinor: 21000,
      bondCurrency: 'EUR', idempotencyKey: key,
    })).rejects.toMatchObject({ code: 'parcel_idempotency_conflict' });
    expect(await balance(bondDriver)).toBe(before - 20000);
  });

  test('prepaid reweigh top-up verifies exact, or cancels at origin', async () => {
    const senderBefore = await balance(sender);
    const { shipment, quote } = await create('prepaid-reweigh', {
      paymentMode: 'prepaid_partner', partnerReference: 'PARTNER-REWEIGH',
    });
    await svc.confirmPrepaidFunding({
      shipmentId: shipment.id, adminUserId: admin,
      partnerReference: 'PARTNER-REWEIGH', amountMinor: quote.totalMinor,
    });
    await svc.intake({
      shipmentId: shipment.id, userId: originOwner, actualWeightGrams: 5000,
    });
    // The premium was inside the verified original total, so it
    // reaches the pool at intake even though the reweigh transport
    // top-up is still unpaid.
    const poolEntry = async (shipmentId) => {
      const { rows } = await pool.query(
        `SELECT COALESCE(SUM(amount_minor),0) AS total
           FROM logistics_escrow_entries
          WHERE shipment_id = $1 AND kind = 'insurance_pool'`,
        [shipmentId]);
      return Number(rows[0].total);
    };
    expect(quote.insuranceMinor).toBeGreaterThan(0);
    expect(await poolEntry(shipment.id)).toBe(quote.insuranceMinor);
    const prepaidView = await svc.getShipment({
      shipmentId: shipment.id, userId: sender,
    });
    expect(prepaidView.shipment.total_minor)
      .toBe(quote.totalMinor + 3 * quote.perKgMinor);
    // Dispatch blocked until the partner top-up is verified exact.
    await expect(svc.driverAccept({ shipmentId: shipment.id, userId: driver }))
      .rejects.toMatchObject({ code: 'parcel_prepaid_unfunded' });
    await expect(svc.confirmPrepaidFunding({
      shipmentId: shipment.id, adminUserId: admin,
      partnerReference: 'PARTNER-REWEIGH',
      amountMinor: 3 * quote.perKgMinor - 1,
    })).rejects.toMatchObject({ code: 'parcel_prepaid_amount_mismatch' });
    await svc.confirmPrepaidFunding({
      shipmentId: shipment.id, adminUserId: admin,
      partnerReference: 'PARTNER-REWEIGH',
      amountMinor: 3 * quote.perKgMinor,
    });
    // Verifying the top-up must not credit the premium twice.
    expect(await poolEntry(shipment.id)).toBe(quote.insuranceMinor);
    const accepted = await svc.driverAccept({
      shipmentId: shipment.id, userId: driver,
    });
    expect(accepted.shipment.pending_handoff).toBe('dispatch');
    // Handoff initiator privacy: a boolean for the viewer, never
    // the initiator account id, for initiator or receiver.
    expect(accepted.shipment.pending_handoff_by).toBeUndefined();
    expect(accepted.shipment.pending_handoff_by_me).toBe(true);
    const originView = await svc.getShipment({
      shipmentId: shipment.id, userId: originOwner,
    });
    expect(originView.shipment.pending_handoff_by).toBeUndefined();
    expect(originView.shipment.pending_handoff_by_me).toBe(false);
    expect(JSON.stringify(originView.shipment)).not.toContain(driver);
    expect(await balance(sender)).toBe(senderBefore);
    // Partner never tops up: the parcel exits at origin instead of
    // stranding, refund owed to the partner minus retained premium.
    const second = await create('prepaid-reweigh-cancel', {
      paymentMode: 'prepaid_partner', partnerReference: 'PARTNER-STRAND',
    });
    await svc.confirmPrepaidFunding({
      shipmentId: second.shipment.id, adminUserId: admin,
      partnerReference: 'PARTNER-STRAND',
      amountMinor: second.quote.totalMinor,
    });
    const poolBalance = async () => {
      const { rows } = await pool.query(
        `SELECT COALESCE(SUM(amount_minor) FILTER
                  (WHERE kind = 'insurance_pool'),0)
              - COALESCE(SUM(amount_minor) FILTER
                  (WHERE kind = 'claim_payout'),0) AS balance
           FROM logistics_escrow_entries WHERE currency = 'EUR'`);
      return Number(rows[0].balance);
    };
    const poolBeforeSecond = await poolBalance();
    await svc.intake({
      shipmentId: second.shipment.id, userId: originOwner,
      actualWeightGrams: 5000,
    });
    expect(await poolEntry(second.shipment.id))
      .toBe(second.quote.insuranceMinor);
    expect(await poolBalance())
      .toBe(poolBeforeSecond + second.quote.insuranceMinor);
    // Cover is live in custody before the top-up: a claim opens
    // against the collected premium, then denial frees the exit.
    const { claim } = await svc.openClaim({
      shipmentId: second.shipment.id, userId: sender, kind: 'damage',
      amountMinor: second.quote.insuranceMinor,
      evidence: 'crushed at origin intake',
    });
    await svc.decideClaim({
      claimId: claim.id, adminUserId: admin, approve: false,
    });
    const cancelled = await svc.cancel({
      shipmentId: second.shipment.id, userId: sender,
    });
    expect(cancelled.shipment.status).toBe('cancelled');
    expect(await balance(sender)).toBe(senderBefore);
    const refunds = await pool.query(
      `SELECT COALESCE(SUM(amount_minor),0) AS total
         FROM logistics_escrow_entries
        WHERE shipment_id = $1 AND kind = 'partner_refund'`,
      [second.shipment.id]);
    expect(Number(refunds.rows[0].total))
      .toBe(second.quote.totalMinor - second.quote.insuranceMinor);
    // Cancel retains the premium and the pool keeps exactly that
    // one credit: refund withheld and pool balance agree.
    expect(await poolEntry(second.shipment.id))
      .toBe(second.quote.insuranceMinor);
    expect(await poolBalance())
      .toBe(poolBeforeSecond + second.quote.insuranceMinor);
  });

  test('escrow exit: returned and paid-loss refund the funder of record', async () => {
    // Returned sender escrow: non-party admin resolves, premium
    // stays in the pool, replay pays nothing twice.
    const first = await create('exit-returned');
    await svc.intake({ shipmentId: first.shipment.id, userId: originOwner });
    await svc.returnShipment({
      shipmentId: first.shipment.id, userId: originOwner,
      note: 'recipient unreachable',
    });
    await expect(svc.resolveEscrow({
      shipmentId: first.shipment.id, adminUserId: sender,
    })).rejects.toMatchObject({ code: 'parcel_self_approve_forbidden' });
    const senderBefore = await balance(sender);
    const resolved = await svc.resolveEscrow({
      shipmentId: first.shipment.id, adminUserId: admin,
    });
    expect(resolved.shipment.escrow_state).toBe('refunded');
    expect(resolved.senderRefundMinor)
      .toBe(first.quote.totalMinor - first.quote.insuranceMinor);
    expect(await balance(sender)).toBe(senderBefore + resolved.senderRefundMinor);
    const replay = await svc.resolveEscrow({
      shipmentId: first.shipment.id, adminUserId: admin,
    });
    expect(replay.replayed).toBe(true);
    expect(await balance(sender)).toBe(senderBefore + resolved.senderRefundMinor);
    // Returned prepaid: partner refund recorded, sender never minted.
    const second = await create('exit-prepaid', {
      paymentMode: 'prepaid_partner', partnerReference: 'PARTNER-EXIT',
    });
    await svc.confirmPrepaidFunding({
      shipmentId: second.shipment.id, adminUserId: admin,
      partnerReference: 'PARTNER-EXIT', amountMinor: second.quote.totalMinor,
    });
    await svc.intake({ shipmentId: second.shipment.id, userId: originOwner });
    await svc.returnShipment({
      shipmentId: second.shipment.id, userId: originOwner, note: 'refused',
    });
    const senderBefore2 = await balance(sender);
    const resolved2 = await svc.resolveEscrow({
      shipmentId: second.shipment.id, adminUserId: admin,
    });
    expect(resolved2.partnerRefundMinor)
      .toBe(second.quote.totalMinor - second.quote.insuranceMinor);
    expect(await balance(sender)).toBe(senderBefore2);
    // Paid loss closes custody as lost, then escrow exits the same way.
    const third = await create('exit-loss', { declaredValueMinor: 100000 });
    await svc.intake({ shipmentId: third.shipment.id, userId: originOwner });
    const { claim } = await svc.openClaim({
      shipmentId: third.shipment.id, userId: sender, kind: 'loss',
      amountMinor: 100, evidence: 'custody chain ends at origin',
    });
    const lossDecided = await svc.decideClaim({
      claimId: claim.id, adminUserId: admin, approve: true,
      attribution: 'unattributed',
    });
    expect(lossDecided.claim.loss_attribution).toBe('unattributed');
    expect(lossDecided.bondSlashMinor).toBe(0);
    const lostView = await svc.getShipment({
      shipmentId: third.shipment.id, userId: sender,
    });
    expect(lostView.shipment.status).toBe('lost');
    expect(lostView.shipment.escrow_state).toBe('disputed');
    const overview = await svc.adminOverview();
    expect(overview.escrowExitQueue.some(
      (r) => r.id === third.shipment.id)).toBe(true);
    const senderBefore3 = await balance(sender);
    const resolved3 = await svc.resolveEscrow({
      shipmentId: third.shipment.id, adminUserId: admin,
    });
    expect(resolved3.senderRefundMinor)
      .toBe(third.quote.totalMinor - third.quote.insuranceMinor);
    expect(await balance(sender)).toBe(senderBefore3 + resolved3.senderRefundMinor);
  });

  test('staged claim outcome: stale loss cannot pay after a recorded return; terminal refund stays closed after late damage', async()=>{
    expect(jest.requireActual('../services/parcelClaimOutcomeGuard').enabled()).toBe(false);
    mockClaimOutcomeEnabled=true;
    try {
      const {shipment}=await create('outcome-returned');
      await svc.intake({shipmentId:shipment.id,userId:originOwner});
      const loss=(await svc.openClaim({shipmentId:shipment.id,userId:sender,kind:'loss',amountMinor:1,evidence:'synthetic missing parcel'})).claim;
      await expect(svc.returnShipment({shipmentId:shipment.id,userId:recipient,note:'foreign custody'})).rejects.toMatchObject({code:'parcel_forbidden'});
      await svc.returnShipment({shipmentId:shipment.id,userId:originOwner,note:'fixture recovered'});
      const before=await balance(sender);
      const payoutCount=async()=>Number((await pool.query("SELECT count(*)::int n FROM logistics_escrow_entries WHERE shipment_id=$1 AND kind='claim_payout'",[shipment.id])).rows[0].n);
      await expect(svc.resolveEscrow({shipmentId:shipment.id,adminUserId:admin})).rejects.toMatchObject({code:'parcel_claim_open'});
      await expect(svc.decideClaim({claimId:loss.id,adminUserId:admin,approve:'false',attribution:'unattributed'})).rejects.toMatchObject({code:'parcel_claim_decision_invalid'});
      // Mounted real admin middleware and permission path: this synthetic
      // superadmin has an exact canonical contact and TOTP eligibility.
      const crypto=require('node:crypto'),id=crypto.randomUUID(),email='parcel-claim-review-'+id+'@example.invalid';
      const {fixtureContactParams}=require('./helpers/canonicalFixtureContact');
      await pool.query(`INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,totp_enabled,email_verified,email_encrypted,email_blind_index,phone_encrypted,phone_blind_index)
         VALUES($1,$2,'fixture-unusable','Parcel','Reviewer','super_admin',TRUE,TRUE,TRUE,$3,$4,$5,$6)`,[id,email,...fixtureContactParams(id,email)]);
      const express=require('express'),request=require('supertest'),jwt=require('jsonwebtoken'),app=express();
      app.use(express.json());app.use('/api/parcels',require('../routes/oxsteedLogistics'));app.use(require('../middleware/errorHandler').errorHandler);
      const decision='/api/parcels/admin/claims/'+loss.id+'/decide';
      const token=jwt.sign({typ:'access',sid:crypto.randomUUID(),id,role:'super_admin'},process.env.JWT_SECRET,{expiresIn:'15m'});
      const bad=await request(app).post(decision).set('x-mail-fixture-actor',id).set('Authorization','Bearer '+token).send({approve:'false',attribution:'unattributed'});
      expect(bad.status).toBe(400);expect(bad.body.code).toBe('parcel_claim_decision_invalid');
      const absent=await request(app).post(decision).set('x-mail-fixture-actor',id).send({approve:true,attribution:'unattributed'});
      expect(absent.status).toBe(401);
      await expect(svc.decideClaim({claimId:loss.id,adminUserId:admin,approve:true,attribution:'unattributed'})).rejects.toMatchObject({code:'parcel_claim_outcome_conflict'});
      expect(await balance(sender)).toBe(before);expect(await payoutCount()).toBe(0);
      expect((await pool.query("SELECT status FROM logistics_parcel_claims WHERE id=$1",[loss.id])).rows[0].status).toBe('open');
      const denied=await request(app).post(decision).set('x-mail-fixture-actor',id).set('Authorization','Bearer '+token).send({approve:false});
      expect(denied.status).toBe(200);expect(denied.body.claim.status).toBe('denied');
      await svc.resolveEscrow({shipmentId:shipment.id,adminUserId:admin});
      const resolvedBalance=await balance(sender);
      const damage=(await svc.openClaim({shipmentId:shipment.id,userId:sender,kind:'damage',amountMinor:1,evidence:'synthetic damage after return'})).claim;
      await svc.decideClaim({claimId:damage.id,adminUserId:admin,approve:false});
      const closure=(await pool.query("SELECT status,escrow_state,sender_paid_minor,prepaid_funded_minor FROM logistics_shipments WHERE id=$1",[shipment.id])).rows[0];
      expect(closure.status).toBe('returned');expect(closure.escrow_state).toBe('refunded');
      expect(Number(closure.sender_paid_minor)).toBe(0);expect(Number(closure.prepaid_funded_minor)).toBe(0);
      expect((await svc.resolveEscrow({shipmentId:shipment.id,adminUserId:admin})).replayed).toBe(true);
      expect(await balance(sender)).toBe(resolvedBalance);expect(await payoutCount()).toBe(0);
      // A valid independently adjudicated damage claim is distinct from
      // the already closed shipping refund. Its synthetic insurance payout
      // must not resurrect the prior exit or post it a second time.
      const validDamage=(await svc.openClaim({shipmentId:shipment.id,userId:sender,kind:'damage',amountMinor:1,evidence:'synthetic adjudicated damage'})).claim;
      expect((await svc.decideClaim({claimId:validDamage.id,adminUserId:admin,approve:true})).claim.status).toBe('paid');
      expect(await payoutCount()).toBe(1);expect(await balance(sender)).toBe(resolvedBalance+1);
      expect((await svc.resolveEscrow({shipmentId:shipment.id,adminUserId:admin})).replayed).toBe(true);
      expect(await balance(sender)).toBe(resolvedBalance+1);
      expect((await pool.query("SELECT escrow_state FROM logistics_shipments WHERE id=$1",[shipment.id])).rows[0].escrow_state).toBe('refunded');
      expect((await pool.query("SELECT count(*)::int n FROM logistics_custody_events WHERE shipment_id=$1 AND event_type='escrow_resolved'",[shipment.id])).rows[0].n).toBe(1);
    } finally {mockClaimOutcomeEnabled=false;}
  });

  test('staged historical approved-unpaid claim blocks pickup, duplicate claim and escrow exit', async()=>{
    mockClaimOutcomeEnabled=true;
    try{
      const {shipment}=await create('outcome-approved-pending');
      await toDest(shipment.id);
      const claim=(await svc.openClaim({shipmentId:shipment.id,userId:sender,kind:'damage',amountMinor:1,evidence:'fixture damaged'})).claim;
      await pool.query("UPDATE logistics_parcel_claims SET status='approved' WHERE id=$1",[claim.id]);
      const express=require('express'),request=require('supertest'),app=express();
      app.use(express.json());app.use('/api/parcels',require('../routes/oxsteedLogistics'));app.use(require('../middleware/errorHandler').errorHandler);
      const post=(path,actor,body)=>request(app).post('/api/parcels'+path).set('x-mail-fixture-actor',actor).send(body);
      const base='/shipments/'+shipment.id;
      const duplicate=await post(base+'/claims',sender,{kind:'damage',amountMinor:1,evidence:'retry'});
      expect(duplicate.status).toBe(409);expect(duplicate.body.code||duplicate.body.error).toBe('parcel_claim_duplicate');
      const foreign=await post(base+'/claims',driver,{kind:'damage',amountMinor:1,evidence:'foreign'});
      expect(foreign.status).toBe(403);
      await expect(svc.deliver({shipmentId:shipment.id,userId:destOwner,pickupCode:'000000'})).rejects.toMatchObject({code:'parcel_claim_open'});
      await svc.returnShipment({shipmentId:shipment.id,userId:destOwner,note:'unclaimed fixture'});
      const before=await balance(sender);
      await expect(svc.resolveEscrow({shipmentId:shipment.id,adminUserId:admin})).rejects.toMatchObject({code:'parcel_claim_open'});
      expect(await balance(sender)).toBe(before);
      // No automated re-decision of historical approved/unpaid claims. The
      // fixture deliberately restores its original state for normal cleanup.
      await expect(svc.decideClaim({claimId:claim.id,adminUserId:admin,approve:false})).rejects.toMatchObject({code:'parcel_claim_decided'});
      await pool.query("UPDATE logistics_parcel_claims SET status='open' WHERE id=$1",[claim.id]);
      await svc.decideClaim({claimId:claim.id,adminUserId:admin,approve:false});
      await svc.resolveEscrow({shipmentId:shipment.id,adminUserId:admin});
    }finally{mockClaimOutcomeEnabled=false;}
  });

  test('uninsured parcels have no claim on the pool', async () => {
    const uninsured = await create('uninsured', { insurance: false });
    expect(uninsured.quote.insuranceMinor).toBe(0);
    await svc.intake({ shipmentId: uninsured.shipment.id, userId: originOwner });
    await expect(svc.openClaim({
      shipmentId: uninsured.shipment.id, userId: sender, kind: 'loss',
      amountMinor: 100, evidence: 'gone',
    })).rejects.toMatchObject({ code: 'parcel_claim_uninsured' });
    // Recipient-paid premium is collected only at pickup, so a loss
    // before pickup was never insured either.
    const recipientInsured = await create('uninsured-recipient', {
      paymentMode: 'recipient_credit', recipientFeeKeys: ['insurance'],
    });
    await svc.recipientConsent({
      shipmentId: recipientInsured.shipment.id, userId: recipient,
      expectedAmountMinor: recipientInsured.quote.insuranceMinor,
    });
    await svc.intake({
      shipmentId: recipientInsured.shipment.id, userId: originOwner,
    });
    await expect(svc.openClaim({
      shipmentId: recipientInsured.shipment.id, userId: sender,
      kind: 'loss', amountMinor: 100, evidence: 'gone',
    })).rejects.toMatchObject({ code: 'parcel_claim_uninsured' });
  });

  test('storage clock closes on terminal status', async () => {
    const { shipment } = await create('storage-terminal');
    await toDest(shipment.id);
    await pool.query(
      `UPDATE logistics_shipments
          SET arrived_dest_at = NOW() - INTERVAL '20 days' WHERE id = $1`,
      [shipment.id]);
    const dueView = await svc.getShipment({
      shipmentId: shipment.id, userId: recipient,
    });
    expect(dueView.shipment.storage_fee_due_minor).toBeGreaterThan(0);
    await svc.returnShipment({
      shipmentId: shipment.id, userId: destOwner, note: 'never picked up',
    });
    const closedView = await svc.getShipment({
      shipmentId: shipment.id, userId: recipient,
    });
    expect(closedView.shipment.storage_fee_due_minor).toBe(0);
    const recipientBefore = await balance(recipient);
    await expect(svc.payStorageFee({
      shipmentId: shipment.id, userId: recipient,
    })).rejects.toMatchObject({ code: 'parcel_transition_invalid' });
    expect(await balance(recipient)).toBe(recipientBefore);
  });

  test('custody privacy is scoped by stage', async () => {
    const { shipment } = await create('privacy', {
      landmarkNote: 'blue gate by the market',
    });
    // Destination station before arrival: tracking stub only.
    const destView = await svc.getShipment({
      shipmentId: shipment.id, userId: destOwner,
    });
    expect(destView.shipment.recipient_name).toBeUndefined();
    expect(destView.shipment.recipient_phone).toBeUndefined();
    expect(destView.shipment.landmark_note).toBeUndefined();
    expect(destView.shipment.declared_value_minor).toBeUndefined();
    expect(destView.shipment.total_minor).toBeUndefined();
    expect(destView.shipment.price_breakdown).toBeUndefined();
    expect(destView.shipment.sender_user_id).toBeUndefined();
    expect(destView.escrow).toEqual([]);
    // Origin station at intake stage: contents for safety, no money
    // or recipient contact details.
    const originView = await svc.getShipment({
      shipmentId: shipment.id, userId: originOwner,
    });
    expect(originView.shipment.contents_category).toBe('general');
    expect(originView.shipment.recipient_phone).toBeUndefined();
    expect(originView.shipment.recipient_name).toBeUndefined();
    expect(originView.shipment.total_minor).toBeUndefined();
    expect(originView.shipment.partner_reference).toBeUndefined();
    await svc.intake({ shipmentId: shipment.id, userId: originOwner });
    await svc.driverAccept({ shipmentId: shipment.id, userId: driver });
    const driverView = await svc.getShipment({
      shipmentId: shipment.id, userId: driver,
    });
    expect(driverView.shipment.declared_value_minor).toBe(10000);
    expect(driverView.shipment.recipient_phone).toBeUndefined();
    expect(driverView.shipment.recipient_name).toBeUndefined();
    expect(driverView.shipment.total_minor).toBeUndefined();
    expect(driverView.escrow).toEqual([]);
    await svc.confirmHandoff({ shipmentId: shipment.id, userId: originOwner });
    // Origin stage has passed after dispatch: back to a stub.
    const originAfter = await svc.getShipment({
      shipmentId: shipment.id, userId: originOwner,
    });
    expect(originAfter.shipment.contents_category).toBeUndefined();
    expect(originAfter.shipment.recipient_name).toBeUndefined();
    // Sender still sees the whole parcel and ledger.
    const senderView = await svc.getShipment({
      shipmentId: shipment.id, userId: sender,
    });
    expect(senderView.shipment.recipient_phone).toBe('+50900000000');
    expect(senderView.escrow.length).toBeGreaterThan(0);
  });
  test('bond forfeiture: driver-custody loss slashes, others free (D-2292)', async () => {
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x','Slash','Driver','customer') RETURNING id`,
      [`${tag}-slash-driver@example.invalid`]);
    const slashDriver = rows[0].id;
    await seed(slashDriver, 50000, 'seed-slash-driver');
    await svc.registerDriver({
      userId: slashDriver, vehicleType: 'moto', bondMinor: 40000,
      bondCurrency: 'EUR',
    });
    const bondOf = async () => {
      const r = await pool.query(
        'SELECT bond_minor, bond_currency, custody_breaks FROM logistics_driver_profiles WHERE user_id = $1',
        [slashDriver]);
      return r.rows[0];
    };
    const high = { declaredValueMinor: 50000 };
    // Station leg: accepted but not dispatched. Driver attribution
    // refuses on the evidence; station attribution pays and frees.
    const stationParcel = await create('bond-station-loss', high);
    await svc.intake({ shipmentId: stationParcel.shipment.id, userId: originOwner });
    const stationAccepted = await svc.driverAccept({
      shipmentId: stationParcel.shipment.id, userId: slashDriver,
    });
    expect(stationAccepted.shipment.driver_bond_hold_minor).toBeGreaterThan(0);
    const stationClaim = await svc.openClaim({
      shipmentId: stationParcel.shipment.id, userId: sender, kind: 'loss',
      amountMinor: 100, evidence: 'gone at origin',
    });
    await expect(svc.decideClaim({
      claimId: stationClaim.claim.id, adminUserId: admin, approve: true,
      attribution: 'driver_custody',
    })).rejects.toMatchObject({ code: 'parcel_bond_attribution_unsupported' });
    // Paid loss without explicit attribution refuses.
    await expect(svc.decideClaim({
      claimId: stationClaim.claim.id, adminUserId: admin, approve: true,
    })).rejects.toMatchObject({ code: 'parcel_claim_attribution_required' });
    const stationDecided = await svc.decideClaim({
      claimId: stationClaim.claim.id, adminUserId: admin, approve: true,
      attribution: 'station_custody',
    });
    expect(stationDecided.bondSlashMinor).toBe(0);
    expect(Number((await bondOf()).bond_minor)).toBe(40000);
    // Exculpated driver leg: dispatched, admin records exculpation,
    // bond frees in full.
    const exculpatedParcel = await create('bond-exculpated-loss', high);
    await svc.intake({ shipmentId: exculpatedParcel.shipment.id, userId: originOwner });
    await svc.driverAccept({
      shipmentId: exculpatedParcel.shipment.id, userId: slashDriver,
    });
    await svc.confirmHandoff({
      shipmentId: exculpatedParcel.shipment.id, userId: originOwner,
    });
    const exculpatedClaim = await svc.openClaim({
      shipmentId: exculpatedParcel.shipment.id, userId: sender, kind: 'loss',
      amountMinor: 100, evidence: 'robbed, police report attached',
    });
    const exculpatedDecided = await svc.decideClaim({
      claimId: exculpatedClaim.claim.id, adminUserId: admin, approve: true,
      attribution: 'exculpated', note: 'robbery report verified',
    });
    expect(exculpatedDecided.bondSlashMinor).toBe(0);
    expect(Number((await bondOf()).bond_minor)).toBe(40000);
    // Driver-custody loss: slash capped at the reservation, pool
    // bears only the remainder, reduction blocked while open.
    const parcel = await create('bond-driver-loss', high);
    await svc.intake({ shipmentId: parcel.shipment.id, userId: originOwner });
    const accepted = await svc.driverAccept({
      shipmentId: parcel.shipment.id, userId: slashDriver,
    });
    const hold = accepted.shipment.driver_bond_hold_minor;
    expect(hold).toBeGreaterThan(0);
    expect(hold).toBeLessThan(40000);
    await svc.confirmHandoff({ shipmentId: parcel.shipment.id, userId: originOwner });
    const claimAmount = hold + 100;
    const { claim } = await svc.openClaim({
      shipmentId: parcel.shipment.id, userId: sender, kind: 'loss',
      amountMinor: claimAmount, evidence: 'custody ends in driver leg',
    });
    // Reduction above the reservation still blocks while the loss
    // claim is open, and while decided-unpaid (approved).
    await expect(svc.registerDriver({
      userId: slashDriver, vehicleType: 'moto', bondMinor: 39000,
      bondCurrency: 'EUR',
    })).rejects.toMatchObject({ code: 'parcel_bond_reduction_blocked_claim' });
    await pool.query(
      "UPDATE logistics_parcel_claims SET status = 'approved' WHERE id = $1",
      [claim.id]);
    await expect(svc.registerDriver({
      userId: slashDriver, vehicleType: 'moto', bondMinor: 39000,
      bondCurrency: 'EUR',
    })).rejects.toMatchObject({ code: 'parcel_bond_reduction_blocked_claim' });
    await pool.query(
      "UPDATE logistics_parcel_claims SET status = 'open' WHERE id = $1",
      [claim.id]);
    const offers = await svc.driverOffers({ userId: slashDriver });
    expect(offers.bondReductionBlocked).toBe(true);
    expect(offers.openLossClaims).toBe(1);
    const overview = await svc.adminOverview();
    const queued = overview.openClaims.find((c) => c.id === claim.id);
    expect(queued.bond_evidence.driverCustodySupported).toBe(true);
    expect(queued.bond_slash_preview_minor).toBe(hold);
    // Currency mismatch fails closed instead of converting.
    await pool.query(
      "UPDATE logistics_driver_profiles SET bond_currency = 'USD' WHERE user_id = $1",
      [slashDriver]);
    await expect(svc.decideClaim({
      claimId: claim.id, adminUserId: admin, approve: true,
      attribution: 'driver_custody',
    })).rejects.toMatchObject({ code: 'parcel_bond_currency_mismatch' });
    await pool.query(
      "UPDATE logistics_driver_profiles SET bond_currency = 'EUR' WHERE user_id = $1",
      [slashDriver]);
    const senderBefore = await balance(sender);
    const driverBefore = await balance(slashDriver);
    const decided = await svc.decideClaim({
      claimId: claim.id, adminUserId: admin, approve: true,
      attribution: 'driver_custody', note: 'no exculpating scan',
    });
    expect(decided.claim.status).toBe('paid');
    expect(decided.claim.loss_attribution).toBe('driver_custody');
    expect(decided.claim.bond_slash_minor).toBe(hold);
    expect(decided.claim.attributed_driver_user_id).toBe(slashDriver);
    expect(decided.bondSlashMinor).toBe(hold);
    expect(decided.poolRemainderMinor).toBe(100);
    expect(await balance(sender)).toBe(senderBefore + claimAmount);
    // Slash is not a second wallet debit: the bond was already held.
    expect(await balance(slashDriver)).toBe(driverBefore);
    const profile = await bondOf();
    expect(Number(profile.bond_minor)).toBe(40000 - hold);
    expect(profile.custody_breaks).toBe(1);
    const forfeiture = await pool.query(
      `SELECT COALESCE(SUM(amount_minor),0) AS total, COUNT(*)::int AS n
         FROM logistics_escrow_entries
        WHERE shipment_id = $1 AND kind = 'bond_forfeiture'`,
      [parcel.shipment.id]);
    expect(Number(forfeiture.rows[0].total)).toBe(hold);
    expect(forfeiture.rows[0].n).toBe(1);
    const view = await svc.getShipment({
      shipmentId: parcel.shipment.id, userId: sender,
    });
    expect(view.shipment.status).toBe('lost');
    expect(view.shipment.driver_bond_hold_minor).toBe(0);
    expect(view.custody.some((c) => c.event_type === 'bond_slashed')).toBe(true);
    // Replay decides nothing twice and slashes nothing twice.
    await expect(svc.decideClaim({
      claimId: claim.id, adminUserId: admin, approve: true,
      attribution: 'driver_custody',
    })).rejects.toMatchObject({ code: 'parcel_claim_decided' });
    expect(Number((await bondOf()).bond_minor)).toBe(40000 - hold);
    // After the paid decision the remaining bond can be withdrawn.
    const withdrawn = await svc.registerDriver({
      userId: slashDriver, vehicleType: 'moto', bondMinor: 0,
      bondCurrency: 'EUR',
    });
    expect(withdrawn.driver.bond_minor).toBe(0);
    expect(await balance(slashDriver)).toBe(driverBefore + 40000 - hold);
    const after = await svc.driverOffers({ userId: slashDriver });
    expect(after.bondSlashedByCurrency).toEqual({ EUR: hold });
    expect(after.recentBondSlashes[0].tracking_code)
      .toBe(parcel.shipment.tracking_code);
  });

});
