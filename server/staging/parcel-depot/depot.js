'use strict';

// Disposable evidence experiment. No action here invokes a live service command.
const {isDeepStrictEqual:equal}=require('node:util');
const uuid=x=>typeof x==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(x);
const minor=x=>typeof x==='string' && /^(0|[1-9][0-9]{0,15})$/.test(x) && Number.isSafeInteger(Number(x));
function check(condition,code='scope'){
  if(!condition) throw Object.assign(new Error('Depot evidence unavailable'),{code});
}
const amount=['quoteId','currency','totalMinor','deltaMinor'];
const fields={
  inspect:['quoteId','condition','photoConsent'],consent:amount,reserve:['positionId'],
  propose:['quoteId','positionId'],choose:['quoteId'],decline:['quoteId'],reroute_consent:amount,
  cancel:[],refuse:['reason'],present:[],missing:[],scan:[],correct:['reason'],
  authorize:['authorizationId'],depart:[],carry:[],receive:[],inspect_return:['condition'],
  sender_ack:['signatureId'],disposition_ack:['signatureId']
};
const transfer=['present','missing','scan','correct'];
const returns=['authorize','depart','carry','receive','inspect_return','sender_ack','disposition_ack'];
function validate(c){
  check(typeof c.action==='string' && Object.hasOwn(fields,c.action),'input');
  const lane=transfer.includes(c.action)?'transfer':returns.includes(c.action)?'return':'inbound';
  const keys=['action','shipmentId','requestId','previousId','anchorId',...fields[c.action]];
  if(lane!=='inbound') keys.push('pieceId','label','seal');
  check(keys.length===Object.keys(c).length && keys.every(k=>Object.hasOwn(c,k)),'input');
  for(const k of keys) {
    if(k==='previousId' && c[k]===null) continue;
    if(k.endsWith('Id') || k==='label' || k==='seal') check(uuid(c[k]),'input');
  }
  if('condition' in c) check(['intact','damaged'].includes(c.condition),'input');
  if('photoConsent' in c) check(typeof c.photoConsent==='boolean','input');
  if('reason' in c) check((c.action==='correct'?['located','scan_error']:['damage','prohibited','unsafe']).includes(c.reason),'input');
  if('totalMinor' in c) check(minor(c.totalMinor) && minor(c.deltaMinor) &&
    typeof c.currency==='string' && /^[A-Z]{3}$/.test(c.currency),'input');
  return lane;
}

async function one(db,query,args,code='source'){
  const result=await db.query(query,args);
  check(result.rowCount===1,code);
  return result.rows[0];
}
async function lock(db,key){
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[key]);
}
async function event(db,s,id,type,site,actor){
  return one(db,`SELECT id,created_at FROM logistics_custody_events
    WHERE id=$1 AND shipment_id=$2 AND event_type=$3 AND station_id=$4 AND actor_user_id=$5
      AND created_at<=clock_timestamp()`,[id,s.id,type,site,actor]);
}

function signer(who,person,site=null){
  check(person && who.person===person && who.site===site);
}
function exact(c,q){
  check(c.quoteId===q.id && c.currency===q.currency && c.totalMinor===q.total_minor &&
    BigInt(c.deltaMinor)===BigInt(q.total_minor)-BigInt(q.before_minor),'amount');
}

