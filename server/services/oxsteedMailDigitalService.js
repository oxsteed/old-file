'use strict';
const crypto = require('node:crypto');
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const { AppError } = require('../middleware/errorHandler');
const scanner = require('./fileScanService');
const storage = require('../utils/storage');
const keyring = require('../utils/encryptionKeyring');
const mailKeyPolicy=require('../security/mailDigitalUploadsKeyPolicy');
const { enqueueStorageDeletion, refreshStagedUploadReservation } = require('./storageCleanupService');
const { isPracticeMode } = require('../practice/runtime');
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const KEY = /^private\/encrypted-mail-scans\/[a-f0-9]{64}\.enc$/;
const MIME = new Set(['application/pdf','image/jpeg','image/png']);
const EXT = { 'application/pdf':'pdf','image/jpeg':'jpg','image/png':'png' };
const MAX_BYTES = 10*1024*1024;
const MAX_ENVELOPE = Math.ceil(MAX_BYTES*16/9)+8192;
const VERSION = 'mail-digital-v1';
const RETENTION_DAYS = 30;
const STAGING = 'mail-digital-scan-staging';
const RETENTION = 'mail-digital-scan-retention';
const REVOKED = 'mail-digital-scan-revoked';
const fail = (msg,code,status=409)=>{throw new AppError(msg,status,code);};
const unavailable = ()=>fail('Secure scanning is unavailable','mail_digital_unavailable',503);
const missing = ()=>fail('Mail document not found','mail_digital_not_found',404);
function id(value){if(!UUID.test(String(value||''))) missing();return String(value);}
const capability = (client)=>require('./oxsteedMailCapabilities').requireCapability(client,'digital');
async function readiness(){
  const {capabilities}=await require('./oxsteedMailCapabilities').getCapabilities(pool);
  const current=capabilities.find(x=>x.key==='digital');
  if(!current?.enabled)return false;
  try{ensureSecureStorage();return scanner.isConfigured();}catch{return false;}
}
function ensureSecureStorage({write=true}={}){
  // No plaintext fallback, no implicit development KEK or practice scan.
  let status;try{status=keyring.keyringStatus();}catch{unavailable();}
  if(isPracticeMode()||!status.configured||status.mode!=='explicit-wrapped'||status.kekSource!=='OXSTEED_KEK'||!status.activeKeyIds?.uploads) unavailable();
  if(write){try{mailKeyPolicy.requireDedicatedUploadsGeneration();}catch{unavailable();}}
  if(process.env.NODE_ENV==='production'&&(!(process.env.AWS_ACCESS_KEY_ID||process.env.S3_ACCESS_KEY_ID)||!(process.env.AWS_SECRET_ACCESS_KEY||process.env.S3_SECRET_ACCESS_KEY)||!(process.env.AWS_S3_BUCKET||process.env.S3_BUCKET))) unavailable();
}
const custodySQL = "s.mail_box_id IS NOT NULL AND s.hub_marketplace_order_id IS NULL AND s.status='at_dest_station' AND s.escrow_state NOT IN ('refunded','disputed')";
const stationSQL = "st.status='active' AND st.country_code='HT' AND st.training_completed_at IS NOT NULL AND st.identity_verified_at IS NOT NULL AND st.latitude IS NOT NULL AND st.longitude IS NOT NULL";
const accountSQL = "u.deleted_at IS NULL AND u.is_active IS TRUE AND COALESCE(u.is_banned,FALSE) IS FALSE";
async function shipment(client,shipmentId,actor,role,{lock=false}={}){
  const {rows}=await client.query(`SELECT s.id,s.recipient_user_id,s.dest_station_id,s.currency,s.tracking_code,st.name AS station_name
    FROM logistics_shipments s JOIN credit_stations st ON st.id=s.dest_station_id
    JOIN users u ON u.id=$2 JOIN users recipient ON recipient.id=s.recipient_user_id
    WHERE s.id=$1 AND ${custodySQL} AND ${stationSQL} AND ${accountSQL}
      AND recipient.deleted_at IS NULL AND recipient.is_active IS TRUE AND COALESCE(recipient.is_banned,FALSE) IS FALSE
      AND ${role==='recipient'?'s.recipient_user_id=$2':'st.owner_user_id=$2 AND s.recipient_user_id<>$2'}
    ${lock?' FOR UPDATE OF s FOR SHARE OF st,u,recipient':''}`,[id(shipmentId),actor]);
  if(!rows[0])missing();
  return rows[0];
}
async function audit(client,scanId,actor,action){
  await client.query('INSERT INTO oxsteed_mail_digital_events(scan_id,actor_id,action) VALUES($1,$2,$3)',[scanId,actor,action]);
}
const viewSQL=`d.id,d.shipment_id,d.station_id,d.state,d.consent_at,d.consent_expires_at,d.uploaded_at,d.retain_until,d.revoked_at,d.review_state,d.reviewed_at,d.mime_type,d.size_bytes,
  s.tracking_code,st.name AS station_name,
  CASE WHEN d.encrypted_storage_key IS NULL THEN NULL ELSE q.deleted_at END AS deletion_confirmed_at,
  (d.state='ready' AND d.retain_until>NOW() AND d.review_state<>'held') AS downloadable`;
