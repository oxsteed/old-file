'use strict';

// Unmounted evidence prototype. Nothing here authenticates a caller, issues a
// credential, grants access to another service, dispatches a print or moves funds.
// Only the disposable harness may supply verified actor/device context.
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const positive = value => typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value);
const VERIFIED_DEVICE=Symbol('verified-device');
const validId = id => typeof id === 'string' && uuid.test(id);
const profiles = {
  open: [], close: [], offer: ['nextDutyId'], withdraw: [], accept: [],
  guest_start: [], guest_reset: [], reprint_request: ['receiptId','failedJobId'],
};
function check(condition, code='scope') {
  if (!condition) throw Object.assign(new Error('Station evidence unavailable'), {code});
}
function validateActor(actor) {
  check(actor && validId(actor.userId) && validId(actor.dutyId) && validId(actor.linkId)
    && validId(actor.bindingId) && positive(actor.deviceId) && positive(actor.sourceDeviceId)
    && Number.isSafeInteger(actor.businessId) && actor.businessId>0
    && actor.impersonated===false && actor.authenticated===true);
}
function validate(command) {
  check(command && typeof command.action==='string' && Object.hasOwn(profiles,command.action)
    && validId(command.requestId) && (command.previousId===null || validId(command.previousId)), 'input');
  const fields=['action','requestId','previousId',...profiles[command.action]];
  check(Object.keys(command).length===fields.length && fields.every(k=>Object.hasOwn(command,k)), 'input');
  if (command.action==='offer') check(validId(command.nextDutyId),'input');
  if (command.action==='reprint_request') check(positive(command.receiptId)&&positive(command.failedJobId),'input');
}