async function quote(db,s,id,alternative=false){
  const logistics=require('../../services/oxsteedLogisticsService');
  const q=await one(db,`SELECT * FROM fixture_quotes WHERE id=$1 AND shipment_id=$2
    AND expires_at>clock_timestamp() AND isfinite(expires_at)`,[id,s.id],'quote');
  check(q.sender_id===s.sender_user_id && q.currency===s.currency && q.category===s.contents_category &&
    q.measured_g===s.weight_grams && q.measured_g===s.actual_weight_grams &&
    q.declared_minor===s.declared_value_minor && q.insurance_minor===s.insurance_minor &&
    [q.before_minor,q.total_minor,q.declared_minor,q.insurance_minor,
      s.total_minor,s.sender_paid_minor,s.recipient_fee_minor].every(minor) &&
    [q.length_mm,q.width_mm,q.height_mm,q.measured_g,q.original_g].every(n=>Number.isInteger(n)&&n>0) &&
    q.original_g<=500000 && q.measured_g<=500000 && q.seal && q.scale_id &&
    Array.isArray(q.configured_bans) && s.prohibited_attested===true &&
    !logistics.isProhibitedCategory(q.category,{prohibited_categories:q.configured_bans}),'quote');
  if(alternative){
    check(q.before_minor===s.total_minor && q.target!==s.dest_station_id,'quote');
  } else {
    check(q.target===s.dest_station_id && q.total_minor===s.total_minor,'quote');
    const delta=BigInt(q.total_minor)-BigInt(q.before_minor);
    check(delta<=0n || q.original_g!==q.measured_g,'quote');
    // Only compare known canonical amounts. Never calculate a tariff here.
    check(BigInt(s.sender_paid_minor)+BigInt(s.recipient_fee_minor)===
      (delta>0n?BigInt(q.before_minor):BigInt(q.total_minor)),'quote');
    check(BigInt(logistics.senderReweighDueMinor(s))===(delta>0n?delta:0n),'quote');
  }
  return {...q,expires_at:q.expires_at.toISOString()};
}

// Whole-consignment envelope. Cold chain requires an authoritative thermal
// contract, absent in this fixture. No rotation or speculative free space.
async function eligible(db,station,country,q){
  const {rows}=await db.query(`SELECT p.id FROM fixture_positions p
    JOIN credit_stations t ON t.id=p.station_id
    WHERE p.station_id=$1 AND t.country_code=$2 AND t.status='active'
      AND p.enabled AND p.climate='ambient' AND p.kind IN ('shelf','locker','cage')
      AND p.length_mm>=$3 AND p.width_mm>=$4 AND p.height_mm>=$5 AND p.max_g>=$6
      AND NOT fixture_occupied(p.id)`,[station,country,q.length_mm,q.width_mm,q.height_mm,q.measured_g]);
  return rows.map(r=>r.id);
}

