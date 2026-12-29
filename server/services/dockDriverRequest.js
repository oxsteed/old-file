'use strict';
const crypto=require('node:crypto');
const {withTransaction}=require('../utils/transaction');
const {shape,uuid,fail}=require('./warehouseCustodyInput');
const {createDockRestrictedPools}=require('./dockRestrictedPools');
// Two isolated write capabilities; the generic role verifier's "read" slot
// denotes the submit-only routine here, not a database read-only operation.
const roles=createDockRestrictedPools('public.dock_manage_driver_request(uuid,text,uuid,uuid,uuid,text,text,uuid)',
  'public.dock_submit_driver_request(text)','dock_driver_request_role_probe');
const digest=token=>crypto.createHash('sha256').update(token,'utf8').digest('hex');
const generic=()=>({state:'contact_gate_staff'});
async function safeTx(pool,mode,work,expectedDatabase) {
  return withTransaction(pool,async db=>{
    await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await db.query('SET LOCAL search_path TO pg_catalog,public,pg_temp');
    await roles.requireCurrentRole(db,pool,mode,expectedDatabase);
    // Do not let PostgreSQL error details or bound parameters escape the
    // operation or reach the transaction logger.
    try{return await work(db);}catch(e){
      if(e.constraint==='dock_denied'||['23505','23514','23503'].includes(e.code)) fail('dock_refused',409);
      fail('dock_unavailable',503);
    }
  },'dock_driver_request');
}
function manage(pool,actor,id,v,expectedDatabase) {
  if(actor.mode!=='operator') fail('permission',403);
  if(typeof actor.country!=='string'||!/^[A-Z]{2}$/.test(actor.country)) fail('dock_input');
  if(v?.action==='issue') shape(v,['action','appointmentId','expected']);
  else if(v?.action==='revoke') shape(v,['action','appointmentId','expected','credentialId']);
  else fail('dock_input');
  const secret=v.action==='issue'?crypto.randomBytes(32).toString('hex'):null;
  const params=[uuid(actor.userId),actor.country,uuid(id),uuid(v.appointmentId),uuid(v.expected),v.action,
    secret?digest(secret):null,secret?null:uuid(v.credentialId)];
  return safeTx(pool,'write',async db=>{
    const {rows}=await db.query('SELECT * FROM public.dock_manage_driver_request($1,$2,$3,$4,$5,$6,$7,$8)',params);
    const row=rows[0];
    if(rows.length!==1||!Number.isFinite(new Date(row.expires_at).getTime())) fail('dock_unavailable',503);
    return {credentialId:uuid(row.credential_id),expiresAt:new Date(row.expires_at).toISOString(),
      ...(secret?{credential:secret}:{state:'revoked'})};
  },expectedDatabase);
}
function submit(pool,v,expectedDatabase) {
  // No identity, appointment ID, clock or location supplied by the presenter.
  // Invalid token shape and all expected DB refusals are indistinguishable.
  if(!v||typeof v!=='object'||Object.keys(v).length!==1||typeof v.credential!=='string'||
    !/^[0-9a-f]{64}$/.test(v.credential)) return Promise.resolve(generic());
  return safeTx(pool,'read',async db=>{
    const {rows}=await db.query('SELECT public.dock_submit_driver_request($1) AS submitted',[digest(v.credential)]);
    if(rows.length!==1||typeof rows[0].submitted!=='boolean') fail('dock_unavailable',503);
    return generic();
  },expectedDatabase);
}
module.exports={manage,submit,verifyDriverRequestPools:roles.verifyPools,verifiedDriverRequestPools:roles.verifiedPools,
  verifiedDriverRequestDatabase:roles.verifiedDatabase};
