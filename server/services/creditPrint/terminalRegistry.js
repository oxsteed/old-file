'use strict';
const {AppError}=require('../../middleware/errorHandler');
const {createHash,timingSafeEqual}=require('node:crypto');
const {withTransaction}=require('../../utils/transaction');
const pool=require('../../db');
const {resolveParticipant,assertParticipantActive,assertSurfaceAllowed}=require('../creditParticipantService');
const {insertComplianceAudit}=require('../creditCompliance/audit');
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const ID=/^[A-Za-z0-9_-]{1,48}$/;
const HASH=/^[a-f0-9]{64}$/;
const fail=(code,status=409)=>{throw new AppError('Printed Credit terminal operation unavailable',status,'credit_print_'+code);};
const check=(ok,code,status)=>{if(!ok)fail(code,status);};
const validName=x=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=80&&!/[\p{C}]/u.test(x);
function caps(value={},code='terminal_input',status=400){
  check(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(x=>['HTG','USD'].includes(x)),code,status);
  const result={};
  for(const [curr,c] of Object.entries(value)){
    check(c&&typeof c==='object'&&Object.keys(c).length===2&&Number.isSafeInteger(c.ticket)&&c.ticket>0&&c.ticket<=2147483647&&Number.isSafeInteger(c.day)&&c.day>=c.ticket,code,status);
    result[curr]={ticket:c.ticket,day:c.day};
  }return result;
}
function parseEnv(){
  let rows;
  try{rows=JSON.parse(process.env.OXSTEED_PRINT_TERMINALS||'[]');}catch{fail('configuration',503);}
  check(Array.isArray(rows),'configuration',503);
  const normalized=rows.map(t=>{
    check(t&&typeof t.id==='string'&&ID.test(t.id)&&UUID.test(t.cashierId||'')&&UUID.test(t.participantId||'')
      &&typeof t.name==='string'&&t.name.trim()&&t.name.length<=80&&!/[\p{C}]/u.test(t.name)
      &&(!t.padHash||HASH.test(t.padHash)),'configuration',503);
    return {id:t.id,cashierId:t.cashierId,participantId:t.participantId,name:t.name,refund:t.refund===true,
      reserve:caps(t.reserve||{},'configuration',503),padHash:t.padHash||null,state:'active',revision:0,source:'environment'};
  });
  const pads=normalized.map(t=>t.padHash).filter(Boolean);
  check(new Set(normalized.map(t=>t.id)).size===normalized.length&&new Set(pads).size===pads.length,'configuration',503);
  return normalized;
}
const rowView=r=>({id:r.id,cashierId:r.cashier_id,participantId:r.participant_id,name:r.merchant_name,
  refund:r.refund_allowed,reserve:caps(r.reserve_caps,'configuration',503),padHash:r.pad_hash,state:r.state,revision:r.revision,source:'database'});
const safe=t=>({id:t.id,cashierId:t.cashierId,participantId:t.participantId,name:t.name,refund:t.refund,
  reserve:t.reserve,paired:Boolean(t.padHash),state:t.state,revision:t.revision,source:t.source});
