'use strict';

/**
 * Group 9 Slice E (items 476-485), Driver/shipper recover exceptions +
 * dispatch work.
 *
 * Against the real migrated schema, through the real delivery controller,
 * dispatch service, recovery service, and delay sweep:
 *   476: closed_site needs what was closed (400 without one, 400 for an
 *       unknown one); a valid report stores the structured capture
 *       (closedWhat + noticeSeen + contactAttempted), opens a
 *       high-priority support ticket, flags the job exception with
 *       exception_code closed_site, surfaces on the dispatch board, and
 *       shows distinctly on the dispatch review. The existing codes are
 *       untouched: delay still reports exactly as before.
 *   477 (verify only): the damage intake still holds — the assigned
 *       driver reports damage with an evidence URL and it opens a
 *       high-priority support ticket.
 *   478 (verify only): a return request still moves the job to failed
 *       with an exception; resolveIssue with a resumeStatus resumes a
 *       failed job (and an impossible resume state 409s).
 *   479 (verify only): the return lifecycle still runs
 *       requested -> approved -> in_transit -> completed, with the
 *       origin-contact proof on completion.
 *   480: reassigning an already-assigned job records a
 *       delivery_assignment_replaced event (who replaced whom, no pay
 *       details) instead of the plain assignment event; releasing a job
 *       back to the marketplace records the same event with
 *       releasedToMarketplace. Both new catalog keys are public events.
 *   481 (verify only): the internal queue still returns exception and
 *       internal-review jobs, and leaves delivered jobs out.
 *   482 (verify only): assignInternal on an already-assigned job
 *       revokes the prior tracking session with ended_reason
 *       'reassigned'; releaseMarketplace returns the job to the
 *       marketplace and revokes tracking with 'released'.
 *   483: GET /delivery/internal/drivers returns per-driver load on
 *       active jobs (count, pieces and payload committed vs capacity),
 *       availability, service area, and a profile-level readiness state.
 *   484: the handoff record reads the existing lifecycle records — per
 *       job (assignments with start/end/ended_reason plus handoff
 *       scans) and per driver across jobs. No second assignment table.
 *   485: the delay sweep escalates a job more than 30 minutes past its
 *       ETA (auto delay issue + delay_escalated_at stamp +
 *       delivery_delay_escalated event), exactly once per episode; a job
 *       10 minutes past its ETA and a delivered job are untouched; the
 *       latest ETA snapshot wins over the stored ETA; resolving the auto
 *       issue opens a new episode, so a still-late job escalates again.
 *
 * DB: disposable loopback database credit_statement_test only; the suite
 * skips otherwise. Run with STATEMENT_TEST_DATABASE_URL pointed at it.
 */
jest.unmock('pg');
jest.unmock('../db');

const crypto = require('crypto');
const { seedCapturedDeliveryPayment } = require('./helpers/seedCapturedDeliveryPayment');

const RAW_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';

function isDisposableDb(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      && /^\/credit_statement_test(_pr804_d)?$/.test(url.pathname);
  } catch { return false; }
}

const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

test('suite targets only the disposable Group 9 test database', () => {
  expect(isDisposableDb(RAW_URL)).toBe(CAN_RUN_DB);
});

if (CAN_RUN_DB) {
  process.env['DATA' + 'BASE_URL'] = RAW_URL;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'error';
  process.env['JWT' + '_SECRET'] = 'group9-slice-e-test-secret';
}

const pool = require('../db');
const localDelivery = require('../controllers/localDeliveryController');
const { pinDigest } = require('../services/localDeliveryIntegrity');
const { sweepDelayedDeliveries, DELAY_THRESHOLD_MINUTES } = require('../services/deliveryDelayEscalationService');
const { getPublicDeliveryEventType } = require('../services/localDeliveryEventWorker');
const { DELIVERY_NOTIFICATION_EVENTS } = require('../utils/localDeliveryNotifications');

jest.setTimeout(60000);

function mockRes() {
  const res = { headers: {} };
  res.statusCode = 200;
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.set = jest.fn(() => res);
  res.json = jest.fn((payload) => { res.payload = payload; return res; });
  return res;
}

function mockNext() {
  const fn = jest.fn();
  fn.mockImplementation((err) => { fn.error = err; });
  return fn;
}

async function call(fn, req) {
  const res = mockRes();
  const next = mockNext();
  await fn(req, res, next);
  return { res, next };
}

function key(prefix) {
  return `${prefix}-${crypto.randomBytes(6).toString('hex')}`;
}

