'use strict';
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const { AppError } = require('../middleware/errorHandler');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (message, code, status=409) => { throw new AppError(message,status,code); };
function codeFor(id){return 'OXB-'+id.replace(/-/g,'').toUpperCase();}
function idFor(code){
  const m=/^OXB-([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/i.exec(String(code||'').trim());
  if(!m) fail('Enter a valid OxSteed Box address','mail_box_invalid',400);
  return m.slice(1).join('-').toLowerCase();
}
const eligible = alias => `${alias}.status='active' AND ${alias}.country_code='HT' AND ${alias}.training_completed_at IS NOT NULL AND ${alias}.identity_verified_at IS NOT NULL AND ${alias}.latitude IS NOT NULL AND ${alias}.longitude IS NOT NULL AND EXISTS (SELECT 1 FROM users owner WHERE owner.id=${alias}.owner_user_id AND owner.deleted_at IS NULL AND owner.is_active IS TRUE AND COALESCE(owner.is_banned,FALSE) IS FALSE)`;
async function enabled(client){
  const {rows}=await client.query("SELECT key,value FROM logistics_parcel_config WHERE key IN ('enabled','station_parcels_enabled','mail_boxes_enabled','storage_free_days','storage_hold_days')");
  const cfg=Object.fromEntries(rows.map(r=>[r.key,r.value]));
  // The domestic Mail product promises at least seven free arrival days.
  // An incompatible general parcel policy pauses new Mail rather than
  // shortening the promise or creating an unsupported hold.
  return cfg.enabled===true&&cfg.station_parcels_enabled===true&&cfg.mail_boxes_enabled===true&&Number.isSafeInteger(cfg.storage_free_days)&&cfg.storage_free_days>=7&&cfg.storage_free_days<=90&&Number.isSafeInteger(cfg.storage_hold_days)&&cfg.storage_hold_days>=cfg.storage_free_days&&cfg.storage_hold_days<=365;
}
async function getStation(client,id,{lock=false}={}){
  if(!UUID.test(String(id||''))) fail('Choose a Station','mail_station_invalid',400);
  const {rows}=await client.query(`SELECT s.id,s.name,s.territory,s.tier,s.country_code,s.latitude,s.longitude,s.status FROM credit_stations s JOIN users operator ON operator.id=s.owner_user_id WHERE s.id=$1 AND ${eligible('s')}${lock?' FOR SHARE OF s,operator':''}`,[id]);
  if(!rows[0]) fail('Station is not available for OxSteed Mail','mail_station_unavailable');
  return rows[0];
}
const stationView = s=>({id:s.id,name:s.name,territory:s.territory,tier:s.tier,country_code:s.country_code});
async function getMine(userId){
  const [on,box,stations]=await Promise.all([
    enabled(pool),
    pool.query(`SELECT b.id,b.station_id,b.revision,s.name,s.territory,s.tier,s.country_code,(${eligible('s')}) AS available
      FROM oxsteed_mail_boxes b JOIN credit_stations s ON s.id=b.station_id WHERE b.user_id=$1`,[userId]),
    pool.query(`SELECT s.id,s.name,s.territory,s.tier,s.country_code FROM credit_stations s WHERE ${eligible('s')} ORDER BY s.name,s.id LIMIT 200`)
  ]);
  const b=box.rows[0];
  return {enabled:on,box:b?{code:codeFor(b.id),revision:b.revision,station:stationView({...b,id:b.station_id}),available:on&&b.available===true}:null,stations:on?stations.rows:[]};
}
async function saveMine({userId,stationId,revision}){
  if(!Number.isInteger(revision)||revision<0) fail('Reload the mailbox before changing Station','mail_box_revision_invalid',400);
  await withTransaction(pool,async client=>{
    await client.query('LOCK TABLE logistics_parcel_config IN SHARE MODE');
    if(!await enabled(client)) fail('OxSteed Mail is paused','mail_disabled',503);
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`mail-box:${userId}`]);
    const {rows}=await client.query('SELECT id,station_id,revision FROM oxsteed_mail_boxes WHERE user_id=$1 FOR UPDATE',[userId]);
    const account=await client.query('SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL AND is_active IS TRUE AND COALESCE(is_banned,FALSE) IS FALSE FOR SHARE',[userId]);
    if(!account.rows[0]) fail('Account is unavailable','mail_account_unavailable',403);
    const current=rows[0];
    await getStation(client,stationId,{lock:true});
    if(current?.station_id===stationId) return;
    if((current?.revision||0)!==revision) fail('Mailbox has changed; reload before continuing','mail_box_changed');
    if(current) await client.query('UPDATE oxsteed_mail_boxes SET station_id=$2,revision=revision+1,updated_at=NOW() WHERE user_id=$1',[userId,stationId]);
    else await client.query('INSERT INTO oxsteed_mail_boxes(user_id,station_id) VALUES ($1,$2)',[userId,stationId]);
  },'mail_box_save');
  return getMine(userId);
}
async function resolve(client,{code,senderUserId,lock=false}){
  if(!await enabled(client)) fail('OxSteed Mail is paused','mail_disabled',503);
  const id=idFor(code);
  // Resolution is private to server; senders see only the Station and revision.
  const {rows}=await client.query(`SELECT b.id,b.user_id,b.station_id,b.revision
    FROM oxsteed_mail_boxes b JOIN users u ON u.id=b.user_id
    WHERE b.id=$1 AND u.deleted_at IS NULL AND u.is_active IS TRUE AND COALESCE(u.is_banned,FALSE) IS FALSE AND b.user_id<>$2
    ${lock?'FOR SHARE OF b,u':''}`,[id,senderUserId]);
  const b=rows[0];
  if(!b){const business=await require('./oxsteedMailBusinessService').resolveRecipient(client,{id,senderUserId,lock});if(business)return business;fail('OxSteed Box is unavailable','mail_box_unavailable',404);}
  const station=await getStation(client,b.station_id,{lock});
  return {...b,station};
}
// Server-only own-address selection for an existing checkout. No public
// resolution of another user's code, no new Mail booking or fee.
async function ownCheckoutBox(client,userId,{lock=false}={}){
 if(!await enabled(client))return null;
 const {rows:[box]}=await client.query(`SELECT b.id,b.user_id,b.station_id,b.revision
 FROM oxsteed_mail_boxes b JOIN users u ON u.id=b.user_id
 WHERE b.user_id=$1 AND u.is_active AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false)
 ${lock?'FOR SHARE OF b,u':''}`,[userId]);
 if(!box)return null;
 try{return {...box,station:await getStation(client,box.station_id,{lock})};}
 catch(error){if(error?.code==='mail_station_unavailable')return null;throw error;}
}
function requireDomestic(input){
  if(input.recipientFeeKeys!=null&&(!Array.isArray(input.recipientFeeKeys)||input.recipientFeeKeys.some(k=>!['handling_dest','insurance'].includes(k))))
    fail('Named recipient fees are invalid','parcel_recipient_fees_invalid',400);
  const product=input.mailProduct||'parcel',mode=input.mailDeliveryMode||'station';
  if(!['parcel','letter'].includes(product)||!['station','home','community'].includes(mode))fail('Invalid Mail service','mail_service_unavailable',400);
  const category=String(input.contentsCategory||'general').trim().toLowerCase();
  if(product==='letter'){
    if(category!=='documents'||input.sealedAttested!==true||input.weightGrams>500||input.declaredValueMinor>0||input.insurance!==false)
      fail('Sealed letters must be attested, at most 500 grams, with no content or value declaration','mail_letter_invalid',400);
  } else if(!['general','clothing','electronics','food_nonperishable','merchant_stock','other'].includes(category))fail('Unsupported parcel category','mail_service_unavailable');
  if((input.serviceType||'station_station')!=='station_station'||input.coldChain||input.landmarkNote||!['credit_escrow','recipient_credit'].includes(input.paymentMode||'credit_escrow')||input.partnerReference)
    fail('OxSteed Mail accepts only configured domestic physical services','mail_service_unavailable');
}
async function requirePhysicalCapabilities(client,input){
  const {requireCapability}=require('./oxsteedMailCapabilities');
  const approvals={};
  if(input.mailProduct==='letter') approvals.letters=await requireCapability(client,'letters');
  if(input.urgency==='urgent') approvals.express=await requireCapability(client,'express');
  return Object.fromEntries(Object.entries(approvals).map(([key,value])=>[key,value.revision]));
}
const releaseFence=require('./stationParcelReleaseFence');
module.exports={ownCheckoutBox,getMine,saveMine: releaseFence.wrap('parcelCreate', saveMine),resolve,getStation,codeFor,idFor,stationView,requireDomestic,requirePhysicalCapabilities};