// No role inference from a job title, cached account or the Station owner's login.
// Require explicit store assignment even if older store surfaces allow all stores.
// A locked live punch AND its original clock-in evidence are both necessary.
const staffSql = `
 SELECT d.user_id,d.punch_id,d.lead_punch_id,d.can_lead,d.can_request_copy,
        tc.expires_at IS NOT NULL AND isfinite(tc.expires_at) AS renewable,s.country_code,
        floor(extract(epoch FROM least(upper(l.effective),upper(d.effective),upper(b.effective),
          o.credential_expires_at,m.access_valid_until,m.expires_at,tc.expires_at,
          a.device_token_expires_at))*1000)::bigint AS deadline,
        l.station_id,l.owner_id,l.business_id,l.location_id,r.id AS restaurant_id,
        b.id AS binding_id,b.device_id,b.source_device_id,
        m.id AS membership_id,m.role,lm.role_override,
        l.effective @> clock_timestamp() AND d.effective @> clock_timestamp()
        AND b.effective @> clock_timestamp()
        AND (o.credential_expires_at IS NULL OR o.credential_expires_at>clock_timestamp())
        AND (m.access_valid_until IS NULL OR m.access_valid_until>clock_timestamp())
        AND (m.expires_at IS NULL OR m.expires_at>clock_timestamp())
        AND (tc.expires_at IS NULL OR tc.expires_at>clock_timestamp())
        AND tc.completed_at<=clock_timestamp() AND e.clock_in_at<=clock_timestamp()
        AND a.device_token_expires_at>clock_timestamp() AS live
 FROM staffed_station.duties d
 JOIN staffed_station.links l ON l.id=d.link_id
 JOIN staffed_station.bindings b ON b.link_id=l.id AND b.id=d.binding_id
 JOIN le_facilities f ON f.id=l.facility_id AND f.kind='service_center'
 JOIN le_towns t ON t.id=f.town_id AND t.status='active'
 JOIN le_operators o ON o.id=f.operator_id AND o.town_id=t.id AND o.user_id=l.owner_id
 JOIN businesses biz ON biz.id=l.business_id AND biz.user_id=l.owner_id
 JOIN users owner ON owner.id=l.owner_id AND owner.is_active AND owner.deleted_at IS NULL
 JOIN credit_stations s ON s.id=l.station_id AND s.owner_user_id=l.owner_id
 JOIN restaurant_locations loc ON loc.id=l.location_id AND loc.status='active'
 JOIN food_restaurants r ON r.id=loc.restaurant_id AND r.business_id=l.business_id
 JOIN users u ON u.id=d.user_id AND u.is_active AND u.deleted_at IS NULL
 JOIN business_members m ON m.id=d.membership_id AND m.member_id=u.id
    AND m.business_id=biz.id AND m.owner_id=l.owner_id AND m.permission_version=d.membership_version
 JOIN restaurant_location_memberships lm ON lm.id=d.assignment_id AND lm.membership_id=m.id
    AND lm.location_id=loc.id AND lm.restaurant_id=r.id AND lm.status='active'
 JOIN business_time_entries e ON e.id=d.punch_id AND e.business_id=biz.id
    AND e.user_id=u.id AND e.location_id=loc.id
 JOIN restaurant_shift_ledger_events ev ON ev.time_entry_id=e.id AND ev.employee_user_id=u.id
    AND ev.business_id=biz.id AND ev.restaurant_id=r.id AND ev.location_id=loc.id
    AND ev.event_type='clock_in' AND ev.after_clock_in_at=e.clock_in_at
 JOIN restaurant_training_completions tc ON tc.id=d.completion_id AND tc.passed
 JOIN restaurant_training_assignments ta ON ta.id=tc.assignment_id AND ta.user_id=u.id
    AND ta.restaurant_id=r.id AND ta.status='completed' AND ta.module_id=l.training_module_id
 JOIN restaurant_training_modules tm ON tm.id=ta.module_id AND tm.restaurant_id=r.id
    AND tm.is_active AND tm.current_version=tc.module_version
 JOIN restaurant_devices rd ON rd.id=b.device_id AND rd.restaurant_id=r.id
    AND rd.location_id=loc.id AND rd.status='active' AND rd.device_role='pos'
    AND rd.pairing_source='app_device' AND rd.source_app_device_id=b.source_device_id
 JOIN restaurant_app_devices a ON a.id=rd.source_app_device_id AND a.location_id=loc.id
    AND a.restaurant_id=r.id AND a.status='paired' AND a.app_key='pos'
    AND a.device_token_expires_at=b.source_valid_until
 WHERE l.id=$1 AND d.id=$2 AND l.business_id=$3
   AND u.id<>l.owner_id AND m.status='active' AND biz.is_active AND biz.deleted_at IS NULL
   AND f.status='open' AND NOT f.emergency_mode AND o.status='active' AND o.credential_status='verified'
   AND t.country_code=s.country_code AND loc.address_country=s.country_code
   AND upper(trim(u.country))=s.country_code AND s.status='active' AND r.status='active'
   AND e.clock_out_at IS NULL AND e.system_closed_at IS NULL AND e.voided_at IS NULL
   AND jsonb_typeof(e.breaks)='array'
   AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(e.breaks) part WHERE part->>'ended_at' IS NULL)
   AND NOT EXISTS (SELECT 1 FROM staffed_station.revocations v WHERE v.binding_id=b.id OR v.duty_id=d.id)
 FOR SHARE OF f,t,o,biz,owner,s,loc,r,u,m,lm,e,ev,tc,ta,tm,rd,a`;