function dto(row,{operator=false}={}){
  const expired=row.state==='ready'&&row.retain_until&&new Date(row.retain_until)<=new Date();
  const consentExpired=row.state==='consented'&&new Date(row.consent_expires_at)<=new Date();
  return {id:row.id,shipmentId:row.shipment_id,stationId:row.station_id,stationName:row.station_name,trackingCode:row.tracking_code,
    state:expired?'expired':consentExpired?'consent_expired':row.state,consentAt:row.consent_at,consentExpiresAt:row.consent_expires_at,uploadedAt:row.uploaded_at,
    retainUntil:row.retain_until,revokedAt:row.revoked_at,reviewState:row.review_state,reviewedAt:row.reviewed_at,
    deletionConfirmedAt:row.deletion_confirmed_at||null,
    ...(operator?{}:{mimeType:row.mime_type,sizeBytes:row.size_bytes,downloadable:row.downloadable===true})};
}
const viewJoin=`FROM oxsteed_mail_digital_scans d JOIN logistics_shipments s ON s.id=d.shipment_id
  JOIN credit_stations st ON st.id=d.station_id LEFT JOIN storage_deletion_queue q ON q.storage_key=d.encrypted_storage_key`;
async function mine(userId){
  const enabled=await readiness();
  const [scans,available]=await Promise.all([
    pool.query(`SELECT ${viewSQL} ${viewJoin} WHERE d.recipient_user_id=$1 ORDER BY d.consent_at DESC LIMIT 200`,[userId]),
    enabled?pool.query(`SELECT s.id,s.tracking_code,st.name AS station_name FROM logistics_shipments s JOIN credit_stations st ON st.id=s.dest_station_id
      WHERE s.recipient_user_id=$1 AND ${custodySQL} AND ${stationSQL}
      AND NOT EXISTS(SELECT 1 FROM oxsteed_mail_digital_scans d WHERE d.shipment_id=s.id)
      ORDER BY s.arrived_dest_at DESC NULLS LAST LIMIT 100`,[userId]):{rows:[]},
  ]);
  return {enabled,scans:scans.rows.map(r=>dto(r)),eligible:available.rows.map(r=>({shipmentId:r.id,trackingCode:r.tracking_code,stationName:r.station_name}))};
}
async function quote({userId,shipmentId}){
  return withTransaction(pool,async client=>{
    const cap=await capability(client);
    const s=await shipment(client,shipmentId,userId,'recipient',{lock:true});
    ensureSecureStorage();if(!scanner.isConfigured())unavailable();
    const existing=await client.query('SELECT id FROM oxsteed_mail_digital_scans WHERE shipment_id=$1',[s.id]);
    if(existing.rows.length) fail('Digital copy already requested','mail_digital_already_requested');
    return {shipmentId:s.id,trackingCode:s.tracking_code,stationName:s.station_name,revision:cap.revision,amountMinor:0,currency:s.currency,retentionDays:RETENTION_DAYS,consentVersion:VERSION,consentExpiresHours:24};
  },'mail_digital_quote');
}
async function consent({userId,shipmentId,accepted,revision,amountMinor,currency,consentVersion}){
  if(accepted!==true||amountMinor!==0||consentVersion!==VERSION||!Number.isInteger(revision)||typeof currency!=='string')fail('Confirm the quoted consent terms','mail_digital_consent_required',400);
  return withTransaction(pool,async client=>{
    const cap=await capability(client);
    const s=await shipment(client,shipmentId,userId,'recipient',{lock:true});
    ensureSecureStorage();if(!scanner.isConfigured())unavailable();
    if(cap.revision!==revision||s.currency!==currency)fail('Quote changed; review terms again','mail_digital_quote_changed');
    const {rows}=await client.query(`INSERT INTO oxsteed_mail_digital_scans(shipment_id,recipient_user_id,station_id,capability_revision,currency,consent_version,consent_expires_at)
      VALUES($1,$2,$3,$4,$5,$6,NOW()+INTERVAL '24 hours') ON CONFLICT(shipment_id) DO NOTHING RETURNING id`,
      [s.id,userId,s.dest_station_id,cap.revision,s.currency,VERSION]);
    if(rows[0]){await audit(client,rows[0].id,userId,'consented');return {id:rows[0].id,state:'consented'};}
    const existing=await client.query('SELECT id,state,capability_revision,consent_version,currency FROM oxsteed_mail_digital_scans WHERE shipment_id=$1 AND recipient_user_id=$2',[s.id,userId]);
    if(existing.rows[0]?.state==='consented'&&existing.rows[0].capability_revision===revision&&existing.rows[0].consent_version===VERSION&&existing.rows[0].currency===s.currency)return {id:existing.rows[0].id,state:'consented'};
    fail('Digital copy already requested','mail_digital_already_requested');
  },'mail_digital_consent');
}
async function stationQueue(userId){
  const enabled=await readiness();
  const {rows}=await pool.query(`SELECT ${viewSQL} ${viewJoin}
      WHERE st.owner_user_id=$1 AND d.recipient_user_id<>$1 AND ${custodySQL} AND ${stationSQL}
      AND d.station_id=s.dest_station_id AND d.recipient_user_id=s.recipient_user_id
      AND d.state='consented' AND d.consent_expires_at>NOW() ORDER BY d.consent_at LIMIT 100`,[userId]);
  return {enabled,scans:rows.map(r=>dto(r,{operator:true}))};
}
async function liveConsent(client,scanId,userId,{lock=false}={}){
  const {rows}=await client.query('SELECT shipment_id FROM oxsteed_mail_digital_scans WHERE id=$1',[id(scanId)]);
  if(!rows[0])missing();
  const s=await shipment(client,rows[0].shipment_id,userId,'station',{lock});
  const {rows:scans}=await client.query(`SELECT id,shipment_id,recipient_user_id,station_id,state,capability_revision,consent_expires_at
    FROM oxsteed_mail_digital_scans WHERE id=$1 AND shipment_id=$2 AND recipient_user_id=$3 AND station_id=$4
    AND state='consented' AND consent_expires_at>NOW() AND review_state<>'held'${lock?' FOR UPDATE':''}`,
    [scanId,s.id,s.recipient_user_id,s.dest_station_id]);
  if(!scans[0])fail('Consent expired or revoked','mail_digital_consent_inactive');
  return scans[0];
}
function cryptContext(row,key,size,mime){
  if(!KEY.test(key)||!UUID.test(row.id)||!UUID.test(row.recipient_user_id)||!UUID.test(row.shipment_id)||!Number.isSafeInteger(size)||size<=0||size>MAX_BYTES||!MIME.has(mime))unavailable();
  return {purpose:'uploads',table:'oxsteed_mail_digital_scans',column:'encrypted_scan_object_v2',
    rowId:JSON.stringify([row.id,row.recipient_user_id,row.shipment_id,row.station_id,key,size,mime])};
}
async function checkedFile(file){
  if(!file||!Buffer.isBuffer(file.buffer)||!file.buffer.length||file.buffer.length>MAX_BYTES)fail('Choose a PDF or image under 10 MB','mail_digital_file_invalid',400);
  let detected;
  try{detected=await require('file-type').fileTypeFromBuffer(file.buffer);}catch{fail('File type cannot be validated','mail_digital_file_invalid',400);}
  if(!MIME.has(detected?.mime))fail('Choose a PDF or image','mail_digital_file_invalid',400);
  if(!scanner.isConfigured())unavailable();
  let verdict;
  try{verdict=await scanner.scanBuffer(file.buffer);}catch{unavailable();}
  if(verdict?.clean===false)fail('File rejected by scanner','mail_digital_file_rejected',400);
  // A static fallback is never a clean malware verdict for private mail.
  if(verdict?.clean!==true||verdict.provider!=='clamav'||verdict.skipped!==false)unavailable();
  return detected.mime;
}
async function authorizeUpload({userId,scanId}){
  return withTransaction(pool,async client=>{
    const cap=await capability(client);const current=await liveConsent(client,scanId,userId,{lock:true});
    ensureSecureStorage();
    if(current.capability_revision!==cap.revision)fail('Consent terms changed','mail_digital_quote_changed');
    return current;
  },'mail_digital_upload_authorize');
}
async function upload({userId,scanId,file}){
  const row=await authorizeUpload({userId,scanId});
  ensureSecureStorage();
  const mime=await checkedFile(file), size=file.buffer.length;
  let generation;try{generation=mailKeyPolicy.requireDedicatedUploadsGeneration();}catch{unavailable();}
  const key='private/encrypted-mail-scans/'+crypto.randomBytes(32).toString('hex')+'.enc';
  let envelope;
  try{envelope=Buffer.from(keyring.encryptValue(file.buffer.toString('base64'),cryptContext(row,key,size,mime)),'ascii');}
  catch{unavailable();}
  try{
    if(envelope.length>MAX_ENVELOPE||!envelope.toString('ascii',0,3).startsWith('v2.'))unavailable();
    try{mailKeyPolicy.requireCurrentUploadEnvelope(envelope.toString('ascii'),generation,cryptContext(row,key,size,mime),file.buffer.toString('base64'));}catch{unavailable();}
    if(!await enqueueStorageDeletion(key,STAGING))unavailable();
  }catch(e){envelope.fill(0);throw e;}
  try{
    if(await storage.uploadFile(key,envelope,'application/octet-stream',{abortSignal:AbortSignal.timeout(120000)})!==key)unavailable();
    return await withTransaction(pool,async client=>{
      const cap=await capability(client);const current=await liveConsent(client,scanId,userId,{lock:true});
      try{mailKeyPolicy.requireCurrentUploadEnvelope(envelope.toString('ascii'),generation,cryptContext(current,key,size,mime),file.buffer.toString('base64'));}catch{unavailable();}
      if(current.capability_revision!==cap.revision||current.capability_revision!==row.capability_revision)fail('Consent terms changed','mail_digital_quote_changed');
      const {rows:reservation}=await client.query(`SELECT id FROM storage_deletion_queue WHERE storage_key=$1 AND reason=$2 AND deleted_at IS NULL AND not_before>clock_timestamp() FOR UPDATE`,[key,STAGING]);
      if(!reservation[0])unavailable();
      const {rows}=await client.query(`UPDATE oxsteed_mail_digital_scans SET state='ready',uploaded_at=NOW(),uploaded_by=$2,encrypted_storage_key=$3,mime_type=$4,size_bytes=$5,retain_until=NOW()+INTERVAL '30 days'
        WHERE id=$1 AND state='consented' RETURNING id,retain_until`,[scanId,userId,key,mime,size]);
      if(!rows[0])unavailable();
      const queued=await client.query(`UPDATE storage_deletion_queue SET reason=$2,not_before=$3 WHERE id=$1 RETURNING id`,[reservation[0].id,RETENTION,rows[0].retain_until]);
      if(!queued.rows[0])unavailable();
      await audit(client,scanId,userId,'uploaded');
      return {id:scanId,state:'ready',retainUntil:rows[0].retain_until};
    },'mail_digital_upload_commit');
  }catch(e){await refreshStagedUploadReservation(key,STAGING);throw e;}
  finally{envelope.fill(0);}
}
async function ownerReady(client,scanId,userId){
  const {rows}=await client.query(`SELECT d.* FROM oxsteed_mail_digital_scans d JOIN users u ON u.id=d.recipient_user_id
    WHERE d.id=$1 AND d.recipient_user_id=$2 AND ${accountSQL} AND d.state='ready' AND d.retain_until>NOW()
    AND d.review_state<>'held' FOR UPDATE OF d FOR SHARE OF u`,[id(scanId),userId]);
  if(!rows[0])missing();
  return rows[0];
}
const hash=token=>crypto.createHash('sha256').update(token).digest('hex');
async function issueTicket({userId,scanId}){
  return withTransaction(pool,async client=>{
    await ownerReady(client,scanId,userId);
    const token=crypto.randomBytes(32).toString('hex');
    // Keep the ticket table bounded and permit only the latest unexpired one.
    await client.query('DELETE FROM oxsteed_mail_digital_tickets WHERE scan_id=$1',[scanId]);
    const {rows}=await client.query(`INSERT INTO oxsteed_mail_digital_tickets(token_hash,scan_id,recipient_user_id,expires_at)
      VALUES($1,$2,$3,NOW()+INTERVAL '60 seconds') RETURNING expires_at`,[hash(token),scanId,userId]);
    await audit(client,scanId,userId,'ticket_issued');
    return {token,expiresAt:rows[0].expires_at};
  },'mail_digital_ticket');
}
async function readEncrypted(row){
  ensureSecureStorage({write:false});
  const key=row.encrypted_storage_key,size=Number(row.size_bytes),mime=row.mime_type;
  const context=cryptContext(row,key,size,mime);
  let stream;
  try{
    stream=await storage.getObjectStream(key);
    if(!stream)unavailable();
    const chunks=[];let bytes=0;
    const timer=setTimeout(()=>stream.destroy?.(),120000);timer.unref?.();
    try{for await(const chunk of stream){const b=Buffer.from(chunk);bytes+=b.length;if(bytes>MAX_ENVELOPE)unavailable();chunks.push(b);}}
    finally{clearTimeout(timer);stream.destroy?.();}
    const envelope=Buffer.concat(chunks,bytes).toString('ascii');
    if(!envelope.startsWith('v2.'))unavailable();
    const plain=keyring.decryptValue(envelope,context);
    const buffer=Buffer.from(plain,'base64');
    if(buffer.length!==size||buffer.toString('base64')!==plain)unavailable();
    const detected=await require('file-type').fileTypeFromBuffer(buffer);
    if(detected?.mime!==mime)unavailable();
    return buffer;
  }catch{stream?.destroy?.();unavailable();}
}
async function download({userId,scanId,token}){
  if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))missing();
  const row=await withTransaction(pool,async client=>{
    const current=await ownerReady(client,scanId,userId);
    const {rows}=await client.query(`UPDATE oxsteed_mail_digital_tickets SET consumed_at=NOW()
      WHERE token_hash=$1 AND scan_id=$2 AND recipient_user_id=$3 AND expires_at>NOW() AND consumed_at IS NULL RETURNING token_hash`,
      [hash(token),scanId,userId]);
    if(!rows[0])missing();
    await audit(client,scanId,userId,'download_started');return current;
  },'mail_digital_download_claim');
  const buffer=await readEncrypted(row);
  try {
    await withTransaction(pool,async client=>{
      const current=await ownerReady(client,scanId,userId);
      if(current.encrypted_storage_key!==row.encrypted_storage_key)missing();
      const {rows}=await client.query('SELECT token_hash FROM oxsteed_mail_digital_tickets WHERE token_hash=$1 AND scan_id=$2 AND recipient_user_id=$3 AND consumed_at IS NOT NULL AND expires_at>NOW()',[hash(token),scanId,userId]);
      if(!rows[0])missing();
      await audit(client,scanId,userId,'downloaded');
    },'mail_digital_download_release');
    return {buffer,mime:row.mime_type,filename:'oxsteed-mail-scan.'+EXT[row.mime_type]};
  }catch(e){buffer.fill(0);throw e;}
}
async function revoke({userId,scanId}){
  return withTransaction(pool,async client=>{
    const {rows}=await client.query('SELECT id,state,encrypted_storage_key FROM oxsteed_mail_digital_scans WHERE id=$1 AND recipient_user_id=$2 FOR UPDATE',[id(scanId),userId]);
    const row=rows[0];if(!row)missing();
    let deletionPending=false;
    if(row.encrypted_storage_key){
      if(!KEY.test(row.encrypted_storage_key))unavailable();
      const queued=await client.query('SELECT deleted_at FROM storage_deletion_queue WHERE storage_key=$1 FOR UPDATE',[row.encrypted_storage_key]);
      deletionPending=!queued.rows[0]?.deleted_at;
      if(deletionPending&&row.state!=='revoked'&&!await enqueueStorageDeletion(row.encrypted_storage_key,REVOKED,{client,graceHours:0}))unavailable();
    }
    if(row.state!=='revoked'){
      await client.query("UPDATE oxsteed_mail_digital_scans SET state='revoked',revoked_at=NOW() WHERE id=$1",[scanId]);
      await client.query('DELETE FROM oxsteed_mail_digital_tickets WHERE scan_id=$1',[scanId]);
      await audit(client,scanId,userId,'revoked');
    }
    return {id:scanId,state:'revoked',deletionPending};
  },'mail_digital_revoke');
}
async function reviewQueue(){
  const {rows}=await pool.query(`SELECT ${viewSQL} ${viewJoin} ORDER BY d.consent_at DESC LIMIT 200`);
  return {scans:rows.map(r=>dto(r,{operator:true}))};
}
async function review({adminId,scanId,decision}){
  if(!['reviewed','held'].includes(decision))fail('Choose a review decision','mail_digital_review_invalid',400);
  return withTransaction(pool,async client=>{
    const {rows}=await client.query('SELECT id,review_state FROM oxsteed_mail_digital_scans WHERE id=$1 FOR UPDATE',[id(scanId)]);
    if(!rows[0])missing();
    if(rows[0].review_state!==decision){
      await client.query('UPDATE oxsteed_mail_digital_scans SET review_state=$2,reviewed_at=NOW() WHERE id=$1',[scanId,decision]);
      if(decision==='held')await client.query('DELETE FROM oxsteed_mail_digital_tickets WHERE scan_id=$1',[scanId]);
      await audit(client,scanId,adminId,decision);
    }
    return {id:scanId,reviewState:decision};
  },'mail_digital_review');
}
async function ownerAudit({userId,scanId}){
  const {rows}=await pool.query('SELECT id FROM oxsteed_mail_digital_scans WHERE id=$1 AND recipient_user_id=$2',[id(scanId),userId]);
  if(!rows[0])missing();
  const events=await pool.query('SELECT action,created_at FROM oxsteed_mail_digital_events WHERE scan_id=$1 ORDER BY id DESC LIMIT 200',[scanId]);
  return {events:events.rows};
}
async function adminAudit(scanId){
  const {rows}=await pool.query('SELECT id FROM oxsteed_mail_digital_scans WHERE id=$1',[id(scanId)]);
  if(!rows[0])missing();
  const events=await pool.query('SELECT action,actor_id,created_at FROM oxsteed_mail_digital_events WHERE scan_id=$1 ORDER BY id DESC LIMIT 200',[scanId]);
  return {events:events.rows};
}
module.exports={mine,quote,consent,stationQueue,authorizeUpload,upload,issueTicket,download,revoke,reviewQueue,review,ownerAudit,adminAudit,MAX_BYTES};