async function inbound(ctx){
  const {db,c,s,who,last}=ctx;
  const origin=s.origin_station_id,dest=s.dest_station_id;
  const atOrigin=()=>signer(who,s.origin_owner_id,origin);
  const sender=()=>signer(who,s.sender_user_id);
  const kind=last?.kind;
  const proof=last?.evidence;
  const out={};
  if(c.action==='refuse' && !last && s.status==='created'){
    atOrigin();
    check(!s.driver_user_id && !s.pending_handoff,'state');
    await event(db,s,c.anchorId,'created',origin,s.sender_user_id);
    return {station:origin,details:{financialReviewRequired:true}};
  }
  await event(db,s,c.anchorId,'intake',origin,s.origin_owner_id);
  check(!last || last.anchor_id===c.anchorId,'source');
  if(c.action==='refuse' || c.action==='cancel'){
    if(c.action==='refuse') atOrigin();else sender();
    check(!['refuse','cancel','decline','reroute_consent'].includes(kind) &&
      (last || c.action==='refuse') && ['dropped_off','cancelled'].includes(s.status) &&
      !s.driver_user_id && !s.pending_handoff,'sequence');
    return {station:origin,details:{financialReviewRequired:true}};
  }
  check(s.status==='dropped_off' && !s.driver_user_id && !s.pending_handoff &&
    ['credit_escrow','recipient_credit'].includes(s.payment_mode) && s.escrow_state==='held','state');
  if(c.action==='inspect'){
    atOrigin();
    check(!last,'sequence');
    out.quote=await quote(db,s,c.quoteId);
    if(out.quote.original_g!==out.quote.measured_g){
      const change=await one(db,`SELECT id FROM logistics_custody_events WHERE shipment_id=$1
        AND event_type='reweighed' AND station_id=$2 AND actor_user_id=$3 AND created_at<=clock_timestamp()`,
        [s.id,origin,who.person]);
      out.reweighId=change.id;
    }
    return {station:origin,details:out};
  }
  check(proof?.quote && !['cancel','refuse','decline','reroute_consent'].includes(kind),'sequence');
  const q=await quote(db,s,proof.quote.id);
  check(equal(q,proof.quote),'quote');
  out.quote=q;
  if(proof.reweighId){
    await event(db,s,proof.reweighId,'reweighed',origin,s.origin_owner_id);
    out.reweighId=proof.reweighId;
  }
  if(c.action==='consent'){
    sender();
    check(kind==='inspect' && proof.command.condition==='intact','sequence');
    exact(c,q);
    return {station:origin,details:out};
  }
  check(s.cold_chain===false,'storage');
  if(c.action==='reserve'){
    signer(who,s.dest_owner_id,dest);
    check(kind==='consent','sequence');
    await lock(db,'station:'+dest);
    check((await eligible(db,dest,s.country_code,q)).includes(c.positionId),'storage');
    return {station:dest,details:out,position:c.positionId,expires:q.expires_at};
  }
  if(c.action==='propose'){
    atOrigin();
    check(kind==='consent','sequence');
    const alt=await quote(db,s,c.quoteId,true);
    check(alt.target!==origin && alt.target &&
      ['scale_id','seal','length_mm','width_mm','height_mm','original_g'].every(k=>alt[k]===q[k]),'quote');
    for(const site of [dest,alt.target].sort()) await lock(db,'station:'+site);
    check((await eligible(db,dest,s.country_code,q)).length===0 &&
      (await eligible(db,alt.target,s.country_code,q)).includes(c.positionId),'storage');
    return {station:origin,details:{...out,alternative:alt,position:c.positionId}};
  }
  check(proof.alternative && c.quoteId===proof.alternative.id,'sequence');
  if(c.action==='choose' || c.action==='decline'){
    signer(who,s.recipient_user_id);
    check(kind==='propose','sequence');
    if(c.action==='decline') return {station:dest,details:{}};
  } else {
    sender();
    check(kind==='choose','sequence');
    exact(c,proof.alternative);
  }
  const alt=await quote(db,s,c.quoteId,true);
  check(equal(alt,proof.alternative),'quote');
  await lock(db,'station:'+alt.target);
  check((await eligible(db,alt.target,s.country_code,q)).includes(proof.position),'storage');
  // Preference and consent only. No redirect and no alternate reservation.
  return {station:alt.target,details:{...out,alternative:alt,position:proof.position}};
}