async function lock(db,exclusive=false){
  await db.query('SELECT '+(exclusive?'pg_advisory_xact_lock':'pg_advisory_xact_lock_shared')+'(hashtextextended($1,0))',['credit-print-terminal-registry-v1']);
}
async function merged(db,{withLock=true,includeRevoked=false}={}){
  if(withLock)await lock(db);
  // Missing table or database error must fail closed; never fall back to env.
  const {rows}=await db.query('SELECT id,cashier_id,participant_id,merchant_name,refund_allowed,reserve_caps,pad_hash,state,revision FROM credit_print_terminals');
  const map=new Map(parseEnv().map(t=>[t.id,t]));
  for(const r of rows)map.set(r.id,rowView(r));
  const all=[...map.values()];
  const active=all.filter(t=>t.state==='active');
  const pads=active.map(t=>t.padHash).filter(Boolean);
  check(new Set(pads).size===pads.length,'configuration',503);
  // A retired digest must never be reintroduced via a new env terminal ID.
  if(pads.length){
    const {rows:historical}=await db.query('SELECT pad_hash,terminal_id FROM credit_print_terminal_pad_digests WHERE pad_hash=ANY($1::text[])',[pads]);
    for(const t of active.filter(t=>t.source==='database'&&t.padHash))check(historical.some(h=>h.pad_hash===t.padHash&&h.terminal_id===t.id),'configuration',503);
    for(const h of historical){
      const t=active.find(x=>x.padHash===h.pad_hash);
      check(t&&t.source==='database'&&t.id===h.terminal_id,'configuration',503);
    }
  }
  return includeRevoked?all:active;
}
async function terminals(db){return merged(db);}
async function terminalFor(db,id,cashier){
  const device=(await terminals(db)).find(t=>t.id===id&&t.cashierId===cashier);
  check(device,'terminal',403);return device;
}
async function padFor(db,token,{withLock=true}={}){
  check(typeof token==='string'&&/^[A-Za-z0-9_-]{43,128}$/.test(token),'terminal',403);
  const digest=createHash('sha256').update(token).digest();
  const device=(await merged(db,{withLock})).find(t=>t.padHash&&timingSafeEqual(Buffer.from(t.padHash,'hex'),digest));
  check(device,'terminal',403);return device;
}
async function assertAdmin(db,actor){
  check(UUID.test(actor||''),'terminal_admin',403);
  const {rows:[u]}=await db.query(`SELECT u.id,u.role FROM users u WHERE u.id=$1 AND u.deleted_at IS NULL AND u.pseudonymized_at IS NULL
    AND u.deletion_finalized_at IS NULL AND u.is_active AND u.totp_enabled AND NOT coalesce(u.is_banned,false)
    AND NOT coalesce(u.is_restricted,false) AND NOT coalesce(u.is_suspended,false)
    AND u.role IN ('admin','super_admin') FOR SHARE OF u`,[actor]);
  check(u,'terminal_admin',403);
  if(u.role==='admin'){
    const {rows:[g]}=await db.query(`SELECT id FROM admin_permission_grants WHERE grantee_id=$1 AND permissions ? 'manage_financials'
        AND region_id IS NULL AND revoked_at IS NULL AND expires_at>NOW() FOR SHARE`,[actor]);
    check(g,'terminal_admin',403);
  }
}
async function assertBinding(db,t){
  const {rows:[merchant]}=await db.query(`SELECT p.business_id,p.user_id,b.user_id AS owner
    FROM credit_participants p LEFT JOIN businesses b ON b.id=p.business_id
    JOIN users u ON u.id=$2 AND u.is_active AND u.deleted_at IS NULL
      AND NOT coalesce(u.is_banned,false) AND NOT coalesce(u.is_restricted,false) AND NOT coalesce(u.is_suspended,false)
    WHERE p.id=$1 AND p.participant_type='qr_merchant' AND p.status='active'
      AND (p.user_id=u.id OR b.user_id=u.id OR EXISTS
        (SELECT 1 FROM business_members bm WHERE bm.business_id=b.id AND bm.member_id=u.id AND bm.status='active' AND (bm.access_valid_until IS NULL OR bm.access_valid_until>NOW())))
      AND (p.business_id IS NULL OR (b.is_active IS TRUE AND b.deleted_at IS NULL))
      AND NOT EXISTS(SELECT 1 FROM user_restrictions r WHERE r.user_id=u.id AND r.is_active AND r.restriction_type IN ('checkout','all')
        AND (r.expires_at IS NULL OR r.expires_at>NOW()))
    FOR SHARE OF p,u`,[t.participantId,t.cashierId]);
  check(merchant,'terminal_binding',403);
  if(merchant.business_id){
    const {rows:[b]}=await db.query(`SELECT b.user_id FROM businesses b JOIN users u ON u.id=b.user_id
      WHERE b.id=$1 AND b.is_active IS TRUE AND b.deleted_at IS NULL AND u.is_active AND u.deleted_at IS NULL
      AND NOT coalesce(u.is_banned,false) AND NOT coalesce(u.is_restricted,false) AND NOT coalesce(u.is_suspended,false) FOR SHARE OF b,u`,[merchant.business_id]);
    check(b,'terminal_binding',403);
    if(b.user_id!==t.cashierId){
      const {rows:[membership]}=await db.query(`SELECT id FROM business_members WHERE business_id=$1 AND member_id=$2 AND status='active'
        AND (access_valid_until IS NULL OR access_valid_until>NOW()) FOR SHARE`,[merchant.business_id,t.cashierId]);
      check(membership,'terminal_binding',403);
    }
  }
  const resolved=await resolveParticipant(db,{type:'qr_merchant',subjectId:String(merchant.business_id??merchant.user_id)});
  check(resolved?.participant?.id===t.participantId&&resolved.agreement&&resolved.agreement.allowed_order_types?.includes('qr'),'terminal_binding',403);
  assertParticipantActive(resolved);assertSurfaceAllowed(resolved.participant,'qr');
}
async function list({actor,after=null}){
  check(after==null||typeof after==='string'&&ID.test(after),'terminal_input',400);
  return withTransaction(pool,async db=>{
    await assertAdmin(db,actor);
    const devices=(await merged(db,{includeRevoked:true})).filter(t=>after==null||t.id>after).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0).slice(0,101);
    const ids=devices.slice(0,100).map(t=>t.id);
    const {rows}=await db.query(`SELECT terminal_id,count(*)::int AS pending FROM credit_print_sales
      WHERE terminal_id=ANY($1::text[]) AND hold_id IS NOT NULL AND state='confirm' AND expires_at>NOW() GROUP BY terminal_id`,[ids]);
    const counts=new Map(rows.map(r=>[r.terminal_id,r.pending]));
    await insertComplianceAudit(db,{actionType:'credit.print_terminal.list',actorUserId:actor,resourceType:'credit_print_terminal',resourceId:'registry',metadata:{count:ids.length}});
    return {terminals:devices.slice(0,100).map(t=>({...safe(t),pendingReservations:counts.get(t.id)||0})),nextCursor:devices.length>100?devices[99].id:null};
  },'credit_print_terminal_list');
}
async function insert(db,t,actor,state='active'){
  await db.query(`INSERT INTO credit_print_terminals(id,cashier_id,participant_id,merchant_name,refund_allowed,reserve_caps,pad_hash,state,created_by,revoked_at)
    VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,CASE WHEN $8='revoked' THEN NOW() ELSE NULL END)`,
    [t.id,t.cashierId,t.participantId,t.name,t.refund,JSON.stringify(t.reserve),state==='active'?t.padHash:null,state,actor]);
  if(t.padHash)await db.query('INSERT INTO credit_print_terminal_pad_digests(pad_hash,terminal_id) VALUES($1,$2)',[t.padHash,t.id]);
}
async function manage({actor,input}){
  const {action,id,revision}=input||{};
  check(typeof id==='string'&&ID.test(id)&&['register','adopt','pair','unpair','revoke'].includes(action)&&Number.isSafeInteger(revision)&&revision>=0,'terminal_input',400);
  return withTransaction(pool,async db=>{
    await assertAdmin(db,actor);await lock(db,true);
    const all=await merged(db,{withLock:false,includeRevoked:true});
    const old=all.find(t=>t.id===id);
    let next;
    if(action==='register'){
      check(!old&&revision===0,'terminal_conflict');
      check(UUID.test(input.cashierId||'')&&UUID.test(input.participantId||'')&&validName(input.name)&&typeof input.refund==='boolean','terminal_input',400);
      const t={id,cashierId:input.cashierId,participantId:input.participantId,name:input.name,refund:input.refund,reserve:caps(input.reserve),padHash:null,state:'active',revision:1,source:'database'};
      const {rows}=await db.query('SELECT 1 FROM credit_print_sales WHERE terminal_id=$1 LIMIT 1',[id]);
      check(!rows.length,'terminal_conflict');
      await assertBinding(db,t);await insert(db,t,actor);next=t;
    }else{
      check(old,'terminal_not_found',404);
      check(old.revision===revision,'terminal_conflict');
      check(old.state==='active','terminal_revoked');
      if(action==='adopt'){
        check(old.source==='environment','terminal_conflict');await assertBinding(db,old);await insert(db,old,actor);
        next={...old,source:'database',revision:1};
      }else if(action==='revoke'){
        if(old.source==='environment')await insert(db,old,actor,'revoked');
        else await db.query("UPDATE credit_print_terminals SET state='revoked',pad_hash=NULL,revoked_at=NOW(),revision=revision+1,updated_at=NOW() WHERE id=$1",[id]);
        next={...old,source:'database',state:'revoked',padHash:null,revision:revision+1};
      }else{
        check(old.source==='database','terminal_adopt_required');
        let hash=null;
        if(action==='pair'){
          hash=input.padHash;check(typeof hash==='string'&&HASH.test(hash),'terminal_hash_invalid',400);
          await assertBinding(db,old);
          check(!all.some(t=>t.padHash===hash),'terminal_hash_used');
          const {rows}=await db.query('SELECT 1 FROM credit_print_terminal_pad_digests WHERE pad_hash=$1',[hash]);
          check(!rows.length,'terminal_hash_used');
          await db.query('INSERT INTO credit_print_terminal_pad_digests(pad_hash,terminal_id) VALUES($1,$2)',[hash,id]);
        }
        await db.query('UPDATE credit_print_terminals SET pad_hash=$2,revision=revision+1,updated_at=NOW() WHERE id=$1',[id,hash]);
        next={...old,padHash:hash,revision:revision+1};
      }
    }
    // Hashes and secrets never enter audit snapshots or responses.
    await insertComplianceAudit(db,{actionType:'credit.print_terminal.'+action,actorUserId:actor,resourceType:'credit_print_terminal',resourceId:id,beforeState:old?safe(old):null,afterState:safe(next)});
    return {terminal:safe(next)};
  },'credit_print_terminal_manage');
}
module.exports={parseEnv,caps,terminals,terminalFor,padFor,list,manage};