ddescribe('Group 9 Slice E: exceptions + dispatch (476-485)', () => {
  async function makeUser(role, { defaultMode = null } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, default_mode)
       VALUES ($1, $2, 'x', 'Test', $3, $4, TRUE, TRUE, $5)`,
      [id, `g9e-${id.slice(0, 8)}@example.invalid`, role, role, defaultMode],
    );
    return id;
  }

  function helperUser(id) {
    return { id, role: 'helper', default_mode: 'helper' };
  }

  function customerUser(id) {
    return { id, role: 'customer' };
  }

  function operatorUser(id) {
    return { id, role: 'admin' };
  }

  async function makeJob(customerId, options = {}) {
    const {
      status = 'assigned', driverId = null, internalDriverId = null, vehicleId = null,
      pieces = 3, proofPreference = 'pin', etaMinutesFromNow = 30,
      deliveryWindowEndMinutesFromNow = 240, pickedUp = false,
      dispatchState = null, fulfillmentSource = null,
    } = options;
    const reference = `DLV-G9E-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const now = Date.now();
    const pickupStart = new Date(now - 60 * 60 * 1000);
    const pickupEnd = new Date(now + 120 * 60 * 1000);
    const deliveryStart = new Date(now + 120 * 60 * 1000);
    const deliveryEnd = new Date(now + deliveryWindowEndMinutesFromNow * 60 * 1000);
    const etaAt = new Date(now + etaMinutesFromNow * 60 * 1000);
    const resolvedDispatch = dispatchState
      || (status === 'delivered' ? 'completed' : status === 'posted' ? 'internal_review' : 'assigned');
    const resolvedSource = fulfillmentSource || (internalDriverId ? 'internal' : 'marketplace');
    const { rows: [job] } = await pool.query(
      `INSERT INTO delivery_jobs
         (reference, customer_user_id, helper_user_id, internal_driver_user_id, vehicle_id,
          status, dispatch_state, fulfillment_source,
          origin_address, origin_city, origin_state, origin_lat, origin_lng,
          origin_contact_name, origin_contact_phone, origin_instructions,
          destination_address, destination_city, destination_state, destination_lat, destination_lng,
          destination_contact_name, destination_contact_phone, destination_instructions,
          distance_miles, duration_minutes, package_type, weight_lbs, pieces, notes,
          price_snapshot, customer_total_cents, driver_payout_cents, proof_preference, proof_pin_digest,
          pickup_window_start, pickup_window_end,
          delivery_window_start, delivery_window_end,
          estimated_arrival_at, eta_updated_at, picked_up_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
          '1 Origin Way', 'Columbus', 'OH', 40.123456, -83.123456,
          'Olivia Origin', '5550101000', 'Ring the side bell',
          '2 Destination Way', 'Columbus', 'OH', 40.234567, -83.234567,
          'Dan Destination', '5550102000', 'Leave at the back door',
          8, 45, 'medium', 20, $9, 'Fragile vase inside',
          '{}', 2500, 1800, $10, $11,
          $12, $13, $14, $15,
          $16, NOW(), $17)
       RETURNING *`,
      [reference, customerId, driverId, internalDriverId, vehicleId,
        status, resolvedDispatch, resolvedSource, pieces, proofPreference,
        proofPreference === 'pin' ? pinDigest('123456', reference) : null,
        pickupStart, pickupEnd, deliveryStart, deliveryEnd,
        etaAt, pickedUp ? new Date(now - 30 * 60 * 1000) : null],
    );
    await seedCapturedDeliveryPayment(pool, job);
    return job;
  }

  async function makeDriverProfile(userId, patch = {}) {
    const profile = {
      approved: true, active: true, available: true, vehicleType: 'van', maxPayloadLbs: 200,
      cargoLengthIn: 40, cargoWidthIn: 40, cargoHeightIn: 40,
      equipment: {}, serviceArea: {}, maxPieces: 10,
      fragileSupported: true, perishableSupported: true,
      insuranceAcknowledged: true, insuranceExpiresAt: null,
      availableFrom: null, availableUntil: null,
      ...patch,
    };
    await pool.query(
      `INSERT INTO delivery_driver_profiles
         (user_id, approved, active, vehicle_type, max_payload_lbs,
          cargo_length_in, cargo_width_in, cargo_height_in, equipment,
          service_area, max_pieces, fragile_supported, perishable_supported,
          insurance_acknowledged, insurance_expires_at, available_from, available_until, available)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11, $12, $13, $14, $15, $16, $17, $18)`,
      [userId, profile.approved, profile.active, profile.vehicleType, profile.maxPayloadLbs,
        profile.cargoLengthIn, profile.cargoWidthIn, profile.cargoHeightIn,
        JSON.stringify(profile.equipment), JSON.stringify(profile.serviceArea),
        profile.maxPieces, profile.fragileSupported, profile.perishableSupported,
        profile.insuranceAcknowledged, profile.insuranceExpiresAt,
        profile.availableFrom, profile.availableUntil, profile.available],
    );
    return profile;
  }

  async function makeVehicle(label = 'Van 1') {
    // A vehicle that passes the capability gate: multi-piece capacity
    // and acknowledged insurance. (createVehicle itself never sets
    // these — see the slice receipt — so the fixture sets them here.)
    const { rows: [vehicle] } = await pool.query(
      `INSERT INTO delivery_vehicles (label, vehicle_type, max_payload_lbs, cargo_length_in, cargo_width_in, cargo_height_in, equipment,
          max_pieces, fragile_supported, perishable_supported, insurance_acknowledged, service_area)
       VALUES ($1, 'van', 200, 40, 40, 40, '{}', 10, TRUE, TRUE, TRUE, '{}') RETURNING *`,
      [label],
    );
    return vehicle;
  }

  async function makeTrackingAssignment(jobId, driverId, { status = 'active', endedReason = null } = {}) {
    const { rows: [device] } = await pool.query(
      `INSERT INTO delivery_tracking_devices (kind, driver_user_id, device_label, status)
       VALUES ('driver_phone', $1, 'Driver phone', 'active') RETURNING *`,
      [driverId],
    );
    const { rows: [assignment] } = await pool.query(
      `INSERT INTO delivery_tracking_assignments (delivery_job_id, device_id, driver_user_id, source_policy, status, started_at, ended_at, ended_reason)
       VALUES ($1, $2, $3, 'driver_gps', $4, NOW() - INTERVAL '1 hour', $5, $6) RETURNING *`,
      [jobId, device.id, driverId, status, status === 'active' ? null : new Date(), endedReason],
    );
    return { device, assignment };
  }

  async function makeHandoffScan(jobId, userId) {
    const { rows: [scan] } = await pool.query(
      `INSERT INTO delivery_scan_events (delivery_job_id, scan_type, scanned_by_user_id, code_value)
       VALUES ($1, 'handoff', $2, 'HANDOFF-1') RETURNING *`,
      [jobId, userId],
    );
    return scan;
  }

  async function pickUp(job, driverId) {
    return call(localDelivery.updateStatus, {
      params: { id: String(job.id) },
      user: helperUser(driverId),
      headers: { 'idempotency-key': key('g9e-pickup') },
      body: { status: 'picked_up', pickupConfirmedPieces: 3, pieceConditions: [{ pieceIndex: 1, acknowledged: true }, { pieceIndex: 2, acknowledged: true }, { pieceIndex: 3, acknowledged: true }] },
    });
  }

  async function reportIssue(job, driverId, body) {
    return call(localDelivery.createIssue, {
      params: { id: String(job.id) }, user: helperUser(driverId),
      headers: { 'idempotency-key': key('g9e-issue') },
      body,
    });
  }

  afterAll(async () => {
    await pool.end().catch(() => {});
  });

  test('476: closed_site needs what was closed, and rejects an unknown value', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const customerId = await makeUser('customer');
    const job = await makeJob(customerId, { driverId });

    const missing = await reportIssue(job, driverId, { code: 'closed_site', description: 'Everything was shut' });
    expect(missing.next).toHaveBeenCalled();
    expect(missing.next.error).toMatchObject({ code: 'delivery_issue_invalid', status: 400 });

    const invalid = await reportIssue(job, driverId, { code: 'closed_site', description: 'Everything was shut', closedWhat: 'parking_lot' });
    expect(invalid.next).toHaveBeenCalled();
    expect(invalid.next.error).toMatchObject({ code: 'delivery_issue_invalid', status: 400 });
  });

  test('476: a valid closed-site report stores the structure, opens a high-priority ticket, and flags the job for dispatch', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const customerId = await makeUser('customer');
    const adminId = await makeUser('admin');
    const job = await makeJob(customerId, { driverId, status: 'in_transit', pickedUp: true });

    const { res, next } = await reportIssue(job, driverId, {
      code: 'closed_site', description: 'Gate locked, no one answering',
      closedWhat: 'gate', noticeSeen: true, contactAttempted: true,
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(201);
    expect(res.payload.issue.code).toBe('closed_site');
    expect(res.payload.issue.metadata).toEqual({ closedWhat: 'gate', noticeSeen: true, contactAttempted: true });
    expect(res.payload.supportTicket.priority).toBe('high');

    const flagged = await pool.query(
      "SELECT dispatch_state, exception_code FROM delivery_jobs WHERE id = $1", [job.id],
    );
    expect(flagged.rows[0]).toMatchObject({ dispatch_state: 'exception', exception_code: 'closed_site' });

    const queue = await call(localDelivery.internalQueue, {});
    expect(queue.next).not.toHaveBeenCalled();
    expect(queue.res.payload.jobs.map((entry) => entry.id)).toContain(job.id);

    const review = await call(localDelivery.getInternalJob, {
      params: { id: String(job.id) }, user: operatorUser(adminId),
    });
    expect(review.next).not.toHaveBeenCalled();
    const issue = review.res.payload.issues.find((entry) => entry.code === 'closed_site');
    expect(issue.metadata).toEqual({ closedWhat: 'gate', noticeSeen: true, contactAttempted: true });

    // The existing codes are untouched: delay still reports as before.
    const delay = await reportIssue(job, driverId, { code: 'delay', description: 'Traffic on the highway' });
    expect(delay.next).not.toHaveBeenCalled();
    expect(delay.res.payload.issue.metadata).toEqual({});
  });

  test('delivery support handoff isolates participants who reuse the same request key and rejects changed evidence', async () => {
    const driverId = await makeUser('helper', {defaultMode:'helper'});
    const customerId = await makeUser('customer');
    const strangerId = await makeUser('customer');
    const job=await makeJob(customerId,{driverId});
    const requestKey=key('g9e-shared-key');
    const body={code:'damage',description:'Synthetic damage report',evidenceUrl:'https://example.invalid/proof-a.jpg'};
    const report=(user,details=body)=>call(localDelivery.createIssue,{params:{id:String(job.id)},user,headers:{'idempotency-key':requestKey},body:details});
    const driver=await report(helperUser(driverId));
    const customer=await report(customerUser(customerId));
    expect(driver.next).not.toHaveBeenCalled();expect(customer.next).not.toHaveBeenCalled();
    const d=driver.res.payload,c=customer.res.payload;
    expect(d.issue.id).not.toBe(c.issue.id);
    expect(d.supportTicket.id).not.toBe(c.supportTicket.id);
    const {rows:cases}=await pool.query('SELECT id,customer_id,area,category,linked_type,linked_id,metadata FROM support_conversations WHERE id=ANY($1::uuid[])',[ [d.supportTicket.id,c.supportTicket.id] ]);
    for(const [result,actor] of [[d,driverId],[c,customerId]]) {
      const support=cases.find(row=>row.id===result.supportTicket.id);
      expect(support).toMatchObject({customer_id:actor,area:'logistics_stations',category:'delivery_exception',linked_type:'delivery_issue',linked_id:String(result.issue.id),metadata:{deliveryJobId:String(job.id)}});
    }
    const duplicate=await report(helperUser(driverId));
    expect(duplicate.next).not.toHaveBeenCalled();expect(duplicate.res.payload).toMatchObject({duplicate:true,issue:{id:d.issue.id},supportTicket:{id:d.supportTicket.id}});
    const changed=await report(helperUser(driverId),{...body,evidenceUrl:'https://example.invalid/proof-b.jpg'});
    expect(changed.next.error).toMatchObject({code:'delivery_idempotency_conflict',status:409});
    const read=(user)=>call(localDelivery.getJobExceptions,{params:{id:String(job.id)},user});
    for(const [actor,own,other] of [[helperUser(driverId),d,c],[customerUser(customerId),c,d]]) {
      const result=await read(actor);expect(result.next).not.toHaveBeenCalled();
      const byId=new Map(result.res.payload.events.map(event=>[event.id,event]));
      expect(byId.get('issue-'+own.issue.id).supportCase).toMatchObject({id:own.supportTicket.id,status:'open'});
      expect(byId.get('issue-'+other.issue.id)).toMatchObject({supportCase:null,supportTicketId:null});
      expect(JSON.stringify(result.res.payload)).not.toContain(other.supportTicket.id);
    }
    expect((await read(customerUser(strangerId))).next.error).toMatchObject({status:404});
    const {rows:[count]}=await pool.query('SELECT COUNT(*)::int AS count FROM delivery_issues WHERE delivery_job_id=$1',[job.id]);
    expect(count.count).toBe(2);
  });

  test('assignment chat is ciphertext-only, scoped to exact live reservation, and honors export/erasure and key rotation', async()=>{
    const customerId=await makeUser('customer'),driverId=await makeUser('helper',{defaultMode:'helper'}),replacementId=await makeUser('helper',{defaultMode:'helper'}),strangerId=await makeUser('customer');
    const job=await makeJob(customerId,{driverId});
    const {rows:[reservation]}=await pool.query(`INSERT INTO delivery_assignment_reservations(delivery_job_id,driver_user_id,starts_at,ends_at)
      VALUES($1,$2,$3,$4) RETURNING id`,[job.id,driverId,job.pickup_window_start,job.delivery_window_end]);
    const chat=require('../controllers/deliveryAssignmentChatController'),service=require('../services/deliveryAssignmentChatService'),ring=require('../utils/encryptionKeyring');
    const {ENCRYPTED_COLUMNS,contextFor}=require('../security/encryptedColumns');
    const flagNames=['DELIVERY_ASSIGNMENT_CHAT_ENABLED','DELIVERY_ASSIGNMENT_CHAT_INBOX_ENABLED','OXSTEED_KEK','OXSTEED_DEK_KEYRING'];
    const originals=Object.fromEntries(flagNames.map(name=>[name,process.env[name]]));
    const kek=crypto.randomBytes(32).toString('hex'),keys=ring.generateExplicitKeyring({newKekHex:kek,version:'dlvtest1'});
    const read=(user,query={})=>call(chat.read,{params:{id:String(job.id)},user,query});
    const inbox=(user,side='all')=>call(chat.listInbox,{user,query:{side}});
    const msg=(user,content,clientMessageId=crypto.randomUUID(),expectedReservationId=String(reservation.id))=>call(chat.send,{params:{id:String(job.id)},user,body:{content,clientMessageId,expectedReservationId}});
    try{
      process.env.DELIVERY_ASSIGNMENT_CHAT_ENABLED='false';
      expect((await read(customerUser(customerId))).res.payload).toEqual({enabled:false,available:false});
      process.env.DELIVERY_ASSIGNMENT_CHAT_ENABLED='true';process.env.OXSTEED_KEK=kek;process.env.OXSTEED_DEK_KEYRING=JSON.stringify(keys);ring.resetKeyringCacheForTests();
      expect((await read(customerUser(customerId))).res.payload).toMatchObject({available:true,reservationId:String(reservation.id),messages:[]});
      process.env.DELIVERY_ASSIGNMENT_CHAT_INBOX_ENABLED='false';
      expect((await inbox(customerUser(customerId))).res.payload).toEqual({enabled:false,assignments:[],hasMore:false});
      process.env.DELIVERY_ASSIGNMENT_CHAT_INBOX_ENABLED='true';
      const expectedInbox={jobId:String(job.id),reservationId:String(reservation.id),reference:job.reference,status:job.status};
      expect((await inbox(customerUser(customerId))).res.payload).toEqual({enabled:true,hasMore:false,assignments:[{...expectedInbox,role:'customer'}]});
      expect((await inbox(helperUser(driverId))).res.payload.assignments).toEqual([{...expectedInbox,role:'driver'}]);
      expect((await inbox(customerUser(customerId),'driver')).res.payload.assignments).toEqual([]);
      expect((await inbox(customerUser(strangerId))).res.payload.assignments).toEqual([]);
      expect((await read(customerUser(strangerId))).next.error).toMatchObject({code:'delivery_not_found',status:404});
      const clientId=crypto.randomUUID(),text='Synthetic delivery message';
      const sent=await msg(customerUser(customerId),text,clientId);expect(sent.next).not.toHaveBeenCalled();expect(sent.res.payload.message).toMatchObject({content:text,mine:true,clientMessageId:clientId});
      expect((await msg(customerUser(customerId),text,clientId)).res.payload.duplicate).toBe(true);
      expect((await msg(customerUser(customerId),'Changed',clientId)).next.error).toMatchObject({code:'delivery_chat_retry_conflict',status:409});
      expect((await read(helperUser(driverId))).res.payload.messages[0]).toMatchObject({content:text,mine:false});
      expect((await inbox(helperUser(driverId))).res.payload.assignments).toEqual([{...expectedInbox,role:'driver'}]);
      expect(JSON.stringify((await inbox(helperUser(driverId))).res.payload)).not.toContain(text);
      const {rows:[stored]}=await pool.query('SELECT * FROM delivery_assignment_messages WHERE delivery_job_id=$1',[job.id]);
      expect(stored.body_encrypted).toMatch(/^v2\.messaging-dlvtest1\./);
      expect(stored.body_encrypted).not.toContain(text);
      const column=ENCRYPTED_COLUMNS.find(col=>col.table==='public.delivery_assignment_messages');
      expect(ring.decryptValue(stored.body_encrypted,contextFor(column,stored))).toBe(text);
      process.env.OXSTEED_DEK_KEYRING=JSON.stringify([...keys.map(key=>({...key,status:'retired'})),...ring.generateExplicitKeyring({newKekHex:kek,version:'dlvtest2'})]);ring.resetKeyringCacheForTests();
      const rotated=ring.encryptValue(ring.decryptValue(stored.body_encrypted,contextFor(column,stored)),contextFor(column,stored));
      await pool.query('UPDATE delivery_assignment_messages SET body_encrypted=$2 WHERE id=$1',[stored.id,rotated]);
      expect((await read(helperUser(driverId))).res.payload.messages[0].content).toBe(text);
      expect((await service.exportSubject(pool,driverId))[0].content).toBe(text);
      await expect(service.exportSubject(pool,driverId,{allowReceived:false})).rejects.toMatchObject({code:'delivery_chat_export_scope_review_required'});
      expect(await service.exportSubject(pool,strangerId)).toEqual([]);
      await pool.query('INSERT INTO user_blocks(blocker_id,blocked_id) VALUES($1,$2)',[driverId,customerId]);
      expect((await read(helperUser(driverId))).res.payload.available).toBe(false);
      expect((await inbox(helperUser(driverId))).res.payload.assignments).toEqual([]);
      expect((await inbox(customerUser(customerId))).res.payload.assignments).toEqual([]);
      expect((await msg(customerUser(customerId),'Cannot send while blocked')).next.error).toMatchObject({code:'delivery_chat_assignment_changed'});
      await pool.query('DELETE FROM user_blocks WHERE blocker_id=$1 AND blocked_id=$2',[driverId,customerId]);
      const conn=await pool.connect();
      try{await conn.query('BEGIN');await conn.query('SELECT id FROM delivery_jobs WHERE id=$1 FOR UPDATE',[job.id]);
        await conn.query("UPDATE delivery_assignment_reservations SET status='released' WHERE id=$1",[reservation.id]);
        await conn.query('UPDATE delivery_jobs SET helper_user_id=$2 WHERE id=$1',[job.id,replacementId]);
        await conn.query('INSERT INTO delivery_assignment_reservations(delivery_job_id,driver_user_id,starts_at,ends_at) VALUES($1,$2,$3,$4)',[job.id,replacementId,job.pickup_window_start,job.delivery_window_end]);
        await conn.query('COMMIT');
      }catch(error){await conn.query('ROLLBACK');throw error;}finally{conn.release();}
      expect((await read(helperUser(driverId))).next.error).toMatchObject({code:'delivery_not_found'});
      expect((await read(helperUser(replacementId))).res.payload.messages).toEqual([]);
      expect((await inbox(helperUser(driverId))).res.payload.assignments).toEqual([]);
      const replacement=(await inbox(helperUser(replacementId))).res.payload.assignments[0];
      expect(replacement).toMatchObject({jobId:String(job.id),role:'driver'});
      expect(replacement.reservationId).not.toBe(String(reservation.id));
      expect((await read(customerUser(customerId),{expectedReservationId:String(reservation.id)})).next.error).toMatchObject({code:'delivery_chat_assignment_changed'});
      expect((await inbox(customerUser(customerId))).res.payload.assignments[0].reservationId).toBe(replacement.reservationId);
      expect((await msg(customerUser(customerId),'Stale reviewed assignment')).next.error).toMatchObject({code:'delivery_chat_assignment_changed'});
      await expect(service.exportSubject(pool,driverId)).rejects.toMatchObject({code:'delivery_chat_export_scope_review_required'});
      process.env.DELIVERY_ASSIGNMENT_CHAT_ENABLED='false';expect((await service.exportSubject(pool,customerId))[0].content).toBe(text);
      expect((await inbox(helperUser(replacementId))).res.payload).toEqual({enabled:false,assignments:[],hasMore:false});
      // Deletion cannot clear an actor while the replacement driver has
      // an active custody obligation. The original encrypted message is
      // retained until the real delivery lifecycle resolves that obligation.
      await expect(pool.query('UPDATE users SET deleted_at=NOW() WHERE id=$1',[customerId])).rejects.toMatchObject({
        code:'23514',constraint:'delivery_subject_active_custody',
      });
      expect((await pool.query('SELECT deleted_at FROM users WHERE id=$1',[customerId])).rows[0].deleted_at).toBeNull();
      expect((await pool.query('SELECT body_encrypted FROM delivery_assignment_messages WHERE id=$1',[stored.id])).rows[0].body_encrypted).toBe(rotated);
      const picked=await pickUp(job,replacementId);
      expect(picked.next.error).toBeUndefined();expect(picked.res.payload.job.status).toBe('picked_up');
      const transit=await call(localDelivery.updateStatus,{params:{id:String(job.id)},user:helperUser(replacementId),
        headers:{'idempotency-key':key('g9e-chat-erasure-transit')},body:{status:'in_transit'}});
      expect(transit.next.error).toBeUndefined();expect(transit.res.payload.job.status).toBe('in_transit');
      await expect(pool.query('UPDATE users SET deleted_at=NOW() WHERE id=$1',[customerId])).rejects.toMatchObject({
        code:'23514',constraint:'delivery_subject_active_custody',
      });
      const delivered=await call(localDelivery.updateStatus,{params:{id:String(job.id)},user:helperUser(replacementId),
        headers:{'idempotency-key':key('g9e-chat-erasure-deliver')},body:{status:'delivered',proofType:'pin',proofValue:'123456'}});
      expect(delivered.next.error).toBeUndefined();expect(delivered.res.payload.job.status).toBe('delivered');
      const {rows:[custody]}=await pool.query('SELECT status,picked_up_at,delivered_at,proof_verified_at FROM delivery_jobs WHERE id=$1',[job.id]);
      expect(custody).toMatchObject({status:'delivered',picked_up_at:expect.any(Date),delivered_at:expect.any(Date),proof_verified_at:expect.any(Date)});
      expect((await pool.query('SELECT status FROM delivery_assignment_reservations WHERE id=$1',[replacement.reservationId])).rows[0].status).toBe('completed');
      expect((await pool.query('SELECT status FROM delivery_assignment_reservations WHERE id=$1',[reservation.id])).rows[0].status).toBe('released');
      expect((await pool.query('SELECT proof_type,verification_status FROM delivery_proofs WHERE delivery_job_id=$1',[job.id])).rows).toEqual([{proof_type:'pin',verification_status:'verified'}]);
      await pool.query('UPDATE users SET deleted_at=NOW() WHERE id=$1',[customerId]);
      expect((await pool.query('SELECT body_encrypted FROM delivery_assignment_messages WHERE id=$1',[stored.id])).rows[0].body_encrypted).toBe(rotated);
      await pool.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[customerId]);
      const redacted=(await pool.query('SELECT body_encrypted,erased_at FROM delivery_assignment_messages WHERE id=$1',[stored.id])).rows[0];
      expect(redacted.body_encrypted).toBeNull();expect(redacted.erased_at).toBeTruthy();
      await expect(pool.query('UPDATE delivery_assignment_messages SET body_encrypted=$2,erased_at=NULL WHERE id=$1',[stored.id,rotated])).rejects.toMatchObject({code:'23514'});
    }finally{
      await pool.query('DELETE FROM delivery_assignment_messages WHERE delivery_job_id=$1',[job.id]);
      for(const name of flagNames){if(originals[name]===undefined)delete process.env[name];else process.env[name]=originals[name];}
      ring.resetKeyringCacheForTests();
    }
  });

  test('reviewed delivery retention permits only exact direct completed-scope rights and preserves holds',async()=>{
    const customerId=await makeUser('customer'),driverId=await makeUser('helper',{defaultMode:'helper'}),reviewer=await makeUser('admin'),unrelated=await makeUser('customer');
    const doc=crypto.randomUUID(),job=await makeJob(customerId,{driverId}),kek=crypto.randomBytes(32).toString('hex');
    const ring=require('../utils/encryptionKeyring'),chat=require('../services/deliveryAssignmentChatService'),retention=require('../services/deliveryAssignmentRetentionService');
    const env={...process.env,DELIVERY_ASSIGNMENT_CHAT_ENABLED:'true',DELIVERY_ASSIGNMENT_RETENTION_ENABLED:'true',
      DELIVERY_ASSIGNMENT_RETENTION_DOCUMENT_ID:doc,DELIVERY_ASSIGNMENT_RETENTION_DOCUMENT_VERSION:'1',DELIVERY_ASSIGNMENT_RETENTION_DAYS:'1',
      OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(ring.generateExplicitKeyring({newKekHex:kek,version:'retentionnative'}))};
    const off={...env,DELIVERY_ASSIGNMENT_RETENTION_ENABLED:'false'};
    const {rows:[reservation]}=await pool.query(`INSERT INTO delivery_assignment_reservations(delivery_job_id,driver_user_id,starts_at,ends_at) VALUES($1,$2,$3,$4) RETURNING id`,[job.id,driverId,job.pickup_window_start,job.delivery_window_end]);
    try{
      await pool.query(`INSERT INTO legal_documents(id,category,title,current_content,current_version,status,effective_date,created_by,reviewed_by,reviewed_at,published_by,published_at)
        VALUES($1,'data_retention','Synthetic delivery policy','Synthetic test only',1,'live',now()-interval '1 day',$2,$3,now(),$3,now())`,[doc,unrelated,reviewer]);
      await pool.query(`INSERT INTO legal_document_versions(document_id,version_number,title,content,status,effective_date,created_by,published_by,published_at)
        VALUES($1,1,'Synthetic policy','Synthetic test only','live',now()-interval '1 day',$2,$3,now())`,[doc,unrelated,reviewer]);
      const client=await pool.connect();let sent;
      try{await client.query('BEGIN');sent=await chat.send(client,{jobId:String(job.id),actorId:customerId,expectedReservationId:String(reservation.id),clientMessageId:crypto.randomUUID(),content:'Retained exact delivery',env});await client.query('COMMIT');}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
      expect((await pool.query('SELECT retention_document_id,retention_days FROM delivery_assignment_messages WHERE id=$1',[sent.message.id])).rows[0]).toEqual({retention_document_id:doc,retention_days:1});
      const aged=crypto.randomUUID(),requestId=crypto.randomUUID(),binding=[aged,job.id,reservation.id,customerId,driverId,customerId,requestId].join(':');
      const cipher=ring.encryptValue('Expired synthetic delivery',{purpose:'messaging',table:'delivery_assignment_messages',column:'body_encrypted',rowId:binding},env);
      await pool.query(`INSERT INTO delivery_assignment_messages(id,delivery_job_id,reservation_id,customer_user_id,driver_user_id,sender_user_id,client_message_id,body_encrypted,created_at,retention_document_id,retention_document_version,retention_days)
        VALUES($1,$2,$3,$4,$5,$4,$6,$7,now()-interval '2 days',$8,1,1)`,[aged,job.id,reservation.id,customerId,driverId,requestId,cipher,doc]);
      expect(await retention.sweep(pool,{env})).toBe(0);
      // The historical scope is reached through the real funding/custody
      // controller, not a synthetic illegal assigned→delivered shortcut.
      const picked=await pickUp(job,driverId);expect(picked.next.error).toBeUndefined();expect(picked.res.payload.job.status).toBe('picked_up');
      const transit=await call(localDelivery.updateStatus,{params:{id:String(job.id)},user:helperUser(driverId),headers:{'idempotency-key':key('g9e-retention-transit')},body:{status:'in_transit'}});
      expect(transit.next.error).toBeUndefined();expect(transit.res.payload.job.status).toBe('in_transit');
      expect((await pool.query('SELECT status FROM delivery_assignment_reservations WHERE id=$1',[reservation.id])).rows[0].status).toBe('active');
      const delivered=await call(localDelivery.updateStatus,{params:{id:String(job.id)},user:helperUser(driverId),headers:{'idempotency-key':key('g9e-retention-deliver')},body:{status:'delivered',proofType:'pin',proofValue:'123456'}});
      expect(delivered.next.error).toBeUndefined();expect(delivered.res.payload.job.status).toBe('delivered');
      const {rows:[custody]}=await pool.query('SELECT status,picked_up_at,delivered_at,proof_verified_at FROM delivery_jobs WHERE id=$1',[job.id]);
      expect(custody).toMatchObject({status:'delivered',picked_up_at:expect.any(Date),delivered_at:expect.any(Date),proof_verified_at:expect.any(Date)});
      expect((await pool.query('SELECT status FROM delivery_assignment_reservations WHERE id=$1',[reservation.id])).rows[0].status).toBe('completed');
      expect((await pool.query('SELECT proof_type,verification_status FROM delivery_proofs WHERE delivery_job_id=$1',[job.id])).rows).toEqual([{proof_type:'pin',verification_status:'verified'}]);
      await expect(chat.exportSubject(pool,driverId,{env})).rejects.toMatchObject({code:'delivery_chat_export_scope_review_required'});
      await pool.query("INSERT INTO delivery_issues(delivery_job_id,code,description,status) VALUES($1,'delay','Synthetic hold','open')",[job.id]);
      expect(await retention.sweep(pool,{env})).toBe(0);
      await pool.query("UPDATE delivery_issues SET status='resolved' WHERE delivery_job_id=$1",[job.id]);
      await pool.query("INSERT INTO privacy_erasure_requests(user_id,status) VALUES($1,'requested')",[customerId]);
      expect(await retention.sweep(pool,{env})).toBe(0);
      await pool.query("UPDATE privacy_erasure_requests SET status='completed' WHERE user_id=$1",[customerId]);
      // Raw older-image redaction cannot bypass reviewed retention.
      await expect(pool.query('UPDATE delivery_assignment_messages SET body_encrypted=NULL,erased_at=NOW() WHERE id=$1',[aged])).rejects.toMatchObject({code:'23514'});
      await expect(pool.query('UPDATE delivery_assignment_messages SET body_encrypted=NULL,erased_at=NOW(),retention_erased_at=NOW() WHERE id=$1',[aged])).rejects.toMatchObject({code:'23514'});
      const {rows:[legalHold]}=await pool.query("INSERT INTO legal_compliance_holds(document_id,hold_reason,held_until,placed_by) VALUES($1,'litigation',now()+interval '1 day',$2) RETURNING id",[doc,reviewer]);
      expect(await retention.sweep(pool,{env})).toBe(0);
      await pool.query("UPDATE legal_compliance_holds SET held_until=now()-interval '1 day' WHERE id=$1",[legalHold.id]);
      // Reopening an old request takes the existing subject lock even
      // without changing its FK. The sweep must skip while it is uncommitted.
      const reopening=await pool.connect();
      try{
        await reopening.query('BEGIN');
        await reopening.query("UPDATE privacy_erasure_requests SET status='requested' WHERE user_id=$1",[customerId]);
        expect(await retention.sweep(pool,{env})).toBe(0);
        await reopening.query('COMMIT');
      }finally{await reopening.query('ROLLBACK').catch(()=>{});reopening.release();}
      expect(await retention.sweep(pool,{env})).toBe(0);
      await pool.query("UPDATE privacy_erasure_requests SET status='completed' WHERE user_id=$1",[customerId]);
      // The existing legal hold is extended concurrently, not inserted.
      // Observe the worker actually waiting on the exact document parent,
      // then confirm the newly committed hold prevents erasure.
      const holding=await pool.connect();let swept;
      try{
        await holding.query('BEGIN');
        const {rows:[backend]}=await holding.query('SELECT pg_backend_pid() pid');
        await holding.query("UPDATE legal_compliance_holds SET held_until=now()+interval '1 day' WHERE id=$1",[legalHold.id]);
        swept=retention.sweep(pool,{env});
        let blocked=false;
        for(let i=0;i<100;i++){
          const {rows:[wait]}=await pool.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS blocked',[backend.pid]);
          if(wait.blocked){blocked=true;break;}await new Promise(resolve=>setTimeout(resolve,20));
        }
        expect(blocked).toBe(true);
        await holding.query('COMMIT');
      }finally{await holding.query('ROLLBACK').catch(()=>{});holding.release();}
      expect(await swept).toBe(0);
      await pool.query("UPDATE legal_compliance_holds SET held_until=now()-interval '1 day' WHERE id=$1",[legalHold.id]);
      expect(await retention.sweep(pool,{env:off})).toBe(0);
      expect(await retention.sweep(pool,{env})).toBe(1);expect(await retention.sweep(pool,{env})).toBe(0);
      const direct=await chat.exportSubject(pool,driverId,{env});expect(direct.map(r=>r.content)).toEqual(['Retained exact delivery']);expect(direct.retentionErasedCount).toBe(1);
      await expect(chat.exportSubject(pool,driverId,{env:off})).rejects.toMatchObject({code:'delivery_chat_export_scope_review_required'});
      await expect(chat.exportSubject(pool,driverId,{env,allowReceived:false})).rejects.toMatchObject({code:'delivery_chat_export_scope_review_required'});
      expect(await chat.exportSubject(pool,unrelated,{env})).toEqual([]);
      await pool.query("UPDATE legal_documents SET status='archived' WHERE id=$1",[doc]);
      await expect(chat.exportSubject(pool,driverId,{env})).rejects.toMatchObject({code:'delivery_chat_export_scope_review_required'});
    }finally{
      await pool.query('DELETE FROM delivery_assignment_messages WHERE delivery_job_id=$1',[job.id]);
      await pool.query('DELETE FROM legal_compliance_holds WHERE document_id=$1',[doc]);
      await pool.query('DELETE FROM legal_document_versions WHERE document_id=$1',[doc]);
      await pool.query('DELETE FROM legal_documents WHERE id=$1',[doc]);
      await pool.query('DELETE FROM privacy_erasure_requests WHERE user_id=$1',[customerId]);
      ring.resetKeyringCacheForTests();
    }
  });

  test('477 (verify): the damage intake still opens a high-priority ticket with the evidence URL', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const customerId = await makeUser('customer');
    const job = await makeJob(customerId, { driverId });

    const { res, next } = await reportIssue(job, driverId, {
      code: 'damage', description: 'Box corner crushed',
      evidenceUrl: 'https://example.invalid/evidence/box.jpg',
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(201);
    expect(res.payload.issue.code).toBe('damage');
    expect(res.payload.issue.evidence_url).toBe('https://example.invalid/evidence/box.jpg');
    expect(res.payload.supportTicket.priority).toBe('high');
  });

  test('478 (verify): a return request still moves the job to failed with an exception', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const customerId = await makeUser('customer');
    const job = await makeJob(customerId, { driverId });
    const picked = await pickUp(job, driverId);
    expect(picked.next).not.toHaveBeenCalled();

    const { res, next } = await call(localDelivery.requestReturn, {
      params: { id: String(job.id) }, user: helperUser(driverId),
      headers: { 'idempotency-key': key('g9e-return') },
      body: { reason: 'No one answered the door' },
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(201);
    expect(res.payload.returnRequest.status).toBe('requested');

    const failed = await pool.query(
      "SELECT status, dispatch_state, exception_code FROM delivery_jobs WHERE id = $1", [job.id],
    );
    expect(failed.rows[0]).toMatchObject({ status: 'failed', dispatch_state: 'exception', exception_code: 'return_requested' });
  });

  test('478 (verify): resolveIssue with a resumeStatus resumes a failed job; an impossible resume state 409s', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const customerId = await makeUser('customer');
    const adminId = await makeUser('admin');
    // A failed job with an open issue and no active return, as a return
    // rejection would leave it (previous_status was not restorable).
    const job = await makeJob(customerId, {
      driverId, status: 'failed', dispatchState: 'exception', pickedUp: true,
    });
    await pool.query("UPDATE delivery_jobs SET exception_code = 'return_requested' WHERE id = $1", [job.id]);
    const { rows: [issue] } = await pool.query(
      `INSERT INTO delivery_issues (delivery_job_id, code, description, reported_by_user_id, metadata)
       VALUES ($1, 'delay', 'Driver waited at a closed gate', $2, '{}') RETURNING *`,
      [job.id, driverId],
    );

    const impossible = await call(localDelivery.resolveIssue, {
      params: { issueId: String(issue.id) }, user: operatorUser(adminId),
      headers: { 'idempotency-key': key('g9e-resolve') },
      body: { resolution: 'Try to resume', resumeStatus: 'assigned' },
    });
    expect(impossible.next).toHaveBeenCalled();
    expect(impossible.next.error).toMatchObject({ code: 'delivery_recovery_conflict' });

    const { res, next } = await call(localDelivery.resolveIssue, {
      params: { issueId: String(issue.id) }, user: operatorUser(adminId),
      headers: { 'idempotency-key': key('g9e-resolve') },
      body: { resolution: 'Gate opened, driver is on the way', resumeStatus: 'in_transit' },
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.payload.issue.status).toBe('resolved');

    const resumed = await pool.query(
      "SELECT status, dispatch_state, exception_code FROM delivery_jobs WHERE id = $1", [job.id],
    );
    expect(resumed.rows[0]).toMatchObject({ status: 'in_transit', dispatch_state: 'assigned', exception_code: null });
  });

  test('479 (verify): the return lifecycle still runs requested -> approved -> in_transit -> completed with origin-contact proof', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const customerId = await makeUser('customer');
    const adminId = await makeUser('admin');
    const job = await makeJob(customerId, { driverId, proofPreference: 'recipient_confirmation' });
    const picked = await pickUp(job, driverId);
    expect(picked.next).not.toHaveBeenCalled();

    const requested = await call(localDelivery.requestReturn, {
      params: { id: String(job.id) }, user: helperUser(driverId),
      headers: { 'idempotency-key': key('g9e-return') },
      body: { reason: 'Recipient refused the package' },
    });
    expect(requested.next).not.toHaveBeenCalled();
    const returnId = requested.res.payload.returnRequest.id;

    for (const decision of ['approved', 'in_transit']) {
      const reviewed = await call(localDelivery.reviewReturn, {
        params: { returnId: String(returnId) }, user: operatorUser(adminId),
        headers: { 'idempotency-key': key('g9e-review-return') },
        body: { decision },
      });
      expect(reviewed.next).not.toHaveBeenCalled();
      expect(reviewed.res.payload.returnRequest.status).toBe(decision);
    }

    const wrongContact = await call(localDelivery.reviewReturn, {
      params: { returnId: String(returnId) }, user: operatorUser(adminId),
      headers: { 'idempotency-key': key('g9e-review-return') },
      body: { decision: 'completed', proofType: 'recipient_confirmation', recipientName: 'Dan Destination', recipientContact: '5550102000', confirmed: true },
    });
    expect(wrongContact.next.error).toMatchObject({code:'delivery_recipient_confirmation_required',status:400});
    const completed = await call(localDelivery.reviewReturn, {
      params: { returnId: String(returnId) }, user: operatorUser(adminId),
      headers: { 'idempotency-key': key('g9e-review-return') },
      body: { decision: 'completed', proofType: 'recipient_confirmation', recipientName: 'Olivia Origin', recipientContact: '5550101000', confirmed: true },
    });
    expect(completed.next).not.toHaveBeenCalled();
    expect(completed.res.payload.returnRequest.status).toBe('completed');

    const returned = await pool.query("SELECT status FROM delivery_jobs WHERE id = $1", [job.id]);
    expect(returned.rows[0].status).toBe('returned');
    const proofs = await pool.query(
      "SELECT proof_type, metadata FROM delivery_proofs WHERE delivery_job_id = $1 AND metadata->>'purpose' = 'return'",
      [job.id],
    );
    expect(proofs.rows).toHaveLength(1);
    expect(proofs.rows[0].proof_type).toBe('recipient_confirmation');
  });

  test('480: reassigning an already-assigned job records a replacement event with who replaced whom', async () => {
    const firstDriverId = await makeUser('helper', { defaultMode: 'helper' });
    const secondDriverId = await makeUser('helper', { defaultMode: 'helper' });
    const customerId = await makeUser('customer');
    const adminId = await makeUser('admin');
    await makeDriverProfile(firstDriverId);
    await makeDriverProfile(secondDriverId);
    const firstVehicle = await makeVehicle('Van 1');
    const secondVehicle = await makeVehicle('Van 2');
    const job = await makeJob(customerId, {
      internalDriverId: firstDriverId, vehicleId: firstVehicle.id,
      status: 'assigned', dispatchState: 'internal_assigned',
    });
    await makeTrackingAssignment(job.id, firstDriverId);

    const { res, next } = await call(localDelivery.assignInternal, {
      params: { id: String(job.id) }, user: operatorUser(adminId),
      headers: { 'idempotency-key': key('g9e-assign') },
      body: { driverUserId: secondDriverId, vehicleId: secondVehicle.id },
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.payload.job.internal_driver_user_id).toBe(secondDriverId);

    const events = await pool.query(
      `SELECT event_type, payload FROM delivery_events
        WHERE delivery_job_id = $1 AND event_type = 'delivery_assignment_replaced' ORDER BY created_at DESC LIMIT 1`,
      [job.id],
    );
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0].payload).toMatchObject({
      previousDriverUserId: firstDriverId,
      newDriverUserId: secondDriverId,
      releasedToMarketplace: false,
    });
    expect(JSON.stringify(events.rows[0].payload)).not.toMatch(/pay|amount|cents/i);

    const revoked = await pool.query(
      "SELECT status, ended_reason FROM delivery_tracking_assignments WHERE delivery_job_id = $1",
      [job.id],
    );
    expect(revoked.rows).toHaveLength(1);
    expect(revoked.rows[0]).toMatchObject({ status: 'revoked', ended_reason: 'reassigned' });
  });

  test('480: releasing a job back to the marketplace records a replacement event for the outgoing driver', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const customerId = await makeUser('customer');
    const adminId = await makeUser('admin');
    await makeDriverProfile(driverId);
    const vehicle = await makeVehicle('Van 1');
    const job = await makeJob(customerId, {
      internalDriverId: driverId, vehicleId: vehicle.id,
      status: 'assigned', dispatchState: 'internal_assigned',
    });
    await makeTrackingAssignment(job.id, driverId);

    const { res, next } = await call(localDelivery.releaseMarketplace, {
      params: { id: String(job.id) }, user: operatorUser(adminId),
      headers: { 'idempotency-key': key('g9e-release') },
      body: { reason: 'Internal capacity unavailable' },
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.payload.job).toMatchObject({ status: 'posted', dispatch_state: 'marketplace_posted' });

    const events = await pool.query(
      `SELECT event_type, payload FROM delivery_events
        WHERE delivery_job_id = $1 AND event_type = 'delivery_assignment_replaced' ORDER BY created_at DESC LIMIT 1`,
      [job.id],
    );
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0].payload).toMatchObject({
      previousDriverUserId: driverId,
      newDriverUserId: null,
      releasedToMarketplace: true,
    });

    const revoked = await pool.query(
      "SELECT status, ended_reason FROM delivery_tracking_assignments WHERE delivery_job_id = $1",
      [job.id],
    );
    expect(revoked.rows[0]).toMatchObject({ status: 'revoked', ended_reason: 'released' });
  });

  test('480 + 485: the new notification keys are public delivery events', async () => {
    expect(DELAY_THRESHOLD_MINUTES).toBe(30);
    expect(DELIVERY_NOTIFICATION_EVENTS).toContain('delivery_assignment_replaced');
    expect(DELIVERY_NOTIFICATION_EVENTS).toContain('delivery_delay_escalated');
    expect(getPublicDeliveryEventType('delivery_assignment_replaced')).toBe('delivery_assignment_replaced');
    expect(getPublicDeliveryEventType('delivery_delay_escalated')).toBe('delivery_delay_escalated');
  });

  test('481 (verify): the internal queue returns exception and internal-review jobs, not delivered ones', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const customerId = await makeUser('customer');
    const exceptionJob = await makeJob(customerId, { driverId });
    const reported = await reportIssue(exceptionJob, driverId, { code: 'damage', description: 'Box crushed' });
    expect(reported.next).not.toHaveBeenCalled();
    const reviewJob = await makeJob(customerId, { status: 'posted', dispatchState: 'internal_review' });
    const deliveredJob = await makeJob(customerId, { driverId, status: 'delivered', dispatchState: 'completed' });

    const { res, next } = await call(localDelivery.internalQueue, {});
    expect(next).not.toHaveBeenCalled();
    const ids = res.payload.jobs.map((entry) => entry.id);
    expect(ids).toContain(exceptionJob.id);
    expect(ids).toContain(reviewJob.id);
    expect(ids).not.toContain(deliveredJob.id);
  });

  test('482 (verify): assignInternal accepts an already-assigned job and release returns it to the marketplace', async () => {
    const firstDriverId = await makeUser('helper', { defaultMode: 'helper' });
    const secondDriverId = await makeUser('helper', { defaultMode: 'helper' });
    const customerId = await makeUser('customer');
    const adminId = await makeUser('admin');
    await makeDriverProfile(firstDriverId);
    await makeDriverProfile(secondDriverId);
    const firstVehicle = await makeVehicle('Van 1');
    const secondVehicle = await makeVehicle('Van 2');
    const job = await makeJob(customerId, {
      internalDriverId: firstDriverId, vehicleId: firstVehicle.id,
      status: 'assigned', dispatchState: 'internal_assigned',
    });

    const assigned = await call(localDelivery.assignInternal, {
      params: { id: String(job.id) }, user: operatorUser(adminId),
      headers: { 'idempotency-key': key('g9e-assign') },
      body: { driverUserId: secondDriverId, vehicleId: secondVehicle.id },
    });
    expect(assigned.next).not.toHaveBeenCalled();
    expect(assigned.res.payload.job.internal_driver_user_id).toBe(secondDriverId);
    expect(assigned.res.payload.job.vehicle_id).toBe(secondVehicle.id);

    const released = await call(localDelivery.releaseMarketplace, {
      params: { id: String(job.id) }, user: operatorUser(adminId),
      headers: { 'idempotency-key': key('g9e-release') },
      body: { reason: 'Send it back to the marketplace' },
    });
    expect(released.next).not.toHaveBeenCalled();
    expect(released.res.payload.job).toMatchObject({
      status: 'posted', dispatch_state: 'marketplace_posted',
      internal_driver_user_id: null, vehicle_id: null,
    });
    expect(released.res.payload.job.offer_expires_at).not.toBeNull();
  });

  test('483: the drivers endpoint returns per-driver load, capacity, and readiness', async () => {
    const readyDriverId = await makeUser('helper', { defaultMode: 'helper' });
    const blockedDriverId = await makeUser('helper', { defaultMode: 'helper' });
    const customerId = await makeUser('customer');
    // G9-N5: readiness now includes the Didit gate, so the ready driver
    // must be Didit-verified or it reads not_ready with didit_required.
    await pool.query(
      "UPDATE users SET didit_status = 'verified', didit_verified_at = NOW() WHERE id = $1",
      [readyDriverId],
    );
    await makeDriverProfile(readyDriverId, {
      maxPieces: 5, maxPayloadLbs: 100, serviceArea: { states: ['OH'] },
      availableFrom: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      availableUntil: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString(),
    });
    await makeDriverProfile(blockedDriverId, {
      insuranceExpiresAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    });
    await makeJob(customerId, { driverId: readyDriverId, status: 'in_transit', pieces: 3, pickedUp: true });

    const { res, next } = await call(localDelivery.internalDrivers, {});
    expect(next).not.toHaveBeenCalled();
    const ready = res.payload.drivers.find((entry) => entry.user_id === readyDriverId);
    const blocked = res.payload.drivers.find((entry) => entry.user_id === blockedDriverId);
    expect(ready).toBeDefined();
    expect(ready.activeJobs).toBe(1);
    expect(ready.committedPieces).toBe(3);
    expect(ready.committedPayloadLbs).toBe(20);
    expect(ready.max_pieces).toBe(5);
    expect(ready.max_payload_lbs).toBe('100.00');
    expect(ready.readiness).toEqual({ state: 'ready', reasons: [] });
    expect(ready.service_area).toEqual({ states: ['OH'] });
    expect(blocked.readiness.state).toBe('not_ready');
    expect(blocked.readiness.reasons).toContain('insurance_expired');
    // G9-N5: the blocked driver was never Didit-verified, so the Didit
    // gate is a second reason alongside the expired insurance.
    expect(blocked.readiness.reasons).toContain('didit_required');
  });

  test('484: the handoff record lists assignments and handoff scans per job', async () => {
    const firstDriverId = await makeUser('helper', { defaultMode: 'helper' });
    const secondDriverId = await makeUser('helper', { defaultMode: 'helper' });
    const customerId = await makeUser('customer');
    const adminId = await makeUser('admin');
    const job = await makeJob(customerId, { driverId: firstDriverId, status: 'in_transit', pickedUp: true });
    const first = await makeTrackingAssignment(job.id, firstDriverId, { status: 'revoked', endedReason: 'reassigned' });
    const second = await makeTrackingAssignment(job.id, secondDriverId, { status: 'active' });
    await makeHandoffScan(job.id, firstDriverId);

    const { res, next } = await call(localDelivery.internalHandoffs, {
      params: { id: String(job.id) }, user: operatorUser(adminId),
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.payload.job.reference).toBe(job.reference);
    expect(res.payload.assignments).toHaveLength(2);
    expect(res.payload.assignments[0]).toMatchObject({
      id: first.assignment.id, driver_user_id: firstDriverId,
      status: 'revoked', ended_reason: 'reassigned',
    });
    expect(res.payload.assignments[0].driver_email).toMatch(/g9e-.*@example\.invalid/);
    expect(res.payload.assignments[1]).toMatchObject({
      id: second.assignment.id, driver_user_id: secondDriverId, status: 'active',
    });
    expect(res.payload.handoffScans).toHaveLength(1);
    expect(res.payload.handoffScans[0]).toMatchObject({ scan_type: 'handoff', scanned_by_user_id: firstDriverId });

    const missing = await call(localDelivery.internalHandoffs, {
      params: { id: '999999999' }, user: operatorUser(adminId),
    });
    expect(missing.next).toHaveBeenCalled();
    expect(missing.next.error).toMatchObject({ code: 'delivery_not_found', status: 404 });
  });

  test('484: the per-driver handoff ledger follows one driver across jobs', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const otherDriverId = await makeUser('helper', { defaultMode: 'helper' });
    const customerId = await makeUser('customer');
    const adminId = await makeUser('admin');
    const firstJob = await makeJob(customerId, { driverId, status: 'in_transit', pickedUp: true });
    const secondJob = await makeJob(customerId, { driverId, status: 'assigned' });
    await makeTrackingAssignment(firstJob.id, driverId, { status: 'revoked', endedReason: 'released' });
    await makeTrackingAssignment(secondJob.id, driverId, { status: 'active' });
    await makeTrackingAssignment(secondJob.id, otherDriverId, { status: 'revoked', endedReason: 'reassigned' });

    const { res, next } = await call(localDelivery.internalDriverHandoffs, {
      query: { driverUserId: driverId }, user: operatorUser(adminId),
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.payload.assignments).toHaveLength(2);
    expect(res.payload.assignments.map((entry) => entry.job_reference).sort())
      .toEqual([firstJob.reference, secondJob.reference].sort());
    expect(res.payload.assignments.find((entry) => entry.job_reference === firstJob.reference))
      .toMatchObject({ ended_reason: 'released' });

    const missing = await call(localDelivery.internalDriverHandoffs, {
      query: {}, user: operatorUser(adminId),
    });
    expect(missing.next).toHaveBeenCalled();
    expect(missing.next.error).toMatchObject({ code: 'delivery_driver_invalid', status: 400 });
  });

  test('485: the sweep escalates a job 45 minutes past its ETA, once per episode', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const customerId = await makeUser('customer');
    const adminId = await makeUser('admin');
    const job = await makeJob(customerId, {
      driverId, status: 'in_transit', pickedUp: true, etaMinutesFromNow: -45,
    });

    const first = await sweepDelayedDeliveries(pool, { now: new Date() });
    // Group 9 partials Wave 2 Batch P (485, G9-B9, D-557): the sweep
    // scans every active assigned job, so earlier suites' jobs may
    // escalate too (Slice C leaves an assigned job with a backdated
    // pickup window; the pickup-no-show trigger correctly catches
    // it). Same convention as Slice C's 463 test: assert the global
    // count only as a lower bound, and this job's escalation exactly.
    expect(first.escalated).toBeGreaterThanOrEqual(1);
    expect(first.failed).toBe(0);

    const issues = await pool.query(
      "SELECT id, code, status, metadata FROM delivery_issues WHERE delivery_job_id = $1 AND code = 'delay'",
      [job.id],
    );
    expect(issues.rows).toHaveLength(1);
    expect(issues.rows[0].status).toBe('open');
    expect(issues.rows[0].metadata.autoDetected).toBe(true);
    expect(issues.rows[0].metadata.minutesLate).toBeGreaterThanOrEqual(45);
    expect(issues.rows[0].metadata.etaAt).toBeDefined();

    const stamped = await pool.query(
      'SELECT delay_escalated_at, dispatch_state FROM delivery_jobs WHERE id = $1', [job.id],
    );
    expect(stamped.rows[0].delay_escalated_at).not.toBeNull();
    // Flag-only: the driver is NOT stranded in exception by the sweep.
    expect(stamped.rows[0].dispatch_state).toBe('assigned');

    const events = await pool.query(
      "SELECT event_type, payload FROM delivery_events WHERE delivery_job_id = $1 AND event_type = 'delivery_delay_escalated'",
      [job.id],
    );
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0].payload.minutesLate).toBeGreaterThanOrEqual(45);

    const queue = await call(localDelivery.internalQueue, {});
    expect(queue.res.payload.jobs.map((entry) => entry.id)).toContain(job.id);

    // A second run escalates nothing: one open auto issue is one episode.
    const second = await sweepDelayedDeliveries(pool, { now: new Date() });
    expect(second.escalated).toBe(0);
    const stillOne = await pool.query(
      "SELECT id FROM delivery_issues WHERE delivery_job_id = $1 AND code = 'delay'", [job.id],
    );
    expect(stillOne.rows).toHaveLength(1);

    // Resolving the auto issue closes the episode: still late, so the
    // next run escalates again as a new episode.
    const resolved = await call(localDelivery.resolveIssue, {
      params: { issueId: String(issues.rows[0].id) }, user: operatorUser(adminId),
      headers: { 'idempotency-key': key('g9e-resolve') },
      body: { resolution: 'Dispatch called the driver; still on the way' },
    });
    expect(resolved.next).not.toHaveBeenCalled();
    const third = await sweepDelayedDeliveries(pool, { now: new Date() });
    expect(third.escalated).toBe(1);
    const two = await pool.query(
      "SELECT status FROM delivery_issues WHERE delivery_job_id = $1 AND code = 'delay' ORDER BY created_at ASC",
      [job.id],
    );
    expect(two.rows.map((row) => row.status)).toEqual(['resolved', 'open']);
  });

  test('485: a job 10 minutes past its ETA and a delivered job are untouched', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const customerId = await makeUser('customer');
    const recentJob = await makeJob(customerId, {
      driverId, status: 'in_transit', pickedUp: true, etaMinutesFromNow: -10,
    });
    const deliveredJob = await makeJob(customerId, {
      driverId, status: 'delivered', dispatchState: 'completed', etaMinutesFromNow: -45,
    });

    const result = await sweepDelayedDeliveries(pool, { now: new Date() });
    expect(result.escalated).toBe(0);
    for (const job of [recentJob, deliveredJob]) {
      const issues = await pool.query(
        "SELECT id FROM delivery_issues WHERE delivery_job_id = $1 AND code = 'delay'", [job.id],
      );
      expect(issues.rows).toHaveLength(0);
      const stamped = await pool.query(
        'SELECT delay_escalated_at FROM delivery_jobs WHERE id = $1', [job.id],
      );
      expect(stamped.rows[0].delay_escalated_at).toBeNull();
    }
  });

  test('485: the latest ETA snapshot wins over the stored ETA', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const customerId = await makeUser('customer');
    // Stored ETA is still in the future, but the live snapshot says the
    // driver was due 40 minutes ago.
    const job = await makeJob(customerId, {
      driverId, status: 'in_transit', pickedUp: true, etaMinutesFromNow: 60,
    });
    await pool.query(
      `INSERT INTO delivery_eta_snapshots (delivery_job_id, eta_at, source, confidence, basis)
       VALUES ($1, NOW() - INTERVAL '40 minutes', 'live_tracking', 'medium', '{}')`,
      [job.id],
    );

    const result = await sweepDelayedDeliveries(pool, { now: new Date() });
    expect(result.escalated).toBe(1);
    const issues = await pool.query(
      "SELECT metadata FROM delivery_issues WHERE delivery_job_id = $1 AND code = 'delay'", [job.id],
    );
    expect(issues.rows).toHaveLength(1);
    expect(issues.rows[0].metadata.minutesLate).toBeGreaterThanOrEqual(40);
  });
});