async function pieces(ctx){
  const {db,c,s,last,lane,who}=ctx;
  const {isStationOwnerDriver,bondCustodyEvidence}=require('../../services/oxsteedLogisticsService');
  check(s.driver_user_id && !isStationOwnerDriver(s,s.driver_user_id),'scope');
  const m=await one(db,`SELECT m.* FROM fixture_manifests m JOIN fixture_pieces p USING(shipment_id)
    WHERE m.shipment_id=$1 AND m.anchor_id=$2 AND m.driver_id=$3 AND p.piece_id=$4
      AND p.label=$5 AND p.seal=$6 AND m.valid_until>clock_timestamp() AND isfinite(m.valid_until)
      AND m.pieces=(SELECT count(*) FROM fixture_pieces WHERE shipment_id=m.shipment_id)`,
    [s.id,c.anchorId,s.driver_user_id,c.pieceId,c.label,c.seal]);
  const refs={driver:m.driver_id,authorization:m.authorization_id,count:m.pieces,
    origin:s.origin_station_id,destination:s.dest_station_id,
    ...(lane==='transfer'?{dispatch:m.prior_event_id}:{arrival:m.prior_event_id,disposer:m.disposer_id})};
  if(last) check(last.anchor_id===m.anchor_id && equal(last.evidence.refs,refs)
    && last.evidence.command.label===c.label && last.evidence.command.seal===c.seal,'source');
  const origin=s.origin_station_id,dest=s.dest_station_id;
  const kind=last?.kind;
  const destination=()=>signer(who,s.dest_owner_id,dest);
  const driver=()=>signer(who,s.driver_user_id);
  const previous=expected=>check((kind??null)===expected,'sequence');
  if(lane==='transfer'){
    check(s.status==='in_transit' && s.pending_handoff==='dest_receipt' &&
      s.pending_handoff_by===s.driver_user_id && s.pending_handoff_at,'state');
    const dispatch=await event(db,s,m.prior_event_id,'dispatched',origin,s.origin_owner_id);
    const {rows:timeline}=await db.query(`SELECT id,event_type FROM logistics_custody_events
      WHERE shipment_id=$1 ORDER BY created_at,id`,[s.id]);
    check(bondCustodyEvidence(s,timeline).driverCustodySupported &&
      timeline.filter(e=>e.event_type==='dispatched').at(-1)?.id===m.prior_event_id &&
      timeline.filter(e=>e.event_type==='handoff_pending').at(-1)?.id===m.anchor_id,'source');
    const anchor=await event(db,s,m.anchor_id,'handoff_pending',dest,s.driver_user_id);
    check(dispatch.created_at<=s.pending_handoff_at && s.pending_handoff_at<=anchor.created_at,'source');
    if(c.action==='present'){
      driver();previous(null);
    } else {
      destination();
      previous(c.action==='correct'?'missing':'present');
    }
    return {station:dest,details:{refs}};
  }
  // This is supplementary evidence for an already recorded return. The
  // terminal shipment flag alone does not establish any leg of the trip.
  check(s.status==='returned' && s.escrow_state==='disputed' && !s.pending_handoff &&
    m.authorization_id,'state');
  const arrived=await event(db,s,m.prior_event_id,'arrived_dest',dest,s.dest_owner_id);
  const returned=await event(db,s,m.anchor_id,'returned',dest,s.dest_owner_id);
  check(arrived.created_at<=returned.created_at,'source');
  let station=dest;
  switch(c.action){
    case 'authorize':
      destination();previous(null);
      check(c.authorizationId===m.authorization_id,'source');
      break;
    case 'depart': destination();previous('authorize');break;
    case 'carry': driver();previous('depart');break;
    case 'receive':
    case 'inspect_return':
      station=origin;
      signer(who,s.origin_owner_id,origin);
      previous(c.action==='receive'?'carry':'receive');
      break;
    case 'sender_ack':
    case 'disposition_ack': {
      station=origin;
      const sender=c.action==='sender_ack';
      signer(who,sender?s.sender_user_id:m.disposer_id);
      if(!sender) check(![s.sender_user_id,s.recipient_user_id,s.driver_user_id,
        s.origin_owner_id,s.dest_owner_id].includes(who.person));
      previous('inspect_return');
      await one(db,`SELECT id FROM fixture_signatures WHERE id=$1 AND shipment_id=$2
        AND piece_id=$3 AND authorization_id=$4 AND person=$5 AND site=$6 AND kind=$7
        AND previous_id=$8 AND valid_until>clock_timestamp() AND isfinite(valid_until)`,
        [c.signatureId,s.id,c.pieceId,m.authorization_id,who.person,origin,c.action,c.previousId]);
      break;
    }
    default: check(false,'input');
  }
  return {station,details:{refs}};
}