async function resolve(db,actor,dutyId) {
  const {getEffectivePermissions}=require('../../services/permissionsService');
  const {getLocationScope}=require('../../services/restaurantLocationAccessService');
  const {rows}=await db.query(staffSql,[actor.linkId,dutyId,actor.businessId]);
  const x=rows[0];
  check(rows.length===1 && x.live===true);
  if (dutyId===actor.dutyId) {
    check(x.user_id===actor.userId && x.binding_id===actor.bindingId
      && x.device_id===actor.deviceId && x.source_device_id===actor.sourceDeviceId);
  }
  if (actor[VERIFIED_DEVICE]) {
    // The canonical app row is already held FOR SHARE by staffSql. Pin the
    // exact token generation even if the upstream expiry was reused.
    const eligibility=await db.query(`SELECT 1 FROM public.users
      WHERE id IN ($1,$2) AND is_active AND deleted_at IS NULL
        AND is_restricted IS NOT TRUE AND pseudonymized_at IS NULL
        AND deletion_finalized_at IS NULL
        AND (is_suspended IS NOT TRUE OR (suspended_until IS NOT NULL AND suspended_until<=clock_timestamp()))
        AND (id<>$1 OR (role NOT IN ('admin','super_admin') AND ($3::text IS NULL OR role=$3)))
      FOR SHARE`,[x.user_id,x.owner_id,dutyId===actor.dutyId?actor[VERIFIED_DEVICE].role:null]);
    check(eligibility.rowCount===2);
    const proof=await db.query(`SELECT 1
      FROM staffed_station.binding_generations g
      JOIN staffed_station.bindings b ON b.id=g.binding_id
      JOIN public.restaurant_app_devices a ON a.id=b.source_device_id
      WHERE g.binding_id=$1 AND a.id=$2
        AND a.device_token_hash ~ '^[0-9a-f]{64}$'
        AND g.credential_fingerprint=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(a.device_token_hash,'UTF8')),'hex')
        AND ($3::text IS NULL OR a.device_token_hash=$3)`,
      [x.binding_id,x.source_device_id,dutyId===actor.dutyId?actor[VERIFIED_DEVICE].tokenHash:null]);
    check(proof.rowCount===1);
  }
  const scope=await getLocationScope({id:x.restaurant_id,business_id:x.business_id,
    effective_membership_id:x.membership_id,effective_role:x.role},x.user_id,db);
  check(scope.mode==='assigned' && scope.assignments.some(row=>
    row.membership_id===x.membership_id && row.location_id===x.location_id));
  // A store override can narrow this evidence path, never widen it.
  x.supportView=true;
  x.supportManage=true;
  for (const role of new Set([x.role,x.role_override??x.role])) {
    check(role && role!=='owner');
    const {permissions}=await getEffectivePermissions({userId:x.user_id,businessId:x.business_id,
      role,membershipId:x.membership_id},{client:db,fresh:true});
    check(permissions.has('pos.manage') || (!x.can_lead && permissions.has('pos.use')));
    x.supportView &&= permissions.has('support.view');
    x.supportManage &&= permissions.has('support.manage');
  }
  return x;
}

async function snapshot(db,station,linkId) {
  // A local snapshot, never authority to collect, transfer or clear a parcel.
  // The two sector queries use actual primary keys and hold their matched rows.
  const {rows:parcels}=await db.query(`
    SELECT 'parcel' AS kind,id AS source_id,status AS source_status,pending_handoff
      FROM logistics_shipments
     WHERE (origin_station_id=$1 AND status='dropped_off')
        OR (dest_station_id=$1 AND status='at_dest_station')
        OR ((origin_station_id=$1 OR dest_station_id=$1) AND
            (status='exception' OR pending_handoff IS NOT NULL))
     ORDER BY id FOR SHARE`,[station]);
  // The desk never adjudicates a payout. Retain previously flagged IDs
  // across closes. Missing or changed upstream evidence stays visible.
  const {rows:payouts}=await db.query(`
    WITH previous AS (
      SELECT DISTINCT o.source_id
        FROM staffed_station.observations o
        JOIN staffed_station.events e ON e.request_id=o.request_id
       WHERE e.link_id=$2 AND o.kind='flagged_cash_out'
    ), observed AS (
      SELECT id,status FROM credit_station_transactions
       WHERE station_id=$1 AND kind='cash_out'
         AND (status='flagged' OR id IN (SELECT source_id FROM previous))
       ORDER BY id FOR SHARE
    )
    SELECT 'flagged_cash_out' AS kind,coalesce(o.id,p.source_id) AS source_id,
           coalesce(o.status,'missing') AS source_status,NULL AS pending_handoff
      FROM observed o FULL JOIN previous p ON o.id=p.source_id
     ORDER BY source_id`,[station,linkId]);
  return parcels.concat(payouts);
}