async function record(db,c,lane){
  await lock(db,'parcel:'+c.shipmentId);
  const who=await one(db,`SELECT principal,person,device,site FROM fixture_identity
    WHERE principal=current_user AND until_at>clock_timestamp()`,[],'scope');
  const s=await one(db,`SELECT s.id,s.origin_station_id,s.dest_station_id,s.sender_user_id,s.recipient_user_id,s.driver_user_id,s.status,
    s.pending_handoff,s.pending_handoff_by,s.pending_handoff_at,s.payment_mode,s.currency,s.total_minor,s.sender_paid_minor,
    s.recipient_fee_minor,s.escrow_state,s.contents_category,s.declared_value_minor,s.insurance_minor,s.weight_grams,
    s.actual_weight_grams,s.prohibited_attested,s.cold_chain,a.owner_user_id AS origin_owner_id,b.owner_user_id AS dest_owner_id,
    a.country_code,b.status AS destination_status FROM logistics_shipments s
    JOIN credit_stations a ON a.id=s.origin_station_id
    JOIN credit_stations b ON b.id=s.dest_station_id AND b.country_code=a.country_code
    WHERE s.id=$1 AND a.id<>b.id AND a.status='active'`,[c.shipmentId],'scope');
  // A prior request is never a substitute for current party scope.
  if(who.principal==='fx_origin') signer(who,s.origin_owner_id,s.origin_station_id);
  else if(who.principal==='fx_dest') signer(who,s.dest_owner_id,s.dest_station_id);
  else if(who.principal==='fx_sender') signer(who,s.sender_user_id);
  else if(who.principal==='fx_recipient') signer(who,s.recipient_user_id);
  else if(who.principal==='fx_driver') signer(who,s.driver_user_id);
  else if(who.principal==='fx_disposer'){
    await one(db,`SELECT 1 FROM fixture_manifests WHERE shipment_id=$1 AND disposer_id=$2
      AND valid_until>clock_timestamp()`,[s.id,who.person],'scope');
  } else check(false);
  if(lane!=='inbound') check(s.destination_status==='active','state');
  const prior=await db.query(`SELECT * FROM depot_proof.observations
    WHERE shipment_id=$1 AND request_id=$2`,[s.id,c.requestId]);
  if(prior.rowCount){
    const old=prior.rows[0];
    check(old.actor_id===who.person && old.device_id===who.device && equal(old.evidence.command,c),'conflict');
    return {recorded:c.requestId,replay:true};
  }
  const {rows:[last]}=await db.query(`SELECT o.* FROM depot_proof.observations o
    WHERE o.shipment_id=$1 AND o.lane=$2 AND o.piece_id IS NOT DISTINCT FROM $3
    AND NOT EXISTS(SELECT 1 FROM depot_proof.observations n WHERE n.shipment_id=o.shipment_id
      AND n.previous_id=o.request_id)`,[s.id,lane,c.pieceId??null]);
  check(c.previousId===(last?.request_id??null),'stale');
  const ctx={db,c,s,who,last,lane};
  const result=lane==='inbound'?await inbound(ctx):await pieces(ctx);
  // An observation may have waited behind a concurrent capacity decision.
  // An expired price cannot become a new booking or reroute preference.
  for(const q of [result.details.quote,result.details.alternative]){
    if(q) await one(db,'SELECT 1 FROM fixture_quotes WHERE id=$1 AND expires_at>clock_timestamp()',[q.id],'quote');
  }
  // The scoped actor login cannot append directly. Resume the trusted
  // disposable dispatcher login only after the locked role-scoped checks.
  await db.query('RESET ROLE');
  await db.query('SELECT fixture_append_observation($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)',
    [who.principal,s.id,c.requestId,c.previousId,lane,c.pieceId??null,c.action,who.person,who.device,result.station,
      c.anchorId,result.position??null,result.expires??null,{command:c,...result.details}]);
  return {recorded:c.requestId,replay:false};
}

// The synthetic harness selects a fixed restricted role, never a request field.
const roles=new Set(['fx_origin','fx_dest','fx_sender','fx_recipient','fx_driver',
  'fx_disposer','fx_other','fx_foreign']);
async function observe(pool,role,input){
  const socket=process.env.DEPOT_TEST_SOCKET;
  check(process.env.NODE_ENV==='test' && /^\/tmp\/oxsteed-depot\.[a-zA-Z0-9]{8}$/.test(socket) && roles.has(role) && pool?.options?.host===socket);
  const c={...input};
  const lane=validate(c);
  const db=await pool.connect();
  try{
    await db.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    await one(db,`SELECT 1 WHERE current_database()='parcel_depot_test' AND inet_server_addr() IS NULL
      AND current_setting('depot_proof.socket_path',true)=$1 AND session_user='fx_depot_runtime'`,[socket],'scope');
    // Freeze synthetic sources only. Compatible SHARE locks still permit
    // independent competing review transactions. No runtime table locks.
    await db.query('SELECT fixture_lock_sources()');
    await db.query('SET LOCAL ROLE '+role);
    const ack=await record(db,c,lane);
    await db.query('COMMIT');
    return ack;
  }catch(error){
    await db.query('ROLLBACK');
    throw error;
  }finally{db.release();}
}
module.exports={observe};