function sameRequest(event,actor,c) {
  return event.link_id===actor.linkId && event.duty_id===actor.dutyId && event.previous_id===c.previousId
    && event.action===c.action && event.next_duty_id===(c.nextDutyId??null)
    && event.receipt_id===(c.receiptId??null) && event.failed_job_id===(c.failedJobId??null);
}

async function verifyCopy(db,scope,c) {
  // No payload, customer details or financial values are copied. An ambiguous
  // mapping from a failed printer job to an original receipt stays blocked.
  const {rows}=await db.query(`
    SELECT e.id FROM restaurant_printer_jobs j
      JOIN restaurant_pos_receipt_events e ON e.food_order_id=j.food_order_id
        AND e.location_id=j.location_id AND e.restaurant_id=j.restaurant_id
      JOIN food_orders o ON o.id=e.food_order_id AND o.location_id=e.location_id
        AND o.restaurant_id=e.restaurant_id
     WHERE j.id=$1 AND j.job_type='receipt' AND j.status='failed'
       AND e.restaurant_id=$2 AND e.location_id=$3
     FOR SHARE OF j,e,o`,[c.failedJobId,scope.restaurant_id,scope.location_id]);
  check(rows.length===1 && rows[0].id===c.receiptId,'receipt');
}

async function lockedDesk(db,actor) {
  // READ COMMITTED is required: re-read everything after waiting for the site.
  const locked=await db.query('SELECT id FROM staffed_station.links WHERE id=$1 AND business_id=$2 FOR UPDATE',
    [actor.linkId,actor.businessId]);
  check(locked.rowCount===1);
  const staff=await resolve(db,actor,actor.dutyId);
  const {rows:[last]}=await db.query(
    'SELECT * FROM staffed_station.events WHERE link_id=$1 ORDER BY seq DESC LIMIT 1',[actor.linkId]);
  return {staff,last};
}

async function append(db,actor,c,locked=null) {
  const {staff,last}=locked||await lockedDesk(db,actor);
  const {rows:[prior]}=await db.query('SELECT * FROM staffed_station.events WHERE request_id=$1',[c.requestId]);
  if (prior) {
    check(sameRequest(prior,actor,c),'conflict');
    // Historical ack only. Never return another guest's state or a fresh capability.
    return {recorded:c.requestId,replay:true};
  }
  check((last?.request_id??null)===c.previousId,'stale');
  const lead=staff.can_lead;
  let phase='ready';
  let leadId=actor.dutyId;
  if (c.action==='open') {
    check(lead && (!last || last.phase==='closed'),'sequence');
    if (last) {
      const old=await db.query('SELECT punch_id FROM staffed_station.duties WHERE id=$1',[last.lead_id]);
      check(old.rows[0].punch_id!==staff.punch_id,'sequence');
    }
  } else if (c.action==='accept') {
    check(lead && last?.phase==='pending' && last.next_duty_id===actor.dutyId,'sequence');
  } else {
    check(last && last.phase!=='closed','sequence');
    leadId=last.lead_id;
    if (lead) check(leadId===actor.dutyId);
    else {
      const supervisor=await resolve(db,actor,leadId);
      check(supervisor.can_lead && supervisor.punch_id===staff.lead_punch_id);
    }
    if (c.action==='withdraw') check(lead && last.phase==='pending','sequence');
    else if (c.action==='guest_reset') {
      check(last.phase==='private' && (lead || last.duty_id===actor.dutyId),'sequence');
    } else {
      check(last.phase==='ready','sequence');
      if (c.action==='offer') {
        check(lead && c.nextDutyId!==actor.dutyId);
        const incoming=await resolve(db,actor,c.nextDutyId);
        check(incoming.can_lead && incoming.user_id!==actor.userId);
        phase='pending';
      } else if (c.action==='close') {
        check(lead);
        phase='closed';
      } else if (c.action==='guest_start') phase='private';
      else if (c.action==='reprint_request') {
        check(staff.can_request_copy);
        await verifyCopy(db,staff,c);
      } else check(false,'input');
    }
  }

  const evidence=['open','offer','accept','close'].includes(c.action)
    ? await snapshot(db,staff.station_id,actor.linkId) : [];
  if (c.action==='accept') {
    const {rows:offered}=await db.query(`
      SELECT kind,source_id,source_status,pending_handoff FROM staffed_station.observations
      WHERE request_id=$1 ORDER BY kind DESC,source_id`,[last.request_id]);
    check(JSON.stringify(offered)===JSON.stringify(evidence),'inventory_changed');
  }

  // No authorization based on a pre-wait membership, clock or device lease.
  await resolve(db,actor,actor.dutyId);
  if (leadId!==actor.dutyId) await resolve(db,actor,leadId);
  if (c.nextDutyId) await resolve(db,actor,c.nextDutyId);
  await db.query(`
    INSERT INTO staffed_station.events
      (request_id,link_id,previous_id,duty_id,action,next_duty_id,lead_id,phase,receipt_id,failed_job_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [c.requestId,actor.linkId,c.previousId,actor.dutyId,c.action,c.nextDutyId??null,leadId,phase,
      c.receiptId??null,c.failedJobId??null]);
  for (const item of evidence) {
    await db.query(`INSERT INTO staffed_station.observations
      (request_id,kind,source_id,source_status,pending_handoff) VALUES ($1,$2,$3,$4,$5)`,
      [c.requestId,item.kind,item.source_id,item.source_status,item.pending_handoff]);
  }
  // This records coverage, never a declaration that a till or custody reconciled.
  return {recorded:c.requestId,replay:false};
}

async function execute(pool,actor,command,continuity) {
  check(process.env.NODE_ENV==='test');
  const who={...actor}, request={...command};
  validateActor(who);
  if (continuity) continuity.validate(request);
  else validate(request);
  const db=await pool.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    const {rows:[target]}=await db.query(`SELECT current_database()='staffed_station_test'
      AND inet_server_addr() IS NULL AS disposable,
      current_setting('unix_socket_directories') AS socket`);
    check(target.disposable);
    if (continuity) check(/^\/tmp\/oxsteed-staffed\.[a-zA-Z0-9]{8}$/.test(target.socket)
      && target.socket===process.env.STATION_TEST_SOCKET);
    // All joins in this primary-key lookup already follow the pinned duty.
    // Bound planning work for the large authorization query, in this transaction only.
    await db.query('SET LOCAL join_collapse_limit=1');
    const result=continuity
      ? await continuity.run(db,who,request,await lockedDesk(db,who),{resolve,check})
      : await append(db,who,request);
    await db.query('COMMIT');
    return result;
  } catch(error) {
    await db.query('ROLLBACK');
    throw error;
  } finally { db.release(); }
}
// Test-only mounted adapter. No application bootstrap import and no public
// authority to mint a duty. Accept only the authenticated middleware's
// ordinary account plus untrusted selectors; derive all scope IDs in SQL.
function verifiedPrincipal(req) {
  const u=req?.user;
  check(u && validId(u.id) && typeof u.role==='string' && u.role.length>0 && !req.isImpersonated && req.impersonatedBy==null
    && req.impersonationJti==null && u.internal_access_route==null && u.internal_access_id==null
    && u.practice_world_id==null && u.practice_persona==null
    && u.role!=='admin' && u.role!=='super_admin');
  return {id:u.id,role:u.role};
}
async function executeVerified(pool,req,selectors,token,command=null,reviewMode=false,policyReaders=null) {
  check(process.env.NODE_ENV==='test');
  check(/^\/tmp\/oxsteed-staffed\.[a-zA-Z0-9]{8}$/.test(process.env.STATION_TEST_SOCKET||''));
  const principal=verifiedPrincipal(req),userId=principal.id;
  check(selectors && Object.keys(selectors).length===2 && validId(selectors.linkId)&&validId(selectors.dutyId),'input');
  const request=command===null?null:{...command};
  const continuity=reviewMode?require('./continuity'):null;
  if(reviewMode){
    check(request&&['availability','queue','reassign'].includes(request.action),'input');
    continuity.validate(request);
  }else if(request)validate(request);
  // Canonical verifier accepts the raw token only in memory, no body/log or
  // output. Explicit empty/invalid credentials are generic scope failures.
  const {tokenHash}=require('../../services/restaurantDeviceCredentials');
  let fingerprint;
  try {fingerprint=tokenHash(token);} catch {check(false);}
  check(typeof fingerprint==='string'&&/^[0-9a-f]{64}$/.test(fingerprint));
  const db=await pool.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    const {rows:[target]}=await db.query(`SELECT current_database()='staffed_station_test'
      AND inet_server_addr() IS NULL AS disposable,current_setting('unix_socket_directories') AS socket`);
    check(target.disposable && target.socket===process.env.STATION_TEST_SOCKET);
    await db.query('SET LOCAL join_collapse_limit=1');
    const {rows}=await db.query(`SELECT l.business_id,d.binding_id,b.device_id,b.source_device_id
      FROM staffed_station.links l
      JOIN staffed_station.duties d ON d.link_id=l.id
      JOIN staffed_station.bindings b ON b.id=d.binding_id AND b.link_id=l.id
      WHERE l.id=$1 AND d.id=$2 AND d.user_id=$3 FOR UPDATE OF l`,[selectors.linkId,selectors.dutyId,userId]);
    check(rows.length===1);
    const row=rows[0], actor={authenticated:true,impersonated:false,userId,businessId:row.business_id,
      linkId:selectors.linkId,dutyId:selectors.dutyId,bindingId:row.binding_id,
      deviceId:row.device_id,sourceDeviceId:row.source_device_id,[VERIFIED_DEVICE]:{tokenHash:fingerprint,role:principal.role}};
    validateActor(actor);
    const locked=await lockedDesk(db,actor);
    let result;
    if(reviewMode){
      result=await continuity.run(db,actor,request,locked,{resolve,check});
      if(request.action==='availability'){
        result=await require('./privateAvailability').privateAvailability(db,result,locked.last.request_id,policyReaders);
        // Config validation may have waited behind a committed writer. Do
        // not return a board after the lead credential/qualification ended.
        const current=await resolve(db,actor,actor.dutyId);
        check(current.renewable);
      }
    }else if (request) result=await append(db,actor,request,locked);
    else {
      // A reconnect never returns snapshots, guests, other actor IDs or
      // device credentials. Named current/incoming leads may resume their
      // own phase; a clerk needs the current live supervisor.
      const {staff,last}=locked;
      if (!last || last.phase==='closed') check(staff.can_lead);
      else if (last.phase==='pending') check(staff.can_lead&&(last.lead_id===actor.dutyId||last.next_duty_id===actor.dutyId));
      else if (staff.can_lead) check(last.lead_id===actor.dutyId);
      else {
        const supervisor=await resolve(db,actor,last.lead_id);
        check(supervisor.can_lead&&supervisor.punch_id===staff.lead_punch_id);
        if(last.phase==='private')check(last.duty_id===actor.dutyId);
      }
      result={revisionId:last?.request_id??null,phase:last?.phase??'unopened'};
    }
    await db.query('COMMIT');
    return result;
  } catch(error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {db.release();}
}
const record=(pool,actor,command)=>execute(pool,actor,command,null);
const review=(pool,actor,command)=>execute(pool,actor,command,require('./continuity'));
const verifiedDesk=(pool,req,selectors,token,command=null)=>executeVerified(pool,req,selectors,token,command);
const verifiedReview=(pool,req,selectors,token,command,policyReaders)=>executeVerified(pool,req,selectors,token,command,true,policyReaders);
module.exports={record,review,verifiedDesk,verifiedReview};
